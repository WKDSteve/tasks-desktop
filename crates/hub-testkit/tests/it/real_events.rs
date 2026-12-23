//! The whole chain against the real engine: a change to a task file in a
//! (copy of the) fixture vault reaches an open event stream. The concept's
//! bound is two seconds from the change to the event.
//!
//! A folder task is moved as a whole (`move_area`, `done`): the system reports
//! the folder, not the files in it, and on Linux inotify tells a rename in two
//! halves. What pins the WATCHER is a change the hub did not make itself: the
//! engine called beside the hub (as Neovim does) for `move_area` and `done`, and
//! a plain rename of the folder. The hub's own write route refreshes the
//! snapshot before it answers, so a test through it proves the route, not the
//! watcher; it is here for that (the event and the snapshot follow a write).
//!
//! The two seconds are those of an idle machine. Most of the time to an event is the engine's read of the vault (a
//! Neovim process, after the debounce of 300 ms), and on a busy machine only that part grows (measured 2026-10-23: the
//! event in 0.6 to 0.75 s and one read in 0.45 to 0.5 s alone; with the five tests at once 1 to 2.4 s and 0.85 to 2.3 s).
//! So the bound is two seconds plus what the engine is slower than idle, as measured beside the change (a read before it,
//! reads one after another while the event is awaited, one after it): the hub's own part keeps its bound, and a busy
//! machine does not make the test red by chance. The reads while waiting are there for a load that comes and goes: a
//! browser suite beside the tests made the hub's read slow while the reads before and after were quick (5.67 s against
//! a bound of 2.39 s, CI 2026-11-10 on 4c97f1b). A write through the route is bound
//! from its answer (the time before it is the engine's write and read).

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::{cache_of, engine_env, settle};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::Value;
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::{Env, FileConfig, TasksSettings};
use tasks_hub::discovery::{discover, SetupProblem};
use tasks_hub::engine::{probe, Calls, CliEngine, Engine};
use tasks_hub::server::{start, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;

use crate::common;
use common::Sse;

/// The tests of this file run one after the other. Each starts a hub, a watcher and an engine of its own and measures
/// how fast a change reaches the stream; side by side they took the time from each other and crossed their bound now
/// and then (`tasks-desktop/write-route-tests-flackern-auf-dem-runner-the-hub-did-not-an`), also before any change of
/// the code they test. What is measured and the bound stay as they are.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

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

/// How long one read of the vault by the engine takes on an idle machine (the fixture: about 0.5 s, 2026-10-23).
const ENGINE_IDLE: Duration = Duration::from_millis(500);

/// The bound of the concept (two seconds from the change to the event) when one read of the engine takes `engine` now:
/// what it is slower than idle is added (the hub reads the vault once between the change and the event).
fn bound(engine: Duration) -> Duration {
    Duration::from_secs(2) + engine.saturating_sub(ENGINE_IDLE)
}

#[test]
fn the_bound_grows_only_by_what_the_engine_is_slower_than_idle() {
    assert_eq!(bound(Duration::from_millis(300)), Duration::from_secs(2));
    assert_eq!(bound(ENGINE_IDLE), Duration::from_secs(2));
    assert_eq!(bound(Duration::from_millis(1500)), Duration::from_secs(3));
}

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

async fn session(addr: SocketAddr, control: &str) -> String {
    let auth = format!("Bearer {control}");
    let port = addr.port();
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

/// A hub over a copy of the fixture vault with the real engine, paired, with
/// an open event stream that said hello.
struct Rig {
    /// The engine the hub reads with. Called directly it is a writer beside the hub: the hub learns of the change
    /// only from the files, as it does when Neovim runs the engine.
    engine: Arc<CliEngine>,
    /// An engine of its own for measuring how long a read takes now: the hub's engine runs one call at a time, and a
    /// read of the test through it would hold up the hub's own read of the change it measures.
    meter: Arc<CliEngine>,
    server: RunningServer,
    vault: PathBuf,
    token: String,
    sse: Sse,
    // Last: the folders are removed after the hub and the engine, which have the vault and the cache open.
    /// Where the engine's Neovim keeps its cache (the checkpoints of a move): of this test alone.
    home: Scratch,
    _dir: Scratch,
}

/// The rig, or None when no engine is usable here (red when
/// `TASKS_DESKTOP_REQUIRE_ENGINE` is set). `prepare` changes the copy of the
/// vault before the hub reads it.
async fn rig(name: &str, prepare: impl FnOnce(&Path)) -> Option<Rig> {
    let dir = Scratch::new(&format!("real-events-{name}"));
    let vault = dir.to_path_buf();
    copy_dir(&fixture(), &vault);
    prepare(&vault);

    let env = Env::from_process();
    let file = FileConfig {
        vault: Some(vault.clone()),
        app: TasksSettings {
            extra_areas: ["ALL", "nvim-config", "docmap-desktop", "migrate.nvim"]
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
    // Neovim's cache of the engine in a folder of this test, not of all tests at once (see `engine_home`).
    let home = Scratch::new(&format!("real-events-{name}-home"));
    let engine = CliEngine::new(tasks_hub::engine::cli_config_from_setup(
        &setup,
        engine_env(&home),
    ));
    probe(&engine).await.expect("the engine answers hello");
    let engine = Arc::new(engine);
    let meter = Arc::new(CliEngine::new(tasks_hub::engine::cli_config_from_setup(
        &setup,
        engine_env(&home),
    )));
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = start(ServerConfig {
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
        engine: Some(Arc::clone(&engine) as Arc<dyn Engine>),
        policy: Arc::new(AreaPolicy::default()),
        usage: None,
        ui: tasks_hub::ui::UiFiles::none(),
        watch: Some(WatchConfig {
            vault: vault.clone(),
            refresh: RefreshOptions::default(),
        }),
    })
    .await
    .unwrap();
    let addr = server.addr();
    let token = session(addr, &control.to_hex()).await;

    let mut sse = Sse::open(addr, Some(&token)).await.unwrap();
    let hello = sse.next(Duration::from_secs(20)).await.expect("a hello");
    assert!(hello.starts_with("event: hello"), "{hello:?}");
    let rig = Rig {
        engine,
        meter,
        server,
        vault,
        token,
        sse,
        home,
        _dir: dir,
    };
    rig.wait_for_search_index().await;
    Some(rig)
}

impl Rig {
    /// The end of a test: the hub first (nothing asks the engines any more), then the last calls of both engines
    /// (`engine_home::settle`), then the folders.
    async fn end(self) {
        drop(self.server);
        settle(&self.engine).await;
        settle(&self.meter).await;
    }

    /// The hub reads the texts for its search index a moment after the start, through the engine that also reads the
    /// snapshot, one call at a time: a change made while it does waits behind those reads, which `bound` (one read)
    /// does not allow for (seen as 4.4 s against 3.9 s with three suites at once). The tests measure a hub that runs,
    /// so they begin once the index is there.
    async fn wait_for_search_index(&self) {
        let deadline = Instant::now() + Duration::from_secs(60);
        loop {
            let doc = self.search_status().await;
            if doc == "ready" {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "the search index was not built: {doc}"
            );
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    /// The `status` of the hub's search: `building`, `ready` or `failed`.
    async fn search_status(&self) -> String {
        let reply = self.get("/api/tasks/search?q=zz", &[]).await;
        assert_eq!(reply.status, 200, "{}", reply.body);
        let doc: Value = serde_json::from_str(&reply.body).expect("a search answer");
        doc["status"].as_str().expect("a status").to_owned()
    }

    async fn get(&self, path: &str, headers: &[(&str, &str)]) -> patient::Reply {
        let auth = format!("Bearer {}", self.token);
        let mut all = vec![("Authorization", auth.as_str())];
        all.extend_from_slice(headers);
        patient::request(self.server.addr().port(), "GET", path, &all, "")
            .await
            .unwrap()
    }

    /// A write through the hub's route, with the patience of [`patient::request`]: a write is two Neovim processes,
    /// which a busy machine makes longer than the 5 s of the hub's own client.
    async fn post_ops(&self, body: &str) -> Value {
        let port = self.server.addr().port();
        let auth = format!("Bearer {}", self.token);
        let origin = format!("http://127.0.0.1:{port}");
        let reply = patient::request(
            port,
            "POST",
            "/api/tasks/ops",
            &[
                ("Origin", origin.as_str()),
                ("Authorization", auth.as_str()),
                ("Content-Type", "application/json"),
            ],
            body,
        )
        .await
        .expect("the hub answers the write");
        assert_eq!(reply.status, 200, "{}", reply.body);
        serde_json::from_str(&reply.body).unwrap()
    }

    /// A request to the engine beside the hub (not through its write route): the document of the answer.
    async fn outside(&self, method: tasks_hub::engine::Method, params: &Value) -> Value {
        let reply = self
            .engine
            .call(method, Some(params))
            .await
            .expect("the engine answers");
        serde_json::from_str(&reply.text).unwrap()
    }

    /// How long one read of the whole vault by the engine takes now, under the load the change is made in.
    async fn engine_read(&self) -> Duration {
        let started = Instant::now();
        self.meter
            .call(Calls::Snapshot, None)
            .await
            .expect("the engine reads the vault");
        started.elapsed()
    }

    /// The bound for an event: by the slowest of a read of the engine before the change (`before`), the reads while the
    /// event was awaited (`during`, see [`Rig::change_under_load`]) and one now.
    async fn bound(&self, before: Duration, during: Duration) -> Duration {
        bound(before.max(during).max(self.engine_read().await))
    }

    /// The ids of the open tasks the hub's snapshot holds now.
    async fn ids(&self) -> Vec<String> {
        let snap = self.get("/api/tasks/snapshot", &[]).await;
        let doc: Value = serde_json::from_str(&snap.body).unwrap();
        doc["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["id"].as_str().map(str::to_owned))
            .collect()
    }

    /// Events until one names `id` (anywhere in it), within `within`; the
    /// time it took. None when none came.
    async fn change_naming(&mut self, id: &str, within: Duration) -> Option<(Value, Duration)> {
        let started = Instant::now();
        loop {
            let left = within.checked_sub(started.elapsed())?;
            let change = self.sse.next_change(left).await?;
            if change.to_string().contains(&format!("\"{id}\"")) {
                return Some((change, started.elapsed()));
            }
        }
    }

    /// The first event (that names `id`, when given) within `within`, and the slowest read of the engine while it was
    /// awaited. The engine reads the vault one read after another until the event comes; a read still running then
    /// counts with the time it has taken so far (it took at least that long). A load that comes and goes between the
    /// read before the change and the one after the event is seen this way: the hub's own read ran under it.
    async fn change_under_load(
        &mut self,
        id: Option<&str>,
        within: Duration,
    ) -> Option<(Value, Duration)> {
        let engine = &self.meter;
        let sse = &mut self.sse;
        let wanted = id.map(|id| format!("\"{id}\""));
        let wait = async move {
            let started = Instant::now();
            loop {
                let left = within.checked_sub(started.elapsed())?;
                let change = sse.next_change(left).await?;
                match &wanted {
                    Some(name) if !change.to_string().contains(name.as_str()) => {}
                    _ => return Some(change),
                }
            }
        };
        tokio::pin!(wait);
        let mut slowest = Duration::ZERO;
        loop {
            let read_started = Instant::now();
            let read = engine.call(Calls::Snapshot, None);
            tokio::pin!(read);
            tokio::select! {
                found = &mut wait => {
                    return found.map(|change| (change, slowest.max(read_started.elapsed())));
                }
                done = &mut read => {
                    done.expect("the engine reads the vault");
                    slowest = slowest.max(read_started.elapsed());
                }
            }
        }
    }
}

#[tokio::test]
async fn the_rig_hands_over_a_hub_that_has_built_its_search_index() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The reads of the index (two seconds after the start) would otherwise fall into what a test measures.
    let Some(r) = rig("ready", |_| {}).await else {
        return;
    };
    assert_eq!(r.search_status().await, "ready");
    r.end().await;
}

/// A folder task in `lib.nvim` with a file beside its task file.
fn folder_task(vault: &Path, slug: &str) {
    let dir = vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(slug);
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join(format!("{slug}.md")),
        format!("---\ntitle: Folder task {slug}\nstatus: open\nprio: 2\n---\n\nA folder task.\n"),
    )
    .unwrap();
    std::fs::write(dir.join("asset.txt"), "beside the task").unwrap();
}

#[tokio::test]
async fn an_edit_of_a_task_file_reaches_the_stream_within_two_seconds() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let Some(mut r) = rig("edit", |_| {}).await else {
        return;
    };

    // The snapshot a client holds before the change.
    let before = r.get("/api/tasks/snapshot", &[]).await;
    let before_etag = before.header("etag").expect("an ETag").to_owned();

    // Change a task file the way an editor does: write it in place.
    let path = r
        .vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join("alpha.md");
    let text = std::fs::read_to_string(&path).unwrap();
    let edited = text.replacen("status: open", "status: doing", 1);
    assert_ne!(text, edited, "the fixture task has no status: open");
    let engine = r.engine_read().await;
    let started = Instant::now();
    std::fs::write(&path, edited).unwrap();

    let (change, during) = r
        .change_under_load(None, Duration::from_secs(10))
        .await
        .expect("an event");
    let took = started.elapsed();
    assert!(
        change["changed_ids"]
            .as_array()
            .unwrap()
            .iter()
            .any(|id| id == "lib.nvim/alpha"),
        "{change}"
    );
    assert_eq!(change["cause"], "fs");
    let limit = r.bound(engine, during).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");

    // The ETag moved, and a client that sends the old one gets the new document.
    let after = r
        .get("/api/tasks/snapshot", &[("If-None-Match", &before_etag)])
        .await;
    assert_eq!(after.status, 200, "{:?}", after.status);
    assert_ne!(after.header("etag"), Some(before_etag.as_str()));
    r.end().await;
}

#[tokio::test]
async fn a_folder_task_moved_through_the_write_route_is_in_the_event_and_the_snapshot_when_it_is_answered(
) {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    let slug = "folio-route";
    let Some(mut r) = rig("move-route", |v| folder_task(v, slug)).await else {
        return;
    };
    let old = format!("lib.nvim/{slug}");
    let new = format!("cascade.nvim/{slug}");
    assert!(r.ids().await.contains(&old), "the hub sees the folder task");

    let doc = r
        .post_ops(&format!(
            r#"{{"ops":[{{"op":"move_area","id":"{old}","to_area":"cascade.nvim"}}]}}"#
        ))
        .await;
    // The time to the answer is the engine's (it writes, then the route reads the vault again: two Neovim processes, as
    // slow as the machine). What the route promises is what holds at the answer: the snapshot and the event.
    let ids = r.ids().await;
    assert!(ids.contains(&new), "{ids:?}");
    assert!(!ids.contains(&old), "{ids:?}");
    assert_eq!(doc["results"][0]["outcome"], "moved", "{doc}");
    assert_eq!(doc["results"][0]["new_id"], new.as_str(), "{doc}");
    let moved = r
        .vault
        .join("cascade.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(slug);
    assert_eq!(
        std::fs::read_to_string(moved.join("asset.txt")).unwrap(),
        "beside the task",
        "the folder moved as a whole"
    );

    // The route refreshes the snapshot itself before it answers: the event is there already. Which of the two scans
    // gets to say its cause first is a race (the watcher of Linux is quick): "ops" from the route, or "fs".
    let (change, after) = r
        .change_naming(&new, Duration::from_secs(10))
        .await
        .expect("an event that names the new id");
    assert!(
        matches!(change["cause"].as_str(), Some("ops" | "fs")),
        "{change}"
    );
    // Sent before the answer: it is read at once, not after a scan of the watcher.
    assert!(
        after < Duration::from_secs(1),
        "the event came {after:?} after the answer"
    );
    r.end().await;
}

#[tokio::test]
async fn a_folder_task_moved_by_the_engine_beside_the_hub_reaches_the_stream_through_the_watcher() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The engine is called beside the hub, as Neovim does: the hub's own write route is not involved, so the only way
    // the hub can learn of the move is the watcher. Without it the event never comes (the periodic scan is slower).
    let slug = "folio-engine-move";
    let Some(mut r) = rig("engine-move", |v| folder_task(v, slug)).await else {
        return;
    };
    let old = format!("lib.nvim/{slug}");
    let new = format!("cascade.nvim/{slug}");
    assert!(r.ids().await.contains(&old), "the hub sees the folder task");

    // Measured before the change: a read after it would run beside the hub's own read of the change and slow both.
    let engine = r.engine_read().await;
    let doc = r
        .outside(
            Calls::Ops,
            &serde_json::json!({ "ops": [{ "op": "move_area", "id": old, "to_area": "cascade.nvim" }] }),
        )
        .await;
    // The clock starts when the engine has moved the folder: the watcher may see it from then on.
    let started = Instant::now();
    assert_eq!(doc["results"][0]["outcome"], "moved", "{doc}");
    let (change, during) = r
        .change_under_load(Some(&new), Duration::from_secs(10))
        .await
        .expect("an event that names the new id");
    assert_eq!(change["cause"], "fs", "{change}");
    let took = started.elapsed();
    let limit = r.bound(engine, during).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");
    let ids = r.ids().await;
    assert!(ids.contains(&new), "{ids:?}");
    assert!(!ids.contains(&old), "the old id is gone: {ids:?}");
    // The move made its checkpoint in the cache of this test: tests that move at once do not race for one folder.
    let checkpoints = cache_of(&r.home).join("lib.nvim").join("checkpoints");
    assert!(
        checkpoints.is_dir(),
        "the engine's checkpoints are not in the test's own cache {}",
        checkpoints.display()
    );
    r.end().await;
}

#[tokio::test]
async fn a_folder_task_finished_by_the_engine_beside_the_hub_reaches_the_stream_through_the_watcher(
) {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // `done` moves the folder task into the Backlog as a whole; the open id goes.
    let slug = "folio-engine-done";
    let Some(mut r) = rig("engine-done", |v| folder_task(v, slug)).await else {
        return;
    };
    let id = format!("lib.nvim/{slug}");
    assert!(r.ids().await.contains(&id), "the hub sees the folder task");

    let preview = r
        .outside(Calls::DonePreview, &serde_json::json!({ "id": id }))
        .await;
    let confirm = preview["confirm"]
        .as_str()
        .expect("a confirm token")
        .to_owned();
    let engine = r.engine_read().await;
    let doc = r
        .outside(
            Calls::Ops,
            &serde_json::json!({ "ops": [{ "op": "done", "id": id, "confirm": confirm }] }),
        )
        .await;
    let started = Instant::now();
    assert_eq!(doc["results"][0]["outcome"], "done", "{doc}");
    let (change, during) = r
        .change_under_load(Some(&id), Duration::from_secs(10))
        .await
        .expect("an event that names the finished id");
    assert_eq!(change["cause"], "fs", "{change}");
    let took = started.elapsed();
    let limit = r.bound(engine, during).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");
    let ids = r.ids().await;
    assert!(!ids.contains(&id), "the open id is gone: {ids:?}");
    r.end().await;
}

#[tokio::test]
async fn a_folder_task_renamed_from_outside_reaches_the_stream_as_a_whole_within_two_seconds() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // The engine run from Neovim moves the folder; the hub only watches. The
    // system reports the folder (on Linux: a rename in two halves, from and
    // to), never the task file in it.
    let slug = "folio-outside";
    let Some(mut r) = rig("move-outside", |v| folder_task(v, slug)).await else {
        return;
    };
    let old = format!("lib.nvim/{slug}");
    let new = format!("cascade.nvim/{slug}");
    assert!(r.ids().await.contains(&old), "the hub sees the folder task");

    let from = r
        .vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(slug);
    let to = r
        .vault
        .join("cascade.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(slug);
    let engine = r.engine_read().await;
    let started = Instant::now();
    std::fs::rename(&from, &to).unwrap();

    let (change, during) = r
        .change_under_load(Some(&new), Duration::from_secs(10))
        .await
        .expect("an event that names the new id");
    let took = started.elapsed();
    assert_eq!(change["cause"], "fs", "{change}");
    let limit = r.bound(engine, during).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");
    let ids = r.ids().await;
    assert!(ids.contains(&new), "{ids:?}");
    assert!(!ids.contains(&old), "the old id is gone: {ids:?}");
    r.end().await;
}

#[tokio::test]
async fn a_claim_written_beside_the_hub_reaches_the_stream_through_the_watcher() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // Neovim and the CLI keep a claim in `<vault>/.claims/<area>/<slug>.json`, a hidden folder of the vault root the
    // hub does not write. The engine counts the claims in the `rev`: the only way the hub learns of one in time is the
    // watcher (the periodic scan comes after 45 s, the wait here is 10 s).
    let Some(mut r) = rig("claim", |_| {}).await else {
        return;
    };
    let id = "lib.nvim/alpha";
    let before = r.get("/api/tasks/snapshot", &[]).await;
    let before_etag = before.header("etag").expect("an ETag").to_owned();

    let engine = r.engine_read().await;
    let folder = r.vault.join(".claims").join("lib.nvim");
    std::fs::create_dir_all(&folder).unwrap();
    let started = Instant::now();
    std::fs::write(
        folder.join("alpha.json"),
        "{\n  \"by\": \"someone-else\",\n  \"note\": null,\n  \"since\": \"2026-01-01T00:00:00Z\",\n  \"until\": \"2099-01-01T00:00:00Z\"\n}\n",
    )
    .unwrap();

    let (change, during) = r
        .change_under_load(None, Duration::from_secs(10))
        .await
        .expect("an event for the claim");
    let took = started.elapsed();
    assert_eq!(change["cause"], "fs", "{change}");
    let limit = r.bound(engine, during).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");

    // The snapshot is a new one, and its entry of the task carries the claim.
    let after = r
        .get("/api/tasks/snapshot", &[("If-None-Match", &before_etag)])
        .await;
    assert_eq!(after.status, 200, "{:?}", after.status);
    let doc: Value = serde_json::from_str(&after.body).expect("a snapshot");
    let task = doc["tasks"]
        .as_array()
        .expect("tasks")
        .iter()
        .find(|t| t["id"] == id)
        .expect("the claimed task");
    assert_eq!(task["claim"]["by"], "someone-else", "{task}");
    r.end().await;
}

#[tokio::test]
async fn a_claim_in_the_shared_git_folder_of_a_linked_worktree_reaches_the_stream_through_the_watcher(
) {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // tasks.nvim keeps the claims in the git folder all worktrees of a clone share (`claims.dir`). When the vault is a
    // linked worktree, that folder lies outside it: a claim made in another worktree of the clone is written there,
    // and only a watcher of that folder tells the hub in time (the periodic scan comes after 45 s, the wait is 10 s).
    // The layout is the one `git worktree add` makes; the engine and the hub read it without a git process.
    let main = Scratch::new("real-events-shared-claim-main");
    let common = main.join(".git");
    let own = common.join("worktrees").join("vault");
    std::fs::create_dir_all(&own).unwrap();
    std::fs::write(common.join("HEAD"), "ref: refs/heads/main\n").unwrap();
    std::fs::write(own.join("HEAD"), "ref: refs/heads/vault\n").unwrap();
    std::fs::write(own.join("commondir"), "../..\n").unwrap();
    let link = own.clone();
    let Some(mut r) = rig("shared-claim", move |vault| {
        std::fs::write(vault.join(".git"), format!("gitdir: {}\n", link.display())).unwrap();
        std::fs::write(
            link.join("gitdir"),
            format!("{}\n", vault.join(".git").display()),
        )
        .unwrap();
    })
    .await
    else {
        return;
    };
    let id = "lib.nvim/alpha";
    let before = r.get("/api/tasks/snapshot", &[]).await;
    let before_etag = before.header("etag").expect("an ETag").to_owned();

    let engine = r.engine_read().await;
    let folder = common.join(".claims").join("lib.nvim");
    std::fs::create_dir_all(&folder).unwrap();
    let started = Instant::now();
    std::fs::write(
        folder.join("alpha.json"),
        "{\n  \"by\": \"another-worktree\",\n  \"note\": null,\n  \"since\": \"2026-01-01T00:00:00Z\",\n  \"until\": \"2099-01-01T00:00:00Z\"\n}\n",
    )
    .unwrap();

    let (change, during) = r
        .change_under_load(None, Duration::from_secs(10))
        .await
        .expect("an event for the claim in the shared git folder");
    let took = started.elapsed();
    assert_eq!(change["cause"], "fs", "{change}");
    let limit = r.bound(engine, during).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");

    // The snapshot is a new one, and its entry of the task carries the claim the engine read from the shared folder.
    let after = r
        .get("/api/tasks/snapshot", &[("If-None-Match", &before_etag)])
        .await;
    assert_eq!(after.status, 200, "{:?}", after.status);
    let doc: Value = serde_json::from_str(&after.body).expect("a snapshot");
    let task = doc["tasks"]
        .as_array()
        .expect("tasks")
        .iter()
        .find(|t| t["id"] == id)
        .expect("the claimed task");
    assert_eq!(task["claim"]["by"], "another-worktree", "{task}");
    r.end().await;
}

#[tokio::test]
async fn a_change_only_in_the_backlog_reaches_the_stream_as_its_own_event() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // `tasks set <id> ci=green` on a finished task (or a CI watcher that sets it) writes only in the Backlog. The
    // snapshot holds the open tasks and stays as it was, so the store tells nobody; the page's count of the finished
    // tasks whose CI is open or red must still hear of it.
    let Some(mut r) = rig("backlog", |_| {}).await else {
        return;
    };
    let before = r.get("/api/tasks/snapshot", &[]).await;
    let before_etag = before.header("etag").expect("an ETag").to_owned();

    let path = r
        .vault
        .join("cascade.nvim")
        .join("Backlog")
        .join("TASKS")
        .join("2026-01-02_no-effort.md");
    let text = std::fs::read_to_string(&path).unwrap();
    let edited = text.replacen("status: done\n", "status: done\nci: green\n", 1);
    assert_ne!(text, edited, "the fixture task has no status: done");
    let engine = r.engine_read().await;
    let started = Instant::now();
    std::fs::write(&path, edited).unwrap();

    let deadline = Duration::from_secs(10);
    let event = loop {
        let left = deadline
            .checked_sub(started.elapsed())
            .expect("an event finished within ten seconds");
        let message = r.sse.next(left).await.expect("the stream goes on");
        if message.starts_with("event: finished\n") {
            break message;
        }
    };
    let took = started.elapsed();
    let data: Value = serde_json::from_str(
        event
            .strip_prefix("event: finished\ndata: ")
            .and_then(|m| m.strip_suffix("\n\n"))
            .expect("one data line"),
    )
    .unwrap();
    assert_eq!(data["seq"], 1, "{event}");
    // No read of the engine stands between the change and this event: the bound of the concept, and what the machine is
    // slower than idle.
    let limit = r.bound(engine, Duration::ZERO).await;
    assert!(took < limit, "took {took:?}, bound {limit:?}");

    // The snapshot of the open tasks did not change: a client need not read it again.
    let after = r
        .get("/api/tasks/snapshot", &[("If-None-Match", &before_etag)])
        .await;
    assert_eq!(after.status, 304, "{:?}", after.status);
    r.end().await;
}

#[tokio::test]
async fn a_day_file_written_outside_the_hub_reaches_the_stream_as_its_own_event() {
    let _one_at_a_time = ONE_AT_A_TIME.lock().await;
    // An editor, Neovim or a sync writes `<area>/TIME/<day>.md` or `<area>/STUDY/<day>.md`: no revision of the engine
    // knows these files, so an open calendar hears of it only by this event.
    let Some(mut r) = rig("times", |_| {}).await else {
        return;
    };
    let before = r.get("/api/tasks/snapshot", &[]).await;
    let etag = before.header("etag").expect("an ETag").to_owned();
    for folder in ["TIME", "STUDY"] {
        // what the system still tells of the folder before belongs to that one
        while r.sse.next(Duration::from_secs(1)).await.is_some() {}
        let dir = r.vault.join("cascade.nvim").join(folder);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("2026-01-02.md"),
            "---\ndate: 2026-01-02\n---\n\n- 09:00-10:00 work: Alpha\n",
        )
        .unwrap();
        let started = Instant::now();
        let event = loop {
            let left = Duration::from_secs(10)
                .checked_sub(started.elapsed())
                .expect("an event time within ten seconds");
            let message = r.sse.next(left).await.expect("the stream goes on");
            if message.starts_with("event: time\n") {
                break message;
            }
        };
        // a count, no path and no title
        assert!(
            event.starts_with("event: time\ndata: {\"seq\":"),
            "{folder}: {event}"
        );
        assert!(!event.contains("cascade"), "{event}");
    }
    let after = r
        .get("/api/tasks/snapshot", &[("If-None-Match", &etag)])
        .await;
    assert_eq!(after.status, 304, "{:?}", after.status);
    r.end().await;
}
