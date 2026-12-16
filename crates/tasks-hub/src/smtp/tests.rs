//! The mail account against a fake SMTP server on loopback: TLS of both kinds with the certificate of
//! `tests/fixtures/smtp-tls` (trusted here only), STARTTLS refused, a login refused, a server that never answers, the
//! limit per hour, and that the password stays in the keyring (never in the settings, an answer or an error).

use std::sync::atomic::{AtomicUsize, Ordering};

use appkit_keyring::{Error as KeyError, MemoryStore};
use base64::Engine as _;
use hub_testkit::scratch::Scratch;
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncWrite, AsyncWriteExt, BufReader};
use tokio::net::TcpListener;

use super::*;

const CA: &[u8] = include_bytes!("../../tests/fixtures/smtp-tls/ca.pem");
const CERT: &[u8] = include_bytes!("../../tests/fixtures/smtp-tls/server.pem");
const KEY: &[u8] = include_bytes!("../../tests/fixtures/smtp-tls/server.key");
const USER: &str = "hub-user";
const PASSWORD: &str = "pa55-w0rd-of-the-test";

/// How the fake server behaves.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Mode {
    /// TLS from the first byte.
    Implicit,
    /// A plain greeting that offers STARTTLS.
    Starttls,
    /// A plain greeting without STARTTLS (and with AUTH, to tempt a client).
    NoStarttls,
    /// Accepts and never says a word.
    Silent,
}

/// What the fake server saw.
#[derive(Default)]
struct Seen {
    /// Each command, with the AUTH line written as `AUTH <tls>` (the login is not kept), DATA as its text.
    lines: Vec<String>,
    /// The text of the mails.
    data: Vec<String>,
}

trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}

fn acceptor() -> tokio_rustls::TlsAcceptor {
    use rustls_pki_types::pem::PemObject;
    use rustls_pki_types::{CertificateDer, PrivateKeyDer};
    let certs: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(CERT)
        .collect::<Result<_, _>>()
        .unwrap();
    let key = PrivateKeyDer::from_pem_slice(KEY).unwrap();
    let config = tokio_rustls::rustls::ServerConfig::builder_with_provider(Arc::new(
        tokio_rustls::rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(certs, key)
    .unwrap();
    tokio_rustls::TlsAcceptor::from(Arc::new(config))
}

/// A fake SMTP server on 127.0.0.1 for one connection at a time; its port and what it saw.
async fn server(mode: Mode) -> (u16, Arc<Mutex<Seen>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Seen::default()));
    let record = Arc::clone(&seen);
    tokio::spawn(async move {
        while let Ok((tcp, _)) = listener.accept().await {
            let record = Arc::clone(&record);
            tokio::spawn(async move {
                let _ = talk(mode, tcp, record).await;
            });
        }
    });
    (port, seen)
}

async fn talk(
    mode: Mode,
    tcp: tokio::net::TcpStream,
    seen: Arc<Mutex<Seen>>,
) -> std::io::Result<()> {
    if mode == Mode::Silent {
        tokio::time::sleep(Duration::from_secs(60)).await;
        return Ok(());
    }
    let tls_acceptor = acceptor();
    let mut tls = mode == Mode::Implicit;
    let stream: Box<dyn Stream> = if tls {
        Box::new(tls_acceptor.accept(tcp).await?)
    } else {
        Box::new(tcp)
    };
    let mut reader = BufReader::new(stream);
    reader.get_mut().write_all(b"220 fake ESMTP\r\n").await?;
    let note = |line: String| seen.lock().unwrap().lines.push(line);
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).await? == 0 {
            return Ok(());
        }
        let line = line.trim_end().to_owned();
        let upper = line.to_ascii_uppercase();
        if upper.starts_with("EHLO") || upper.starts_with("HELO") {
            note("EHLO".into());
            let mut offers = vec!["250-fake"];
            if mode == Mode::Starttls && !tls {
                offers.push("250-STARTTLS");
            }
            if tls || mode == Mode::NoStarttls {
                offers.push("250-AUTH PLAIN LOGIN");
            }
            offers.push("250 8BITMIME");
            let text = offers.join("\r\n") + "\r\n";
            reader.get_mut().write_all(text.as_bytes()).await?;
        } else if upper == "STARTTLS" {
            note("STARTTLS".into());
            reader.get_mut().write_all(b"220 go ahead\r\n").await?;
            let plain = reader.into_inner();
            reader = BufReader::new(Box::new(tls_acceptor.accept(plain).await?) as Box<dyn Stream>);
            tls = true;
        } else if upper.starts_with("AUTH PLAIN") {
            note(format!("AUTH tls={tls}"));
            let given = line.split_whitespace().nth(2).unwrap_or_default();
            let decoded = base64::engine::general_purpose::STANDARD
                .decode(given)
                .unwrap_or_default();
            let want = format!("\0{USER}\0{PASSWORD}");
            if decoded == want.as_bytes() {
                reader.get_mut().write_all(b"235 ok\r\n").await?;
            } else {
                reader
                    .get_mut()
                    .write_all(b"535 5.7.8 no such login, secret-server-words\r\n")
                    .await?;
            }
        } else if upper.starts_with("MAIL FROM") || upper.starts_with("RCPT TO") {
            note(line.clone());
            reader.get_mut().write_all(b"250 ok\r\n").await?;
        } else if upper == "DATA" {
            note("DATA".into());
            reader.get_mut().write_all(b"354 go\r\n").await?;
            let mut text = String::new();
            loop {
                let mut part = String::new();
                if reader.read_line(&mut part).await? == 0 {
                    return Ok(());
                }
                if part == ".\r\n" {
                    break;
                }
                text.push_str(&part);
            }
            seen.lock().unwrap().data.push(text);
            reader.get_mut().write_all(b"250 queued\r\n").await?;
        } else if upper == "QUIT" {
            note("QUIT".into());
            reader.get_mut().write_all(b"221 bye\r\n").await?;
            return Ok(());
        } else {
            note(line.clone());
            reader.get_mut().write_all(b"502 no\r\n").await?;
        }
    }
}

/// A keyring that counts the questions it was asked.
#[derive(Default)]
struct Counting {
    inner: MemoryStore,
    asked: AtomicUsize,
}

impl SecretStore for Counting {
    fn set(&self, key: &SecretKey, secret: &Secret) -> Result<(), KeyError> {
        self.asked.fetch_add(1, Ordering::SeqCst);
        self.inner.set(key, secret)
    }
    fn get(&self, key: &SecretKey) -> Result<Option<Secret>, KeyError> {
        self.asked.fetch_add(1, Ordering::SeqCst);
        self.inner.get(key)
    }
    fn delete(&self, key: &SecretKey) -> Result<bool, KeyError> {
        self.asked.fetch_add(1, Ordering::SeqCst);
        self.inner.delete(key)
    }
}

fn settings(port: u16, security: Security) -> AccountSettings {
    AccountSettings {
        host: "localhost".into(),
        port,
        security,
        user: USER.into(),
        from: "hub@example.org".into(),
    }
}

/// An account with `settings` and the password set, in the settings of `dir` and a keyring of memory.
fn account(dir: &Scratch, settings: AccountSettings, store: Arc<dyn SecretStore>) -> SmtpAccount {
    let account = SmtpAccount::open(Arc::new(SettingsFile::new(dir.to_path_buf())), Some(store))
        .with_test_root(CA)
        .with_test_limits(Duration::from_secs(5), Duration::from_secs(10), 10);
    account.set_account(settings).unwrap();
    account.set_password(PASSWORD.into()).unwrap();
    account
}

fn message(to: &str) -> Message {
    Message {
        to: to.into(),
        subject: "Reminders: 1".into(),
        text: "2026-12-20  Call Anna  (pub/call)\n".into(),
    }
}

fn lines(seen: &Arc<Mutex<Seen>>) -> Vec<String> {
    seen.lock().unwrap().lines.clone()
}

#[tokio::test]
async fn a_mail_goes_over_starttls_with_the_login_only_after_tls_to_one_address() {
    let dir = Scratch::new("smtp-starttls");
    let (port, seen) = server(Mode::Starttls).await;
    let a = account(
        &dir,
        settings(port, Security::Starttls),
        Arc::new(MemoryStore::new()),
    );
    assert!(a.ready());
    a.send(&message("anna@example.org")).await.unwrap();
    let said = lines(&seen);
    let starttls = said.iter().position(|l| l == "STARTTLS").expect("STARTTLS");
    let auth = said
        .iter()
        .position(|l| l.starts_with("AUTH"))
        .expect("AUTH");
    assert!(starttls < auth, "{said:?}");
    assert_eq!(said[auth], "AUTH tls=true");
    let rcpt: Vec<&String> = said.iter().filter(|l| l.starts_with("RCPT TO")).collect();
    assert_eq!(rcpt, ["RCPT TO:<anna@example.org>"], "{said:?}");
    assert!(
        said.iter().any(|l| l == "MAIL FROM:<hub@example.org>"),
        "{said:?}"
    );
    let data = seen.lock().unwrap().data.join("");
    assert!(data.contains("Subject: Reminders: 1"), "{data}");
    assert!(data.contains("Call Anna  (pub/call)"), "{data}");
    assert!(!data.contains(PASSWORD));
}

#[tokio::test]
async fn a_mail_goes_over_implicit_tls() {
    let dir = Scratch::new("smtp-implicit");
    let (port, seen) = server(Mode::Implicit).await;
    let a = account(
        &dir,
        settings(port, Security::Tls),
        Arc::new(MemoryStore::new()),
    );
    a.send(&message("anna@example.org")).await.unwrap();
    assert!(lines(&seen).contains(&"AUTH tls=true".to_owned()));
    assert_eq!(seen.lock().unwrap().data.len(), 1);
}

#[tokio::test]
async fn a_server_without_starttls_gets_neither_the_login_nor_the_mail() {
    let dir = Scratch::new("smtp-no-starttls");
    let (port, seen) = server(Mode::NoStarttls).await;
    let a = account(
        &dir,
        settings(port, Security::Starttls),
        Arc::new(MemoryStore::new()),
    );
    let why = a.send(&message("anna@example.org")).await.unwrap_err();
    assert_eq!(why, "the mail server offers no STARTTLS: nothing was sent");
    let said = lines(&seen);
    assert!(
        !said
            .iter()
            .any(|l| l.starts_with("AUTH") || l.starts_with("MAIL")),
        "{said:?}"
    );
}

#[tokio::test]
async fn a_certificate_that_is_not_trusted_ends_the_mail_before_the_login() {
    let dir = Scratch::new("smtp-untrusted");
    let (port, seen) = server(Mode::Starttls).await;
    // The same account without the test's root: only webpki-roots, which do not know the test's CA.
    let a = SmtpAccount::open(
        Arc::new(SettingsFile::new(dir.to_path_buf())),
        Some(Arc::new(MemoryStore::new())),
    )
    .with_test_limits(Duration::from_secs(5), Duration::from_secs(10), 10);
    a.set_account(settings(port, Security::Starttls)).unwrap();
    a.set_password(PASSWORD.into()).unwrap();
    let why = a.send(&message("anna@example.org")).await.unwrap_err();
    assert!(why.starts_with("no secure connection"), "{why}");
    assert!(!lines(&seen).iter().any(|l| l.starts_with("AUTH")));
}

#[tokio::test]
async fn a_refused_login_is_one_line_without_the_words_of_the_server_or_the_account() {
    let dir = Scratch::new("smtp-refused");
    let (port, seen) = server(Mode::Starttls).await;
    let store: Arc<dyn SecretStore> = Arc::new(MemoryStore::new());
    let a = account(&dir, settings(port, Security::Starttls), Arc::clone(&store));
    a.set_password("not-the-password".into()).unwrap();
    let why = a.send(&message("anna@example.org")).await.unwrap_err();
    assert_eq!(why, "the mail server refused the login");
    assert!(!lines(&seen).iter().any(|l| l.starts_with("MAIL")));
    for secret in [
        "secret-server-words",
        "localhost",
        USER,
        "not-the-password",
        PASSWORD,
    ] {
        assert!(!why.contains(secret), "{why}");
    }
}

#[tokio::test]
async fn a_failed_mail_is_shown_with_its_line_and_rests_the_account_until_it_is_changed_or_sends() {
    let dir = Scratch::new("smtp-failure");
    let (port, _) = server(Mode::Starttls).await;
    let store: Arc<dyn SecretStore> = Arc::new(MemoryStore::new());
    let a = account(&dir, settings(port, Security::Starttls), Arc::clone(&store))
        .with_test_rest(Duration::from_secs(3600));
    assert!(!a.resting());
    assert!(a.view()["last_failure"].is_null());
    a.set_password("not-the-password".into()).unwrap();
    a.send(&message("anna@example.org")).await.unwrap_err();
    assert!(a.resting(), "the scheduler leaves it alone");
    assert!(a.ready(), "a mail the person sends still goes out");
    let failure = &a.view()["last_failure"];
    assert_eq!(failure["why"], "the mail server refused the login");
    assert!(
        failure["at"]
            .as_str()
            .unwrap()
            .parse::<jiff::Timestamp>()
            .is_ok(),
        "{failure}"
    );
    // A new password ends the rest; a mail that goes out clears the failure.
    a.set_password(PASSWORD.into()).unwrap();
    assert!(!a.resting());
    assert!(a.view()["last_failure"].is_null());
    a.set_password("not-the-password".into()).unwrap();
    a.send(&message("anna@example.org")).await.unwrap_err();
    a.set_account(settings(port, Security::Starttls)).unwrap();
    assert!(!a.resting(), "a changed account ends it too");
    a.set_password(PASSWORD.into()).unwrap();
    a.send(&message("anna@example.org")).await.unwrap();
    assert!(a.view()["last_failure"].is_null());
    // A rest that is over is over, the failure stays shown until a mail goes out.
    let short =
        account(&dir, settings(port, Security::Starttls), store).with_test_rest(Duration::ZERO);
    short.delete_password().unwrap();
    short.send(&message("anna@example.org")).await.unwrap_err();
    assert!(!short.resting());
    assert_eq!(
        short.view()["last_failure"]["why"],
        "the mail account has no password"
    );
}

#[tokio::test]
async fn a_server_that_never_answers_ends_in_time() {
    let dir = Scratch::new("smtp-silent");
    let (port, _) = server(Mode::Silent).await;
    let a = SmtpAccount::open(
        Arc::new(SettingsFile::new(dir.to_path_buf())),
        Some(Arc::new(MemoryStore::new())),
    )
    .with_test_root(CA)
    // The connection succeeds (lettre bounds only that); the greeting never comes, so the limit of the whole mail ends it.
    .with_test_limits(Duration::from_millis(300), Duration::from_secs(1), 10);
    a.set_account(settings(port, Security::Starttls)).unwrap();
    a.set_password(PASSWORD.into()).unwrap();
    let started = Instant::now();
    let why = a.send(&message("anna@example.org")).await.unwrap_err();
    assert_eq!(why, "the mail server did not answer in time");
    assert!(
        started.elapsed() < Duration::from_secs(3),
        "{:?}",
        started.elapsed()
    );
}

#[tokio::test]
async fn the_limit_per_hour_stops_mails_before_they_reach_the_server() {
    let dir = Scratch::new("smtp-limit");
    let (port, seen) = server(Mode::Implicit).await;
    let a = account(
        &dir,
        settings(port, Security::Tls),
        Arc::new(MemoryStore::new()),
    )
    .with_test_limits(Duration::from_secs(5), Duration::from_secs(10), 2);
    a.send(&message("anna@example.org")).await.unwrap();
    a.send(&message("anna@example.org")).await.unwrap();
    let why = a.send(&message("anna@example.org")).await.unwrap_err();
    assert!(why.contains("in the last hour"), "{why}");
    assert_eq!(seen.lock().unwrap().data.len(), 2);
}

#[tokio::test]
async fn a_second_address_is_never_a_recipient() {
    let dir = Scratch::new("smtp-two");
    let (port, seen) = server(Mode::Implicit).await;
    let a = account(
        &dir,
        settings(port, Security::Tls),
        Arc::new(MemoryStore::new()),
    );
    for to in [
        "anna@example.org, eve@example.org",
        "anna@example.org\r\nBcc: eve@example.org",
        "<eve@example.org>",
    ] {
        assert!(a.send(&message(to)).await.is_err(), "{to:?}");
    }
    assert!(lines(&seen).is_empty(), "{:?}", lines(&seen));
}

#[test]
fn a_line_break_in_the_subject_adds_no_header() {
    // The subject comes from task titles: a title with a line break must not become a header of its own.
    let settings = settings(465, Security::Tls);
    let mail = build_message(
        &settings,
        &Message {
            to: "anna@example.org".into(),
            subject: "Call Anna\r\nBcc: eve@example.org".into(),
            text: "x\n".into(),
        },
    )
    .unwrap();
    let raw = String::from_utf8(mail.formatted()).unwrap();
    let head = raw.split("\r\n\r\n").next().unwrap();
    assert!(
        !head
            .lines()
            .any(|l| l.to_ascii_lowercase().starts_with("bcc:")),
        "{head}"
    );
    let names: Vec<&str> = head
        .lines()
        .map(|l| l.split(':').next().unwrap_or(""))
        .collect();
    assert_eq!(
        names,
        [
            "From",
            "To",
            "Subject",
            "Content-Type",
            "Content-Transfer-Encoding",
            "MIME-Version",
            "Date"
        ],
        "{head}"
    );
}

#[test]
fn the_password_is_in_the_keyring_and_never_in_the_settings_or_the_view() {
    let dir = Scratch::new("smtp-keyring");
    let store = Arc::new(MemoryStore::new());
    let a = account(
        &dir,
        settings(465, Security::Tls),
        Arc::clone(&store) as Arc<dyn SecretStore>,
    );
    let file = std::fs::read_to_string(dir.join("config.json")).unwrap();
    assert!(file.contains("\"mail\""), "{file}");
    assert!(!file.contains(PASSWORD), "{file}");
    let view = a.view().to_string();
    assert!(!view.contains(PASSWORD), "{view}");
    assert_eq!(a.view()["password_set"], true);
    assert_eq!(a.view()["ready"], true);
    let key = SecretKey::new("tasks-desktop", KEY_ACCOUNT).unwrap();
    assert_eq!(store.get(&key).unwrap().unwrap().expose_for_use(), PASSWORD);

    // Deleted: not ready; removed: neither the account nor the password is left.
    a.delete_password().unwrap();
    assert_eq!(a.view()["password_set"], false);
    assert!(!a.ready());
    a.set_password(PASSWORD.into()).unwrap();
    a.remove().unwrap();
    assert!(store.get(&key).unwrap().is_none());
    assert_eq!(a.view()["account"], Value::Null);
    let file = std::fs::read_to_string(dir.join("config.json")).unwrap();
    assert!(!file.contains("\"mail\""), "{file}");
}

#[test]
fn a_hub_without_an_account_never_asks_the_keyring() {
    let dir = Scratch::new("smtp-unasked");
    let store = Arc::new(Counting::default());
    let a = SmtpAccount::open(
        Arc::new(SettingsFile::new(dir.to_path_buf())),
        Some(Arc::clone(&store) as Arc<dyn SecretStore>),
    );
    assert_eq!(store.asked.load(Ordering::SeqCst), 0);
    assert_eq!(a.view()["keyring"], "ok");
    assert!(!a.ready());
    // An account is set up: now it is asked.
    a.set_account(settings(465, Security::Tls)).unwrap();
    assert!(store.asked.load(Ordering::SeqCst) > 0);
    assert_eq!(a.view()["password_set"], false);

    // A hub that starts with an account asks once.
    let again = Arc::new(Counting::default());
    let b = SmtpAccount::open(
        Arc::new(SettingsFile::new(dir.to_path_buf())),
        Some(Arc::clone(&again) as Arc<dyn SecretStore>),
    );
    assert_eq!(again.asked.load(Ordering::SeqCst), 1);
    assert_eq!(b.view()["account"]["host"], "localhost");
}

#[test]
fn a_keyring_that_refuses_or_is_missing_is_said_and_keeps_nothing() {
    let dir = Scratch::new("smtp-no-keyring");
    let a = SmtpAccount::open(
        Arc::new(SettingsFile::new(dir.to_path_buf())),
        Some(Arc::new(MemoryStore::unavailable())),
    );
    // A keyring that cannot delete a password of another server takes no account.
    assert!(matches!(
        a.set_account(settings(465, Security::Tls)),
        Err(Refused::Failed(_))
    ));
    assert_eq!(a.view()["account"], Value::Null);
    assert_eq!(a.view()["keyring"], "no_access");
    assert!(matches!(
        a.set_password(PASSWORD.into()),
        Err(Refused::Failed(_))
    ));
    assert!(!a.ready());

    let none = SmtpAccount::open(Arc::new(SettingsFile::new(dir.to_path_buf())), None);
    assert_eq!(none.view()["keyring"], "not_supported");
    assert_eq!(none.set_password(PASSWORD.into()), Err(Refused::NoKeyring));
}

#[test]
fn an_account_is_checked_field_by_field_and_a_password_in_the_settings_is_refused() {
    let good = settings(587, Security::Starttls);
    assert_eq!(good.check(), Ok(()));
    for (bad, field) in [
        (
            AccountSettings {
                host: "smtp.example.org:25".into(),
                ..good.clone()
            },
            "host",
        ),
        (
            AccountSettings {
                host: "user@smtp.example.org".into(),
                ..good.clone()
            },
            "host",
        ),
        (
            AccountSettings {
                host: String::new(),
                ..good.clone()
            },
            "host",
        ),
        (
            AccountSettings {
                port: 0,
                ..good.clone()
            },
            "port",
        ),
        (
            AccountSettings {
                user: String::new(),
                ..good.clone()
            },
            "user",
        ),
        (
            AccountSettings {
                user: "a\r\nb".into(),
                ..good.clone()
            },
            "user",
        ),
        (
            AccountSettings {
                from: "a@b.org, c@d.org".into(),
                ..good.clone()
            },
            "from",
        ),
    ] {
        assert!(bad.check().unwrap_err().starts_with(field), "{field}");
    }
    // No plain kind of connection, and no password next to the account.
    assert!(serde_json::from_str::<AccountSettings>(
        r#"{"host":"h.example.org","port":25,"security":"none","user":"u","from":"a@b.org"}"#
    )
    .is_err());
    assert!(serde_json::from_str::<AccountSettings>(
        r#"{"host":"h.example.org","port":465,"security":"tls","user":"u","from":"a@b.org","password":"x"}"#
    )
    .is_err());
    // The empty password and one with a NUL are refused before the keyring.
    let dir = Scratch::new("smtp-bad-password");
    let a = SmtpAccount::open(
        Arc::new(SettingsFile::new(dir.to_path_buf())),
        Some(Arc::new(MemoryStore::new())),
    );
    assert!(matches!(
        a.set_password(String::new()),
        Err(Refused::Bad(_))
    ));
    assert!(matches!(
        a.set_password("a\0b".into()),
        Err(Refused::Bad(_))
    ));
}

/// A keyring whose next `get` waits, once armed, until the test lets it go (a change can happen meanwhile).
#[derive(Default)]
struct Gate {
    inner: MemoryStore,
    wait: Mutex<Option<(std::sync::mpsc::Sender<()>, std::sync::mpsc::Receiver<()>)>>,
}

impl Gate {
    /// Arm the next `get`: the first receiver says it began, the sender lets it go on.
    fn arm(&self) -> (std::sync::mpsc::Receiver<()>, std::sync::mpsc::Sender<()>) {
        let (began, began_rx) = std::sync::mpsc::channel();
        let (go, go_rx) = std::sync::mpsc::channel();
        *self.wait.lock().unwrap() = Some((began, go_rx));
        (began_rx, go)
    }
}

impl SecretStore for Gate {
    fn set(&self, key: &SecretKey, secret: &Secret) -> Result<(), KeyError> {
        self.inner.set(key, secret)
    }
    fn get(&self, key: &SecretKey) -> Result<Option<Secret>, KeyError> {
        let armed = self.wait.lock().unwrap().take();
        if let Some((began, go)) = armed {
            began.send(()).unwrap();
            go.recv().unwrap();
        }
        self.inner.get(key)
    }
    fn delete(&self, key: &SecretKey) -> Result<bool, KeyError> {
        self.inner.delete(key)
    }
}

#[test]
fn a_change_of_host_port_tls_or_user_deletes_the_password_and_a_new_sender_keeps_it() {
    let dir = Scratch::new("smtp-moved");
    let store = Arc::new(MemoryStore::new());
    let key = SecretKey::new("tasks-desktop", KEY_ACCOUNT).unwrap();
    let base = settings(465, Security::Tls);
    let a = account(
        &dir,
        base.clone(),
        Arc::clone(&store) as Arc<dyn SecretStore>,
    );
    a.set_account(AccountSettings {
        from: "other@example.org".into(),
        ..base.clone()
    })
    .unwrap();
    assert_eq!(a.view()["password_set"], true, "only the sender changed");
    for moved in [
        AccountSettings {
            host: "smtp.example.org".into(),
            ..base.clone()
        },
        AccountSettings {
            port: 587,
            ..base.clone()
        },
        AccountSettings {
            security: Security::Starttls,
            ..base.clone()
        },
        AccountSettings {
            user: "someone-else".into(),
            ..base.clone()
        },
    ] {
        a.set_account(base.clone()).unwrap();
        a.set_password(PASSWORD.into()).unwrap();
        a.set_account(moved.clone()).unwrap();
        assert_eq!(a.view()["password_set"], false, "{moved:?}");
        assert!(store.get(&key).unwrap().is_none(), "{moved:?}");
        assert!(!a.ready(), "{moved:?}");
    }
}

#[tokio::test]
async fn a_change_while_the_password_is_read_sends_nothing_and_rests_nothing() {
    let dir = Scratch::new("smtp-race");
    let (port, seen) = server(Mode::Implicit).await;
    let gate = Arc::new(Gate::default());
    let a = Arc::new(account(
        &dir,
        settings(port, Security::Tls),
        Arc::clone(&gate) as Arc<dyn SecretStore>,
    ));
    let (began, go) = gate.arm();
    let sender = {
        let a = Arc::clone(&a);
        tokio::spawn(async move { a.send(&message("anna@example.org")).await })
    };
    tokio::task::spawn_blocking(move || began.recv().unwrap())
        .await
        .unwrap();
    // The password is replaced while the mail of the old one reads the keyring.
    a.set_password("a-new-password-of-the-test".into()).unwrap();
    go.send(()).unwrap();
    let why = sender.await.unwrap().unwrap_err();
    assert!(why.contains("changed"), "{why}");
    assert!(
        lines(&seen).iter().all(|l| !l.starts_with("AUTH")),
        "{:?}",
        lines(&seen)
    );
    assert_eq!(a.view()["last_failure"], Value::Null);
    assert!(
        !a.resting(),
        "a change ends the rest, also for a mail that ran"
    );
}

/// A keyring whose `get` fails once it is broken.
#[derive(Default)]
struct Breaks {
    inner: MemoryStore,
    broken: std::sync::atomic::AtomicBool,
}

impl SecretStore for Breaks {
    fn set(&self, key: &SecretKey, secret: &Secret) -> Result<(), KeyError> {
        self.inner.set(key, secret)
    }
    fn get(&self, key: &SecretKey) -> Result<Option<Secret>, KeyError> {
        if self.broken.load(Ordering::SeqCst) {
            return Err(KeyError::BadData);
        }
        self.inner.get(key)
    }
    fn delete(&self, key: &SecretKey) -> Result<bool, KeyError> {
        self.inner.delete(key)
    }
}

#[tokio::test]
async fn a_keyring_that_fails_while_a_mail_is_sent_is_one_fixed_line() {
    let dir = Scratch::new("smtp-keyring-fails");
    let (port, seen) = server(Mode::Implicit).await;
    let store = Arc::new(Breaks::default());
    let a = account(
        &dir,
        settings(port, Security::Tls),
        Arc::clone(&store) as Arc<dyn SecretStore>,
    );
    store.broken.store(true, Ordering::SeqCst);
    let why = a.send(&message("anna@example.org")).await.unwrap_err();
    assert_eq!(why, "the keyring could not be read");
    assert_eq!(
        a.view()["last_failure"]["why"],
        "the keyring could not be read"
    );
    assert!(lines(&seen).is_empty(), "{:?}", lines(&seen));
}
