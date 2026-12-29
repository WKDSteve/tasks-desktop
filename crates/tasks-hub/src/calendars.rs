//! Calendar sources: other programs' calendars (an `.ics` file or a published `https` link) that the views lay over the
//! own entries. **Nothing of them goes into a vault**: the hub reads the text, keeps it in memory only and lets the
//! engine read the events out of it (`time_read_ics`).
//!
//! The sources are settings of this device, per vault (`calendars` of `config.json`, keyed by the folder of the vault).
//! **A link is a secret** (whoever has it reads the calendar): it is in the keyring of the system, never in the settings,
//! an answer or a log; the settings keep only the host and the last characters so that a person tells two apart.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use appkit_hub::BoxFuture;
use appkit_keyring::{Secret, SecretKey, SecretStore};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// The most sources a vault has.
pub const MAX_SOURCES: usize = 8;
/// The longest calendar that is read, in bytes: the limit of the engine's `time_read_ics` (`contract.MAX_ICS_TEXT`).
pub const MAX_BYTES: usize = 240_000;
/// The longest name of a source, in characters.
const MAX_NAME: usize = 60;
/// How long a link is taken for fresh before it is asked again.
pub const REFRESH_EVERY: Duration = Duration::from_secs(15 * 60);
/// After a failed try a link is left alone this long (a page that is reloaded must not hammer the server).
pub const RETRY_AFTER: Duration = Duration::from_secs(60);
/// The time one fetch may take, with its redirects.
pub const FETCH_TIMEOUT: Duration = Duration::from_secs(20);
/// The time one file may take: a folder of the network that is gone holds a read for minutes.
pub const FILE_TIMEOUT: Duration = Duration::from_secs(10);
/// The redirects a fetch follows, each to `https` again.
const MAX_REDIRECTS: usize = 3;

/// What a source is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    File,
    Link,
}

/// The symbol of a source on the page, the person's choice: one of the page's own, never a picture from elsewhere.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Icon {
    #[default]
    General,
    Outlook,
    Zoom,
    Google,
}

impl Icon {
    /// Not written into the settings, so that they stay as they were for a source without a choice.
    #[allow(clippy::trivially_copy_pass_by_ref)] // the shape serde asks for
    fn is_general(&self) -> bool {
        *self == Icon::General
    }
}

/// Who may be told the events of a source: the person's choice, never guessed from the source.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Class {
    /// Only the page of this PC.
    #[default]
    Private,
    /// Paired devices too: time, title, link and the name of the source (`server::calendars::calendar_released`).
    Devices,
}

impl Class {
    /// Not written into the settings: a source without a word is private.
    #[allow(clippy::trivially_copy_pass_by_ref)] // the shape serde asks for
    fn is_private(&self) -> bool {
        *self == Class::Private
    }
}

/// One source as the settings keep it. A link itself is not here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    /// 16 hex digits; the account of the link in the keyring is `ics-<id>`.
    pub id: String,
    pub name: String,
    pub kind: Kind,
    /// The file of a `file` source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub path: Option<PathBuf>,
    /// The host and the last characters of the link of a `link` source.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(default, skip_serializing_if = "Icon::is_general")]
    pub icon: Icon,
    #[serde(default, skip_serializing_if = "Class::is_private")]
    pub class: Class,
}

/// Is this a source the hub may keep (the settings are checked on load)?
pub fn valid_source(source: &Source) -> Result<(), &'static str> {
    if source.id.len() != 16 || !source.id.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("a calendar id is 16 hex digits");
    }
    valid_name(&source.name)?;
    match source.kind {
        Kind::File if source.path.as_deref().is_some_and(valid_path) && source.hint.is_none() => {
            Ok(())
        }
        Kind::Link if source.path.is_none() => Ok(()),
        _ => Err("a file source has the path of an .ics file, a link source none"),
    }
}

fn valid_name(name: &str) -> Result<(), &'static str> {
    if name.trim().is_empty()
        || name.chars().count() > MAX_NAME
        || name.chars().any(char::is_control)
    {
        return Err("a name is 1 to 60 characters, one line");
    }
    Ok(())
}

/// An absolute path of a file that ends in `.ics`.
fn valid_path(path: &Path) -> bool {
    path.is_absolute()
        && path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("ics"))
}

/// The link as it is fetched: `webcal` read as `https`, only `https`, without a user or password in it, short enough for
/// the keyring. The error never holds the link.
pub fn normal_link(link: &str) -> Result<reqwest::Url, &'static str> {
    let link = link.trim();
    let link = match link.split_once("://") {
        Some((scheme, rest)) if scheme.eq_ignore_ascii_case("webcal") => format!("https://{rest}"),
        _ => link.to_owned(),
    };
    let url = reqwest::Url::parse(&link).map_err(|_| "the link is not an address")?;
    if url.scheme() != "https" || url.host_str().is_none() {
        return Err("a calendar link begins with https:// (or webcal://)");
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("a link with a user or a password in it is not taken");
    }
    if url.as_str().len() > appkit_keyring::MAX_SECRET_LEN {
        return Err("the link is too long");
    }
    Ok(url)
}

/// What a person tells a link by: its host and the last characters of its last part that is a key. Only a long part is
/// one, so that six characters of it tell nothing; the file name after it (`calendar.ics`, `basic.ics`) is the same in
/// every link of a service.
fn hint_of(url: &reqwest::Url) -> String {
    const KEY_LEN: usize = 20;
    let host = url.host_str().unwrap_or("");
    let after = [url.path(), url.query().unwrap_or("")].join("?");
    let key = after
        .split(['/', '?', '&', '=', '#'])
        // the id of a calendar is written like a mail address: what is before the `@` tells it apart
        .map(|part| part.split_once("%40").map_or(part, |(name, _)| name))
        .map(|part| part.split_once('@').map_or(part, |(name, _)| name))
        .map(|part| part.strip_suffix(".ics").unwrap_or(part))
        .rfind(|part| part.len() >= KEY_LEN && part.is_ascii());
    match key {
        Some(key) => format!("{host} …{}", &key[key.len() - 6..]),
        None => host.to_owned(),
    }
}

/// Where the sources are kept: the settings file.
pub trait SourcesFile: Send + Sync {
    /// The sources of the vault `vault`; the error is one line for the person.
    fn load(&self, vault: &str) -> Result<Vec<Source>, String>;
    /// Keep `sources` as those of `vault` (none: the vault is taken out).
    fn save(&self, vault: &str, sources: &[Source]) -> Result<(), String>;
}

/// The settings file of the hub.
pub struct SettingsFile {
    dir: PathBuf,
    gate: Arc<tokio::sync::Mutex<()>>,
}

impl SettingsFile {
    #[must_use]
    pub fn new(dir: PathBuf, gate: Arc<tokio::sync::Mutex<()>>) -> Self {
        Self { dir, gate }
    }
}

impl SourcesFile for SettingsFile {
    fn load(&self, vault: &str) -> Result<Vec<Source>, String> {
        let file = crate::config::load_file(&self.dir)
            .map_err(|_| "the settings file cannot be read".to_owned())?;
        let mut sources = file.app.calendars.get(vault).cloned().unwrap_or_default();
        sources.retain(|s| valid_source(s).is_ok());
        sources.truncate(MAX_SOURCES);
        Ok(sources)
    }

    fn save(&self, vault: &str, sources: &[Source]) -> Result<(), String> {
        let _gate = self.gate.blocking_lock();
        let mut file = crate::config::load_file(&self.dir)
            .map_err(|_| "the settings file cannot be read".to_owned())?;
        if sources.is_empty() {
            file.app.calendars.remove(vault);
        } else {
            file.app
                .calendars
                .insert(vault.to_owned(), sources.to_vec());
        }
        crate::config::save_file(&self.dir, &file)
    }
}

/// What a fetch is asked with: the tags of the answer before (`If-None-Match`, `If-Modified-Since`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Tags {
    pub etag: Option<String>,
    pub last_modified: Option<String>,
}

/// What a fetch brought.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Fetched {
    NotModified,
    Body { text: String, tags: Tags },
}

/// Where a link is fetched. The error is one line for the person and holds nothing of the link.
pub trait Fetch: Send + Sync {
    fn get<'a>(
        &'a self,
        url: &'a reqwest::Url,
        tags: &'a Tags,
    ) -> BoxFuture<'a, Result<Fetched, String>>;
}

/// Only public addresses: a link must not reach a service of this machine or of the local network.
struct PublicOnly;

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_owned();
        Box::pin(async move {
            let found: Vec<SocketAddr> = tokio::net::lookup_host((host.as_str(), 0))
                .await?
                .filter(|a| appkit_hub::push_net::is_public(a.ip()))
                .collect();
            if found.is_empty() {
                return Err("no public address".into());
            }
            Ok(Box::new(found.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// A literal address skips the resolver, so it is judged by itself.
fn literal_refused(url: &reqwest::Url, local: bool) -> bool {
    !local
        && url
            .host_str()
            .and_then(|h| h.trim_matches(['[', ']']).parse::<std::net::IpAddr>().ok())
            .is_some_and(|ip| !appkit_hub::push_net::is_public(ip))
}

/// Why a redirect to `url` after `before` addresses is not followed.
fn redirect_refused(url: &reqwest::Url, before: usize, local: bool) -> Option<&'static str> {
    if before > MAX_REDIRECTS {
        Some("too many redirects")
    } else if url.scheme() != "https" || literal_refused(url, local) {
        Some("a redirect to an address that is not allowed")
    } else {
        None
    }
}

/// The real network: `https` only, the roots of webpki, no proxy of the system, a time and a size limit, redirects to
/// public `https` addresses only.
pub struct NetFetch {
    client: reqwest::Client,
    local: bool,
}

impl NetFetch {
    /// `roots`: further trusted roots (PEM) and `local`: let loopback addresses through. **Both for tests only**: a
    /// release build of the hub passes neither.
    pub fn new(roots: &[Vec<u8>], local: bool) -> Result<Self, String> {
        let redirects = reqwest::redirect::Policy::custom(move |attempt| {
            match redirect_refused(attempt.url(), attempt.previous().len(), local) {
                Some(why) => attempt.error(why),
                None => attempt.follow(),
            }
        });
        let mut builder = reqwest::Client::builder()
            .https_only(true)
            .no_proxy()
            .redirect(redirects)
            // the address is the secret: a redirect must not carry it on as `Referer`
            .referer(false)
            .timeout(FETCH_TIMEOUT)
            .use_rustls_tls();
        if !local {
            builder = builder.dns_resolver(Arc::new(PublicOnly));
        }
        for pem in roots {
            let root = reqwest::Certificate::from_pem(pem)
                .map_err(|_| "a test certificate cannot be read".to_owned())?;
            builder = builder.add_root_certificate(root);
        }
        let client = builder
            .build()
            .map_err(|_| "the client for calendar links cannot be made".to_owned())?;
        Ok(Self { client, local })
    }

    async fn fetch(&self, url: &reqwest::Url, tags: &Tags) -> Result<Fetched, String> {
        use reqwest::header;
        if literal_refused(url, self.local) {
            return Err("an address that is not allowed".to_owned());
        }
        let mut request = self.client.get(url.clone());
        if let Some(etag) = &tags.etag {
            request = request.header(header::IF_NONE_MATCH, etag);
        }
        if let Some(when) = &tags.last_modified {
            request = request.header(header::IF_MODIFIED_SINCE, when);
        }
        let mut response = request.send().await.map_err(say)?;
        if response.status() == reqwest::StatusCode::NOT_MODIFIED {
            return Ok(Fetched::NotModified);
        }
        if !response.status().is_success() {
            return Err(format!(
                "the server answered {}",
                response.status().as_u16()
            ));
        }
        let header_of = |name: header::HeaderName| {
            response
                .headers()
                .get(name)
                .and_then(|v| v.to_str().ok())
                .filter(|v| v.len() <= 256)
                .map(str::to_owned)
        };
        let tags = Tags {
            etag: header_of(header::ETAG),
            last_modified: header_of(header::LAST_MODIFIED),
        };
        if response
            .content_length()
            .is_some_and(|n| n > MAX_BYTES as u64)
        {
            return Err(too_big());
        }
        let mut body = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(say)? {
            if body.len() + chunk.len() > MAX_BYTES {
                return Err(too_big());
            }
            body.extend_from_slice(&chunk);
        }
        let text =
            String::from_utf8(body).map_err(|_| "the calendar is no UTF-8 text".to_owned())?;
        Ok(Fetched::Body { text, tags })
    }
}

impl Fetch for NetFetch {
    fn get<'a>(
        &'a self,
        url: &'a reqwest::Url,
        tags: &'a Tags,
    ) -> BoxFuture<'a, Result<Fetched, String>> {
        Box::pin(self.fetch(url, tags))
    }
}

/// An error of the client in one line, without the address (reqwest writes it into its own texts).
fn say(error: reqwest::Error) -> String {
    let why = if error.is_timeout() {
        "it took too long"
    } else if error.is_redirect() {
        "it redirects too often or to an address that is not allowed"
    } else if error.is_connect() {
        "the server cannot be reached"
    } else {
        "the transfer failed"
    };
    why.to_owned()
}

fn too_big() -> String {
    format!("the calendar is longer than the limit of {MAX_BYTES} bytes")
}

/// What the hub holds of one source, in memory only.
#[derive(Default, Clone)]
struct Held {
    /// The last text the engine took, and when it was read.
    good: Option<(Arc<str>, jiff::Timestamp)>,
    /// The tags of the good text: only they may be sent, a `304` means "what is held still holds".
    tags: Tags,
    /// A fetched text the engine has not judged yet, with its tags.
    pending: Option<(Arc<str>, Tags)>,
    /// Why the newest try failed.
    error: Option<String>,
    tried: Option<Instant>,
}

/// What [`Calendars::content`] gives a route: the text to read, and the source as the page shows it.
pub struct Content {
    pub source: Source,
    /// The text to read; none when there never was one.
    pub text: Option<Arc<str>>,
    /// When the text was read; for a candidate not judged yet, now.
    pub read_at: Option<jiff::Timestamp>,
    pub error: Option<String>,
    /// The text is new: tell [`Calendars::judged`] what the engine said of it.
    pub candidate: bool,
    /// The tags a fetched candidate came with.
    tags: Option<Tags>,
}

/// What became of a candidate text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Verdict {
    /// The engine read it.
    Good,
    /// The engine read the text and refused it: why.
    Bad(String),
    /// The engine gave no answer about the text (busy, too slow, gone): why. The text is judged another time.
    Unknown(String),
}

/// Why a change did not happen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refused {
    Bad(&'static str),
    NoKeyring,
    Unknown,
    Failed(String),
}

/// What the hub holds of the sources, by their id.
#[derive(Default)]
struct Memory {
    held: HashMap<String, Held>,
    /// The sources taken away (an id is never given twice): a read that was still on its way must not bring the text
    /// of one back.
    gone: HashSet<String>,
}

impl Memory {
    /// Change what is held of the source `id`; of one that is gone nothing is kept.
    fn with<T>(&mut self, id: &str, change: impl FnOnce(&mut Held) -> T) -> T {
        if self.gone.contains(id) {
            return change(&mut Held::default());
        }
        change(self.held.entry(id.to_owned()).or_default())
    }
}

fn locked<T>(of: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    of.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// How the text of a file is read (the tests put a slow one in).
type ReadFile = dyn Fn(&Path) -> Result<String, String> + Send + Sync;

/// The calendar sources of a hub.
pub struct Calendars {
    file: Arc<dyn SourcesFile>,
    secrets: Option<Arc<dyn SecretStore>>,
    fetch: Arc<dyn Fetch>,
    app: &'static str,
    memory: Mutex<Memory>,
    read_file: Arc<ReadFile>,
    file_timeout: Duration,
    /// The file sources whose read took too long and still runs: a folder that hangs holds one thread, not one per
    /// question.
    stuck: Arc<Mutex<HashSet<String>>>,
    /// One change of the sources at a time (the file and the keyring together).
    change: Mutex<()>,
}

impl Calendars {
    #[must_use]
    pub fn new(
        file: Arc<dyn SourcesFile>,
        secrets: Option<Arc<dyn SecretStore>>,
        fetch: Arc<dyn Fetch>,
    ) -> Self {
        Self {
            file,
            secrets,
            fetch,
            app: crate::IDENTITY.app,
            memory: Mutex::default(),
            read_file: Arc::new(read_file),
            file_timeout: FILE_TIMEOUT,
            stuck: Arc::default(),
            change: Mutex::new(()),
        }
    }

    fn memory(&self) -> std::sync::MutexGuard<'_, Memory> {
        locked(&self.memory)
    }

    fn key(&self, id: &str) -> Result<SecretKey, Refused> {
        SecretKey::new(self.app, &format!("ics-{id}"))
            .map_err(|_| Refused::Failed("the name of the keyring entry is not valid".to_owned()))
    }

    /// The sources of `vault`. Blocking.
    pub fn sources(&self, vault: &str) -> Result<Vec<Source>, String> {
        self.file.load(vault)
    }

    /// Add a source to `vault`: `path` of a file, or `link`. Blocking.
    pub fn add(
        &self,
        vault: &str,
        name: &str,
        path: Option<&str>,
        link: Option<&str>,
        icon: Icon,
    ) -> Result<Source, Refused> {
        valid_name(name).map_err(Refused::Bad)?;
        let mut bytes = [0_u8; 8];
        getrandom::fill(&mut bytes)
            .map_err(|_| Refused::Failed("no random number for the id".to_owned()))?;
        let id: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let (source, secret) = match (path, link) {
            (Some(path), None) => {
                let path = PathBuf::from(path.trim().trim_matches('"'));
                if !valid_path(&path) {
                    return Err(Refused::Bad("path is the full path of an .ics file"));
                }
                (
                    Source {
                        id,
                        name: name.trim().to_owned(),
                        kind: Kind::File,
                        path: Some(path),
                        hint: None,
                        icon,
                        class: Class::Private,
                    },
                    None,
                )
            }
            (None, Some(link)) => {
                let url = normal_link(link).map_err(Refused::Bad)?;
                (
                    Source {
                        id,
                        name: name.trim().to_owned(),
                        kind: Kind::Link,
                        path: None,
                        hint: Some(hint_of(&url)),
                        icon,
                        class: Class::Private,
                    },
                    Some(url.as_str().to_owned()),
                )
            }
            _ => return Err(Refused::Bad("a source is a path or a link")),
        };
        let _change = self
            .change
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut sources = self.file.load(vault).map_err(Refused::Failed)?;
        if sources.len() >= MAX_SOURCES {
            return Err(Refused::Bad("a vault has 8 calendar sources at most"));
        }
        if let Some(link) = secret {
            let store = self.secrets.as_deref().ok_or(Refused::NoKeyring)?;
            let secret = Secret::new(link).map_err(|e| Refused::Failed(e.to_string()))?;
            store
                .set(&self.key(&source.id)?, &secret)
                .map_err(|_| Refused::Failed("the keyring did not keep the link".to_owned()))?;
        }
        sources.push(source.clone());
        if let Err(why) = self.file.save(vault, &sources) {
            if source.kind == Kind::Link {
                // the link of a source that is not kept must not stay
                if let (Some(store), Ok(key)) = (self.secrets.as_deref(), self.key(&source.id)) {
                    let _ = store.delete(&key);
                }
            }
            return Err(Refused::Failed(why));
        }
        Ok(source)
    }

    /// Give the source `id` of `vault` another symbol. Blocking.
    pub fn set_icon(&self, vault: &str, id: &str, icon: Icon) -> Result<(), Refused> {
        self.change_source(vault, id, |source| source.icon = icon)
    }

    /// Release the source `id` of `vault` to paired devices, or take that back. Blocking.
    pub fn set_class(&self, vault: &str, id: &str, class: Class) -> Result<(), Refused> {
        self.change_source(vault, id, |source| source.class = class)
    }

    fn change_source(
        &self,
        vault: &str,
        id: &str,
        change: impl FnOnce(&mut Source),
    ) -> Result<(), Refused> {
        let _change = self
            .change
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut sources = self.file.load(vault).map_err(Refused::Failed)?;
        let source = sources
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or(Refused::Unknown)?;
        change(source);
        self.file.save(vault, &sources).map_err(Refused::Failed)
    }

    /// Take the source `id` of `vault` away, with its link in the keyring. Blocking.
    pub fn remove(&self, vault: &str, id: &str) -> Result<(), Refused> {
        let _change = self
            .change
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut sources = self.file.load(vault).map_err(Refused::Failed)?;
        let at = sources
            .iter()
            .position(|s| s.id == id)
            .ok_or(Refused::Unknown)?;
        let source = sources.remove(at);
        let mut taken = None;
        if source.kind == Kind::Link
            && let Some(store) = self.secrets.as_deref()
        {
            let key = self.key(&source.id)?;
            let link = store.get(&key).ok().flatten();
            store
                .delete(&key)
                .map_err(|_| Refused::Failed("the keyring did not delete the link".to_owned()))?;
            taken = link.map(|link| (store, key, link));
        }
        if let Err(why) = self.file.save(vault, &sources) {
            // the source is still there, so its link must be too
            if let Some((store, key, link)) = taken {
                let _ = store.set(&key, &link);
            }
            return Err(Refused::Failed(why));
        }
        let mut memory = self.memory();
        memory.held.remove(&source.id);
        memory.gone.insert(source.id);
        Ok(())
    }

    /// The link of a source from the keyring. Blocking.
    fn link_of(&self, id: &str) -> Result<reqwest::Url, String> {
        let store = self
            .secrets
            .as_deref()
            .ok_or_else(|| "this system has no keyring for the link".to_owned())?;
        let key = self
            .key(id)
            .map_err(|_| "the keyring entry is not valid".to_owned())?;
        let secret = store
            .get(&key)
            .map_err(|_| "the keyring could not be asked for the link".to_owned())?
            .ok_or_else(|| "the link is gone from the keyring: add the source again".to_owned())?;
        normal_link(secret.expose_for_use()).map_err(str::to_owned)
    }

    /// The text of `source` to read now: a file is read anew, a link fetched when it is old or `force` asks for it.
    pub async fn content(self: &Arc<Self>, source: Source, force: bool) -> Content {
        match source.kind {
            Kind::File => self.content_of_file(source).await,
            Kind::Link => self.content_of_link(source, force).await,
        }
    }

    /// [`Calendars::content`] of every source, the links asked at the same time: the answer waits for the slowest one,
    /// not for their sum. In the order of `sources`.
    pub async fn contents(self: &Arc<Self>, sources: Vec<Source>, force: bool) -> Vec<Content> {
        let mut set = tokio::task::JoinSet::new();
        for (at, source) in sources.iter().cloned().enumerate() {
            let this = Arc::clone(self);
            set.spawn(async move { (at, this.content(source, force).await) });
        }
        let mut found: Vec<Option<Content>> = sources.iter().map(|_| None).collect();
        while let Some(done) = set.join_next().await {
            if let Ok((at, content)) = done {
                found[at] = Some(content);
            }
        }
        sources
            .into_iter()
            .zip(found)
            .map(|(source, content)| {
                content.unwrap_or_else(|| {
                    self.keep_good(source, "reading the source stopped unexpectedly".to_owned())
                })
            })
            .collect()
    }

    async fn content_of_file(&self, source: Source) -> Content {
        let path = source.path.clone().unwrap_or_default();
        let slow = || "the file takes too long to read".to_owned();
        // one that did not come back in time is not asked again before it does
        if locked(&self.stuck).contains(&source.id) {
            return self.keep_good(source, slow());
        }
        let read_file = Arc::clone(&self.read_file);
        let mut work = tokio::task::spawn_blocking(move || read_file(&path));
        let read = match tokio::time::timeout(self.file_timeout, &mut work).await {
            Ok(done) => {
                done.unwrap_or_else(|_| Err("reading the file stopped unexpectedly".to_owned()))
            }
            Err(_) => {
                let (stuck, id) = (Arc::clone(&self.stuck), source.id.clone());
                locked(&stuck).insert(id.clone());
                tokio::spawn(async move {
                    let _ = work.await;
                    locked(&stuck).remove(&id);
                });
                Err(slow())
            }
        };
        match read {
            Ok(text) => self.offer(source, text.into(), None),
            Err(why) => self.keep_good(source, why),
        }
    }

    async fn content_of_link(self: &Arc<Self>, source: Source, force: bool) -> Content {
        let held = self
            .memory()
            .held
            .get(&source.id)
            .cloned()
            .unwrap_or_default();
        let fresh = held.tried.is_some_and(|at| {
            at.elapsed()
                < if held.error.is_some() {
                    RETRY_AFTER
                } else {
                    REFRESH_EVERY
                }
        });
        if fresh && !force {
            return match held.pending {
                Some((text, tags)) => self.offer(source, text, Some(tags)),
                None => Self::of_held(source, &held),
            };
        }
        let this = Arc::clone(self);
        let id = source.id.clone();
        let url = tokio::task::spawn_blocking(move || this.link_of(&id))
            .await
            .unwrap_or_else(|_| Err("the keyring stopped unexpectedly".to_owned()));
        let result = match url {
            // The tags only when the text they belong to is still held.
            Ok(url) => {
                let tags = if held.good.is_some() {
                    held.tags.clone()
                } else {
                    Tags::default()
                };
                self.fetch.get(&url, &tags).await
            }
            Err(why) => Err(why),
        };
        match result {
            Ok(Fetched::Body { text, tags }) => {
                let text: Arc<str> = text.into();
                self.memory().with(&source.id, |entry| {
                    entry.pending = Some((Arc::clone(&text), tags.clone()));
                    entry.tried = Some(Instant::now());
                });
                self.offer(source, text, Some(tags))
            }
            Ok(Fetched::NotModified) if held.good.is_none() => self.keep_good(
                source,
                "the server answered 304 without being asked".to_owned(),
            ),
            Ok(Fetched::NotModified) => self.memory().with(&source.id.clone(), |entry| {
                entry.tried = Some(Instant::now());
                entry.error = None;
                // what is held still holds: a text not judged yet is an older one
                entry.pending = None;
                if let Some((_, at)) = entry.good.as_mut() {
                    *at = jiff::Timestamp::now();
                }
                Self::of_held(source, entry)
            }),
            Err(why) => self.keep_good(source, why),
        }
    }

    /// `text` to be judged by the engine.
    fn offer(&self, source: Source, text: Arc<str>, tags: Option<Tags>) -> Content {
        Content {
            source,
            text: Some(text),
            read_at: Some(jiff::Timestamp::now()),
            error: None,
            candidate: true,
            tags,
        }
    }

    /// The last good text with `why` the newest try failed.
    fn keep_good(&self, source: Source, why: String) -> Content {
        self.memory().with(&source.id.clone(), |entry| {
            entry.error = Some(why);
            entry.pending = None;
            entry.tried = Some(Instant::now());
            Self::of_held(source, entry)
        })
    }

    fn of_held(source: Source, held: &Held) -> Content {
        Content {
            source,
            text: held.good.as_ref().map(|(t, _)| Arc::clone(t)),
            read_at: held.good.as_ref().map(|(_, at)| *at),
            error: held.error.clone(),
            candidate: false,
            tags: None,
        }
    }

    /// What became of a candidate: a good one is the text from now on; a bad one is dropped, the one before is kept and
    /// the reason named; without a verdict it stays to be judged. The answer is what is shown then.
    pub fn judged(&self, content: Content, verdict: Verdict) -> Content {
        self.memory().with(&content.source.id.clone(), |entry| {
            Self::settle(entry, content, verdict)
        })
    }

    fn settle(entry: &mut Held, content: Content, verdict: Verdict) -> Content {
        // only the text judged here is settled: a newer one of another request stays
        let settled = !matches!(verdict, Verdict::Unknown(_))
            && entry.pending.as_ref().is_some_and(|(of, _)| {
                content
                    .text
                    .as_ref()
                    .is_some_and(|text| Arc::ptr_eq(of, text))
            });
        if settled {
            entry.pending = None;
        }
        match verdict {
            Verdict::Good => {
                if let Some(text) = &content.text {
                    entry.tags = content.tags.unwrap_or_default();
                    entry.good = Some((
                        Arc::clone(text),
                        content.read_at.unwrap_or_else(jiff::Timestamp::now),
                    ));
                }
                entry.error = None;
                Self::of_held(content.source, entry)
            }
            Verdict::Bad(why) => {
                entry.error = Some(why);
                Self::of_held(content.source, entry)
            }
            Verdict::Unknown(why) => {
                let mut shown = Self::of_held(content.source, entry);
                shown.error = Some(why);
                shown
            }
        }
    }

    /// Ask every link of `vault` that is old (the timer of the hub). What comes is judged at the next read.
    pub async fn refresh_links(self: &Arc<Self>, vault: &str) {
        let this = Arc::clone(self);
        let name = vault.to_owned();
        let Ok(Ok(sources)) = tokio::task::spawn_blocking(move || this.sources(&name)).await else {
            return;
        };
        for source in sources.into_iter().filter(|s| s.kind == Kind::Link) {
            let _ = self.content(source, false).await;
        }
    }

    /// The list the page shows, with what is known of each.
    pub fn view(&self, sources: &[Source]) -> Value {
        let memory = self.memory();
        let rows: Vec<Value> = sources
            .iter()
            .map(|s| {
                let state = memory.held.get(&s.id);
                json!({
                    "id": s.id,
                    "name": s.name,
                    "kind": s.kind,
                    "path": s.path,
                    "hint": s.hint,
                    "icon": s.icon,
                    "class": s.class,
                    "read_at": state.and_then(|h| h.good.as_ref()).map(|(_, at)| at.to_string()),
                    "error": state.and_then(|h| h.error.clone()),
                })
            })
            .collect();
        Value::Array(rows)
    }

    /// Whether this hub can keep a link.
    #[must_use]
    pub fn has_keyring(&self) -> bool {
        self.secrets.is_some()
    }
}

/// The text of an `.ics` file, at most [`MAX_BYTES`].
fn read_file(path: &Path) -> Result<String, String> {
    use std::io::Read;
    let file = std::fs::File::open(path).map_err(|e| {
        if e.kind() == std::io::ErrorKind::NotFound {
            "the file is not there".to_owned()
        } else {
            "the file cannot be read".to_owned()
        }
    })?;
    if !file.metadata().is_ok_and(|m| m.is_file()) {
        return Err("the path is not a file".to_owned());
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "the file cannot be read".to_owned())?;
    if bytes.len() > MAX_BYTES {
        return Err(too_big());
    }
    String::from_utf8(bytes).map_err(|_| "the calendar is no UTF-8 text".to_owned())
}

/// The settings map of all vaults.
pub type SourcesByVault = BTreeMap<String, Vec<Source>>;

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    const LINK: &str = "https://outlook.example.com/owa/calendar/s3cretpart/calendar.ics";
    const VAULT: &str = "E:/vault";

    /// Answers with what the test put in, and keeps the tags it was asked with.
    #[derive(Default)]
    struct Fake {
        answers: Mutex<Vec<Result<Fetched, String>>>,
        asked: Mutex<Vec<Tags>>,
    }

    impl Fetch for Fake {
        fn get<'a>(
            &'a self,
            _url: &'a reqwest::Url,
            tags: &'a Tags,
        ) -> BoxFuture<'a, Result<Fetched, String>> {
            self.asked.lock().unwrap().push(tags.clone());
            let answer = self.answers.lock().unwrap().remove(0);
            Box::pin(async move { answer })
        }
    }

    fn body(text: &str, etag: &str) -> Result<Fetched, String> {
        Ok(Fetched::Body {
            text: text.to_owned(),
            tags: Tags {
                etag: Some(etag.to_owned()),
                last_modified: None,
            },
        })
    }

    fn hub(dir: &Path, fetch: Arc<Fake>) -> (Arc<Calendars>, Arc<appkit_keyring::MemoryStore>) {
        let store = Arc::new(appkit_keyring::MemoryStore::default());
        let file = Arc::new(SettingsFile::new(dir.to_path_buf(), Arc::default()));
        (
            Arc::new(Calendars::new(file, Some(store.clone()), fetch)),
            store,
        )
    }

    /// Add as a route does: off the runtime, the settings file locks blocking.
    async fn added(
        calendars: &Arc<Calendars>,
        name: &'static str,
        path: Option<String>,
        link: Option<&'static str>,
    ) -> Source {
        let calendars = Arc::clone(calendars);
        tokio::task::spawn_blocking(move || {
            calendars
                .add(VAULT, name, path.as_deref(), link, Icon::General)
                .unwrap()
        })
        .await
        .unwrap()
    }

    #[test]
    fn a_link_is_https_without_a_user_and_webcal_is_read_as_https() {
        assert_eq!(
            normal_link(" webcal://example.com/a.ics ")
                .unwrap()
                .as_str(),
            "https://example.com/a.ics"
        );
        assert!(normal_link("http://example.com/a.ics").is_err());
        assert!(normal_link("file:///c:/a.ics").is_err());
        assert!(normal_link("https://u:p@example.com/a.ics").is_err());
        let long = format!("https://example.com/{}", "a".repeat(1100));
        assert!(normal_link(&long).is_err());
    }

    #[test]
    fn the_symbol_is_kept_only_when_it_was_chosen() {
        let plain = json!({ "id": "0123456789abcdef", "name": "Own", "kind": "link" });
        let source: Source = serde_json::from_value(plain.clone()).unwrap();
        assert_eq!(source.icon, Icon::General);
        assert_eq!(serde_json::to_value(&source).unwrap(), plain);
        assert_eq!(source.class, Class::Private);
        let released = Source {
            class: Class::Devices,
            ..source.clone()
        };
        assert_eq!(serde_json::to_value(&released).unwrap()["class"], "devices");
        let zoom = Source {
            icon: Icon::Zoom,
            ..source
        };
        assert_eq!(serde_json::to_value(&zoom).unwrap()["icon"], "zoom");
    }

    #[test]
    fn a_link_is_in_the_keyring_only_and_goes_with_its_source() {
        let dir = Scratch::new("cal-secret");
        let (calendars, store) = hub(dir.path(), Arc::default());
        let source = calendars
            .add(VAULT, "Work", None, Some(LINK), Icon::General)
            .unwrap();
        let settings = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
        let shown = calendars
            .view(&calendars.sources(VAULT).unwrap())
            .to_string();
        for text in [&settings, &shown, &format!("{source:?}")] {
            assert!(!text.contains("s3cretpart"), "{text}");
        }
        assert!(source
            .hint
            .as_deref()
            .unwrap()
            .starts_with("outlook.example.com"));
        let key = SecretKey::new(crate::IDENTITY.app, &format!("ics-{}", source.id)).unwrap();
        assert_eq!(store.get(&key).unwrap().unwrap().expose_for_use(), LINK);

        calendars.remove(VAULT, &source.id).unwrap();
        assert!(store.get(&key).unwrap().is_none());
        assert!(calendars.sources(VAULT).unwrap().is_empty());
        assert_eq!(calendars.remove(VAULT, &source.id), Err(Refused::Unknown));
    }

    #[test]
    fn a_hint_never_tells_a_short_address() {
        let hint = |link: &str| hint_of(&normal_link(link).unwrap());
        assert_eq!(hint("https://example.com/s3cret.ics"), "example.com");
        assert_eq!(
            hint("https://example.com/owa/calendar/0123456789abcdef0123/calendar.ics"),
            "example.com …ef0123"
        );
        // the services end every link in the same file name: two of them must not look alike
        let google = |key: &str| {
            hint(&format!(
                "https://calendar.google.com/calendar/ical/someone%40example.com/private-{key}/basic.ics"
            ))
        };
        assert_eq!(
            google("0123456789abcdef0123456789abcdef"),
            "calendar.google.com …abcdef"
        );
        assert_eq!(
            hint("https://calendar.google.com/calendar/ical/0123456789abcdef01234567%40group.calendar.google.com/public/basic.ics"),
            "calendar.google.com …234567"
        );
        assert_eq!(
            hint("https://example.com/ics?key=0123456789abcdef0123"),
            "example.com …ef0123"
        );
        assert_eq!(
            hint("https://example.com/a/quite/long/path/s3cret.ics"),
            "example.com"
        );
    }

    /// Settings that can be read and, when told so, not written.
    #[derive(Default)]
    struct FakeFile {
        kept: Mutex<Vec<Source>>,
        broken: std::sync::atomic::AtomicBool,
    }

    impl SourcesFile for FakeFile {
        fn load(&self, _vault: &str) -> Result<Vec<Source>, String> {
            Ok(self.kept.lock().unwrap().clone())
        }
        fn save(&self, _vault: &str, sources: &[Source]) -> Result<(), String> {
            if self.broken.load(std::sync::atomic::Ordering::SeqCst) {
                return Err("the disk is full".to_owned());
            }
            *self.kept.lock().unwrap() = sources.to_vec();
            Ok(())
        }
    }

    /// A keyring that counts its secrets and, when it is sticky, deletes none.
    #[derive(Default)]
    struct Ring {
        kept: appkit_keyring::MemoryStore,
        count: std::sync::atomic::AtomicUsize,
        sticky: bool,
    }

    impl SecretStore for Ring {
        fn set(&self, key: &SecretKey, secret: &Secret) -> Result<(), appkit_keyring::Error> {
            if self.kept.get(key)?.is_none() {
                self.count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            }
            self.kept.set(key, secret)
        }
        fn get(&self, key: &SecretKey) -> Result<Option<Secret>, appkit_keyring::Error> {
            self.kept.get(key)
        }
        fn delete(&self, key: &SecretKey) -> Result<bool, appkit_keyring::Error> {
            if self.sticky {
                return Err(appkit_keyring::Error::NoAccess);
            }
            let was = self.kept.delete(key)?;
            if was {
                self.count.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            }
            Ok(was)
        }
    }

    fn key_of(source: &Source) -> SecretKey {
        SecretKey::new(crate::IDENTITY.app, &format!("ics-{}", source.id)).unwrap()
    }

    #[test]
    fn a_change_the_settings_do_not_take_leaves_no_link_behind_and_loses_none() {
        let file = Arc::new(FakeFile::default());
        let store = Arc::new(Ring::default());
        let calendars =
            Calendars::new(file.clone(), Some(store.clone()), Arc::new(Fake::default()));
        let source = calendars
            .add(VAULT, "Work", None, Some(LINK), Icon::General)
            .unwrap();
        file.broken.store(true, std::sync::atomic::Ordering::SeqCst);

        let failed = Err(Refused::Failed("the disk is full".to_owned()));
        assert_eq!(calendars.remove(VAULT, &source.id), failed);
        // still a source, so its link is still there
        assert_eq!(calendars.link_of(&source.id).unwrap().as_str(), LINK);

        assert_eq!(
            calendars
                .add(VAULT, "Second", None, Some(LINK), Icon::General)
                .map(|_| ()),
            failed
        );
        assert_eq!(
            store.count.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "the link of the source that was not kept"
        );
    }

    #[test]
    fn a_link_the_keyring_keeps_keeps_its_source() {
        let file = Arc::new(FakeFile::default());
        let store = Arc::new(Ring {
            sticky: true,
            ..Ring::default()
        });
        let calendars =
            Calendars::new(file.clone(), Some(store.clone()), Arc::new(Fake::default()));
        let source = calendars
            .add(VAULT, "Work", None, Some(LINK), Icon::General)
            .unwrap();
        assert!(matches!(
            calendars.remove(VAULT, &source.id),
            Err(Refused::Failed(_))
        ));
        assert_eq!(
            calendars.sources(VAULT).unwrap(),
            std::slice::from_ref(&source)
        );
        assert!(store.get(&key_of(&source)).unwrap().is_some());
    }

    #[tokio::test]
    async fn a_source_taken_away_while_it_is_read_leaves_nothing() {
        let dir = Scratch::new("cal-gone");
        let fake = Arc::new(Fake::default());
        fake.answers
            .lock()
            .unwrap()
            .extend([body("one", "1"), body("two", "2")]);
        let (calendars, _) = hub(dir.path(), fake);
        let source = added(&calendars, "Work", None, Some(LINK)).await;
        let first = calendars.content(source.clone(), true).await;
        let (hub, id) = (Arc::clone(&calendars), source.id.clone());
        tokio::task::spawn_blocking(move || hub.remove(VAULT, &id).unwrap())
            .await
            .unwrap();
        // the verdict and another answer come after it
        calendars.judged(first, Verdict::Good);
        calendars.content(source.clone(), true).await;
        calendars.keep_good(source.clone(), "late".to_owned());
        assert!(calendars.memory().held.is_empty());
    }

    #[tokio::test]
    async fn a_file_that_hangs_is_given_up_and_not_asked_again_before_it_answers() {
        let dir = Scratch::new("cal-hang");
        let file = Arc::new(SettingsFile::new(dir.path().to_path_buf(), Arc::default()));
        let mut calendars = Calendars::new(file, None, Arc::new(Fake::default()));
        let (go, wait) = std::sync::mpsc::channel::<()>();
        let (wait, asked) = (
            Mutex::new(wait),
            Arc::new(std::sync::atomic::AtomicUsize::new(0)),
        );
        let count = Arc::clone(&asked);
        calendars.file_timeout = Duration::from_millis(50);
        calendars.read_file = Arc::new(move |_| {
            if count.fetch_add(1, std::sync::atomic::Ordering::SeqCst) == 0 {
                let _ = wait.lock().unwrap().recv();
            }
            Ok("text".to_owned())
        });
        let calendars = Arc::new(calendars);
        let path = dir.path().join("own.ics").to_str().unwrap().to_owned();
        let source = added(&calendars, "Own", Some(path), None).await;
        for _ in 0..3 {
            let got = tokio::time::timeout(
                Duration::from_secs(10),
                calendars.content(source.clone(), true),
            )
            .await
            .expect("the read is waited for");
            assert_eq!(
                got.error.as_deref(),
                Some("the file takes too long to read")
            );
        }
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 1);
        go.send(()).unwrap();
        let mut last = None;
        for _ in 0..200 {
            last = calendars.content(source.clone(), true).await.text;
            if last.is_some() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(last.as_deref(), Some("text"));
    }

    #[test]
    fn a_redirect_goes_to_a_public_https_address_only_and_not_for_ever() {
        let refused = |link: &str, before, local| {
            redirect_refused(&reqwest::Url::parse(link).unwrap(), before, local)
        };
        assert_eq!(refused("https://example.com/a.ics", 1, false), None);
        for link in [
            "https://127.0.0.1/a.ics",
            "https://10.0.0.1/a.ics",
            "https://[::1]/a.ics",
            "https://169.254.169.254/latest",
            "http://example.com/a.ics",
        ] {
            assert!(refused(link, 1, false).is_some(), "{link}");
        }
        assert!(refused("https://example.com/a.ics", MAX_REDIRECTS + 1, false).is_some());
    }

    #[tokio::test]
    async fn an_answer_without_a_length_is_cut_at_the_limit() {
        // chunks: no `Content-Length` says beforehand that it is too much
        let piece = "x".repeat(60_000);
        let chunk = format!("{:x}\r\n{piece}\r\n", piece.len());
        let answer = |n: usize| {
            format!(
                "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{}0\r\n\r\n",
                chunk.repeat(n)
            )
        };
        let (port, _) = tls_server(vec![answer(4), answer(5)]).await;
        let ca = include_bytes!("../tests/fixtures/smtp-tls/ca.pem").to_vec();
        let net = NetFetch::new(&[ca], true).unwrap();
        let url = reqwest::Url::parse(&format!("https://localhost:{port}/a.ics")).unwrap();
        let Ok(Fetched::Body { text, .. }) = net.get(&url, &Tags::default()).await else {
            panic!("no body");
        };
        assert_eq!(text.len(), MAX_BYTES);
        assert_eq!(net.get(&url, &Tags::default()).await, Err(too_big()));
    }

    #[tokio::test]
    async fn a_304_without_a_held_text_is_an_error() {
        let dir = Scratch::new("cal-304");
        let fake = Arc::new(Fake::default());
        fake.answers.lock().unwrap().push(Ok(Fetched::NotModified));
        let (calendars, _) = hub(dir.path(), fake);
        let source = added(&calendars, "Work", None, Some(LINK)).await;
        let got = calendars.content(source, true).await;
        assert!(got.text.is_none());
        assert!(got.error.unwrap().contains("304"));
    }

    #[tokio::test]
    async fn a_file_is_read_anew_and_its_last_good_text_is_kept() {
        let dir = Scratch::new("cal-file");
        let (calendars, _) = hub(dir.path(), Arc::default());
        let path = dir.path().join("own.ics");
        std::fs::write(&path, "one").unwrap();
        let source = added(
            &calendars,
            "Own",
            Some(path.to_str().unwrap().to_owned()),
            None,
        )
        .await;
        let first = calendars.content(source.clone(), false).await;
        assert!(first.candidate);
        calendars.judged(first, Verdict::Good);

        std::fs::write(&path, "x".repeat(MAX_BYTES + 1)).unwrap();
        let big = calendars.content(source.clone(), false).await;
        assert_eq!(big.text.as_deref(), Some("one"));
        assert_eq!(big.error, Some(too_big()));

        std::fs::remove_file(&path).unwrap();
        let gone = calendars.content(source, false).await;
        assert_eq!(gone.text.as_deref(), Some("one"));
        assert_eq!(gone.error.as_deref(), Some("the file is not there"));
    }

    #[tokio::test]
    async fn the_tags_of_a_text_the_engine_refused_are_not_sent() {
        let dir = Scratch::new("cal-tags");
        let fake = Arc::new(Fake::default());
        fake.answers.lock().unwrap().extend([
            body("good", "1"),
            body("broken", "2"),
            Ok(Fetched::NotModified),
            Err("the server answered 500".to_owned()),
        ]);
        let (calendars, _) = hub(dir.path(), Arc::clone(&fake));
        let source = added(&calendars, "Work", None, Some(LINK)).await;

        let first = calendars.content(source.clone(), true).await;
        calendars.judged(first, Verdict::Good);
        let broken = calendars.content(source.clone(), true).await;
        let shown = calendars.judged(broken, Verdict::Bad("no calendar".to_owned()));
        assert_eq!(shown.text.as_deref(), Some("good"));
        assert_eq!(shown.error.as_deref(), Some("no calendar"));

        // fresh enough: no request
        let held = calendars.content(source.clone(), false).await;
        assert!(!held.candidate);
        assert_eq!(fake.asked.lock().unwrap().len(), 2);

        let same = calendars.content(source.clone(), true).await;
        assert_eq!(same.text.as_deref(), Some("good"));
        assert_eq!(same.error, None);
        let failed = calendars.content(source, true).await;
        assert_eq!(failed.text.as_deref(), Some("good"));
        assert_eq!(failed.error.as_deref(), Some("the server answered 500"));

        let asked = fake.asked.lock().unwrap();
        let etags: Vec<_> = asked.iter().map(|t| t.etag.as_deref()).collect();
        assert_eq!(etags, [None, Some("1"), Some("1"), Some("1")]);
    }

    #[tokio::test]
    async fn a_text_without_a_verdict_is_judged_another_time() {
        let dir = Scratch::new("cal-unknown");
        let fake = Arc::new(Fake::default());
        fake.answers.lock().unwrap().push(body("new", "1"));
        let (calendars, _) = hub(dir.path(), Arc::clone(&fake));
        let source = added(&calendars, "Work", None, Some(LINK)).await;

        let first = calendars.content(source.clone(), false).await;
        let shown = calendars.judged(first, Verdict::Unknown("the engine is busy".to_owned()));
        assert_eq!(shown.error.as_deref(), Some("the engine is busy"));
        let again = calendars.content(source, false).await;
        assert!(again.candidate);
        assert_eq!(again.text.as_deref(), Some("new"));
        assert_eq!(again.error, None);
    }

    #[tokio::test]
    async fn a_304_drops_the_text_not_judged_yet() {
        let dir = Scratch::new("cal-304-pending");
        let fake = Arc::new(Fake::default());
        fake.answers.lock().unwrap().extend([
            body("good", "1"),
            body("newer", "2"),
            Ok(Fetched::NotModified),
        ]);
        let (calendars, _) = hub(dir.path(), fake);
        let source = added(&calendars, "Work", None, Some(LINK)).await;
        let first = calendars.content(source.clone(), true).await;
        calendars.judged(first, Verdict::Good);
        let _unjudged = calendars.content(source.clone(), true).await;
        calendars.content(source.clone(), true).await;
        let held = calendars.content(source, false).await;
        assert!(!held.candidate);
        assert_eq!(held.text.as_deref(), Some("good"));
    }

    #[tokio::test]
    async fn an_older_verdict_leaves_the_newer_text_and_takes_its_own_tags() {
        let dir = Scratch::new("cal-two");
        let fake = Arc::new(Fake::default());
        fake.answers.lock().unwrap().extend([
            body("one", "1"),
            body("two", "2"),
            Err("the server answered 500".to_owned()),
        ]);
        let (calendars, _) = hub(dir.path(), Arc::clone(&fake));
        let source = added(&calendars, "Work", None, Some(LINK)).await;
        let one = calendars.content(source.clone(), true).await;
        let two = calendars.content(source.clone(), true).await;
        calendars.judged(one, Verdict::Good);
        let waiting = calendars.content(source.clone(), false).await;
        assert!(waiting.candidate);
        assert_eq!(waiting.text.as_deref(), Some("two"));
        drop(two);
        calendars.content(source, true).await;
        let asked = fake.asked.lock().unwrap();
        assert_eq!(asked[2].etag.as_deref(), Some("1"));
    }

    /// Answers only once `n` requests wait at the same time.
    struct Together(tokio::sync::Barrier);

    impl Fetch for Together {
        fn get<'a>(
            &'a self,
            _url: &'a reqwest::Url,
            _tags: &'a Tags,
        ) -> BoxFuture<'a, Result<Fetched, String>> {
            Box::pin(async move {
                self.0.wait().await;
                body("x", "1")
            })
        }
    }

    #[tokio::test]
    async fn the_links_are_asked_at_the_same_time() {
        let dir = Scratch::new("cal-together");
        let file = Arc::new(SettingsFile::new(dir.path().to_path_buf(), Arc::default()));
        let calendars = Arc::new(Calendars::new(
            file,
            Some(Arc::new(appkit_keyring::MemoryStore::default())),
            Arc::new(Together(tokio::sync::Barrier::new(2))),
        ));
        let sources = vec![
            added(&calendars, "A", None, Some(LINK)).await,
            added(&calendars, "B", None, Some(LINK)).await,
        ];
        let got = tokio::time::timeout(Duration::from_secs(10), calendars.contents(sources, false))
            .await
            .expect("one request waited for the other");
        let names: Vec<_> = got.iter().map(|c| c.source.name.as_str()).collect();
        assert_eq!(names, ["A", "B"]);
        assert!(got.iter().all(|c| c.text.as_deref() == Some("x")));
    }

    #[tokio::test]
    async fn a_redirect_does_not_carry_the_link_on() {
        let (there, seen) = tls_server(vec![answer("200 OK", "", "x")]).await;
        let to = format!("Location: https://localhost:{there}/b.ics\r\n");
        let (here, _) = tls_server(vec![answer("302 Found", &to, "")]).await;
        let ca = include_bytes!("../tests/fixtures/smtp-tls/ca.pem").to_vec();
        let net = NetFetch::new(&[ca], true).unwrap();
        let url = reqwest::Url::parse(&format!("https://localhost:{here}/s3cret.ics")).unwrap();
        assert!(net.get(&url, &Tags::default()).await.is_ok());
        let seen = seen.lock().unwrap();
        assert!(!seen[0].contains("referer:"), "{}", seen[0]);
        assert!(!seen[0].contains("s3cret"), "{}", seen[0]);
    }

    /// A server on 127.0.0.1 with the test certificate of `tests/fixtures/smtp-tls` (for `localhost`): each
    /// connection gets the next of `answers`; what was asked is kept.
    async fn tls_server(answers: Vec<String>) -> (u16, Arc<Mutex<Vec<String>>>) {
        use rustls_pki_types::pem::PemObject;
        use rustls_pki_types::{CertificateDer, PrivateKeyDer};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let certs: Vec<CertificateDer<'static>> =
            CertificateDer::pem_slice_iter(include_bytes!("../tests/fixtures/smtp-tls/server.pem"))
                .collect::<Result<_, _>>()
                .unwrap();
        let key =
            PrivateKeyDer::from_pem_slice(include_bytes!("../tests/fixtures/smtp-tls/server.key"))
                .unwrap();
        let config = tokio_rustls::rustls::ServerConfig::builder_with_provider(Arc::new(
            tokio_rustls::rustls::crypto::ring::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap();
        let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let record = Arc::clone(&seen);
        tokio::spawn(async move {
            for answer in answers {
                let (tcp, _) = listener.accept().await.unwrap();
                let mut tls = acceptor.accept(tcp).await.unwrap();
                let mut asked = Vec::new();
                let mut buf = [0_u8; 4096];
                while !asked.windows(4).any(|w| w == b"\r\n\r\n") {
                    match tls.read(&mut buf).await {
                        Ok(n) if n > 0 => asked.extend_from_slice(&buf[..n]),
                        _ => break,
                    }
                }
                record
                    .lock()
                    .unwrap()
                    .push(String::from_utf8_lossy(&asked).to_ascii_lowercase());
                let _ = tls.write_all(answer.as_bytes()).await;
                let _ = tls.shutdown().await;
            }
        });
        (port, seen)
    }

    fn answer(status: &str, headers: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        )
    }

    #[tokio::test]
    async fn the_network_fetch_sends_the_tags_and_bounds_what_it_takes() {
        let (port, seen) = tls_server(vec![
            answer("200 OK", "ETag: \"v1\"\r\n", "BEGIN:VCALENDAR"),
            answer("304 Not Modified", "", ""),
            answer("200 OK", "", &"x".repeat(MAX_BYTES + 1)),
            answer("302 Found", "Location: http://localhost/x.ics\r\n", ""),
            answer("404 Not Found", "", ""),
        ])
        .await;
        let ca = include_bytes!("../tests/fixtures/smtp-tls/ca.pem").to_vec();
        let net = NetFetch::new(&[ca], true).unwrap();
        let url = reqwest::Url::parse(&format!("https://localhost:{port}/s3cret.ics")).unwrap();

        let Ok(Fetched::Body { text, tags }) = net.get(&url, &Tags::default()).await else {
            panic!("no body");
        };
        assert_eq!(text, "BEGIN:VCALENDAR");
        assert_eq!(tags.etag.as_deref(), Some("\"v1\""));
        assert_eq!(net.get(&url, &tags).await, Ok(Fetched::NotModified));
        assert!(seen.lock().unwrap()[1].contains("if-none-match: \"v1\""));
        assert_eq!(net.get(&url, &tags).await, Err(too_big()));
        for expected in ["redirects", "404"] {
            let why = net.get(&url, &tags).await.unwrap_err();
            assert!(why.contains(expected), "{why}");
            assert!(!why.contains("s3cret"), "{why}");
        }
    }

    /// Without the test switch the name of this machine resolves to no public address: the server is not asked.
    #[tokio::test]
    async fn a_name_of_this_machine_is_not_connected_to() {
        let (port, seen) = tls_server(vec![answer("200 OK", "", "x")]).await;
        let ca = include_bytes!("../tests/fixtures/smtp-tls/ca.pem").to_vec();
        let net = NetFetch::new(&[ca], false).unwrap();
        let url = reqwest::Url::parse(&format!("https://localhost:{port}/a.ics")).unwrap();
        assert!(net.get(&url, &Tags::default()).await.is_err());
        assert!(seen.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_literal_address_of_this_machine_is_not_fetched() {
        let net = NetFetch::new(&[], false).unwrap();
        for link in [
            "https://127.0.0.1:1/a.ics",
            "https://[::1]:1/a.ics",
            "https://192.168.1.1/a.ics",
        ] {
            let url = reqwest::Url::parse(link).unwrap();
            let got = net.get(&url, &Tags::default()).await;
            assert_eq!(
                got,
                Err("an address that is not allowed".to_owned()),
                "{link}"
            );
        }
    }
}
