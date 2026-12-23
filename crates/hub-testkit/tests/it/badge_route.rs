//! The number on the tray symbol of the shell (`GET /api/tasks/badge`, `tasks_hub::badge`) against a scripted engine:
//! the hub counts the decisions waiting for the author and the reminders that have come from the snapshot it holds, on
//! the engine's day, and the number follows a change of the vault without any page open (the shell asks for it with
//! no window). A paired phone does not get the route (`devices.rs`, `not_for_devices`).

use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::engine::{CallFuture, Engine, EngineError, Method, Reply};
use tasks_hub::server::{start, HubStatus, Limits, RunningServer, ServerConfig};

/// The tasks the engine says the vault holds now, and the day it says it is: the test changes them like a person
/// editing the vault.
struct Vault {
    tasks: Mutex<Vec<Value>>,
    today: Mutex<String>,
}

impl Engine for Vault {
    fn call<'a>(&'a self, method: Method, _params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            match method.as_str() {
                "hello" => {
                    let today = self.today.lock().unwrap().clone();
                    Ok(Reply {
                        kind: "tasks.hello".to_owned(),
                        text: json!({ "kind": "tasks.hello", "today": today, "time": "09:00" })
                            .to_string(),
                    })
                }
                "snapshot" => {
                    let tasks = self.tasks.lock().unwrap().clone();
                    Ok(Reply {
                        kind: "tasks.snapshot".to_owned(),
                        text: json!({ "kind": "tasks.snapshot", "tasks": tasks }).to_string(),
                    })
                }
                _ => Err(EngineError::Timeout),
            }
        })
    }
}

fn task(id: &str, status: &str, actor: &str, remind: Option<&str>) -> Value {
    let mut task =
        json!({ "id": id, "area": "alpha", "title": id, "status": status, "actor": actor });
    if let Some(day) = remind {
        task["remind"] = json!(day);
    }
    task
}

struct Rig {
    server: RunningServer,
    token: String,
    vault: Arc<Vault>,
}

async fn rig(tasks: Vec<Value>) -> Rig {
    let vault = Arc::new(Vault {
        tasks: Mutex::new(tasks),
        today: Mutex::new("2026-12-23".to_owned()),
    });
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = start(ServerConfig {
        devices: None,
        addr: "127.0.0.1:0".parse().unwrap(),
        // A snapshot is read again at each question: the test changes the vault between two.
        limits: Limits {
            snapshot_max_age: Some(Duration::ZERO),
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
        engine: Some(Arc::clone(&vault) as Arc<dyn Engine>),
        policy: Arc::new(AreaPolicy::default()),
        usage: None,
        ui: tasks_hub::ui::UiFiles::none(),
        watch: None,
    })
    .await
    .unwrap();
    let token = pair(server.addr(), &control).await;
    Rig {
        server,
        token,
        vault,
    }
}

async fn pair(addr: SocketAddr, control: &Secret) -> String {
    let port = addr.port();
    let auth = format!("Bearer {}", control.to_hex());
    let r = patient::request(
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
    let code = serde_json::from_str::<Value>(&r.body).unwrap()["code"]
        .as_str()
        .unwrap()
        .to_owned();
    let origin = format!("http://127.0.0.1:{port}");
    let r = patient::request(
        port,
        "POST",
        "/auth/exchange",
        &[("Content-Type", "application/json"), ("Origin", &origin)],
        &format!(r#"{{"code":"{code}"}}"#),
    )
    .await
    .unwrap();
    serde_json::from_str::<Value>(&r.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned()
}

async fn badge(rig: &Rig) -> (u16, Value) {
    let auth = format!("Bearer {}", rig.token);
    let r = patient::request(
        rig.server.addr().port(),
        "GET",
        "/api/tasks/badge",
        &[("Authorization", &auth)],
        "",
    )
    .await
    .unwrap();
    let doc = serde_json::from_str(&r.body).unwrap_or(Value::Null);
    (r.status, doc)
}

#[tokio::test]
async fn the_hub_counts_what_waits_for_the_author() {
    let r = rig(vec![
        task("alpha/wait", "decision", "me", None),
        task("alpha/agent-waits", "decision", "cdx", None),
        task("alpha/due", "open", "cdx", Some("2026-12-23")),
        task("alpha/later", "open", "cdx", Some("2026-12-24")),
    ])
    .await;
    let (status, doc) = badge(&r).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "hub.badge");
    assert_eq!(doc["decisions"], 1);
    assert_eq!(doc["reminders"], 1);
    assert_eq!(doc["total"], 2);
    assert_eq!(doc["day"], "2026-12-23");
}

#[tokio::test]
async fn the_number_follows_a_change_of_the_vault_with_no_page_open() {
    let r = rig(vec![task("alpha/wait", "decision", "me", None)]).await;
    assert_eq!(badge(&r).await.1["total"], 1);
    // Somebody sets another task to `decision` for the author: the number rises at the next look.
    r.vault
        .tasks
        .lock()
        .unwrap()
        .push(task("alpha/new-wait", "decision", "me", None));
    assert_eq!(badge(&r).await.1["total"], 2);
    // And a reminder comes with the next day.
    r.vault.tasks.lock().unwrap().push(task(
        "alpha/due-tomorrow",
        "open",
        "cdx",
        Some("2026-12-24"),
    ));
    assert_eq!(badge(&r).await.1["total"], 2);
    *r.vault.today.lock().unwrap() = "2026-12-24".to_owned();
    let (_, doc) = badge(&r).await;
    assert_eq!(
        (doc["reminders"].clone(), doc["total"].clone()),
        (json!(1), json!(3))
    );
    assert_eq!(doc["day"], "2026-12-24");
}

#[tokio::test]
async fn a_call_without_a_session_and_a_query_it_does_not_take_are_refused() {
    let r = rig(vec![]).await;
    let port = r.server.addr().port();
    let none = patient::request(port, "GET", "/api/tasks/badge", &[], "")
        .await
        .unwrap();
    assert_eq!(none.status, 401, "{none:?}");
    let auth = format!("Bearer {}", r.token);
    let query = patient::request(
        port,
        "GET",
        "/api/tasks/badge?area=alpha",
        &[("Authorization", &auth)],
        "",
    )
    .await
    .unwrap();
    assert_eq!(query.status, 400, "{query:?}");
}

#[tokio::test]
async fn without_an_engine_the_route_says_so_and_invents_no_number() {
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = start(ServerConfig {
        devices: None,
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits::default(),
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status: HubStatus {
            engine_ready: false,
            problem: None,
            capabilities: Vec::new(),
        },
        engine: None,
        policy: Arc::new(AreaPolicy::default()),
        usage: None,
        ui: tasks_hub::ui::UiFiles::none(),
        watch: None,
    })
    .await
    .unwrap();
    let token = pair(server.addr(), &control).await;
    let rig = Rig {
        server,
        token,
        vault: Arc::new(Vault {
            tasks: Mutex::new(vec![]),
            today: Mutex::new(String::new()),
        }),
    };
    assert_eq!(badge(&rig).await.0, 503);
}
