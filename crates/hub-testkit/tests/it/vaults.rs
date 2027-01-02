//! The vault routes: the list shows names and the last part of a folder, adding
//! must be confirmed, choosing a vault swaps what the hub reads (the snapshot,
//! the streams that were open), and a vault that does not work changes nothing.

use crate::common;

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use common::Sse;
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::Value;
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::Env;
use tasks_hub::engine::{CliEngine, CliEngineConfig, Engine};
use tasks_hub::server::{
    start, start_with, BoxFuture, Extras, HubStatus, Limits, RunningServer, ServerConfig,
    VaultAdmin, VaultInfo, VaultList, VaultTarget, WatchConfig,
};
use tasks_hub::store::RefreshOptions;

fn engine_for(vault: &Path) -> Arc<dyn Engine> {
    Arc::new(CliEngine::new(CliEngineConfig {
        dialect: tasks_hub::engine::DIALECT,
        nvim: PathBuf::from(env!("CARGO_BIN_EXE_fake-nvim")),
        script: vault.join("scripts").join("tasks.lua"),
        vault: vault.to_path_buf(),
        lib_dir: None,
        extra_areas: vec![],
        env: Env::from_process(),
        timeout: Duration::from_secs(10),
        max_queue: 16,
        max_reply_bytes: 4 * 1024 * 1024,
    }))
}

/// The classes of `alpha.nvim` in a vault: the same name in both vaults, `internal` in one and `private` in the other.
fn classes_of(vault: &str) -> Arc<AreaPolicy> {
    let class = if vault == "b" {
        tasks_hub::classes::Class::Private
    } else {
        tasks_hub::classes::Class::Internal
    };
    let entry = tasks_hub::classes::Entry { class, repo: None };
    Arc::new(
        AreaPolicy::new(std::collections::BTreeMap::from([(
            "alpha.nvim".to_owned(),
            entry,
        )]))
        .unwrap(),
    )
}

/// A list of vaults kept in memory: `a` is read first, `b` is a second vault
/// with more tasks, `broken` cannot be read.
struct Fake {
    a: PathBuf,
    b: PathBuf,
    active: Mutex<String>,
    added: Mutex<Vec<String>>,
    moved: Mutex<Vec<String>>,
    /// The variables the engine gets (`engine_vars`); set when a list is taken.
    vars: Mutex<Vec<String>>,
    /// The engine does not start anew while this is set (`restart`).
    restart_fails: std::sync::atomic::AtomicBool,
}

/// The list of the variables the engine gets: `RULES_VAULT` is set in this "environment", the others are not. A new
/// list starts the engine anew, in vault b (so the page reads other tasks afterwards); `FAILS` stands for a list the
/// engine does not start with.
impl tasks_hub::enginevars::EngineVarsAdmin for Fake {
    fn list(&self) -> Vec<(String, bool)> {
        self.vars
            .lock()
            .unwrap()
            .iter()
            .map(|n| (n.clone(), n == "RULES_VAULT"))
            .collect()
    }

    fn set(&self, names: Vec<String>) -> BoxFuture<'_, Result<VaultTarget, String>> {
        Box::pin(async move {
            if names.iter().any(|n| n == "FAILS") {
                return Err("the engine does not start with these variables".to_owned());
            }
            *self.vars.lock().unwrap() = names;
            Ok(VaultTarget {
                engine: Some(engine_for(&self.b)),
                status: HubStatus {
                    engine_ready: true,
                    problem: None,
                    capabilities: Vec::new(),
                },
                vault: Some(self.b.clone()),
                policy: None,
            })
        })
    }

    /// The engine started anew: in vault b, with the capability `restarted`, so a test sees the new one answer.
    fn restart(&self) -> BoxFuture<'_, Result<VaultTarget, String>> {
        Box::pin(async move {
            if self
                .restart_fails
                .load(std::sync::atomic::Ordering::Relaxed)
            {
                return Err(
                    "the engine does not start anew; the one before still answers".to_owned(),
                );
            }
            Ok(VaultTarget {
                engine: Some(engine_for(&self.b)),
                status: HubStatus {
                    engine_ready: true,
                    problem: None,
                    capabilities: vec!["restarted".to_owned()],
                },
                vault: Some(self.b.clone()),
                policy: None,
            })
        })
    }
}

impl VaultAdmin<VaultTarget> for Fake {
    fn list(&self) -> VaultList {
        let mut vaults = vec![
            VaultInfo {
                name: "main".to_owned(),
                label: self.a.file_name().unwrap().to_string_lossy().into_owned(),
                main: true,
            },
            VaultInfo {
                name: "b".to_owned(),
                label: self.b.file_name().unwrap().to_string_lossy().into_owned(),
                main: false,
            },
        ];
        for name in self.added.lock().unwrap().iter() {
            vaults.push(VaultInfo {
                name: name.clone(),
                label: name.clone(),
                main: false,
            });
        }
        VaultList {
            active: self.active.lock().unwrap().clone(),
            vaults,
        }
    }

    fn add<'a>(&'a self, name: &'a str, _path: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            if name == "bad" {
                return Err("the name is not fit".to_owned());
            }
            self.added.lock().unwrap().push(name.to_owned());
            Ok(())
        })
    }

    fn remove<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            if *self.active.lock().unwrap() == name {
                return Err("the vault that is read cannot be removed".to_owned());
            }
            self.added.lock().unwrap().retain(|n| n != name);
            Ok(())
        })
    }

    // The vault that is read "moves" to the folder of b (so the page reads other tasks afterwards); another
    // vault only has its folder noted.
    fn update<'a>(
        &'a self,
        name: &'a str,
        path: &'a str,
    ) -> BoxFuture<'a, Result<Option<VaultTarget>, String>> {
        Box::pin(async move {
            if path.ends_with("nowhere") {
                return Err("this vault cannot be read there (vault_empty)".to_owned());
            }
            self.moved.lock().unwrap().push(name.to_owned());
            if *self.active.lock().unwrap() != name {
                return Ok(None);
            }
            // the engine of the new folder, with a capability of its own, so a test sees it answer `hello`
            Ok(Some(VaultTarget {
                engine: Some(engine_for(&self.b)),
                status: HubStatus {
                    engine_ready: true,
                    problem: None,
                    capabilities: vec!["moved".to_owned()],
                },
                vault: Some(self.b.clone()),
                policy: None,
            }))
        })
    }

    fn select<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<VaultTarget, String>> {
        Box::pin(async move {
            // The vault b takes a while to start, as an engine does.
            if name == "b" {
                tokio::time::sleep(Duration::from_millis(250)).await;
            }
            let vault = match name {
                "main" => &self.a,
                "b" => &self.b,
                _ => return Err("this vault cannot be read (vault_empty)".to_owned()),
            };
            *self.active.lock().unwrap() = name.to_owned();
            Ok(VaultTarget {
                engine: Some(engine_for(vault)),
                status: HubStatus {
                    engine_ready: true,
                    problem: None,
                    capabilities: Vec::new(),
                },
                vault: Some(vault.clone()),
                policy: Some(classes_of(name)),
            })
        })
    }
}

struct Rig {
    server: RunningServer,
    token: String,
    fake: Arc<Fake>,
    folder: String,
    // Last: the folders are removed after the server, which reads them.
    _dirs: (Scratch, Scratch),
}

fn vault(name: &str, n: u32) -> Scratch {
    let dir = Scratch::new(&format!("vaults-{name}"));
    std::fs::create_dir_all(dir.join("alpha.nvim").join("ROADMAP").join("tasks")).unwrap();
    std::fs::write(dir.join(".fake-n"), n.to_string()).unwrap();
    dir
}

async fn rig(name: &str, with_admin: bool) -> Rig {
    rig_with(name, with_admin, classes_of("main")).await
}

/// A hub whose first vault has the classes `policy`.
async fn rig_with(name: &str, with_admin: bool, policy: Arc<AreaPolicy>) -> Rig {
    let a_dir = vault(&format!("{name}-a"), 1);
    let b_dir = vault(&format!("{name}-b"), 4);
    let a = a_dir.to_path_buf();
    let fake = Arc::new(Fake {
        a: a.clone(),
        b: b_dir.to_path_buf(),
        active: Mutex::new("main".to_owned()),
        added: Mutex::new(Vec::new()),
        moved: Mutex::new(Vec::new()),
        vars: Mutex::new(vec!["RULES_VAULT".to_owned()]),
        restart_fails: std::sync::atomic::AtomicBool::new(false),
    });
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let cfg = ServerConfig {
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
        engine: Some(engine_for(&a)),
        policy,
        usage: None,
        ui: tasks_hub::ui::UiFiles::none(),
        watch: Some(WatchConfig {
            vault: a.clone(),
            refresh: RefreshOptions {
                debounce: Duration::from_millis(100),
                max_wait: Duration::from_secs(1),
                interval: Duration::from_secs(300),
            },
        }),
    };
    let server = if with_admin {
        let admin: Arc<dyn VaultAdmin<VaultTarget>> =
            Arc::clone(&fake) as Arc<dyn VaultAdmin<VaultTarget>>;
        start_with(
            cfg,
            Extras {
                takt: None,
                login: None,
                keep_running: None,
                brief_mine: None,
                phone_view: None,
                reading: None,
                cloud: None,
                engine_vars: Some(
                    Arc::clone(&fake) as Arc<dyn tasks_hub::enginevars::EngineVarsAdmin>
                ),
                family: None,
                agent: None,
                first_start: None,
                github: None,
                all_vaults: None,
                other_vaults: None,
                sheet_run: None,
                testing: None,
                upload_dir: None,
                upload_max_bytes: None,
                upload_engine: None,
                attach_dirs: Vec::new(),
                snapshot_root: None,
                vaults: Some(admin),
                opener: None,
                repos: None,
                calendars: None,
                time_export: None,
                time_feed: None,
                mail: None,
                mail_account: None,
                meetings: None,
                repo_status: None,
                vault_sync: None,
                tailnet: None,
                push: None,
                past_the_guard: Vec::new(),
                look_at_areas: false,
                as_server: false,
            },
        )
        .await
        .unwrap()
    } else {
        start(cfg).await.unwrap()
    };
    let port = server.addr().port();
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
    let folder = a.parent().unwrap().to_string_lossy().into_owned();
    Rig {
        server,
        token,
        fake,
        folder,
        _dirs: (a_dir, b_dir),
    }
}

const JSON: &str = "application/json";

async fn post(r: &Rig, path: &str, body: &str, session: bool) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let mut headers: Vec<(&str, &str)> = vec![("Content-Type", JSON), ("Origin", &origin)];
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

async fn get(r: &Rig, path: &str) -> (u16, String) {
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
    (reply.status, reply.body)
}

/// The capabilities `hello` names: those of the engine that answers now.
async fn capabilities(r: &Rig) -> Value {
    let (status, body) = get(r, "/api/tasks/hello").await;
    assert_eq!(status, 200, "{body}");
    serde_json::from_str::<Value>(&body).unwrap()["engine"]["capabilities"].clone()
}

async fn listed(r: &Rig) -> usize {
    let (status, body) = get(r, "/api/tasks/snapshot").await;
    assert_eq!(status, 200, "{body}");
    serde_json::from_str::<Value>(&body).unwrap()["tasks"]
        .as_array()
        .unwrap()
        .len()
}

#[tokio::test]
async fn a_hub_without_a_list_of_vaults_says_so() {
    let r = rig("none", false).await;
    let (status, body) = get(&r, "/api/vaults").await;
    assert_eq!(status, 404, "{body}");
    assert!(body.contains("vaults_unavailable"));
    assert_eq!(
        post(&r, "/api/vaults/select", r#"{"name":"b"}"#, true)
            .await
            .0,
        404
    );
}

#[tokio::test]
async fn the_list_names_the_vaults_and_shows_no_path() {
    let r = rig("list", true).await;
    let (status, body) = get(&r, "/api/vaults").await;
    assert_eq!(status, 200, "{body}");
    let doc: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(doc["active"], "main");
    let names: Vec<&str> = doc["vaults"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["main", "b"]);
    assert!(!body.contains(&r.folder), "the list names a folder: {body}");
    // No session, no list.
    let reply = patient::request(r.server.addr().port(), "GET", "/api/vaults", &[], "")
        .await
        .unwrap();
    assert_eq!(reply.status, 401);
}

#[tokio::test]
async fn choosing_a_vault_changes_what_is_read_and_ends_the_streams_of_the_old_one() {
    let r = rig("select", true).await;
    assert_eq!(listed(&r).await, 2, "vault a has the tasks 0 and 1");
    let mut stream = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    assert!(
        stream.next(Duration::from_secs(5)).await.is_some(),
        "the hello of the stream"
    );

    let (status, doc) = post(&r, "/api/vaults/select", r#"{"name":"b"}"#, true).await;
    assert_eq!((status, doc["active"].as_str()), (200, Some("b")), "{doc}");
    assert_eq!(listed(&r).await, 5, "vault b has the tasks 0 to 4");
    assert!(
        stream.ended(Duration::from_secs(5)).await,
        "the stream of the old vault is still open"
    );
    // The new vault has a stream of its own.
    let mut again = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    assert!(again.next(Duration::from_secs(5)).await.is_some());
    let (_, body) = get(&r, "/api/vaults").await;
    assert_eq!(serde_json::from_str::<Value>(&body).unwrap()["active"], "b");
}

/// The classes of a hub that runs as a server: `alpha.nvim` is `internal`, any other area has no class.
fn server_classes() -> Arc<AreaPolicy> {
    let entry = tasks_hub::classes::Entry {
        class: tasks_hub::classes::Class::Internal,
        repo: None,
    };
    Arc::new(
        AreaPolicy::new(std::collections::BTreeMap::from([(
            "alpha.nvim".to_owned(),
            entry,
        )]))
        .unwrap()
        .all_released(true),
    )
}

/// The routes that answer with something of the vault, from the engine or from what the hub holds.
const READS: [&str; 5] = [
    "/api/tasks/snapshot",
    "/api/tasks/areas",
    "/api/tasks/next",
    "/api/tasks/task?id=alpha.nvim/t-0",
    "/api/tasks/search?q=t",
];

/// `hello` of the hub: whether the engine is ready and what its problem is.
async fn readiness(r: &Rig) -> (Value, Value) {
    let (status, body) = get(r, "/api/tasks/hello").await;
    assert_eq!(status, 200, "{body}");
    let engine = serde_json::from_str::<Value>(&body).unwrap()["engine"].clone();
    (engine["ready"].clone(), engine["problem"].clone())
}

/// A pull brings an area nobody decided on while the hub runs: the vault closes, what the hub held before is not
/// answered any more, and it opens again when the area is gone.
#[tokio::test]
async fn on_a_server_a_new_area_without_a_class_closes_the_vault_that_is_read() {
    let r = rig_with("server-late", true, server_classes()).await;
    let vault = r.fake.a.clone();
    std::fs::write(vault.join(".fake-areas-folders"), "").unwrap();
    assert_eq!(listed(&r).await, 2, "every area is released");
    assert_eq!(readiness(&r).await, (Value::Bool(true), Value::Null));

    std::fs::create_dir_all(vault.join("late.nvim").join("ROADMAP")).unwrap();
    for route in READS {
        let (status, body) = get(&r, route).await;
        assert_eq!(status, 503, "{route}: {body}");
        assert!(body.contains("areas_not_released"), "{route}: {body}");
        assert!(
            !body.contains("late.nvim"),
            "{route} names the area: {body}"
        );
    }
    assert_eq!(
        readiness(&r).await,
        (Value::Bool(false), Value::from("areas_not_released"))
    );

    std::fs::remove_dir_all(vault.join("late.nvim")).unwrap();
    assert_eq!(listed(&r).await, 2, "the area is gone");
    assert_eq!(readiness(&r).await, (Value::Bool(true), Value::Null));
}

/// What outlives an area or lies beside the areas: the rows of an area that left the vault stay in the series, and a
/// link of a report may lead to any file of the vault. A server reads the series for the areas there are, and gives a
/// file only out of an area.
#[tokio::test]
async fn on_a_server_the_series_and_the_files_are_those_of_the_areas_there_are() {
    for server in [true, false] {
        let classes = if server {
            server_classes()
        } else {
            Arc::new(AreaPolicy::default())
        };
        let r = rig_with(&format!("server-series-{server}"), true, classes).await;
        let vault = r.fake.a.clone();
        std::fs::write(vault.join(".fake-areas-folders"), "").unwrap();
        std::fs::create_dir_all(vault.join("alpha.nvim").join("ROADMAP")).unwrap();
        std::fs::create_dir_all(vault.join("notes")).unwrap();
        for file in ["alpha.nvim/a.txt", "notes/b.txt"] {
            std::fs::write(vault.join(file), "text").unwrap();
        }
        let targets = [
            "alpha.nvim/a.txt",
            "notes/b.txt",
            "alpha.nvim/link.txt",
            "alpha.nvim/../notes/b.txt",
            r"alpha.nvim\..\notes\b.txt",
        ];
        let refs = targets.map(|t| serde_json::json!({ "kind": "file", "target": t }));
        std::fs::write(
            vault.join(".fake-merge-report.json"),
            serde_json::json!({ "refs": refs }).to_string(),
        )
        .unwrap();
        std::fs::write(
            vault.join(".fake-merge-history.json"),
            r#"{"area":"what was asked"}"#,
        )
        .unwrap();

        let status = |route: &'static str| {
            let r = &r;
            async move { get(r, route).await.0 }
        };
        let gone = if server { 404 } else { 200 };
        assert_eq!(status("/api/tasks/history?area=gone.nvim").await, gone);
        assert_eq!(status("/api/tasks/history?area=alpha.nvim").await, 200);
        let (code, body) = get(&r, "/api/tasks/history").await;
        assert_eq!(code, 200, "{body}");
        assert_eq!(body.contains("what was asked"), !server, "{body}");
        assert_eq!(
            status("/api/tasks/learn_history?areas=alpha.nvim/gone.nvim").await,
            404
        );
        assert_eq!(status("/api/tasks/learn_history").await, 200);
        let asked = |method: &str| {
            std::fs::read_to_string(vault.join(format!(".fake-calls-{method}"))).unwrap()
        };
        let last = |method: &str| asked(method).lines().last().unwrap().to_owned();
        assert_eq!(
            last("history").contains(r#""area":"alpha.nvim""#),
            server,
            "{}",
            asked("history")
        );
        assert_eq!(
            last("learn_history").contains(r#""areas":["alpha.nvim"]"#),
            server,
            "{}",
            asked("learn_history")
        );
        assert_eq!(asked("history").contains("gone.nvim"), !server);
        assert_eq!(asked("learn_history").contains("gone.nvim"), !server);

        let file = "/api/tasks/report_file?id=alpha.nvim/x&file=";
        assert_eq!(get(&r, &format!("{file}alpha.nvim/a.txt")).await.0, 200);
        assert_eq!(get(&r, &format!("{file}notes/b.txt")).await.0, gone);
        // A way out of the area is no plain path, although the report names it.
        for way in [
            "alpha.nvim/../notes/b.txt",
            "alpha.nvim/%2e%2e/notes/b.txt",
            "alpha.nvim/..%2fnotes/b.txt",
            "alpha.nvim%5c..%5cnotes%5cb.txt",
        ] {
            assert_eq!(get(&r, &format!("{file}{way}")).await.0, 400, "{way}");
        }
        // A link in the area to a file beside it. A system that makes no link here (Windows without the right for it)
        // has nothing to check.
        let link = vault.join("alpha.nvim").join("link.txt");
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(vault.join("notes").join("b.txt"), &link);
        #[cfg(not(windows))]
        let made = std::os::unix::fs::symlink(vault.join("notes").join("b.txt"), &link);
        if made.is_ok() {
            let (code, body) = get(&r, &format!("{file}alpha.nvim/link.txt")).await;
            assert_eq!(code, gone, "{body}");
        }
    }
}

/// The same new area on the person's own machine: nothing closes.
#[tokio::test]
async fn without_the_server_a_new_area_without_a_class_closes_nothing() {
    let r = rig("server-off", true).await;
    let vault = r.fake.a.clone();
    std::fs::write(vault.join(".fake-areas-folders"), "").unwrap();
    std::fs::create_dir_all(vault.join("late.nvim").join("ROADMAP")).unwrap();
    assert_eq!(listed(&r).await, 2);
    assert_eq!(readiness(&r).await, (Value::Bool(true), Value::Null));
}

#[tokio::test]
async fn the_engine_variables_are_named_without_values_and_a_new_list_starts_the_engine_anew() {
    let r = rig("engine-vars", true).await;
    let route = "/api/tasks/engine_vars";
    let (status, body) = get(&r, route).await;
    assert_eq!(status, 200, "{body}");
    let doc: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(
        doc["vars"],
        serde_json::json!([{ "name": "RULES_VAULT", "set": true }])
    );
    assert_eq!(doc["defaults"], serde_json::json!(["RULES_VAULT"]));
    assert_eq!(listed(&r).await, 2, "vault a has the tasks 0 and 1");

    // a new list: kept, and the engine started anew (the fake starts it in vault b)
    let (status, doc) = post(&r, route, r#"{"vars":["RULES_VAULT","OTHER_ONE"]}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["vars"],
        serde_json::json!([{ "name": "RULES_VAULT", "set": true }, { "name": "OTHER_ONE", "set": false }])
    );
    assert_eq!(listed(&r).await, 5, "the new engine answers");

    // what is not a list of names is refused, and so is one the engine does not start with: nothing changes
    for bad in [
        r#"{"vars":["A=B"]}"#,
        r#"{"vars":["X","x"]}"#,
        r#"{"vars":"X"}"#,
        r#"{"vars":["X"],"values":{"X":"1"}}"#,
        "nonsense",
    ] {
        let (status, doc) = post(&r, route, bad, true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (400, Some("bad_engine_vars")),
            "{bad}"
        );
    }
    let (status, doc) = post(&r, route, r#"{"vars":["FAILS"]}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("engine_vars_refused")),
        "{doc}"
    );
    assert_eq!(
        post(&r, route, r#"{"vars":[]}"#, false).await.0,
        401,
        "a session comes first"
    );
    let (_, body) = get(&r, route).await;
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["vars"],
        serde_json::json!([{ "name": "RULES_VAULT", "set": true }, { "name": "OTHER_ONE", "set": false }]),
        "a refused request changed nothing"
    );
    // the longest list goes through (32 names of 64 bytes); a body larger than any list is refused before it is read
    let longest: Vec<String> = (0..32)
        .map(|i| format!("V{i:02}{}", "A".repeat(61)))
        .collect();
    let body = serde_json::json!({ "vars": longest }).to_string();
    let (status, doc) = post(&r, route, &body, true).await;
    assert_eq!(
        status,
        200,
        "the longest list ({} bytes): {doc}",
        body.len()
    );
    let large = format!(r#"{{"vars":["{}"]}}"#, "A".repeat(5000));
    assert_eq!(post(&r, route, &large, true).await.0, 413, "a body of 5 KB");
}

#[tokio::test]
async fn the_engine_is_started_anew_by_the_one_action_of_control_and_a_refusal_keeps_the_old_one() {
    let r = rig("control", true).await;
    let route = "/api/tasks/control";
    let (status, body) = get(&r, route).await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap(),
        serde_json::json!({ "engine": { "ready": true, "problem": null }, "actions": ["restart_engine"] })
    );
    assert_eq!(listed(&r).await, 2, "vault a has the tasks 0 and 1");
    assert_eq!(capabilities(&r).await, serde_json::json!([]));

    // only the one action, and only it, is taken; nothing changes
    for bad in [
        r#"{"action":"stop"}"#,
        r#"{"action":"restart_engine","vault":"b"}"#,
        r#"{"action":1}"#,
        r#"["restart_engine"]"#,
        "nonsense",
    ] {
        let (status, doc) = post(&r, route, bad, true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (400, Some("bad_action")),
            "{bad}"
        );
    }
    assert_eq!(
        post(&r, route, r#"{"action":"restart_engine"}"#, false)
            .await
            .0,
        401,
        "a session comes first"
    );
    assert_eq!(listed(&r).await, 2, "a refused request started nothing");

    // an engine that does not start: 409, the old one answers on
    r.fake
        .restart_fails
        .store(true, std::sync::atomic::Ordering::Relaxed);
    let (status, doc) = post(&r, route, r#"{"action":"restart_engine"}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("restart_refused")),
        "{doc}"
    );
    assert_eq!(listed(&r).await, 2, "the old engine answers on");
    assert_eq!(capabilities(&r).await, serde_json::json!([]));

    // the action: the new engine answers (the fake starts it in vault b)
    r.fake
        .restart_fails
        .store(false, std::sync::atomic::Ordering::Relaxed);
    let (status, doc) = post(&r, route, r#"{"action":"restart_engine"}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["engine"]["ready"], true, "{doc}");
    assert_eq!(listed(&r).await, 5, "the new engine answers");
    assert_eq!(
        capabilities(&r).await,
        serde_json::json!(["restarted"]),
        "hello names what the new engine can"
    );
    let large = format!(r#"{{"action":"{}"}}"#, "A".repeat(5000));
    assert_eq!(post(&r, route, &large, true).await.0, 413, "a body of 5 KB");
}

#[tokio::test]
async fn a_hub_without_settings_offers_no_action_of_control() {
    let r = rig("control-none", false).await;
    let (status, body) = get(&r, "/api/tasks/control").await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(
        serde_json::from_str::<Value>(&body).unwrap()["actions"],
        serde_json::json!([])
    );
    let (status, doc) = post(
        &r,
        "/api/tasks/control",
        r#"{"action":"restart_engine"}"#,
        true,
    )
    .await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("control_unavailable")),
        "{doc}"
    );
}

#[tokio::test]
async fn a_hub_without_settings_offers_no_list_of_engine_variables() {
    let r = rig("engine-vars-none", false).await;
    let (status, _) = get(&r, "/api/tasks/engine_vars").await;
    assert_eq!(status, 404);
}

#[tokio::test]
async fn a_vault_that_cannot_be_read_is_refused_and_the_old_one_stays() {
    let r = rig("refuse", true).await;
    let (status, doc) = post(&r, "/api/vaults/select", r#"{"name":"nowhere"}"#, true).await;
    assert_eq!(status, 400);
    assert_eq!(doc["error"]["code"], "vault_refused");
    assert_eq!(listed(&r).await, 2, "still the first vault");
}

#[tokio::test]
async fn adding_must_be_confirmed_and_the_form_is_checked() {
    let r = rig("add", true).await;
    let folder = r.folder.replace('\\', "/");
    let body = |extra: &str| format!(r#"{{"name":"n1","path":"{folder}"{extra}}}"#);
    // Without the confirmation nothing is added.
    for bad in [
        body(""),
        body(r#","confirm":false"#),
        body(r#","confirm":"yes""#),
        body(r#","confirm":true,"surprise":1"#),
        r#"[1]"#.to_owned(),
        "{not json".to_owned(),
        format!(r#"{{"name":"","path":"{folder}","confirm":true}}"#),
        format!(r#"{{"name":"a\u0007b","path":"{folder}","confirm":true}}"#),
    ] {
        let (status, _) = post(&r, "/api/vaults/add", &bad, true).await;
        assert_eq!(status, 400, "{bad}");
    }
    assert!(
        r.fake.added.lock().unwrap().is_empty(),
        "something was added"
    );
    // No session: the credential comes before everything else.
    let (status, _) = post(&r, "/api/vaults/add", &body(r#","confirm":true"#), false).await;
    assert_eq!(status, 401);
    // The program refuses a name: its reason is told, nothing is added.
    let refused = format!(r#"{{"name":"bad","path":"{folder}","confirm":true}}"#);
    let (status, doc) = post(&r, "/api/vaults/add", &refused, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (400, Some("vault_refused"))
    );
    // Confirmed: added, and the list has it.
    let (status, _) = post(&r, "/api/vaults/add", &body(r#","confirm":true"#), true).await;
    assert_eq!(status, 200);
    let (_, list) = get(&r, "/api/vaults").await;
    assert!(list.contains("\"n1\""), "{list}");
    // Removing the vault that is read is refused, another one goes.
    let (status, _) = post(&r, "/api/vaults/remove", r#"{"name":"main"}"#, true).await;
    assert_eq!(status, 400);
    let (status, _) = post(&r, "/api/vaults/remove", r#"{"name":"n1"}"#, true).await;
    assert_eq!(status, 200);
    let (_, list) = get(&r, "/api/vaults").await;
    assert!(!list.contains("\"n1\""), "{list}");
}

#[tokio::test]
async fn moving_the_vault_that_is_read_reads_the_new_folder_and_ends_the_old_streams() {
    let r = rig("move", true).await;
    let folder = r.folder.replace('\\', "/");
    let body = |name: &str, path: &str, extra: &str| {
        format!(r#"{{"name":"{name}","path":"{path}"{extra}}}"#)
    };
    // Not confirmed, or with a field the route does not know: nothing moves.
    for bad in [
        body("main", &folder, ""),
        body("main", &folder, r#","confirm":false"#),
        body("main", &folder, r#","confirm":true,"surprise":1"#),
    ] {
        let (status, _) = post(&r, "/api/vaults/update", &bad, true).await;
        assert_eq!(status, 400, "{bad}");
    }
    // No session: the credential comes first.
    let ok = body("main", &folder, r#","confirm":true"#);
    assert_eq!(post(&r, "/api/vaults/update", &ok, false).await.0, 401);
    assert!(r.fake.moved.lock().unwrap().is_empty(), "something moved");
    // A folder that does not work is refused, the old one is still read.
    let refused = body("main", "/nowhere", r#","confirm":true"#);
    let (status, doc) = post(&r, "/api/vaults/update", &refused, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (400, Some("vault_refused"))
    );
    assert_eq!(listed(&r).await, 2);
    assert_eq!(capabilities(&r).await, serde_json::json!([]));

    // Another vault moves: nothing is read again.
    let mut stream = Sse::open(r.server.addr(), Some(&r.token)).await.unwrap();
    assert!(stream.next(Duration::from_secs(5)).await.is_some());
    let other = body("b", &folder, r#","confirm":true"#);
    let (status, doc) = post(&r, "/api/vaults/update", &other, true).await;
    assert_eq!(
        (status, doc["reread"].as_bool()),
        (200, Some(false)),
        "{doc}"
    );
    assert_eq!(listed(&r).await, 2);

    // The vault that is read moves: the hub reads the new folder, the old streams end.
    let (status, doc) = post(&r, "/api/vaults/update", &ok, true).await;
    assert_eq!(
        (status, doc["reread"].as_bool()),
        (200, Some(true)),
        "{doc}"
    );
    assert_eq!(listed(&r).await, 5, "the new folder has the tasks 0 to 4");
    assert_eq!(
        capabilities(&r).await,
        serde_json::json!(["moved"]),
        "hello names what the engine of the new folder can"
    );
    assert!(
        stream.ended(Duration::from_secs(5)).await,
        "the stream of the old folder is still open"
    );
}

#[tokio::test]
async fn two_choices_that_overlap_end_with_the_one_that_was_made_last() {
    let r = rig("overlap", true).await;
    // b is chosen first and is slow; main is chosen while b still starts. The hub must not end up reading b
    // while the settings say main.
    let slow = post(&r, "/api/vaults/select", r#"{"name":"b"}"#, true);
    let fast = async {
        tokio::time::sleep(Duration::from_millis(60)).await;
        post(&r, "/api/vaults/select", r#"{"name":"main"}"#, true).await
    };
    let (a, b) = tokio::join!(slow, fast);
    assert_eq!((a.0, b.0), (200, 200), "{a:?} {b:?}");
    let (_, body) = get(&r, "/api/vaults").await;
    let active = serde_json::from_str::<Value>(&body).unwrap()["active"]
        .as_str()
        .unwrap()
        .to_owned();
    let read = listed(&r).await;
    // The vault a has 2 tasks, b has 5: the list and what is read say the same, and it is the choice made last.
    assert_eq!((active.as_str(), read), ("main", 2));
}

#[tokio::test]
async fn the_check_job_belongs_to_the_vault_that_is_read() {
    let r = rig("check-vault", true).await;
    // A slow check of the first vault is running ...
    std::fs::write(r.fake.a.join(".fake-check-ms"), "800").unwrap();
    let (status, started) = post(&r, "/api/tasks/check", "{}", true).await;
    assert_eq!(status, 200, "{started}");
    assert_eq!(started["job"]["state"], "running");
    // ... another vault is chosen: its state is its own, idle.
    let (status, doc) = post(&r, "/api/vaults/select", r#"{"name":"b"}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    let (_, body) = get(&r, "/api/tasks/check").await;
    let state: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(state["job"]["state"], "idle", "{body}");
    // The job of the old vault ends without setting anything in the new one.
    tokio::time::sleep(Duration::from_millis(1200)).await;
    let (_, body) = get(&r, "/api/tasks/check").await;
    let state: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(state["job"]["state"], "idle", "{body}");
}

#[tokio::test]
async fn the_classes_follow_the_vault_that_is_read() {
    let r = rig("classes", true).await;
    let class_of_alpha = |body: &str| {
        let doc: Value = serde_json::from_str(body).unwrap();
        doc["areas"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["name"] == "alpha.nvim")
            .unwrap()["data_class"]
            .clone()
    };
    let (status, body) = get(&r, "/api/tasks/areas").await;
    assert_eq!(status, 200, "{body}");
    assert_eq!(class_of_alpha(&body), "internal");
    // The vault b has an area of the same name that its owner made private: it is not released as the first one was.
    let (status, _) = post(&r, "/api/vaults/select", r#"{"name":"b"}"#, true).await;
    assert_eq!(status, 200);
    let (_, body) = get(&r, "/api/tasks/areas").await;
    assert_eq!(class_of_alpha(&body), "private");
    let (status, _) = post(&r, "/api/vaults/select", r#"{"name":"main"}"#, true).await;
    assert_eq!(status, 200);
    let (_, body) = get(&r, "/api/tasks/areas").await;
    assert_eq!(class_of_alpha(&body), "internal");
}
