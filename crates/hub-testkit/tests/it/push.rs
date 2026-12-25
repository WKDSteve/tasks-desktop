//! Web Push to the paired phones (tasks-mobile `docs/HUB.md` section 5), with the fake engine and a push service that
//! only counts: a task that starts to wait for a decision is told once to a phone that subscribed to `decision`, and
//! only when its area is `internal` or `public`; for a private area nothing goes out at all. A paired phone reaches the
//! routes of push.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use appkit_hub::push::{b64url, Push, PushRequest, PushTransport, Subscription};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::{AreaPolicy, Class, Entry};
use tasks_hub::config::Env;
use tasks_hub::engine::{CliEngine, CliEngineConfig, Engine};
use tasks_hub::notices::Notices;
use tasks_hub::server::{
    start_with, BoxFuture, Extras, HubPush, HubStatus, Limits, RunningServer, ServerConfig,
    WatchConfig,
};
use tasks_hub::store::RefreshOptions;

/// The tests of this file each start a hub with an engine process; one after the other, as the write tests.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The base point of P-256, uncompressed: a valid public key of a device.
const DEVICE_KEY: &str = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";

/// A push service that keeps what it was sent (the endpoint and the sealed body) and answers `answer` (201: taken).
struct Counting {
    sent: Mutex<Vec<(String, Vec<u8>)>>,
    answer: std::sync::atomic::AtomicU16,
}

impl Default for Counting {
    fn default() -> Self {
        Self {
            sent: Mutex::new(Vec::new()),
            answer: std::sync::atomic::AtomicU16::new(201),
        }
    }
}

impl PushTransport for Counting {
    fn send(&self, request: PushRequest) -> BoxFuture<'_, Option<u16>> {
        self.sent
            .lock()
            .unwrap()
            .push((request.endpoint, request.body));
        let answer = self.answer.load(std::sync::atomic::Ordering::SeqCst);
        Box::pin(async move { Some(answer) })
    }
}

/// The secret of `DEVICE_KEY` (the base point: private key 1) and the `auth` of `subscription`.
const AUTH: [u8; 16] = [7u8; 16];

/// What a phone reads from a sealed body (RFC 8291, one record), as tasks-mobile's worker does.
fn open_body(body: &[u8]) -> Value {
    use aes_gcm::aead::{Aead, KeyInit};
    use hkdf::Hkdf;
    use sha2::Sha256;
    let mut one = [0u8; 32];
    one[31] = 1;
    let secret = p256::SecretKey::from_slice(&one).unwrap();
    let ua_public = hex(DEVICE_KEY);
    let salt = &body[..16];
    assert_eq!(body[20], 65, "the key of the hub follows");
    let as_public = &body[21..86];
    let shared = p256::ecdh::diffie_hellman(
        secret.to_nonzero_scalar(),
        p256::PublicKey::from_sec1_bytes(as_public)
            .unwrap()
            .as_affine(),
    );
    let mut info = b"WebPush: info\0".to_vec();
    info.extend_from_slice(&ua_public);
    info.extend_from_slice(as_public);
    let mut ikm = [0u8; 32];
    Hkdf::<Sha256>::new(Some(&AUTH), shared.raw_secret_bytes())
        .expand(&info, &mut ikm)
        .unwrap();
    let prk = Hkdf::<Sha256>::new(Some(salt), &ikm);
    let (mut cek, mut nonce) = ([0u8; 16], [0u8; 12]);
    prk.expand(b"Content-Encoding: aes128gcm\0", &mut cek)
        .unwrap();
    prk.expand(b"Content-Encoding: nonce\0", &mut nonce)
        .unwrap();
    let mut plain = aes_gcm::Aes128Gcm::new_from_slice(&cek)
        .unwrap()
        .decrypt((&nonce).into(), &body[86..])
        .unwrap();
    assert_eq!(plain.pop(), Some(2), "one record, the last");
    serde_json::from_slice(&plain).unwrap()
}

fn hex(text: &str) -> Vec<u8> {
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).unwrap())
        .collect()
}

struct Rig {
    server: RunningServer,
    control: String,
    token: String,
    push: Arc<Push>,
    service: Arc<Counting>,
    vault: PathBuf,
    _dir: Scratch,
}

impl Rig {
    /// A hub whose `alpha.nvim` has `class`; `open.nvim` (one task, `open.nvim/o1`) is always `internal`.
    async fn new(name: &str, class: Class) -> Self {
        let dir = Scratch::new(&format!("push-{name}"));
        let vault = dir.join("vault");
        std::fs::create_dir_all(vault.join("alpha.nvim").join("ROADMAP").join("tasks")).unwrap();
        std::fs::write(vault.join(".fake-n"), "2").unwrap();
        std::fs::write(vault.join(".fake-extra"), "open.nvim/o1").unwrap();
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
        let service = Arc::new(Counting::default());
        let push = Arc::new(Push::open(&dir.join("settings"), service.clone()).unwrap());
        let policy = AreaPolicy::new(std::collections::BTreeMap::from([
            ("alpha.nvim".to_owned(), Entry { class, repo: None }),
            (
                "open.nvim".to_owned(),
                Entry {
                    class: Class::Internal,
                    repo: None,
                },
            ),
        ]))
        .unwrap();
        let control = Secret::generate(TOKEN_BYTES).unwrap();
        let server = start_with(
            ServerConfig {
                devices: Some(dir.join("settings").join("devices.json")),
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
                engine: Some(engine),
                policy: Arc::new(policy),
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
                push: Some(HubPush {
                    push: Arc::clone(&push),
                    notices: Arc::new(Notices::open(Some(
                        dir.join("settings").join("notices.json"),
                    ))),
                    scheduler: None,
                }),
                ..Extras::default()
            },
        )
        .await
        .unwrap();
        let mut rig = Self {
            server,
            control: control.to_hex(),
            token: String::new(),
            push,
            service,
            vault,
            _dir: dir,
        };
        rig.token = rig.pc().await;
        rig
    }

    fn origin(&self) -> String {
        format!("http://127.0.0.1:{}", self.server.addr().port())
    }

    async fn send(&self, method: &str, path: &str, token: &str, body: &str) -> (u16, Value) {
        let auth = format!("Bearer {token}");
        let origin = self.origin();
        let mut headers = vec![("Authorization", auth.as_str())];
        if method != "GET" {
            headers.push(("Origin", origin.as_str()));
            headers.push(("Content-Type", "application/json"));
        }
        let reply = patient::request(self.server.addr().port(), method, path, &headers, body)
            .await
            .unwrap();
        (
            reply.status,
            serde_json::from_str(&reply.body).unwrap_or(Value::Null),
        )
    }

    async fn code(&self) -> String {
        let (status, doc) = self
            .send("POST", "/api/control/pair", &self.control, "{}")
            .await;
        assert_eq!(status, 200, "{doc}");
        doc["code"].as_str().unwrap().to_owned()
    }

    async fn pc(&self) -> String {
        let code = self.code().await;
        let reply = patient::request(
            self.server.addr().port(),
            "POST",
            "/auth/exchange",
            &[
                ("Origin", &self.origin()),
                ("Content-Type", "application/json"),
            ],
            &format!(r#"{{"code":"{code}"}}"#),
        )
        .await
        .unwrap();
        let doc: Value = serde_json::from_str(&reply.body).unwrap();
        doc["token"].as_str().unwrap().to_owned()
    }

    /// A paired phone's id and session.
    async fn phone(&self) -> (String, String) {
        let code = self.code().await;
        let body = json!({ "code": code, "name": "Phone", "key": DEVICE_KEY }).to_string();
        let reply = patient::request(
            self.server.addr().port(),
            "POST",
            "/auth/device/pair",
            &[
                ("Origin", &self.origin()),
                ("Content-Type", "application/json"),
            ],
            &body,
        )
        .await
        .unwrap();
        assert_eq!(reply.status, 200, "{}", reply.body);
        let doc: Value = serde_json::from_str(&reply.body).unwrap();
        (
            doc["device"].as_str().unwrap().to_owned(),
            doc["token"].as_str().unwrap().to_owned(),
        )
    }

    /// The hub's snapshot, read once: the hub has read the vault.
    async fn read(&self) {
        let (status, doc) = self
            .send("GET", "/api/tasks/snapshot", &self.token, "")
            .await;
        assert_eq!(status, 200, "{doc}");
    }

    /// What the hub keeps of what it told, of its one vault.
    fn kept(&self) -> Value {
        std::fs::read_to_string(self._dir.join("settings").join("notices.json"))
            .ok()
            .and_then(|text| serde_json::from_str::<Value>(&text).ok())
            .and_then(|doc| doc["vaults"].as_object()?.values().next().cloned())
            .unwrap_or_default()
    }

    /// Wait until the hub follows `kind` (it knows what there is of it, so the next one is new), or no longer does.
    async fn follows(&self, kind: &str, yes: bool) {
        for _ in 0..100 {
            if self.kept()[kind].is_array() == yes {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        panic!("the hub follows {kind}: not {yes} in 10 s, {}", self.kept());
    }

    /// Give a task a status: the fake engine reads it from `.fake-status`, and a write moves the vault on (a new
    /// snapshot, as after a change of a file).
    async fn set_status(&self, id: &str, status: &str) {
        let file = self.vault.join(".fake-status");
        let mut lines: Vec<String> = std::fs::read_to_string(&file)
            .unwrap_or_default()
            .lines()
            .filter(|l| !l.starts_with(&format!("{id}=")))
            .map(str::to_owned)
            .collect();
        lines.push(format!("{id}={status}"));
        std::fs::write(
            &file,
            lines.join(
                "
",
            ),
        )
        .unwrap();
        let body = json!({ "ops": [{ "op": "set", "id": id, "patch": { "status": status } }] })
            .to_string();
        let (code, doc) = self
            .send("POST", "/api/tasks/ops", &self.token, &body)
            .await;
        assert_eq!(code, 200, "{doc}");
        assert_eq!(doc["results"][0]["outcome"], "changed", "{doc}");
    }

    /// The endpoints told, in order.
    fn sent(&self) -> Vec<String> {
        self.service
            .sent
            .lock()
            .unwrap()
            .iter()
            .map(|(endpoint, _)| endpoint.clone())
            .collect()
    }

    /// What each notice said, as the phone reads it.
    fn said(&self) -> Vec<Value> {
        self.service
            .sent
            .lock()
            .unwrap()
            .iter()
            .map(|(_, body)| open_body(body))
            .collect()
    }

    /// Wait until `n` notices went out, or a while; the count then.
    async fn wait_for(&self, n: usize) -> usize {
        for _ in 0..50 {
            if self.sent().len() >= n {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        self.sent().len()
    }
}

fn subscription(endpoint: &str, kinds: &[&str]) -> Subscription {
    Subscription {
        endpoint: endpoint.to_owned(),
        p256dh: b64url(&hex(DEVICE_KEY)),
        auth: b64url(&AUTH),
        kinds: kinds.iter().map(|k| (*k).to_owned()).collect(),
    }
}

#[tokio::test]
async fn a_phone_reaches_the_routes_of_push() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("routes", Class::Internal).await;
    let (_, phone) = r.phone().await;
    let (status, doc) = r.send("GET", "/api/push/key", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["key"], r.push.public_key());
    let body = json!({
        "endpoint": "https://push.example.com/a",
        "p256dh": b64url(&hex(DEVICE_KEY)),
        "auth": b64url(&[7u8; 16]),
        "kinds": ["remind", "decision"],
    })
    .to_string();
    let (status, doc) = r.send("POST", "/api/push/subscribe", &phone, &body).await;
    assert_eq!(status, 200, "{doc}");
    assert!(r.push.has_subscribers("decision"));
    let (status, doc) = r.send("POST", "/api/push/unsubscribe", &phone, "{}").await;
    assert_eq!(status, 200, "{doc}");
    assert!(!r.push.has_subscribers("decision"));
}

#[tokio::test]
async fn a_task_that_starts_to_wait_for_a_decision_is_told_once_to_the_phones_that_asked() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("decision", Class::Internal).await;
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["decision"]),
        )
        .unwrap();
    r.push
        .subscribe(
            "d2",
            subscription("https://push.example.com/d2", &["remind"]),
        )
        .unwrap();
    r.follows("decision", true).await;
    r.set_status("alpha.nvim/t1", "decision").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    assert_eq!(r.sent(), ["https://push.example.com/d1"]);
    // The kind and the id, nothing more: no title, no area name of its own, no text (the phone reads those over its
    // paired way).
    assert_eq!(
        r.said(),
        [json!({ "kind": "decision", "id": "alpha.nvim/t1" })]
    );
    // Another change of the vault: the task still waits, nothing more is told.
    r.set_status("alpha.nvim/t2", "doing").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(r.sent().len(), 1, "{:?}", r.sent());
    // Out of the status and back in: told again. The job must look at the task outside the status first: two changes
    // before one look are one change (it compares snapshots and sees the task waiting both times). So a marker task
    // starts to wait after t1 left: its notice is told only by a look that saw t1 out of the status.
    r.set_status("alpha.nvim/t1", "open").await;
    r.set_status("alpha.nvim/t3", "decision").await;
    assert_eq!(r.wait_for(2).await, 2, "{:?}", r.sent());
    assert_eq!(
        r.said()[1],
        json!({ "kind": "decision", "id": "alpha.nvim/t3" })
    );
    r.set_status("alpha.nvim/t1", "decision").await;
    assert_eq!(r.wait_for(3).await, 3, "{:?}", r.sent());
    assert_eq!(
        r.said()[2],
        json!({ "kind": "decision", "id": "alpha.nvim/t1" })
    );
}

#[tokio::test]
async fn the_first_decision_after_a_phone_subscribed_is_told_and_none_from_before() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("first", Class::Internal).await;
    // The hub has looked and nobody waits for a notice: another phone came and went.
    r.push
        .subscribe(
            "d0",
            subscription("https://push.example.com/d0", &["decision", "milestone"]),
        )
        .unwrap();
    r.set_status("alpha.nvim/t0", "doing").await;
    r.follows("decision", true).await;
    r.push.forget("d0").unwrap();
    r.set_status("alpha.nvim/t3", "decision").await;
    r.follows("decision", false).await;
    // The watcher tells of the write once more (after at most 1 s, `RefreshOptions` above); that look must be over, or it
    // would learn in place of the one asked for here. Too short a wait weakens the test, it does not make it red.
    tokio::time::sleep(Duration::from_millis(2500)).await;
    // From here on the vault does not change until the decision: the subscription alone makes the hub look.
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["decision"]),
        )
        .unwrap();
    r.follows("decision", true).await;
    r.set_status("alpha.nvim/t1", "decision").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    assert_eq!(
        r.said(),
        [json!({ "kind": "decision", "id": "alpha.nvim/t1" })]
    );
}

#[tokio::test]
async fn nothing_goes_out_for_a_private_area() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("private", Class::Private).await;
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["decision", "remind"]),
        )
        .unwrap();
    r.follows("decision", true).await;
    std::fs::write(r.vault.join(".fake-remind"), "alpha.nvim/t2=2026-11-10").unwrap();
    std::fs::write(r.vault.join(".fake-today"), "2026-11-12").unwrap();
    std::fs::write(r.vault.join(".fake-time"), "09:00").unwrap();
    r.set_status("alpha.nvim/t1", "decision").await;
    // The check that the job ran: the task of the internal area beside it, waiting in the same look, is told; of the
    // private one, neither its decision nor its reminder.
    r.set_status("open.nvim/o1", "decision").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(
        r.said(),
        [json!({ "kind": "decision", "id": "open.nvim/o1" })]
    );
}

#[tokio::test]
async fn a_notice_no_push_service_took_is_told_again() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("unsent", Class::Internal).await;
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["decision"]),
        )
        .unwrap();
    r.follows("decision", true).await;
    r.service
        .answer
        .store(500, std::sync::atomic::Ordering::SeqCst);
    r.set_status("alpha.nvim/t1", "decision").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    // The push service is back: the next look tells it again, and then no more.
    r.service
        .answer
        .store(201, std::sync::atomic::Ordering::SeqCst);
    r.set_status("alpha.nvim/t2", "doing").await;
    assert_eq!(r.wait_for(2).await, 2, "{:?}", r.sent());
    r.set_status("alpha.nvim/t2", "open").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(r.sent().len(), 2, "{:?}", r.sent());
    assert_eq!(
        r.said()[1],
        json!({ "kind": "decision", "id": "alpha.nvim/t1" })
    );
}

#[tokio::test]
async fn the_reminders_of_a_day_are_one_notice_from_eight_on_the_engine_s_clock() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("remind", Class::Internal).await;
    std::fs::write(
        r.vault.join(".fake-remind"),
        "alpha.nvim/t1=2026-11-10\nalpha.nvim/t2=2026-11-12",
    )
    .unwrap();
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["remind"]),
        )
        .unwrap();
    // An engine that does not say its day and time reminds of nothing.
    r.read().await;
    r.set_status("alpha.nvim/t0", "doing").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert!(r.sent().is_empty(), "{:?}", r.sent());
    // On 2026-11-12 before 08:00: nothing yet.
    std::fs::write(r.vault.join(".fake-today"), "2026-11-12").unwrap();
    std::fs::write(r.vault.join(".fake-time"), "07:59").unwrap();
    r.set_status("alpha.nvim/t0", "open").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert!(r.sent().is_empty(), "{:?}", r.sent());
    // From 08:00 on: one notice for both reminders, without an id (the phone opens Today), once.
    std::fs::write(r.vault.join(".fake-time"), "08:00").unwrap();
    r.set_status("alpha.nvim/t0", "doing").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    assert_eq!(r.said(), [json!({ "kind": "remind", "id": null })]);
    std::fs::write(r.vault.join(".fake-time"), "13:00").unwrap();
    r.set_status("alpha.nvim/t0", "open").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(r.sent().len(), 1, "{:?}", r.sent());
    // The next day, from the hour on: again one.
    std::fs::write(r.vault.join(".fake-today"), "2026-11-13").unwrap();
    std::fs::write(r.vault.join(".fake-time"), "08:30").unwrap();
    r.set_status("alpha.nvim/t0", "doing").await;
    assert_eq!(r.wait_for(2).await, 2, "{:?}", r.sent());
}

#[tokio::test]
async fn a_day_whose_reminders_are_private_tells_nothing() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("remind-private", Class::Private).await;
    std::fs::write(r.vault.join(".fake-remind"), "alpha.nvim/t1=2026-11-10").unwrap();
    std::fs::write(r.vault.join(".fake-today"), "2026-11-12").unwrap();
    std::fs::write(r.vault.join(".fake-time"), "09:00").unwrap();
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["remind"]),
        )
        .unwrap();
    r.read().await;
    r.set_status("alpha.nvim/t0", "doing").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert!(r.sent().is_empty(), "{:?}", r.sent());
    // The check that the job ran: a reminder of the internal area beside it is told.
    std::fs::write(
        r.vault.join(".fake-remind"),
        "alpha.nvim/t1=2026-11-10\nopen.nvim/o1=2026-11-12",
    )
    .unwrap();
    r.set_status("alpha.nvim/t0", "open").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    assert_eq!(r.said(), [json!({ "kind": "remind", "id": null })]);
}

/// The milestones as the fake engine answers `tasks.milestones` from now on.
fn milestones(r: &Rig, items: &[(&str, &str)]) {
    let items: Vec<Value> = items
        .iter()
        .map(|(id, status)| json!({ "id": id, "area": id.split('/').next().unwrap(), "status": status }))
        .collect();
    std::fs::write(
        r.vault.join(".fake-merge-milestones.json"),
        json!({ "kind": "tasks.milestones", "items": items, "incomplete": [] }).to_string(),
    )
    .unwrap();
}

#[tokio::test]
async fn a_milestone_that_is_reached_is_told_once_and_only_of_a_released_area() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("milestone", Class::Internal).await;
    // Reached before the phone subscribed: not told.
    milestones(
        &r,
        &[
            ("alpha.nvim/m0", "done"),
            ("alpha.nvim/m1", "doing"),
            ("beta.nvim/m2", "doing"),
        ],
    );
    r.push
        .subscribe(
            "d1",
            subscription("https://push.example.com/d1", &["milestone"]),
        )
        .unwrap();
    r.follows("milestone", true).await;
    assert!(r.sent().is_empty(), "{:?}", r.said());
    // Both reached in one look: only the one of the released area goes out (`beta.nvim` has no class).
    milestones(
        &r,
        &[
            ("alpha.nvim/m0", "done"),
            ("alpha.nvim/m1", "done"),
            ("beta.nvim/m2", "done"),
        ],
    );
    r.set_status("alpha.nvim/t1", "open").await;
    assert_eq!(r.wait_for(1).await, 1, "{:?}", r.sent());
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(
        r.said(),
        [json!({ "kind": "milestone", "id": "alpha.nvim/m1" })]
    );
    // Another change of the vault: it stays reached, nothing more is told.
    r.set_status("alpha.nvim/t1", "doing").await;
    tokio::time::sleep(Duration::from_millis(800)).await;
    assert_eq!(r.sent().len(), 1, "{:?}", r.said());
}
