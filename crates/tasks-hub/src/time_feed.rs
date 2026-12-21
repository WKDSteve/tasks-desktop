//! The calendar entries of a vault under an address of this PC (`http://127.0.0.1:<port>/feed/<token>.ics`), for a
//! calendar program that subscribes to addresses instead of files. The text is the one of the calendar file
//! (`crate::time_export`): times, and "busy" for the titles unless the person says otherwise.
//!
//! It is a listener of its own, not a route of the hub: the guard of the hub answers nobody without a session, and a
//! calendar program has none. So nothing but this one document can be reached here. **Off until the person switches it
//! on**, and then:
//!
//! - it binds `127.0.0.1` only (`SRV-01`); another machine cannot reach it;
//! - the address holds a token of 256 random bits. The token is a secret: it is in the keyring of the system only, never
//!   in the settings, a log or an error; a new one makes the old address dead at once;
//! - whatever is not the address (another path, another `Host`, a page of another site) gets the same `404`;
//! - a request is one head of at most 8 KiB within 10 s, at most 8 connections at a time, at most 60 answers a minute,
//!   and the engine is asked only when an entry changed or an hour began.

use std::collections::{BTreeMap, HashMap};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{Clock, RateLimiter, Secret, SystemClock, TOKEN_BYTES};
use appkit_keyring::{SecretKey, SecretStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};

use crate::engine::Engine;
use crate::time_export::{ask, window, Titles, DEFAULT_AHEAD, DEFAULT_BACK};

/// The longest head of a request, in bytes, and how long a program may take to send it.
const MAX_HEAD: usize = 8 * 1024;
const HEAD_TIME: Duration = Duration::from_secs(10);
/// How long a program may take to read the answer.
const WRITE_TIME: Duration = Duration::from_secs(30);
const MAX_CONNECTIONS: usize = 8;
/// Answers a minute; what is refused for its address is counted apart, so that it does not use up those of the program
/// that subscribed.
const MAX_ANSWERS: usize = 60;
/// How long until a port that was taken is tried again.
const AGAIN: Duration = Duration::from_secs(15);

/// What the person chooses; the rest of the address is the hub's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Wish {
    #[serde(default = "default_back")]
    pub back: u16,
    #[serde(default = "default_ahead")]
    pub ahead: u16,
    #[serde(default)]
    pub titles: Titles,
}

fn default_back() -> u16 {
    DEFAULT_BACK
}

fn default_ahead() -> u16 {
    DEFAULT_AHEAD
}

/// A feed that is on, as the settings keep it. Never the token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Feed {
    /// 16 hex digits; the account of the token in the keyring is `feed-<id>`.
    pub id: String,
    pub port: u16,
    #[serde(flatten)]
    pub wish: Wish,
}

/// The feeds of the settings, by the folder of the vault.
pub type FeedByVault = BTreeMap<String, Feed>;

/// Why a change was not made.
#[derive(Debug, PartialEq, Eq)]
pub enum Refused {
    /// What the person asked for is not possible; one line.
    Bad(&'static str),
    /// This system has no keyring, so there is no place for the token.
    NoKeyring,
    /// The feed is off.
    Off,
    /// Something of this machine failed; one line.
    Failed(String),
}

/// What the page is told besides the settings.
#[derive(Debug, Clone, Default)]
struct Told {
    /// Why it does not answer now.
    error: Option<String>,
    /// When a program last got the calendar (or heard that it is unchanged).
    asked: Option<jiff::Timestamp>,
}

/// The feeds of this device.
pub struct TimeFeed {
    dir: PathBuf,
    /// The one writer of the settings file.
    gate: Arc<tokio::sync::Mutex<()>>,
    secrets: Option<Arc<dyn SecretStore>>,
    told: Mutex<HashMap<String, Told>>,
    /// Counts the changes of the settings: whoever listens looks at them again.
    changes: tokio::sync::watch::Sender<u64>,
}

fn failed(why: &str) -> Refused {
    Refused::Failed(why.to_owned())
}

/// The ports a feed takes one of: below those the systems hand out on their own (from 32768 on Linux, 49152 on Windows and
/// macOS), so that the address is not taken by a connection of another program after the next start.
const PORTS: std::ops::Range<u16> = 20_000..32_000;

/// A port of the loopback that is free now. The feed keeps it, so that the address stays the same.
fn free_port() -> Result<u16, Refused> {
    for _ in 0..50 {
        let mut bytes = [0_u8; 2];
        getrandom::fill(&mut bytes).map_err(|_| failed("no random number for the port"))?;
        let port = PORTS.start + u16::from_le_bytes(bytes) % (PORTS.end - PORTS.start);
        // one that another program has, or the system keeps for itself, is refused here
        if std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Ok(port);
        }
    }
    Err(failed("this machine gave no port"))
}

fn address(port: u16, token: &Secret) -> String {
    format!("http://127.0.0.1:{port}/feed/{}.ics", token.to_hex())
}

impl TimeFeed {
    #[must_use]
    pub fn new(
        dir: PathBuf,
        gate: Arc<tokio::sync::Mutex<()>>,
        secrets: Option<Arc<dyn SecretStore>>,
    ) -> Self {
        Self {
            dir,
            gate,
            secrets,
            told: Mutex::default(),
            changes: tokio::sync::watch::Sender::new(0),
        }
    }

    fn told(&self) -> std::sync::MutexGuard<'_, HashMap<String, Told>> {
        self.told
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn tell(&self, vault: &str, error: Option<String>) {
        self.told().entry(vault.to_owned()).or_default().error = error;
    }

    fn load(&self) -> Result<crate::config::FileConfig, Refused> {
        crate::config::load_file(&self.dir).map_err(|_| failed("the settings file cannot be read"))
    }

    /// The feed of `vault`; none: it is off. Blocking.
    ///
    /// # Errors
    ///
    /// The settings file cannot be read.
    pub fn feed(&self, vault: &str) -> Result<Option<Feed>, Refused> {
        Ok(self
            .load()?
            .app
            .time_feed
            .get(vault)
            .filter(|f| window(f.wish.back, f.wish.ahead).is_ok() && f.port != 0)
            .cloned())
    }

    fn key(id: &str) -> Result<SecretKey, Refused> {
        SecretKey::new(crate::IDENTITY.app, &format!("feed-{id}"))
            .map_err(|_| failed("the name of the keyring entry is not valid"))
    }

    fn store(&self) -> Result<&dyn SecretStore, Refused> {
        self.secrets.as_deref().ok_or(Refused::NoKeyring)
    }

    #[must_use]
    pub fn has_keyring(&self) -> bool {
        self.secrets.is_some()
    }

    /// Make a token and keep it for the feed `id`.
    fn new_token(&self, id: &str) -> Result<(), Refused> {
        let token =
            Secret::generate(TOKEN_BYTES).map_err(|_| failed("no random number for the token"))?;
        let secret = appkit_keyring::Secret::new(token.to_hex())
            .map_err(|_| failed("the keyring does not take the token"))?;
        self.store()?
            .set(&Self::key(id)?, &secret)
            .map_err(|_| failed("the keyring did not keep the token"))
    }

    fn token(&self, id: &str) -> Result<Secret, Refused> {
        let kept = self
            .store()?
            .get(&Self::key(id)?)
            .map_err(|_| failed("the keyring could not be asked for the token"))?;
        kept.and_then(|s| Secret::from_hex(s.expose_for_use(), TOKEN_BYTES))
            .ok_or_else(|| failed("the token is gone from the keyring: make a new address"))
    }

    fn changed(&self, vault: &str) {
        self.told().remove(vault);
        self.changes.send_modify(|n| *n = n.wrapping_add(1));
    }

    /// Switch the feed of `vault` on with `wish`; one that is on keeps its address. Blocking.
    ///
    /// # Errors
    ///
    /// Nothing was changed.
    pub fn on(&self, vault: &str, wish: Wish) -> Result<(), Refused> {
        window(wish.back, wish.ahead).map_err(Refused::Bad)?;
        let store = self.store()?;
        let _gate = self.gate.blocking_lock();
        let mut file = self.load()?;
        let made = if let Some(feed) = file.app.time_feed.get_mut(vault) {
            feed.wish = wish;
            None
        } else {
            let id = Secret::generate(8)
                .map_err(|_| failed("no random number for the id"))?
                .to_hex();
            let port = free_port()?;
            self.new_token(&id)?;
            let key = Self::key(&id)?;
            let feed = Feed { id, port, wish };
            file.app.time_feed.insert(vault.to_owned(), feed);
            Some(key)
        };
        if let Err(why) = crate::config::save_file(&self.dir, &file) {
            // the token of a feed that is not kept must not stay
            if let Some(key) = made {
                let _ = store.delete(&key);
            }
            return Err(Refused::Failed(why));
        }
        self.changed(vault);
        Ok(())
    }

    /// Give the feed of `vault` a new address; the old one is dead at once. Blocking.
    ///
    /// # Errors
    ///
    /// The old address holds.
    pub fn renew(&self, vault: &str) -> Result<(), Refused> {
        let _gate = self.gate.blocking_lock();
        let feed = self.feed(vault)?.ok_or(Refused::Off)?;
        self.new_token(&feed.id)?;
        self.changed(vault);
        Ok(())
    }

    /// Switch the feed of `vault` off and forget its address. Blocking.
    ///
    /// # Errors
    ///
    /// The settings cannot be written: it is still on.
    pub fn off(&self, vault: &str) -> Result<(), Refused> {
        let _gate = self.gate.blocking_lock();
        let mut file = self.load()?;
        let Some(feed) = file.app.time_feed.remove(vault) else {
            return Ok(());
        };
        crate::config::save_file(&self.dir, &file).map_err(Refused::Failed)?;
        self.changed(vault);
        // off either way: without its entry in the settings the token opens nothing
        if let (Some(store), Ok(key)) = (self.secrets.as_deref(), Self::key(&feed.id)) {
            let _ = store.delete(&key);
        }
        Ok(())
    }

    /// The whole address, for the person to copy. Blocking.
    ///
    /// # Errors
    ///
    /// The feed is off, or the keyring has no token for it.
    pub fn address(&self, vault: &str) -> Result<String, Refused> {
        let feed = self.feed(vault)?.ok_or(Refused::Off)?;
        Ok(address(feed.port, &self.token(&feed.id)?))
    }

    /// The state for the page, without the address. Blocking.
    ///
    /// # Errors
    ///
    /// As [`Self::feed`].
    pub fn view(&self, vault: &str) -> Result<Value, Refused> {
        let feed = self.feed(vault)?;
        let told = self.told().get(vault).cloned().unwrap_or_default();
        Ok(json!({
            "feed": feed.map(|f| f.wish),
            "keyring": self.has_keyring(),
            "error": told.error,
            "asked": told.asked.map(|at| at.to_string()),
        }))
    }

    /// Answer at the address of `vault` for as long as this runs, by the settings as they are at any moment (`seen`
    /// counts the changes of the day files).
    pub async fn serve(
        self: Arc<Self>,
        engine: Arc<dyn Engine>,
        vault: String,
        seen: Arc<AtomicU64>,
    ) {
        let mut changes = self.changes.subscribe();
        loop {
            // marked as seen before the settings are read: a change that comes while they are is another turn
            changes.borrow_and_update();
            let (this, of) = (Arc::clone(&self), vault.clone());
            let plan = tokio::task::spawn_blocking(move || {
                let Some(feed) = this.feed(&of)? else {
                    return Ok(None);
                };
                let token = this.token(&feed.id)?;
                Ok(Some((feed, token)))
            })
            .await
            .unwrap_or_else(|_| Err(failed("the hub stopped unexpectedly")));
            let again = match plan {
                Ok(None) => None,
                Ok(Some((feed, token))) => {
                    let desk = Desk {
                        owner: Arc::clone(&self),
                        engine: Arc::clone(&engine),
                        vault: vault.clone(),
                        seen: Arc::clone(&seen),
                        good: limiter(),
                        bad: limiter(),
                        held: tokio::sync::Mutex::default(),
                        feed,
                        token,
                    };
                    // a change of the settings ends the listener and every connection it has
                    tokio::select! {
                        why = listen(Arc::new(desk)) => self.tell(&vault, Some(why)),
                        _ = changes.changed() => continue,
                    }
                    Some(AGAIN)
                }
                Err(why) => {
                    self.tell(&vault, Some(say(&why)));
                    Some(AGAIN)
                }
            };
            let wait = async {
                match again {
                    Some(time) => tokio::time::sleep(time).await,
                    None => std::future::pending().await,
                }
            };
            tokio::select! {
                () = wait => {}
                _ = changes.changed() => {}
            }
        }
    }
}

/// One line for the person.
#[must_use]
pub fn say(why: &Refused) -> String {
    match why {
        Refused::Bad(why) => (*why).to_owned(),
        Refused::NoKeyring => "this system has no keyring for the address".to_owned(),
        Refused::Off => "the address is switched off".to_owned(),
        Refused::Failed(why) => why.clone(),
    }
}

fn limiter() -> RateLimiter {
    let clock: Arc<dyn Clock> = Arc::new(SystemClock::new());
    RateLimiter::new(clock, MAX_ANSWERS, Duration::from_secs(60))
}

/// The calendar as it was made last.
struct Held {
    /// What it was made of: the changes seen, the day, and the hour (for a vault that cannot be watched).
    of: (u64, jiff::civil::Date, i8),
    text: Arc<str>,
    etag: String,
    modified: jiff::Timestamp,
}

/// What one listener needs to answer.
struct Desk {
    owner: Arc<TimeFeed>,
    engine: Arc<dyn Engine>,
    vault: String,
    seen: Arc<AtomicU64>,
    feed: Feed,
    token: Secret,
    good: RateLimiter,
    bad: RateLimiter,
    held: tokio::sync::Mutex<Option<Held>>,
}

/// Listen until that fails; the answer is why.
async fn listen(desk: Arc<Desk>) -> String {
    let port = desk.feed.port;
    let listener = match TcpListener::bind(("127.0.0.1", port)).await {
        Ok(listener) => listener,
        Err(_) => return format!("the port {port} is taken by another program: switch the address off and on again for another one"),
    };
    desk.owner.tell(&desk.vault, None);
    let places = Arc::new(tokio::sync::Semaphore::new(MAX_CONNECTIONS));
    // dropped with this future: no connection outlives its token
    let mut open = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            came = listener.accept() => {
                let Ok((stream, _)) = came else {
                    // out of handles, or a connection that was gone again: not at full speed
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                let Ok(place) = Arc::clone(&places).try_acquire_owned() else {
                    continue;
                };
                let desk = Arc::clone(&desk);
                open.spawn(async move {
                    let _place = place;
                    serve_one(&desk, stream).await;
                });
            }
            Some(_) = open.join_next() => {}
        }
    }
}

async fn serve_one(desk: &Desk, mut stream: TcpStream) {
    let head = tokio::time::timeout(HEAD_TIME, read_head(&mut stream)).await;
    let Ok(Some(head)) = head else {
        return;
    };
    let answer = desk.answer(&head).await;
    let _ = tokio::time::timeout(WRITE_TIME, async {
        stream.write_all(&answer).await?;
        stream.shutdown().await
    })
    .await;
}

/// The head of a request up to its empty line; none: it is too long, no text, or ended early.
async fn read_head(stream: &mut (impl AsyncRead + Unpin)) -> Option<String> {
    let mut head = Vec::new();
    let mut part = [0_u8; 1024];
    loop {
        let n = stream.read(&mut part).await.ok().filter(|n| *n > 0)?;
        head.extend_from_slice(&part[..n]);
        if let Some(end) = head.windows(4).position(|w| w == b"\r\n\r\n") {
            head.truncate(end);
            return String::from_utf8(head).ok().filter(|h| h.len() <= MAX_HEAD);
        }
        if head.len() > MAX_HEAD {
            return None;
        }
    }
}

/// The parts of a request that count here.
#[derive(Debug, PartialEq, Eq)]
struct Head<'a> {
    method: &'a str,
    path: &'a str,
    headers: Vec<(&'a str, &'a str)>,
}

impl<'a> Head<'a> {
    fn parse(text: &'a str) -> Option<Self> {
        let mut lines = text.split("\r\n");
        let mut words = lines.next()?.split(' ');
        let (method, path, version) = (words.next()?, words.next()?, words.next()?);
        if words.next().is_some() || !matches!(version, "HTTP/1.1" | "HTTP/1.0") {
            return None;
        }
        let headers = lines
            .map(|line| line.split_once(':').map(|(k, v)| (k, v.trim())))
            .collect::<Option<Vec<_>>>()?;
        Some(Self {
            method,
            path,
            headers,
        })
    }

    /// The value of a header that is there once; `Err`: more than once.
    fn one(&self, name: &str) -> Result<Option<&'a str>, ()> {
        let mut found = self
            .headers
            .iter()
            .filter(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| *v);
        match (found.next(), found.next()) {
            (first, None) => Ok(first),
            _ => Err(()),
        }
    }

    /// Does this request name the address with `token` on `port`, and does it come from no page of another site?
    fn is_for(&self, port: u16, token: &Secret) -> bool {
        let host = matches!(self.one("host"), Ok(Some(h))
            if h == format!("127.0.0.1:{port}") || h == format!("localhost:{port}"));
        let own_page = matches!(self.one("origin"), Ok(None))
            && matches!(
                self.one("sec-fetch-site"),
                Ok(None | Some("none" | "same-origin"))
            );
        let given = self
            .path
            .strip_prefix("/feed/")
            .and_then(|p| p.strip_suffix(".ics"))
            .and_then(|t| Secret::from_hex(t, TOKEN_BYTES));
        host && own_page && given.is_some_and(|t| t.matches(token))
    }

    /// Has the program this very calendar already? `If-None-Match` counts before `If-Modified-Since` (RFC 9110).
    fn has(&self, etag: &str, modified: jiff::Timestamp) -> bool {
        match self.one("if-none-match") {
            Ok(Some(tags)) => tags
                .split(',')
                .map(|t| t.trim().trim_start_matches("W/"))
                .any(|t| t == etag || t == "*"),
            Ok(None) => self
                .one("if-modified-since")
                .ok()
                .flatten()
                .and_then(|at| jiff::fmt::rfc2822::parse(at).ok())
                .is_some_and(|at| at.timestamp().as_second() >= modified.as_second()),
            Err(()) => false,
        }
    }
}

fn http_date(at: jiff::Timestamp) -> String {
    jiff::fmt::rfc2822::DateTimePrinter::new()
        .timestamp_to_rfc9110_string(&at)
        .unwrap_or_default()
}

/// One answer. Every one ends its connection.
fn reply(status: &str, headers: &[(&str, &str)], body: &str, send_body: bool) -> Vec<u8> {
    let mut out = format!(
        "HTTP/1.1 {status}\r\nDate: {}\r\nConnection: close\r\nCache-Control: private, no-cache\r\n\
         X-Content-Type-Options: nosniff\r\nReferrer-Policy: no-referrer\r\n\
         Cross-Origin-Resource-Policy: same-origin\r\n",
        http_date(jiff::Timestamp::now())
    );
    for (name, value) in headers {
        out.push_str(&format!("{name}: {value}\r\n"));
    }
    if !status.starts_with("304") {
        out.push_str(&format!("Content-Length: {}\r\n", body.len()));
    }
    out.push_str("\r\n");
    if send_body {
        out.push_str(body);
    }
    out.into_bytes()
}

impl Desk {
    async fn answer(&self, head: &str) -> Vec<u8> {
        let head = Head::parse(head);
        let Some(head) = head.filter(|h| h.is_for(self.feed.port, &self.token)) else {
            return if self.bad.allow() {
                reply("404 Not Found", &[], "", true)
            } else {
                reply("429 Too Many Requests", &[("Retry-After", "60")], "", true)
            };
        };
        if !self.good.allow() {
            return reply("429 Too Many Requests", &[("Retry-After", "60")], "", true);
        }
        let with_body = match head.method {
            "GET" => true,
            "HEAD" => false,
            _ => {
                return reply(
                    "405 Method Not Allowed",
                    &[("Allow", "GET, HEAD")],
                    "",
                    true,
                )
            }
        };
        let (text, etag, modified) = match self.calendar().await {
            Ok(made) => made,
            Err(why) => {
                // the program keeps the calendar it has; the person reads why in the page
                self.owner.tell(&self.vault, Some(why));
                return reply(
                    "503 Service Unavailable",
                    &[("Retry-After", "300")],
                    "",
                    true,
                );
            }
        };
        self.owner.told().insert(
            self.vault.clone(),
            Told {
                error: None,
                asked: Some(jiff::Timestamp::now()),
            },
        );
        let since = http_date(modified);
        let tags = [("ETag", etag.as_str()), ("Last-Modified", since.as_str())];
        if head.has(&etag, modified) {
            return reply("304 Not Modified", &tags, "", false);
        }
        let mut headers = vec![("Content-Type", "text/calendar; charset=utf-8")];
        headers.extend(tags);
        reply("200 OK", &headers, &text, with_body)
    }

    /// The calendar with its tag and the time it last changed; the engine is asked when an entry changed or the day
    /// or the hour turned since it was made, one question at a time.
    async fn calendar(&self) -> Result<(Arc<str>, String, jiff::Timestamp), String> {
        let mut held = self.held.lock().await;
        // read before the question: a change that comes while it runs is another one
        let now = jiff::Zoned::now();
        let of = (self.seen.load(Ordering::Relaxed), now.date(), now.hour());
        if held.as_ref().is_none_or(|h| h.of != of) {
            let wish = &self.feed.wish;
            let (text, _) = ask(
                self.engine.as_ref(),
                of.1,
                (wish.back, wish.ahead),
                wish.titles,
            )
            .await?;
            let etag = format!("\"{}\"", hex(&Sha256::digest(text.as_bytes())[..16]));
            let modified = held
                .as_ref()
                .filter(|h| h.etag == etag)
                .map_or_else(jiff::Timestamp::now, |h| h.modified);
            *held = Some(Held {
                of,
                text: text.into(),
                etag,
                modified,
            });
        }
        held.as_ref()
            .map(|h| (Arc::clone(&h.text), h.etag.clone(), h.modified))
            .ok_or_else(|| "the calendar was not made".to_owned())
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use appkit_keyring::MemoryStore;
    use hub_testkit::scratch::Scratch;

    use super::*;

    const PORT: u16 = 41234;

    fn wish() -> Wish {
        serde_json::from_value(json!({})).unwrap()
    }

    fn get(path: &str, headers: &str) -> String {
        format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{PORT}{headers}")
    }

    fn is_for(text: &str, token: &Secret) -> bool {
        Head::parse(text).is_some_and(|h| h.is_for(PORT, token))
    }

    #[test]
    fn only_the_whole_address_on_this_host_is_answered() {
        let token = Secret::generate(TOKEN_BYTES).unwrap();
        let other = Secret::generate(TOKEN_BYTES).unwrap().to_hex();
        let hex = token.to_hex();
        let good = format!("/feed/{hex}.ics");
        assert!(is_for(&get(&good, ""), &token));
        assert!(is_for(&get(&good, "\r\nSec-Fetch-Site: none"), &token));
        for path in [
            "/".to_owned(),
            "/feed/".to_owned(),
            "/feed/.ics".to_owned(),
            format!("/feed/{hex}"),
            format!("/feed/{}.ics", &hex[..62]),
            format!("/feed/{}.ics", hex.to_uppercase()),
            format!("/feed/{hex}.ics?x=1"),
            format!("/feed/../feed/{hex}.ics"),
            format!("/feed/{other}.ics"),
        ] {
            // a token of digits alone reads the same in upper case
            if path != good {
                assert!(!is_for(&get(&path, ""), &token), "{path}");
            }
        }
        for extra in [
            "\r\nOrigin: http://example.org",
            "\r\nSec-Fetch-Site: cross-site",
            "\r\nHost: 127.0.0.1:41234",
        ] {
            assert!(!is_for(&get(&good, extra), &token), "{extra}");
        }
        for host in [
            "example.org",
            "example.org:41234",
            "127.0.0.1",
            "127.0.0.1:1",
        ] {
            let text = format!("GET {good} HTTP/1.1\r\nHost: {host}");
            assert!(!is_for(&text, &token), "{host}");
        }
        assert!(!is_for(&format!("GET {good} HTTP/1.1"), &token));
        assert!(Head::parse(&format!("GET {good}")).is_none());
        assert!(Head::parse(&format!("GET {good} HTTP/1.1\r\nno header")).is_none());
    }

    #[test]
    fn a_calendar_the_program_has_is_told_by_its_tag_and_else_by_its_time() {
        let made: jiff::Timestamp = "2026-03-02T08:00:00.7Z".parse().unwrap();
        let has = |headers: &str| Head::parse(&get("/", headers)).unwrap().has("\"ab\"", made);
        assert!(!has(""));
        assert!(has("\r\nIf-None-Match: \"ab\""));
        assert!(has("\r\nIf-None-Match: \"x\", W/\"ab\""));
        assert!(!has("\r\nIf-None-Match: \"x\""));
        assert_eq!(http_date(made), "Mon, 02 Mar 2026 08:00:00 GMT");
        assert!(has("\r\nIf-Modified-Since: Mon, 02 Mar 2026 08:00:00 GMT"));
        assert!(!has("\r\nIf-Modified-Since: Mon, 02 Mar 2026 07:59:59 GMT"));
        assert!(!has("\r\nIf-Modified-Since: yesterday"));
        // the tag counts first
        assert!(!has(
            "\r\nIf-None-Match: \"x\"\r\nIf-Modified-Since: Mon, 02 Mar 2026 08:00:00 GMT"
        ));
    }

    #[tokio::test]
    async fn a_head_is_read_to_its_empty_line_and_not_without_end() {
        let mut short: &[u8] = b"GET / HTTP/1.1\r\nHost: x\r\n\r\nbody";
        assert_eq!(
            read_head(&mut short).await.as_deref(),
            Some("GET / HTTP/1.1\r\nHost: x")
        );
        let mut cut: &[u8] = b"GET / HTTP/1.1\r\nHost";
        assert_eq!(read_head(&mut cut).await, None);
        let long = vec![b'a'; 1 << 20];
        let mut long: &[u8] = &long;
        assert_eq!(read_head(&mut long).await, None);
        assert!(long.len() > (1 << 20) - 2 * MAX_HEAD, "read on");
    }

    /// The token is in the keyring only, a new one replaces it, and to switch off takes it out.
    #[test]
    fn the_token_is_in_the_keyring_only_and_goes_with_the_feed() {
        let dir = Scratch::new("feed-token");
        let store = Arc::new(MemoryStore::new());
        let feed = TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::clone(&store) as Arc<dyn SecretStore>),
        );
        assert_eq!(feed.feed("v").unwrap(), None, "off until it is switched on");
        assert_eq!(feed.address("v"), Err(Refused::Off));
        assert_eq!(feed.renew("v"), Err(Refused::Off));

        feed.on("v", wish()).unwrap();
        let kept = feed.feed("v").unwrap().unwrap();
        assert_eq!(kept.wish.titles, Titles::Busy);
        assert!(PORTS.contains(&kept.port), "{}", kept.port);
        let first = feed.address("v").unwrap();
        let token = first.rsplit('/').next().unwrap().trim_end_matches(".ics");
        assert_eq!(token.len(), 64);
        assert!(first.starts_with(&format!("http://127.0.0.1:{}/feed/", kept.port)));
        for entry in std::fs::read_dir(dir.path()).unwrap() {
            let text = std::fs::read_to_string(entry.unwrap().path()).unwrap();
            assert!(!text.contains(token), "{text}");
        }
        assert!(!feed.view("v").unwrap().to_string().contains(token));

        // another window keeps the address
        let full = Wish {
            titles: Titles::Full,
            ..wish()
        };
        feed.on("v", full).unwrap();
        assert_eq!(feed.address("v").unwrap(), first);
        feed.renew("v").unwrap();
        assert_ne!(feed.address("v").unwrap(), first);

        let key = TimeFeed::key(&kept.id).unwrap();
        assert!(store.get(&key).unwrap().is_some());
        feed.off("v").unwrap();
        assert!(store.get(&key).unwrap().is_none());
        assert_eq!(feed.address("v"), Err(Refused::Off));
    }

    #[test]
    fn no_feed_without_a_keyring_or_with_a_window_too_long() {
        let dir = Scratch::new("feed-refused");
        let none = TimeFeed::new(dir.path().to_path_buf(), Arc::default(), None);
        assert_eq!(none.on("v", wish()), Err(Refused::NoKeyring));
        let feed = TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::new(MemoryStore::new())),
        );
        let long = Wish {
            back: 300,
            ahead: 100,
            ..wish()
        };
        assert!(matches!(feed.on("v", long), Err(Refused::Bad(_))));
        assert_eq!(feed.feed("v").unwrap(), None);
    }
}
