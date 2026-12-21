//! An entry of a checklist made a task of another vault (`POST /api/tasks/promote_across`, `GET
//! /api/tasks/promote_targets`), against two scripted engines: the one of the vault read now (the entry) and the one of
//! the other vault (the task). Each step that can fail is made to fail once, and what was done must stand as the route
//! says: nothing before the task was made, the task and the entry as they were after it, and never an entry whose
//! attachments are gone before the other vault has them.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::engine::{CallFuture, Engine, Method, Reply};
use tasks_hub::server::{
    start_with, BoxFuture, Extras, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig,
};
use tasks_hub::store::RefreshOptions;

/// One hub at a time: each waits a bounded time for its answers.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

const ENTRY: &str = "_list-temp/20261203-130044-copy-paste";
const ETAG: &str = "e-1";
const MADE: &str = "tools/copy-paste";

/// The writes an engine was asked for: the operation, and whether it was a dry run.
type Log = Arc<Mutex<Vec<(Value, bool)>>>;

/// The files the other vault was given: the name, the kind and the bytes.
type Files = Arc<Mutex<Vec<(String, Option<String>, Vec<u8>)>>>;

fn result(entry: Value) -> Result<Reply, tasks_hub::engine::EngineError> {
    Ok(Reply {
        kind: "tasks.result".to_owned(),
        text: json!({ "kind": "tasks.result", "results": [entry] }).to_string(),
    })
}

fn failed(code: &str) -> Result<Reply, tasks_hub::engine::EngineError> {
    result(
        json!({ "ok": false, "outcome": "failed", "error": { "code": code, "message": format!("{code} (scripted)") } }),
    )
}

fn refuse_the_rest() -> Result<Reply, tasks_hub::engine::EngineError> {
    Err(tasks_hub::engine::EngineError::Timeout)
}

/// The engine of the vault read now: one list with the entry, its writes logged, `fail` the real (not dry) operation
/// that fails (`entry_delete#half`: the delete takes the entry's screenshot, then fails, as the engine's does when a
/// later file of the entry is held by another program).
struct Source {
    entry: Value,
    vault: PathBuf,
    log: Log,
    fail: Option<&'static str>,
}

impl Engine for Source {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            match method.as_str() {
                "checklist" => Ok(Reply {
                    kind: "tasks.checklist".to_owned(),
                    text: json!({ "kind": "tasks.checklist", "items": [self.entry] }).to_string(),
                }),
                "ops" => {
                    let request = params.cloned().unwrap_or(Value::Null);
                    let op = request["ops"][0].clone();
                    let dry = request["dry_run"] == true;
                    self.log.lock().unwrap().push((op.clone(), dry));
                    if !dry && self.fail == op["op"].as_str() {
                        return failed("io");
                    }
                    if !dry && op["op"] == "entry_delete" && self.fail == Some("entry_delete#half")
                    {
                        std::fs::remove_file(shot(&self.vault)).unwrap();
                        return failed("failed");
                    }
                    result(json!({ "ok": true, "outcome": "changed", "changed_ids": [ENTRY] }))
                }
                _ => refuse_the_rest(),
            }
        })
    }
}

/// The engine of the other vault: `new` makes `MADE` (version `v0`), `attach` takes the file from the upload folder (its
/// bytes are kept; version `v<n>` after the n-th), `task_delete` takes it back; `fail` the real operations that fail,
/// joined by `+` (`attach#2`: the second attach).
struct Target {
    log: Log,
    files: Files,
    fail: Option<&'static str>,
}

impl Target {
    fn fails(&self, step: &str) -> bool {
        self.fail.is_some_and(|f| f.split('+').any(|s| s == step))
    }
}

impl Engine for Target {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            match method.as_str() {
                "areas" => Ok(Reply {
                    kind: "tasks.areas".to_owned(),
                    text: json!({ "kind": "tasks.areas", "areas": [{ "name": "ALL" }, { "name": "tools" }] })
                        .to_string(),
                }),
                "ops" => {
                    let request = params.cloned().unwrap_or(Value::Null);
                    let op = request["ops"][0].clone();
                    let dry = request["dry_run"] == true;
                    let attaches = {
                        let mut log = self.log.lock().unwrap();
                        log.push((op.clone(), dry));
                        log.iter().filter(|(o, d)| !d && o["op"] == "attach").count()
                    };
                    let name = op["op"].as_str().unwrap_or_default();
                    if !dry && name == "new" && self.fails("new") {
                        return failed("io");
                    }
                    if name == "task_delete" {
                        if self.fails("task_delete") {
                            return failed("conflict");
                        }
                        return result(json!({ "ok": true, "outcome": "deleted", "id": MADE }));
                    }
                    if dry && name == "new" && op["area"] != "tools" && op["area"] != "ALL" {
                        return failed("invalid_argument");
                    }
                    if name == "attach" {
                        if self.fails("attach#2") && attaches == 2 {
                            return failed("io");
                        }
                        let dir = PathBuf::from(request["upload_dir"].as_str().unwrap());
                        let bytes = std::fs::read(dir.join(op["upload"].as_str().unwrap())).unwrap();
                        self.files.lock().unwrap().push((
                            op["name"].as_str().unwrap().to_owned(),
                            op["kind"].as_str().map(str::to_owned),
                            bytes,
                        ));
                    }
                    result(json!({ "ok": true, "outcome": "created", "id": MADE, "etag_after": format!("v{attaches}") }))
                }
                _ => refuse_the_rest(),
            }
        })
    }
}

struct Others {
    target: Arc<Target>,
}

impl tasks_hub::crossvault::OtherVaults for Others {
    fn others(&self) -> Vec<(String, String)> {
        vec![
            ("tools".to_owned(), "tasks-vault".to_owned()),
            ("broken".to_owned(), "gone".to_owned()),
        ]
    }

    fn engine<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<Arc<dyn Engine>, String>> {
        Box::pin(async move {
            if name == "tools" {
                Ok(Arc::clone(&self.target) as Arc<dyn Engine>)
            } else {
                Err("this vault cannot be read".to_owned())
            }
        })
    }
}

struct Rig {
    server: RunningServer,
    token: String,
    source: Log,
    target: Log,
    files: Files,
    uploads: PathBuf,
    // Last: the folder goes after the server.
    _dir: Scratch,
}

/// The screenshot of the entry in the vault `vault`.
fn shot(vault: &Path) -> PathBuf {
    vault
        .join("_list-temp")
        .join("20261203-130044-copy-paste")
        .join("assets")
        .join("screenshots")
        .join("shot.png")
}

/// The entry in its folder form, with a screenshot and a plain file.
fn entry_in(vault: &Path) -> Value {
    let folder = vault.join("_list-temp").join("20261203-130044-copy-paste");
    std::fs::create_dir_all(folder.join("assets").join("screenshots")).unwrap();
    std::fs::write(
        folder.join("20261203-130044-copy-paste.md"),
        "---\ntitle: x\n---\n",
    )
    .unwrap();
    std::fs::write(
        folder.join("assets").join("screenshots").join("shot.png"),
        b"PNG-BYTES",
    )
    .unwrap();
    std::fs::write(folder.join("assets").join("notes.txt"), b"some notes").unwrap();
    json!({
        "id": ENTRY,
        "slug": "20261203-130044-copy-paste",
        "title": "mdview: copy paste",
        "created": "2026-12-03T13:00:44Z",
        "rank": 3,
        "tags": ["idee"],
        "text": "What goes wrong.",
        "folder": true,
        "assets": ["assets/notes.txt", "assets/screenshots/shot.png"],
        "file": "_list-temp/20261203-130044-copy-paste/20261203-130044-copy-paste.md",
        "etag": ETAG,
    })
}

async fn rig(
    name: &str,
    source_fails: Option<&'static str>,
    target_fails: Option<&'static str>,
) -> Rig {
    rig_with(name, source_fails, target_fails, |e| e).await
}

async fn rig_with(
    name: &str,
    source_fails: Option<&'static str>,
    target_fails: Option<&'static str>,
    change: impl FnOnce(Value) -> Value,
) -> Rig {
    let dir = Scratch::new(&format!("across-{name}"));
    let vault = dir.to_path_buf();
    let entry = change(entry_in(&vault));
    let source_log: Log = Arc::default();
    let target_log: Log = Arc::default();
    let files = Arc::default();
    let source = Arc::new(Source {
        entry,
        vault: vault.clone(),
        log: Arc::clone(&source_log),
        fail: source_fails,
    });
    let target = Arc::new(Target {
        log: Arc::clone(&target_log),
        files: Arc::clone(&files),
        fail: target_fails,
    });
    let uploads = vault.join(".uploads");
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = start_with(
        ServerConfig {
            devices: None,
            addr: "127.0.0.1:0".parse().unwrap(),
            limits: Limits {
                snapshot_max_age: None,
                ..Limits::default()
            },
            clock: Arc::new(ManualClock::new()),
            pairing_ttl: Duration::from_secs(60),
            control_secret: control.clone(),
            instance: Secret::generate(CODE_BYTES).unwrap(),
            status: HubStatus {
                engine_ready: true,
                problem: None,
                capabilities: Vec::new(),
            },
            engine: Some(source as Arc<dyn Engine>),
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: Some(WatchConfig {
                vault: vault.clone(),
                refresh: RefreshOptions {
                    debounce: Duration::from_millis(100),
                    max_wait: Duration::from_secs(1),
                    interval: Duration::from_secs(300),
                },
            }),
        },
        Extras {
            upload_dir: Some(uploads.clone()),
            other_vaults: Some(Arc::new(Others { target })),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let token = pair(server.addr(), &control).await;
    Rig {
        server,
        token,
        source: source_log,
        target: target_log,
        files,
        uploads,
        _dir: dir,
    }
}

async fn pair(addr: SocketAddr, control: &Secret) -> String {
    let port = addr.port();
    let auth = format!("Bearer {}", control.to_hex());
    let reply = patient::request(
        port,
        "POST",
        "/api/control/pair",
        &[
            ("Content-Type", "application/json"),
            ("Authorization", &auth),
        ],
        "{}",
    )
    .await
    .unwrap();
    let code = serde_json::from_str::<Value>(&reply.body).unwrap()["code"]
        .as_str()
        .unwrap()
        .to_owned();
    let origin = format!("http://127.0.0.1:{port}");
    let reply = patient::request(
        port,
        "POST",
        "/auth/exchange",
        &[("Content-Type", "application/json"), ("Origin", &origin)],
        &format!(r#"{{"code":"{code}"}}"#),
    )
    .await
    .unwrap();
    serde_json::from_str::<Value>(&reply.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn send(r: &Rig, method: &str, path: &str, body: &str) -> (u16, Value) {
    let port = r.server.addr().port();
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{port}");
    let reply = patient::request(
        port,
        method,
        path,
        &[
            ("Content-Type", "application/json"),
            ("Origin", &origin),
            ("Authorization", &auth),
        ],
        body,
    )
    .await
    .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
    )
}

async fn promote(r: &Rig, vault: &str, area: &str, etag: &str) -> (u16, Value) {
    let body = json!({ "id": ENTRY, "if_match": etag, "vault": vault, "area": area }).to_string();
    send(r, "POST", "/api/tasks/promote_across", &body).await
}

/// The real (not dry) writes, by the name of the operation.
fn real(log: &Log) -> Vec<String> {
    log.lock()
        .unwrap()
        .iter()
        .filter(|(_, dry)| !dry)
        .map(|(op, _)| op["op"].as_str().unwrap_or_default().to_owned())
        .collect()
}

fn uploads_left(r: &Rig) -> usize {
    std::fs::read_dir(&r.uploads).map_or(0, Iterator::count)
}

#[tokio::test]
async fn the_task_is_made_in_the_other_vault_with_the_files_and_the_entry_stays_done_with_its_id() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("ok", None, None).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["task"], MADE);
    assert_eq!(doc["moved"], 2);
    assert_eq!(doc["vault"], "tools");

    // the task: the entry's title, text and tags, then each file under its name, in the folder of its kind
    assert_eq!(real(&r.target), ["new", "attach", "attach"]);
    let made = r.target.lock().unwrap()[1].0.clone();
    assert_eq!(made["area"], "tools");
    assert_eq!(made["title"], "mdview: copy paste");
    assert_eq!(made["body"], "What goes wrong.");
    assert_eq!(made["fields"]["tags"], json!(["idee"]));
    let files = r.files.lock().unwrap().clone();
    assert_eq!(
        files,
        vec![
            ("notes.txt".to_owned(), None, b"some notes".to_vec()),
            (
                "shot.png".to_owned(),
                Some("screenshot".to_owned()),
                b"PNG-BYTES".to_vec()
            ),
        ]
    );
    assert_eq!(uploads_left(&r), 0, "the copies on their way are gone");

    // the entry: deleted with its files only after the other vault had them, then made again, done, with the id
    assert_eq!(real(&r.source), ["entry_delete", "entry_add"]);
    let log = r.source.lock().unwrap().clone();
    let (delete, _) = log
        .iter()
        .find(|(o, d)| !d && o["op"] == "entry_delete")
        .unwrap();
    assert_eq!(delete["if_match"], ETAG);
    let (add, _) = log.iter().find(|(o, _)| o["op"] == "entry_add").unwrap();
    assert_eq!(add["id"], ENTRY);
    assert_eq!(add["list"], "_list-temp");
    assert_eq!(add["title"], "mdview: copy paste");
    assert_eq!(add["tags"], json!(["idee"]));
    assert_eq!(
        add["body"],
        "What goes wrong.\n\n→ `tools:tools/copy-paste`"
    );
    assert_eq!(add["fields"]["created"], "2026-12-03T13:00:44Z");
    assert_eq!(add["fields"]["rank"], 3);
    let done = add["fields"]["done"].as_str().unwrap();
    assert!(
        done.len() == 10 && done.as_bytes()[4] == b'-' && done.as_bytes()[7] == b'-',
        "{done}"
    );
}

#[tokio::test]
async fn the_choice_names_the_areas_of_every_other_vault_and_one_that_cannot_be_read() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("targets", None, None).await;
    let (status, doc) = send(&r, "GET", "/api/tasks/promote_targets", "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["vaults"][0],
        json!({ "name": "tools", "label": "tasks-vault", "areas": ["ALL", "tools"] })
    );
    assert_eq!(doc["vaults"][1]["name"], "broken");
    assert!(doc["vaults"][1]["areas"].is_null(), "{doc}");
    assert!(doc["vaults"][1]["error"].is_string(), "{doc}");
}

#[tokio::test]
async fn an_entry_that_changed_since_it_was_shown_is_left_alone() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("stale", None, None).await;
    let (status, doc) = promote(&r, "tools", "tools", "e-0").await;
    assert_eq!(status, 409, "{doc}");
    assert_eq!(doc["error"]["code"], "conflict");
    assert!(
        r.target.lock().unwrap().is_empty(),
        "nothing was asked of the other vault"
    );
    assert!(real(&r.source).is_empty());
}

#[tokio::test]
async fn an_area_the_other_vault_does_not_have_writes_nothing() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("area", None, None).await;
    let (status, doc) = promote(&r, "tools", "nowhere", ETAG).await;
    assert_eq!(status, 400, "{doc}");
    assert_eq!(doc["error"]["code"], "invalid_argument");
    assert!(real(&r.target).is_empty());
    assert!(real(&r.source).is_empty());
}

#[tokio::test]
async fn a_vault_that_is_not_one_of_the_others_is_refused() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("vault", None, None).await;
    for vault in ["main", "elsewhere"] {
        let (status, doc) = promote(&r, vault, "tools", ETAG).await;
        assert_eq!(status, 400, "{vault}: {doc}");
        assert_eq!(doc["error"]["code"], "unknown_vault");
    }
    assert!(r.source.lock().unwrap().is_empty());
}

#[tokio::test]
async fn an_attachment_the_other_vault_cannot_take_where_it_lies_writes_nothing() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig_with("deep", None, None, |mut e| {
        e["assets"] = json!(["assets/notes.txt", "assets/drafts/old.png"]);
        e
    })
    .await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 422, "{doc}");
    assert_eq!(doc["error"]["code"], "not_movable");
    assert!(r.target.lock().unwrap().is_empty());
    assert!(real(&r.source).is_empty());
}

#[tokio::test]
async fn an_attachment_that_is_not_there_writes_nothing() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig_with("missing", None, None, |mut e| {
        e["assets"] = json!(["assets/notes.txt", "assets/images/gone.png"]);
        e
    })
    .await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 422, "{doc}");
    assert_eq!(doc["error"]["code"], "not_movable");
    assert!(real(&r.target).is_empty());
}

#[tokio::test]
async fn when_the_task_cannot_be_made_nothing_is_written() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("new", None, Some("new")).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 502, "{doc}");
    assert_eq!(doc["error"]["code"], "io");
    assert_eq!(real(&r.target), ["new"]);
    assert!(real(&r.source).is_empty(), "the entry is as it was");
}

/// The real `task_delete` the other vault was asked for, with the version it was asked on.
fn taken_back(log: &Log) -> Vec<String> {
    log.lock()
        .unwrap()
        .iter()
        .filter(|(op, dry)| !dry && op["op"] == "task_delete")
        .map(|(op, _)| {
            assert_eq!(op["id"], MADE, "{op}");
            op["if_match"].as_str().unwrap_or_default().to_owned()
        })
        .collect()
}

#[tokio::test]
async fn when_a_file_cannot_be_attached_the_task_is_taken_back_and_the_entry_keeps_its_files() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("attach", None, Some("attach#2")).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 502, "{doc}");
    assert_eq!(doc["error"]["code"], "io");
    assert_eq!(real(&r.target), ["new", "attach", "attach", "task_delete"]);
    assert_eq!(
        taken_back(&r.target),
        ["v1"],
        "on the version the first attach left"
    );
    assert!(
        real(&r.source).is_empty(),
        "the entry and its files are as they were"
    );
    assert_eq!(uploads_left(&r), 0, "no copy is left on its way");
}

#[tokio::test]
async fn when_a_file_cannot_be_copied_on_its_way_the_task_is_taken_back() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("copy", None, None).await;
    // the upload folder cannot be made: a file lies where it would be
    std::fs::write(&r.uploads, b"in the way").unwrap();
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 502, "{doc}");
    assert_eq!(doc["error"]["code"], "io");
    assert_eq!(real(&r.target), ["new", "task_delete"]);
    assert_eq!(taken_back(&r.target), ["v0"], "on the version new named");
    assert!(real(&r.source).is_empty());
}

#[tokio::test]
async fn when_the_task_cannot_be_taken_back_it_stands_and_the_route_says_so() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("stands", None, Some("attach#2+task_delete")).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 500, "{doc}");
    assert_eq!(doc["error"]["code"], "partly_done");
    assert_eq!(doc["error"]["step"], "attach");
    assert_eq!(doc["error"]["task"], MADE);
    assert_eq!(doc["error"]["vault"], "tools");
    assert_eq!(doc["error"]["entry_gone"], false);
    let message = doc["error"]["message"].as_str().unwrap();
    assert!(message.contains("taking the task back failed"), "{message}");
    assert_eq!(real(&r.target), ["new", "attach", "attach", "task_delete"]);
    assert!(real(&r.source).is_empty());
}

#[tokio::test]
async fn when_the_entry_cannot_be_deleted_the_task_is_taken_back_and_the_entry_stays() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("delete", Some("entry_delete"), None).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 502, "{doc}");
    assert_eq!(doc["error"]["code"], "io");
    assert_eq!(real(&r.target), ["new", "attach", "attach", "task_delete"]);
    assert_eq!(
        taken_back(&r.target),
        ["v2"],
        "on the version the last attach left"
    );
    assert_eq!(real(&r.source), ["entry_delete"]);
}

#[tokio::test]
async fn when_the_delete_of_the_entry_stops_half_way_the_task_with_the_only_copy_stays() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("half", Some("entry_delete#half"), None).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 500, "{doc}");
    assert_eq!(doc["error"]["code"], "partly_done");
    assert_eq!(doc["error"]["step"], "entry_delete");
    assert_eq!(doc["error"]["task"], MADE);
    assert_eq!(doc["error"]["entry_gone"], false);
    let message = doc["error"]["message"].as_str().unwrap();
    assert!(message.contains("lost some of its files"), "{message}");
    assert_eq!(
        real(&r.target),
        ["new", "attach", "attach"],
        "the task holds the only copy of the screenshot: it is not taken back"
    );
    assert!(
        r.files
            .lock()
            .unwrap()
            .iter()
            .any(|(name, _, bytes)| name == "shot.png" && bytes == b"PNG-BYTES"),
        "the other vault has the screenshot"
    );
    assert_eq!(real(&r.source), ["entry_delete"]);
}

#[tokio::test]
async fn when_the_entry_cannot_be_made_again_the_route_says_it_is_gone_and_the_task_holds_it() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("add", Some("entry_add"), None).await;
    let (status, doc) = promote(&r, "tools", "tools", ETAG).await;
    assert_eq!(status, 500, "{doc}");
    assert_eq!(doc["error"]["step"], "entry_add");
    assert_eq!(doc["error"]["entry_gone"], true);
    assert_eq!(doc["error"]["task"], MADE);
    assert_eq!(
        real(&r.target),
        ["new", "attach", "attach"],
        "the task holds the entry now: it is not taken back"
    );
    assert_eq!(real(&r.source), ["entry_delete", "entry_add"]);
}

#[tokio::test]
async fn a_request_with_a_bad_id_or_an_unknown_field_is_refused_before_any_engine() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = rig("bad", None, None).await;
    for body in [
        json!({ "id": "tools/t1", "if_match": ETAG, "vault": "tools", "area": "tools" }),
        json!({ "id": "_list-temp/../x", "if_match": ETAG, "vault": "tools", "area": "tools" }),
        json!({ "id": ENTRY, "if_match": ETAG, "vault": "tools", "area": "_list-x" }),
        json!({ "id": ENTRY, "if_match": ETAG, "vault": "tools", "area": "tools", "path": "C:/x" }),
        json!({ "id": ENTRY, "if_match": ETAG, "vault": "tools", "area": "tools", "lang": "fr" }),
        json!({ "id": ENTRY, "vault": "tools", "area": "tools" }),
    ] {
        let (status, doc) = send(&r, "POST", "/api/tasks/promote_across", &body.to_string()).await;
        assert_eq!(status, 400, "{body}: {doc}");
    }
    assert!(r.source.lock().unwrap().is_empty());
    assert!(r.target.lock().unwrap().is_empty());
}
