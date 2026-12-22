//! The calendar entries as an `.ics` file against the real engine, over a copy of the fixture vault: nothing is written
//! before a target is set, the file holds the entries without a title, the reader of the engine reads them back, a
//! writing that fails leaves the file from before, and a target that says so follows the entries.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::settle;
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::engine::{Calls, Engine};
use tasks_hub::server::{start_with, Extras, HubStatus, Limits, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;
use tasks_hub::time_export::{Calendar, Of, TimeExport};

use crate::real_calendars::{copy_dir, engine, fixture, session};

pub(crate) const TITLE: &str = "Quartalsabschluss Muster";

/// One entry of today, 09:00 to `end`.
pub(crate) fn day_file(vault: &Path, end: &str) {
    let today = jiff::Zoned::now().date();
    let dir = vault.join("lib.nvim").join("TIME");
    std::fs::create_dir_all(&dir).unwrap();
    let text =
        format!("---\ndate: {today}\ntz: Europe/Berlin\n---\n\n- 09:00-{end} work: {TITLE}\n");
    std::fs::write(dir.join(format!("{today}.md")), text).unwrap();
}

/// The entries of today the reader of the engine finds in `text`.
pub(crate) async fn read_back(engine: &dyn Engine, text: &str) -> Vec<Value> {
    let today = jiff::Zoned::now().date().to_string();
    let request = json!({ "text": text, "from": today, "to": today, "tz": "Europe/Berlin" });
    let reply = engine
        .call(Calls::TimeReadIcs, Some(&request))
        .await
        .expect("the engine reads its own calendar");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    doc["blocks"]["entries"].as_array().unwrap().clone()
}

#[tokio::test]
async fn the_file_holds_the_entries_of_the_vault_and_no_title_unasked() {
    let dir = Scratch::new("real-time-export");
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    day_file(&vault, "10:15");
    let out = dir.join("out");
    std::fs::create_dir_all(&out).unwrap();
    let home = Scratch::new("real-time-export-home");
    let Some(engine) = engine(&vault, &home, "time_export_ics").await else {
        return;
    };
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
                capabilities: vec!["time_export_ics".to_owned()],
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
            time_export: Some(Arc::new(TimeExport::new(
                dir.join("settings"),
                Arc::default(),
            ))),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let port = server.addr().port();
    let origin = format!("http://127.0.0.1:{port}");
    let auth = session(port, &control).await;
    let ask = |method: &'static str, body: Value| {
        let (auth, origin) = (auth.clone(), origin.clone());
        async move {
            let body = if method == "GET" {
                String::new()
            } else {
                body.to_string()
            };
            let reply = patient::request(
                port,
                method,
                "/api/tasks/time_export",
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

    let (status, doc) = ask("GET", Value::Null).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["target"], Value::Null, "{doc}");
    let (status, doc) = ask("POST", json!({ "write": true })).await;
    assert_eq!(status, 409, "{doc}");
    let inside = json!({ "target": { "folder": vault, "file": "work.ics" } });
    let (status, doc) = ask("POST", inside).await;
    assert_eq!(status, 400, "{doc}");

    let target = json!({ "folder": out, "file": "work.ics" });
    let (status, doc) = ask("POST", json!({ "target": target })).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["target"]["titles"], "busy", "{doc}");
    let file = out.join("work.ics");
    assert!(!file.exists(), "to set a target writes nothing");

    let (_, doc) = ask("POST", json!({ "write": true })).await;
    assert_eq!(doc["last"]["error"], Value::Null, "{doc}");
    let count = doc["last"]["written"]["count"].as_u64().unwrap();
    assert!(count >= 1, "{doc}");
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(!text.contains("Quartalsabschluss"), "{text}");
    let back = read_back(engine.as_ref(), &text).await;
    assert_eq!(back.len(), 1, "{back:?}");
    assert_eq!(back[0]["start"], "09:00");
    assert_eq!(back[0]["end"], "10:15");

    let (_, doc) = ask("POST", json!({ "write": true })).await;
    assert_eq!(doc["last"]["written"]["unchanged"], true, "{doc}");

    let mut full = target.clone();
    full["titles"] = json!("full");
    ask("POST", json!({ "target": full })).await;
    ask("POST", json!({ "write": true })).await;
    let text = std::fs::read_to_string(&file).unwrap();
    let back = read_back(engine.as_ref(), &text).await;
    assert_eq!(back[0]["title"], TITLE);

    // the name is another program's now: told, and left as it is
    std::fs::write(&file, "my notes").unwrap();
    let (status, doc) = ask("POST", json!({ "write": true })).await;
    assert_eq!(status, 200, "{doc}");
    let error = doc["last"]["error"].as_str().unwrap();
    assert!(error.contains("no calendar"), "{doc}");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "my notes");

    let (_, doc) = ask("POST", json!({ "remove": true })).await;
    assert_eq!(doc["target"], Value::Null, "{doc}");
    drop(server);
    settle(&engine).await;
}

/// Wait until `file` holds `what`, at most 30 s.
async fn holds(file: &Path, what: impl Fn(&str) -> bool) -> String {
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        if let Ok(text) = std::fs::read_to_string(file)
            && what(&text)
        {
            return text;
        }
        assert!(Instant::now() < deadline, "the file did not follow");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

#[tokio::test]
async fn a_target_that_follows_is_written_again_when_an_entry_changed_and_not_before() {
    let dir = Scratch::new("real-time-follow");
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    day_file(&vault, "10:15");
    let out = dir.join("out");
    std::fs::create_dir_all(&out).unwrap();
    let home = Scratch::new("real-time-follow-home");
    let Some(engine) = engine(&vault, &home, "time_export_ics").await else {
        return;
    };
    let export = Arc::new(TimeExport::new(dir.join("settings"), Arc::default()));
    let name = Of::new(vault.display().to_string(), Calendar::Work);
    let keep = |auto: bool| {
        let (export, name) = (Arc::clone(&export), name.clone());
        let target = json!({ "folder": out, "file": "work.ics", "auto": auto });
        tokio::task::spawn_blocking(move || {
            export.set(&name, Some(serde_json::from_value(target).unwrap()))
        })
    };
    keep(false).await.unwrap().unwrap();
    let seen = Arc::new(AtomicU64::new(0));
    let job = tokio::spawn(Arc::clone(&export).follow(
        Arc::clone(&engine) as Arc<dyn Engine>,
        name.clone(),
        Arc::clone(&seen),
        Duration::from_millis(50),
    ));
    let file = out.join("work.ics");
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert!(
        !file.exists(),
        "a target that does not follow is left alone"
    );

    keep(true).await.unwrap().unwrap();
    let first = holds(&file, |t| t.ends_with("END:VCALENDAR\r\n")).await;
    // nothing changed: the engine is not asked again, so a file taken away stays away
    // the job records a writing only after the file is there
    let deadline = Instant::now() + Duration::from_secs(30);
    let told = loop {
        let at = export.last(&name)["at"].clone();
        if !at.is_null() {
            break at;
        }
        assert!(Instant::now() < deadline, "the writing was not recorded");
        tokio::time::sleep(Duration::from_millis(10)).await;
    };
    tokio::time::sleep(Duration::from_millis(500)).await;
    assert_eq!(export.last(&name)["at"], told, "written without a change");

    day_file(&vault, "11:45");
    seen.fetch_add(1, Ordering::Relaxed);
    let second = holds(&file, |t| t != first).await;
    let back = read_back(engine.as_ref(), &second).await;
    assert_eq!(back[0]["end"], "11:45");

    job.abort();
    settle(&engine).await;
}
