//! The calendars beside the work time against the real engine, over a copy of the fixture vault: each is off until it is
//! set, has a file and an address of its own, holds what is its own and nothing of the others, and follows the vault.
//! Without the capability of the engine there is the work time alone. Every title is invented.

use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::settle;
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::engine::Engine;
use tasks_hub::server::{start_with, Extras, HubStatus, Limits, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;
use tasks_hub::time_export::{TimeExport, LOOK_EVERY};
use tasks_hub::time_feed::TimeFeed;

use crate::real_calendars::{copy_dir, engine, fixture, session};
use crate::real_time_export::{day_file, TITLE};

const STUDY: &str = "Lektüre Muster";
const MEETING: &str = "Besprechung Muster";
const TASK: &str = "Aufgabe Muster";
const LATER: &str = "Nachtrag Muster";

fn write(vault: &Path, name: &str, text: &str) {
    let file = vault.join("lib.nvim").join(name);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
}

fn task(vault: &Path, slug: &str, title: &str) {
    let today = jiff::Zoned::now().date();
    write(
        vault,
        &format!("ROADMAP/tasks/{slug}.md"),
        &format!("---\ntitle: \"{title}\"\nstatus: open\ndue: {today}\n---\n"),
    );
}

fn meeting(vault: &Path, slug: &str, title: &str) {
    let today = jiff::Zoned::now().date();
    write(
        vault,
        &format!("MEETINGS/{slug}.md"),
        &format!(
            "---\ntitle: \"{title}\"\nstatus: planned\ndate: {today}\ntime: \"14:00\"\nend: \"15:00\"\ntz: Europe/Berlin\n---\n"
        ),
    );
}

/// One thing of every calendar, all of today.
fn fill(vault: &Path) {
    let today = jiff::Zoned::now().date();
    day_file(vault, "10:15");
    write(
        vault,
        &format!("STUDY/{today}.md"),
        &format!("---\ndate: {today}\ntz: Europe/Berlin\n---\n\n- 20:00-21:00 work: {STUDY}\n"),
    );
    meeting(vault, "muster", MEETING);
    task(vault, "muster-termin", TASK);
}

struct Hub {
    server: tasks_hub::server::RunningServer,
    port: u16,
    auth: String,
}

impl Hub {
    async fn start(
        engine: &Arc<impl Engine + 'static>,
        vault: &Path,
        dir: &Path,
        can: &[&str],
    ) -> Self {
        let control = Secret::generate(TOKEN_BYTES).unwrap();
        let gate = Arc::default();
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
                    capabilities: can.iter().map(|c| (*c).to_owned()).collect(),
                },
                engine: Some(Arc::clone(engine) as Arc<dyn Engine>),
                policy: Arc::new(AreaPolicy::default()),
                usage: None,
                ui: tasks_hub::ui::UiFiles::none(),
                watch: Some(WatchConfig {
                    vault: vault.to_path_buf(),
                    refresh: RefreshOptions::default(),
                }),
            },
            Extras {
                time_export: Some(Arc::new(TimeExport::new(
                    dir.join("settings"),
                    Arc::clone(&gate),
                ))),
                time_feed: Some(Arc::new(TimeFeed::new(
                    dir.join("settings"),
                    gate,
                    Some(Arc::new(appkit_keyring::MemoryStore::new())),
                ))),
                ..Extras::default()
            },
        )
        .await
        .unwrap();
        let port = server.addr().port();
        let auth = session(port, &control).await;
        Self { server, port, auth }
    }

    async fn ask(&self, route: &str, order: Option<Value>) -> (u16, Value) {
        let origin = format!("http://127.0.0.1:{}", self.port);
        let reply = patient::request(
            self.port,
            if order.is_some() { "POST" } else { "GET" },
            &format!("/api/tasks/{route}"),
            &[
                ("Authorization", &self.auth),
                ("Origin", &origin),
                ("Content-Type", "application/json"),
            ],
            &order.map(|o| o.to_string()).unwrap_or_default(),
        )
        .await
        .unwrap();
        (
            reply.status,
            serde_json::from_str(&reply.body).unwrap_or(Value::Null),
        )
    }
}

/// The text at `address`, again until `what` holds.
async fn fetch_until(address: &str, what: impl Fn(&str) -> bool) -> String {
    let rest = address.strip_prefix("http://127.0.0.1:").unwrap();
    let (port, path) = rest.split_once('/').unwrap();
    let port = port.parse().unwrap();
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if let Ok(reply) = patient::request(port, "GET", &format!("/{path}"), &[], "").await
            && reply.status == 200
            && what(&reply.body)
        {
            return reply.body;
        }
        assert!(Instant::now() < deadline, "the address did not follow");
        // all addresses together stay under the 60 answers a minute
        tokio::time::sleep(Duration::from_millis(1100)).await;
    }
}

/// The text without the folds of long lines.
fn unfolded(text: &str) -> String {
    text.replace("\r\n ", "")
}

#[tokio::test]
async fn every_calendar_has_a_file_and_an_address_of_its_own_and_follows_the_vault() {
    let dir = Scratch::new("real-time-calendars");
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    fill(&vault);
    let out = dir.join("out");
    std::fs::create_dir_all(&out).unwrap();
    let home = Scratch::new("real-time-calendars-home");
    let Some(engine) = engine(&vault, &home, "time_export_calendars").await else {
        return;
    };
    let can = ["time_export_ics", "time_export_calendars"];
    let hub = Hub::start(&engine, &vault, dir.path(), &can).await;
    let all = [
        ("work", TITLE),
        ("study", STUDY),
        ("meetings", MEETING),
        ("tasks", TASK),
    ];

    // nothing is on, and a calendar that does not exist is refused
    for (word, _) in all {
        for route in ["time_export", "time_feed"] {
            let (status, doc) = hub.ask(&format!("{route}?calendar={word}"), None).await;
            assert_eq!(status, 200, "{doc}");
            assert_eq!(doc["calendar"], word, "{doc}");
            assert_eq!(doc["chosen"], json!([]), "{doc}");
        }
    }
    for query in [
        "calendar=Work",
        "calendar=",
        "calendar=work&calendar=tasks",
        "of=work",
    ] {
        for route in ["time_export", "time_feed"] {
            let (status, doc) = hub.ask(&format!("{route}?{query}"), None).await;
            assert_eq!(status, 400, "{query}: {doc}");
        }
    }

    for (word, own) in all {
        let export = format!("time_export?calendar={word}");
        let target = |titles: &str, auto: bool| json!({ "target": { "folder": out, "file": format!("{word}.ics"), "titles": titles, "auto": auto } });
        // busy first
        hub.ask(&export, Some(target("busy", false))).await;
        let (_, doc) = hub.ask(&export, Some(json!({ "write": true }))).await;
        assert_eq!(doc["last"]["error"], Value::Null, "{word}: {doc}");
        let file = out.join(format!("{word}.ics"));
        let text = unfolded(&std::fs::read_to_string(&file).unwrap());
        assert!(text.contains("BEGIN:VEVENT"), "{word}: {text}");
        assert!(!text.contains("Muster"), "{word}: {text}");
        // then the titles of this calendar, and of no other
        hub.ask(&export, Some(target("full", true))).await;
        let (_, doc) = hub.ask(&export, Some(json!({ "write": true }))).await;
        assert_eq!(doc["last"]["error"], Value::Null, "{word}: {doc}");
        let text = unfolded(&std::fs::read_to_string(&file).unwrap());
        for (_, title) in all {
            assert_eq!(text.contains(title), title == own, "{word}: {text}");
        }
    }
    let (_, doc) = hub.ask("time_export", None).await;
    assert_eq!(
        doc["chosen"],
        json!(["work", "study", "meetings", "tasks"]),
        "{doc}"
    );
    // one file is never two calendars
    let taken = json!({ "target": { "folder": out, "file": "TASKS.ics" } });
    let (status, doc) = hub.ask("time_export?calendar=study", Some(taken)).await;
    assert_eq!(status, 400, "{doc}");

    let mut addresses = Vec::new();
    for (word, own) in &all[1..] {
        let feed = format!("time_feed?calendar={word}");
        let (status, doc) = hub
            .ask(&feed, Some(json!({ "on": { "titles": "full" } })))
            .await;
        assert_eq!(status, 200, "{doc}");
        let address = doc["address"].as_str().unwrap().to_owned();
        let text = unfolded(&fetch_until(&address, |_| true).await);
        for (_, title) in all {
            assert_eq!(text.contains(title), title == *own, "{word}: {text}");
        }
        addresses.push(address);
    }
    let (_, doc) = hub.ask("time_feed", None).await;
    assert_eq!(
        doc["feed"],
        Value::Null,
        "the work time is still off: {doc}"
    );
    assert_eq!(
        doc["chosen"],
        json!(["study", "meetings", "tasks"]),
        "{doc}"
    );

    // a new meeting, then a new task: each alone arrives at its address and in its file that follows
    for (word, address) in [("meetings", &addresses[1]), ("tasks", &addresses[2])] {
        if word == "meetings" {
            meeting(&vault, "muster-spaeter", LATER);
        } else {
            task(&vault, "muster-spaeter", LATER);
        }
        fetch_until(address, |t| unfolded(t).contains(LATER)).await;
        let file = out.join(format!("{word}.ics"));
        // A change just after a look waits for the whole time to the next one, and the writing comes on top.
        let deadline = Instant::now() + LOOK_EVERY + Duration::from_secs(60);
        while !unfolded(&std::fs::read_to_string(&file).unwrap()).contains(LATER) {
            assert!(Instant::now() < deadline, "{word}: the file did not follow");
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    }

    // one is taken back, the others answer on
    let (_, doc) = hub
        .ask("time_feed?calendar=study", Some(json!({ "off": true })))
        .await;
    assert_eq!(doc["chosen"], json!(["meetings", "tasks"]), "{doc}");
    fetch_until(&addresses[2], |_| true).await;

    drop(hub.server);
    settle(&engine).await;
}

/// An engine from before: the work time as always, the others are not there.
#[tokio::test]
async fn without_the_capability_there_is_the_work_time_alone() {
    let dir = Scratch::new("real-time-calendars-old");
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    let home = Scratch::new("real-time-calendars-old-home");
    let Some(engine) = engine(&vault, &home, "time_export_ics").await else {
        return;
    };
    let hub = Hub::start(&engine, &vault, dir.path(), &["time_export_ics"]).await;
    for route in ["time_export", "time_feed"] {
        for query in ["", "?calendar=work"] {
            let (status, doc) = hub.ask(&format!("{route}{query}"), None).await;
            assert_eq!(status, 200, "{doc}");
        }
        for word in ["study", "meetings", "tasks"] {
            let path = format!("{route}?calendar={word}");
            assert_eq!(hub.ask(&path, None).await.0, 404, "{path}");
            let order = json!({ if route == "time_feed" { "on" } else { "target" }: {} });
            let (status, doc) = hub.ask(&path, Some(order)).await;
            assert!(status == 404 || status == 400, "{path}: {status} {doc}");
        }
    }
    drop(hub.server);
    settle(&engine).await;
}
