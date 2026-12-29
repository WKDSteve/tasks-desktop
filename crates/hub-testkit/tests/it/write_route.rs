//! The write route: the form is checked at the door, the engine does the
//! work, a write is followed by a scan (in the background: the next read waits
//! for it, the answer does not), and a dry run is none.

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::Value;
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::Env;
use tasks_hub::engine::{CliEngine, CliEngineConfig, Engine};
use tasks_hub::server::{
    start_with, Extras, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig,
};
use tasks_hub::store::RefreshOptions;

/// The tests of this file run one after the other. Each starts a hub (and an engine, real or fake) of its own and waits
/// a bounded time for an answer or an event; side by side they took the time from each other and failed now and then
/// on the runner, also before any change of the code they test (`tasks-desktop/write-route-tests-flackern-auf-dem-
/// runner-the-hub-did-not-an`). What is asked and the bounds stay as they are.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Rig {
    server: RunningServer,
    vault: PathBuf,
    token: String,
    // Last: the folder is removed after the server, which has the vault open.
    _dir: Scratch,
}

async fn rig(name: &str) -> Rig {
    rig_with(name, Limits::default()).await
}

async fn rig_with(name: &str, limits: Limits) -> Rig {
    rig_full(name, limits, Vec::new()).await
}

/// A rig whose settings name `attach_dirs`.
async fn rig_full(name: &str, limits: Limits, attach_dirs: Vec<PathBuf>) -> Rig {
    rig_sized(name, limits, attach_dirs, None).await
}

/// A rig whose settings also set the largest upload (`upload_max_mb`, here in bytes).
async fn rig_sized(
    name: &str,
    limits: Limits,
    attach_dirs: Vec<PathBuf>,
    upload_max_bytes: Option<u64>,
) -> Rig {
    let dir = Scratch::new(&format!("write-{name}"));
    let vault = dir.to_path_buf();
    std::fs::create_dir_all(vault.join("alpha.nvim").join("ROADMAP").join("tasks")).unwrap();
    std::fs::write(vault.join(".fake-n"), "2").unwrap();
    let engine: Arc<dyn Engine> = Arc::new(CliEngine::new(CliEngineConfig {
        dialect: tasks_hub::engine::DIALECT,
        nvim: PathBuf::from(env!("CARGO_BIN_EXE_fake-nvim")),
        script: vault.join("scripts").join("tasks.lua"),
        vault: vault.clone(),
        lib_dir: None,
        extra_areas: vec![],
        env: Env::from_process(),
        timeout: Duration::from_secs(10),
        max_queue: 16,
        max_reply_bytes: 4 * 1024 * 1024,
    }));
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = start_with(
        ServerConfig {
            devices: None,
            addr: "127.0.0.1:0".parse().unwrap(),
            limits: Limits {
                snapshot_max_age: None,
                ..limits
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
            engine: Some(engine),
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
            login: None,
            keep_running: None,
            reading: None,
            cloud: None,
            attach_dirs,
            upload_dir: Some(vault.join(".uploads")),
            upload_max_bytes,
            snapshot_root: None,
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let addr: SocketAddr = server.addr();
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
    let token = serde_json::from_str::<Value>(&reply.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();
    Rig {
        server,
        vault,
        token,
        _dir: dir,
    }
}

async fn post(r: &Rig, path: &str, body: &str, content_type: &str, session: bool) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let mut headers: Vec<(&str, &str)> = vec![("Content-Type", content_type), ("Origin", &origin)];
    if session {
        headers.push(("Authorization", &auth));
    }
    let reply = patient::request(r.server.addr().port(), "POST", path, &headers, body)
        .await
        .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
    )
}

async fn get(r: &Rig, path: &str) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let reply = patient::request(
        r.server.addr().port(),
        "GET",
        path,
        &[("Authorization", &auth)],
        "",
    )
    .await
    .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
    )
}

const JSON: &str = "application/json";

#[tokio::test]
async fn a_write_goes_through_and_the_next_read_is_the_new_state() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("write").await;
    let (_, before) = get(&r, "/api/tasks/snapshot").await;

    let body = r#"{"client_op_id":"c-1","ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"}}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.result");
    assert_eq!(doc["client_op_id"], "c-1");
    assert_eq!(doc["results"][0]["outcome"], "changed");

    // The scan after the write: the very next read is the new state.
    let (_, after) = get(&r, "/api/tasks/snapshot").await;
    assert_ne!(
        before["rev"], after["rev"],
        "the hub answered from the old state"
    );
}

/// The answer of a write is the engine's: it does not wait for the scan after it (a scan of a large vault takes
/// seconds), and the read after it still is the new state (it waits for that scan).
#[tokio::test]
async fn a_write_answers_before_the_scan_and_the_next_read_waits_for_it() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("write-soon").await;
    let (_, before) = get(&r, "/api/tasks/snapshot").await;
    // From now on every scan takes this long; the write itself does not scan.
    std::fs::write(r.vault.join(".fake-snapshot-ms"), "4000").unwrap();
    let body = r#"{"client_op_id":"c-soon","ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"}}]}"#;
    let asked = std::time::Instant::now();
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    let answered = asked.elapsed();
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["results"][0]["outcome"], "changed");
    assert!(
        answered < Duration::from_millis(3500),
        "the answer waited for the scan: {answered:?}"
    );
    let (_, after) = get(&r, "/api/tasks/snapshot").await;
    std::fs::remove_file(r.vault.join(".fake-snapshot-ms")).unwrap();
    assert_ne!(
        before["rev"], after["rev"],
        "the read after the write was the old state"
    );
}

#[tokio::test]
async fn a_write_refused_as_a_conflict_makes_the_next_read_the_vault_again() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("conflict").await;
    let (_, before) = get(&r, "/api/tasks/snapshot").await;
    // The file is changed outside (an editor) and the engine refuses the write on the version read: the hub's
    // snapshot is the old one until the watcher scans, so the page would read the old version and be refused again.
    std::fs::write(r.vault.join(".fake-n"), "3").unwrap();
    std::fs::write(r.vault.join(".fake-ops-conflict"), "").unwrap();
    let body = r#"{"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"},"if_match":"sha256:old"}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["results"][0]["error"]["code"], "conflict", "{doc}");
    let (_, after) = get(&r, "/api/tasks/snapshot").await;
    assert_ne!(
        before["rev"], after["rev"],
        "the hub answered a conflict from the old state"
    );
}

#[tokio::test]
async fn the_newest_screenshot_is_taken_only_from_the_folders_of_the_settings() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // None set: latest is refused at the door, the engine is not asked (nothing reaches it, nothing is written).
    let r = rig("attach-none").await;
    let latest = r#"{"ops":[{"op":"attach","id":"alpha.nvim/t1","from":"latest"}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", latest, JSON, true).await;
    assert_eq!(status, 400, "{doc}");
    assert_eq!(doc["error"]["code"], "attach_no_folders", "{doc}");
    assert!(!r.vault.join(".fake-attach-dirs").exists());
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-n")).unwrap(),
        "2"
    );
    // The clipboard needs no folder.
    let clip = r#"{"ops":[{"op":"attach","id":"alpha.nvim/t1","from":"clipboard"}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", clip, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    assert!(
        !r.vault.join(".fake-attach-dirs").exists(),
        "no folder goes with the clipboard"
    );

    // Set: the request reaches the engine with exactly those folders.
    let shots_dir = Scratch::new("shots");
    let shots = shots_dir.to_path_buf();
    let r = rig_full("attach-set", Limits::default(), vec![shots.clone()]).await;
    let (status, doc) = post(&r, "/api/tasks/ops", latest, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    let sent: Value =
        serde_json::from_str(&std::fs::read_to_string(r.vault.join(".fake-attach-dirs")).unwrap())
            .unwrap();
    assert_eq!(sent, serde_json::json!([shots.to_string_lossy()]));
}

#[tokio::test]
async fn a_dry_run_changes_and_scans_nothing() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("dry").await;
    let (_, before) = get(&r, "/api/tasks/snapshot").await;
    let calls_before = std::fs::read_to_string(r.vault.join(".fake-calls"))
        .unwrap_or_default()
        .lines()
        .count();
    let body =
        r#"{"dry_run":true,"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"}}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["dry_run"], true);
    assert_eq!(doc["results"][0]["outcome"], "would_change");
    let (_, after) = get(&r, "/api/tasks/snapshot").await;
    assert_eq!(before["rev"], after["rev"]);
    let calls_after = std::fs::read_to_string(r.vault.join(".fake-calls"))
        .unwrap_or_default()
        .lines()
        .count();
    assert_eq!(calls_before, calls_after, "a dry run made the hub scan");
}

#[tokio::test]
async fn a_dry_run_costs_the_writes_nothing() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The pairing of the rig takes two of the mutations: two writes are left.
    let r = rig_with(
        "dry-free",
        Limits {
            post_max: 4,
            ops_max: 100,
            ..Limits::default()
        },
    )
    .await;
    let dry =
        r#"{"dry_run":true,"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"}}]}"#;
    let write = r#"{"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"}}]}"#;
    for _ in 0..10 {
        assert_eq!(post(&r, "/api/tasks/ops", dry, JSON, true).await.0, 200);
    }
    for _ in 0..2 {
        assert_eq!(post(&r, "/api/tasks/ops", write, JSON, true).await.0, 200);
    }
    let (status, doc) = post(&r, "/api/tasks/ops", write, JSON, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (429, Some("rate_limited"))
    );
    // A request that is none is a write, too.
    assert_eq!(post(&r, "/api/tasks/ops", "{}", JSON, true).await.0, 429);
    // The dry runs are still free of the limit of the writes.
    assert_eq!(post(&r, "/api/tasks/ops", dry, JSON, true).await.0, 200);
}

#[tokio::test]
async fn the_ops_route_has_a_limit_of_its_own_in_the_guard_before_the_credential() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // Everything sent to `ops`, dry runs included, counts: three, then the limit. The pairing of the
    // rig went to other routes and did not count here.
    let r = rig_with(
        "ops-limit",
        Limits {
            ops_max: 3,
            ..Limits::default()
        },
    )
    .await;
    let dry =
        r#"{"dry_run":true,"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"}}]}"#;
    // Without a session: the limit comes before the credential (rule SRV-02), so it counts them too.
    assert_eq!(post(&r, "/api/tasks/ops", dry, JSON, false).await.0, 401);
    for _ in 0..2 {
        assert_eq!(post(&r, "/api/tasks/ops", dry, JSON, true).await.0, 200);
    }
    let (status, doc) = post(&r, "/api/tasks/ops", dry, JSON, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (429, Some("rate_limited"))
    );
    assert_eq!(post(&r, "/api/tasks/ops", dry, JSON, false).await.0, 429);
}

#[tokio::test]
async fn a_plan_may_be_asked_for_and_an_unknown_operation_is_not() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("plan").await;
    let body = r#"{"dry_run":true,"ops":[{"op":"plan_new","area":"alpha.nvim","title":"A plan"}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    assert_eq!(status, 200, "the door refused plan_new: {doc}");
    // The ones that change the text of a task are let through as well (the engine judges them).
    for body in [
        r#"{"dry_run":true,"ops":[{"op":"tick_step","id":"alpha.nvim/t1","n":1}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"answer","id":"alpha.nvim/t1","question":"q1","option":1}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"append_note","id":"alpha.nvim/t1","text":"a note"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"reopen","id":"alpha.nvim/t1"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"set_body","id":"alpha.nvim/t1","body":"text"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"view_save","area":"alpha.nvim","view":{"title":"A view","display":"list","group_by":"status"}}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"view_delete","id":"alpha.nvim/a-view"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"attach","id":"alpha.nvim/t1","from":"clipboard"}]}"#,
        // The project level: a project file, and the frontmatter of a plan or project file.
        r#"{"dry_run":true,"ops":[{"op":"project_new","area":"alpha.nvim","title":"A project"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"plan_set","id":"alpha.nvim/p","patch":{"phase":null}}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"project_set","id":"alpha.nvim/p","patch":{"status":"doing"}}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"plan_close","id":"alpha.nvim/p"}]}"#,
        // The head of a learning path, and a project made from the learning template.
        r#"{"dry_run":true,"ops":[{"op":"path_set","id":"alpha.nvim/p","patch":{"status":"doing"}}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"project_new","area":"alpha.nvim","title":"A curriculum","template":"learning"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"project_close","id":"alpha.nvim/p"}]}"#,
        // A milestone made, and its members and state changed.
        r#"{"dry_run":true,"ops":[{"op":"milestone_new","area":"alpha.nvim","title":"A milestone"}]}"#,
        r#"{"dry_run":true,"ops":[{"op":"milestone_set","id":"alpha.nvim/m","patch":{"includes":["alpha.nvim/t1"]}}]}"#,
        // The chapters of a recording of an item (capability `chapters`): the engine checks them and the version read.
        r#"{"dry_run":true,"ops":[{"op":"chapters_set","id":"alpha.nvim/t1","asset":"assets/videos/a.webm","chapters":{"list":[{"start_ms":0,"title":"Intro"}]},"if_match":"sha256:00000000000000c1"}]}"#,
    ] {
        let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
        assert_eq!(status, 200, "the door refused {body}: {doc}");
    }
    // An operation the door does not know is still refused.
    let unknown = r#"{"ops":[{"op":"plan_delete","id":"alpha.nvim/p"}]}"#;
    let (status, _) = post(&r, "/api/tasks/ops", unknown, JSON, true).await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn a_request_that_is_plainly_not_one_is_refused_at_the_door() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("form").await;
    let many: String = (0..101)
        .map(|i| format!(r#"{{"op":"set","id":"alpha.nvim/t{i}","patch":{{}}}}"#))
        .collect::<Vec<_>>()
        .join(",");
    let too_many = format!(r#"{{"ops":[{many}]}}"#);
    let cases: Vec<(&str, String)> = vec![
        ("not json", "{not json".to_owned()),
        ("a list", "[]".to_owned()),
        ("no ops", "{}".to_owned()),
        ("empty ops", r#"{"ops":[]}"#.to_owned()),
        ("ops not a list", r#"{"ops":{}}"#.to_owned()),
        (
            "unknown field",
            r#"{"ops":[{"op":"set"}],"x":1}"#.to_owned(),
        ),
        (
            "unknown op",
            r#"{"ops":[{"op":"rm","id":"a/b"}]}"#.to_owned(),
        ),
        (
            "two attach",
            r#"{"ops":[{"op":"attach","id":"a/b","from":"clipboard"},{"op":"attach","id":"a/c","from":"clipboard"}]}"#.to_owned(),
        ),
        (
            "folders from the page",
            r#"{"attach_dirs":["C:/Users"],"ops":[{"op":"attach","id":"a/b","from":"latest"}]}"#.to_owned(),
        ),
        ("op missing", r#"{"ops":[{"id":"a/b"}]}"#.to_owned()),
        (
            "a bad op id",
            r#"{"client_op_id":"a b","ops":[{"op":"set"}]}"#.to_owned(),
        ),
        (
            "dry_run text",
            r#"{"dry_run":"yes","ops":[{"op":"set"}]}"#.to_owned(),
        ),
        ("more than 100", too_many),
    ];
    for (name, body) in cases {
        let (status, doc) = post(&r, "/api/tasks/ops", &body, JSON, true).await;
        assert_eq!(status, 400, "{name}: {doc}");
        assert_eq!(doc["error"]["code"], "bad_request", "{name}");
    }
    // Nothing of that reached the engine.
    assert!(
        !r.vault.join(".fake-n").exists()
            || std::fs::read_to_string(r.vault.join(".fake-n")).unwrap() == "2"
    );
}

#[tokio::test]
async fn a_write_needs_a_session_and_json() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("door").await;
    let body = r#"{"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"prio":1}}]}"#;
    let (status, _) = post(&r, "/api/tasks/ops", body, JSON, false).await;
    assert_eq!(status, 401);
    let (status, _) = post(&r, "/api/tasks/ops", body, "text/plain", true).await;
    assert_eq!(status, 415);
    // A read is not a write: the route takes no GET with a body of its own.
    let (status, _) = get(&r, "/api/tasks/ops").await;
    assert_eq!(status, 405);
    // The vault stayed as it was.
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-n")).unwrap(),
        "2"
    );
}

#[tokio::test]
async fn the_preview_of_finishing_a_task_is_read_only_and_checks_the_id() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("preview").await;
    let (status, doc) = get(&r, "/api/tasks/done_preview?id=alpha.nvim/t1").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.donepreview");
    assert_eq!(doc["confirm"], "confirm-fake");
    let (status, doc) = get(&r, "/api/tasks/done_preview?id=alpha.nvim/t1&by=ui:me@pc").await;
    assert_eq!(status, 200, "a name of a claim: {doc}");
    let asked = std::fs::read_to_string(r.vault.join(".fake-calls-done_preview")).unwrap();
    let asked: Vec<_> = asked.lines().collect();
    assert_eq!(
        asked,
        [
            r#"done_preview {"id":"alpha.nvim/t1"}"#,
            r#"done_preview {"by":"ui:me@pc","id":"alpha.nvim/t1"}"#,
        ]
    );
    for bad in [
        "",
        "?id=",
        "?id=../x",
        "?id=a",
        "?id=a/b/c",
        "?x=1",
        "?by=me",
        "?id=alpha.nvim/t1&by=",
        "?id=alpha.nvim/t1&by=a%20b",
        "?id=alpha.nvim/t1&by=a&by=b",
    ] {
        let (status, _) = get(&r, &format!("/api/tasks/done_preview{bad}")).await;
        assert_eq!(status, 400, "{bad:?}");
    }
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-n")).unwrap(),
        "2"
    );
}

#[tokio::test]
async fn the_estimate_route_refuses_what_is_plainly_not_a_question_and_asks_the_engine_otherwise() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("estimate").await;
    let many: String = (0..1001)
        .map(|i| format!(r#""alpha.nvim/t{i}""#))
        .collect::<Vec<_>>()
        .join(",");
    let cases: Vec<(&str, String)> = vec![
        ("not json", "{not json".to_owned()),
        ("a list", "[]".to_owned()),
        ("unknown field", r#"{"colour":1}"#.to_owned()),
        ("ids not a list", r#"{"ids":"alpha.nvim/t1"}"#.to_owned()),
        ("a bad id", r#"{"ids":["not an id"]}"#.to_owned()),
        ("an id that is no text", r#"{"ids":[1]}"#.to_owned()),
        ("too many ids", format!(r#"{{"ids":[{many}]}}"#)),
        ("assume not a list", r#"{"assume":{}}"#.to_owned()),
        ("assume entry not an object", r#"{"assume":[1]}"#.to_owned()),
        (
            "assume without an id",
            r#"{"assume":[{"value":3}]}"#.to_owned(),
        ),
        (
            "assume with an unknown field",
            r#"{"assume":[{"id":"alpha.nvim/t1","colour":"red"}]}"#.to_owned(),
        ),
        (
            "an effort that is no short word",
            r#"{"assume":[{"id":"alpha.nvim/t1","effort":"a very long word indeed"}]}"#.to_owned(),
        ),
        (
            "a value that is no whole number",
            r#"{"assume":[{"id":"alpha.nvim/t1","value":2.5}]}"#.to_owned(),
        ),
    ];
    for (name, body) in cases {
        let (status, doc) = post(&r, "/api/tasks/estimate", &body, JSON, true).await;
        assert_eq!(status, 400, "{name}: {doc}");
        assert_eq!(doc["error"]["code"], "bad_request", "{name}");
    }
    // A question the form allows goes to the engine and its document comes back as it is.
    let body =
        r#"{"ids":["alpha.nvim/t1"],"assume":[{"id":"alpha.nvim/t1","effort":"M","value":4}]}"#;
    let (status, doc) = post(&r, "/api/tasks/estimate", body, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.estimate");
    // It needs a session and JSON, like every route that takes a body, and a GET is no question.
    assert_eq!(
        post(&r, "/api/tasks/estimate", body, JSON, false).await.0,
        401
    );
    assert_eq!(
        post(&r, "/api/tasks/estimate", body, "text/plain", true)
            .await
            .0,
        415
    );
    assert_eq!(get(&r, "/api/tasks/estimate").await.0, 405);
}

#[tokio::test]
async fn a_question_of_estimate_costs_the_writes_nothing() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("estimate-limit").await;
    // More questions than the strict limit of the writes (60 in the window) are answered ...
    for i in 0..80 {
        let (status, doc) = post(&r, "/api/tasks/estimate", "{}", JSON, true).await;
        assert_eq!(status, 200, "question {i}: {doc}");
    }
    // ... and a write still goes through.
    let body = r#"{"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"prio":1}}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
}

#[tokio::test]
async fn the_graph_of_a_task_is_a_read_that_checks_the_id_and_the_direction() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("plan-for").await;
    for direction in ["", "&direction=needs", "&direction=unlocks"] {
        let (status, doc) = get(
            &r,
            &format!("/api/tasks/plan_for?id=alpha.nvim/t1{direction}"),
        )
        .await;
        assert_eq!(status, 200, "{direction}: {doc}");
        assert_eq!(doc["kind"], "tasks.planfor");
    }
    for bad in [
        "",
        "?id=",
        "?id=../x",
        "?id=a",
        "?id=a/b/c",
        "?x=1",
        "?id=alpha.nvim/t1&direction=sideways",
        "?id=alpha.nvim/t1&direction=",
        "?id=alpha.nvim/t1&colour=red",
    ] {
        let (status, _) = get(&r, &format!("/api/tasks/plan_for{bad}")).await;
        assert_eq!(status, 400, "{bad:?}");
    }
    // A read: it has no POST, and nothing was written.
    assert_eq!(
        post(&r, "/api/tasks/plan_for", "{}", JSON, true).await.0,
        405
    );
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-n")).unwrap(),
        "2"
    );
}

/// Ask for the state of the check job until it is no longer running (or fail after a few seconds).
async fn check_until_over(r: &Rig) -> Value {
    for _ in 0..100 {
        let (status, doc) = get(r, "/api/tasks/check").await;
        assert_eq!(status, 200, "{doc}");
        if doc["job"]["state"] != "running" {
            return doc;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("the check job never ended");
}

#[tokio::test]
async fn the_check_is_a_job_that_answers_at_once_and_runs_one_at_a_time() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("check-job").await;
    // Nothing has run yet.
    let (status, doc) = get(&r, "/api/tasks/check").await;
    assert_eq!((status, doc["job"]["state"].as_str()), (200, Some("idle")));
    // A slow check: the start answers at once, a second start is told the same job.
    std::fs::write(r.vault.join(".fake-check-ms"), "600").unwrap();
    let (status, first) = post(&r, "/api/tasks/check", r#"{"stale":"refs"}"#, JSON, true).await;
    assert_eq!(status, 200, "{first}");
    assert_eq!(first["job"]["state"], "running");
    let id = first["job"]["id"].clone();
    let (_, again) = post(&r, "/api/tasks/check", "{}", JSON, true).await;
    assert_eq!(again["job"]["id"], id, "one job at a time");
    // Reads go on while it runs.
    let (status, _) = get(&r, "/api/tasks/snapshot").await;
    assert_eq!(status, 200);
    let over = check_until_over(&r).await;
    assert_eq!(over["job"]["state"], "done", "{over}");
    assert_eq!(over["job"]["id"], id);
    assert_eq!(over["job"]["result"]["kind"], "tasks.check");
    // The next start is a new job.
    std::fs::remove_file(r.vault.join(".fake-check-ms")).unwrap();
    let (_, next) = post(&r, "/api/tasks/check", "{}", JSON, true).await;
    assert_ne!(next["job"]["id"], id);
}

#[tokio::test]
async fn a_check_that_fails_says_so_in_words_that_hold_no_path() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("check-fail").await;
    std::fs::write(r.vault.join(".fake-check-fail"), "").unwrap();
    let (status, _) = post(&r, "/api/tasks/check", "{}", JSON, true).await;
    assert_eq!(status, 200);
    let over = check_until_over(&r).await;
    assert_eq!(over["job"]["state"], "failed", "{over}");
    assert_eq!(over["job"]["error"]["code"], "engine_failed");
    let text = over.to_string();
    let vault = r.vault.to_string_lossy().replace('\\', "/");
    // A path is told with doubled backslashes in JSON: look for both spellings.
    assert!(
        !text.replace("\\\\", "/").contains(&vault),
        "no path: {text}"
    );
    assert!(
        !text.contains("fake-nvim check failed"),
        "no stderr: {text}"
    );
}

#[tokio::test]
async fn the_check_start_refuses_what_is_not_a_question_and_the_state_takes_no_query() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("check-door").await;
    let cases = [
        ("not json", "{not json"),
        ("a list", "[]"),
        ("unknown field", r#"{"colour":1}"#),
        ("stale all", r#"{"stale":"all"}"#),
        ("stale not text", r#"{"stale":1}"#),
        ("a bad area", r#"{"area":"../x"}"#),
        ("an area that is no text", r#"{"area":1}"#),
    ];
    for (name, body) in cases {
        let (status, doc) = post(&r, "/api/tasks/check", body, JSON, true).await;
        assert_eq!(status, 400, "{name}: {doc}");
    }
    assert_eq!(get(&r, "/api/tasks/check?x=1").await.0, 400);
    // It needs a session and JSON like every route with a body.
    assert_eq!(post(&r, "/api/tasks/check", "{}", JSON, false).await.0, 401);
    assert_eq!(
        post(&r, "/api/tasks/check", "{}", "text/plain", true)
            .await
            .0,
        415
    );
    // Nothing of that started a job.
    let (_, doc) = get(&r, "/api/tasks/check").await;
    assert_eq!(doc["job"]["state"], "idle");
}

#[tokio::test]
async fn a_check_that_runs_does_not_hold_up_the_other_questions_of_the_engine() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("check-aside").await;
    // The fake leaves its note when the check ends, so an answer before the note did not wait for it, however slow the
    // machine is (a limit on the time of the answer failed in CI). Long enough for a loaded machine to answer twice.
    let ended = r.vault.join(".fake-check-done");
    std::fs::write(r.vault.join(".fake-check-ms"), "5000").unwrap();
    let (status, started) = post(&r, "/api/tasks/check", "{}", JSON, true).await;
    assert_eq!(status, 200, "{started}");
    assert_eq!(started["job"]["state"], "running");
    // A question to the engine (the task is not held in the hub yet) is answered before the check ends.
    let (status, doc) = get(&r, "/api/tasks/task?id=alpha.nvim/t1").await;
    assert_eq!(status, 200, "{doc}");
    assert!(!ended.exists(), "the question waited for the check");
    // And so is a write.
    let body = r#"{"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"prio":1}}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", body, JSON, true).await;
    assert_eq!(status, 200, "{doc}");
    assert!(!ended.exists(), "the write waited for the check");
    let over = check_until_over(&r).await;
    assert_eq!(over["job"]["state"], "done", "{over}");
    // The note does come: without it the two checks above would say nothing.
    assert!(ended.exists());
}

async fn upload(r: &Rig, id: &str, name: &str, body: &str) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    // An empty body is the start of a file of the ending of the name (the hub judges it).
    let sent = if body.is_empty() {
        hub_testkit::media::body_for(&name.replace("%20", " "))
    } else {
        body.as_bytes().to_vec()
    };
    let reply = hub_testkit::patient::request(
        r.server.addr().port(),
        "POST",
        &format!("/api/tasks/upload?id={id}"),
        &[
            ("Content-Type", "application/pdf"),
            ("Origin", &origin),
            ("Authorization", &auth),
            ("X-Upload-Name", name),
        ],
        sent,
    )
    .await
    .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
    )
}

fn leftovers(r: &Rig) -> usize {
    std::fs::read_dir(r.vault.join(".uploads")).map_or(0, Iterator::count)
}

#[tokio::test]
async fn a_file_of_a_listed_type_reaches_the_engine_and_is_gone_afterwards() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload").await;
    // Over the limit of one request of the guard (2 MB), and not JSON: the upload has a limit of its own.
    let body = "x".repeat(2 * 1024 * 1024);
    let (status, doc) = upload(&r, "alpha.nvim/t1", "My%20Report.pdf", &body).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.result", "{doc}");
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-upload")).unwrap(),
        format!("My-Report.pdf {}", body.len())
    );
    assert_eq!(leftovers(&r), 0, "the hub takes the file away");
    // Not asked for `exact`: the engine gives a taken name a counter (the desktop page).
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-exact")).unwrap(),
        "true null
false null
"
    );
    assert!(
        doc.get("large_for_git").is_none(),
        "only from 100 MB on: {doc}"
    );
}

/// An upload with the head as given (the size may be a lie), the answer's status and document.
async fn upload_raw(
    r: &Rig,
    query: &str,
    headers: &[(&str, &str)],
    length: u64,
    body: &[u8],
) -> (u16, Value) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let port = r.server.addr().port();
    let mut head = format!(
        "POST /api/tasks/upload?{query} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nOrigin: http://127.0.0.1:{port}\r\nAuthorization: Bearer {}\r\nContent-Type: application/octet-stream\r\nContent-Length: {length}\r\nConnection: close\r\n",
        r.token
    );
    for (name, value) in headers {
        head.push_str(&format!("{name}: {value}\r\n"));
    }
    head.push_str("\r\n");
    let mut stream = tokio::net::TcpStream::connect(r.server.addr())
        .await
        .unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    // The hub may answer before it reads the body (and close): a failed write is then no failure of the test.
    let _ = stream.write_all(body).await;
    let mut reply = Vec::new();
    let _ = stream.read_to_end(&mut reply).await;
    let reply = String::from_utf8_lossy(&reply).into_owned();
    let status = reply
        .split(' ')
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0);
    let json = reply.split_once("\r\n\r\n").map_or("", |(_, b)| b);
    // Chunked or not, the document is the one `{...}` in the body.
    let doc = json
        .find('{')
        .and_then(|a| json.rfind('}').map(|b| &json[a..=b]));
    (
        status,
        doc.and_then(|d| serde_json::from_str(d).ok())
            .unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn a_file_over_the_limit_is_refused_before_a_byte_of_it_is_taken() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-too-large").await;
    // The size is announced (a lie or not): the hub does not read the body.
    let too_big = 2 * 1024 * 1024 * 1024 + 1;
    let (status, doc) = upload_raw(
        &r,
        "id=alpha.nvim/t1",
        &[("X-Upload-Name", "big.pdf")],
        too_big,
        b"x",
    )
    .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (413, Value::from("too_large")),
        "{doc}"
    );
    assert!(
        !r.vault.join(".fake-upload").exists(),
        "nothing reached the engine"
    );
    assert_eq!(leftovers(&r), 0);
}

#[tokio::test]
async fn the_limit_of_an_upload_is_the_one_the_settings_name() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig_sized("upload-limit-set", Limits::default(), Vec::new(), Some(10)).await;
    // Streamed without a size the hub could believe: counted as it comes.
    let (status, doc) = upload_raw(
        &r,
        "id=alpha.nvim/t1",
        &[("X-Upload-Name", "a.pdf")],
        11,
        b"12345678901",
    )
    .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (413, Value::from("too_large")),
        "{doc}"
    );
    assert!(!r.vault.join(".fake-upload").exists());
    let (status, doc) = upload(&r, "alpha.nvim/t1", "a.pdf", "1234567890").await;
    assert_eq!(status, 200, "{doc}");
}

#[tokio::test]
async fn a_file_of_a_type_the_hub_does_not_take_is_refused_and_nothing_is_written() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-type").await;
    for (query, name) in [
        ("alpha.nvim/t1", "setup.exe"),
        ("alpha.nvim/t1", "run.bat"),
        ("alpha.nvim/t1", "page.html"),
        ("alpha.nvim/t1", "x.js"),
        ("alpha.nvim/t1", "noending"),
        ("alpha.nvim/t1", "x.exe.png.exe"),
        // The ending must be one of the asked kind: a document is no image, a picture no voice note.
        ("alpha.nvim/t1&kind=image", "a.pdf"),
        ("alpha.nvim/t1&kind=audio", "a.png"),
        ("alpha.nvim/t1&kind=video", "a.exe"),
    ] {
        let (status, doc) = upload(&r, query, name, "x").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (415, Value::from("unsupported_type")),
            "{query} {name}: {doc}"
        );
    }
    assert!(
        !r.vault.join(".fake-upload").exists(),
        "nothing reached the engine"
    );
    assert_eq!(leftovers(&r), 0);
    // A listed type is taken, in either case.
    let (status, doc) = upload(&r, "alpha.nvim/t1&kind=image", "PHOTO.JPG", "").await;
    assert_eq!(status, 200, "{doc}");
}

#[tokio::test]
async fn a_failure_on_the_disk_is_a_500_with_a_code_and_a_fixed_text_and_no_path() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-500").await;
    // A file where the hub's folder should be: the folder cannot be made.
    std::fs::write(r.vault.join(".uploads"), "in the way").unwrap();
    let (status, doc) = upload(&r, "alpha.nvim/t1", "a.pdf", "x").await;
    assert_eq!(status, 500, "{doc}");
    assert_eq!(doc["error"]["code"], "upload_failed", "{doc}");
    assert_eq!(
        doc["error"]["message"], "the file could not be written",
        "{doc}"
    );
    let text = doc.to_string();
    // The folder the hub tried and the scratch folder of the run it is in: neither is named.
    let scratch = r.vault.parent().and_then(|p| p.file_name()).unwrap();
    assert!(
        !text.contains(".uploads") && !text.contains(&*scratch.to_string_lossy()),
        "a path in the answer: {text}"
    );
}

#[tokio::test]
async fn a_file_whose_start_is_not_what_its_ending_says_is_refused_and_nothing_is_attached() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-content").await;
    for (query, name, body) in [
        ("alpha.nvim/t1", "a.png", "<script>alert(1)</script>"),
        ("alpha.nvim/t1&kind=image", "photo.jpg", "not a picture"),
        ("alpha.nvim/t1&kind=audio", "note.m4a", "plain text"),
        ("alpha.nvim/t1&kind=video", "clip.webm", "MZ program"),
        ("alpha.nvim/t1", "a.png", "GIF89a but named png"),
    ] {
        let (status, doc) = upload(&r, query, name, body).await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (415, Value::from("unsupported_type")),
            "{query} {name}: {doc}"
        );
    }
    // Only the look before the transfer (a dry run) reached the engine: no file was attached.
    let asked = std::fs::read_to_string(r.vault.join(".fake-exact")).unwrap_or_default();
    assert!(
        !asked.is_empty() && asked.lines().all(|line| line.starts_with("true ")),
        "only dry runs: {asked}"
    );
    assert_eq!(leftovers(&r), 0, "the refused file is gone");
    // A document has no start to judge, a picture with its own start is taken.
    let (status, doc) = upload(&r, "alpha.nvim/t1", "a.txt", "anything").await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = upload(&r, "alpha.nvim/t1&kind=image", "ok.png", "").await;
    assert_eq!(status, 200, "{doc}");
}

#[tokio::test]
async fn a_name_with_a_way_up_or_a_control_character_is_refused_and_no_path_comes_of_a_name() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-name").await;
    // Percent-encoded as the page sends it.
    for name in [
        "..%2F..%2Fetc%2Fpasswd.txt",
        "..%5C..%5Cwin.ini",
        "a%2F..%2Fb.txt",
        "a%00.pdf",
        "a%0D%0AX-Evil%3A%201.pdf",
        "a%0A.pdf",
        "a%7F.pdf",
        "a%C2%85.pdf",
        "a%E2%80%AEfdp.pdf",
        "%2E%2E",
    ] {
        let (status, doc) = upload(&r, "alpha.nvim/t1", name, "x").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (400, Value::from("bad_name")),
            "{name}: {doc}"
        );
    }
    assert!(
        !r.vault.join(".fake-upload").exists(),
        "nothing reached the engine"
    );
    assert_eq!(leftovers(&r), 0);
    // A path of a client that sends one is cut to its last part: nothing of a folder comes from a name, and the
    // name the engine gets holds no separator.
    for (name, engine_name) in [
        ("C%3A%5CUsers%5Cme%5Creport.pdf", "report.pdf"),
        ("%2Ftmp%2Freport.pdf", "report.pdf"),
        ("a%3Ab%2A%3F.pdf", "a-b--.pdf"),
    ] {
        let (status, doc) = upload(&r, "alpha.nvim/t1", name, "x").await;
        assert_eq!(status, 200, "{name}: {doc}");
        let seen = std::fs::read_to_string(r.vault.join(".fake-upload")).unwrap();
        assert_eq!(seen, format!("{engine_name} 1"), "{name}");
    }
}

#[tokio::test]
async fn an_upload_needs_a_session_and_is_refused_at_the_door_when_it_is_no_request() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-door").await;
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let reply = patient::request(
        r.server.addr().port(),
        "POST",
        "/api/tasks/upload?id=alpha.nvim/t1",
        &[
            ("Content-Type", "application/pdf"),
            ("Origin", &origin),
            ("X-Upload-Name", "a.pdf"),
        ],
        "x",
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 401, "{}", reply.body);
    assert!(!r.vault.join(".fake-upload").exists());

    let (status, doc) = upload(&r, "not-an-id", "a.pdf", "x").await;
    assert_eq!(status, 400, "{doc}");
    assert_eq!(leftovers(&r), 0);
}

#[tokio::test]
async fn a_page_does_not_name_the_folder_of_an_upload_at_the_door_of_the_writes() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-ops").await;
    let request = r#"{"upload_dir":"C:/x","ops":[{"op":"attach","id":"alpha.nvim/t1","from":"upload","upload":"f","name":"a"}]}"#;
    let (status, doc) = post(&r, "/api/tasks/ops", request, JSON, true).await;
    assert_eq!(status, 400, "{doc}");
    assert!(!r.vault.join(".fake-upload").exists());
}

#[tokio::test]
async fn an_upload_that_asks_for_exact_asks_the_engine_so_in_the_look_and_the_attach() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("upload-exact").await;
    let (status, doc) = upload(&r, "alpha.nvim/t1&exact=1", "a.pdf", "x").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-exact")).unwrap(),
        "true true
false true
"
    );
    let (status, doc) = upload(&r, "alpha.nvim/t1&exact=yes", "a.pdf", "x").await;
    assert_eq!(status, 400, "{doc}");
    assert_eq!(doc["error"]["code"], "bad_query", "{doc}");
}

/// A whiteboard with a picture behind is a body of several MiB. The guard of appkit refuses any body over 1 MiB with
/// `413` before a route sees it, unless the route is an upload path; `board` is one, and keeps what the guard would
/// have done (JSON only) at its own door. Its limit is the route's (48 MiB).
#[tokio::test]
async fn a_board_over_the_guards_mib_reaches_the_engine_and_a_board_that_is_no_json_does_not() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("board-large").await;
    // A picture behind the strokes, as the page puts it into the preview: a data URL of 2 MiB.
    let picture = "A".repeat(2 * 1024 * 1024);
    let svg = format!(
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><image href="data:image/png;base64,{picture}"/></svg>"#
    );
    let body = serde_json::json!({
        "id": "alpha.nvim/t1", "name": "sketch",
        "ink": r#"{"schema":"tasks-ink/1","pages":[]}"#, "svg": svg,
    })
    .to_string();
    assert!(body.len() > 2 * 1024 * 1024);

    // Not JSON: refused at the door of the route, as the guard refuses it on every other route; nothing is staged. (A
    // small body: the refusal comes before the body is read, and the connection closes under a writer of 2 MiB.)
    let small = r#"{"id":"alpha.nvim/t1","name":"sketch","ink":"{}","svg":"<svg/>"}"#;
    let (status, doc) = post(&r, "/api/tasks/board", small, "text/plain", true).await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (415, Value::from("bad_content_type")),
        "{doc}"
    );
    assert!(
        !r.vault.join(".fake-upload").exists(),
        "nothing reached the engine"
    );

    // JSON: through the guard, staged and handed to the engine, the staged files gone afterwards.
    let (status, doc) = post(&r, "/api/tasks/board", &body, "application/json", true).await;
    assert_eq!(status, 200, "{doc}");
    let reached = std::fs::read_to_string(r.vault.join(".fake-upload")).unwrap_or_default();
    assert!(reached.starts_with("sketch "), "{reached}");
    assert_eq!(leftovers(&r), 0);

    // Without the session it is refused as before: the guard still asks who it is.
    let (status, _) = post(&r, "/api/tasks/board", small, "application/json", false).await;
    assert_eq!(status, 401);
}
