//! The mail account of the hub: an SMTP server it sends the reminders through (`crate::mail::Transport`).
//!
//! The account is `mail` of `config.json`: host, port, the kind of TLS, the user name and the sender address. **The
//! password is never in a file**: it lives in the keyring of the system (`appkit-keyring`: the Credential Manager on
//! Windows, the login keychain on macOS; elsewhere the account cannot be used and says so). It can be set, replaced and
//! deleted from the page and is never read back for showing; the page learns only whether one is set.
//!
//! A mail always goes over TLS: implicit TLS (`tls`, mostly port 465) or STARTTLS that must succeed (`starttls`, mostly
//! port 587); a server that offers no STARTTLS gets nothing, not even the user name. The certificate is checked against
//! the roots of webpki-roots and the host. One mail goes to one address. The connection has a time limit
//! ([`CONNECT_TIMEOUT`]) and the mail as a whole another ([`SEND_TIMEOUT`]), an answer of the server is cut by lettre at 100 kB, and the account sends at
//! most [`MAX_PER_HOUR`] mails in an hour (a loop of the scheduler or of a page cannot flood a mailbox). An error is one
//! short fixed line: never the host, the user name, the password or the words of the server.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant};

use appkit_hub::BoxFuture;
use appkit_keyring::{Secret, SecretKey, SecretStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::mail::{self, Message, Transport};

/// The account of the password in the keyring, within the app (`appkit/tasks-desktop/smtp` on Windows).
pub const KEY_ACCOUNT: &str = "smtp";
/// The longest wait for the connection to the server (each of its addresses). lettre's async transport bounds only
/// that; the answers of the server are bounded by [`SEND_TIMEOUT`].
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
/// How long the scheduler leaves the account alone after a mail failed (a refused login tried every minute could get
/// the account locked). A change of the account or its password ends the rest at once.
pub const REST_AFTER_FAILURE: Duration = Duration::from_secs(15 * 60);
/// The longest one mail may take as a whole; below the 45 s the scheduler gives a round of notices.
pub const SEND_TIMEOUT: Duration = Duration::from_secs(40);
/// The most mails the account sends in an hour.
pub const MAX_PER_HOUR: usize = 60;
/// The longest host name (RFC 1035).
const MAX_HOST: usize = 253;
/// The longest user name (the keyring of Windows takes 513 characters; a mail login is far shorter).
const MAX_USER: usize = 256;
/// The longest password (`appkit_keyring::MAX_SECRET_LEN`).
pub const MAX_PASSWORD: usize = appkit_keyring::MAX_SECRET_LEN;

/// How the connection is protected. There is no plain kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Security {
    /// TLS from the first byte (SMTPS, mostly port 465).
    Tls,
    /// A plain greeting, then STARTTLS, which must succeed before anything else is said (mostly port 587).
    Starttls,
}

/// `mail` of `config.json`: everything of the account but the password.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AccountSettings {
    /// The SMTP server (`smtp.example.org`).
    pub host: String,
    /// Its port (465 for `tls`, 587 for `starttls` mostly).
    pub port: u16,
    /// `tls` or `starttls`.
    pub security: Security,
    /// The user name of the login.
    pub user: String,
    /// The address the mails come from.
    pub from: String,
}

impl AccountSettings {
    /// Is this an account the hub can use: a host name, a port, a user name without control characters, one sender
    /// address ([`mail::valid_address`]).
    ///
    /// # Errors
    ///
    /// The field that is wrong, in a short sentence without its value.
    pub fn check(&self) -> Result<(), &'static str> {
        if !valid_host(&self.host) {
            return Err("host is a host name (letters, digits, - and .)");
        }
        if self.port == 0 {
            return Err("port is 1 to 65535");
        }
        if self.user.is_empty()
            || self.user.len() > MAX_USER
            || self.user.chars().any(char::is_control)
        {
            return Err("user is 1 to 256 characters without control characters");
        }
        if !mail::valid_address(&self.from) {
            return Err("from is one e-mail address");
        }
        Ok(())
    }
}

/// A host name: labels of ASCII letters, digits and `-`, joined by `.`. No address literal in brackets, no port, no
/// user part, nothing a URL could read otherwise.
fn valid_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= MAX_HOST
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
}

/// Where the account is kept: `mail` of `config.json`.
pub trait AccountFile: Send + Sync {
    /// The account, if one is set. Blocks (a file).
    ///
    /// # Errors
    ///
    /// The settings cannot be read.
    fn load(&self) -> Result<Option<AccountSettings>, String>;
    /// Keep `account` (none: take it away). Blocks (a file).
    ///
    /// # Errors
    ///
    /// The settings cannot be read or written.
    fn save(&self, account: Option<&AccountSettings>) -> Result<(), String>;
}

/// `mail` of `config.json` in a folder of settings, changed through the gate the other writers of the file hold.
pub struct SettingsFile {
    dir: PathBuf,
    gate: Option<Arc<tokio::sync::Mutex<()>>>,
}

impl SettingsFile {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, gate: None }
    }

    /// Change the file only through `gate` (see `keeprunning::SettingsFile::with_gate`).
    #[must_use]
    pub fn with_gate(mut self, gate: Arc<tokio::sync::Mutex<()>>) -> Self {
        self.gate = Some(gate);
        self
    }
}

impl AccountFile for SettingsFile {
    fn load(&self) -> Result<Option<AccountSettings>, String> {
        crate::config::load_file(&self.dir)
            .map(|file| file.app.mail)
            .map_err(|_| "the settings file cannot be read".to_owned())
    }

    fn save(&self, account: Option<&AccountSettings>) -> Result<(), String> {
        let _one = self.gate.as_ref().map(|gate| gate.blocking_lock());
        // Read again right before the change: the rest of the file stays as it is now.
        let mut file = crate::config::load_file(&self.dir)
            .map_err(|_| "the settings file cannot be read".to_owned())?;
        file.app.mail = account.cloned();
        crate::config::save_file(&self.dir, &file)
    }
}

/// What the hub knows of the password in the keyring.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Password {
    /// Not asked: no account is set, and a hub without one never touches the keyring (reading it is an access to
    /// credentials, which an EDR watches).
    Unasked,
    /// The keyring answered: a password is set or not.
    Known(bool),
    /// The keyring could not be asked or refused (or there is none on this system).
    NoAccess,
}

/// The account as the hub holds it, so that "can it send" never waits for a file or the keyring.
struct State {
    account: Option<AccountSettings>,
    password: Password,
    /// The last mail that failed, until one goes out again or the account changes.
    failure: Option<Failure>,
    /// Counts every change of the account or its password; raised before the keyring is changed. A mail is sent only
    /// when the account and the password it read belong to one generation, and the outcome of a mail of an older
    /// generation does not touch [`State::failure`] (a change ends the rest at once).
    generation: u64,
}

impl State {
    fn ready(&self) -> bool {
        self.account.is_some() && self.password == Password::Known(true)
    }
}

/// Why a change of the account did not happen: a short sentence and whether it was the request's fault.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    /// The request named something that is not an account or a password.
    Bad(&'static str),
    /// This system has no keyring the hub can use.
    NoKeyring,
    /// The keyring or the settings failed.
    Failed(String),
}

/// A mail that failed: when, why (the one line of [`reason`]), and until when the scheduler rests.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Failure {
    pub at: jiff::Timestamp,
    pub why: String,
    until: Instant,
}

/// The mail account: its settings, its password in the keyring, and the transport that sends with them.
pub struct SmtpAccount {
    file: Arc<dyn AccountFile>,
    /// The keyring; none: this system has none the hub can use.
    secrets: Option<Arc<dyn SecretStore>>,
    key: SecretKey,
    state: RwLock<State>,
    /// When the mails of the last hour went out (the oldest first).
    sent: Mutex<VecDeque<Instant>>,
    /// Further trusted roots (PEM), for the tests' own server only; empty in every hub.
    extra_roots: Vec<Vec<u8>>,
    /// [`CONNECT_TIMEOUT`], [`SEND_TIMEOUT`] and [`MAX_PER_HOUR`]; shorter only in the tests.
    connect_timeout: Duration,
    send_timeout: Duration,
    max_per_hour: usize,
    /// [`REST_AFTER_FAILURE`]; shorter only in the tests.
    rest: Duration,
}

impl SmtpAccount {
    /// The account of `file`, with its password in `secrets` (none: no keyring on this system). Reads both once:
    /// blocking, so call it off the async runtime or before it serves.
    #[must_use]
    pub fn open(file: Arc<dyn AccountFile>, secrets: Option<Arc<dyn SecretStore>>) -> Self {
        #[allow(clippy::expect_used)]
        let key = SecretKey::new(crate::IDENTITY.app, KEY_ACCOUNT)
            .expect("the app name and the account are valid names");
        let account = match file.load() {
            Ok(account) => account.filter(|a| a.check().is_ok()),
            Err(why) => {
                eprintln!("note: the mail account is not read: {why}");
                None
            }
        };
        let password = if account.is_some() {
            ask(secrets.as_deref(), &key)
        } else {
            Password::Unasked
        };
        Self {
            file,
            secrets,
            key,
            state: RwLock::new(State {
                account,
                password,
                failure: None,
                generation: 0,
            }),
            sent: Mutex::new(VecDeque::new()),
            extra_roots: Vec::new(),
            connect_timeout: CONNECT_TIMEOUT,
            send_timeout: SEND_TIMEOUT,
            max_per_hour: MAX_PER_HOUR,
            rest: REST_AFTER_FAILURE,
        }
    }

    /// Trust `pem` as a root besides webpki-roots. **For tests only** (their own server's certificate).
    #[doc(hidden)]
    #[must_use]
    pub fn with_test_root(mut self, pem: &[u8]) -> Self {
        self.extra_roots.push(pem.to_vec());
        self
    }

    /// Other time limits and another limit per hour. **For tests only**.
    #[doc(hidden)]
    #[must_use]
    pub fn with_test_limits(mut self, connect: Duration, send: Duration, per_hour: usize) -> Self {
        self.connect_timeout = connect;
        self.send_timeout = send;
        self.max_per_hour = per_hour;
        self
    }

    /// Another rest after a failure. **For tests only**.
    #[doc(hidden)]
    #[must_use]
    pub fn with_test_rest(mut self, rest: Duration) -> Self {
        self.rest = rest;
        self
    }

    fn read(&self) -> std::sync::RwLockReadGuard<'_, State> {
        self.state
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn write(&self) -> std::sync::RwLockWriteGuard<'_, State> {
        self.state
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// A change of the account or its password begins: a mail that read the old one does not go out with a mix of old
    /// and new, and the rest after a failure ends.
    fn begin_change(&self) {
        let mut state = self.write();
        state.generation += 1;
        state.failure = None;
    }

    /// What the page is shown: the account without the password, whether a password is set (never the password),
    /// whether there is a keyring, and whether the hub can send with it.
    #[must_use]
    pub fn view(&self) -> Value {
        let state = self.read();
        let keyring = match (&self.secrets, state.password) {
            (None, _) => "not_supported",
            (Some(_), Password::NoAccess) => "no_access",
            (Some(_), _) => "ok",
        };
        json!({
            "kind": "hub.mail_account",
            "account": state.account,
            "password_set": state.password == Password::Known(true),
            "keyring": keyring,
            "ready": state.ready(),
            "max_per_hour": self.max_per_hour,
            // The last mail that failed (its one line, never the server's words), until one goes out again.
            "last_failure": state.failure.as_ref().map(|f| json!({ "at": f.at.to_string(), "why": f.why })),
        })
    }

    /// Keep `account` in the settings. Blocks.
    ///
    /// # Errors
    ///
    /// [`Refused::Bad`] for an account that is not one, [`Refused::Failed`] when the settings cannot be written or the
    /// password of another server cannot be deleted.
    pub fn set_account(&self, account: AccountSettings) -> Result<(), Refused> {
        account.check().map_err(Refused::Bad)?;
        // The password belongs to one server and one login: a change of host, port, kind of TLS or user (or a first
        // account, whose keyring may still hold a password of another) deletes it, so that a typo in the host never
        // carries it to another server. Only the sender may change and keep it.
        let keeps = self
            .read()
            .account
            .as_ref()
            .is_some_and(|old| same_login(old, &account));
        self.begin_change();
        // Deleted before the account is kept: a password that cannot be deleted refuses the change, so that it is
        // never there for a new host (also not after a restart, when the keyring answers again).
        if let (Some(secrets), false) = (&self.secrets, keeps)
            && let Err(e) = secrets.delete(&self.key)
        {
            eprintln!("note: the password of the mail account is not deleted: {e}");
            self.write().password = Password::NoAccess;
            return Err(Refused::Failed(
                "the old password cannot be deleted from the keyring: the account stays as it was"
                    .to_owned(),
            ));
        }
        self.file.save(Some(&account)).map_err(Refused::Failed)?;
        let password = if keeps {
            None
        } else {
            Some(ask(self.secrets.as_deref(), &self.key))
        };
        let mut state = self.write();
        state.account = Some(account);
        state.generation += 1;
        state.failure = None;
        if let Some(password) = password {
            state.password = password;
        }
        Ok(())
    }

    /// Take the account away: its settings and its password. Blocks.
    ///
    /// # Errors
    ///
    /// [`Refused::Failed`] when the settings or the keyring fail; what was done before stays done.
    pub fn remove(&self) -> Result<(), Refused> {
        self.begin_change();
        self.file.save(None).map_err(Refused::Failed)?;
        {
            let mut state = self.write();
            state.account = None;
            state.generation += 1;
            state.failure = None;
        }
        if self.secrets.is_some() {
            self.delete_password()?;
        }
        Ok(())
    }

    /// Store `password` in the keyring (a password that is there is replaced). Blocks.
    ///
    /// # Errors
    ///
    /// [`Refused::Bad`] for an empty or too long password, [`Refused::NoKeyring`], [`Refused::Failed`].
    pub fn set_password(&self, password: String) -> Result<(), Refused> {
        let Some(secrets) = &self.secrets else {
            return Err(Refused::NoKeyring);
        };
        if password.is_empty() || password.len() > MAX_PASSWORD || password.contains('\0') {
            return Err(Refused::Bad(
                "the password is 1 to 1024 bytes without a NUL character",
            ));
        }
        let secret = Secret::new(password).map_err(|e| Refused::Failed(e.to_string()))?;
        self.begin_change();
        let done = secrets.set(&self.key, &secret);
        let known = ask(Some(secrets.as_ref()), &self.key);
        let mut state = self.write();
        state.password = known;
        state.generation += 1;
        state.failure = None;
        drop(state);
        done.map_err(|e| Refused::Failed(e.to_string()))
    }

    /// Delete the password from the keyring. Blocks.
    ///
    /// # Errors
    ///
    /// [`Refused::NoKeyring`], [`Refused::Failed`].
    pub fn delete_password(&self) -> Result<(), Refused> {
        let Some(secrets) = &self.secrets else {
            return Err(Refused::NoKeyring);
        };
        self.begin_change();
        let done = secrets.delete(&self.key);
        let known = ask(Some(secrets.as_ref()), &self.key);
        let mut state = self.write();
        state.password = known;
        state.generation += 1;
        state.failure = None;
        drop(state);
        done.map(|_| ()).map_err(|e| Refused::Failed(e.to_string()))
    }

    /// Count one mail against the hour, or say that the hour is full.
    fn take_slot(&self) -> bool {
        let mut sent = self
            .sent
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let now = Instant::now();
        while sent
            .front()
            .is_some_and(|at| now.duration_since(*at) >= Duration::from_secs(3600))
        {
            sent.pop_front();
        }
        if sent.len() >= self.max_per_hour {
            return false;
        }
        sent.push_back(now);
        true
    }

    /// Send `message`; the generation it read the account in, with the outcome.
    async fn send_one(&self, message: &Message) -> (u64, Result<(), String>) {
        let (account, generation) = {
            let state = self.read();
            (state.account.clone(), state.generation)
        };
        (generation, self.send_as(message, account, generation).await)
    }

    async fn send_as(
        &self,
        message: &Message,
        account: Option<AccountSettings>,
        generation: u64,
    ) -> Result<(), String> {
        let Some(account) = account else {
            return Err("this hub has no mail account".to_owned());
        };
        let Some(secrets) = self.secrets.clone() else {
            return Err("the keyring of this system is not supported".to_owned());
        };
        // The address is checked again: it is set as the one recipient, never copied into a header by hand.
        if !mail::valid_address(&message.to) {
            return Err("the address is not one e-mail address".to_owned());
        }
        if !self.take_slot() {
            return Err(format!(
                "the mail account sent {} mails in the last hour: nothing more for now",
                self.max_per_hour
            ));
        }
        let key = self.key.clone();
        let password = tokio::task::spawn_blocking(move || secrets.get(&key))
            .await
            .map_err(|_| "the keyring could not be asked".to_owned())?
            .map_err(|e| {
                // The keyring's own words go to the console only (they name no secret), the page gets a fixed line.
                eprintln!("note: the password of the mail account is not read: {e}");
                "the keyring could not be read".to_owned()
            })?
            .ok_or_else(|| "the mail account has no password".to_owned())?;
        // The account or the password changed while the keyring was read: this password may not belong to that
        // account (a new one to the old host). Nothing is sent; the next mail reads both again.
        if self.read().generation != generation {
            return Err("the mail account changed while the mail was being sent".to_owned());
        }
        let email = build_message(&account, message)?;
        let transport =
            build_transport(&account, &password, &self.extra_roots, self.connect_timeout)?;
        drop(password);
        use lettre::AsyncTransport;
        match tokio::time::timeout(self.send_timeout, transport.send(email)).await {
            Err(_) => Err("the mail server did not answer in time".to_owned()),
            Ok(Ok(_)) => Ok(()),
            Ok(Err(e)) => Err(reason(&e).to_owned()),
        }
    }
}

impl Transport for SmtpAccount {
    fn send<'a>(&'a self, message: &'a Message) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let (generation, sent) = self.send_one(message).await;
            let mut state = self.write();
            // A mail of an account that changed meanwhile says nothing about the new one.
            if state.generation == generation {
                state.failure = match &sent {
                    Ok(()) => None,
                    Err(why) => Some(Failure {
                        at: jiff::Timestamp::now(),
                        why: why.clone(),
                        until: Instant::now() + self.rest,
                    }),
                };
            }
            sent
        })
    }

    fn ready(&self) -> bool {
        self.read().ready()
    }

    fn resting(&self) -> bool {
        self.read()
            .failure
            .as_ref()
            .is_some_and(|f| Instant::now() < f.until)
    }
}

/// Whether `a` and `b` log in at the same server as the same user: the password of one is the password of the other.
fn same_login(a: &AccountSettings, b: &AccountSettings) -> bool {
    a.host.eq_ignore_ascii_case(&b.host)
        && a.port == b.port
        && a.security == b.security
        && a.user == b.user
}

/// Ask the keyring whether a password is set (blocks).
fn ask(secrets: Option<&dyn SecretStore>, key: &SecretKey) -> Password {
    match secrets.map(|s| s.is_set(key)) {
        Some(Ok(set)) => Password::Known(set),
        _ => Password::NoAccess,
    }
}

/// The mail of `message`: plain text, from the sender of the account, to its one address.
fn build_message(account: &AccountSettings, message: &Message) -> Result<lettre::Message, String> {
    use lettre::message::{header::ContentType, Mailbox};
    let from: Mailbox = account
        .from
        .parse()
        .map_err(|_| "the sender address of the mail account is not one".to_owned())?;
    let to: Mailbox = message
        .to
        .parse()
        .map_err(|_| "the address is not one e-mail address".to_owned())?;
    lettre::Message::builder()
        .from(from)
        .to(to)
        .subject(message.subject.clone())
        .header(ContentType::TEXT_PLAIN)
        .body(message.text.clone())
        .map_err(|_| "the mail could not be written".to_owned())
}

/// The connection to the server of `account`: TLS of its kind, the certificate checked, the login with `password`.
fn build_transport(
    account: &AccountSettings,
    password: &Secret,
    extra_roots: &[Vec<u8>],
    connect_timeout: Duration,
) -> Result<lettre::AsyncSmtpTransport<lettre::Tokio1Executor>, String> {
    use lettre::transport::smtp::authentication::{Credentials, Mechanism};
    use lettre::transport::smtp::client::{Certificate, Tls, TlsParameters};
    use lettre::transport::smtp::extension::ClientId;
    let mut params = TlsParameters::builder(account.host.clone());
    for pem in extra_roots {
        let cert =
            Certificate::from_pem(pem).map_err(|_| "a trusted root is not one".to_owned())?;
        params = params.add_root_certificate(cert);
    }
    let params = params
        .build_rustls()
        .map_err(|_| "no secure connection can be made".to_owned())?;
    let tls = match account.security {
        Security::Tls => Tls::Wrapper(params),
        Security::Starttls => Tls::Required(params),
    };
    Ok(
        lettre::AsyncSmtpTransport::<lettre::Tokio1Executor>::builder_dangerous(
            account.host.clone(),
        )
        .port(account.port)
        .tls(tls)
        .credentials(Credentials::new(
            account.user.clone(),
            password.expose_for_use().to_owned(),
        ))
        .authentication(vec![Mechanism::Plain, Mechanism::Login])
        .timeout(Some(connect_timeout))
        // Not the name of this machine: the server learns nothing of the PC.
        .hello_name(ClientId::Domain("localhost".to_owned()))
        .build(),
    )
}

/// One short line for an error of lettre: fixed words, nothing of the server's answer, its address or the account.
fn reason(e: &lettre::transport::smtp::Error) -> &'static str {
    if e.is_timeout() {
        return "the mail server did not answer in time";
    }
    if e.is_tls() || tls_failed(e) {
        return "no secure connection to the mail server (its certificate or TLS failed)";
    }
    if let Some(code) = e.status() {
        let text = code.to_string();
        if e.is_permanent() && (text == "535" || text == "534" || text == "530") {
            return "the mail server refused the login";
        }
        if e.is_permanent() {
            return "the mail server refused the mail";
        }
        return "the mail server is busy: try again later";
    }
    if e.is_client() {
        // lettre's own words, never the server's: the one case of them that matters is a server without STARTTLS.
        if e.to_string().contains("STARTTLS") {
            return "the mail server offers no STARTTLS: nothing was sent";
        }
        return "the mail server and the hub found no common way to log in";
    }
    if e.is_response() {
        return "the mail server answered something that is not SMTP";
    }
    "the mail server cannot be reached"
}

/// Whether a connection error of lettre is a failed TLS handshake: lettre (rustls) reports one as an error of the
/// connection whose source is the `InvalidData` of tokio-rustls (a certificate that is not trusted, a broken TLS),
/// while a server that cannot be reached is refused, reset or not found.
fn tls_failed(e: &lettre::transport::smtp::Error) -> bool {
    let mut source = std::error::Error::source(e);
    while let Some(s) = source {
        if let Some(io) = s.downcast_ref::<std::io::Error>() {
            return io.kind() == std::io::ErrorKind::InvalidData;
        }
        source = s.source();
    }
    false
}

#[cfg(test)]
mod tests;
