//! The marker file of a vault (`tasks-vault.json`) as the engine tells of it in `hello`: is it there, which layout
//! version does it name, and why the engine refuses it. The hub reads no marker file itself: the engine judges it, and
//! answers `hello` for a vault whose marker it refuses while every other question gets the refusal.

use std::sync::Arc;

use serde_json::{json, Value};

use crate::engine::{CallFuture, Calls, Engine, EngineError, EngineRefusal, Method};

/// The code of `hello.engine.problem` for a vault whose marker file the engine refuses.
pub const PROBLEM: &str = "vault_invalid";

/// The marker file, in the root of the vault.
pub const FILE: &str = "tasks-vault.json";

/// How every refusal of a marker file begins (tasks.nvim, `contract.lua`: the engine has no code of its own for it).
const REFUSED: &str = "tasks-vault.json:";

/// The longest reason that is passed on, in characters (the engine cuts its own at 300 bytes).
const REASON_MAX: usize = 300;

/// What `hello` says of the marker file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Marker {
    pub present: bool,
    /// The version of the folder layout; none for a file that is not there or is refused.
    pub layout_version: Option<u64>,
    /// Why the engine refuses the file: one line without a path.
    pub problem: Option<String>,
}

impl Marker {
    /// The `marker` of a `hello` document; `None` from an engine that does not tell of it (no `vault_marker`).
    #[must_use]
    pub fn of_hello(doc: &Value) -> Option<Self> {
        let marker = doc["marker"].as_object()?;
        let problem = marker
            .get("problem")
            .and_then(Value::as_str)
            .map(|text| {
                text.chars()
                    .filter(|c| !c.is_control())
                    .take(REASON_MAX)
                    .collect::<String>()
            })
            .filter(|text| !text.is_empty());
        Some(Self {
            present: marker.get("present")?.as_bool()?,
            layout_version: marker.get("layout_version").and_then(Value::as_u64),
            problem,
        })
    }

    /// For the first event of a stream: whether the file is there, and its layout version.
    #[must_use]
    pub fn brief(&self) -> Value {
        json!({ "present": self.present, "layout_version": self.layout_version })
    }

    /// For the Info dialog and the page of the refused file: the reason too.
    #[must_use]
    pub fn whole(&self) -> Value {
        json!({
            "present": self.present,
            "layout_version": self.layout_version,
            "problem": self.problem,
        })
    }
}

/// Ask the engine; `None` when it does not answer or does not tell.
pub async fn ask(engine: &dyn Engine) -> Option<Marker> {
    let reply = engine.call(Calls::Hello, None).await.ok()?;
    Marker::of_hello(&serde_json::from_str(&reply.text).ok()?)
}

/// The engine of a vault whose marker file it refused when the hub looked: it answers `hello`, which says why, and
/// nothing else. Not even after the file was repaired: the hub has judged and watches nothing of that vault (the areas
/// of a server, the changes of the files), so it opens with a new start of the engine only.
pub struct HelloOnly(Arc<dyn Engine>);

impl HelloOnly {
    #[must_use]
    pub fn new(engine: Arc<dyn Engine>) -> Self {
        Self(engine)
    }
}

impl Engine for HelloOnly {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        if method == Calls::Hello {
            return self.0.call(method, params);
        }
        Box::pin(async {
            let code = "invalid_argument";
            let message = format!("{REFUSED} was refused; the vault opens when it is read again");
            Err(EngineError::Refused(EngineRefusal {
                code: code.to_owned(),
                retryable: false,
                text: json!({ "kind": "tasks.error", "error": {
                    "code": code, "message": message, "retryable": false } })
                .to_string(),
                message,
            }))
        })
    }
}

/// The engine the snapshot is read with: a refusal of the marker file is told to `refused` as well as to whoever asked.
/// The file may be changed while the hub runs, and the scan the watcher then starts has no caller who could say it.
pub struct Watched {
    inner: Arc<dyn Engine>,
    refused: Box<dyn Fn() + Send + Sync>,
}

impl Watched {
    #[must_use]
    pub fn new(inner: Arc<dyn Engine>, refused: Box<dyn Fn() + Send + Sync>) -> Self {
        Self { inner, refused }
    }
}

impl Engine for Watched {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            let reply = self.inner.call(method, params).await;
            if reply.as_ref().is_err_and(refused) {
                (self.refused)();
            }
            reply
        })
    }
}

/// Whether the engine refused a question because of the marker file.
#[must_use]
pub fn refused(error: &EngineError) -> bool {
    matches!(error, EngineError::Refused(r) if r.message.starts_with(REFUSED))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::EngineRefusal;

    #[test]
    fn a_marker_is_read_from_hello_and_an_older_engine_has_none() {
        let read = |marker: Value| Marker::of_hello(&json!({ "marker": marker }));
        let there = read(json!({ "present": true, "layout_version": 1 })).unwrap();
        assert_eq!(
            there.brief(),
            json!({ "present": true, "layout_version": 1 })
        );
        let none = read(json!({ "present": false })).unwrap();
        assert_eq!(
            none.brief(),
            json!({ "present": false, "layout_version": null })
        );
        assert_eq!(read(json!("text")), None);
        assert_eq!(read(json!({ "layout_version": 1 })), None);
        assert_eq!(Marker::of_hello(&json!({})), None);
    }

    #[test]
    fn the_reason_is_one_short_line_and_only_in_the_whole_document() {
        let long = format!("tasks-vault.json: a\nb{}", "x".repeat(400));
        let marker =
            Marker::of_hello(&json!({ "marker": { "present": true, "problem": long } })).unwrap();
        let said = marker.whole()["problem"].as_str().unwrap().to_owned();
        assert!(said.starts_with("tasks-vault.json: abx"), "{said}");
        assert_eq!(said.chars().count(), REASON_MAX);
        assert!(marker.brief().get("problem").is_none());
    }

    #[test]
    fn only_the_refusal_of_the_marker_file_counts() {
        let refusal = |message: &str| {
            EngineError::Refused(EngineRefusal {
                code: "invalid_argument".to_owned(),
                message: message.to_owned(),
                retryable: false,
                text: String::new(),
            })
        };
        assert!(refused(&refusal("tasks-vault.json: missing key 'kind'")));
        assert!(!refused(&refusal("unknown area 'tasks-vault.json:'")));
        assert!(!refused(&EngineError::Timeout));
    }
}
