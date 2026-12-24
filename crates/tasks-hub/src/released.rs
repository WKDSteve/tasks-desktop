//! The operation as a server: a vault is read only while every one of its areas is released.
//!
//! On the person's own machine an area without a class is shown and marked. A hub that runs on a server for others has
//! nobody who looks at that mark, so there it is all or nothing (`AreaPolicy::all_released`): one area that is
//! `private` or has no class closes the whole vault, at the start, when it is chosen, and while it is read (a pull may
//! bring an area nobody decided on). **Fail closed:** areas that cannot be read close the vault as well.
//!
//! Which folders are areas is the engine's to say. Asking it before every answer would be slow, so it is asked again
//! only when the root of the vault looks different ([`look`]): that look decides nothing but whether to ask.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use serde_json::Value;
use tokio::sync::Mutex;

use crate::classes::AreaPolicy;
use crate::config::Env;
use crate::engine::{CallFuture, Calls, Engine, EngineError, EngineRefusal, Method};
use crate::server::HubStatus;

/// The variable that says this hub runs as a server.
pub const SERVER_VAR: &str = "TASKS_DESKTOP_SERVER";

/// The short code of a vault that is closed for its areas: in `hello`, and in the refusal of a route.
pub const CODE: &str = "areas_not_released";

/// Whether this hub runs as a server: the variable is there, with any value but nothing. A value nobody expected
/// (`true`, `yes`, `0`) checks too, rather than release a vault for a word.
#[must_use]
pub fn is_server(env: &Env) -> bool {
    env.get(SERVER_VAR).is_some_and(|v| !v.is_empty())
}

/// Why a vault is closed. The text names the areas: it is for the terminal of the server, not for a page.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Closed {
    /// These areas are `private` or have no class.
    Areas(Vec<String>),
    /// The areas could not be read.
    Unknown(String),
}

impl std::fmt::Display for Closed {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Areas(names) => write!(
                f,
                "as a server the hub reads a vault only when every area is public or internal in areas.json; \
                 not released: {}",
                names.join(", ")
            ),
            Self::Unknown(why) => write!(
                f,
                "as a server the hub reads a vault only when every area is released, and the areas cannot be read: {why}"
            ),
        }
    }
}

/// One entry of the root of a vault, as far as it can make a folder an area or stop it being one.
#[derive(Debug, PartialEq, Eq)]
struct Seen {
    name: std::ffi::OsString,
    /// Of a folder: whether it holds `ROADMAP` and `Backlog`.
    holds: [bool; 2],
    /// Of a file (the settings of the engine lie there): its size and when it was written.
    file: Option<(u64, Option<std::time::SystemTime>)>,
}

/// What the root of the vault looks like now.
fn look(vault: &Path) -> std::io::Result<Vec<Seen>> {
    let mut all = Vec::new();
    for entry in std::fs::read_dir(vault)? {
        let entry = entry?;
        let path = entry.path();
        let file = match std::fs::metadata(&path) {
            Ok(m) if m.is_dir() => None,
            Ok(m) => Some((m.len(), m.modified().ok())),
            // A link to nothing, or a file that went away meanwhile: neither is an area.
            Err(_) => Some((0, None)),
        };
        all.push(Seen {
            name: entry.file_name(),
            holds: [path.join("ROADMAP").is_dir(), path.join("Backlog").is_dir()],
            file,
        });
    }
    all.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(all)
}

/// The names in the engine's answer of `areas`; `Err` when it is not a list of names. Stricter than `app::area_names`,
/// which leaves out what it cannot read.
fn listed(text: &str) -> Result<Vec<String>, String> {
    #[derive(serde::Deserialize)]
    struct Areas {
        areas: Vec<Area>,
    }
    #[derive(serde::Deserialize)]
    struct Area {
        name: String,
    }
    let doc: Areas = serde_json::from_str(text).map_err(|e| format!("the list of areas: {e}"))?;
    if doc.areas.iter().any(|a| a.name.is_empty()) {
        return Err("the list of areas: an area without a name".to_owned());
    }
    Ok(doc.areas.into_iter().map(|a| a.name).collect())
}

/// What the last look at the areas said.
struct Held {
    /// The root of the vault then.
    root: Vec<Seen>,
    /// The areas the engine named.
    areas: Vec<String>,
    /// What closes the vault.
    open: Vec<String>,
}

/// The watch over the areas of one vault, and the engine behind it.
pub struct Released {
    engine: Arc<dyn Engine>,
    policy: Arc<AreaPolicy>,
    vault: PathBuf,
    /// What the root looked like when the engine named the areas, and which of them were not released.
    held: Mutex<Option<Held>>,
    closed: AtomicBool,
    status: HubStatus,
}

impl Released {
    #[must_use]
    pub fn new(engine: Arc<dyn Engine>, policy: Arc<AreaPolicy>, vault: PathBuf) -> Self {
        Self {
            engine,
            policy,
            vault,
            held: Mutex::new(None),
            closed: AtomicBool::new(false),
            status: closed_status(),
        }
    }

    /// Whether every area is released now.
    ///
    /// # Errors
    ///
    /// [`Closed`]: nothing of this vault may be answered.
    pub async fn check(&self) -> Result<(), Closed> {
        let mut held = self.held.lock().await;
        let result = self.judge(&mut held).await;
        let was = self.closed.swap(result.is_err(), Ordering::AcqRel);
        match &result {
            // Said once, not once per request.
            Err(why) if !was => eprintln!("the vault is closed: {why}"),
            Ok(()) if was => eprintln!("the vault is open again: every area is released"),
            _ => {}
        }
        result
    }

    async fn judge(&self, held: &mut Option<Held>) -> Result<(), Closed> {
        let vault = self.vault.clone();
        // Before the question: an area that comes while the engine answers makes the next look differ.
        let now = tokio::task::spawn_blocking(move || look(&vault))
            .await
            .map_err(|e| Closed::Unknown(e.to_string()))?
            .map_err(|e| Closed::Unknown(e.to_string()))?;
        if held.as_ref().is_none_or(|h| h.root != now) {
            *held = None;
            let reply = self
                .engine
                .call(Calls::Areas, None)
                .await
                .map_err(|e| Closed::Unknown(e.to_string()))?;
            let areas = listed(&reply.text).map_err(Closed::Unknown)?;
            let mut open: Vec<String> = self
                .policy
                .not_released(areas.iter().map(String::as_str))
                .into_iter()
                .map(str::to_owned)
                .collect();
            // A folder that is built like an area and is none to the engine (`_drafts`, `TOOLS`, a link out of the
            // vault): nobody decides a class for it, and a link in a report may still lead into it.
            open.extend(
                now.iter()
                    .filter(|seen| seen.holds.contains(&true))
                    .map(|seen| seen.name.to_string_lossy().into_owned())
                    .filter(|name| !areas.contains(name)),
            );
            *held = Some(Held {
                root: now,
                areas,
                open,
            });
        }
        match held {
            Some(h) if !h.open.is_empty() => Err(Closed::Areas(h.open.clone())),
            _ => Ok(()),
        }
    }

    /// The areas the vault had at the last look (none before the first one, or when they could not be read).
    pub async fn areas(&self) -> Vec<String> {
        let held = self.held.lock().await;
        held.as_ref().map(|h| h.areas.clone()).unwrap_or_default()
    }

    /// The areas a series of the vault may be read for (`_Telemetry/history`, whose rows outlive their area): the ones
    /// `asked` for, or all there are when none is. `None`: one of them is no area of the vault, or there is none.
    pub async fn series_areas(&self, asked: &[String]) -> Option<Vec<String>> {
        let areas = self.areas().await;
        if asked.is_empty() {
            return (!areas.is_empty()).then_some(areas);
        }
        asked
            .iter()
            .all(|a| areas.contains(a))
            .then(|| asked.to_vec())
    }

    /// Whether `file` (a plain path relative to the vault) is a file of an area, also once every link is followed: a
    /// link in an area may lead to a folder beside it.
    pub async fn in_an_area(&self, file: &str) -> bool {
        let first = file.split('/').next().unwrap_or_default();
        if !crate::meetings::plain_relative(file) || !self.areas().await.iter().any(|a| a == first)
        {
            return false;
        }
        let (vault, area, path) = (
            self.vault.clone(),
            self.vault.join(first),
            self.vault.join(file),
        );
        tokio::task::spawn_blocking(move || crate::meetings::inside(&vault, &area, &path).is_some())
            .await
            .unwrap_or(false)
    }

    /// What `hello` says while the vault is closed.
    #[must_use]
    pub fn closed_status(&self) -> Option<&HubStatus> {
        self.closed.load(Ordering::Acquire).then_some(&self.status)
    }
}

/// Whether what the hub holds of a vault may still go out: always, except on a server whose vault is closed. For what
/// answers from held data without asking the engine.
pub async fn is_open(watch: Option<&Arc<Released>>) -> bool {
    match watch {
        Some(watch) => watch.check().await.is_ok(),
        None => true,
    }
}

/// The status of a vault that is closed for its areas.
#[must_use]
pub fn closed_status() -> HubStatus {
    HubStatus {
        engine_ready: false,
        problem: Some(CODE),
        capabilities: Vec::new(),
    }
}

/// What a page is told: not the areas, their names are what is kept back.
pub const MESSAGE: &str = "an area of this vault is not released on this server";

/// The engine behind the watch. A read is judged after its answer, so that whatever the answer could have seen is
/// judged with it; a write before it, since what is written cannot be taken back by refusing the answer.
pub struct Behind(pub Arc<Released>);

impl Engine for Behind {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            let refused = |_: Closed| {
                EngineError::Refused(EngineRefusal {
                    code: CODE.to_owned(),
                    message: MESSAGE.to_owned(),
                    retryable: false,
                    text: serde_json::json!({ "kind": "tasks.error", "error": {
                        "code": CODE, "message": MESSAGE, "retryable": false } })
                    .to_string(),
                })
            };
            if method.writes() {
                self.0.check().await.map_err(refused)?;
                return self.0.engine.call(method, params).await;
            }
            let reply = self.0.engine.call(method, params).await?;
            self.0.check().await.map_err(refused)?;
            Ok(reply)
        })
    }
}

/// `engine` as this hub may use it for the vault: as it is, or behind the watch on a server.
#[must_use]
pub fn guarded(
    engine: Arc<dyn Engine>,
    policy: &Arc<AreaPolicy>,
    vault: &Path,
) -> (Arc<dyn Engine>, Option<Arc<Released>>) {
    if !policy.wants_all_released() {
        return (engine, None);
    }
    let watch = Arc::new(Released::new(
        engine,
        Arc::clone(policy),
        vault.to_path_buf(),
    ));
    (Arc::new(Behind(Arc::clone(&watch))), Some(watch))
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;
    use std::sync::atomic::AtomicUsize;

    use hub_testkit::scratch::Scratch;

    use super::*;
    use crate::classes::{Class, Entry};
    use crate::engine::Reply;

    /// An engine whose areas are the folders of its vault with a `ROADMAP`; `broken` answers nothing. A read may
    /// bring an area of its own, as a pull that comes while the engine reads.
    struct Folders {
        vault: PathBuf,
        broken: AtomicBool,
        brings: Option<&'static str>,
        asked: AtomicUsize,
        wrote: AtomicUsize,
        /// The text `areas` answers instead.
        says: std::sync::Mutex<Option<&'static str>>,
    }

    impl Engine for Folders {
        fn call<'a>(&'a self, method: Method, _: Option<&'a Value>) -> CallFuture<'a> {
            Box::pin(async move {
                if self.broken.load(Ordering::SeqCst) {
                    return Err(EngineError::Timeout);
                }
                if method.writes() {
                    self.wrote.fetch_add(1, Ordering::SeqCst);
                }
                if method != Calls::Areas {
                    if let Some(name) = self.brings {
                        area(&self.vault, name);
                    }
                    return Ok(Reply {
                        kind: "tasks.snapshot".to_owned(),
                        text: "{}".to_owned(),
                    });
                }
                self.asked.fetch_add(1, Ordering::SeqCst);
                if let Some(text) = *self.says.lock().unwrap() {
                    return Ok(Reply {
                        kind: "tasks.areas".to_owned(),
                        text: text.to_owned(),
                    });
                }
                let names: Vec<Value> = std::fs::read_dir(&self.vault)
                    .unwrap()
                    .flatten()
                    .filter(|e| e.path().join("ROADMAP").is_dir())
                    .map(|e| serde_json::json!({ "name": e.file_name().to_string_lossy() }))
                    .collect();
                Ok(Reply {
                    kind: "tasks.areas".to_owned(),
                    text: serde_json::json!({ "areas": names }).to_string(),
                })
            })
        }
    }

    fn area(vault: &Path, name: &str) {
        std::fs::create_dir_all(vault.join(name).join("ROADMAP")).unwrap();
    }

    fn policy() -> Arc<AreaPolicy> {
        let entry = |class| Entry { class, repo: None };
        Arc::new(
            AreaPolicy::new(BTreeMap::from([
                ("open".to_owned(), entry(Class::Public)),
                ("inside".to_owned(), entry(Class::Internal)),
                ("mine".to_owned(), entry(Class::Private)),
            ]))
            .unwrap()
            .all_released(true),
        )
    }

    fn folders(vault: &Path, brings: Option<&'static str>) -> Arc<Folders> {
        Arc::new(Folders {
            vault: vault.to_path_buf(),
            broken: AtomicBool::new(false),
            brings,
            asked: AtomicUsize::new(0),
            wrote: AtomicUsize::new(0),
            says: std::sync::Mutex::new(None),
        })
    }

    fn watched(engine: &Arc<Folders>) -> Released {
        let engine = Arc::clone(engine);
        let vault = engine.vault.clone();
        Released::new(engine, policy(), vault)
    }

    fn closed(names: &[&str]) -> Result<(), Closed> {
        Err(Closed::Areas(
            names.iter().map(|n| (*n).to_owned()).collect(),
        ))
    }

    #[tokio::test]
    async fn one_private_area_or_one_without_a_class_closes_the_vault() {
        let vault = Scratch::new("released-classes");
        area(&vault, "open");
        area(&vault, "inside");
        let engine = folders(&vault, None);
        let watch = watched(&engine);
        assert_eq!(watch.check().await, Ok(()));
        assert!(watch.closed_status().is_none());

        area(&vault, "mine");
        assert_eq!(watch.check().await, closed(&["mine"]));
        assert_eq!(watch.closed_status().unwrap().problem, Some(CODE));
        std::fs::remove_dir_all(vault.join("mine")).unwrap();
        assert_eq!(watch.check().await, Ok(()));

        area(&vault, "new");
        assert_eq!(watch.check().await, closed(&["new"]));
        // The log names the area.
        assert!(watch.check().await.unwrap_err().to_string().contains("new"));
    }

    /// A folder that was there and becomes an area later is seen, and an unchanged root asks the engine nothing.
    #[tokio::test]
    async fn the_engine_is_asked_again_only_when_the_root_looks_different() {
        let vault = Scratch::new("released-look");
        area(&vault, "open");
        std::fs::create_dir(vault.join("docs")).unwrap();
        let engine = folders(&vault, None);
        let watch = watched(&engine);
        for _ in 0..3 {
            assert_eq!(watch.check().await, Ok(()));
        }
        assert_eq!(engine.asked.load(Ordering::SeqCst), 1);
        std::fs::create_dir(vault.join("docs").join("ROADMAP")).unwrap();
        assert_eq!(watch.check().await, closed(&["docs"]));
        assert_eq!(engine.asked.load(Ordering::SeqCst), 2);
    }

    #[tokio::test]
    async fn areas_that_cannot_be_read_close_the_vault_until_they_can() {
        let vault = Scratch::new("released-broken");
        area(&vault, "open");
        let engine = folders(&vault, None);
        let watch = watched(&engine);
        engine.broken.store(true, Ordering::SeqCst);
        assert!(matches!(watch.check().await, Err(Closed::Unknown(_))));
        engine.broken.store(false, Ordering::SeqCst);
        assert_eq!(watch.check().await, Ok(()));
    }

    /// An answer that does not name every area is no answer: read as a shorter list, it would release the vault.
    #[tokio::test]
    async fn a_list_of_areas_that_is_not_whole_closes_the_vault() {
        let vault = Scratch::new("released-list");
        area(&vault, "open");
        let engine = folders(&vault, None);
        for text in [
            "",
            "{}",
            r#"{"areas":null}"#,
            r#"{"areas":{}}"#,
            r#"{"areas":[{"name":"open"},{}]}"#,
            r#"{"areas":[{"name":"open"},{"name":""}]}"#,
            r#"{"areas":[{"name":"open"},{"name":7}]}"#,
            r#"{"areas":[{"name":"open"},"mine"]}"#,
        ] {
            *engine.says.lock().unwrap() = Some(text);
            let result = watched(&engine).check().await;
            assert!(
                matches!(result, Err(Closed::Unknown(_))),
                "{text}: {result:?}"
            );
        }
        // Whole, and yet without a folder that looks like an area.
        *engine.says.lock().unwrap() = Some(r#"{"areas":[]}"#);
        assert_eq!(watched(&engine).check().await, closed(&["open"]));
        area(&vault, "_drafts");
        std::fs::create_dir_all(vault.join("TOOLS").join("Backlog")).unwrap();
        *engine.says.lock().unwrap() = Some(r#"{"areas":[{"name":"open"}]}"#);
        assert_eq!(
            watched(&engine).check().await,
            closed(&["TOOLS", "_drafts"])
        );
    }

    #[tokio::test]
    async fn an_answer_that_may_have_seen_a_new_area_is_refused_and_nothing_is_written_to_a_closed_vault(
    ) {
        let vault = Scratch::new("released-behind");
        area(&vault, "open");
        let engine = folders(&vault, Some("new"));
        let (behind, watch) = guarded(Arc::clone(&engine) as Arc<dyn Engine>, &policy(), &vault);
        assert!(watch.is_some());
        let refused = |e: EngineError| match e {
            EngineError::Refused(r) => (r.code, r.message.contains("new")),
            other => panic!("{other}"),
        };
        let read = behind.call(Calls::Snapshot, None).await.unwrap_err();
        assert_eq!(refused(read), (CODE.to_owned(), false));
        let write = behind.call(Calls::Ops, None).await.unwrap_err();
        assert_eq!(refused(write).0, CODE);
        assert_eq!(engine.wrote.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn the_variable_with_any_value_makes_the_hub_a_server() {
        let with = |v: &str| Env::from_pairs([(SERVER_VAR, v)]);
        assert!(is_server(&with("1")) && is_server(&with("true")) && is_server(&with("0")));
        assert!(!is_server(&with("")));
        assert!(!is_server(&Env::from_pairs([("PATH", "x")])));
    }
}
