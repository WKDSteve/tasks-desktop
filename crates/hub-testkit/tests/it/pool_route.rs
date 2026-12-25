//! The machines of the pool over a real hub, with a stand-in for the engine (`sheet-probe machines-engine <folder>`):
//! the page of the PC gets what the engine says and the name of this computer, a paired phone the cut of the kit and no
//! name, whoever has no session nothing; a hub without an engine says so with 200, never with an error.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::pool::{Pool, PoolProgram};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::server::{
    start_with, Extras, HubPool, HubStatus, Limits, RunningServer, ServerConfig,
};

/// The public key of a test device: the base point of P-256 (as in `devices.rs`).
const DEVICE_KEY: &str = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";

const DOC: &str = r#"{ "schema": "testing-machines/1", "machines": [
  { "id": "box1", "label": "Old box", "kind": "local", "state": "online", "addr": "192.0.2.10", "slots": 1, "free": 0,
    "capabilities": ["linux"], "current": { "what": "ci commit", "repo": "x.nvim", "sha": "0123abcd" },
    "last": [{ "verdict": "CLEAN", "repo": "x.nvim", "sha": "4567cdef" }] },
  { "id": "box2", "state": "asleep" } ] }"#;

struct Rig {
    server: RunningServer,
    control: String,
    dir: Scratch,
}

/// A hub whose engine is there as long as `doc.json` is; `asks`: false is a hub that asks for no machines.
async fn rig(name: &str, asks: bool) -> Rig {
    let dir = Scratch::new(&format!("pool-route-{name}"));
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let folder = dir.to_path_buf();
    let find = move || {
        folder.join("doc.json").is_file().then(|| PoolProgram {
            program: env!("CARGO_BIN_EXE_sheet-probe").into(),
            args: vec!["machines-engine".into(), folder.clone().into_os_string()],
            env: std::env::vars_os().collect(),
        })
    };
    let server = start_with(
        ServerConfig {
            devices: Some(dir.join("devices.json")),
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
                engine_ready: false,
                problem: None,
                capabilities: Vec::new(),
            },
            engine: None,
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: None,
        },
        Extras {
            pool: asks.then(|| HubPool {
                pool: Arc::new(Pool::new(Arc::new(find))),
                host: "DESK-1".to_owned(),
            }),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    Rig {
        server,
        control: control.to_hex(),
        dir,
    }
}

impl Rig {
    fn says(&self, doc: &str, exit: &str) {
        write(&self.dir, "doc.json", doc);
        write(&self.dir, "exit.txt", exit);
    }

    async fn send(&self, method: &str, path: &str, token: &str, body: &Value) -> (u16, Value) {
        let origin = format!("http://127.0.0.1:{}", self.server.addr().port());
        let auth = format!("Bearer {token}");
        let mut headers = vec![("Content-Type", "application/json")];
        // the control secret is a program's: it sends no origin
        if token != self.control {
            headers.push(("Origin", &origin));
        }
        if !token.is_empty() {
            headers.push(("Authorization", &auth));
        }
        let body = if method == "GET" {
            String::new()
        } else {
            body.to_string()
        };
        let reply = patient::request(self.server.addr().port(), method, path, &headers, &body)
            .await
            .unwrap();
        let doc = serde_json::from_str(&reply.body).unwrap_or(Value::Null);
        (reply.status, doc)
    }

    async fn get(&self, path: &str, token: &str) -> (u16, Value) {
        self.send("GET", path, token, &Value::Null).await
    }

    /// A session: of this PC, or of a phone paired with a code.
    async fn session(&self, phone: bool) -> String {
        let (_, doc) = self
            .send("POST", "/api/control/pair", &self.control, &json!({}))
            .await;
        let code = doc["code"].as_str().unwrap();
        let (status, doc) = if phone {
            let body = json!({ "code": code, "name": "Phone", "key": DEVICE_KEY });
            self.send("POST", "/auth/device/pair", "", &body).await
        } else {
            self.send("POST", "/auth/exchange", "", &json!({ "code": code }))
                .await
        };
        assert_eq!(status, 200, "{doc}");
        doc["token"].as_str().unwrap().to_owned()
    }
}

fn write(dir: &Path, name: &str, text: &str) {
    std::fs::write(dir.join(name), text).unwrap();
}

#[tokio::test]
async fn the_pc_gets_the_machines_and_its_name_a_phone_the_cut_and_a_stranger_nothing() {
    let r = rig("who", true).await;
    r.says(DOC, "0");
    let pc = r.session(false).await;
    let (status, doc) = r.get("/api/tasks/pool", &pc).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "hub.pool");
    assert_eq!(doc["status"], "ok", "{doc}");
    assert_eq!(doc["machines"][0]["current"]["repo"], "x.nvim");
    assert_eq!(doc["machines"][1]["state"], "asleep");
    assert!(!doc.to_string().contains("192.0.2.10"), "{doc}");
    let (status, doc) = r.get("/api/tasks/pool/self", &pc).await;
    assert_eq!(status, 200);
    assert_eq!(doc, json!({ "kind": "hub.pool_self", "host": "DESK-1" }));

    let phone = r.session(true).await;
    let (status, doc) = r.get("/api/tasks/pool", &phone).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["machines"][0]["label"], "Old box");
    assert_eq!(doc["machines"][0]["current"]["what"], "ci commit");
    let text = doc.to_string();
    for kept in ["x.nvim", "0123abcd", "4567cdef", "capabilities", "DESK-1"] {
        assert!(!text.contains(kept), "{kept} reached the phone: {text}");
    }
    let (status, doc) = r.get("/api/tasks/pool/self", &phone).await;
    assert_eq!(status, 403, "{doc}");
    assert_eq!(doc["error"]["code"], "not_for_devices");

    for path in ["/api/tasks/pool", "/api/tasks/pool/self"] {
        assert_eq!(r.get(path, "").await.0, 401, "{path}");
    }
    // read only: there is nothing to send
    let (status, _) = r.send("POST", "/api/tasks/pool", &pc, &json!({})).await;
    assert_eq!(status, 405);
    let (status, _) = r.get("/api/tasks/pool?host=box2", &pc).await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn an_engine_that_is_missing_too_old_or_broken_is_a_status_and_no_error() {
    for (name, doc, exit, status) in [
        ("missing", None, "0", "unavailable"),
        // the usage goes to stderr and nothing to stdout: also what the engine does on the work machine
        ("old", Some(""), "2", "unsupported"),
        ("broken", Some("stack traceback"), "1", "failed"),
        (
            "none",
            Some(r#"{ "schema": "testing-machines/1", "machines": [] }"#),
            "0",
            "empty",
        ),
    ] {
        let r = rig(name, true).await;
        if let Some(doc) = doc {
            r.says(doc, exit);
        }
        let pc = r.session(false).await;
        let (code, doc) = r.get("/api/tasks/pool", &pc).await;
        assert_eq!(code, 200, "{name}: {doc}");
        assert_eq!(doc["status"], status, "{name}: {doc}");
        assert_eq!(doc["machines"], json!([]), "{name}");
    }
}

#[tokio::test]
async fn a_hub_that_asks_for_no_machines_says_so() {
    let r = rig("off", false).await;
    let pc = r.session(false).await;
    for path in ["/api/tasks/pool", "/api/tasks/pool/self"] {
        let (status, doc) = r.get(path, &pc).await;
        assert_eq!(status, 404);
        assert_eq!(doc["error"]["code"], "pool_unavailable");
    }
}
