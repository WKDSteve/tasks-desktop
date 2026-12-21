//! The routes of the other calendars against the real engine, over a copy of the fixture vault: a source is added
//! (a file of the test, never a real calendar), its events of a window are read through the engine, nothing is written
//! into the vault, a file that breaks keeps the events read before, and a link is never told.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::{engine_env, settle};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::calendars::{Calendars, NetFetch, SettingsFile};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::{Env, FileConfig, TasksSettings};
use tasks_hub::discovery::{discover, SetupProblem};
use tasks_hub::engine::{probe, CliEngine, Engine};
use tasks_hub::server::{start_with, Extras, HubStatus, Limits, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;

pub(crate) fn copy_dir(from: &Path, to: &Path) {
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

pub(crate) fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

pub(crate) async fn engine(vault: &Path, home: &Scratch, needed: &str) -> Option<Arc<CliEngine>> {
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
    let setup = match discover(&file, &Env::from_process()).await {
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
    let info = probe(&engine).await.expect("the engine answers hello");
    if !info.capabilities.iter().any(|c| c == needed) {
        assert!(
            std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
            "the engine has no {needed}: engine.lock names an older one than the checkout"
        );
        eprintln!("skipped: the engine has no {needed}");
        return None;
    }
    Some(Arc::new(engine))
}

pub(crate) async fn session(port: u16, control: &Secret) -> String {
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
    format!("Bearer {token}")
}

const SERIES: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\nBEGIN:VEVENT\r\nUID:standup@test\r\nSUMMARY:Standup\r\nDTSTART:20260302T080000Z\r\nDTEND:20260302T083000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
const LINK: &str = "https://outlook.example.invalid/owa/calendar/s3cretpart/calendar.ics";

/// Every file below `root` named like a day file of the calendar entries.
fn time_files(root: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            time_files(&path, found);
        } else if path
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|n| n == "TIME")
        {
            found.push(path);
        }
    }
}

#[tokio::test]
async fn the_events_of_a_source_are_read_by_the_engine_and_nothing_is_written() {
    let dir = Scratch::new("real-calendars");
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    let settings = dir.join("settings");
    std::fs::create_dir_all(&settings).unwrap();
    let home = Scratch::new("real-calendars-home");
    let Some(engine) = engine(&vault, &home, "time_read_ics").await else {
        return;
    };
    let mut before = Vec::new();
    time_files(&vault, &mut before);
    let calendars = Arc::new(Calendars::new(
        Arc::new(SettingsFile::new(settings.clone(), Arc::default())),
        Some(Arc::new(appkit_keyring::MemoryStore::new())),
        Arc::new(NetFetch::new(&[], false).unwrap()),
    ));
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
            engine: Some(Arc::clone(&engine) as Arc<dyn Engine>),
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: Some(WatchConfig {
                vault: vault.clone(),
                refresh: RefreshOptions::default(),
            }),
        },
        Extras {
            calendars: Some(calendars),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let port = server.addr().port();
    let origin = format!("http://127.0.0.1:{port}");
    let auth = session(port, &control).await;
    let ask = |method: &'static str, path: String, body: String| {
        let (auth, origin) = (auth.clone(), origin.clone());
        async move {
            let reply = patient::request(
                port,
                method,
                &path,
                &[
                    ("Authorization", &auth),
                    ("Origin", &origin),
                    ("Content-Type", "application/json"),
                ],
                &body,
            )
            .await
            .unwrap();
            let doc: Value = serde_json::from_str(&reply.body).unwrap();
            (reply.status, doc)
        }
    };
    let events = "/api/tasks/calendar_events?from=2026-03-01&to=2026-03-31&tz=Europe%2FBerlin";

    let file = dir.join("own.ics");
    std::fs::write(&file, SERIES).unwrap();
    let added = json!({ "name": "Own", "path": file.to_str().unwrap() }).to_string();
    let (status, doc) = ask("POST", "/api/tasks/calendars".into(), added).await;
    assert_eq!(status, 200, "{doc}");
    let added = json!({ "name": "Work", "link": LINK }).to_string();
    let (status, doc) = ask("POST", "/api/tasks/calendars".into(), added).await;
    assert_eq!(status, 200, "{doc}");
    assert!(!doc.to_string().contains("s3cretpart"), "{doc}");

    let (status, doc) = ask("GET", events.into(), String::new()).await;
    assert_eq!(status, 200, "{doc}");
    assert!(!doc.to_string().contains("s3cretpart"), "{doc}");
    let own = &doc["sources"][0];
    assert_eq!(own["ok"], true, "{doc}");
    let days: Vec<&str> = own["blocks"]["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["date"].as_str().unwrap())
        .collect();
    assert_eq!(days, ["2026-03-02", "2026-03-09", "2026-03-16"]);
    assert_eq!(own["blocks"]["entries"][0]["start"], "09:00");
    // a name that does not resolve: an error of this source only
    assert_eq!(doc["sources"][1]["ok"], false, "{doc}");

    std::fs::write(&file, "<html>sign in</html>").unwrap();
    let (_, doc) = ask("GET", events.into(), String::new()).await;
    let own = &doc["sources"][0];
    assert_eq!(own["ok"], false, "{doc}");
    assert!(
        own["error"].as_str().unwrap().contains("no iCalendar"),
        "{doc}"
    );
    assert_eq!(own["blocks"]["entries"].as_array().unwrap().len(), 3);

    // under the engine's limit of the text, over the kit's limit of a request once escaped
    let dense = format!(
        "BEGIN:VCALENDAR\r\n{}END:VCALENDAR\r\n",
        "X-A:\\\\\\\\\r\n".repeat(20_000)
    );
    assert!(dense.len() < 240_000, "{}", dense.len());
    std::fs::write(&file, &dense).unwrap();
    let (_, doc) = ask("GET", events.into(), String::new()).await;
    let error = doc["sources"][0]["error"].as_str().unwrap();
    assert!(error.contains("too long to hand"), "{doc}");

    // the symbol: general until the person chooses one of the page's own
    let id = own["id"].as_str().unwrap().to_owned();
    let set = |body: Value| ask("POST", "/api/tasks/calendars".into(), body.to_string());
    let (_, doc) = ask("GET", "/api/tasks/calendars".into(), String::new()).await;
    assert_eq!(doc["sources"][0]["icon"], "general", "{doc}");
    let (status, doc) = set(json!({ "set": id, "icon": "outlook" })).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["sources"][0]["icon"], "outlook", "{doc}");
    assert_eq!(doc["sources"][1]["icon"], "general", "{doc}");
    let path = file.to_str().unwrap();
    for body in [
        json!({ "set": id, "icon": "https://example.com/logo.png" }),
        json!({ "set": id }),
        json!({ "set": id, "icon": "zoom", "name": "Own" }),
        json!({ "remove": id, "icon": "zoom" }),
        json!({ "name": "Own", "path": path, "icon": "teams" }),
    ] {
        let (status, doc) = set(body).await;
        assert_eq!(status, 400, "{doc}");
    }
    let (status, _) = set(json!({ "set": "0123456789abcdef", "icon": "zoom" })).await;
    assert_eq!(status, 404);
    let (status, doc) = ask(
        "POST",
        "/api/tasks/calendars".into(),
        json!({ "remove": id }).to_string(),
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["sources"].as_array().unwrap().len(), 1);

    let mut after = Vec::new();
    time_files(&vault, &mut after);
    assert_eq!(after, before, "an overlay writes nothing into the vault");
    drop(server);
    settle(&engine).await;
}
