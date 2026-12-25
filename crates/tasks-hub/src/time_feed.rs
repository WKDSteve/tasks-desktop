//! The calendars of a vault under addresses of this PC (`http://127.0.0.1:<port>/feed/<token>.ics`), for a calendar
//! program that subscribes to addresses instead of files. The text is the one of the calendar file
//! (`crate::time_export`): times, and "busy" for the titles unless the person says otherwise. Each calendar (`Calendar`)
//! has an address of its own, with its own port, token and word for the network: one is taken back without the others.
//!
//! It is a listener of its own, not a route of the hub: the guard of the hub answers nobody without a session, and a
//! calendar program has none. So nothing but this one document can be reached here. **Off until the person switches it
//! on**, and then:
//!
//! - it binds `127.0.0.1` only (`SRV-01`); another machine cannot reach it. **On a second word of the person** it answers
//!   at one address of this PC in the local network too (`crate::net_address`), the one that was chosen: never at
//!   `0.0.0.0` or a public address, and only programs that ask from a private address. The word holds for the network
//!   it was given in: with the same address in another one, or in one that cannot be told, it does not answer there until
//!   the person chooses again. That way is plain `http`, so the page says that whoever reads along in that network learns
//!   the address;
//! - the address holds a token of 256 random bits. The token is a secret: it is in the keyring of the system only, never
//!   in the settings, a log or an error; a new one makes the old address dead at once;
//! - whatever is not the address (another path, another `Host`, a page of another site) gets the same `404`;
//! - a request is one head of at most 8 KiB within 10 s, at most 8 connections at a time (2 of them for one device of the
//!   network), at most 60 answers a minute, **for all addresses of the vault together** (`Bounds`), and the engine is
//!   asked only when an entry changed or an hour began.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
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
use crate::net_address::{addresses, NetAddress};
use crate::time_export::{
    ask, keep, kept, window, Calendar, Of, Titles, DEFAULT_AHEAD, DEFAULT_BACK,
};

/// The longest head of a request, in bytes, and how long a program may take to send it.
const MAX_HEAD: usize = 8 * 1024;
const HEAD_TIME: Duration = Duration::from_secs(10);
/// How long a program may take to read the answer.
const WRITE_TIME: Duration = Duration::from_secs(30);
const MAX_CONNECTIONS: usize = 8;
/// How many of these one sender in the local network may hold. A calendar program needs one at a time (each answer ends
/// its connection); the second is for another program of the same device, or for one whose old connection still hangs.
/// So one device that says nothing leaves six places to the others.
const MAX_PER_SENDER: usize = 2;
/// Answers a minute; what is refused for its address is counted apart, so that it does not use up those of the program
/// that subscribed.
const MAX_ANSWERS: usize = 60;
/// How long until a port that was taken is tried again, and how often it is looked whether the network is still the one
/// that was chosen.
const AGAIN: Duration = Duration::from_secs(15);
/// How often a port that is taken is tried at once, and the time between two tries (half a second in all). Under Unix a
/// program this hub starts holds a copy of every socket until it runs (between fork and exec): the port a listener just
/// gave back is taken for that moment.
const BIND_TRIES: usize = 11;
const BIND_STEP: Duration = Duration::from_millis(50);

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
    /// The address of this PC in the local network where it answers too; none (as at first): on this PC only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub net: Option<Ipv4Addr>,
    /// The mark of the network that address was chosen in (`mark`); none beside a `net`: chosen by a hub that did not
    /// tell networks apart, so it has to be chosen again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub net_mark: Option<String>,
    #[serde(flatten)]
    pub wish: Wish,
}

impl Feed {
    /// Is this what a hub would have kept? Another entry of the settings is as good as none.
    fn usable(&self) -> bool {
        window(self.wish.back, self.wish.ahead).is_ok() && self.port != 0
    }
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
    /// Why it does not answer in the local network now, where it should.
    net_error: Option<String>,
    /// Its listener in the local network holds the port now.
    net_up: bool,
    /// When a program last got the calendar (or heard that it is unchanged).
    asked: Option<jiff::Timestamp>,
}

/// The feeds of this device.
pub struct TimeFeed {
    dir: PathBuf,
    /// The one writer of the settings file.
    gate: Arc<tokio::sync::Mutex<()>>,
    secrets: Option<Arc<dyn SecretStore>>,
    /// The addresses that may be chosen; the tests have their own.
    addresses: fn() -> Vec<NetAddress>,
    told: Mutex<HashMap<Of, Told>>,
    /// Counts the changes of the settings of each feed: its listener looks at them again, those of the others stand.
    changes: Mutex<HashMap<Of, tokio::sync::watch::Sender<u64>>>,
}

fn failed(why: &str) -> Refused {
    Refused::Failed(why.to_owned())
}

/// The ports a feed takes one of: below those the systems hand out on their own (from 32768 on Linux, 49152 on Windows and
/// macOS), so that the address is not taken by a connection of another program after the next start.
const PORTS: std::ops::Range<u16> = 20_000..32_000;

/// A port of the loopback that is free now and none of `taken` (the other feeds, which may not listen yet). The feed
/// keeps it, so that the address stays the same.
fn free_port(taken: &BTreeSet<u16>) -> Result<u16, Refused> {
    for _ in 0..50 {
        let mut bytes = [0_u8; 2];
        getrandom::fill(&mut bytes).map_err(|_| failed("no random number for the port"))?;
        let port = PORTS.start + u16::from_le_bytes(bytes) % (PORTS.end - PORTS.start);
        // one that another program has, or the system keeps for itself, is refused here
        if !taken.contains(&port) && std::net::TcpListener::bind(("127.0.0.1", port)).is_ok() {
            return Ok(port);
        }
    }
    Err(failed("this machine gave no port"))
}

fn address(ip: Ipv4Addr, port: u16, token: &Secret) -> String {
    format!("http://{ip}:{port}/feed/{}.ics", token.to_hex())
}

/// What is said of an address this PC had when it was chosen.
fn gone(ip: Ipv4Addr) -> String {
    format!("this PC does not have the address {ip} in a local network now")
}

/// What the settings keep of a network, for the feed `id`: a hash, so that they do not name the router.
fn mark(id: &str, network: &str) -> String {
    hex(&Sha256::digest(format!("{id} {network}"))[..16])
}

/// Why the feed does not answer in the local network it is asked to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Astray {
    /// This PC does not have the address now.
    Gone(Ipv4Addr),
    /// It has it, but which network that is cannot be told.
    Unknown(Ipv4Addr),
    /// It has it in another network than the one it was chosen in.
    Elsewhere(Ipv4Addr),
}

impl Astray {
    fn say(self) -> String {
        match self {
            Self::Gone(ip) => gone(ip),
            Self::Unknown(ip) => format!(
                "the network of {ip} is not recognised now (its router does not say who it is), so nothing is opened there"
            ),
            Self::Elsewhere(ip) => format!(
                "{ip} was not chosen in this network: choose it again to let the address answer here"
            ),
        }
    }
}

/// Is this PC, with the addresses `now`, at `ip` in the network with this `mark`?
fn stands(id: &str, ip: Ipv4Addr, kept: Option<&str>, now: &[NetAddress]) -> Result<(), Astray> {
    let here = now
        .iter()
        .find(|a| a.address == ip)
        .ok_or(Astray::Gone(ip))?;
    let network = here.network.as_deref().ok_or(Astray::Unknown(ip))?;
    if kept == Some(mark(id, network).as_str()) {
        Ok(())
    } else {
        Err(Astray::Elsewhere(ip))
    }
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
            addresses,
            told: Mutex::default(),
            changes: Mutex::default(),
        }
    }

    /// Let the person choose among `addresses` instead of those of this PC (for tests: no listener in a real network).
    #[must_use]
    pub fn with_addresses(mut self, addresses: fn() -> Vec<NetAddress>) -> Self {
        self.addresses = addresses;
        self
    }

    /// Is this PC now in the network `feed` was opened to, with that address? Also so when it was opened to none.
    /// Blocking.
    fn at_home(&self, feed: &Feed) -> Result<(), Astray> {
        feed.net.map_or(Ok(()), |ip| {
            stands(&feed.id, ip, feed.net_mark.as_deref(), &(self.addresses)())
        })
    }

    fn told(&self) -> std::sync::MutexGuard<'_, HashMap<Of, Told>> {
        self.told
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn tell(&self, of: &Of, error: Option<String>) {
        self.told().entry(of.clone()).or_default().error = error;
    }

    fn tell_net(&self, of: &Of, error: Option<String>) {
        self.told().entry(of.clone()).or_default().net_error = error;
    }

    fn net_up(&self, of: &Of, up: bool) {
        self.told().entry(of.clone()).or_default().net_up = up;
    }

    /// Is it known whether `of` answers in the local network: its listener holds the port, or it is said why not?
    /// Also so when no network is wanted. Blocking.
    ///
    /// # Errors
    ///
    /// As [`Self::feed`].
    pub fn net_settled(&self, of: &Of) -> Result<bool, Refused> {
        if self.feed(of)?.and_then(|f| f.net).is_none() {
            return Ok(true);
        }
        Ok(self
            .told()
            .get(of)
            .is_some_and(|t| t.net_up || t.net_error.is_some()))
    }

    fn load(&self) -> Result<crate::config::FileConfig, Refused> {
        crate::config::load_file(&self.dir).map_err(|_| failed("the settings file cannot be read"))
    }

    /// The feed of `of`; none: it is off. Blocking.
    ///
    /// # Errors
    ///
    /// The settings file cannot be read.
    pub fn feed(&self, of: &Of) -> Result<Option<Feed>, Refused> {
        let app = self.load()?.app;
        Ok(kept(&app.time_feed, &app.time_feed_calendars, of)
            .filter(|f| f.usable())
            .cloned())
    }

    /// The calendars of `vault` whose address is on. Blocking.
    ///
    /// # Errors
    ///
    /// As [`Self::feed`].
    pub fn chosen(&self, vault: &str) -> Result<Vec<Calendar>, Refused> {
        let app = self.load()?.app;
        Ok(Calendar::ALL
            .into_iter()
            .filter(|c| {
                kept(
                    &app.time_feed,
                    &app.time_feed_calendars,
                    &Of::new(vault, *c),
                )
                .is_some_and(Feed::usable)
            })
            .collect())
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

    fn senders(&self) -> std::sync::MutexGuard<'_, HashMap<Of, tokio::sync::watch::Sender<u64>>> {
        self.changes
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Hear of every change of the settings of `of` from now on.
    fn changes(&self, of: &Of) -> tokio::sync::watch::Receiver<u64> {
        self.senders()
            .entry(of.clone())
            .or_insert_with(|| tokio::sync::watch::Sender::new(0))
            .subscribe()
    }

    fn changed(&self, of: &Of) {
        self.told().remove(of);
        // nobody asked for the changes yet: whoever listens later reads the settings first
        if let Some(changes) = self.senders().get(of) {
            changes.send_modify(|n| *n = n.wrapping_add(1));
        }
    }

    /// Switch the feed of `of` on with `wish`; one that is on keeps its address. Blocking.
    ///
    /// # Errors
    ///
    /// Nothing was changed.
    pub fn on(&self, of: &Of, wish: Wish) -> Result<(), Refused> {
        window(wish.back, wish.ahead).map_err(Refused::Bad)?;
        let store = self.store()?;
        let _gate = self.gate.blocking_lock();
        let mut file = self.load()?;
        let app = &mut file.app;
        let before = kept(&app.time_feed, &app.time_feed_calendars, of).cloned();
        let (feed, made) = if let Some(feed) = before {
            (Feed { wish, ..feed }, None)
        } else {
            let id = Secret::generate(8)
                .map_err(|_| failed("no random number for the id"))?
                .to_hex();
            let others = app.time_feed_calendars.values().flat_map(BTreeMap::values);
            let taken = app.time_feed.values().chain(others).map(|f| f.port);
            let port = free_port(&taken.collect())?;
            self.new_token(&id)?;
            let key = Self::key(&id)?;
            let feed = Feed {
                id,
                port,
                net: None,
                net_mark: None,
                wish,
            };
            (feed, Some(key))
        };
        keep(
            &mut app.time_feed,
            &mut app.time_feed_calendars,
            of,
            Some(feed),
        );
        if let Err(why) = crate::config::save_file(&self.dir, &file) {
            // the token of a feed that is not kept must not stay
            if let Some(key) = made {
                let _ = store.delete(&key);
            }
            return Err(Refused::Failed(why));
        }
        self.changed(of);
        Ok(())
    }

    /// Let the feed of `of` answer at `net` too, in the local network this PC has that address in now, or on this PC
    /// only (none). Blocking.
    ///
    /// # Errors
    ///
    /// Nothing was changed: the feed is off, this PC has no such address in a local network, or that network cannot be
    /// told from others.
    pub fn net(&self, of: &Of, net: Option<Ipv4Addr>) -> Result<(), Refused> {
        let network = match net {
            None => None,
            Some(ip) => {
                let here = (self.addresses)()
                    .into_iter()
                    .find(|a| a.address == ip)
                    .ok_or(Refused::Bad(
                        "this PC has no such address in a local network",
                    ))?;
                Some(here.network.ok_or(Refused::Bad(
                    "this network is not recognised (it has no router, or one that does not say who it is), so the address cannot be opened to it alone",
                ))?)
            }
        };
        let _gate = self.gate.blocking_lock();
        let mut file = self.load()?;
        let app = &mut file.app;
        let mut feed = kept(&app.time_feed, &app.time_feed_calendars, of)
            .cloned()
            .ok_or(Refused::Off)?;
        let net_mark = network.map(|n| mark(&feed.id, &n));
        if feed.net == net && feed.net_mark == net_mark {
            return Ok(());
        }
        feed.net = net;
        feed.net_mark = net_mark;
        keep(
            &mut app.time_feed,
            &mut app.time_feed_calendars,
            of,
            Some(feed),
        );
        crate::config::save_file(&self.dir, &file).map_err(Refused::Failed)?;
        self.changed(of);
        Ok(())
    }

    /// Give the feed of `of` a new address; the old one is dead at once. Blocking.
    ///
    /// # Errors
    ///
    /// The old address holds.
    pub fn renew(&self, of: &Of) -> Result<(), Refused> {
        let _gate = self.gate.blocking_lock();
        let feed = self.feed(of)?.ok_or(Refused::Off)?;
        self.new_token(&feed.id)?;
        self.changed(of);
        Ok(())
    }

    /// Switch the feed of `of` off and forget its address. Blocking.
    ///
    /// # Errors
    ///
    /// The settings cannot be written: it is still on.
    pub fn off(&self, of: &Of) -> Result<(), Refused> {
        let _gate = self.gate.blocking_lock();
        let mut file = self.load()?;
        let app = &mut file.app;
        let Some(feed) = keep(&mut app.time_feed, &mut app.time_feed_calendars, of, None) else {
            return Ok(());
        };
        crate::config::save_file(&self.dir, &file).map_err(Refused::Failed)?;
        self.changed(of);
        // off either way: without its entry in the settings the token opens nothing
        if let (Some(store), Ok(key)) = (self.secrets.as_deref(), Self::key(&feed.id)) {
            let _ = store.delete(&key);
        }
        Ok(())
    }

    /// The whole address, for the person to copy, and the one in the local network where it answers there. Blocking.
    ///
    /// # Errors
    ///
    /// The feed is off, or the keyring has no token for it.
    pub fn address(&self, of: &Of) -> Result<(String, Option<String>), Refused> {
        let feed = self.feed(of)?.ok_or(Refused::Off)?;
        let token = self.token(&feed.id)?;
        Ok((
            address(Ipv4Addr::LOCALHOST, feed.port, &token),
            feed.net.map(|ip| address(ip, feed.port, &token)),
        ))
    }

    /// The state for the page, without the address. Blocking.
    ///
    /// # Errors
    ///
    /// As [`Self::feed`].
    pub fn view(&self, of: &Of) -> Result<Value, Refused> {
        let feed = self.feed(of)?;
        let told = self.told().get(of).cloned().unwrap_or_default();
        let choices = (self.addresses)();
        let net = feed.as_ref().and_then(|f| f.net);
        // another address or another network than the one that was chosen: said at once, not at the next try
        let astray = feed
            .as_ref()
            .and_then(|f| stands(&f.id, f.net?, f.net_mark.as_deref(), &choices).err());
        let net_error = net.and_then(|_| astray.map(Astray::say).or(told.net_error));
        Ok(json!({
            "net": {
                "at": net,
                "choices": choices,
                "listening": net.is_some() && told.net_up && net_error.is_none(),
                "error": net_error,
                "elsewhere": matches!(astray, Some(Astray::Elsewhere(_))),
            },
            "feed": feed.map(|f| f.wish),
            "keyring": self.has_keyring(),
            "error": told.error,
            "asked": told.asked.map(|at| at.to_string()),
        }))
    }

    /// Answer at the address of `of` for as long as this runs, by the settings as they are at any moment (`seen` counts
    /// the changes of what the calendar is made of). `bounds` are shared by all calendars of the vault.
    pub async fn serve(
        self: Arc<Self>,
        engine: Arc<dyn Engine>,
        of: Of,
        seen: Arc<AtomicU64>,
        bounds: Arc<Bounds>,
    ) {
        let mut changes = self.changes(&of);
        loop {
            // marked as seen before the settings are read: a change that comes while they are is another turn
            changes.borrow_and_update();
            let (this, mine) = (Arc::clone(&self), of.clone());
            let plan = tokio::task::spawn_blocking(move || {
                let Some(feed) = this.feed(&mine)? else {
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
                    let desk = Arc::new(Desk {
                        owner: Arc::clone(&self),
                        engine: Arc::clone(&engine),
                        of: of.clone(),
                        seen: Arc::clone(&seen),
                        bounds: Arc::clone(&bounds),
                        held: tokio::sync::Mutex::default(),
                        feed,
                        token,
                    });
                    // a change of the settings ends the listeners and every connection they have
                    tokio::select! {
                        why = listen(Arc::clone(&desk), Ipv4Addr::LOCALHOST) => {
                            // the listener in the network went with it
                            self.tell_net(&of, Some(why.clone()));
                            self.tell(&of, Some(why));
                        }
                        () = listen_net(desk) => {}
                        _ = changes.changed() => continue,
                    }
                    Some(AGAIN)
                }
                Err(why) => {
                    self.tell_net(&of, Some(say(&why)));
                    self.tell(&of, Some(say(&why)));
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

/// What the listeners of a feed need to answer.
struct Desk {
    owner: Arc<TimeFeed>,
    engine: Arc<dyn Engine>,
    of: Of,
    seen: Arc<AtomicU64>,
    bounds: Arc<Bounds>,
    feed: Feed,
    token: Secret,
    held: tokio::sync::Mutex<Option<Held>>,
}

/// What may be asked and held from one side: this PC, or the local network.
struct Side {
    good: RateLimiter,
    bad: RateLimiter,
    places: Arc<Places>,
}

impl Side {
    fn new(each: usize) -> Arc<Self> {
        Arc::new(Self {
            good: limiter(),
            bad: limiter(),
            places: Places::new(each),
        })
    }
}

/// The limits of a vault, for all its addresses together: four calendars open no more to anybody than one. Each side has
/// its own, so nobody in the network uses up those of the calendar program on this PC.
pub struct Bounds {
    here: Arc<Side>,
    network: Arc<Side>,
    /// On a server: the watch over the areas of the vault; a held calendar is not given out while it is closed.
    released: Option<Arc<crate::released::Released>>,
}

impl Bounds {
    #[must_use]
    pub fn new() -> Self {
        Self {
            // on this PC every program is the same sender
            here: Side::new(MAX_CONNECTIONS),
            network: Side::new(MAX_PER_SENDER),
            released: None,
        }
    }

    /// The addresses answer only while the vault is open (`crate::released`).
    #[must_use]
    pub fn only_while(mut self, released: Option<Arc<crate::released::Released>>) -> Self {
        self.released = released;
        self
    }

    fn of(&self, ip: Ipv4Addr) -> Arc<Side> {
        Arc::clone(if ip == Ipv4Addr::LOCALHOST {
            &self.here
        } else {
            &self.network
        })
    }
}

impl Default for Bounds {
    fn default() -> Self {
        Self::new()
    }
}

/// One listener: its address and the limits of its side.
struct Door {
    ip: Ipv4Addr,
    side: Arc<Side>,
}

/// May a program at `peer` ask? This PC and the local network; what a router lets in from the internet not.
fn is_near(peer: SocketAddr) -> bool {
    matches!(peer.ip(), IpAddr::V4(ip) if ip.is_loopback() || ip.is_private())
}

/// Listen in the local network that was chosen for as long as this runs, tried again when it fails: the network may come
/// later than the hub, or be another one for a while. When none was chosen it waits for ever.
async fn listen_net(desk: Arc<Desk>) {
    let Some(ip) = desk.feed.net else {
        return std::future::pending().await;
    };
    loop {
        // asked before every try: the settings may name what this PC does not have, or no address of a local network
        let why = match desk.at_home().await {
            Ok(()) => tokio::select! {
                why = listen(Arc::clone(&desk), ip) => why,
                why = left(&desk) => why,
            },
            Err(why) => why,
        };
        desk.owner.tell_net(&desk.of, Some(why));
        tokio::time::sleep(AGAIN).await;
    }
}

/// Wait until this PC is no longer in the network that was chosen; the answer is why. A listener is bound to an address
/// and stays when the PC wakes up elsewhere with the same one.
async fn left(desk: &Arc<Desk>) -> String {
    loop {
        tokio::time::sleep(AGAIN).await;
        if let Err(why) = desk.at_home().await {
            return why;
        }
    }
}

/// The connections the listeners of one side hold, by their sender.
struct Places {
    /// How many one sender may hold.
    each: usize,
    held: Mutex<HashMap<IpAddr, usize>>,
}

impl Places {
    fn new(each: usize) -> Arc<Self> {
        Arc::new(Self {
            each,
            held: Mutex::default(),
        })
    }

    fn held(&self) -> std::sync::MutexGuard<'_, HashMap<IpAddr, usize>> {
        self.held
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// A place for `sender`, until it is dropped; none: all are taken, or the sender has its part.
    fn take(self: &Arc<Self>, sender: IpAddr) -> Option<Place> {
        let mut held = self.held();
        let own = held.get(&sender).copied().unwrap_or(0);
        if own >= self.each || held.values().sum::<usize>() >= MAX_CONNECTIONS {
            return None;
        }
        held.insert(sender, own + 1);
        Some(Place {
            of: Arc::clone(self),
            sender,
        })
    }
}

/// One connection of `sender` that is held.
struct Place {
    of: Arc<Places>,
    sender: IpAddr,
}

impl Drop for Place {
    fn drop(&mut self) {
        let mut held = self.of.held();
        if let Some(own) = held.get_mut(&self.sender) {
            *own -= 1;
            // no list of everyone who ever asked
            if *own == 0 {
                held.remove(&self.sender);
            }
        }
    }
}

/// A listener at `ip`; a port that is taken is tried for a moment.
async fn bind(ip: Ipv4Addr, port: u16) -> std::io::Result<TcpListener> {
    let mut tries = 1;
    loop {
        match TcpListener::bind((ip, port)).await {
            Err(e) if e.kind() == std::io::ErrorKind::AddrInUse && tries < BIND_TRIES => {
                tries += 1;
                tokio::time::sleep(BIND_STEP).await;
            }
            done => return done,
        }
    }
}

/// Listen at `ip` until that fails; the answer is why.
async fn listen(desk: Arc<Desk>, ip: Ipv4Addr) -> String {
    let port = desk.feed.port;
    let listener = match bind(ip, port).await {
        Ok(listener) => listener,
        Err(_) => return format!("the port {port} is taken by another program: switch the address off and on again for another one"),
    };
    // said as long as the listener is held: whatever ends it, the page no longer says that it answers
    let _up = if ip == Ipv4Addr::LOCALHOST {
        desk.owner.tell(&desk.of, None);
        None
    } else {
        desk.owner.tell_net(&desk.of, None);
        Some(Up::new(&desk))
    };
    let door = Arc::new(Door {
        ip,
        side: desk.bounds.of(ip),
    });
    // dropped with this future: no connection outlives its token
    let mut open = tokio::task::JoinSet::new();
    loop {
        tokio::select! {
            came = listener.accept() => {
                let Ok((stream, peer)) = came else {
                    // out of handles, or a connection that was gone again: not at full speed
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                };
                if !is_near(peer) {
                    continue;
                }
                let Some(place) = door.side.places.take(peer.ip()) else {
                    continue;
                };
                let (desk, door) = (Arc::clone(&desk), Arc::clone(&door));
                open.spawn(async move {
                    let _place = place;
                    serve_one(&desk, &door, stream).await;
                });
            }
            Some(_) = open.join_next() => {}
        }
    }
}

/// That the listener in the local network holds its port, for as long as this lives.
struct Up<'a>(&'a Desk);

impl<'a> Up<'a> {
    fn new(desk: &'a Desk) -> Self {
        desk.owner.net_up(&desk.of, true);
        Self(desk)
    }
}

impl Drop for Up<'_> {
    fn drop(&mut self) {
        self.0.owner.net_up(&self.0.of, false);
    }
}

async fn serve_one(desk: &Arc<Desk>, door: &Door, mut stream: TcpStream) {
    let head = tokio::time::timeout(HEAD_TIME, read_head(&mut stream)).await;
    let Ok(Some(head)) = head else {
        return;
    };
    let answer = desk.answer(door, &head).await;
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

    /// Does this request name the address with `token` at `ip` and `port`, and does it come from no page of another site?
    fn is_for(&self, ip: Ipv4Addr, port: u16, token: &Secret) -> bool {
        let host = matches!(self.one("host"), Ok(Some(h)) if h == format!("{ip}:{port}")
            || (ip == Ipv4Addr::LOCALHOST && h == format!("localhost:{port}")));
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
    /// Is this PC in the network that was chosen? `Err`: why not.
    async fn at_home(self: &Arc<Self>) -> Result<(), String> {
        let desk = Arc::clone(self);
        tokio::task::spawn_blocking(move || desk.owner.at_home(&desk.feed))
            .await
            .map_err(|_| "the hub stopped unexpectedly".to_owned())?
            .map_err(Astray::say)
    }

    async fn answer(self: &Arc<Self>, door: &Door, head: &str) -> Vec<u8> {
        let head = Head::parse(head);
        let Some(head) = head.filter(|h| h.is_for(door.ip, self.feed.port, &self.token)) else {
            return if door.side.bad.allow() {
                reply("404 Not Found", &[], "", true)
            } else {
                reply("429 Too Many Requests", &[("Retry-After", "60")], "", true)
            };
        };
        if !door.side.good.allow() {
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
        // the listener may still stand in a network this PC came to a moment ago: nothing leaves there
        if door.ip != Ipv4Addr::LOCALHOST && self.at_home().await.is_err() {
            return reply("404 Not Found", &[], "", true);
        }
        let (text, etag, modified) = match self.calendar().await {
            Ok(made) => made,
            Err(why) => {
                // the program keeps the calendar it has; the person reads why in the page
                self.owner.tell(&self.of, Some(why));
                return reply(
                    "503 Service Unavailable",
                    &[("Retry-After", "300")],
                    "",
                    true,
                );
            }
        };
        {
            let mut told = self.owner.told();
            let told = told.entry(self.of.clone()).or_default();
            told.error = None;
            told.asked = Some(jiff::Timestamp::now());
        }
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
        if !crate::released::is_open(self.bounds.released.as_ref()).await {
            return Err(crate::released::MESSAGE.to_owned());
        }
        let mut held = self.held.lock().await;
        // read before the question: a change that comes while it runs is another one
        let now = jiff::Zoned::now();
        let of = (self.seen.load(Ordering::Relaxed), now.date(), now.hour());
        if held.as_ref().is_none_or(|h| h.of != of) {
            let wish = &self.feed.wish;
            let (text, _) = ask(
                self.engine.as_ref(),
                self.of.calendar,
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

    /// The work time of the vault of these tests.
    fn v() -> Of {
        Of::new("v", Calendar::Work)
    }

    fn wish() -> Wish {
        serde_json::from_value(json!({})).unwrap()
    }

    fn get(path: &str, headers: &str) -> String {
        format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{PORT}{headers}")
    }

    fn is_for(text: &str, token: &Secret) -> bool {
        Head::parse(text).is_some_and(|h| h.is_for(Ipv4Addr::LOCALHOST, PORT, token))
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
    fn the_address_in_the_network_is_answered_by_its_own_name_and_only_to_near_programs() {
        let token = Secret::generate(TOKEN_BYTES).unwrap();
        let ip = Ipv4Addr::new(192, 168, 1, 5);
        let named = |host: &str| {
            let text = format!("GET /feed/{}.ics HTTP/1.1\r\nHost: {host}", token.to_hex());
            let head = Head::parse(&text).unwrap();
            (
                head.is_for(ip, PORT, &token),
                head.is_for(Ipv4Addr::LOCALHOST, PORT, &token),
            )
        };
        assert_eq!(named("192.168.1.5:41234"), (true, false));
        assert_eq!(named("localhost:41234"), (false, true));
        assert_eq!(named("127.0.0.1:41234"), (false, true));
        assert_eq!(named("evil.example:41234"), (false, false));
        for (peer, near) in [
            ("127.0.0.1:9", true),
            ("192.168.1.9:9", true),
            ("10.1.2.3:9", true),
            ("8.8.8.8:9", false),
            ("100.114.1.2:9", false),
            ("[::1]:9", false),
        ] {
            assert_eq!(is_near(peer.parse().unwrap()), near, "{peer}");
        }
    }

    fn one_address() -> Vec<NetAddress> {
        vec![NetAddress {
            address: Ipv4Addr::new(192, 168, 1, 5),
            name: "card".to_owned(),
            network: Some("home".to_owned()),
        }]
    }

    /// On this PC only until a second word, only an address this PC has, and off again with the feed.
    #[test]
    fn the_network_is_chosen_apart_and_never_every_address() {
        let dir = Scratch::new("feed-net");
        let feed = TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::new(MemoryStore::new())),
        )
        .with_addresses(one_address);
        let ip = Ipv4Addr::new(192, 168, 1, 5);
        assert_eq!(feed.net(&v(), Some(ip)), Err(Refused::Off));
        feed.on(&v(), wish()).unwrap();
        assert_eq!(feed.address(&v()).unwrap().1, None);
        assert_eq!(feed.view(&v()).unwrap()["net"]["at"], Value::Null);
        for other in [
            Ipv4Addr::UNSPECIFIED,
            Ipv4Addr::LOCALHOST,
            Ipv4Addr::new(192, 168, 1, 6),
        ] {
            assert!(matches!(feed.net(&v(), Some(other)), Err(Refused::Bad(_))));
        }
        assert_eq!(feed.feed(&v()).unwrap().unwrap().net, None);

        feed.net(&v(), Some(ip)).unwrap();
        let (here, there) = feed.address(&v()).unwrap();
        assert_eq!(there, Some(here.replace("127.0.0.1", "192.168.1.5")));
        // other days keep it, a new address too
        feed.on(&v(), Wish { back: 1, ..wish() }).unwrap();
        feed.renew(&v()).unwrap();
        assert_eq!(feed.feed(&v()).unwrap().unwrap().net, Some(ip));
        assert_eq!(feed.view(&v()).unwrap()["net"]["error"], Value::Null);

        // this PC got another address: said, and the choice is kept for when it is back
        let feed = feed.with_addresses(Vec::new);
        let doc = feed.view(&v()).unwrap();
        assert_eq!(doc["net"]["at"], "192.168.1.5");
        assert!(doc["net"]["error"]
            .as_str()
            .unwrap()
            .contains("192.168.1.5"));
        feed.net(&v(), None).unwrap();
        assert_eq!(feed.address(&v()).unwrap().1, None);

        let feed = feed.with_addresses(one_address);
        feed.net(&v(), Some(ip)).unwrap();
        feed.off(&v()).unwrap();
        feed.on(&v(), wish()).unwrap();
        assert_eq!(
            feed.feed(&v()).unwrap().unwrap().net,
            None,
            "asked for again"
        );
    }

    /// An engine nobody asks: these listeners get no request.
    struct NoEngine;

    impl Engine for NoEngine {
        fn call<'a>(
            &'a self,
            _: crate::engine::Method,
            _: Option<&'a Value>,
        ) -> crate::engine::CallFuture<'a> {
            Box::pin(async { Err(crate::engine::EngineError::Timeout) })
        }
    }

    fn loopback_as_network() -> Vec<NetAddress> {
        vec![NetAddress {
            address: Ipv4Addr::new(127, 0, 0, 2),
            name: "card".to_owned(),
            network: Some("home".to_owned()),
        }]
    }

    /// The `net` part of the state once it says why the network gets no answer (10 s at most).
    async fn told_net(feed: &Arc<TimeFeed>) -> Value {
        let running = tokio::spawn(Arc::clone(feed).serve(
            Arc::new(NoEngine),
            v(),
            Arc::default(),
            Arc::default(),
        ));
        let mut net = Value::Null;
        for _ in 0..200 {
            tokio::time::sleep(Duration::from_millis(50)).await;
            let of = Arc::clone(feed);
            net = tokio::task::spawn_blocking(move || of.view(&v()).unwrap()["net"].clone())
                .await
                .unwrap();
            if !net["error"].is_null() {
                break;
            }
        }
        running.abort();
        net
    }

    /// Without the listener on this PC there is none in the network either: the page must not say that it answers.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_network_that_never_listens_is_not_said_to_answer() {
        let dir = Scratch::new("feed-up");
        let store = Arc::new(MemoryStore::new());
        let feed = Arc::new(
            TimeFeed::new(
                dir.path().to_path_buf(),
                Arc::default(),
                Some(Arc::clone(&store) as Arc<dyn SecretStore>),
            )
            .with_addresses(loopback_as_network),
        );
        let of = Arc::clone(&feed);
        let (port, id) = tokio::task::spawn_blocking(move || {
            of.on(&v(), wish()).unwrap();
            of.net(&v(), Some(Ipv4Addr::new(127, 0, 0, 2))).unwrap();
            assert!(!of.net_settled(&v()).unwrap(), "nothing was tried yet");
            let kept = of.feed(&v()).unwrap().unwrap();
            (kept.port, kept.id)
        })
        .await
        .unwrap();

        // another program has the port of this PC
        let held = std::net::TcpListener::bind(("127.0.0.1", port)).unwrap();
        let net = told_net(&feed).await;
        assert_eq!(net["listening"], false, "{net}");
        let why = net["error"].as_str().unwrap_or_default();
        assert!(why.contains(&format!("the port {port} is taken")), "{net}");
        drop(held);

        // the token is gone from the keyring
        store.delete(&TimeFeed::key(&id).unwrap()).unwrap();
        feed.changed(&v());
        let net = told_net(&feed).await;
        assert_eq!(net["listening"], false, "{net}");
        let why = net["error"].as_str().unwrap_or_default();
        assert!(why.contains("the token is gone"), "{net}");
    }

    const NET: Ipv4Addr = Ipv4Addr::new(127, 0, 0, 2);

    /// A feed that is on and chosen for the network at `NET`, and the port it has.
    async fn feed_in_the_network(
        dir: &Scratch,
        addresses: fn() -> Vec<NetAddress>,
    ) -> (Arc<TimeFeed>, u16) {
        let feed = TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::new(MemoryStore::new())),
        )
        .with_addresses(addresses);
        let feed = Arc::new(feed);
        let of = Arc::clone(&feed);
        let port = tokio::task::spawn_blocking(move || {
            of.on(&v(), wish()).unwrap();
            of.net(&v(), Some(NET)).unwrap();
            of.feed(&v()).unwrap().unwrap().port
        })
        .await
        .unwrap();
        (feed, port)
    }

    /// A connection to `NET` from the address `from` of this machine, tried until something listens (10 s at most).
    async fn connect(from: Ipv4Addr, port: u16) -> TcpStream {
        for _ in 0..200 {
            let socket = tokio::net::TcpSocket::new_v4().unwrap();
            socket.bind((from, 0).into()).unwrap();
            if let Ok(stream) = socket.connect((NET, port).into()).await {
                return stream;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("nothing listens at {NET}:{port}");
    }

    /// The first line the feed answers `path` with on `stream`; empty: it hung up.
    async fn ask_on(mut stream: TcpStream, port: u16, path: &str) -> String {
        let head = format!("GET {path} HTTP/1.1\r\nHost: {NET}:{port}\r\n\r\n");
        let mut text = Vec::new();
        if stream.write_all(head.as_bytes()).await.is_ok() {
            let read = stream.read_to_end(&mut text);
            let _ = tokio::time::timeout(Duration::from_secs(5), read).await;
        }
        let text = String::from_utf8_lossy(&text).into_owned();
        text.lines().next().unwrap_or_default().to_owned()
    }

    /// A port that is taken for a moment only does not cost the address the wait for the next try.
    #[tokio::test]
    async fn a_port_that_is_free_again_at_once_is_taken_at_once() {
        let held = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = held.local_addr().unwrap().port();
        let opened = tokio::spawn(bind(Ipv4Addr::LOCALHOST, port));
        tokio::time::sleep(3 * BIND_STEP).await;
        assert!(!opened.is_finished(), "given up, or not taken at all");
        drop(held);
        let listener = opened.await.unwrap().unwrap();
        assert_eq!(listener.local_addr().unwrap().port(), port);

        let taken = bind(Ipv4Addr::LOCALHOST, port).await.unwrap_err();
        assert_eq!(taken.kind(), std::io::ErrorKind::AddrInUse);
    }

    /// One device that opens connections and says nothing keeps no other device out.
    #[tokio::test(flavor = "multi_thread")]
    #[cfg_attr(
        target_os = "macos",
        ignore = "macOS has no 127.0.0.2 of its own to listen at"
    )]
    async fn one_sender_cannot_take_every_place_in_the_network() {
        let dir = Scratch::new("feed-places");
        let (feed, port) = feed_in_the_network(&dir, loopback_as_network).await;
        let running = tokio::spawn(Arc::clone(&feed).serve(
            Arc::new(NoEngine),
            v(),
            Arc::default(),
            Arc::default(),
        ));
        let mut silent = Vec::new();
        for _ in 0..MAX_CONNECTIONS {
            silent.push(connect(Ipv4Addr::new(127, 0, 0, 3), port).await);
        }
        let other = connect(Ipv4Addr::new(127, 0, 0, 4), port).await;
        assert_eq!(ask_on(other, port, "/").await, "HTTP/1.1 404 Not Found");
        drop(silent);
        running.abort();
    }

    /// Its places are free again when its connections end, and all of them together are no more than before.
    #[test]
    fn a_sender_holds_a_part_of_the_places_and_gives_them_back() {
        let ip = |n: u8| IpAddr::V4(Ipv4Addr::new(192, 168, 1, n));
        let places = Places::new(MAX_PER_SENDER);
        let one: Vec<_> = (0..MAX_PER_SENDER)
            .filter_map(|_| places.take(ip(1)))
            .collect();
        assert_eq!(one.len(), MAX_PER_SENDER);
        assert!(places.take(ip(1)).is_none());
        let others: Vec<_> = (2..=20).filter_map(|n| places.take(ip(n))).collect();
        assert_eq!(one.len() + others.len(), MAX_CONNECTIONS);
        drop(one);
        assert!(places.take(ip(1)).is_some());
        drop(others);
        assert!(places.held().is_empty(), "nobody is remembered");
    }

    /// `loopback_as_network` in the network the test says: 0 home, 1 another one, 2 one that is not recognised.
    static WHERE: std::sync::atomic::AtomicU8 = std::sync::atomic::AtomicU8::new(0);

    fn travelling() -> Vec<NetAddress> {
        let network = match WHERE.load(Ordering::SeqCst) {
            0 => Some("home".to_owned()),
            1 => Some("cafe".to_owned()),
            _ => None,
        };
        let mut found = loopback_as_network();
        found[0].network = network;
        found
    }

    async fn on_a_thread<T: Send + 'static>(
        feed: &Arc<TimeFeed>,
        work: impl FnOnce(&TimeFeed) -> T + Send + 'static,
    ) -> T {
        let feed = Arc::clone(feed);
        tokio::task::spawn_blocking(move || work(&feed))
            .await
            .unwrap()
    }

    /// Wait until the feed took up the last change (10 s at most). Until then the listener of before may still stand, and
    /// it hangs up on whoever it let in once it sees the change.
    async fn settled(feed: &Arc<TimeFeed>) {
        for _ in 0..200 {
            if on_a_thread(feed, |f| f.net_settled(&v()).unwrap()).await {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("the feed never took up the change");
    }

    /// The same address in another network opens nothing there: not at a request, not after a start of the hub, and
    /// back at home it answers again. A word of the person opens it where the PC is now, and only there.
    #[tokio::test(flavor = "multi_thread")]
    #[cfg_attr(
        target_os = "macos",
        ignore = "macOS has no 127.0.0.2 of its own to listen at"
    )]
    async fn the_same_address_in_another_network_is_not_answered_without_a_new_word() {
        let dir = Scratch::new("feed-travel");
        let (feed, port) = feed_in_the_network(&dir, travelling).await;
        let serve = |feed: &Arc<TimeFeed>| {
            tokio::spawn(Arc::clone(feed).serve(
                Arc::new(NoEngine),
                v(),
                Arc::default(),
                Arc::default(),
            ))
        };
        let near = Ipv4Addr::new(127, 0, 0, 3);
        let path = on_a_thread(&feed, |f| {
            let address = f.address(&v()).unwrap().0;
            format!("/feed/{}", address.rsplit('/').next().unwrap())
        })
        .await;
        // the engine of this test makes no calendar: 503 is the answer to whoever may ask
        let (may, may_not) = ("HTTP/1.1 503 Service Unavailable", "HTTP/1.1 404 Not Found");
        let mut running = serve(&feed);
        assert_eq!(ask_on(connect(near, port).await, port, &path).await, may);

        for (place, elsewhere) in [(1, true), (2, false)] {
            // the PC wakes up elsewhere: the listener still stands
            WHERE.store(place, Ordering::SeqCst);
            assert_eq!(
                ask_on(connect(near, port).await, port, &path).await,
                may_not
            );
            let net = on_a_thread(&feed, |f| f.view(&v()).unwrap()["net"].clone()).await;
            assert_eq!(net["elsewhere"], elsewhere, "{net}");
            assert_eq!(net["listening"], false, "{net}");
            assert!(net["error"].is_string(), "{net}");

            // a hub that starts there does not even listen
            running.abort();
            assert!(running.await.unwrap_err().is_cancelled());
            on_a_thread(&feed, |f| f.changed(&v())).await;
            running = serve(&feed);
            settled(&feed).await;
            assert!(TcpStream::connect((NET, port)).await.is_err());

            WHERE.store(0, Ordering::SeqCst);
            on_a_thread(&feed, |f| f.changed(&v())).await;
            assert_eq!(ask_on(connect(near, port).await, port, &path).await, may);
        }

        WHERE.store(2, Ordering::SeqCst);
        let refused = on_a_thread(&feed, |f| f.net(&v(), Some(NET))).await;
        assert!(matches!(refused, Err(Refused::Bad(_))), "{refused:?}");
        WHERE.store(1, Ordering::SeqCst);
        on_a_thread(&feed, |f| f.net(&v(), Some(NET)).unwrap()).await;
        settled(&feed).await;
        assert_eq!(ask_on(connect(near, port).await, port, &path).await, may);
        WHERE.store(0, Ordering::SeqCst);
        assert_eq!(
            ask_on(connect(near, port).await, port, &path).await,
            may_not
        );
        running.abort();
    }

    /// The listener is closed in another network, not only silent, and opens again at home. The clock of the test runs.
    #[tokio::test(start_paused = true)]
    #[cfg_attr(
        target_os = "macos",
        ignore = "macOS has no 127.0.0.2 of its own to listen at"
    )]
    async fn who_leaves_the_network_is_noticed_without_a_request() {
        static HOME: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
        fn addresses() -> Vec<NetAddress> {
            let mut found = loopback_as_network();
            if !HOME.load(Ordering::SeqCst) {
                found[0].network = Some("cafe".to_owned());
            }
            found
        }
        let dir = Scratch::new("feed-left");
        let (feed, _) = feed_in_the_network(&dir, addresses).await;
        let running = tokio::spawn(Arc::clone(&feed).serve(
            Arc::new(NoEngine),
            v(),
            Arc::default(),
            Arc::default(),
        ));
        for home in [true, false, true] {
            HOME.store(home, Ordering::SeqCst);
            let mut told;
            let mut looks = 0;
            loop {
                tokio::time::sleep(3 * AGAIN).await;
                told = feed.told().get(&v()).cloned().unwrap_or_default();
                // Held for a real moment by a program another test starts (`BIND_TRIES`), which the clock of this test
                // jumps over: give it real time.
                let taken = told
                    .net_error
                    .as_ref()
                    .is_some_and(|e| e.contains("is taken"));
                if !taken || looks == 100 {
                    break;
                }
                looks += 1;
                std::thread::sleep(Duration::from_millis(50));
            }
            assert_eq!(
                (told.net_up, told.net_error.is_none()),
                (home, home),
                "{told:?}"
            );
        }
        running.abort();
    }

    /// A choice from before the hub told networks apart, or in the hands of another feed, opens nothing.
    #[test]
    fn a_choice_without_the_mark_of_this_network_has_to_be_made_again() {
        let ip = Ipv4Addr::new(192, 168, 1, 5);
        let now = one_address();
        assert_eq!(stands("a", ip, None, &now), Err(Astray::Elsewhere(ip)));
        let kept = mark("a", "home");
        assert!(!kept.contains("home"));
        assert_eq!(stands("a", ip, Some(&kept), &now), Ok(()));
        assert_eq!(
            stands("b", ip, Some(&kept), &now),
            Err(Astray::Elsewhere(ip))
        );
        assert_eq!(stands("a", ip, Some(&kept), &[]), Err(Astray::Gone(ip)));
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
        assert_eq!(
            feed.feed(&v()).unwrap(),
            None,
            "off until it is switched on"
        );
        assert_eq!(feed.address(&v()), Err(Refused::Off));
        assert_eq!(feed.renew(&v()), Err(Refused::Off));

        feed.on(&v(), wish()).unwrap();
        let kept = feed.feed(&v()).unwrap().unwrap();
        assert_eq!(kept.wish.titles, Titles::Busy);
        assert!(PORTS.contains(&kept.port), "{}", kept.port);
        let first = feed.address(&v()).unwrap().0;
        let token = first.rsplit('/').next().unwrap().trim_end_matches(".ics");
        assert_eq!(token.len(), 64);
        assert!(first.starts_with(&format!("http://127.0.0.1:{}/feed/", kept.port)));
        for entry in std::fs::read_dir(dir.path()).unwrap() {
            let text = std::fs::read_to_string(entry.unwrap().path()).unwrap();
            assert!(!text.contains(token), "{text}");
        }
        assert!(!feed.view(&v()).unwrap().to_string().contains(token));

        // another window keeps the address
        let full = Wish {
            titles: Titles::Full,
            ..wish()
        };
        feed.on(&v(), full).unwrap();
        assert_eq!(feed.address(&v()).unwrap().0, first);
        feed.renew(&v()).unwrap();
        assert_ne!(feed.address(&v()).unwrap().0, first);

        let key = TimeFeed::key(&kept.id).unwrap();
        assert!(store.get(&key).unwrap().is_some());
        feed.off(&v()).unwrap();
        assert!(store.get(&key).unwrap().is_none());
        assert_eq!(feed.address(&v()), Err(Refused::Off));
    }

    #[test]
    fn no_feed_without_a_keyring_or_with_a_window_too_long() {
        let dir = Scratch::new("feed-refused");
        let none = TimeFeed::new(dir.path().to_path_buf(), Arc::default(), None);
        assert_eq!(none.on(&v(), wish()), Err(Refused::NoKeyring));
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
        assert!(matches!(feed.on(&v(), long), Err(Refused::Bad(_))));
        assert_eq!(feed.feed(&v()).unwrap(), None);
    }

    /// A hub from before the other calendars kept one feed per vault: it stands, and every other calendar has an address
    /// and a token of its own that comes and goes without it.
    #[test]
    fn every_calendar_has_its_own_address_and_the_first_one_stays() {
        let dir = Scratch::new("feed-calendars");
        let store = Arc::new(MemoryStore::new());
        let feed = TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::clone(&store) as Arc<dyn SecretStore>),
        );
        let token = "ab".repeat(TOKEN_BYTES);
        let old = json!({ "time_feed": { "v": {
            "id": "00112233445566aa", "port": 20_001, "back": 5, "ahead": 6, "titles": "full",
        } } });
        std::fs::write(dir.join("config.json"), old.to_string()).unwrap();
        store
            .set(
                &TimeFeed::key("00112233445566aa").unwrap(),
                &appkit_keyring::Secret::new(token.clone()).unwrap(),
            )
            .unwrap();
        let work = format!("http://127.0.0.1:20001/feed/{token}.ics");
        assert_eq!(feed.address(&v()).unwrap().0, work);
        assert_eq!(feed.chosen("v"), Ok(vec![Calendar::Work]));

        let others = [Calendar::Study, Calendar::Meetings, Calendar::Tasks];
        let of = |calendar| Of::new("v", calendar);
        let mut seen = vec![work.clone()];
        for calendar in others {
            assert_eq!(
                feed.address(&of(calendar)),
                Err(Refused::Off),
                "asked first"
            );
            feed.on(&of(calendar), wish()).unwrap();
            let address = feed.address(&of(calendar)).unwrap().0;
            for other in &seen {
                let parts = |a: &str| {
                    let (host, path) = a.rsplit_once('/').unwrap();
                    (host.to_owned(), path.to_owned())
                };
                let (mine, theirs) = (parts(&address), parts(other));
                assert!(mine.0 != theirs.0 && mine.1 != theirs.1, "shared");
            }
            seen.push(address);
        }
        assert_eq!(feed.chosen("v"), Ok(Calendar::ALL.to_vec()));
        assert!(feed.chosen("another").unwrap().is_empty());

        // one is renewed, one is taken back: the others hold
        feed.renew(&of(Calendar::Meetings)).unwrap();
        assert_ne!(feed.address(&of(Calendar::Meetings)).unwrap().0, seen[2]);
        feed.off(&of(Calendar::Study)).unwrap();
        assert_eq!(feed.address(&of(Calendar::Study)), Err(Refused::Off));
        assert_eq!(feed.address(&v()).unwrap().0, work);
        assert_eq!(feed.address(&of(Calendar::Tasks)).unwrap().0, seen[3]);
        let text = std::fs::read_to_string(dir.join("config.json")).unwrap();
        let doc: Value = serde_json::from_str(&text).unwrap();
        assert_eq!(doc["time_feed"], old["time_feed"], "{text}");

        // the word for the network is given for one calendar
        let feed = feed.with_addresses(one_address);
        let ip = Ipv4Addr::new(192, 168, 1, 5);
        feed.net(&of(Calendar::Tasks), Some(ip)).unwrap();
        assert!(feed.address(&of(Calendar::Tasks)).unwrap().1.is_some());
        assert_eq!(feed.address(&v()).unwrap().1, None);
    }

    /// The listener of one calendar does not end because of another one: a connection it holds stays open.
    #[tokio::test(flavor = "multi_thread")]
    async fn a_change_of_one_calendar_leaves_the_connections_of_another() {
        let dir = Scratch::new("feed-apart");
        let feed = Arc::new(TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::new(MemoryStore::new())),
        ));
        let bounds = Arc::new(Bounds::new());
        let tasks = Of::new("v", Calendar::Tasks);
        let of = tasks.clone();
        let port = on_a_thread(&feed, move |f| {
            f.on(&v(), wish()).unwrap();
            f.on(&of, wish()).unwrap();
            f.feed(&v()).unwrap().unwrap().port
        })
        .await;
        let running = [v(), tasks.clone()].map(|of| {
            tokio::spawn(Arc::clone(&feed).serve(
                Arc::new(NoEngine),
                of,
                Arc::default(),
                Arc::clone(&bounds),
            ))
        });
        let mut held = None;
        for _ in 0..200 {
            if let Ok(stream) = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await {
                held = Some(stream);
                break;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let mut held = held.expect("the work time listens");
        let of = tasks.clone();
        on_a_thread(&feed, move |f| {
            f.renew(&of).unwrap();
            f.off(&of).unwrap();
        })
        .await;
        tokio::time::sleep(Duration::from_millis(300)).await;
        let head = format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
        held.write_all(head.as_bytes()).await.unwrap();
        let mut text = String::new();
        held.read_to_string(&mut text).await.unwrap();
        assert!(text.starts_with("HTTP/1.1 404 Not Found"), "{text}");
        for job in running {
            job.abort();
        }
    }

    /// Four addresses give nobody four times the connections or the guesses.
    #[tokio::test(flavor = "multi_thread")]
    async fn the_limits_hold_for_all_calendars_together() {
        let dir = Scratch::new("feed-bounds");
        let feed = Arc::new(TimeFeed::new(
            dir.path().to_path_buf(),
            Arc::default(),
            Some(Arc::new(MemoryStore::new())),
        ));
        let bounds = Arc::new(Bounds::new());
        let ports = on_a_thread(&feed, |f| {
            Calendar::ALL.map(|c| {
                let of = Of::new("v", c);
                f.on(&of, wish()).unwrap();
                f.feed(&of).unwrap().unwrap().port
            })
        })
        .await;
        let running = Calendar::ALL.map(|c| {
            tokio::spawn(Arc::clone(&feed).serve(
                Arc::new(NoEngine),
                Of::new("v", c),
                Arc::default(),
                Arc::clone(&bounds),
            ))
        });
        let line = |port: u16| async move {
            for _ in 0..200 {
                if let Ok(mut stream) = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).await {
                    let head = format!("GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n");
                    let mut text = String::new();
                    let _ = stream.write_all(head.as_bytes()).await;
                    let _ = stream.read_to_string(&mut text).await;
                    return text.lines().next().unwrap_or_default().to_owned();
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            panic!("nothing listens at {port}");
        };
        let mut refused = 0;
        for n in 0..MAX_ANSWERS + 8 {
            let said = line(ports[n % ports.len()]).await;
            refused += usize::from(said.contains("429"));
        }
        // a slow machine may see the first of them leave the minute
        assert!(refused >= 1, "wrong addresses are counted per calendar");

        // silent connections at two of the calendars take the places of all
        let mut silent = Vec::new();
        for n in 0..MAX_CONNECTIONS {
            silent.push(
                TcpStream::connect((Ipv4Addr::LOCALHOST, ports[n % 2]))
                    .await
                    .unwrap(),
            );
        }
        for _ in 0..100 {
            if bounds.here.places.held().values().sum::<usize>() == MAX_CONNECTIONS {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        assert_eq!(line(ports[3]).await, "", "a place was left");
        drop(silent);
        for job in running {
            job.abort();
        }
    }
}
