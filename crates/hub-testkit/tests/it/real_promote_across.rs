//! An entry of a checklist made a task of another vault against the real engine, two copies of the fixture vault:
//! the operations the hub strings together (`new`, `attach` from the upload folder, `entry_delete`, `entry_add` with
//! its id and fields) are the engine's own, in the form it takes them. The scripted engines of `promote_across.rs` try
//! each failing step; this one shows the whole way on disk.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::{engine_env, settle};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::{Env, FileConfig, TasksSettings};
use tasks_hub::discovery::{discover, SetupProblem};
use tasks_hub::engine::{probe, Calls, CliEngine, Engine};
use tasks_hub::server::{start_with, BoxFuture, Extras, HubStatus, Limits, ServerConfig};

const SLUG: &str = "20261203-130044-copy-paste";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

/// The real engine over `vault`, or None when no engine is usable here (red when `TASKS_DESKTOP_REQUIRE_ENGINE` is set).
async fn engine(vault: &Path, home: &Path) -> Option<Arc<CliEngine>> {
    let env = Env::from_process();
    let file = FileConfig {
        vault: Some(vault.to_path_buf()),
        app: TasksSettings {
            extra_areas: ["ALL", "nvim-config"]
                .iter()
                .map(|s| (*s).to_owned())
                .collect(),
            ..TasksSettings::default()
        },
        ..FileConfig::default()
    };
    let setup = match discover(&file, &env).await {
        Ok(s) => s,
        Err(
            p @ (SetupProblem::NvimNotFound { .. }
            | SetupProblem::NvimTooOld { .. }
            | SetupProblem::NvimProbeFailed(_)
            | SetupProblem::EngineNotFound { .. }
            | SetupProblem::LibNotFound { .. }),
        ) => {
            assert!(
                std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
                "the engine is required but not usable: {p}"
            );
            eprintln!("skipped: {p}");
            return None;
        }
        Err(other) => panic!("{other}"),
    };
    let engine = CliEngine::new(tasks_hub::engine::cli_config_from_setup(
        &setup,
        engine_env(home),
    ));
    probe(&engine).await.expect("the engine answers hello");
    Some(Arc::new(engine))
}

/// The list `_list-temp` with one entry in its folder form: a screenshot and a plain file.
fn write_entry(vault: &Path) {
    let list = vault.join("_list-temp");
    std::fs::create_dir_all(&list).unwrap();
    std::fs::write(
        list.join("list.md"),
        "---\ntitle: TempList\ncreated: 2026-12-02T14:04:20Z\n---\n",
    )
    .unwrap();
    let folder = list.join(SLUG);
    std::fs::create_dir_all(folder.join("assets").join("screenshots")).unwrap();
    std::fs::write(
        folder.join(format!("{SLUG}.md")),
        "---\ntitle: mdview copy paste\ncreated: 2026-12-03T13:00:44Z\ntags: [idee]\n---\n\nWhat goes wrong.\n",
    )
    .unwrap();
    std::fs::write(
        folder.join("assets").join("screenshots").join("shot.png"),
        PNG,
    )
    .unwrap();
    std::fs::write(folder.join("assets").join("notes.txt"), "some notes").unwrap();
}

struct Other(Arc<dyn Engine>);

impl tasks_hub::crossvault::OtherVaults for Other {
    fn others(&self) -> Vec<(String, String)> {
        vec![("tools".to_owned(), "tasks-vault".to_owned())]
    }

    fn engine<'a>(&'a self, _name: &'a str) -> BoxFuture<'a, Result<Arc<dyn Engine>, String>> {
        Box::pin(async move { Ok(Arc::clone(&self.0)) })
    }
}

async fn entry_doc(engine: &dyn Engine) -> Value {
    let reply = engine
        .call(
            Calls::Checklist,
            Some(&json!({ "id": "_list-temp", "state": "all" })),
        )
        .await
        .unwrap();
    serde_json::from_str::<Value>(&reply.text).unwrap()["items"][0].clone()
}

/// A hub over `source` with `target` as the other vault, paired: the server (kept while it runs), its port, origin and
/// the session to send with.
async fn hub(
    source: &Arc<CliEngine>,
    target: &Arc<CliEngine>,
    source_vault: &Path,
    uploads: &Path,
) -> (tasks_hub::server::RunningServer, u16, String, String) {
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
            engine: Some(Arc::clone(source) as Arc<dyn Engine>),
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: Some(tasks_hub::server::WatchConfig {
                vault: source_vault.to_path_buf(),
                refresh: tasks_hub::store::RefreshOptions {
                    debounce: Duration::from_millis(100),
                    max_wait: Duration::from_secs(1),
                    interval: Duration::from_secs(300),
                },
            }),
        },
        Extras {
            upload_dir: Some(uploads.to_path_buf()),
            other_vaults: Some(Arc::new(Other(Arc::clone(target) as Arc<dyn Engine>))),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let port = server.addr().port();
    let origin = format!("http://127.0.0.1:{port}");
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
    let reply = patient::request(
        port,
        "POST",
        "/auth/exchange",
        &[("Content-Type", "application/json"), ("Origin", &origin)],
        &format!(r#"{{"code":"{code}"}}"#),
    )
    .await
    .unwrap();
    let token = serde_json::from_str::<Value>(&reply.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();
    let session = format!("Bearer {token}");

    (server, port, origin, session)
}

#[tokio::test]
async fn the_entry_becomes_a_task_of_the_other_vault_with_its_files_and_stays_done_with_its_id() {
    let dir = Scratch::new("real-across");
    let source_vault = dir.join("source");
    let target_vault = dir.join("target");
    copy_dir(&fixture(), &source_vault);
    copy_dir(&fixture(), &target_vault);
    write_entry(&source_vault);
    let Some(source) = engine(&source_vault, &dir.join("home-source")).await else {
        return;
    };
    let Some(target) = engine(&target_vault, &dir.join("home-target")).await else {
        return;
    };
    let entry = entry_doc(source.as_ref()).await;
    assert_eq!(entry["id"], format!("_list-temp/{SLUG}"), "{entry}");
    let etag = entry["etag"].as_str().unwrap().to_owned();

    let (server, port, origin, session) =
        hub(&source, &target, &source_vault, &dir.join("uploads")).await;

    let targets = patient::request(
        port,
        "GET",
        "/api/tasks/promote_targets",
        &[("Authorization", &session)],
        "",
    )
    .await
    .unwrap();
    let targets: Value = serde_json::from_str(&targets.body).unwrap();
    let areas = targets["vaults"][0]["areas"].as_array().unwrap();
    assert!(areas.contains(&json!("lib.nvim")), "{targets}");

    let body = json!({ "id": format!("_list-temp/{SLUG}"), "if_match": etag, "vault": "tools", "area": "lib.nvim" });
    let reply = patient::request(
        port,
        "POST",
        "/api/tasks/promote_across",
        &[
            ("Authorization", &session),
            ("Origin", &origin),
            ("Content-Type", "application/json"),
        ],
        &body.to_string(),
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 200, "{}", reply.body);
    let done: Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(done["moved"], 2, "{done}");
    let task = done["task"].as_str().unwrap().to_owned();
    assert!(task.starts_with("lib.nvim/"), "{task}");

    // the task in the other vault: title, text, tag and both files, each in its folder
    let reply = target
        .call(Calls::Task, Some(&json!({ "id": task })))
        .await
        .unwrap();
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    let text = doc.to_string();
    assert!(text.contains("mdview copy paste"), "{doc}");
    assert!(text.contains("What goes wrong."), "{doc}");
    assert!(text.contains("idee"), "{doc}");
    let slug = task.split_once('/').unwrap().1;
    let folder = target_vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(slug);
    assert_eq!(
        std::fs::read(folder.join("assets").join("screenshots").join("shot.png")).unwrap(),
        PNG
    );
    assert_eq!(
        std::fs::read_to_string(folder.join("assets").join("notes.txt")).unwrap(),
        "some notes"
    );

    // the entry: still in its list under its id, done, with the id of the task, without its files
    let after = entry_doc(source.as_ref()).await;
    assert_eq!(after["id"], format!("_list-temp/{SLUG}"), "{after}");
    assert_eq!(after["title"], "mdview copy paste");
    assert_eq!(after["created"], "2026-12-03T13:00:44Z");
    assert_eq!(after["tags"], json!(["idee"]));
    assert!(after["done"].is_string(), "{after}");
    assert_eq!(
        after["text"],
        format!("What goes wrong.\n\n→ `tools:{task}`"),
        "{after}"
    );
    assert!(after["assets"].is_null(), "{after}");
    assert!(
        !source_vault.join("_list-temp").join(SLUG).exists(),
        "the folder of the entry with its files is gone"
    );
    let left = std::fs::read_dir(dir.join("uploads")).map_or(0, Iterator::count);
    assert_eq!(left, 0, "no copy is left in the upload folder");
    drop(server);
    settle(&source).await;
    settle(&target).await;
}

#[tokio::test]
async fn a_task_made_before_a_later_step_failed_is_taken_back_by_the_engine_of_the_other_vault() {
    let dir = Scratch::new("real-across-back");
    let source_vault = dir.join("source");
    let target_vault = dir.join("target");
    copy_dir(&fixture(), &source_vault);
    copy_dir(&fixture(), &target_vault);
    write_entry(&source_vault);
    let Some(source) = engine(&source_vault, &dir.join("home-source")).await else {
        return;
    };
    let Some(target) = engine(&target_vault, &dir.join("home-target")).await else {
        return;
    };
    let etag = entry_doc(source.as_ref()).await["etag"]
        .as_str()
        .unwrap()
        .to_owned();
    // the upload folder cannot be made (a file lies where it would be): the first copy on its way fails after `new`
    let uploads = dir.join("uploads");
    std::fs::write(&uploads, b"in the way").unwrap();
    let tasks = target_vault.join("lib.nvim").join("ROADMAP").join("tasks");
    let before = std::fs::read_dir(&tasks).map_or(0, Iterator::count);
    let (server, port, origin, session) = hub(&source, &target, &source_vault, &uploads).await;

    let body = json!({ "id": format!("_list-temp/{SLUG}"), "if_match": etag, "vault": "tools", "area": "lib.nvim" });
    let reply = patient::request(
        port,
        "POST",
        "/api/tasks/promote_across",
        &[
            ("Authorization", &session),
            ("Origin", &origin),
            ("Content-Type", "application/json"),
        ],
        &body.to_string(),
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 502, "{}", reply.body);
    let doc: Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(doc["error"]["code"], "io", "{doc}");
    assert!(
        doc["error"]["message"]
            .as_str()
            .unwrap()
            .contains("taken back"),
        "{doc}"
    );

    // the other vault: no task left behind; the entry: as it was, with its files
    let after = std::fs::read_dir(&tasks).map_or(0, Iterator::count);
    assert_eq!(after, before, "the task made was deleted again");
    let entry = entry_doc(source.as_ref()).await;
    assert_eq!(entry["etag"], etag.as_str(), "{entry}");
    assert!(source_vault
        .join("_list-temp")
        .join(SLUG)
        .join("assets")
        .join("notes.txt")
        .is_file());
    drop(server);
    settle(&source).await;
    settle(&target).await;
}

/// The real engine deletes an entry file by file, its text last: with the text held open by another program (no share
/// for delete, as an editor or a virus scanner holds it) the delete stops after the attachments are gone. The task in
/// the other vault then holds the only copy of them, and it stays.
#[cfg(windows)]
#[tokio::test]
async fn a_delete_of_the_entry_that_stops_half_way_leaves_the_task_with_the_only_copy() {
    use std::os::windows::fs::OpenOptionsExt;
    const FILE_SHARE_READ: u32 = 1;

    let dir = Scratch::new("real-across-half");
    let source_vault = dir.join("source");
    let target_vault = dir.join("target");
    copy_dir(&fixture(), &source_vault);
    copy_dir(&fixture(), &target_vault);
    write_entry(&source_vault);
    let Some(source) = engine(&source_vault, &dir.join("home-source")).await else {
        return;
    };
    let Some(target) = engine(&target_vault, &dir.join("home-target")).await else {
        return;
    };
    let etag = entry_doc(source.as_ref()).await["etag"]
        .as_str()
        .unwrap()
        .to_owned();
    let folder = source_vault.join("_list-temp").join(SLUG);
    let held = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(folder.join(format!("{SLUG}.md")))
        .unwrap();
    let (server, port, origin, session) =
        hub(&source, &target, &source_vault, &dir.join("uploads")).await;

    let body = json!({ "id": format!("_list-temp/{SLUG}"), "if_match": etag, "vault": "tools", "area": "lib.nvim" });
    let reply = patient::request(
        port,
        "POST",
        "/api/tasks/promote_across",
        &[
            ("Authorization", &session),
            ("Origin", &origin),
            ("Content-Type", "application/json"),
        ],
        &body.to_string(),
    )
    .await
    .unwrap();
    drop(held);
    assert_eq!(reply.status, 500, "{}", reply.body);
    let doc: Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(doc["error"]["code"], "partly_done", "{doc}");
    assert_eq!(doc["error"]["step"], "entry_delete", "{doc}");
    assert_eq!(doc["error"]["entry_gone"], false, "{doc}");
    let task = doc["error"]["task"].as_str().unwrap().to_owned();

    // the entry lost its files (the text stays); the task in the other vault has them all
    assert!(folder.join(format!("{SLUG}.md")).is_file());
    assert!(!folder.join("assets").join("notes.txt").exists(), "{doc}");
    let slug = task.split_once('/').unwrap().1;
    let kept = target_vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(slug)
        .join("assets");
    assert_eq!(
        std::fs::read(kept.join("screenshots").join("shot.png")).unwrap(),
        PNG
    );
    assert_eq!(
        std::fs::read_to_string(kept.join("notes.txt")).unwrap(),
        "some notes"
    );
    drop(server);
    settle(&source).await;
    settle(&target).await;
}

/// Shown as ignored elsewhere, with the reason, instead of missing from the list.
#[cfg(not(windows))]
#[test]
#[ignore = "n/a: only Windows lets an open file refuse its delete"]
fn a_delete_of_the_entry_that_stops_half_way_leaves_the_task_with_the_only_copy() {}
