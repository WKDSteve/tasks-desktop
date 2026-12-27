//! The event stream and what feeds it: the file watcher, the debounce, the
//! timer that catches lost events, the rescan request and the held snapshot.
//!
//! The engine is the fake one. It builds its snapshot from `<vault>/.fake-n`
//! (a number: how many tasks there are), so a test changes "the vault" by
//! writing that file, and it counts its calls in `<vault>/.fake-calls`. The
//! watcher is the real one, on a real folder.

use std::path::{Path, PathBuf};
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

use crate::common;
use crate::vault_sync::{commit_all, git, with_server};
use common::Sse;

/// The tests of this file run one after the other. Each starts a hub (and an engine, real or fake) of its own and waits
/// a bounded time for an answer or an event; side by side they took the time from each other and failed now and then
/// on the runner, also before any change of the code they test (`tasks-desktop/write-route-tests-flackern-auf-dem-
/// runner-the-hub-did-not-an`). What is asked and the bounds stay as they are.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

struct Rig {
    server: RunningServer,
    vault: PathBuf,
    control: String,
    token: String,
    // Last: the folder is removed after the server, which has the vault open.
    _dir: Scratch,
}

struct Timing {
    debounce: Duration,
    interval: Duration,
    heartbeat: Duration,
    max_age: Option<Duration>,
    sessions: usize,
    /// The hub of the start looks at the areas of a vault that has none (the wrong folder).
    empty_vault_look: bool,
    /// The hub of the start looks at the areas of a vault that has some.
    areas_look: bool,
    /// The engine says it can answer `finished` (capability).
    can_finish: bool,
    /// The state of the vault when the hub starts (`.fake-n`): the hub reads once at its start, so a test that
    /// counts on a state from the first read sets it here, not after `rig` (that is a race with the start).
    n: u64,
    /// Every `snapshot` takes that long (`.fake-snapshot-ms`), from the hub's own first one on. Written before the hub
    /// starts: the indexer of the search reads right away, and a delay written after `rig` may miss that run.
    slow_snapshot_ms: Option<u64>,
    /// The vault is a git repository with a server and another machine beside it, and the hub follows it.
    follows: bool,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            debounce: Duration::from_millis(100),
            interval: Duration::from_secs(300),
            heartbeat: Duration::from_secs(15),
            max_age: None,
            sessions: 16,
            empty_vault_look: false,
            areas_look: false,
            can_finish: false,
            n: 0,
            slow_snapshot_ms: None,
            follows: false,
        }
    }
}

fn unique(name: &str) -> Scratch {
    let dir = Scratch::new(&format!("events-{name}"));
    std::fs::create_dir_all(dir.join("a.nvim").join("ROADMAP").join("tasks")).unwrap();
    dir
}

fn set_n(vault: &Path, n: u64) {
    std::fs::write(vault.join(".fake-n"), n.to_string()).unwrap();
}

fn calls(vault: &Path) -> usize {
    std::fs::read_to_string(vault.join(".fake-calls")).map_or(0, |t| t.lines().count())
}

fn touch_task(vault: &Path, file: &str) {
    let path = vault
        .join("a.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(file);
    std::fs::write(path, "---\ntitle: x\nstatus: open\n---\n").unwrap();
}

async fn rig(name: &str, timing: Timing) -> Rig {
    let dir = unique(name);
    let vault = if timing.follows {
        dir.join("vault")
    } else {
        dir.to_path_buf()
    };
    std::fs::create_dir_all(&vault).unwrap();
    set_n(&vault, timing.n);
    let vault_sync = timing.follows.then(|| {
        // What the fake engine writes down of its calls is no file of the person.
        std::fs::write(vault.join(".gitignore"), ".fake-calls*\n").unwrap();
        with_server(&dir, &vault);
        let quick = tasks_hub::vault_sync::Timing {
            every: Duration::from_millis(200),
            retry: Duration::from_millis(200),
            ..tasks_hub::vault_sync::Timing::default()
        };
        let env = Env::from_pairs([("PATH", std::env::var("PATH").unwrap())]);
        Arc::new(tasks_hub::vault_sync::VaultSync::from_env(&env).with_timing(quick))
    });
    if timing.empty_vault_look {
        std::fs::write(vault.join(".fake-areas-none"), "").unwrap();
    }
    if let Some(ms) = timing.slow_snapshot_ms {
        std::fs::write(vault.join(".fake-snapshot-ms"), ms.to_string()).unwrap();
    }
    let engine: Arc<dyn Engine> = Arc::new(CliEngine::new(CliEngineConfig {
        dialect: tasks_hub::engine::DIALECT,
        nvim: PathBuf::from(env!("CARGO_BIN_EXE_fake-nvim")),
        script: vault.join("scripts").join("tasks.lua"),
        vault: vault.clone(),
        lib_dir: None,
        extra_areas: vec![],
        env: Env::from_process(),
        timeout: Duration::from_secs(10),
        max_queue: 8,
        max_reply_bytes: 1024 * 1024,
    }));
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let extras = Extras {
        look_at_areas: timing.empty_vault_look || timing.areas_look,
        vault_sync,
        ..Extras::default()
    };
    let server = start_with(
        ServerConfig {
            devices: None,
            addr: "127.0.0.1:0".parse().unwrap(),
            limits: Limits {
                snapshot_max_age: timing.max_age,
                heartbeat: timing.heartbeat,
                max_sessions: timing.sessions,
                ..Limits::default()
            },
            clock: Arc::new(ManualClock::new()),
            pairing_ttl: Duration::from_secs(60),
            control_secret: control.clone(),
            instance: Secret::generate(CODE_BYTES).unwrap(),
            status: HubStatus {
                engine_ready: true,
                problem: None,
                capabilities: if timing.can_finish {
                    vec!["finished".to_owned()]
                } else {
                    Vec::new()
                },
            },
            engine: Some(engine),
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: Some(WatchConfig {
                vault: vault.clone(),
                refresh: RefreshOptions {
                    debounce: timing.debounce,
                    max_wait: Duration::from_secs(1),
                    interval: timing.interval,
                },
            }),
        },
        extras,
    )
    .await
    .unwrap();
    let mut r = Rig {
        server,
        vault,
        control: control.to_hex(),
        token: String::new(),
        _dir: dir,
    };
    r.token = session(&r).await;
    r
}

fn port(r: &Rig) -> u16 {
    r.server.addr().port()
}

async fn session(r: &Rig) -> String {
    let auth = format!("Bearer {}", r.control);
    let reply = patient::request(
        port(r),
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
    let origin = format!("http://127.0.0.1:{}", port(r));
    let reply = patient::request(
        port(r),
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

async fn get(r: &Rig, path: &str) -> patient::Reply {
    let auth = format!("Bearer {}", r.token);
    patient::request(port(r), "GET", path, &[("Authorization", &auth)], "")
        .await
        .unwrap()
}

const WAIT: Duration = Duration::from_secs(5);
const QUIET: Duration = Duration::from_millis(900);

#[tokio::test]
async fn a_stream_starts_with_where_it_stands() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("hello", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let first = sse.next(WAIT).await.expect("a hello");
    let data = first
        .strip_prefix("event: hello\ndata: ")
        .unwrap_or_else(|| panic!("{first:?}"));
    let doc: Value = serde_json::from_str(data.trim_end()).unwrap();
    assert_eq!(doc["seq"], 0);
    assert_eq!(doc["rev"], "rev:000000");
    assert_eq!(doc["instance"], r.server.instance());
    assert!(
        doc["marker"].is_null(),
        "this engine tells of no marker: {doc}"
    );
}

/// What the engine says of the marker file of the vault, as it is when the stream is opened; the reason of a refusal is
/// not on the stream.
#[tokio::test]
async fn a_stream_starts_with_the_marker_file_of_the_vault() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("hello-marker", Timing::default()).await;
    for (said, marker) in [
        (
            r#"{ "present": true, "layout_version": 1 }"#,
            serde_json::json!({ "present": true, "layout_version": 1 }),
        ),
        (
            r#"{ "present": false }"#,
            serde_json::json!({ "present": false, "layout_version": null }),
        ),
    ] {
        std::fs::write(r.vault.join(".fake-marker"), said).unwrap();
        let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
        let first = sse.next(WAIT).await.expect("a hello");
        let data = first.strip_prefix("event: hello\ndata: ").unwrap();
        let doc: Value = serde_json::from_str(data.trim_end()).unwrap();
        assert_eq!(doc["marker"], marker);
    }
}

/// The whole way of a commit of another machine: the hub fetches it, the files of the vault change, the watcher sees it,
/// the page is told, and the list is the new one. No restart, no question. A vault that cannot follow says so on the
/// stream, and the route says why without a folder.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_commit_on_the_server_reaches_the_page_without_a_restart() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The heartbeats of the stream go on whatever happens: the end is a time, not a number of events.
    let until = tokio::time::Instant::now() + Duration::from_secs(40);
    let left = || until - tokio::time::Instant::now();
    let r = rig(
        "follows",
        Timing {
            follows: true,
            n: 1,
            ..Timing::default()
        },
    )
    .await;
    let other = r.vault.with_file_name("other");
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let first = sse.next(WAIT).await.expect("a hello");
    assert!(first.starts_with("event: hello\n"), "{first:?}");

    set_n(&other, 2);
    // What the watcher looks for is a task file.
    std::fs::create_dir_all(other.join("a.nvim").join("ROADMAP").join("tasks")).unwrap();
    touch_task(&other, "of-another-machine.md");
    commit_all(&other, "a task of another machine");
    git(&other, &["push", "--quiet", "origin", "main"]);
    loop {
        let event = sse.next(left()).await.expect("the change reaches the page");
        if event.starts_with("event: tasks\n") {
            break;
        }
    }
    let list: Value = serde_json::from_str(&get(&r, "/api/tasks/snapshot").await.body).unwrap();
    assert_eq!(list["rev"], "rev:000002", "{list}");

    std::fs::write(r.vault.join("mine.md"), "mine\n").unwrap();
    set_n(&other, 3);
    commit_all(&other, "another task");
    git(&other, &["push", "--quiet", "origin", "main"]);
    let doc = loop {
        let event = sse.next(left()).await.expect("the page is told");
        if event.starts_with("event: vault_sync\n") {
            let reply = get(&r, "/api/tasks/vault_sync").await;
            assert_eq!(reply.status, 200);
            let doc: Value = serde_json::from_str(&reply.body).unwrap();
            if doc["behind"] != 0 {
                break doc;
            }
        }
    };
    assert_eq!(doc["state"], "known");
    assert_eq!(
        doc["held"],
        serde_json::json!({ "reason": "changed", "count": 1 })
    );
    assert!(doc["looked_at"].as_u64().is_some_and(|at| at > 0), "{doc}");
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-n")).unwrap(),
        "2"
    );
}

/// A hub that does not look (or a vault without git) says that there is nothing to follow.
#[tokio::test]
async fn a_hub_that_does_not_follow_says_nothing_to_follow() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("no-follow", Timing::default()).await;
    let doc: Value = serde_json::from_str(&get(&r, "/api/tasks/vault_sync").await.body).unwrap();
    assert_eq!(doc["state"], "none");
    assert_eq!(get(&r, "/api/tasks/vault_sync?x=1").await.status, 400);
}

/// What `GET /api/tasks/hello` says of the engine: whether it is ready, and the problem.
async fn engine_said(r: &Rig) -> (Value, Value) {
    let reply = patient::request(port(r), "GET", "/api/tasks/hello", &[], "")
        .await
        .unwrap();
    let doc: Value = serde_json::from_str(&reply.body).unwrap();
    (
        doc["engine"]["ready"].clone(),
        doc["engine"]["problem"].clone(),
    )
}

/// The page reads `hello` at once, while the hub still looks at the areas, and sees a working hub; its stream opens
/// after its first list (the engine answers one question at a time, the areas first). The stream says the status then.
#[tokio::test]
async fn a_vault_found_empty_after_the_start_is_said_on_the_stream() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig(
        "late-empty",
        Timing {
            empty_vault_look: true,
            ..Timing::default()
        },
    )
    .await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let first = sse.next(WAIT).await.expect("a hello");
    assert!(first.starts_with("event: hello\n"), "{first:?}");
    let said = sse.next(WAIT).await.expect("a status event");
    assert!(said.starts_with("event: status\n"), "{said:?}");
    assert_eq!(
        engine_said(&r).await,
        (Value::Bool(false), Value::from("vault_empty"))
    );
    // Said once.
    assert!(sse.next(QUIET).await.is_none());
}

/// The marker file is broken while the hub holds a list it believes until something changes, and nobody asks for one: the
/// open page is told, and a page that comes now does not get the old list.
#[tokio::test]
async fn a_marker_file_broken_later_is_said_on_the_stream_and_ends_the_list_held() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("late-marker", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let first = sse.next(WAIT).await.expect("a hello");
    assert!(first.starts_with("event: hello\n"), "{first:?}");
    assert_eq!(get(&r, "/api/tasks/snapshot").await.status, 200);

    std::fs::write(r.vault.join("tasks-vault.json"), "broken").unwrap();
    let said = sse.next(WAIT).await.expect("a status event");
    assert!(said.starts_with("event: status\n"), "{said:?}");
    assert_eq!(
        engine_said(&r).await,
        (Value::Bool(false), Value::from("vault_invalid"))
    );
    let list = get(&r, "/api/tasks/snapshot").await;
    assert_eq!(list.status, 503, "{list:?}");
    assert!(list.body.contains("vault_invalid"), "{list:?}");
}

/// After the look at the areas the hub asks `finished` once of its own (`engine::warm_finished`): the first read of the
/// Backlog folders is then done before the Today tile asks for its counts. Not when the engine cannot say `finished`,
/// and not for a vault without areas.
#[tokio::test]
async fn the_start_reads_the_finished_tasks_ahead_of_the_today_tile() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let warm = |vault: &Path| {
        std::fs::read_to_string(vault.join(".fake-calls-warm")).map_or(0, |t| t.lines().count())
    };
    let r = rig(
        "warm-finished",
        Timing {
            areas_look: true,
            can_finish: true,
            ..Timing::default()
        },
    )
    .await;
    let until = tokio::time::Instant::now() + WAIT;
    while warm(&r.vault) == 0 && tokio::time::Instant::now() < until {
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(warm(&r.vault), 1, "the hub read the finished tasks once");
    tokio::time::sleep(QUIET).await;
    assert_eq!(warm(&r.vault), 1, "and once only");
    assert_eq!(
        std::fs::read_to_string(r.vault.join(".fake-calls-finished")).unwrap_or_default(),
        "",
        "it is not counted as a question of a page"
    );
    for (name, timing) in [
        (
            "warm-no-capability",
            Timing {
                areas_look: true,
                ..Timing::default()
            },
        ),
        (
            "warm-empty",
            Timing {
                empty_vault_look: true,
                can_finish: true,
                ..Timing::default()
            },
        ),
    ] {
        let other = rig(name, timing).await;
        tokio::time::sleep(QUIET).await;
        assert_eq!(warm(&other.vault), 0, "{name}");
    }
}

#[tokio::test]
async fn a_stream_opened_after_the_late_status_says_it_at_once() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig(
        "late-empty-before",
        Timing {
            empty_vault_look: true,
            ..Timing::default()
        },
    )
    .await;
    let until = tokio::time::Instant::now() + WAIT;
    while engine_said(&r).await.1 != "vault_empty" {
        assert!(tokio::time::Instant::now() < until, "the look did not end");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let first = sse.next(WAIT).await.expect("a hello");
    assert!(first.starts_with("event: hello\n"), "{first:?}");
    let said = sse.next(WAIT).await.expect("a status event");
    assert!(said.starts_with("event: status\n"), "{said:?}");
}

#[tokio::test]
async fn a_change_in_the_vault_is_an_event_with_ids_only() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("change", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();

    set_n(&r.vault, 1);
    touch_task(&r.vault, "new-task.md");
    let change = sse.next_change(WAIT).await.expect("a change event");
    assert_eq!(change["cause"], "fs");
    assert_eq!(change["seq"], 1);
    assert_eq!(change["added"], serde_json::json!(["alpha.nvim/t1"]));
    assert_eq!(change["changed_ids"], serde_json::json!([]));
    assert_eq!(change["removed"], serde_json::json!([]));
    // A hint carries ids, never a title or a path.
    assert!(!change.to_string().contains("title"));

    // The snapshot a client then reads is the new one, from memory.
    let snap = get(&r, "/api/tasks/snapshot").await;
    let doc: Value = serde_json::from_str(&snap.body).unwrap();
    assert_eq!(doc["tasks"].as_array().unwrap().len(), 2);
    assert_eq!(snap.header("etag"), Some("\"sha256:0000000000000001\""));
}

#[tokio::test]
async fn a_burst_of_changes_is_one_scan() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("burst", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    let before = calls(&r.vault);

    set_n(&r.vault, 3);
    for i in 0..20 {
        touch_task(&r.vault, &format!("t{i}.md"));
    }
    let change = sse.next_change(WAIT).await.expect("one event");
    assert_eq!(change["added"].as_array().unwrap().len(), 3);
    assert!(sse.next_change(QUIET).await.is_none(), "a second event");
    // The engine was asked once for the whole burst.
    assert_eq!(calls(&r.vault) - before, 1);
}

/// A sync service that brings 500 files at once (a first sync, a pull): they are gathered, not scanned one by one.
#[tokio::test]
async fn five_hundred_files_at_once_are_not_a_scan_each() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("mass", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    let before = calls(&r.vault);

    set_n(&r.vault, 3);
    let began = std::time::Instant::now();
    for i in 0..500 {
        touch_task(&r.vault, &format!("mass{i}.md"));
    }
    let wrote = began.elapsed();
    let _change = sse.next_change(WAIT).await.expect("an event");
    let told = began.elapsed();
    while sse.next_change(QUIET).await.is_some() {}
    let scans = calls(&r.vault) - before;
    println!("500 files written in {wrote:?}, told after {told:?}, {scans} scans");
    // One, unless the writing itself took longer than the longest wait of the gathering.
    let bound = 2 + wrote.as_secs() as usize;
    assert!(scans <= bound, "{scans} scans for 500 files in {wrote:?}");
}

#[tokio::test]
async fn what_tools_leave_behind_does_not_wake_the_scan() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("leftovers", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    set_n(&r.vault, 5);
    for name in [
        "x.md~",
        ".x.md.lock",
        "4913",
        "x.tasks-tmp.1.md",
        "x.frontmatter.md",
        "x.md.swp",
        "x.txt",
    ] {
        touch_task(&r.vault, name);
    }
    assert!(
        sse.next_change(QUIET).await.is_none(),
        "a leftover woke the scan"
    );
    // The watcher is alive: a real task file does.
    touch_task(&r.vault, "real.md");
    let change = sse.next_change(WAIT).await.expect("an event");
    assert_eq!(change["cause"], "fs");
}

#[tokio::test]
async fn the_timer_catches_what_the_watcher_did_not_see() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig(
        "timer",
        Timing {
            interval: Duration::from_millis(400),
            ..Timing::default()
        },
    )
    .await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    // Not a file the watcher cares about: only the full scan can see it.
    set_n(&r.vault, 2);
    let change = sse.next_change(WAIT).await.expect("an event");
    assert_eq!(change["cause"], "timer");
    assert_eq!(change["added"].as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn a_slow_first_snapshot_holds_the_head_and_the_stream_still_opens() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The first engine run of a fresh hub, slow as on a busy machine: longer than the five seconds the head used to be
    // given, shorter than the engine timeout of the rig (10 s). The stream opens once the snapshot is held.
    // Timed from before the start: the hub's own first read begins the slow run, ahead of the stream.
    let opened = std::time::Instant::now();
    let r = rig(
        "slow-first",
        Timing {
            slow_snapshot_ms: Some(6000),
            ..Timing::default()
        },
    )
    .await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    assert!(
        opened.elapsed() >= Duration::from_secs(5),
        "the snapshot was not slow"
    );
    std::fs::remove_file(r.vault.join(".fake-snapshot-ms")).unwrap();
    let hello = sse.next(WAIT).await.unwrap();
    assert!(hello.contains("event: hello"), "{hello}");
}

#[tokio::test]
async fn the_timer_does_not_scan_for_nobody() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig(
        "idle",
        Timing {
            interval: Duration::from_millis(200),
            ..Timing::default()
        },
    )
    .await;
    // The indexer of the search reads the first snapshot itself, once, as the hub starts; the timer is the rest.
    let deadline = std::time::Instant::now() + WAIT;
    while calls(&r.vault) == 0 {
        assert!(
            std::time::Instant::now() < deadline,
            "the indexer did not read the first snapshot"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    let first = calls(&r.vault);
    // Several periods with no stream open: the vault is not scanned again.
    tokio::time::sleep(Duration::from_millis(1200)).await;
    assert_eq!(calls(&r.vault), first, "scanned with nobody listening");

    // Once someone listens the net is back.
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    set_n(&r.vault, 2);
    let change = sse.next_change(WAIT).await.expect("an event");
    assert_eq!(change["cause"], "timer");
}

#[tokio::test]
async fn a_folder_task_moved_as_a_whole_is_seen() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("folder-move", Timing::default()).await;
    let a = r.vault.join("a.nvim");
    let from = a.join("ROADMAP").join("tasks").join("folder-task");
    let backlog = a.join("Backlog").join("TASKS");
    std::fs::create_dir_all(&from).unwrap();
    std::fs::create_dir_all(&backlog).unwrap();
    std::fs::write(from.join("folder-task.md"), "---\ntitle: x\n---\n").unwrap();
    // Let the scan of what was just made pass before the stream is opened.
    tokio::time::sleep(Duration::from_millis(800)).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();

    // What `done` does: the folder is renamed into the backlog. The system
    // reports the folder, not the file in it; the timer is minutes away.
    set_n(&r.vault, 1);
    std::fs::rename(&from, backlog.join("folder-task")).unwrap();
    let change = sse.next_change(WAIT).await.expect("an event");
    assert_eq!(change["cause"], "fs");
}

#[tokio::test]
async fn a_stream_ends_with_its_session() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig(
        "session",
        Timing {
            heartbeat: Duration::from_millis(200),
            sessions: 2,
            ..Timing::default()
        },
    )
    .await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    // The session of the stream is the oldest; two newer ones close it.
    let _second = session(&r).await;
    let _third = session(&r).await;
    assert!(
        sse.ended(Duration::from_secs(3)).await,
        "the stream outlived its session"
    );
    // The session that is still open is not touched.
    let mut other = Sse::open(r.server.addr(), Some(&_third)).await.unwrap();
    let _hello = other.next(WAIT).await.unwrap();
    assert!(!other.ended(Duration::from_millis(700)).await);
}

/// The stream ends when its session is signed out, at once, though the next heartbeat is a long way off.
#[tokio::test]
async fn a_stream_ends_when_its_session_signs_out() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("logout", Timing::default()).await;
    let other = session(&r).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    let mut kept = Sse::open(r.server.addr(), Some(&other)).await.unwrap();
    let _hello = kept.next(WAIT).await.unwrap();
    let origin = format!("http://127.0.0.1:{}", port(&r));
    let auth = format!("Bearer {}", r.token);
    let reply = patient::request(
        port(&r),
        "POST",
        "/api/session/logout",
        &[
            ("Authorization", &auth),
            ("Origin", &origin),
            ("Content-Type", "application/json"),
        ],
        "{}",
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 200, "{reply:?}");
    assert!(
        sse.ended(Duration::from_secs(3)).await,
        "the stream outlived the sign-out"
    );
    // Another session's stream is not touched.
    assert!(!kept.ended(Duration::from_millis(700)).await);
}

/// What the raw answer of the stream says (the type with its charset, a policy that lets nothing run, no cookie).
#[tokio::test]
async fn the_head_of_a_stream_is_sealed_like_the_rest_of_the_hub() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("head", Timing::default()).await;
    let sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let head = sse.head.to_ascii_lowercase();
    assert!(
        head.contains("content-type: text/event-stream; charset=utf-8"),
        "{head}"
    );
    assert!(head.contains("x-content-type-options: nosniff"), "{head}");
    assert!(head.contains("cache-control: no-"), "{head}");
    assert!(
        head.contains("content-security-policy: default-src 'none'"),
        "{head}"
    );
    assert!(!head.contains("set-cookie"), "{head}");
}

#[tokio::test]
async fn a_client_can_ask_for_a_scan() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("rescan", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    set_n(&r.vault, 4);
    let auth = format!("Bearer {}", r.token);
    let reply = patient::request(
        port(&r),
        "POST",
        "/api/tasks/rescan",
        &[
            ("Content-Type", "application/json"),
            ("Authorization", &auth),
        ],
        "{}",
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 202, "{reply:?}");
    let change = sse.next_change(WAIT).await.expect("an event");
    assert_eq!(change["cause"], "rescan");
}

/// The claims of other machines come into the git folder, which the watcher does not follow: the answer that names other
/// claims than the one before has the vault read again, the same answer has not.
#[tokio::test]
async fn other_claims_on_origin_have_the_vault_read_again() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("claims", Timing::default()).await;
    let claims = |rev: &str| std::fs::write(r.vault.join(".fake-claims-rev"), rev).unwrap();
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    claims("sha256:one");
    set_n(&r.vault, 1);
    let first = get(&r, "/api/tasks/claims_refresh").await;
    assert_eq!(first.status, 200, "{first:?}");
    let doc: Value = serde_json::from_str(&first.body).unwrap();
    assert_eq!(doc["claims_rev"], "sha256:one");
    let change = sse.next_change(WAIT).await.expect("the first answer reads");
    assert_eq!(change["cause"], "rescan");

    // The same claims: nothing is read, so what changed unseen stays unseen.
    set_n(&r.vault, 2);
    assert_eq!(get(&r, "/api/tasks/claims_refresh").await.status, 200);
    let quiet = sse.next_change(Duration::from_secs(2)).await;
    assert!(quiet.is_none(), "{quiet:?}");

    claims("sha256:two");
    assert_eq!(get(&r, "/api/tasks/claims_refresh").await.status, 200);
    let change = sse.next_change(WAIT).await.expect("other claims read");
    assert_eq!(change["cause"], "rescan");

    let refused = get(&r, "/api/tasks/claims_refresh?x=1").await;
    assert_eq!(refused.status, 400, "{refused:?}");
}

#[tokio::test]
async fn a_state_in_the_middle_of_a_change_is_read_again_before_it_is_shown() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("transient", Timing::default()).await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    let before = calls(&r.vault);

    // The next answer of the engine has a duplicate id in it, once.
    std::fs::write(r.vault.join(".fake-transient"), "").unwrap();
    set_n(&r.vault, 1);
    touch_task(&r.vault, "moved.md");
    let _change = sse.next_change(WAIT).await.expect("an event");

    assert_eq!(calls(&r.vault) - before, 2, "no second read");
    let snap = get(&r, "/api/tasks/snapshot").await;
    let doc: Value = serde_json::from_str(&snap.body).unwrap();
    assert!(!snap.body.contains("duplicate-id"), "{doc}");
}

#[tokio::test]
async fn the_snapshot_is_served_from_memory() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The state is there before the hub starts: its first read (at the start, or at the first GET) sees two.
    let r = rig(
        "memory",
        Timing {
            n: 2,
            ..Timing::default()
        },
    )
    .await;
    for _ in 0..5 {
        let snap = get(&r, "/api/tasks/snapshot").await;
        assert_eq!(snap.status, 200);
    }
    assert_eq!(calls(&r.vault), 1);
    // And a change that nothing noticed is not seen: that is the timer's job.
    set_n(&r.vault, 3);
    let snap = get(&r, "/api/tasks/snapshot").await;
    let doc: Value = serde_json::from_str(&snap.body).unwrap();
    assert_eq!(doc["tasks"].as_array().unwrap().len(), 3);
}

#[tokio::test]
async fn a_session_holds_four_streams_and_gets_the_place_back() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("limit", Timing::default()).await;
    let mut open = Vec::new();
    for _ in 0..4 {
        let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
        let _hello = sse.next(WAIT).await.unwrap();
        open.push(sse);
    }
    assert_eq!(
        Sse::open(r.server.addr(), Some(&r.token)).await.err(),
        Some(429)
    );
    // Another session is not counted against this one.
    let other = session(&r).await;
    assert!(Sse::open(r.server.addr(), Some(&other)).await.is_ok());
    // One closes; its place comes back.
    drop(open.pop());
    let mut got = false;
    for _ in 0..40 {
        if Sse::open(r.server.addr(), Some(&r.token)).await.is_ok() {
            got = true;
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert!(got, "the place was not given back");
}

#[tokio::test]
async fn an_idle_stream_says_it_is_alive() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig(
        "ping",
        Timing {
            heartbeat: Duration::from_millis(200),
            ..Timing::default()
        },
    )
    .await;
    let mut sse = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    let _hello = sse.next(WAIT).await.unwrap();
    let ping = sse.next(Duration::from_secs(2)).await.expect("a heartbeat");
    assert_eq!(ping, ": ping\n\n");
}

#[tokio::test]
async fn a_stream_needs_a_session_and_takes_no_query() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let r = rig("auth", Timing::default()).await;
    assert_eq!(Sse::open(r.server.addr(), None).await.err(), Some(401));
    let wrong = Secret::generate(TOKEN_BYTES).unwrap().to_hex();
    assert_eq!(
        Sse::open(r.server.addr(), Some(&wrong)).await.err(),
        Some(401)
    );
    // A code is no session either.
    assert_eq!(
        Sse::open(r.server.addr(), Some(&r.control)).await.err(),
        Some(401)
    );
    let reply = get(&r, "/api/tasks/events?since=3").await;
    assert_eq!(reply.status, 400, "{reply:?}");
}
