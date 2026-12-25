//! Hands a task to an agent: the job intake of ai-desktop (`POST /jobs`, `docs/JOBS.md` of ai-desktop).
//!
//! The page names a task and what it asks for; the hub reads the task file and sends it. ai-desktop is reached the way
//! `:Tasks agent` of tasks.nvim reaches it, between two programs of the person on this machine:
//!
//! 1. `hub.json` of a running ai-desktop (`appkit_core::family`: a record of `ai-desktop` whose process is alive), in
//!    its config folder (`AI_DESKTOP_CONFIG_DIR`, else `%APPDATA%\ai-desktop`).
//! 2. `GET /health` on that port answers as ai-desktop with the instance of `hub.json`: the secret never goes to
//!    another program that took the port.
//! 3. `control.secret` beside `hub.json`, read anew (it changes with every start of ai-desktop), sent in the
//!    `Authorization` header and nowhere else: never logged, never in an answer to the page.
//! 4. `POST /jobs` with `{ source, task_id, title, markdown, vault, area, mode, kind, private }`, without `Origin`
//!    (a request with one is a browser's, which ai-desktop refuses).
//!
//! The page never speaks to ai-desktop: it gets the job id and the status, nothing of the secret or the port.

use std::path::PathBuf;

use appkit_core::family;
use appkit_core::registry;
use appkit_hub::BoxFuture;
use serde::Serialize;

use crate::config::Env;

/// The name this app sends as `source`.
pub const SOURCE: &str = "tasks-desktop";
/// What a job may do with the task: stand ready in the dashboard, or run at once.
pub const MODES: [&str; 2] = ["prefill", "run"];
/// What a job asks for (`kind` of `POST /jobs`).
pub const KINDS: [&str; 7] = [
    "handoff",
    "review-done",
    "draft-task",
    "prepare-decision",
    "split-plan",
    "path-questions",
    "path-xp",
];
/// ai-desktop takes a task file of up to 256 KiB.
pub const MAX_MARKDOWN: u64 = 256 * 1024;

const APP: &str = "ai-desktop";
const ENV_PREFIX: &str = "AI_DESKTOP";

/// The body of `POST /jobs`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Job {
    pub source: String,
    pub task_id: String,
    pub title: String,
    pub markdown: String,
    pub vault: String,
    pub area: String,
    pub mode: String,
    pub kind: String,
    /// The area is private or not classified: ai-desktop sends it to a local model only, or asks first.
    pub private: bool,
    /// What the answer may name: for `draft-task` the values the vault allows (`areas`, `kinds`, `tags`, `categories`,
    /// `plans`), for `path-questions` the points of the path and how many questions (`points`,
    /// `count`), for `path-xp` its points and levels (`points`, `levels`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub choices: Option<serde_json::Value>,
    /// For a job of the kind `image`: what to draw (`{ "size", "style" }`, `docs/JOBS.md` "Images" of ai-desktop).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<serde_json::Value>,
    /// The model of the run; none: the one of the settings of ai-desktop. Set only for a job with text of a repository
    /// (`agent_code`), which names a local one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub model: Option<String>,
}

/// A model that runs on this machine, as ai-desktop lists it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LocalModel {
    pub id: String,
    pub name: String,
}

/// The local models in the answer of `GET /models` of ai-desktop: the entries of the category `local` that are there. A
/// model the person added (`custom`) says nothing of where it runs, so it is not one; neither is a cloud model.
#[must_use]
pub fn local_models(doc: &serde_json::Value) -> Vec<LocalModel> {
    let plain = |text: &str| {
        !text.trim().is_empty() && text.len() <= 200 && !text.chars().any(char::is_control)
    };
    doc["models"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|m| m["category"] == "local" && m["available"] != false)
        .filter_map(|m| {
            let id = m["id"].as_str().filter(|id| plain(id))?;
            let name = m["name"].as_str().filter(|n| plain(n)).unwrap_or(id);
            Some(LocalModel {
                id: id.to_owned(),
                name: name.to_owned(),
            })
        })
        .take(100)
        .collect()
}

/// The kind of a job that draws a picture from a short prompt (a badge).
pub const IMAGE_KIND: &str = "image";
/// The most bytes of a prompt of an image job (ai-desktop refuses more).
pub const MAX_IMAGE_PROMPT: usize = 2000;
/// The most bytes of a picture the hub takes from ai-desktop (its own bound for a PNG).
pub const MAX_IMAGE_BYTES: usize = 8 * 1024 * 1024;

/// The picture of an image job, taken from ai-desktop (`POST /jobs/<id>/image/accept`): after this ai-desktop holds
/// it no more.
#[derive(Clone, PartialEq, Eq)]
pub struct Picture {
    /// `svg` or `png`: the extension of the file it becomes.
    pub format: &'static str,
    pub bytes: Vec<u8>,
}

// Never the bytes: a picture may be megabytes.
impl std::fmt::Debug for Picture {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Picture({}, {} bytes)", self.format, self.bytes.len())
    }
}

/// The picture in the answer of `POST /jobs/<id>/image/accept` (`{ "image": { "format" }, "data": <base64> }`), if it
/// is one the hub keeps: an SVG or a PNG that starts as one, not empty, at most `MAX_IMAGE_BYTES`. The format is what
/// the bytes are, not only what the answer calls them: the file gets its extension from it.
#[must_use]
pub fn picture_of(doc: &serde_json::Value) -> Option<Picture> {
    let data = doc["data"].as_str()?.trim();
    // Four characters of base64 are three bytes: a text far too long is not decoded at all.
    if data.len() > MAX_IMAGE_BYTES / 3 * 4 + 8 {
        return None;
    }
    // ai-desktop writes the standard alphabet; the reader of the kit takes the one of addresses. A text that already
    // uses that one is not what ai-desktop sends.
    if data.contains(['-', '_']) {
        return None;
    }
    let bytes = appkit_hub::push::b64url_decode(&data.replace('+', "-").replace('/', "_"))?;
    if bytes.is_empty() || bytes.len() > MAX_IMAGE_BYTES {
        return None;
    }
    let format = match doc["image"]["format"].as_str()? {
        "png" if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) => "png",
        "svg" if std::str::from_utf8(&bytes).is_ok_and(svg_start) => "svg",
        _ => return None,
    };
    Some(Picture { format, bytes })
}

/// What ai-desktop answered (`201`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct JobAnswer {
    pub job_id: String,
    /// `prefilled`, `running` or `needs_confirmation`.
    pub status: String,
    pub private: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
    /// The loopback port of ai-desktop: the page may open its dashboard at the job (`/#job=<id>`) when the person asked
    /// for it. Not a secret (`hub.json` says it to any program); the control secret never leaves the hub.
    pub port: u16,
}

/// Why a job did not reach ai-desktop.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// No `hub.json` of a live ai-desktop.
    NotRunning,
    /// The program on the port of `hub.json` is not that ai-desktop: nothing was sent.
    NotAiDesktop,
    /// The control secret is missing or not 64 hex digits.
    NoSecret,
    /// ai-desktop answered, but not with a job: its status and its message (one line).
    Refused { status: u16, message: String },
    /// The connection failed.
    Failed(String),
}

impl Refusal {
    /// The code of the answer to the page.
    #[must_use]
    pub fn code(&self) -> &'static str {
        match self {
            Self::NotRunning => "ai_desktop_not_running",
            Self::NotAiDesktop => "ai_desktop_mismatch",
            Self::NoSecret => "ai_desktop_secret",
            Self::Refused { .. } => "ai_desktop_refused",
            Self::Failed(_) => "ai_desktop_failed",
        }
    }

    /// The message of the answer to the page: what happened, never the secret.
    #[must_use]
    pub fn message(&self) -> String {
        match self {
            Self::NotRunning => "ai-desktop is not running".to_owned(),
            Self::NotAiDesktop => {
                "the program on the port of ai-desktop is not ai-desktop; nothing was sent"
                    .to_owned()
            }
            Self::NoSecret => "the control secret of ai-desktop cannot be read".to_owned(),
            Self::Refused { status, message } => {
                format!("ai-desktop refused the task ({status}): {message}")
            }
            Self::Failed(why) => format!("the hand-over failed: {why}"),
        }
    }
}

/// Where a job goes.
pub trait JobIntake: Send + Sync {
    fn send<'a>(&'a self, job: &'a Job) -> BoxFuture<'a, Result<JobAnswer, Refusal>>;

    /// The job as ai-desktop keeps it (`GET /jobs/<id>` with the secret): its status and, for a draft, `draft` or
    /// `draft_error`. An intake without jobs to read says it is not running.
    fn job<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, Result<serde_json::Value, Refusal>> {
        Box::pin(async { Err(Refusal::NotRunning) })
    }

    /// Runs a job that waits for a yes (`needs_confirmation`), after the person said yes on the page:
    /// `POST /jobs/<id>/run` with `confirm_private` and the secret.
    fn confirm<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, Result<(), Refusal>> {
        Box::pin(async { Err(Refusal::NotRunning) })
    }

    /// Puts a job away that nobody waits for any more (the person said no to its question, or closed the form):
    /// `DELETE /jobs/<id>` with the secret. A job that is gone already is put away.
    fn discard<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, Result<(), Refusal>> {
        Box::pin(async { Err(Refusal::NotRunning) })
    }

    /// A one-time ticket for the dashboard of ai-desktop (`POST /session/ticket` with the secret): the page puts it into
    /// the fragment of the address it opens, so that the dashboard is signed in. `None` when this ai-desktop has no such
    /// route (older than its login: the address is opened as it is). The ticket is secret and short lived: never logged.
    fn ticket<'a>(&'a self) -> BoxFuture<'a, Result<Option<String>, Refusal>> {
        Box::pin(async { Err(Refusal::NotRunning) })
    }

    /// The models that run on this machine (`GET /models` with the secret, [`local_models`]).
    fn models<'a>(&'a self) -> BoxFuture<'a, Result<Vec<LocalModel>, Refusal>> {
        Box::pin(async { Err(Refusal::NotRunning) })
    }

    /// Takes the picture of an image job (`POST /jobs/<id>/image/accept` with the secret): ai-desktop hands over the
    /// bytes and deletes its file. Once only: a second call is refused (`409`). A picture nobody takes goes with its
    /// job (`discard`).
    fn picture<'a>(&'a self, _id: &'a str) -> BoxFuture<'a, Result<Picture, Refusal>> {
        Box::pin(async { Err(Refusal::NotRunning) })
    }
}

/// Does `text` begin as an SVG document does: its root element is `svg`, with nothing before it but a byte order mark,
/// an XML declaration, comments and a doctype? A page that merely holds an `<svg>` somewhere is none.
fn svg_start(text: &str) -> bool {
    let mut rest = text.trim_start_matches('\u{feff}').trim_start();
    loop {
        let end = if rest.starts_with("<?") {
            rest.find("?>").map(|at| at + 2)
        } else if rest.starts_with("<!--") {
            rest.find("-->").map(|at| at + 3)
        } else if rest
            .get(..9)
            .is_some_and(|head| head.eq_ignore_ascii_case("<!doctype"))
        {
            rest.find('>').map(|at| at + 1)
        } else {
            break;
        };
        match end {
            Some(end) => rest = rest[end..].trim_start(),
            None => return false,
        }
    }
    rest.strip_prefix("<svg")
        .and_then(|after| after.chars().next())
        .is_some_and(|next| next.is_whitespace() || next == '>' || next == '/')
}

/// The running ai-desktop of this machine, found in the environment `env`.
pub struct AiDesktop {
    env: Env,
}

impl AiDesktop {
    #[must_use]
    pub fn new(env: Env) -> Self {
        Self { env }
    }

    fn config_dir(&self) -> Option<PathBuf> {
        let vars = |name: &str| self.env.path(name);
        family::config_dir(&vars, APP, ENV_PREFIX)
    }

    /// The config folder and the record of the running ai-desktop.
    async fn found(&self) -> Result<(PathBuf, registry::HubRecord), Refusal> {
        let dir = self.config_dir().ok_or(Refusal::NotRunning)?;
        let record = {
            let dir = dir.clone();
            tokio::task::spawn_blocking(move || family::running_record(&dir, APP))
                .await
                .map_err(|e| Refusal::Failed(e.to_string()))?
                .ok_or(Refusal::NotRunning)?
        };
        Ok((dir, record))
    }
}

impl JobIntake for AiDesktop {
    fn send<'a>(&'a self, job: &'a Job) -> BoxFuture<'a, Result<JobAnswer, Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            send_to(record.port, &record.instance, &dir, job).await
        })
    }

    fn job<'a>(&'a self, id: &'a str) -> BoxFuture<'a, Result<serde_json::Value, Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            job_of(record.port, &record.instance, &dir, id).await
        })
    }

    fn confirm<'a>(&'a self, id: &'a str) -> BoxFuture<'a, Result<(), Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            confirm_at(record.port, &record.instance, &dir, id).await
        })
    }

    fn discard<'a>(&'a self, id: &'a str) -> BoxFuture<'a, Result<(), Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            drop_at(record.port, &record.instance, &dir, id).await
        })
    }

    fn ticket<'a>(&'a self) -> BoxFuture<'a, Result<Option<String>, Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            ticket_at(record.port, &record.instance, &dir).await
        })
    }

    fn models<'a>(&'a self) -> BoxFuture<'a, Result<Vec<LocalModel>, Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            models_of(record.port, &record.instance, &dir).await
        })
    }

    fn picture<'a>(&'a self, id: &'a str) -> BoxFuture<'a, Result<Picture, Refusal>> {
        Box::pin(async move {
            let (dir, record) = self.found().await?;
            let reply = picture_at(record.port, &record.instance, &dir, id).await?;
            if reply.status != 200 {
                return Err(refused(&reply));
            }
            serde_json::from_str::<serde_json::Value>(&body_of(&reply))
                .ok()
                .as_ref()
                .and_then(picture_of)
                .ok_or_else(|| {
                    Refusal::Failed("ai-desktop answered, but not with a picture".to_owned())
                })
        })
    }
}

/// What the kit's client may read of a picture (`POST /jobs/<id>/image/accept`): `MAX_IMAGE_BYTES` in base64 and the
/// rest of the answer, within 30 s.
const PICTURE_READ: crate::client::ReadLimits = crate::client::ReadLimits {
    max_reply_bytes: MAX_IMAGE_BYTES / 3 * 4 + 64 * 1024,
    timeout: std::time::Duration::from_secs(30),
};

/// `POST /jobs/<id>/image/accept` of the ai-desktop on `port` with the secret of `dir`.
async fn picture_at(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
    id: &str,
) -> Result<crate::client::Reply, Refusal> {
    // The id goes into the request line (as in `job_of`): only letters and digits pass.
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(Refusal::Failed("the job id is not plain".to_owned()));
    }
    same_instance(port, instance).await?;
    let secret = secret_in(dir)?;
    let auth = format!("Bearer {secret}");
    crate::client::request_with(
        port,
        "POST",
        &format!("/jobs/{id}/image/accept"),
        &[
            ("Authorization", auth.as_str()),
            ("Content-Type", "application/json"),
        ],
        "{}",
        PICTURE_READ,
    )
    .await
    .map_err(|e| Refusal::Failed(e.to_string()))
}

/// Whether the program on `port` is the ai-desktop of `instance` (`GET /health`): nothing is sent to another one.
async fn same_instance(port: u16, instance: &str) -> Result<(), Refusal> {
    let health = crate::client::request(port, "GET", "/health", &[], "")
        .await
        .map_err(|e| Refusal::Failed(e.to_string()))?;
    let doc = (health.status == 200)
        .then(|| serde_json::from_str::<serde_json::Value>(&body_of(&health)).ok())
        .flatten();
    let same = doc.as_ref().is_some_and(|d| {
        d["app"].as_str() == Some(APP) && d["instance"].as_str() == Some(instance)
    });
    if same {
        Ok(())
    } else {
        Err(Refusal::NotAiDesktop)
    }
}

/// The control secret beside `hub.json`, read anew: 64 hex digits, lower case.
fn secret_in(dir: &std::path::Path) -> Result<String, Refusal> {
    registry::read_secret(dir)
        .ok()
        .flatten()
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or(Refusal::NoSecret)
}

/// The refusal of an answer that is not the one wanted: its status and the first line of its message.
fn refused(reply: &crate::client::Reply) -> Refusal {
    let doc = serde_json::from_str::<serde_json::Value>(&body_of(reply)).ok();
    let message = doc
        .as_ref()
        .and_then(|d| d["error"]["message"].as_str())
        .map_or_else(|| format!("HTTP {}", reply.status), str::to_owned);
    Refusal::Refused {
        status: reply.status,
        message: message
            .lines()
            .next()
            .unwrap_or("")
            .chars()
            .take(300)
            .collect(),
    }
}

/// What the kit's client may read of a job (`GET /jobs/<id>`): its text (up to 256 KiB) and the output of its run
/// (up to 512 KiB), escaped as JSON, within 10 s. The client's default of 64 KiB is too little for a job whose answer
/// stands at its end.
const JOB_READ: crate::client::ReadLimits = crate::client::ReadLimits {
    max_reply_bytes: 2 * 1024 * 1024,
    timeout: std::time::Duration::from_secs(10),
};

/// `GET /jobs/<id>` of the ai-desktop on `port`, with the secret of `dir`: ai-desktop reads a job only to the person
/// since its management API has a login. Without a readable secret it asks without one, which an ai-desktop older
/// than the login still answers (a newer one refuses, and the refusal says why).
async fn job_of(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
    id: &str,
) -> Result<serde_json::Value, Refusal> {
    // The id goes into the request line: the route checked it (16 hex digits); here only letters and digits pass.
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(Refusal::Failed("the job id is not plain".to_owned()));
    }
    same_instance(port, instance).await?;
    let auth = secret_in(dir).ok().map(|secret| format!("Bearer {secret}"));
    let headers: Vec<(&str, &str)> = auth
        .as_deref()
        .map(|auth| vec![("Authorization", auth)])
        .unwrap_or_default();
    let reply =
        crate::client::request_with(port, "GET", &format!("/jobs/{id}"), &headers, "", JOB_READ)
            .await
            .map_err(|e| Refusal::Failed(e.to_string()))?;
    if reply.status != 200 {
        return Err(refused(&reply));
    }
    serde_json::from_str::<serde_json::Value>(&body_of(&reply))
        .ok()
        .filter(serde_json::Value::is_object)
        .ok_or_else(|| Refusal::Failed("ai-desktop answered, but not with the job".to_owned()))
}

/// `GET /models` of the ai-desktop on `port`, with the secret of `dir`: only the local ones come out.
async fn models_of(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
) -> Result<Vec<LocalModel>, Refusal> {
    same_instance(port, instance).await?;
    let auth = format!("Bearer {}", secret_in(dir)?);
    let reply = crate::client::request_with(
        port,
        "GET",
        "/models",
        &[("Authorization", auth.as_str())],
        "",
        JOB_READ,
    )
    .await
    .map_err(|e| Refusal::Failed(e.to_string()))?;
    if reply.status != 200 {
        return Err(refused(&reply));
    }
    serde_json::from_str::<serde_json::Value>(&body_of(&reply))
        .ok()
        .filter(serde_json::Value::is_object)
        .map(|doc| local_models(&doc))
        .ok_or_else(|| Refusal::Failed("ai-desktop answered, but not with its models".to_owned()))
}

/// `POST /jobs/<id>/run` `{ "confirm_private": true }` with the secret of `dir`.
async fn confirm_at(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
    id: &str,
) -> Result<(), Refusal> {
    same_instance(port, instance).await?;
    let secret = secret_in(dir)?;
    let auth = format!("Bearer {secret}");
    let reply = crate::client::request(
        port,
        "POST",
        &format!("/jobs/{id}/run"),
        &[
            ("Authorization", auth.as_str()),
            ("Content-Type", "application/json"),
        ],
        r#"{"confirm_private":true}"#,
    )
    .await
    .map_err(|e| Refusal::Failed(e.to_string()))?;
    if reply.status == 200 {
        Ok(())
    } else {
        Err(refused(&reply))
    }
}

/// `DELETE /jobs/<id>` with the secret of `dir`: ai-desktop answers `204` (a running job is cancelled first). A job
/// it does not know any more (`404`) is put away as well: that is what was asked for.
async fn drop_at(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
    id: &str,
) -> Result<(), Refusal> {
    // The id goes into the request line (as in `job_of`): only letters and digits pass.
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_alphanumeric()) {
        return Err(Refusal::Failed("the job id is not plain".to_owned()));
    }
    same_instance(port, instance).await?;
    let secret = secret_in(dir)?;
    let auth = format!("Bearer {secret}");
    let reply = crate::client::request(
        port,
        "DELETE",
        &format!("/jobs/{id}"),
        &[("Authorization", auth.as_str())],
        "",
    )
    .await
    .map_err(|e| Refusal::Failed(e.to_string()))?;
    if matches!(reply.status, 200 | 204 | 404) {
        Ok(())
    } else {
        Err(refused(&reply))
    }
}

/// `POST /session/ticket` of the ai-desktop on `port` with the secret of `dir`: its one-time ticket for the dashboard
/// (`{ "ticket": "<hex>", "expires_in": 120 }`). `Ok(None)` for an ai-desktop without the route (`404`). Only hex comes
/// out, since it goes into an address; the value is never put into an error or a log.
async fn ticket_at(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
) -> Result<Option<String>, Refusal> {
    same_instance(port, instance).await?;
    let secret = secret_in(dir)?;
    let auth = format!("Bearer {secret}");
    let reply = crate::client::request(
        port,
        "POST",
        "/session/ticket",
        &[
            ("Authorization", auth.as_str()),
            ("Content-Type", "application/json"),
        ],
        "{}",
    )
    .await
    .map_err(|e| Refusal::Failed(e.to_string()))?;
    if reply.status == 404 {
        return Ok(None);
    }
    if reply.status != 200 {
        return Err(refused(&reply));
    }
    let doc = serde_json::from_str::<serde_json::Value>(&body_of(&reply)).ok();
    let ticket = doc
        .as_ref()
        .and_then(|d| d["ticket"].as_str())
        .filter(|t| !t.is_empty() && t.len() <= 128 && t.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| Refusal::Failed("ai-desktop gave no usable ticket".to_owned()))?;
    Ok(Some(ticket.to_owned()))
}

/// Ask `/health` on `port`, then send the job with the secret of `dir`.
async fn send_to(
    port: u16,
    instance: &str,
    dir: &std::path::Path,
    job: &Job,
) -> Result<JobAnswer, Refusal> {
    same_instance(port, instance).await?;
    let secret = secret_in(dir)?;
    let body = serde_json::to_string(job).map_err(|e| Refusal::Failed(e.to_string()))?;
    let auth = format!("Bearer {secret}");
    let reply = crate::client::request(
        port,
        "POST",
        "/jobs",
        &[
            ("Authorization", auth.as_str()),
            ("Content-Type", "application/json"),
        ],
        &body,
    )
    .await
    .map_err(|e| Refusal::Failed(e.to_string()))?;
    if reply.status != 201 {
        return Err(refused(&reply));
    }
    let doc = serde_json::from_str::<serde_json::Value>(&body_of(&reply)).ok();
    let doc =
        doc.ok_or_else(|| Refusal::Failed("ai-desktop answered, but not with a job".to_owned()))?;
    let (Some(job_id), Some(status)) = (doc["job_id"].as_str(), doc["status"].as_str()) else {
        return Err(Refusal::Failed(
            "ai-desktop answered, but not with a job".to_owned(),
        ));
    };
    Ok(JobAnswer {
        job_id: job_id.to_owned(),
        status: status.to_owned(),
        private: doc["private"].as_bool() == Some(true),
        note: doc["note"].as_str().map(str::to_owned),
        port,
    })
}

/// The body of a reply as text: a server may send it in chunks (`Transfer-Encoding: chunked`), which the client of the
/// kit hands over as they came. A body that is not well formed in chunks is taken as it is.
fn body_of(reply: &crate::client::Reply) -> String {
    let chunked = reply
        .header("Transfer-Encoding")
        .is_some_and(|v| v.to_ascii_lowercase().contains("chunked"));
    if !chunked {
        return reply.body.clone();
    }
    unchunk(&reply.body).unwrap_or_else(|| reply.body.clone())
}

/// Undo `Transfer-Encoding: chunked`; None when the text is not well formed.
fn unchunk(text: &str) -> Option<String> {
    let mut out = String::new();
    let mut rest = text;
    loop {
        let (line, after) = rest.split_once("\r\n")?;
        let size = usize::from_str_radix(line.split(';').next()?.trim(), 16).ok()?;
        if size == 0 {
            return Some(out);
        }
        out.push_str(after.get(..size)?);
        rest = after.get(size..)?.strip_prefix("\r\n")?;
    }
}

/// Whether `kind` may be asked of a task of `status`: a review only of a finished task, a decision only of one that
/// waits for it; the rest of any task.
#[must_use]
pub fn kind_fits(kind: &str, status: &str) -> bool {
    match kind {
        "review-done" => status == "done",
        "prepare-decision" => status == "decision",
        "split-plan" | "path-questions" | "path-xp" | IMAGE_KIND => false,
        other => KINDS.contains(&other),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use appkit_core::registry::{write_record, write_secret, HubRecord};
    use hub_testkit::scratch::Scratch;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    const SECRET: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn job() -> Job {
        Job {
            source: SOURCE.to_owned(),
            task_id: "alpha.nvim/t1".to_owned(),
            title: "T1".to_owned(),
            markdown: "---\ntitle: T1\n---\n".to_owned(),
            vault: "E:/vault".to_owned(),
            area: "alpha.nvim".to_owned(),
            mode: "prefill".to_owned(),
            kind: "handoff".to_owned(),
            private: false,
            choices: None,
            image: None,
            model: None,
        }
    }

    /// ai-desktop as a double: answers `/health` as `instance` and `/jobs` with `jobs`; keeps every request.
    async fn double(
        instance: &'static str,
        jobs: (u16, &'static str),
    ) -> (u16, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        let seen = Arc::new(Mutex::new(Vec::new()));
        let keep = Arc::clone(&seen);
        tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    return;
                };
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                // The client sends the whole request, then waits: read until the body named by Content-Length is in.
                loop {
                    let n = stream.read(&mut chunk).await.unwrap_or(0);
                    buf.extend_from_slice(&chunk[..n]);
                    let text = String::from_utf8_lossy(&buf).into_owned();
                    if let Some(head_end) = text.find("\r\n\r\n") {
                        let length = text[..head_end]
                            .lines()
                            .find_map(|l| l.strip_prefix("Content-Length: "))
                            .and_then(|v| v.trim().parse::<usize>().ok())
                            .unwrap_or(0);
                        if buf.len() >= head_end + 4 + length {
                            break;
                        }
                    }
                    if n == 0 {
                        break;
                    }
                }
                let text = String::from_utf8_lossy(&buf).into_owned();
                let (status, body) = if text.starts_with("GET /health ") {
                    (
                        200,
                        format!(
                            r#"{{"app":"ai-desktop","version":"0.1.0","instance":"{instance}"}}"#
                        ),
                    )
                } else {
                    (jobs.0, jobs.1.to_owned())
                };
                keep.lock().unwrap().push(text);
                let answer = format!(
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = stream.write_all(answer.as_bytes()).await;
                let _ = stream.shutdown().await;
            }
        });
        (port, seen)
    }

    fn running_at(dir: &std::path::Path, port: u16, instance: &str) {
        write_record(
            dir,
            &HubRecord {
                app: "ai-desktop".to_owned(),
                port,
                pid: std::process::id(),
                version: "0.1.0".to_owned(),
                instance: instance.to_owned(),
            },
        )
        .unwrap();
        write_secret(dir, SECRET).unwrap();
    }

    fn intake(dir: &std::path::Path) -> AiDesktop {
        AiDesktop::new(Env::from_pairs([(
            "AI_DESKTOP_CONFIG_DIR",
            dir.to_path_buf(),
        )]))
    }

    #[tokio::test]
    async fn the_job_goes_with_the_secret_in_the_header_and_without_an_origin() {
        let dir = Scratch::new("agent-send");
        let (port, seen) = double(
            "inst1",
            (
                201,
                r#"{"job_id":"j1","status":"prefilled","private":true}"#,
            ),
        )
        .await;
        running_at(&dir, port, "inst1");
        let answer = intake(&dir).send(&job()).await.unwrap();
        assert_eq!(
            answer,
            JobAnswer {
                job_id: "j1".to_owned(),
                status: "prefilled".to_owned(),
                private: true,
                note: None,
                port
            }
        );
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 2, "health, then the job");
        assert!(seen[0].starts_with("GET /health "), "{}", seen[0]);
        assert!(
            !seen[0].contains(SECRET),
            "the secret is not sent to /health"
        );
        let post = &seen[1];
        assert!(post.starts_with("POST /jobs "), "{post}");
        assert!(
            post.contains(&format!("Authorization: Bearer {SECRET}")),
            "{post}"
        );
        assert!(post.contains("Content-Type: application/json"), "{post}");
        assert!(
            !post.to_ascii_lowercase().contains("\r\norigin:"),
            "no Origin: {post}"
        );
        let body: serde_json::Value =
            serde_json::from_str(&post[post.find("\r\n\r\n").unwrap() + 4..]).unwrap();
        assert_eq!(body["source"], "tasks-desktop");
        assert_eq!(body["task_id"], "alpha.nvim/t1");
        assert_eq!(body["mode"], "prefill");
        assert_eq!(body["kind"], "handoff");
        assert_eq!(body["private"], false);
    }

    #[tokio::test]
    async fn another_program_on_the_port_gets_no_secret() {
        let dir = Scratch::new("agent-other");
        let (port, seen) = double(
            "someone-else",
            (201, r#"{"job_id":"j1","status":"prefilled"}"#),
        )
        .await;
        running_at(&dir, port, "inst1");
        assert_eq!(intake(&dir).send(&job()).await, Err(Refusal::NotAiDesktop));
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 1, "only the health was asked");
        assert!(seen.iter().all(|r| !r.contains(SECRET)));
    }

    #[tokio::test]
    async fn a_refusal_names_the_status_and_the_message_of_ai_desktop() {
        let dir = Scratch::new("agent-refused");
        let (port, _) = double(
            "inst1",
            (
                403,
                r#"{"error":{"code":"jobs_off","message":"jobs are switched off\nsecond line"}}"#,
            ),
        )
        .await;
        running_at(&dir, port, "inst1");
        assert_eq!(
            intake(&dir).send(&job()).await,
            Err(Refusal::Refused {
                status: 403,
                message: "jobs are switched off".to_owned()
            })
        );
    }

    #[tokio::test]
    async fn without_a_running_ai_desktop_or_its_secret_nothing_is_sent() {
        let dir = Scratch::new("agent-none");
        assert_eq!(intake(&dir).send(&job()).await, Err(Refusal::NotRunning));
        // A hub.json, but its secret is not 64 hex digits.
        let (port, seen) = double("inst1", (201, r#"{"job_id":"j1","status":"prefilled"}"#)).await;
        running_at(&dir, port, "inst1");
        write_secret(&dir, "not-hex").unwrap();
        assert_eq!(intake(&dir).send(&job()).await, Err(Refusal::NoSecret));
        assert_eq!(seen.lock().unwrap().len(), 1, "only the health was asked");
    }

    #[test]
    fn a_chunked_body_is_put_together() {
        assert_eq!(
            unchunk("7\r\n{\"a\":1}\r\n3\r\n, 2\r\n0\r\n\r\n").as_deref(),
            Some("{\"a\":1}, 2")
        );
        assert_eq!(
            unchunk("4;ext=1\r\nabcd\r\n0\r\n\r\n").as_deref(),
            Some("abcd")
        );
        assert_eq!(unchunk("zz\r\nabcd\r\n0\r\n\r\n"), None, "no size");
        assert_eq!(unchunk("9\r\nabcd\r\n0\r\n\r\n"), None, "shorter than said");
        assert_eq!(unchunk("4\r\nabcd"), None, "no end");
    }

    #[test]
    fn a_kind_fits_the_status_of_the_task() {
        assert!(kind_fits("handoff", "open"));
        assert!(kind_fits("handoff", "done"));
        assert!(kind_fits("review-done", "done"));
        assert!(!kind_fits("review-done", "doing"));
        assert!(kind_fits("prepare-decision", "decision"));
        assert!(!kind_fits("prepare-decision", "open"));
        assert!(!kind_fits("split-plan", "open"), "a plan, not a task");
        assert!(!kind_fits("path-questions", "open"), "a path, not a task");
        assert!(!kind_fits("path-xp", "open"), "a path, not a task");
        assert!(!kind_fits("anything", "open"));
    }

    #[tokio::test]
    async fn a_job_is_read_and_confirmed_with_the_secret() {
        let dir = Scratch::new("agent-draft");
        let (port, seen) = double(
            "inst2",
            (
                200,
                r#"{"id":"0123456789abcdef","status":"done","draft":{"title":"X"}}"#,
            ),
        )
        .await;
        running_at(&dir, port, "inst2");
        let doc = intake(&dir).job("0123456789abcdef").await.unwrap();
        assert_eq!(doc["draft"]["title"], "X");
        intake(&dir).confirm("0123456789abcdef").await.unwrap();
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), 4, "health and the job, health and the run");
        assert!(
            seen[1].starts_with("GET /jobs/0123456789abcdef "),
            "{}",
            seen[1]
        );
        assert!(
            seen[1].contains(&format!("Authorization: Bearer {SECRET}")),
            "ai-desktop reads a job only with the secret: {}",
            seen[1]
        );
        let run = &seen[3];
        assert!(run.starts_with("POST /jobs/0123456789abcdef/run "), "{run}");
        assert!(
            run.contains(&format!("Authorization: Bearer {SECRET}")),
            "{run}"
        );
        assert!(run.ends_with(r#"{"confirm_private":true}"#), "{run}");
    }

    /// A job is read with its text and the output of its run (ai-desktop keeps up to 256 KiB and 512 KiB): far more
    /// than the 64 KiB the kit's client reads by default, and the draft, the drafts of a split or the review come at its end.
    #[tokio::test]
    async fn a_job_larger_than_64_kib_is_read_whole() {
        let dir = Scratch::new("agent-large-job");
        let body = serde_json::json!({
            "id": "0123456789abcdef",
            "status": "done",
            "markdown": "m".repeat(200 * 1024),
            "output": format!("{}\n<!-- split:begin -->{{}}<!-- split:end -->", "o\n".repeat(150 * 1024)),
            "draft": { "title": "X" },
        })
        .to_string();
        assert!(body.len() > 640 * 1024, "{}", body.len());
        let (port, _) = double("inst4", (200, Box::leak(body.into_boxed_str()))).await;
        running_at(&dir, port, "inst4");
        let doc = intake(&dir).job("0123456789abcdef").await.unwrap();
        assert_eq!(doc["draft"]["title"], "X");
        assert!(doc["output"]
            .as_str()
            .unwrap()
            .ends_with("<!-- split:end -->"));
    }

    #[tokio::test]
    async fn a_job_id_that_is_not_plain_is_not_asked() {
        let dir = Scratch::new("agent-bad-id");
        let (port, seen) = double("inst5", (200, r#"{"status":"done"}"#)).await;
        running_at(&dir, port, "inst5");
        for bad in ["../health", "a b", "", "a?x=1"] {
            assert!(
                matches!(intake(&dir).job(bad).await, Err(Refusal::Failed(_))),
                "{bad:?}"
            );
        }
        assert!(seen.lock().unwrap().is_empty(), "nothing was asked");
    }

    #[tokio::test]
    async fn a_ticket_is_asked_with_the_secret_and_only_hex_comes_out() {
        let dir = Scratch::new("agent-ticket");
        let (port, seen) = double("inst7", (200, r#"{"ticket":"0a1b2c","expires_in":120}"#)).await;
        running_at(&dir, port, "inst7");
        assert_eq!(intake(&dir).ticket().await, Ok(Some("0a1b2c".to_owned())));
        {
            let seen = seen.lock().unwrap();
            assert_eq!(seen.len(), 2, "health, then the ticket");
            assert!(!seen[0].contains(SECRET), "no secret to /health");
            assert!(seen[1].starts_with("POST /session/ticket "), "{}", seen[1]);
            assert!(
                seen[1].contains(&format!("Authorization: Bearer {SECRET}")),
                "{}",
                seen[1]
            );
            assert!(
                !seen[1].to_ascii_lowercase().contains("\r\norigin:"),
                "no Origin: {}",
                seen[1]
            );
        }
        // It goes into an address: a value that is not hex is no ticket, and the error does not repeat it.
        for bad in [
            r#"{"ticket":"a b"}"#,
            r#"{"ticket":"zz9"}"#,
            r#"{"ticket":""}"#,
            r#"{}"#,
        ] {
            let (port, _) = double("inst7", (200, bad)).await;
            running_at(&dir, port, "inst7");
            assert!(
                matches!(intake(&dir).ticket().await, Err(Refusal::Failed(m)) if !m.contains("zz9")),
                "{bad}"
            );
        }
    }

    #[tokio::test]
    async fn an_ai_desktop_without_the_ticket_route_gives_none_and_another_program_gets_no_secret()
    {
        let dir = Scratch::new("agent-ticket-old");
        let (port, _) = double("inst8", (404, r#"{"error":{"message":"not found"}}"#)).await;
        running_at(&dir, port, "inst8");
        assert_eq!(intake(&dir).ticket().await, Ok(None));
        let (port, seen) = double("someone-else", (200, r#"{"ticket":"0a"}"#)).await;
        running_at(&dir, port, "inst8");
        assert_eq!(intake(&dir).ticket().await, Err(Refusal::NotAiDesktop));
        assert!(seen.lock().unwrap().iter().all(|r| !r.contains(SECRET)));
    }

    #[tokio::test]
    async fn a_job_is_put_away_with_the_secret_and_a_job_that_is_gone_counts_as_put_away() {
        let dir = Scratch::new("agent-drop");
        let (port, seen) = double("inst6", (204, "")).await;
        running_at(&dir, port, "inst6");
        intake(&dir).discard("0123456789abcdef").await.unwrap();
        {
            let seen = seen.lock().unwrap();
            assert_eq!(seen.len(), 2, "health, then the delete");
            assert!(!seen[0].contains(SECRET), "no secret to /health");
            let delete = &seen[1];
            assert!(
                delete.starts_with("DELETE /jobs/0123456789abcdef "),
                "{delete}"
            );
            assert!(
                delete.contains(&format!("Authorization: Bearer {SECRET}")),
                "{delete}"
            );
            assert!(
                !delete.to_ascii_lowercase().contains("\r\norigin:"),
                "no Origin: {delete}"
            );
        }
        // An id that is not plain is never put into a request line.
        for bad in ["../health", "a b", ""] {
            assert!(
                matches!(intake(&dir).discard(bad).await, Err(Refusal::Failed(_))),
                "{bad:?}"
            );
        }
        assert_eq!(seen.lock().unwrap().len(), 2, "nothing more was asked");

        // ai-desktop does not know the job any more: that is what was wanted.
        let gone = Scratch::new("agent-drop-gone");
        let (port, _) = double("inst7", (404, r#"{"error":{"message":"no such job"}}"#)).await;
        running_at(&gone, port, "inst7");
        intake(&gone).discard("0123456789abcdef").await.unwrap();

        // Any other answer is a refusal, and another program on the port gets no secret.
        let refused = Scratch::new("agent-drop-refused");
        let (port, seen) = double("inst8", (403, r#"{"error":{"message":"jobs are off"}}"#)).await;
        running_at(&refused, port, "inst8");
        assert_eq!(
            intake(&refused).discard("0123456789abcdef").await,
            Err(Refusal::Refused {
                status: 403,
                message: "jobs are off".to_owned()
            })
        );
        running_at(&refused, port, "other");
        let before = seen.lock().unwrap().len();
        assert_eq!(
            intake(&refused).discard("0123456789abcdef").await,
            Err(Refusal::NotAiDesktop)
        );
        let seen = seen.lock().unwrap();
        assert_eq!(seen.len(), before + 1, "only the health was asked");
        assert!(!seen[before].contains(SECRET));
    }

    #[tokio::test]
    async fn a_refused_run_or_another_program_says_so() {
        let dir = Scratch::new("agent-draft-refused");
        let (port, _) = double(
            "inst3",
            (409, r#"{"error":{"message":"the area is private\nmore"}}"#),
        )
        .await;
        running_at(&dir, port, "inst3");
        assert_eq!(
            intake(&dir).confirm("0123456789abcdef").await,
            Err(Refusal::Refused {
                status: 409,
                message: "the area is private".to_owned()
            })
        );
        assert!(matches!(
            intake(&dir).job("0123456789abcdef").await,
            Err(Refusal::Refused { status: 409, .. })
        ));
        // hub.json names another instance: nothing is asked of that program.
        running_at(&dir, port, "other");
        assert_eq!(
            intake(&dir).job("0123456789abcdef").await,
            Err(Refusal::NotAiDesktop)
        );
    }

    const JOB: &str = "0123456789abcdef";
    const SVG: &str =
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle r="4"/></svg>"#;

    /// The answer of `image/accept` for `bytes` called `format`.
    fn accepted(format: &str, bytes: &[u8]) -> serde_json::Value {
        use base64::Engine as _;
        serde_json::json!({
            "job_id": JOB,
            "image": { "schema": "ai-desktop-image/1", "state": "accepted", "format": format },
            "data": base64::engine::general_purpose::STANDARD.encode(bytes),
        })
    }

    #[tokio::test]
    async fn the_picture_of_an_image_job_is_taken_with_the_secret_and_without_an_origin() {
        let dir = Scratch::new("agent-picture");
        let body: &'static str =
            Box::leak(accepted("svg", SVG.as_bytes()).to_string().into_boxed_str());
        let (port, seen) = double("inst1", (200, body)).await;
        running_at(&dir, port, "inst1");
        let picture = intake(&dir).picture(JOB).await.unwrap();
        assert_eq!(picture.format, "svg");
        assert_eq!(picture.bytes, SVG.as_bytes());
        let seen = seen.lock().unwrap();
        let asked = seen.last().unwrap();
        assert!(
            asked.starts_with(&format!("POST /jobs/{JOB}/image/accept ")),
            "{asked}"
        );
        assert!(asked.contains(&format!("Authorization: Bearer {SECRET}")));
        assert!(!asked.to_ascii_lowercase().contains("origin:"));
    }

    #[test]
    fn a_picture_is_kept_only_when_its_bytes_are_what_it_is_called() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3];
        assert_eq!(
            picture_of(&accepted("png", &png)).map(|p| p.format),
            Some("png")
        );
        assert_eq!(
            picture_of(&accepted("svg", SVG.as_bytes())).map(|p| p.format),
            Some("svg")
        );
        // a PNG called an SVG, an SVG called a PNG, another format, nothing at all
        assert_eq!(picture_of(&accepted("svg", &png)), None);
        assert_eq!(picture_of(&accepted("png", SVG.as_bytes())), None);
        assert_eq!(picture_of(&accepted("gif", b"GIF89a")), None);
        assert_eq!(picture_of(&accepted("svg", b"")), None);
        // a page that merely holds an SVG, a script naming one, a declaration that never ends: no SVG
        for no in [
            &b"<html><body><svg></svg></body></html>"[..],
            b"alert(1) // <svg>",
            b"<?xml version=\"1.0\" <svg></svg>",
            b"<svgx></svgx>",
            b"<svg",
        ] {
            assert_eq!(picture_of(&accepted("svg", no)), None, "{no:?}");
        }
        for yes in [
            &b"\xef\xbb\xbf<?xml version=\"1.0\"?>\n<!-- a badge -->\n<!DOCTYPE svg>\n<svg viewBox=\"0 0 1 1\"/>"[..],
            b"  <svg>\n</svg>",
            b"<svg/>",
        ] {
            assert_eq!(
                picture_of(&accepted("svg", yes)).map(|p| p.format),
                Some("svg"),
                "{yes:?}"
            );
        }
        assert_eq!(
            picture_of(
                &serde_json::json!({ "image": { "format": "svg" }, "data": "not base64 !" })
            ),
            None
        );
        assert_eq!(
            picture_of(&serde_json::json!({ "image": { "format": "svg" } })),
            None
        );
        // more than the hub keeps: not decoded
        let much = "A".repeat(MAX_IMAGE_BYTES / 3 * 4 + 12);
        assert_eq!(
            picture_of(&serde_json::json!({ "image": { "format": "png" }, "data": much })),
            None
        );
    }

    #[tokio::test]
    async fn an_answer_without_a_picture_and_a_refusal_take_nothing() {
        let dir = Scratch::new("agent-picture-none");
        let (port, _) = double(
            "inst1",
            (
                200,
                r#"{"job_id":"0123456789abcdef","image":{"format":"svg"}}"#,
            ),
        )
        .await;
        running_at(&dir, port, "inst1");
        assert_eq!(
            intake(&dir).picture(JOB).await,
            Err(Refusal::Failed(
                "ai-desktop answered, but not with a picture".to_owned()
            ))
        );
        let dir = Scratch::new("agent-picture-409");
        let (port, _) = double(
            "inst1",
            (
                409,
                r#"{"error":{"code":"no_image","message":"the job has no picture"}}"#,
            ),
        )
        .await;
        running_at(&dir, port, "inst1");
        assert_eq!(
            intake(&dir).picture(JOB).await,
            Err(Refusal::Refused {
                status: 409,
                message: "the job has no picture".to_owned()
            })
        );
    }

    #[tokio::test]
    async fn a_job_id_that_is_not_plain_asks_nothing_for_a_picture() {
        let dir = Scratch::new("agent-picture-id");
        let (port, seen) = double("inst1", (200, "{}")).await;
        running_at(&dir, port, "inst1");
        for id in ["", "../x", "a b", "a/b"] {
            assert!(
                matches!(intake(&dir).picture(id).await, Err(Refusal::Failed(_))),
                "{id}"
            );
        }
        assert!(seen.lock().unwrap().is_empty(), "nothing was asked");
    }

    #[test]
    fn only_a_model_ai_desktop_lists_as_local_is_one() {
        let doc = serde_json::json!({ "models": [
            { "id": "qwen3:8b", "name": "Qwen 3", "category": "local", "available": true },
            { "id": "plain", "category": "local" },
            { "id": "gone", "category": "local", "available": false },
            { "id": "claude-x", "category": "cloud", "provider": "anthropic", "available": true },
            { "id": "mine", "category": "custom", "provider": "local", "available": true },
            { "id": "bad\nid", "category": "local" },
            { "category": "local" },
        ] });
        let ids: Vec<(String, String)> = local_models(&doc)
            .into_iter()
            .map(|m| (m.id, m.name))
            .collect();
        assert_eq!(
            ids,
            [
                ("qwen3:8b".to_owned(), "Qwen 3".to_owned()),
                ("plain".to_owned(), "plain".to_owned())
            ]
        );
        assert!(local_models(&serde_json::Value::Null).is_empty());
    }
}
