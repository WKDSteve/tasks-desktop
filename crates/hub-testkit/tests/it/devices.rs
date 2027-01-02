//! A paired phone (tasks-mobile) at the tasks hub, with the fake engine: it reaches exactly the routes the phone page
//! asks, nothing else (appkit `MOB-02`, fail closed), and `ops` takes from it only the operations the phone page sends,
//! each at its level (`MOB-03`). A session of the PC is held to none of this.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::{AreaPolicy, Class, Entry};
use tasks_hub::config::Env;
use tasks_hub::engine::{CliEngine, CliEngineConfig, Engine};
use tasks_hub::server::{
    start_with, Extras, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig,
};
use tasks_hub::store::RefreshOptions;

/// The public key of a test device: the base point of P-256 (private key 1), uncompressed. The hub needs a point on the
/// curve to pair; this test never signs a login.
const DEVICE_KEY: &str = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";

/// `alpha.nvim` is internal, `gamma.nvim` public, `secret-area` private, `beta.nvim` has no class (unclassified).
fn policy() -> AreaPolicy {
    let entry = |class| Entry { class, repo: None };
    AreaPolicy::new(std::collections::BTreeMap::from([
        ("alpha.nvim".to_owned(), entry(Class::Internal)),
        ("gamma.nvim".to_owned(), entry(Class::Public)),
        ("secret-area".to_owned(), entry(Class::Private)),
    ]))
    .unwrap()
}

/// How long the hub believes an answer it holds (`DETAILS_TTL`). A round of questions slower than that says nothing
/// about what is held, so it is asked once more; a faster one is judged at once.
const HELD_FOR: Duration = Duration::from_secs(30);

/// The tests of this file each start a hub with an engine process; one after the other, as the write tests.
static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Git that answers every question about the vault with nothing: no vault of the work.
struct NoWork;

impl tasks_hub::repos::status::Tools for NoWork {
    fn ask<'a>(
        &'a self,
        _tool: tasks_hub::repos::status::Tool,
        _args: &'a [&'a str],
        _cwd: &'a std::path::Path,
    ) -> appkit_hub::BoxFuture<
        'a,
        Result<tasks_hub::repos::status::Said, tasks_hub::repos::status::Silent>,
    > {
        Box::pin(async {
            Ok(tasks_hub::repos::status::Said {
                code: Some(0),
                stdout: String::new(),
                stderr: String::new(),
            })
        })
    }
}

struct Rig {
    server: RunningServer,
    control: String,
    /// The tailnet name the hub was told, if any.
    tailnet: Option<String>,
    // Last: the folder is removed after the server, which has the vault open.
    _dir: Scratch,
}

impl Rig {
    async fn new(name: &str) -> Self {
        Self::with_tailnet(name, None).await
    }

    async fn with_tailnet(name: &str, tailnet: Option<&str>) -> Self {
        Self::build(name, tailnet, Vec::new(), None, false).await
    }

    /// A hub whose guard lets a device through to `routes`: what answers it there is the handler's own refusal.
    async fn past_the_guard(name: &str, routes: Vec<&'static str>) -> Self {
        Self::build(name, None, routes, None, false).await
    }

    /// A hub whose settings release the people of an `internal` meeting for a phone (`meetings.internal_people`).
    async fn with_internal_people(name: &str) -> Self {
        let files = tasks_hub::meetings::MeetingFiles::none(false).with_internal_people(true);
        Self::build(name, None, Vec::new(), Some(Arc::new(files)), false).await
    }

    /// A hub that watches its vault: a change of the finished tasks (a Backlog) is seen.
    async fn watched(name: &str) -> Self {
        Self::build(name, None, Vec::new(), None, true).await
    }

    async fn build(
        name: &str,
        tailnet: Option<&str>,
        past_the_guard: Vec<&'static str>,
        meetings: Option<Arc<tasks_hub::meetings::MeetingFiles>>,
        watched: bool,
    ) -> Self {
        let dir = Scratch::new(&format!("devices-{name}"));
        let phone_view = name.starts_with("sees-all").then(|| {
            Arc::new(tasks_hub::phoneview::PhoneView::new(
                dir.to_path_buf(),
                Arc::new(NoWork),
            ))
        });
        let vault = dir.join("vault");
        std::fs::create_dir_all(vault.join("alpha.nvim").join("ROADMAP").join("tasks")).unwrap();
        std::fs::write(vault.join(".fake-n"), "2").unwrap();
        // A private area beside the internal one: the phone is never told of it (MOB-02).
        std::fs::write(
            vault.join(".fake-extra"),
            "secret-area/plan
beta.nvim/loose
",
        )
        .unwrap();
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
                    engine_ready: true,
                    problem: None,
                    capabilities: Vec::new(),
                },
                engine: Some(engine),
                policy: Arc::new(policy()),
                usage: None,
                ui: tasks_hub::ui::UiFiles::none(),
                watch: watched.then(|| WatchConfig {
                    vault: vault.clone(),
                    refresh: RefreshOptions {
                        debounce: Duration::from_millis(100),
                        max_wait: Duration::from_secs(1),
                        interval: Duration::from_secs(300),
                    },
                }),
            },
            Extras {
                upload_dir: Some(dir.join("uploads")),
                tailnet: tailnet.map(str::to_owned),
                past_the_guard,
                meetings,
                phone_view,
                // The folder of the checkouts: the vault lies in it beside the repos.
                snapshot_root: name.starts_with("linked").then(|| dir.to_path_buf()),
                ..Extras::default()
            },
        )
        .await
        .unwrap();
        Self {
            server,
            control: control.to_hex(),
            tailnet: tailnet.map(str::to_owned),
            _dir: dir,
        }
    }

    /// A request through the tailnet (`tailscale serve`): the `Host` is the tailnet name, the origin its `https` form.
    async fn through_tailnet(
        &self,
        method: &str,
        path: &str,
        token: &str,
        body: &str,
    ) -> (u16, Value) {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let host = self.tailnet.as_deref().expect("a hub with a tailnet name");
        let mut text = format!(
            "{method} {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n"
        );
        if method != "GET" {
            text.push_str(&format!(
                "Origin: https://{host}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n",
                body.len()
            ));
        }
        text.push_str("\r\n");
        text.push_str(body);
        let mut stream = tokio::net::TcpStream::connect(self.server.addr())
            .await
            .unwrap();
        stream.write_all(text.as_bytes()).await.unwrap();
        let mut reply = Vec::new();
        stream.read_to_end(&mut reply).await.unwrap();
        let reply = String::from_utf8_lossy(&reply).into_owned();
        let (head, rest) = reply.split_once("\r\n\r\n").expect("a head");
        let status = head.split(' ').nth(1).unwrap().parse().unwrap();
        let chunked = head
            .to_ascii_lowercase()
            .contains("transfer-encoding: chunked");
        let body = if chunked {
            let mut out = String::new();
            let mut rest = rest;
            while let Some((size, tail)) = rest.split_once("\r\n") {
                let size = usize::from_str_radix(size.trim(), 16).unwrap_or(0);
                if size == 0 {
                    break;
                }
                out.push_str(&tail[..size]);
                rest = &tail[size + 2..];
            }
            out
        } else {
            rest.to_owned()
        };
        (status, serde_json::from_str(&body).unwrap_or(Value::Null))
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

    /// A GET that may take long: the fake engine starts a process for every question, where the hub's own engine is
    /// a host that stays.
    async fn get_patiently(&self, path: &str, token: &str) -> (u16, Value) {
        let auth = format!("Bearer {token}");
        let headers = [("Authorization", auth.as_str())];
        let reply =
            hub_testkit::patient::request(self.server.addr().port(), "GET", path, &headers, "")
                .await
                .unwrap();
        (
            reply.status,
            serde_json::from_str(&reply.body).unwrap_or(Value::Null),
        )
    }

    /// A one-time code from the PC.
    async fn code(&self) -> String {
        let (status, doc) = self
            .send("POST", "/api/control/pair", &self.control, "{}")
            .await;
        assert_eq!(status, 200, "{doc}");
        doc["code"].as_str().unwrap().to_owned()
    }

    /// A phone paired with a code: its id and its session.
    async fn phone(&self) -> (String, String) {
        let code = self.code().await;
        let body = json!({ "code": code, "name": "Phone", "key": DEVICE_KEY }).to_string();
        let origin = self.origin();
        let reply = patient::request(
            self.server.addr().port(),
            "POST",
            "/auth/device/pair",
            &[("Origin", &origin), ("Content-Type", "application/json")],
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

    /// A session of the PC (a code exchanged on this machine).
    async fn pc(&self) -> String {
        let code = self.code().await;
        let origin = self.origin();
        let reply = patient::request(
            self.server.addr().port(),
            "POST",
            "/auth/exchange",
            &[("Origin", &origin), ("Content-Type", "application/json")],
            &format!(r#"{{"code":"{code}"}}"#),
        )
        .await
        .unwrap();
        let doc: Value = serde_json::from_str(&reply.body).unwrap();
        doc["token"].as_str().unwrap().to_owned()
    }

    /// The PC sets the level of a device.
    async fn set_level(&self, device: &str, level: &str) {
        let body = json!({ "device": device, "level": level }).to_string();
        let (status, doc) = self
            .send("POST", "/api/control/devices/level", &self.control, &body)
            .await;
        assert_eq!(status, 200, "{doc}");
    }

    /// A request of `ops` with one operation.
    async fn op(&self, token: &str, op: &Value) -> (u16, Value) {
        let body = json!({ "client_op_id": "c-1", "ops": [op] }).to_string();
        self.send("POST", "/api/tasks/ops", token, &body).await
    }
}

/// The operations the phone page sends, one of each, and what they need.
fn phone_ops() -> [(Value, &'static str); 9] {
    [
        (
            json!({ "op": "new", "area": "alpha.nvim", "title": "From the phone" }),
            "create",
        ),
        (
            json!({ "op": "answer", "id": "alpha.nvim/t1", "question": 1, "option": 1 }),
            "create",
        ),
        (
            json!({ "op": "set", "id": "alpha.nvim/t1", "patch": { "status": "doing" } }),
            "change",
        ),
        (
            json!({ "op": "done", "id": "alpha.nvim/t2", "confirm": "x" }),
            "change",
        ),
        (
            json!({ "op": "reorder", "id": "alpha.nvim/t2", "before": "alpha.nvim/t1",
                "basis": "work_order", "area": "alpha.nvim", "if_match": "e" }),
            "change",
        ),
        (
            json!({ "op": "decision_answer", "id": "alpha.nvim/dec/2026-12-27_x",
                "choice": { "option": 2 }, "if_match": "e" }),
            "change",
        ),
        (
            json!({ "op": "time_add", "area": "alpha.nvim", "date": "2026-12-28",
                "entry": { "type": "work", "start": "08:00", "open": true } }),
            "create",
        ),
        (
            json!({ "op": "time_set", "id": "alpha.nvim/2026-12-28#1",
                "patch": { "end": "17:00" }, "if_match": "e" }),
            "change",
        ),
        (
            json!({ "op": "question_answer", "id": "alpha.nvim/p1", "key": "e9a101d1fe8eea39",
                "known": true }),
            "change",
        ),
    ]
}

fn refused(status: u16, doc: &Value, code: &str) -> bool {
    status == 403 && doc["error"]["code"] == code
}

#[tokio::test]
async fn a_phone_reaches_the_routes_of_the_phone_page_and_nothing_else() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("routes").await;
    let (_, phone) = r.phone().await;

    for path in [
        "/api/tasks/snapshot",
        "/api/tasks/areas",
        "/api/tasks/next?n=10",
        "/api/tasks/task?id=alpha.nvim/t1",
        "/api/tasks/done_preview?id=alpha.nvim/t1",
        "/api/tasks/device",
        "/api/tasks/finished",
        "/api/tasks/reports",
        "/api/tasks/report?id=alpha.nvim/x",
    ] {
        let (status, doc) = r.send("GET", path, &phone, "").await;
        assert_eq!(status, 200, "{path}: {doc}");
    }
    // The upload route takes the phone's session (what it then says of the file is the route's).
    let (status, doc) = r
        .send("POST", "/api/tasks/upload?id=alpha.nvim/t1", &phone, "{}")
        .await;
    assert!(
        status != 401 && status != 403,
        "upload is released: {status} {doc}"
    );

    // What only the desktop page needs answers the phone `not_for_devices`, before it runs.
    for (method, path) in [
        ("GET", "/api/vaults"),
        ("POST", "/api/vaults/select"),
        ("GET", "/api/tasks/about"),
        ("GET", "/api/tasks/events"),
        ("GET", "/api/tasks/search?q=a"),
        ("GET", "/api/tasks/history"),
        ("GET", "/api/tasks/release_state"),
        ("GET", "/api/tasks/claims_refresh"),
        ("GET", "/api/tasks/activity"),
        // the names of the machines and who works on what
        ("GET", "/api/tasks/machines"),
        ("GET", "/api/tasks/badge"),
        ("GET", "/api/tasks/report_file?id=alpha.nvim/x&file=a.csv"),
        ("GET", "/api/tasks/rule"),
        ("GET", "/api/tasks/engine_vars"),
        ("POST", "/api/tasks/engine_vars"),
        ("GET", "/api/tasks/control"),
        ("POST", "/api/tasks/control"),
        ("GET", "/api/tasks/vault_sync"),
        ("GET", "/api/tasks/repos"),
        ("GET", "/api/tasks/repos/suggest"),
        ("GET", "/api/tasks/repos/status?id=aaaa0001"),
        ("POST", "/api/tasks/reminders/mail"),
        ("GET", "/api/tasks/mail_account"),
        ("POST", "/api/tasks/mail_account"),
        ("POST", "/api/tasks/mail_password"),
        // other calendars: their links are secrets, their events the person's own
        ("GET", "/api/tasks/calendars"),
        ("POST", "/api/tasks/calendars"),
        (
            "GET",
            "/api/tasks/calendar_events?from=2026-03-01&to=2026-03-31",
        ),
        // the calendar file: a phone names no folder of this machine
        ("GET", "/api/tasks/time_export"),
        ("POST", "/api/tasks/time_export"),
        ("GET", "/api/tasks/time_feed"),
        ("POST", "/api/tasks/time_feed"),
        ("POST", "/api/tasks/rescan"),
        ("POST", "/api/tasks/intent"),
        ("POST", "/api/tasks/estimate"),
        ("POST", "/api/tasks/open"),
        // the folders of books on this machine, and opening one of them
        ("GET", "/api/tasks/reading"),
        ("POST", "/api/tasks/reading"),
        ("POST", "/api/tasks/open_link"),
        // the folders of sync services on this machine, and what lies in them
        ("GET", "/api/tasks/cloud"),
        ("POST", "/api/tasks/cloud"),
        ("GET", "/api/tasks/cloud_refs?id=alpha.nvim/t1"),
        ("POST", "/api/tasks/cloud_list"),
        ("POST", "/api/tasks/cloud_open"),
        ("POST", "/api/tasks/cloud_copy"),
        ("GET", "/api/tasks/meeting/ics?id=alpha.nvim/m1"),
        ("GET", "/api/tasks/meeting/thumb?id=alpha.nvim/m1"),
        (
            "GET",
            "/api/tasks/asset?kind=task&id=alpha.nvim/t1&file=assets/x.png",
        ),
        (
            "GET",
            "/api/tasks/media?kind=task&id=alpha.nvim/t1&file=assets/x.mp4",
        ),
        // the files of a calendar entry, as the entry itself
        (
            "GET",
            "/api/tasks/asset?kind=time&id=alpha.nvim/2026-11-24&file=assets/abc123/images/x.png",
        ),
        (
            "GET",
            "/api/tasks/media?kind=time&id=alpha.nvim/2026-11-24&file=assets/abc123/videos/x.mp4",
        ),
        ("GET", "/api/tasks/chapters?id=alpha.nvim/t1"),
        // of the reads over all learning paths a phone has three (`learn_next`, `learn_history`, `learn_questions`)
        ("GET", "/api/tasks/learn_notes"),
        ("GET", "/api/tasks/learn_evidence"),
        ("GET", "/api/tasks/competences"),
        ("GET", "/api/tasks/chapters?kind=report&id=alpha.nvim/r1"),
        ("GET", "/api/tasks/takt"),
        ("POST", "/api/tasks/takt"),
        ("POST", "/api/tasks/check_open"),
        ("POST", "/api/tasks/meeting_parse"),
        ("POST", "/api/tasks/board"),
        // an entry of a checklist made a task of another vault: no vault reaches a phone this way
        ("GET", "/api/tasks/promote_targets"),
        ("POST", "/api/tasks/promote_across"),
        ("GET", "/api/tasks/hello-not-a-route"),
    ] {
        let (status, doc) = r.send(method, path, &phone, r#"{"name":"main"}"#).await;
        assert!(
            refused(status, &doc, "not_for_devices"),
            "{method} {path}: {status} {doc}"
        );
    }

    // The PC still reaches them (this hub has no list of vaults: the route itself says so).
    let pc = r.pc().await;
    let (status, doc) = r.send("GET", "/api/vaults", &pc, "").await;
    assert_eq!(doc["error"]["code"], "vaults_unavailable", "{status} {doc}");
    let (status, doc) = r.send("GET", "/api/tasks/about", &pc, "").await;
    assert_eq!(status, 200, "{doc}");
}

#[tokio::test]
async fn the_finished_task_of_an_id_is_read_for_the_pc_and_refused_to_a_phone() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("task-finished").await;
    std::fs::write(
        r._dir.join("vault").join(".fake-task-done-file"),
        "alpha.nvim/Backlog/TASKS/2024-01-02_t1.md",
    )
    .unwrap();
    let pc = r.pc().await;
    // `finished=1`: the engine is asked with `finished: true` and reads the task from the Backlog.
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/task?id=alpha.nvim/t1&finished=1",
            &pc,
            "",
        )
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["finished"], true, "{doc}");
    assert_eq!(
        doc["task"]["file"], "alpha.nvim/Backlog/TASKS/2024-01-02_t1.md",
        "{doc}"
    );
    // The open task of the same id is held apart: it is not the finished one asked for before.
    let (status, doc) = r
        .send("GET", "/api/tasks/task?id=alpha.nvim/t1", &pc, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert!(doc.get("finished").is_none(), "{doc}");
    // And the other way: asked after the open one, the finished one is still read as finished.
    let (_, doc) = r
        .send(
            "GET",
            "/api/tasks/task?id=alpha.nvim/t1&finished=1",
            &pc,
            "",
        )
        .await;
    assert_eq!(doc["finished"], true, "{doc}");
    for path in [
        "/api/tasks/task?id=alpha.nvim/t1&finished=0",
        "/api/tasks/task?id=alpha.nvim/t1&finished=true",
    ] {
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 400, "{path}: {doc}");
        assert_eq!(doc["error"]["code"], "bad_query", "{path}: {doc}");
    }
    // A phone reads finished tasks only cut, page by page (`finished`): not by id, not even of a released area, and
    // the private one is not told apart from it.
    let (_, phone) = r.phone().await;
    for path in [
        "/api/tasks/task?id=alpha.nvim/t1&finished=1",
        "/api/tasks/task?id=secret-area/plan&finished=1",
    ] {
        let (status, doc) = r.send("GET", path, &phone, "").await;
        assert_eq!(status, 400, "{path}: {doc}");
        assert_eq!(doc["error"]["code"], "bad_query", "{path}: {doc}");
    }
    // Its open task it still reads.
    let (status, doc) = r
        .send("GET", "/api/tasks/task?id=alpha.nvim/t1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
}

/// The finished tasks that name a report take the engine seconds: they are read once for a state of the finished tasks.
/// A second question reads no Backlog, and after a change of one the new answer is there.
#[tokio::test(flavor = "multi_thread")]
async fn the_finished_namers_of_a_report_are_read_once_until_a_backlog_changes() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("named-finished").await;
    let vault = r._dir.join("vault");
    let title = vault.join(".fake-finished-title");
    std::fs::write(&title, "before").unwrap();
    let pc = r.pc().await;
    r.holds_a_state(&pc).await;
    let path = "/api/tasks/report_named_by?id=alpha.nvim/x&finished=1";
    let read = || {
        std::fs::read_to_string(vault.join(".fake-calls-report_named_by"))
            .unwrap_or_default()
            .lines()
            .filter(|line| line.contains("\"finished\":true"))
            .count()
    };

    // Two at once share one read.
    let (a, b) = tokio::join!(r.send("GET", path, &pc, ""), r.send("GET", path, &pc, ""));
    for (status, doc) in [a, b] {
        assert_eq!(status, 200, "{doc}");
        assert_eq!(doc["items"][1]["title"], "before", "{doc}");
        assert_eq!(doc["total"], 2, "{doc}");
    }
    assert_eq!(read(), 1, "the finished tasks were read once");
    let (_, doc) = r.send("GET", path, &pc, "").await;
    assert_eq!(doc["items"][1]["title"], "before", "{doc}");
    assert_eq!(read(), 1, "a later question reads nothing");

    std::fs::write(&title, "after").unwrap();
    let backlog = vault.join("alpha.nvim").join("Backlog").join("TASKS");
    std::fs::create_dir_all(&backlog).unwrap();
    std::fs::write(backlog.join("2026-01-07_old.md"), "x").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 200, "{doc}");
        if doc["items"][1]["title"] == "after" {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "a change of a Backlog left the held namers in place: {doc}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// What was read for one side is cut for the other: an entry the PC filled gives a phone the released areas only, and
/// one a phone filled gives the PC everything.
#[tokio::test(flavor = "multi_thread")]
async fn held_finished_namers_are_cut_for_a_phone_whoever_read_them() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("named-finished-cut").await;
    let vault = r._dir.join("vault");
    std::fs::write(
        vault.join(".fake-finished-extra"),
        "secret-area/done\nbeta.nvim/done\n",
    )
    .unwrap();
    let pc = r.pc().await;
    r.holds_a_state(&pc).await;
    let (_, phone) = r.phone().await;
    let read = || {
        std::fs::read_to_string(vault.join(".fake-calls-report_named_by"))
            .unwrap_or_default()
            .lines()
            .filter(|line| line.contains("\"finished\":true"))
            .count()
    };
    let ids = |doc: &Value| -> Vec<String> {
        doc["items"]
            .as_array()
            .expect("items")
            .iter()
            .map(|item| item["id"].as_str().unwrap().to_owned())
            .collect()
    };
    let all = [
        "alpha.nvim/t1",
        "alpha.nvim/old",
        "secret-area/done",
        "beta.nvim/done",
    ];
    let released = ["alpha.nvim/t1", "alpha.nvim/old"];

    // The PC reads and fills; the phone is answered from what is held.
    let path = "/api/tasks/report_named_by?id=alpha.nvim/x&finished=1";
    let (status, doc) = r.send("GET", path, &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(ids(&doc), all, "{doc}");
    let (status, doc) = r.send("GET", path, &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(ids(&doc), released, "{doc}");
    assert_eq!(doc["total"], 2, "{doc}");
    assert_eq!(read(), 1, "the phone was answered from what is held");

    // The other way round: the phone reads, the PC is not left with the cut answer.
    let other = "/api/tasks/report_named_by?id=alpha.nvim/y&finished=1";
    let (status, doc) = r.send("GET", other, &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(ids(&doc), released, "{doc}");
    let (status, doc) = r.send("GET", other, &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(ids(&doc), all, "{doc}");
    assert_eq!(read(), 2, "the PC was answered from what is held");
}

/// Two who ask while the finished tasks are still being read share that one read.
#[tokio::test(flavor = "multi_thread")]
async fn a_slow_read_of_the_finished_namers_is_shared_by_who_asks_meanwhile() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("named-finished-slow").await;
    let vault = r._dir.join("vault");
    std::fs::write(vault.join(".fake-finished-ms"), "1500").unwrap();
    let pc = r.pc().await;
    r.holds_a_state(&pc).await;
    let path = "/api/tasks/report_named_by?id=alpha.nvim/x&finished=1";
    let (a, b) = tokio::join!(r.send("GET", path, &pc, ""), r.send("GET", path, &pc, ""));
    for (status, doc) in [a, b] {
        assert_eq!(status, 200, "{doc}");
        assert_eq!(doc["total"], 2, "{doc}");
    }
    let reads = std::fs::read_to_string(vault.join(".fake-calls-report_named_by"))
        .unwrap_or_default()
        .lines()
        .filter(|line| line.contains("\"finished\":true"))
        .count();
    assert_eq!(reads, 1, "the finished tasks were read once");
}

/// The finished tasks of one document are read for seconds; what is held of another, and the read of another, do not
/// wait for that.
#[tokio::test(flavor = "multi_thread")]
async fn the_read_of_one_report_holds_up_no_other_report() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("named-finished-apart").await;
    let vault = r._dir.join("vault");
    let ms = vault.join(".fake-finished-ms");
    let pc = r.pc().await;
    r.holds_a_state(&pc).await;
    let path = |name: &str| format!("/api/tasks/report_named_by?id=alpha.nvim/{name}&finished=1");
    let reads = || {
        std::fs::read_to_string(vault.join(".fake-calls-report_named_by"))
            .unwrap_or_default()
            .lines()
            .filter(|line| line.contains("\"finished\":true"))
            .count()
    };
    let (status, doc) = r.send("GET", &path("held"), &pc, "").await;
    assert_eq!(status, 200, "{doc}");

    // Only the read of a `slow-...` document takes long: a file written anew for the quick one could come before the
    // slow read had looked at it.
    std::fs::write(&ms, "6000 slow-").unwrap();
    for other in ["held", "new"] {
        let before = reads();
        let slow_path = path(&format!("slow-{other}"));
        let slow = async {
            let (status, doc) = r.send("GET", &slow_path, &pc, "").await;
            assert_eq!(status, 200, "{doc}");
            std::time::Instant::now()
        };
        let quick = async {
            while reads() == before {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            let (status, doc) = r.send("GET", &path(other), &pc, "").await;
            assert_eq!(status, 200, "{doc}");
            std::time::Instant::now()
        };
        let (slow, quick) = tokio::join!(slow, quick);
        assert!(
            quick < slow,
            "{other} waited for the read of another report"
        );
    }
}

/// An answer of the engine that cannot be read is an error, and is not held as "no finished task names it".
#[tokio::test(flavor = "multi_thread")]
async fn an_unreadable_answer_of_the_finished_namers_is_not_held_as_empty() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("named-finished-broken").await;
    let vault = r._dir.join("vault");
    let broken = vault.join(".fake-finished-broken");
    std::fs::write(&broken, "").unwrap();
    let pc = r.pc().await;
    r.holds_a_state(&pc).await;
    let path = "/api/tasks/report_named_by?id=alpha.nvim/x&finished=1";
    let (status, doc) = r.send("GET", path, &pc, "").await;
    assert_eq!(status, 502, "{doc}");

    std::fs::remove_file(&broken).unwrap();
    let (status, doc) = r.send("GET", path, &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["total"], 2, "{doc}");
}

/// A read of the finished tasks that fails is not held: the next question reads again.
#[tokio::test(flavor = "multi_thread")]
async fn a_failed_read_of_the_finished_namers_is_not_held() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("named-finished-fail").await;
    let vault = r._dir.join("vault");
    let fail = vault.join(".fake-finished-fail");
    std::fs::write(&fail, "").unwrap();
    let pc = r.pc().await;
    r.holds_a_state(&pc).await;
    let path = "/api/tasks/report_named_by?id=alpha.nvim/x&finished=1";
    let (status, doc) = r.send("GET", path, &pc, "").await;
    assert_ne!(status, 200, "{doc}");

    std::fs::remove_file(&fail).unwrap();
    let (status, doc) = r.send("GET", path, &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["items"][1]["id"], "alpha.nvim/old", "{doc}");
    assert_eq!(doc["total"], 2, "{doc}");
}

/// The finished task of an id is held for the state of the finished tasks too: a change of a Backlog alone (the
/// snapshot of the open tasks stays as it was) has it read again, long before the time the hub believes a detail.
#[tokio::test]
async fn the_finished_task_of_an_id_is_read_again_after_a_change_of_a_backlog() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("task-finished-seen").await;
    let vault = r._dir.join("vault");
    let mark = vault.join(".fake-task-done-file");
    std::fs::write(&mark, "alpha.nvim/Backlog/TASKS/2024-01-02_t1.md").unwrap();
    let pc = r.pc().await;
    let path = "/api/tasks/task?id=alpha.nvim/t1&finished=1";
    // Asked until the hub holds it (it holds nothing before it has a state of the vault): the engine names another
    // file at every question, so an answer twice the same is a held one.
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    let mut n = 0;
    let held = loop {
        n += 1;
        std::fs::write(
            &mark,
            format!("alpha.nvim/Backlog/TASKS/2024-01-02_t1-{n}a.md"),
        )
        .unwrap();
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 200, "{doc}");
        std::fs::write(
            &mark,
            format!("alpha.nvim/Backlog/TASKS/2024-01-02_t1-{n}b.md"),
        )
        .unwrap();
        let (_, again) = r.send("GET", path, &pc, "").await;
        if again["task"]["file"] == doc["task"]["file"] {
            break doc["task"]["file"].clone();
        }
        assert!(
            std::time::Instant::now() < deadline,
            "the hub never held it"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    // The engine now names another file; held, the hub still says the one it holds.
    std::fs::write(&mark, "alpha.nvim/Backlog/TASKS/2024-01-03_t1.md").unwrap();
    let (_, doc) = r.send("GET", path, &pc, "").await;
    assert_eq!(doc["task"]["file"], held, "{doc}");
    // A change of a Backlog: read again.
    let backlog = vault.join("alpha.nvim").join("Backlog").join("TASKS");
    std::fs::create_dir_all(&backlog).unwrap();
    std::fs::write(backlog.join("2024-01-03_t1.md"), "---\ntitle: t1\n---\n").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        let (_, doc) = r.send("GET", path, &pc, "").await;
        if doc["task"]["file"] == "alpha.nvim/Backlog/TASKS/2024-01-03_t1.md" {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "a change of a Backlog left the held finished task in place: {doc}"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

#[tokio::test]
async fn ops_takes_from_a_phone_only_what_the_phone_page_sends_at_its_level() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("ops").await;
    let (device, phone) = r.phone().await;

    // A new phone may change (the default of this app), never trigger.
    let (status, doc) = r
        .send("POST", "/api/control/devices", &r.control, "{}")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["devices"][0]["level"], "change", "{doc}");

    // Every operation of the phone page gets past the door (the engine judges it).
    for (op, _) in phone_ops() {
        let (status, doc) = r.op(&phone, &op).await;
        assert_eq!(status, 200, "{op}: {doc}");
        assert_eq!(doc["kind"], "tasks.result", "{op}: {doc}");
    }
    // Any other operation is not for a phone, at any level, also in a dry run and next to one that is.
    let others = [
        json!({ "op": "attach", "id": "alpha.nvim/t1", "from": "clipboard" }),
        json!({ "op": "reorder", "id": "alpha.nvim/t1", "before": "alpha.nvim/t2" }),
        json!({ "op": "move_area", "id": "alpha.nvim/t1", "area": "beta" }),
        json!({ "op": "set_body", "id": "alpha.nvim/t1", "body": "x" }),
        json!({ "op": "view_delete", "name": "v" }),
        json!({ "op": "meeting_new", "area": "alpha.nvim", "title": "m", "fields": { "date": "2026-11-24" } }),
        json!({ "op": "meeting_close", "id": "alpha.nvim/m1" }),
        // a contact with a field a phone has no form for, or one it may not send
        json!({ "op": "contact_new", "area": "gamma.nvim", "name": "Rick", "fields": { "file": "x" } }),
        json!({ "op": "contact_new", "area": "gamma.nvim", "name": "Rick", "body": "text" }),
        json!({ "op": "contact_new", "area": "gamma.nvim", "name": "Rick", "slug": "x" }),
        // fields that are not an object (the hub judges the shape, not only the engine)
        json!({ "op": "contact_new", "area": "gamma.nvim", "name": "Rick", "fields": "org=x" }),
        json!({ "op": "contact_new", "area": "gamma.nvim", "name": "Rick", "fields": ["org"] }),
        json!({ "op": "contact_new", "area": "gamma.nvim", "name": "Rick", "fields": null }),
        json!({ "op": "contact_set", "id": "gamma.nvim/rick", "patch": { "type": "x" } }),
        json!({ "op": "contact_set", "id": "gamma.nvim/rick", "patch": {} }),
        // a phone does not delete a contact: it has no button for it
        json!({ "op": "contact_delete", "id": "gamma.nvim/rick" }),
        json!({ "op": "promote", "container": "alpha.nvim/p1", "point": "a" }),
        json!({ "op": "unpromote", "container": "alpha.nvim/p1", "point": "a" }),
        // whether a question was known, never the words the person typed as an answer
        json!({ "op": "question_answer", "id": "alpha.nvim/p1", "key": "e9a101d1fe8eea39", "known": true, "text": "mine" }),
        json!({ "op": "question_answer", "id": "alpha.nvim/p1", "key": "e9a101d1fe8eea39", "known": "yes" }),
        json!({ "op": "question_answer", "id": "alpha.nvim/p1", "key": "e9a101d1fe8eea39" }),
        // the questions themselves are written on the PC
        json!({ "op": "path_questions", "id": "alpha.nvim/p1", "add": ["What?"] }),
    ];
    for level in ["change", "trigger"] {
        r.set_level(&device, level).await;
        for op in &others {
            let (status, doc) = r.op(&phone, op).await;
            assert!(
                refused(status, &doc, "not_for_devices"),
                "{level} {op}: {status} {doc}"
            );
        }
    }
    let mixed = json!({ "dry_run": true, "ops": [phone_ops()[0].0, others[0]] }).to_string();
    let (status, doc) = r.send("POST", "/api/tasks/ops", &phone, &mixed).await;
    assert!(refused(status, &doc, "not_for_devices"), "{status} {doc}");

    // At `create`, a phone creates and answers, but neither sets a status nor finishes a task.
    r.set_level(&device, "create").await;
    for (op, needs) in phone_ops() {
        let (status, doc) = r.op(&phone, &op).await;
        if needs == "create" {
            assert_eq!(status, 200, "{op}: {doc}");
        } else {
            assert!(
                refused(status, &doc, "level_too_low"),
                "{op}: {status} {doc}"
            );
        }
    }
    let mixed = json!({ "ops": [phone_ops()[0].0, phone_ops()[2].0] }).to_string();
    let (status, doc) = r.send("POST", "/api/tasks/ops", &phone, &mixed).await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
    // An upload adds a file to a task that is there: that changes it, more than `create` may.
    let (status, doc) = r
        .send("POST", "/api/tasks/upload?id=alpha.nvim/t1", &phone, "{}")
        .await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");

    // At `read`, the guard keeps it from `ops` and `upload`; it still reads.
    r.set_level(&device, "read").await;
    let (status, doc) = r.op(&phone, &phone_ops()[0].0).await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
    let (status, doc) = r
        .send("POST", "/api/tasks/upload?id=alpha.nvim/t1", &phone, "{}")
        .await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
    let (status, doc) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200, "{doc}");

    // The PC is held to none of it.
    let pc = r.pc().await;
    let (status, doc) = r.op(&pc, &others[1]).await;
    assert_eq!(status, 200, "{doc}");
}

/// `task_delete` of the engine takes back a task the hub's own promotion across vaults made (`crossvault.rs`): it never
/// goes through `ops`, not from a phone at any level, not in a dry run, and not from the PC either (the door lets
/// through only the operations it names).
#[tokio::test]
async fn task_delete_never_goes_through_ops_from_a_phone_or_the_pc() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("task-delete").await;
    let (device, phone) = r.phone().await;
    let delete = json!({ "op": "task_delete", "id": "alpha.nvim/t1", "if_match": "sha256:0" });
    for level in ["read", "create", "change", "trigger"] {
        r.set_level(&device, level).await;
        let (status, doc) = r.op(&phone, &delete).await;
        assert!(status == 400 || status == 403, "{level}: {status} {doc}");
        assert_ne!(
            doc["kind"], "tasks.result",
            "{level}: the engine was not asked: {doc}"
        );
        let dry = json!({ "dry_run": true, "ops": [delete] }).to_string();
        let (status, doc) = r.send("POST", "/api/tasks/ops", &phone, &dry).await;
        assert!(
            status == 400 || status == 403,
            "{level} dry: {status} {doc}"
        );
    }
    let pc = r.pc().await;
    let (status, doc) = r.op(&pc, &delete).await;
    assert_eq!(status, 400, "{doc}");
    assert_ne!(doc["kind"], "tasks.result", "{doc}");
}

/// The contacts reach a phone cut (MOB-02, decided 2026-11-24): those of released areas; the mail addresses, numbers and
/// text only where the people are released (`public`, or `internal` with `meetings.internal_people`), never those of a
/// private or unclassified area. A phone writes a contact only there, at `create` (new) or `change` (set), never deletes one, and
/// no field the form has no place for; no answer names an address or a number.
#[tokio::test]
async fn a_phone_reads_the_contacts_of_released_areas_and_writes_them_only_where_their_data_is_released(
) {
    let _one = ONE_AT_A_TIME.lock().await;
    let entry = |area: &str| {
        json!({ "id": format!("{area}/rick"), "area": area, "slug": "rick", "name": "Rick", "org": "ACME",
                "emails": ["rick@example.org"], "phones": ["+49 170 1234567"], "tags": ["a"],
                "summary": "Reach me at rick-private@example.org", "file": format!("E:/v/{area}/CONTACTS/rick.md"),
                "etag": "e1", "valid": true, "problems": [] })
    };
    let list = json!({ "items": [entry("alpha.nvim"), entry("gamma.nvim"), entry("secret-area"), entry("beta.nvim")],
                       "total": 4, "incomplete": [] });
    let one = |area: &str| {
        json!({ "contact": entry(area), "body": "Text rick-body@example.org", "notes": "note +49 170 1234567",
                "history": [ { "id": "alpha.nvim/m1", "title": "Open", "present": true },
                             { "id": "secret-area/m9", "title": "Hidden", "present": true } ] })
    };
    let new = |area: &str| json!({ "op": "contact_new", "area": area, "name": "Rick", "fields": { "emails": ["a@b.de"] } });
    let set = |id: &str| json!({ "op": "contact_set", "id": id, "patch": { "role": "x", "phones": ["1"] } });
    let delete = |id: &str| json!({ "op": "contact_delete", "id": id });

    // Without the setting: public with its data, internal by name only, nothing of private and unclassified.
    let r = Rig::new("contacts-off").await;
    r.merge("contacts", &list);
    let (device, phone) = r.phone().await;
    let (status, doc) = r.send("GET", "/api/tasks/contacts", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    let ids: Vec<&str> = doc["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["id"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["alpha.nvim/rick", "gamma.nvim/rick"], "{doc}");
    assert_eq!(doc["items"][0].get("emails"), None, "{doc}");
    assert_eq!(doc["items"][0].get("phones"), None, "{doc}");
    assert_eq!(doc["items"][0].get("summary"), None, "{doc}");
    assert_eq!(doc["items"][0]["name"], "Rick");
    assert_eq!(
        doc["items"][1]["emails"],
        json!(["rick@example.org"]),
        "{doc}"
    );
    for word in ["secret-area", "beta.nvim", "E:/", "\"total\""] {
        assert!(!doc.to_string().contains(word), "{word} in {doc}");
    }
    assert!(
        !doc["items"][0].to_string().contains("example.org"),
        "{doc}"
    );
    // A private area asked by name is no area at all: the same 404 as one that does not exist, without asking the
    // engine (an empty page of an existing area, `partial` by `limit=1&offset=k`, would tell that it is there and how
    // many it holds).
    let calls = || {
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-contacts"))
            .unwrap_or_default()
    };
    let before = calls();
    for area in ["secret-area", "beta.nvim", "nope"] {
        let path = format!("/api/tasks/contacts?area={area}&limit=1&offset=1");
        let (status, doc) = r.send("GET", &path, &phone, "").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{area}: {doc}"
        );
    }
    assert_eq!(
        calls(),
        before,
        "the engine is not asked for an area the phone may not see"
    );
    r.merge("contact", &one("alpha.nvim"));
    let (status, doc) = r
        .send("GET", "/api/tasks/contact?id=alpha.nvim/rick", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        (doc["notes"].clone(), doc["body"].clone()),
        (json!(""), json!("")),
        "{doc}"
    );
    for word in ["example.org", "1234567", "Hidden", "secret-area", "E:/"] {
        assert!(!doc.to_string().contains(word), "{word} in {doc}");
    }
    // the meetings of an internal area are no history without the setting: who was there is what the meeting itself
    // does not tell a phone either (its participants are cut)
    assert_eq!(doc["history"], json!([]), "{doc}");
    r.merge("contact", &one("gamma.nvim"));
    let (status, doc) = r
        .send("GET", "/api/tasks/contact?id=gamma.nvim/rick", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert!(doc["notes"].as_str().unwrap().contains("1234567"), "{doc}");
    assert_eq!(
        doc["history"],
        json!([]),
        "a public contact at an internal meeting: {doc}"
    );
    for id in ["secret-area/rick", "beta.nvim/rick"] {
        let path = format!("/api/tasks/contact?id={id}");
        let (status, doc) = r.send("GET", &path, &phone, "").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{id} {doc}"
        );
    }
    // Writes: public yes, internal no (its data is not released), private and unclassified are not there.
    for op in [new("gamma.nvim"), set("gamma.nvim/rick")] {
        let (status, doc) = r.op(&phone, &op).await;
        assert_eq!(status, 200, "{op}: {doc}");
        let text = doc.to_string();
        assert!(!text.contains('@') && !text.contains("1234567"), "{text}");
    }
    for op in [new("alpha.nvim"), set("alpha.nvim/rick")] {
        let (status, doc) = r.op(&phone, &op).await;
        assert!(
            refused(status, &doc, "not_for_devices"),
            "{op}: {status} {doc}"
        );
    }
    for op in [
        new("secret-area"),
        set("secret-area/rick"),
        new("beta.nvim"),
    ] {
        let (status, doc) = r.op(&phone, &op).await;
        assert_eq!(status, 404, "{op}: {doc}");
    }
    // A phone does not delete a contact, in no area.
    for area in ["gamma.nvim", "alpha.nvim", "secret-area"] {
        let (status, doc) = r.op(&phone, &delete(&format!("{area}/rick"))).await;
        assert!(
            refused(status, &doc, "not_for_devices"),
            "{area}: {status} {doc}"
        );
    }
    // Levels: new creates, set changes, a read-only phone writes none.
    r.set_level(&device, "create").await;
    let (status, doc) = r.op(&phone, &new("gamma.nvim")).await;
    assert_eq!(status, 200, "{doc}");
    for op in [set("gamma.nvim/rick")] {
        let (status, doc) = r.op(&phone, &op).await;
        assert!(
            refused(status, &doc, "level_too_low"),
            "{op}: {status} {doc}"
        );
    }
    r.set_level(&device, "read").await;
    let (status, doc) = r.op(&phone, &new("gamma.nvim")).await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
    let (status, _) = r.send("GET", "/api/tasks/contacts", &phone, "").await;
    assert_eq!(status, 200);
    // The PC gets the documents as the engine wrote them.
    let pc = r.pc().await;
    let (_, doc) = r.send("GET", "/api/tasks/contacts", &pc, "").await;
    assert_eq!(doc["items"].as_array().unwrap().len(), 4, "{doc}");
    drop(r);

    // With the setting: the internal area gives and takes its data too; a private one still nothing.
    let r = Rig::with_internal_people("contacts-on").await;
    r.merge("contacts", &list);
    r.merge("contact", &one("alpha.nvim"));
    let (_, phone) = r.phone().await;
    let (_, doc) = r.send("GET", "/api/tasks/contacts", &phone, "").await;
    assert_eq!(
        doc["items"][0]["emails"],
        json!(["rick@example.org"]),
        "{doc}"
    );
    assert_eq!(doc["items"].as_array().unwrap().len(), 2, "{doc}");
    let (status, doc) = r
        .send("GET", "/api/tasks/contact?id=alpha.nvim/rick", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert!(doc["notes"].as_str().unwrap().contains("1234567"), "{doc}");
    let ids: Vec<&str> = doc["history"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| h["id"].as_str().unwrap())
        .collect();
    assert_eq!(
        ids,
        ["alpha.nvim/m1"],
        "the internal meeting with the setting: {doc}"
    );
    for op in [new("alpha.nvim"), set("alpha.nvim/rick")] {
        let (status, doc) = r.op(&phone, &op).await;
        assert_eq!(status, 200, "{op}: {doc}");
    }
    let (status, doc) = r.op(&phone, &new("secret-area")).await;
    assert_eq!(status, 404, "{doc}");
}

/// The reports reach a phone cut: those of released areas, without paths and files; the table of references of one names
/// ids of every area, so only the tasks and reports of released areas stay in it.
#[tokio::test]
async fn a_phone_reads_the_reports_of_released_areas_without_the_references_it_may_not_know() {
    let _one = ONE_AT_A_TIME.lock().await;
    let entry = |id: &str, area: &str| {
        json!({ "id": id, "area": area, "kind": "report", "title": "Spike", "date": "2026-01-10",
                "file": format!("{area}/ROADMAP/reports/x.md"), "files": ["x-data/a.csv"] })
    };
    let list = json!({ "items": [entry("alpha.nvim/r1", "alpha.nvim"), entry("secret-area/r2", "secret-area"),
                                 entry("secret-area/r3", "alpha.nvim"), entry("alpha.nvim/r4", "secret-area"),
                                 entry("beta.nvim/r5", "beta.nvim")],
                       "incomplete": ["secret-area/ROADMAP/reports"] });
    let one = |id: &str, area: &str| {
        json!({ "report": entry(id, area), "text": "# Spike\n\nSee `alpha.nvim/t1`.\n", "text_truncated": false,
                "refs": [
                    { "raw": "alpha.nvim/t1", "kind": "task", "target": "alpha.nvim/t1", "done": true },
                    { "raw": "secret-area/plan", "kind": "task", "target": "secret-area/plan" },
                    { "raw": "../x.md", "kind": "report", "target": "secret-area/r2" },
                    { "raw": "beta.nvim/loose", "kind": "task", "target": "beta.nvim/loose" },
                    { "raw": "alpha.nvim/r4", "kind": "report", "target": "alpha.nvim/r4" },
                    { "raw": "x-data/a.csv", "kind": "file", "target": "alpha.nvim/ROADMAP/reports/x-data/a.csv" },
                    { "raw": "ABC-12", "kind": "rule", "target": "ABC-12", "ruleset": "work" },
                    { "raw": "x@abcdef1", "kind": "commit", "repo": "x", "sha": "abcdef1" } ] })
    };
    let r = Rig::new("reports").await;
    r.merge("reports", &list);
    r.merge("report", &one("alpha.nvim/r1", "alpha.nvim"));
    let (_, phone) = r.phone().await;
    let (status, doc) = r.send("GET", "/api/tasks/reports", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["items"],
        json!([{ "id": "alpha.nvim/r1", "area": "alpha.nvim", "kind": "report", "title": "Spike", "date": "2026-01-10" }]),
        "{doc}"
    );
    assert_eq!(doc["partial"], true, "{doc}");
    assert_eq!(tells_secret(&doc), None, "{doc}");
    // Whether a word is in the text a phone does not see in full would tell more than its cut: no search for a phone.
    let (status, doc) = r
        .send("GET", "/api/tasks/reports?search=spike", &phone, "")
        .await;
    assert_eq!(status, 400, "{doc}");

    let (status, doc) = r
        .send("GET", "/api/tasks/report?id=alpha.nvim/r1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells_secret(&doc), None, "{doc}");
    assert_eq!(doc["text"], "# Spike\n\nSee `alpha.nvim/t1`.\n", "{doc}");
    assert_eq!(
        doc["refs"],
        json!([{ "raw": "alpha.nvim/t1", "kind": "task", "target": "alpha.nvim/t1", "done": true },
               { "raw": "alpha.nvim/r4", "kind": "report", "target": "alpha.nvim/r4" }]),
        "{doc}"
    );
    for word in ["ROADMAP", "a.csv", "ABC-12", "beta.nvim"] {
        assert!(!doc.to_string().contains(word), "{word} in {doc}");
    }

    // A report or an area it may not see is one that is not there, and the engine is not asked.
    let calls = |method: &str| {
        std::fs::read_to_string(r._dir.join("vault").join(format!(".fake-calls-{method}")))
            .unwrap_or_default()
    };
    let before = (calls("reports"), calls("report"));
    for path in [
        "report?id=secret-area/r2",
        "report?id=beta.nvim/r5",
        "report?id=nope/r1",
        "reports?area=secret-area",
        "reports?area=nope",
    ] {
        let (status, doc) = r
            .send("GET", &format!("/api/tasks/{path}"), &phone, "")
            .await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{path}: {doc}"
        );
    }
    assert!(
        !before.0.is_empty() && !before.1.is_empty(),
        "they are counted"
    );
    assert_eq!((calls("reports"), calls("report")), before);

    // The page of the PC reads them whole.
    let pc = r.pc().await;
    let (_, doc) = r.send("GET", "/api/tasks/reports", &pc, "").await;
    assert_eq!(doc["items"].as_array().unwrap().len(), 5, "{doc}");
    let (_, doc) = r
        .send("GET", "/api/tasks/report?id=alpha.nvim/r1", &pc, "")
        .await;
    assert_eq!(doc["refs"].as_array().unwrap().len(), 8, "{doc}");
}

/// A recording reaches a phone only as one that the text of a report of a released area links to: no other container, no
/// other file beside the report, no report it may not see (the engine is not asked for it), and nothing of another area.
#[tokio::test]
async fn a_phone_plays_the_recordings_a_report_of_a_released_area_links_to_and_no_other() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("report-media").await;
    let vault = r._dir.join("vault");
    for area in ["alpha.nvim", "secret-area"] {
        let assets = vault.join(area).join("ROADMAP/reports/assets");
        std::fs::create_dir_all(&assets).unwrap();
        for name in ["walk.webm", "beside.webm"] {
            // JSON, which the harness reads: the answer says which file it is
            let bytes = json!({ "file": format!("{area}/{name}") }).to_string();
            std::fs::write(assets.join(name), bytes).unwrap();
        }
    }
    let report = |area: &str, file: &str| {
        json!({
            "report": { "id": "alpha.nvim/r1", "area": area, "kind": "report", "title": "Spike",
                        "file": format!("{file}/ROADMAP/reports/r1.md"), "files": ["assets/beside.webm"] },
            "refs": [{ "raw": "assets/walk.webm#t=3", "kind": "file",
                       "target": format!("{file}/ROADMAP/reports/assets/walk.webm") }] })
    };
    r.merge("report", &report("alpha.nvim", "alpha.nvim"));
    let (_, phone) = r.phone().await;
    let walk = "/api/tasks/media?kind=report&id=alpha.nvim/r1&file=assets/walk.webm";
    let (status, doc) = r.send("GET", walk, &phone, "").await;
    assert_eq!(
        (status, doc),
        (200, json!({ "file": "alpha.nvim/walk.webm" }))
    );

    let calls = || std::fs::read_to_string(vault.join(".fake-calls-report")).unwrap_or_default();
    for (query, status, code) in [
        (
            "kind=report&id=alpha.nvim/r1&file=assets/beside.webm",
            404,
            "no_media",
        ),
        (
            "kind=report&id=alpha.nvim/r1&file=assets/none.webm",
            404,
            "no_media",
        ),
        (
            "kind=report&id=alpha.nvim/r1&file=assets/../r1.webm",
            400,
            "bad_query",
        ),
        (
            "kind=report&id=alpha.nvim%2Fr1&file=assets/walk.webm",
            400,
            "bad_query",
        ),
        ("kind=report&id=alpha.nvim/r1&file=r1.md", 400, "bad_query"),
        (
            "kind=report&kind=task&id=alpha.nvim/r1&file=assets/walk.webm",
            400,
            "bad_query",
        ),
        (
            "kind=task&id=alpha.nvim/r1&file=assets/walk.webm",
            403,
            "not_for_devices",
        ),
        (
            "kind=meeting&id=alpha.nvim/r1&file=assets/walk.webm",
            403,
            "not_for_devices",
        ),
        (
            "id=alpha.nvim/r1&file=assets/walk.webm",
            403,
            "not_for_devices",
        ),
    ] {
        let (got, doc) = r
            .send("GET", &format!("/api/tasks/media?{query}"), &phone, "")
            .await;
        assert_eq!(
            (got, &doc["error"]["code"]),
            (status, &json!(code)),
            "{query}: {doc}"
        );
    }
    // The reader has the same rule for an id: its `/` comes plain.
    let (status, doc) = r
        .send("GET", "/api/tasks/report?id=alpha.nvim%2Fr1", &phone, "")
        .await;
    assert_eq!(
        (status, &doc["error"]["code"]),
        (400, &json!("bad_query")),
        "{doc}"
    );
    let before = calls();
    assert!(!before.is_empty(), "they are counted");
    for id in ["secret-area/r2", "beta.nvim/r5", "nope/r1"] {
        let path = format!("/api/tasks/media?kind=report&id={id}&file=assets/walk.webm");
        let (status, doc) = r.send("GET", &path, &phone, "").await;
        assert_eq!(
            (status, &doc["error"]["code"]),
            (404, &json!("no_media")),
            "{id}: {doc}"
        );
    }
    assert_eq!(calls(), before, "the engine is not asked");

    // An answer that names another area than the id does not lead there: neither by its area nor by its file.
    for (area, file) in [("secret-area", "alpha.nvim"), ("alpha.nvim", "secret-area")] {
        r.merge("report", &report(area, file));
        let (status, doc) = r.send("GET", walk, &phone, "").await;
        assert_eq!(
            (status, &doc["error"]["code"]),
            (404, &json!("no_media")),
            "{area} {file}: {doc}"
        );
    }
}

#[cfg(unix)]
fn linked_folder(to: &std::path::Path, at: &std::path::Path) -> bool {
    std::os::unix::fs::symlink(to, at).is_ok()
}

/// A junction needs no right of its own.
#[cfg(windows)]
fn linked_folder(to: &std::path::Path, at: &std::path::Path) -> bool {
    std::os::windows::fs::symlink_dir(to, at).is_ok()
        || std::process::Command::new("cmd")
            .args(["/c", "mklink", "/J"])
            .arg(at)
            .arg(to)
            .output()
            .is_ok_and(|out| out.status.success())
}

/// A phone reads the files the text of a released task or path links to, in the released areas and in the repos, and no
/// other: not one it only names, none of a private area, of the work or with a login, nor a document of the vault.
#[tokio::test]
async fn a_phone_reads_only_the_files_a_released_text_links_to() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("linked").await;
    for (file, text) in [
        (
            "vault/alpha.nvim/ROADMAP/paths/assets/circuit.json",
            r#""circuit""#,
        ),
        (
            "vault/alpha.nvim/ROADMAP/paths/assets/beside.json",
            r#""beside""#,
        ),
        ("vault/alpha.nvim/ROADMAP/tasks/other.md", "document"),
        ("vault/secret-area/assets/x.json", r#""secret""#),
        ("Books/one.json", r#""book""#),
        ("Books/.env", "login"),
        (
            "Books/.git/config",
            "[remote \"origin\"]\n\turl = https://github.com/me/Books.git\n",
        ),
        ("Tricentis/x.json", r#""work""#),
    ] {
        let path = r._dir.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    let links = [
        "assets/circuit.json",
        "../../../../Books/gone.json",
        "../../../secret-area/assets/x.json",
        "../tasks/other.md",
        "../../../../Books/.env",
        "../../../../Tricentis/x.json",
        "../../../../../beyond.json",
    ];
    let note: String = links.iter().map(|l| format!("[x]({l}) ")).collect();
    let book = "../../../../Books/one.json";
    r.merge(
        "path",
        &json!({
            "path": { "id": "alpha.nvim/p1", "area": "alpha.nvim", "title": "P",
                      "file": "alpha.nvim/ROADMAP/paths/p1.md" },
            "body": "Text",
            "nodes": [{ "index": 1, "key": "a", "state": "open", "label": "The book",
                        "link": format!("{book}#page=3"), "note": note }],
            "levels": [] }),
    );
    let (_, phone) = r.phone().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/path?id=alpha.nvim/p1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["linked_files"],
        json!([
            { "link": book, "size": 6, "github": "https://github.com/me/Books/blob/HEAD/one.json" },
            { "link": links[0], "size": 9 },
            { "link": links[1], "github": "https://github.com/me/Books/blob/HEAD/gone.json" }
        ]),
        "{doc}"
    );
    assert_eq!(doc["nodes"][0]["link"], format!("{book}#page=3"), "{doc}");

    let ask = async |query: &str| {
        r.send(
            "GET",
            &format!("/api/tasks/linked_file?{query}"),
            &phone,
            "",
        )
        .await
    };
    for (link, text) in [(book, "book"), (links[0], "circuit")] {
        let (status, doc) = ask(&format!("kind=path&id=alpha.nvim/p1&link={link}")).await;
        assert_eq!((status, doc), (200, json!(text)), "{link}");
    }
    let refused = |link: &str| format!("kind=path&id=alpha.nvim/p1&link={link}");
    let mut queries: Vec<String> = links[1..].iter().map(|l| refused(l)).collect();
    // There, and allowed by its place, but the text does not link to it.
    queries.push(refused("assets/beside.json"));
    queries.push(refused("../paths/assets/circuit.json"));
    for id in ["secret-area/p1", "beta.nvim/p1", "nope/p1"] {
        queries.push(format!("kind=path&id={id}&link={book}"));
    }
    for query in &queries {
        let (status, doc) = ask(query).await;
        assert_eq!(
            (status, &doc["error"]["code"]),
            (404, &json!("no_file")),
            "{query}: {doc}"
        );
    }
    for query in [
        "kind=report&id=alpha.nvim/p1&link=assets/circuit.json",
        "kind=path&id=alpha.nvim/p1&link=assets/circuit.json%23x",
        "kind=path&id=alpha.nvim/p1&link=/etc/passwd",
    ] {
        let (status, doc) = ask(query).await;
        assert_eq!(
            (status, &doc["error"]["code"]),
            (400, &json!("bad_query")),
            "{query}: {doc}"
        );
    }

    // A task has the same rule.
    r.merge(
        "task",
        &json!({
            "task": { "id": "alpha.nvim/t1", "area": "alpha.nvim", "title": "T", "status": "open",
                      "file": "alpha.nvim/ROADMAP/tasks/t1.md" },
            "body": format!("[the book]({book})") }),
    );
    let (status, doc) = r
        .send("GET", "/api/tasks/task?id=alpha.nvim/t1", &phone, "")
        .await;
    assert_eq!(
        (status, &doc["linked_files"][0]["link"]),
        (200, &json!(book)),
        "{doc}"
    );
    let (status, doc) = ask(&format!("kind=task&id=alpha.nvim/t1&link={book}")).await;
    assert_eq!((status, doc), (200, json!("book")));

    // Listed and read, then its folder is replaced by a link of the file system to one of a private area: the file is
    // judged anew at every reading.
    let shelf = r._dir.join("Books/shelf");
    std::fs::create_dir_all(&shelf).unwrap();
    std::fs::write(shelf.join("x.json"), r#""shelf""#).unwrap();
    let on_shelf = "../../../../Books/shelf/x.json";
    r.merge(
        "task",
        &json!({
            "task": { "id": "alpha.nvim/t2", "area": "alpha.nvim", "title": "T", "status": "open",
                      "file": "alpha.nvim/ROADMAP/tasks/t2.md" },
            "body": format!("[the book]({book}) [shelf]({on_shelf})") }),
    );
    let query = format!("kind=task&id=alpha.nvim/t2&link={on_shelf}");
    assert_eq!(ask(&query).await, (200, json!("shelf")));
    std::fs::remove_dir_all(&shelf).unwrap();
    if linked_folder(&r._dir.join("vault/secret-area/assets"), &shelf) {
        assert!(shelf.join("x.json").is_file(), "the link leads there");
        let (status, doc) = ask(&query).await;
        assert_eq!(
            (status, &doc["error"]["code"]),
            (404, &json!("no_file")),
            "{doc}"
        );
    } else {
        eprintln!("SKIP: no link of a folder can be made here");
    }

    // An area taken back: the path says it is of another area than its id.
    r.merge(
        "path",
        &json!({ "path": { "id": "alpha.nvim/p1", "area": "secret-area", "title": "P",
                           "file": "alpha.nvim/ROADMAP/paths/p1.md" },
                 "body": format!("[x]({book})"), "nodes": [], "levels": [] }),
    );
    let (status, _) = ask(&format!("kind=path&id=alpha.nvim/p1&link={book}")).await;
    assert_eq!(status, 404);
}

/// The working order reaches a phone cut: only the released area it names, no word of the engine that names a task it
/// may not know, and no way to move a task (`reorder` writes files the phone never asked for).
#[tokio::test]
async fn a_phone_reads_the_working_order_of_a_released_area_cut() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("workorder").await;
    r.merge(
        "work_order",
        &json!({
            "entries": [
                { "id": "alpha.nvim/t1", "why": "prio 1, S", "actor": "cdx", "claimed_by": "someone", "later": "E:/v" },
                { "id": "secret-area/t2", "why": "prio 1" },
                { "id": "alpha.nvim/t3", "why": "behind secret-area/t2" },
            ],
            "held": [
                { "id": "alpha.nvim/t4", "code": "external", "why": "waits for secret-area/t2, alpha.nvim/t1",
                  "waits_for": ["secret-area/t2", "alpha.nvim/t1"] },
                { "id": "alpha.nvim/t5", "code": "blocked", "why": "waits for alpha.nvim/t4", "waits_for": ["alpha.nvim/t4"] },
                { "id": "alpha.nvim/t6", "code": "parked", "why": "parked" },
                { "id": "secret-area/t7", "code": "parked", "why": "parked" },
            ],
            "incomplete": ["secret-area/ROADMAP/tasks/x.md"] }),
    );
    let (_, phone) = r.phone().await;
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/work_order?area=alpha.nvim&variant=quick",
            &phone,
            "",
        )
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["entries"],
        json!([{ "id": "alpha.nvim/t1", "why": "prio 1, S" },
               { "id": "alpha.nvim/t3" }]),
        "{doc}"
    );
    assert_eq!(
        doc["held"],
        json!([{ "id": "alpha.nvim/t4", "code": "external", "waits_for": ["alpha.nvim/t1"], "hidden": true },
               { "id": "alpha.nvim/t5", "code": "blocked", "waits_for": ["alpha.nvim/t4"] },
               { "id": "alpha.nvim/t6", "code": "parked" }]),
        "{doc}"
    );
    assert_eq!(
        (&doc["area"], &doc["variant"], &doc["partial"]),
        (&json!("alpha.nvim"), &json!("quick"), &json!(true))
    );
    assert_eq!(tells_secret(&doc), None, "{doc}");
    for field in ["digest", "rev", "incomplete", "vault"] {
        assert!(doc.get(field).is_none(), "{field} in {doc}");
    }

    // An area it may not see is not there, and what the phone page does not ask is refused; the engine is not asked.
    let calls = || {
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-work_order"))
            .unwrap_or_default()
    };
    let before = calls();
    assert!(!before.is_empty(), "they are counted");
    for (query, want) in [
        ("area=secret-area", 404),
        ("area=nope", 404),
        ("", 400),
        ("area=alpha.nvim&first_plan=secret-area/p", 400),
        ("area=alpha.nvim&actor=me", 400),
    ] {
        let (status, doc) = r
            .send("GET", &format!("/api/tasks/work_order?{query}"), &phone, "")
            .await;
        assert_eq!(status, want, "{query}: {doc}");
        assert_eq!(tells_secret(&doc), None, "{doc}");
    }
    assert_eq!(calls(), before);

    let op = r#"{"client_op_id":"wo-1","dry_run":true,"ops":[{"op":"reorder","id":"alpha.nvim/t1","basis":"work_order"}]}"#;
    let (status, doc) = r.send("POST", "/api/tasks/ops", &phone, op).await;
    assert!(refused(status, &doc, "not_for_devices"), "{status} {doc}");

    // The PC reads it whole.
    let pc = r.pc().await;
    let (_, doc) = r
        .send("GET", "/api/tasks/work_order?area=alpha.nvim", &pc, "")
        .await;
    assert_eq!(doc["held"].as_array().unwrap().len(), 4, "{doc}");
}

/// A phone pages the contacts after the cut, not the engine's list over all areas: 150 contacts of a private area that
/// come first by name leave the first page of a phone with the 5 of a public area, and `next_offset` leads to the rest;
/// neither the page nor `partial` tells how many the private area holds.
#[tokio::test]
async fn a_phone_pages_the_contacts_after_the_cut_not_over_all_areas() {
    let _one = ONE_AT_A_TIME.lock().await;
    let entry = |area: &str, slug: String| {
        json!({ "id": format!("{area}/{slug}"), "area": area, "slug": slug, "name": slug, "emails": [], "phones": [],
                "tags": [], "summary": "", "file": format!("E:/v/{area}/CONTACTS/{slug}.md"), "etag": "e1",
                "valid": true, "problems": [] })
    };
    // by name: the private ones first (a...), then the public ones (z...)
    let mut all: Vec<serde_json::Value> = (0..150)
        .map(|i| entry("secret-area", format!("a{i:03}")))
        .collect();
    all.extend((0..5).map(|i| entry("gamma.nvim", format!("z{i:03}"))));
    let r = Rig::new("contacts-paged").await;
    r.merge("contacts", &json!({ "paged_items": all, "incomplete": [] }));
    let (_device, phone) = r.phone().await;
    let ids = |doc: &serde_json::Value| -> Vec<String> {
        doc["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["id"].as_str().unwrap().to_owned())
            .collect()
    };
    let (status, doc) = r
        .send("GET", "/api/tasks/contacts?limit=100", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        ids(&doc),
        (0..5)
            .map(|i| format!("gamma.nvim/z{i:03}"))
            .collect::<Vec<_>>(),
        "{doc}"
    );
    assert_eq!(doc["partial"], json!(false), "{doc}");
    for word in ["secret-area", "\"total\"", "150", "155", "next_offset"] {
        assert!(!doc.to_string().contains(word), "{word} in {doc}");
    }
    // A smaller page: the first two after the cut, then the next by `next_offset`, then the last one.
    let (_, first) = r
        .send("GET", "/api/tasks/contacts?limit=2", &phone, "")
        .await;
    assert_eq!(
        ids(&first),
        ["gamma.nvim/z000", "gamma.nvim/z001"],
        "{first}"
    );
    assert_eq!(
        (first["partial"].clone(), first["next_offset"].clone()),
        (json!(true), json!(2)),
        "{first}"
    );
    let (_, last) = r
        .send("GET", "/api/tasks/contacts?limit=2&offset=4", &phone, "")
        .await;
    assert_eq!(ids(&last), ["gamma.nvim/z004"], "{last}");
    assert_eq!(last["partial"], json!(false), "{last}");
    assert_eq!(last.get("next_offset"), None, "{last}");
    // A page is at most 100 (as the engine's), and an offset past what the walk can hold is answered without asking
    // the engine at all, instead of walking every page of it for each such question.
    let (status, doc) = r
        .send("GET", "/api/tasks/contacts?limit=1000000", &phone, "")
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (400, json!("bad_query")),
        "{doc}"
    );
    let calls = || {
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-contacts"))
            .unwrap_or_default()
            .lines()
            .count()
    };
    let before = calls();
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/contacts?limit=100&offset=5000",
            &phone,
            "",
        )
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["items"], json!([]), "{doc}");
    assert_eq!(
        calls(),
        before,
        "an offset past the walk asks the engine nothing"
    );
    // The PC still gets the engine's page as it is.
    let pc = r.pc().await;
    let (_, doc) = r
        .send("GET", "/api/tasks/contacts?limit=100", &pc, "")
        .await;
    assert_eq!(doc["items"].as_array().unwrap().len(), 100, "{doc}");
    assert_eq!(doc["next_offset"], json!(100), "{doc}");
}

#[tokio::test]
async fn a_tailnet_name_needs_devices_and_a_plain_name() {
    let start = |devices: Option<PathBuf>, name: &str| {
        let name = name.to_owned();
        async move {
            start_with(
                ServerConfig {
                    devices,
                    addr: "127.0.0.1:0".parse().unwrap(),
                    limits: Limits::default(),
                    clock: Arc::new(ManualClock::new()),
                    pairing_ttl: Duration::from_secs(60),
                    control_secret: Secret::generate(TOKEN_BYTES).unwrap(),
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
                    tailnet: Some(name),
                    ..Extras::default()
                },
            )
            .await
        }
    };
    let dir = Scratch::new("devices-tailnet");
    let err = start(None, "pc.example.ts.net")
        .await
        .err()
        .expect("refused");
    assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{err}");
    for bad in [
        "PC.example.ts.net",
        "pc.example.ts.net:443",
        "https://pc.example.ts.net",
        "pc",
        "10.0.0.1",
    ] {
        let err = start(Some(dir.join("devices.json")), bad)
            .await
            .err()
            .unwrap_or_else(|| panic!("{bad} is refused"));
        assert_eq!(err.kind(), std::io::ErrorKind::InvalidInput, "{bad}: {err}");
    }
    let server = start(Some(dir.join("devices.json")), "pc.example.ts.net")
        .await
        .expect("a plain name with devices starts");
    server.shutdown().await;
}

/// The default of a hub of this machine: a paired phone sees every area, until the PC hides the private ones from it.
#[tokio::test(flavor = "multi_thread")]
async fn a_phone_sees_every_area_until_the_pc_hides_the_private_ones_from_it() {
    let _one = ONE_AT_A_TIME.lock().await;
    // Watched: then the hub knows its vault, without which every phone stays cut.
    let r = Rig::watched("sees-all").await;
    let (id, phone) = r.phone().await;
    let pc = r.pc().await;
    let areas = |doc: &Value| doc.to_string();
    let seen = async |token: &str| {
        let (status, snapshot) = r.send("GET", "/api/tasks/snapshot", token, "").await;
        assert_eq!(status, 200, "{snapshot}");
        let (status, _) = r
            .send("GET", "/api/tasks/task?id=secret-area/plan", token, "")
            .await;
        (areas(&snapshot).contains("secret-area/plan"), status)
    };
    assert_eq!(seen(&phone).await, (true, 200));
    let (status, doc) = r.send("GET", "/api/tasks/areas", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert!(areas(&doc).contains("beta.nvim"), "{doc}");
    // The switch is the PC's alone.
    let hide = json!({ "device": id, "hide": true }).to_string();
    let (status, doc) = r.send("POST", "/api/tasks/phone_view", &phone, &hide).await;
    assert_eq!(status, 403, "{doc}");
    let (status, doc) = r.send("POST", "/api/tasks/phone_view", &pc, &hide).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(seen(&phone).await, (false, 404));
    let (_, doc) = r.send("GET", "/api/tasks/areas", &phone, "").await;
    assert!(
        !areas(&doc).contains("secret-area") && !areas(&doc).contains("beta.nvim"),
        "{doc}"
    );
    assert_eq!(seen(&pc).await, (true, 200));

    // The short report: not before the PC switched it on, and never for a phone that does not see every area.
    let span = "/api/tasks/brief?since=1&until=2";
    let off = async || {
        let (status, doc) = r.send("GET", span, &phone, "").await;
        (status, doc["error"]["code"].clone())
    };
    assert_eq!(off().await, (404, json!("brief_off")));
    let show = json!({ "device": id, "hide": false, "brief": true }).to_string();
    let (status, doc) = r.send("POST", "/api/tasks/phone_view", &pc, &show).await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = r.send("GET", span, &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        (&doc["mine"], &doc["others"]),
        (&json!([]), &json!([])),
        "{doc}"
    );
    let (_, doc) = r.send("GET", "/api/tasks/device", &phone, "").await;
    assert_eq!(doc["brief"], true, "{doc}");
    let (status, _) = r.send("POST", "/api/tasks/phone_view", &pc, &hide).await;
    assert_eq!(status, 200);
    assert_eq!(off().await, (404, json!("brief_off")));
}

#[tokio::test]
async fn a_phone_is_told_nothing_of_an_area_that_is_not_released() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("classes").await;
    let (_, phone) = r.phone().await;
    let pc = r.pc().await;
    let hidden = ["secret-area", "beta.nvim"];
    let tells = |doc: &Value| {
        let text = doc.to_string();
        hidden.iter().find(|word| text.contains(*word)).copied()
    };

    // The list: the tasks and areas of alpha.nvim only, with counts of those; the PC sees all.
    let (status, doc) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells(&doc), None, "{doc}");
    let tasks = doc["tasks"].as_array().unwrap();
    assert!(
        !tasks.is_empty() && tasks.iter().all(|t| t["area"] == "alpha.nvim"),
        "{doc}"
    );
    assert_eq!(doc["counts"]["listed"], tasks.len(), "{doc}");
    let (status, doc) = r.send("GET", "/api/tasks/snapshot", &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert!(doc.to_string().contains("secret-area/plan"), "{doc}");

    let (status, doc) = r.send("GET", "/api/tasks/areas", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells(&doc), None, "{doc}");
    assert_eq!(doc["areas"][0]["name"], "alpha.nvim", "{doc}");
    let (_, doc) = r.send("GET", "/api/tasks/areas", &pc, "").await;
    assert!(doc.to_string().contains("secret-area"), "{doc}");

    // A task of such an area is not there for the phone, read or written; the PC reads it.
    for path in [
        "/api/tasks/task?id=secret-area/plan",
        "/api/tasks/task?id=beta.nvim/loose",
        "/api/tasks/done_preview?id=secret-area/plan",
        "/api/tasks/next?area=secret-area",
    ] {
        let (status, doc) = r.send("GET", path, &phone, "").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{path}: {doc}"
        );
    }
    let (status, doc) = r
        .send("GET", "/api/tasks/task?id=secret-area/plan", &pc, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = r
        .send("GET", "/api/tasks/task?id=alpha.nvim/t1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = r.send("GET", "/api/tasks/next", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells(&doc), None, "{doc}");

    for op in [
        json!({ "op": "set", "id": "secret-area/plan", "patch": { "status": "doing" } }),
        json!({ "op": "done", "id": "beta.nvim/loose", "confirm": "x" }),
        json!({ "op": "answer", "id": "secret-area/plan", "question": 1, "option": 1 }),
        json!({ "op": "new", "area": "secret-area", "title": "From the phone" }),
        json!({ "op": "new", "title": "No area" }),
    ] {
        let (status, doc) = r.op(&phone, &op).await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{op}: {doc}"
        );
    }
    let new_task = json!({ "op": "new", "area": "alpha.nvim", "title": "From the phone" });
    let (status, doc) = r.op(&phone, &new_task).await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = r
        .send("POST", "/api/tasks/upload?id=secret-area/plan", &phone, "x")
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );
    // an entry of the calendar is none of the phone's, in a released area either
    for id in ["alpha.nvim/2026-11-24", "alpha.nvim/STUDY/2026-11-24"] {
        let path = format!("/api/tasks/upload?id={id}&n=1&kind=image");
        let (status, doc) = r.send("POST", &path, &phone, "x").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{id}: {doc}"
        );
    }
}

/// A phone attaches to a task, and a photo or a voice note to a meeting, nothing else: a meeting with another kind (or
/// none), a plan or a learning path of a released area (which the engine's `attach` would take under that id) is
/// refused before a byte of the file is taken; a task that is gone still answers as before (`not_found`), a task is
/// still attached to, and a meeting takes `image` and `audio`.
#[tokio::test]
async fn a_phone_uploads_to_a_task_and_only_a_photo_or_voice_note_to_a_meeting() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("not-a-task").await;
    let vault = r._dir.join("vault");
    std::fs::write(
        vault.join(".fake-not-tasks"),
        "alpha.nvim/standup\nalpha.nvim/roadmap-plan\nalpha.nvim/learn-path\nsecret-area/standup\n",
    )
    .unwrap();
    // `standup` is a meeting; the plan and the path are not.
    std::fs::write(
        vault.join(".fake-meetings"),
        "alpha.nvim/standup\nsecret-area/standup\n",
    )
    .unwrap();
    let (_, phone) = r.phone().await;
    let upload = |id: String, kind: &'static str| {
        let origin = r.origin();
        let auth = format!("Bearer {phone}");
        let port = r.server.addr().port();
        async move {
            // A name whose ending is one of the kind: the type is judged before the target is.
            let name = match kind {
                "image" => "photo.jpg",
                "video" => "clip.mp4",
                "screenshot" => "shot.png",
                _ => "note.m4a",
            };
            let kind = if kind.is_empty() {
                String::new()
            } else {
                format!("&kind={kind}")
            };
            let reply = hub_testkit::patient::request(
                port,
                "POST",
                &format!("/api/tasks/upload?id={id}{kind}"),
                &[
                    ("Authorization", auth.as_str()),
                    ("Origin", origin.as_str()),
                    ("Content-Type", "application/octet-stream"),
                    ("X-Upload-Name", name),
                ],
                hub_testkit::media::body_for(name),
            )
            .await
            .unwrap();
            let doc: Value = serde_json::from_str(&reply.body).unwrap_or(Value::Null);
            (reply.status, doc)
        }
    };
    for (id, kinds) in [
        ("alpha.nvim/standup", &["", "video", "screenshot"][..]),
        (
            "alpha.nvim/roadmap-plan",
            &["", "audio", "video", "image", "screenshot"][..],
        ),
        (
            "alpha.nvim/learn-path",
            &["", "audio", "video", "image", "screenshot"][..],
        ),
    ] {
        for kind in kinds {
            let (status, doc) = upload(id.to_owned(), kind).await;
            assert_eq!(
                (status, doc["error"]["code"].clone()),
                (403, json!("not_for_devices")),
                "{id} {kind}: {doc}"
            );
        }
    }
    // A meeting of an area the phone may not see is not there for it, whatever the kind.
    let (status, doc) = upload("secret-area/standup".to_owned(), "image").await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );
    // Nothing reached the engine but dry runs, and no file was taken into the upload folder.
    let asked = std::fs::read_to_string(vault.join(".fake-exact")).unwrap_or_default();
    assert!(
        asked.lines().all(|line| line.starts_with("true ")),
        "only dry runs: {asked}"
    );
    let taken = std::fs::read_dir(r._dir.join("uploads"))
        .map(|d| d.count())
        .unwrap_or(0);
    assert_eq!(taken, 0, "a file was taken into the upload folder");
    // A task that is gone answers as it did: the engine's `not_found`, not "only on the PC".
    let (status, doc) = upload("alpha.nvim/missing".to_owned(), "audio").await;
    assert_ne!(status, 403, "{doc}");
    assert!(doc.to_string().contains("not_found"), "{status} {doc}");
    // A task is attached to.
    let (status, doc) = upload("alpha.nvim/t1".to_owned(), "audio").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["results"][0]["changed_ids"],
        json!(["alpha.nvim/t1"]),
        "{doc}"
    );
    // A meeting takes a photo and a voice note: each attached for real.
    for kind in ["image", "audio"] {
        std::fs::remove_file(vault.join(".fake-exact")).unwrap();
        let (status, doc) = upload("alpha.nvim/standup".to_owned(), kind).await;
        assert_eq!(status, 200, "{kind}: {doc}");
        assert_eq!(
            doc["results"][0]["changed_ids"],
            json!(["alpha.nvim/standup"]),
            "{kind}: {doc}"
        );
        let asked = std::fs::read_to_string(vault.join(".fake-exact")).unwrap();
        assert!(
            asked.lines().any(|line| line.starts_with("false ")),
            "{kind}: no real attach: {asked}"
        );
    }
}

/// The chapters of a recording are written on the PC only (`chapters_set` is no operation of a phone), so a phone does
/// not attach a file the engine would read as them either, however its name is spelled; the PC does.
#[tokio::test]
async fn a_phone_does_not_upload_the_chapters_of_a_recording() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("phone-chapters").await;
    let vault = r._dir.join("vault");
    let (_, phone) = r.phone().await;
    let pc = r.pc().await;
    let upload = |token: String, name: &'static str, kind: &'static str| {
        let origin = r.origin();
        let auth = format!("Bearer {token}");
        let port = r.server.addr().port();
        async move {
            let reply = hub_testkit::patient::request(
                port,
                "POST",
                &format!("/api/tasks/upload?id=alpha.nvim/t1{kind}"),
                &[
                    ("Authorization", auth.as_str()),
                    ("Origin", origin.as_str()),
                    ("Content-Type", "application/octet-stream"),
                    ("X-Upload-Name", name),
                ],
                b"WEBVTT\n".to_vec(),
            )
            .await
            .unwrap();
            let doc: Value = serde_json::from_str(&reply.body).unwrap_or(Value::Null);
            (reply.status, doc)
        }
    };
    for name in [
        "weekly.chapters.vtt",
        "Weekly.Chapters.VTT",
        "weekly.chapters.vtt.",
        "weekly.chapters.vtt%20",
        "weekly..chapters..vtt",
        "clips%5Cweekly.chapters.vtt",
        // a long s: a file system that folds case (macOS) takes it for an `s`
        "weekly.chapter%C5%BF.vtt",
    ] {
        for kind in ["", "&kind=transcript"] {
            let (status, doc) = upload(phone.clone(), name, kind).await;
            assert_eq!(
                (status, doc["error"]["code"].clone()),
                (403, json!("not_for_devices")),
                "{name} {kind}: {doc}"
            );
        }
    }
    let taken = std::fs::read_dir(r._dir.join("uploads"))
        .map(|d| d.count())
        .unwrap_or(0);
    assert_eq!(taken, 0, "a file was taken into the upload folder");
    assert!(
        !vault.join(".fake-exact").exists(),
        "the engine was not asked"
    );
    // Another `.vtt` (the transcript of a call) goes from the phone, and the PC attaches the chapters as before.
    let (status, doc) = upload(phone.clone(), "weekly.vtt", "&kind=transcript").await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = upload(pc.clone(), "weekly.chapters.vtt", "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["results"][0]["ok"], json!(true), "{doc}");
}

/// A photo for an id that is no open task asks the engine whether it is a meeting; a refusal of that question (other than
/// `not_found`) reaches the phone by its code alone, never with the engine's wording (which may name a file of the vault).
#[tokio::test]
async fn a_refused_meeting_question_reaches_the_phone_without_its_wording() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("meeting-refused").await;
    let vault = r._dir.join("vault");
    std::fs::write(vault.join(".fake-not-tasks"), "alpha.nvim/standup\n").unwrap();
    std::fs::write(vault.join(".fake-meeting-refused"), "").unwrap();
    let (_, phone) = r.phone().await;
    let auth = format!("Bearer {phone}");
    let origin = r.origin();
    let reply = hub_testkit::patient::request(
        r.server.addr().port(),
        "POST",
        "/api/tasks/upload?id=alpha.nvim/standup&kind=image",
        &[
            ("Authorization", auth.as_str()),
            ("Origin", origin.as_str()),
            ("Content-Type", "application/octet-stream"),
            ("X-Upload-Name", "photo.jpg"),
        ],
        hub_testkit::media::body_for("photo.jpg"),
    )
    .await
    .unwrap();
    let doc: Value = serde_json::from_str(&reply.body).unwrap_or(Value::Null);
    assert_eq!(
        doc["error"]["code"],
        json!("invalid_argument"),
        "{} {doc}",
        reply.status
    );
    assert!(
        !reply.body.contains("private") && !reply.body.contains("front matter"),
        "the engine's wording reached the phone: {}",
        reply.body
    );
}

/// A photo of a meeting is on its way, and meanwhile the meeting is gone (its id now names a plan): the hub asks again
/// right before the real `attach`, and nothing is attached.
#[tokio::test]
async fn a_phone_upload_whose_meeting_is_gone_during_the_transfer_attaches_nothing() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("meeting-gone").await;
    let vault = r._dir.join("vault");
    std::fs::write(vault.join(".fake-not-tasks"), "alpha.nvim/standup\n").unwrap();
    std::fs::write(vault.join(".fake-meetings"), "alpha.nvim/standup\n").unwrap();
    let (_, phone) = r.phone().await;
    let mut body = hub_testkit::media::body_for("photo.jpg");
    body.resize(4096, b'x');
    let head = format!(
        "POST /api/tasks/upload?id=alpha.nvim/standup&kind=image HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {phone}\r\nOrigin: {origin}\r\nContent-Type: application/octet-stream\r\nX-Upload-Name: photo.jpg\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n",
        port = r.server.addr().port(),
        origin = r.origin(),
        len = body.len(),
    );
    let mut stream = tokio::net::TcpStream::connect(r.server.addr())
        .await
        .unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(&body[..2048]).await.unwrap();
    let asked = vault.join(".fake-exact");
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while !std::fs::read_to_string(&asked).is_ok_and(|t| t.lines().any(|l| l.starts_with("true ")))
    {
        assert!(std::time::Instant::now() < deadline, "no dry run");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    // The meeting is gone; a plan of that name is there now.
    std::fs::write(vault.join(".fake-meetings"), "").unwrap();
    stream.write_all(&body[2048..]).await.unwrap();
    let mut reply = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), stream.read_to_end(&mut reply))
        .await
        .unwrap()
        .unwrap();
    let reply = String::from_utf8_lossy(&reply);
    assert!(reply.starts_with("HTTP/1.1 404"), "{reply}");
    let attached = std::fs::read_to_string(&asked).unwrap_or_default();
    assert!(
        attached.lines().all(|line| line.starts_with("true ")),
        "a real attach reached the engine: {attached}"
    );
}

/// The transfer of a file can take minutes: a task that is no longer open when the file has arrived leaves its id to a
/// plan or meeting of that name, so the hub asks again right before the real `attach`, and nothing is attached.
#[tokio::test]
async fn a_phone_upload_whose_task_is_gone_during_the_transfer_attaches_nothing() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("gone-in-transfer").await;
    let vault = r._dir.join("vault");
    let (_, phone) = r.phone().await;
    let mut body = hub_testkit::media::body_for("note.m4a");
    body.resize(4096, b'x');
    let head = format!(
        "POST /api/tasks/upload?id=alpha.nvim/t1&kind=audio HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {phone}\r\nOrigin: {origin}\r\nContent-Type: application/octet-stream\r\nX-Upload-Name: note.m4a\r\nContent-Length: {len}\r\nConnection: close\r\n\r\n",
        port = r.server.addr().port(),
        origin = r.origin(),
        len = body.len(),
    );
    let mut stream = tokio::net::TcpStream::connect(r.server.addr())
        .await
        .unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(&body[..2048]).await.unwrap();
    // The dry run has passed (the task was open then) ...
    let asked = vault.join(".fake-exact");
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while !std::fs::read_to_string(&asked).is_ok_and(|t| t.lines().any(|l| l.starts_with("true ")))
    {
        assert!(std::time::Instant::now() < deadline, "no dry run");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    // ... and while the file is on its way, the task is finished: its id now names a meeting of that name.
    std::fs::write(vault.join(".fake-not-tasks"), "alpha.nvim/t1\n").unwrap();
    stream.write_all(&body[2048..]).await.unwrap();
    let mut reply = Vec::new();
    tokio::time::timeout(Duration::from_secs(10), stream.read_to_end(&mut reply))
        .await
        .unwrap()
        .unwrap();
    let reply = String::from_utf8_lossy(&reply);
    assert!(reply.starts_with("HTTP/1.1 404"), "{reply}");
    assert!(reply.contains("not_found"), "{reply}");
    let attached = std::fs::read_to_string(&asked).unwrap_or_default();
    assert!(
        attached.lines().all(|line| line.starts_with("true ")),
        "a real attach reached the engine: {attached}"
    );
}

/// The second wall: a route that is not released for devices refuses a phone in its handler too, so that releasing it
/// at the guard later does not hand the phone what it may not see. The guard of this hub lets the phone through.
/// The finished tasks reach a phone for its task calendar (tasks-mobile `taskCalendar.ts`), cut (MOB-02): only those of
/// released areas, each with the fields of `FINISHED_FIELDS`, paged and counted after the cut. 150 finished tasks of a
/// private area that are newer than the 5 of a public one leave the phone with the 5, `total` 5, and nothing that tells
/// of the 150 or of the area: no `stats`, no `undated`, no `digest` of the whole vault.
#[tokio::test]
async fn a_phone_reads_the_finished_tasks_of_released_areas_counted_after_the_cut() {
    let _one = ONE_AT_A_TIME.lock().await;
    let entry = |area: &str, slug: String, done: &str| {
        json!({ "id": format!("{area}/{slug}"), "area": area, "slug": slug, "title": format!("T {slug}"),
                "done": done, "created": "2026-11-01", "due": "2026-11-20", "prio": 2, "tags": ["x"],
                "plan": "secret-area/plan", "phase": "a", "commits": ["repo@abcdef1"], "ci": "green",
                "outcome": "seen", "outcome_reason": "see secret-area/notes", "point": "secret-area/path#k",
                "done_in": "secret-area/x", "file": format!("E:/v/{area}/Backlog/TASKS/{done}_{slug}.md") })
    };
    // newest first: the private ones, then one without a class, then the public ones
    let mut all: Vec<Value> = (0..150)
        .map(|i| entry("secret-area", format!("s{i:03}"), "2026-12-01"))
        .collect();
    all.push(entry("beta.nvim", "loose".to_owned(), "2026-11-30"));
    all.extend((0..5).map(|i| entry("gamma.nvim", format!("g{i:03}"), "2026-11-29")));
    let r = Rig::new("finished").await;
    r.areas_extra(&["gamma.nvim"]);
    r.merge(
        "finished",
        &json!({ "paged_items": all, "incomplete": ["secret-area", "gamma.nvim"] }),
    );
    let (_device, phone) = r.phone().await;
    let ids = |doc: &Value| -> Vec<String> {
        doc["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["id"].as_str().unwrap().to_owned())
            .collect()
    };
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/finished?since=2026-11-01&until=2026-12-31&limit=100&offset=0",
            &phone,
            "",
        )
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], json!("tasks.finished"), "{doc}");
    assert_eq!(
        ids(&doc),
        (0..5)
            .map(|i| format!("gamma.nvim/g{i:03}"))
            .collect::<Vec<_>>(),
        "{doc}"
    );
    assert_eq!(doc["total"], json!(5), "{doc}");
    assert_eq!(doc["incomplete"], json!(["gamma.nvim"]), "{doc}");
    assert_eq!(doc["partial"], json!(false), "{doc}");
    let first = &doc["items"][0];
    for (field, value) in [
        ("title", json!("T g000")),
        ("done", json!("2026-11-29")),
        ("created", json!("2026-11-01")),
        ("due", json!("2026-11-20")),
        ("prio", json!(2)),
        ("outcome", json!("seen")),
    ] {
        assert_eq!(first[field], value, "{field}: {first}");
    }
    for field in [
        "file",
        "plan",
        "commits",
        "ci",
        "outcome_reason",
        "point",
        "done_in",
    ] {
        assert_eq!(first.get(field), None, "{field} in {first}");
    }
    for word in [
        "secret-area",
        "beta.nvim",
        "150",
        "156",
        "next_offset",
        "stats",
        "undated",
        "digest",
        "asked",
        "Backlog",
    ] {
        assert!(!doc.to_string().contains(word), "{word} in {doc}");
    }
    // A smaller page: the first two after the cut, then the next by `next_offset`, then the last one.
    let (_, page) = r
        .send("GET", "/api/tasks/finished?limit=2", &phone, "")
        .await;
    assert_eq!(ids(&page), ["gamma.nvim/g000", "gamma.nvim/g001"], "{page}");
    assert_eq!(
        (page["total"].clone(), page["next_offset"].clone()),
        (json!(5), json!(2)),
        "{page}"
    );
    let (_, last) = r
        .send("GET", "/api/tasks/finished?limit=2&offset=4", &phone, "")
        .await;
    assert_eq!(ids(&last), ["gamma.nvim/g004"], "{last}");
    assert_eq!(last.get("next_offset"), None, "{last}");
    // An area that is not released is not there, without asking the engine; a plan or the CI states are not for a
    // phone (the count of a plan of a private area would tell of it), nor a page larger than the engine's.
    let calls = || {
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-finished"))
            .unwrap_or_default()
            .lines()
            .count()
    };
    let before = calls();
    for area in ["secret-area", "beta.nvim"] {
        let (status, doc) = r
            .send(
                "GET",
                &format!("/api/tasks/finished?area={area}"),
                &phone,
                "",
            )
            .await;
        assert_eq!(status, 404, "{area}: {doc}");
    }
    for (path, code) in [
        (
            "/api/tasks/finished?plan=gamma.nvim/p",
            (403, "not_for_devices"),
        ),
        ("/api/tasks/finished?ci=green", (403, "not_for_devices")),
        ("/api/tasks/finished?limit=101", (400, "bad_query")),
    ] {
        let (status, doc) = r.send("GET", path, &phone, "").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (code.0, json!(code.1)),
            "{path}: {doc}"
        );
    }
    assert_eq!(
        calls(),
        before,
        "a refused question asks the engine nothing"
    );
    // The PC still gets the engine's page as it is.
    let pc = r.pc().await;
    let (_, doc) = r
        .send("GET", "/api/tasks/finished?limit=100", &pc, "")
        .await;
    assert_eq!(doc["items"].as_array().unwrap().len(), 100, "{doc}");
    assert_eq!(doc["total"], json!(156), "{doc}");
    assert!(doc["items"][0]["file"].is_string(), "{doc}");
    // no name of a machine reaches a phone, so it may not narrow by one either
    let (status, doc) = r
        .send("GET", "/api/tasks/finished?machine=box-1", &phone, "")
        .await;
    assert_eq!(status, 400, "{doc}");
}

/// A finished task for the tests of `/api/tasks/finished`: `n` makes the id, `done` the day it was finished.
fn finished_task(area: &str, n: usize, done: &str) -> Value {
    json!({ "id": format!("{area}/f{n:05}"), "area": area, "slug": format!("f{n:05}"),
            "title": format!("F {n:05}"), "done": done })
}

/// The ids of a page of `finished`.
fn finished_ids(doc: &Value) -> Vec<String> {
    doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|e| e["id"].as_str().unwrap_or_default().to_owned())
        .collect()
}

/// Every page of a phone's question, followed by `next_offset`: the ids in order, and the first page.
async fn finished_pages(r: &Rig, phone: &str, question: &str) -> (Vec<String>, Value) {
    let (status, first) = r
        .send("GET", &format!("/api/tasks/finished?{question}"), phone, "")
        .await;
    assert_eq!(status, 200, "{first}");
    let mut ids = finished_ids(&first);
    let mut next = first["next_offset"].as_u64();
    while let Some(offset) = next {
        let (status, page) = r
            .send(
                "GET",
                &format!("/api/tasks/finished?{question}&offset={offset}"),
                phone,
                "",
            )
            .await;
        assert_eq!(status, 200, "{page}");
        ids.extend(finished_ids(&page));
        next = page["next_offset"].as_u64();
    }
    (ids, first)
}

/// MOB-02: the hub asks the engine for the finished tasks of the released areas only. Two vaults with the same released
/// tasks, one of them with 6000 finished tasks in a private area: the phone gets the same answer (`partial` too) from
/// the same number of engine questions, and nothing of the private area reaches the engine's questions.
#[tokio::test]
async fn the_finished_tasks_of_a_private_area_change_nothing_a_phone_can_see() {
    let _one = ONE_AT_A_TIME.lock().await;
    let released: Vec<Value> = (0..120)
        .map(|n| finished_task("gamma.nvim", n, "2026-11-20"))
        .chain((0..30).map(|n| finished_task("alpha.nvim", n, "2026-11-25")))
        .collect();
    let mut answers = Vec::new();
    for private in [0_usize, 6000] {
        let r = Rig::new(&format!("finished-private-{private}")).await;
        r.areas_extra(&["gamma.nvim"]);
        let mut all: Vec<Value> = (0..private)
            .map(|n| finished_task("secret-area", n, "2026-12-01"))
            .collect();
        all.extend(released.iter().cloned());
        r.merge("finished", &json!({ "paged_items": all }));
        let (_device, phone) = r.phone().await;
        let (ids, first) = finished_pages(&r, &phone, "limit=100").await;
        let asked = std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-finished"))
            .unwrap_or_default();
        assert!(!asked.contains("secret-area"), "{asked}");
        assert!(
            asked.lines().all(|line| line.contains("\"area\"")),
            "a question over every area: {asked}"
        );
        answers.push((
            ids,
            first["total"].clone(),
            first["partial"].clone(),
            first["incomplete"].clone(),
            r.finished_calls(),
        ));
    }
    assert_eq!(answers[0], answers[1]);
    let (ids, total, partial, _, _) = &answers[0];
    assert_eq!((total, partial), (&json!(150), &json!(false)));
    // The newest first over both areas, as the engine orders them.
    assert_eq!(ids[0], "alpha.nvim/f00000");
    assert_eq!(ids[30], "gamma.nvim/f00000");
    assert_eq!(ids.len(), 150);
}

/// 5100 finished tasks of a released area, asked without a window: the phone is given all of them, none is cut off
/// silently.
#[tokio::test]
async fn a_phone_is_given_every_finished_task_of_a_large_released_area() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("finished-large").await;
    r.areas_extra(&["gamma.nvim"]);
    let all: Vec<Value> = (0..5100)
        .map(|n| finished_task("gamma.nvim", n, "2026-11-20"))
        .collect();
    r.merge("finished", &json!({ "paged_items": all }));
    let (_device, phone) = r.phone().await;
    let started = std::time::Instant::now();
    let (status, doc) = r
        .get_patiently("/api/tasks/finished?limit=100&offset=5000", &phone)
        .await;
    eprintln!("5100 finished tasks read in {:?}", started.elapsed());
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        (doc["total"].clone(), doc["partial"].clone()),
        (json!(5100), json!(false))
    );
    let ids = finished_ids(&doc);
    assert_eq!(ids.first().map(String::as_str), Some("gamma.nvim/f05000"));
    assert_eq!(ids.last().map(String::as_str), Some("gamma.nvim/f05099"));
}

/// A task finished between two pages of the engine moves the list: the walk sees it (the next page does not start
/// with the last task read) and begins anew, so the phone gets every task once and `total` counts them once.
#[tokio::test]
async fn a_task_finished_between_two_engine_pages_is_counted_once() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("finished-race").await;
    r.areas_extra(&["gamma.nvim"]);
    let before: Vec<Value> = (0..150)
        .map(|n| finished_task("gamma.nvim", n, "2026-11-20"))
        .collect();
    let mut after = vec![finished_task("gamma.nvim", 99_999, "2026-12-02")];
    after.extend(before.iter().cloned());
    // The engine is asked for `alpha.nvim` first (none), then for the pages of `gamma.nvim`: from its second page on
    // (the third question), the newly finished task is the first of the list.
    r.merge(
        "finished",
        &json!({ "paged_items": before, "paged_items_later": { "call": 3, "items": after } }),
    );
    let (_device, phone) = r.phone().await;
    let (ids, first) = finished_pages(&r, &phone, "limit=100").await;
    let mut once = ids.clone();
    once.sort();
    once.dedup();
    assert_eq!(once.len(), ids.len(), "a task twice: {ids:?}");
    assert_eq!(ids.len(), 151, "{ids:?}");
    assert_eq!(ids[0], "gamma.nvim/f99999");
    assert_eq!(first["total"], json!(151), "{first}");
    // The walk met the change and began anew: two pages of `gamma.nvim` after the first try.
    let asked = std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-finished"))
        .unwrap_or_default();
    assert_eq!(
        asked
            .lines()
            .filter(|l| l.contains("gamma.nvim") && l.contains("\"offset\":0"))
            .count(),
        2,
        "{asked}"
    );
}

/// The next pages of the same question are cut from what the hub holds: they ask the engine nothing. A change of the
/// finished tasks (a file in a Backlog) makes the hub read them again.
#[tokio::test]
async fn the_pages_of_one_question_are_read_once_until_the_finished_tasks_change() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("finished-held").await;
    r.areas_extra(&["gamma.nvim"]);
    let all: Vec<Value> = (0..250)
        .map(|n| finished_task("gamma.nvim", n, "2026-11-20"))
        .collect();
    r.merge("finished", &json!({ "paged_items": all }));
    let (_device, phone) = r.phone().await;
    r.holds_a_state(&phone).await;
    let mut rounds = 0;
    loop {
        rounds += 1;
        let round = std::time::Instant::now();
        let _ = r
            .send("GET", "/api/tasks/finished?limit=50", &phone, "")
            .await;
        let before = r.finished_calls();
        let (_, page) = r
            .send("GET", "/api/tasks/finished?limit=50&offset=50", &phone, "")
            .await;
        assert_eq!(
            finished_ids(&page).first().map(String::as_str),
            Some("gamma.nvim/f00050")
        );
        if r.finished_calls() == before {
            break;
        }
        assert!(
            round.elapsed() >= HELD_FOR && rounds < 10,
            "every page asked the engine again"
        );
    }
    let held = r.finished_calls();
    let backlog = r
        ._dir
        .join("vault")
        .join("gamma.nvim")
        .join("Backlog")
        .join("TASKS");
    std::fs::create_dir_all(&backlog).unwrap();
    std::fs::write(backlog.join("2026-12-03_new.md"), "---\ntitle: new\n---\n").unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    loop {
        let _ = r
            .send("GET", "/api/tasks/finished?limit=50&offset=100", &phone, "")
            .await;
        if r.finished_calls() > held {
            break;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "a change of a Backlog left the held finished tasks in place"
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

/// A walk of the finished tasks larger than one entry of the hub's table may be (`DETAILS_ONE_MAX`, 4 MiB) is held
/// too, in pieces: the next pages of the same question ask the engine nothing, and say the same `total`.
#[tokio::test]
async fn the_pages_of_a_walk_over_four_mib_are_read_once() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::watched("finished-held-large").await;
    r.areas_extra(&["gamma.nvim"]);
    let long = "x".repeat(20 * 1024);
    let all: Vec<Value> = (0..250)
        .map(|n| {
            let mut task = finished_task("gamma.nvim", n, "2026-11-20");
            task["title"] = json!(format!("F {n:05} {long}"));
            task
        })
        .collect();
    assert!(json!(all).to_string().len() > 4 * 1024 * 1024);
    r.merge("finished", &json!({ "paged_items": all }));
    let (_device, phone) = r.phone().await;
    r.holds_a_state(&phone).await;
    let mut rounds = 0;
    loop {
        rounds += 1;
        let round = std::time::Instant::now();
        let (_, first) = r
            .send("GET", "/api/tasks/finished?limit=2", &phone, "")
            .await;
        assert_eq!(first["total"], json!(250), "{}", first["total"]);
        let before = r.finished_calls();
        let mut pages = Vec::new();
        // Pages of 2 (the test client takes at most 64 KiB of a reply), in two different pieces.
        for offset in [100, 248] {
            let (status, page) = r
                .send(
                    "GET",
                    &format!("/api/tasks/finished?limit=2&offset={offset}"),
                    &phone,
                    "",
                )
                .await;
            assert_eq!(status, 200);
            assert_eq!(page["total"], json!(250));
            pages.push(finished_ids(&page));
        }
        assert_eq!(
            pages[0].first().map(String::as_str),
            Some("gamma.nvim/f00100")
        );
        assert_eq!(pages[1].len(), 2);
        assert_eq!(
            pages[1].last().map(String::as_str),
            Some("gamma.nvim/f00249")
        );
        if r.finished_calls() == before {
            break;
        }
        assert!(
            round.elapsed() >= HELD_FOR && rounds < 10,
            "every page of a large walk asked the engine again"
        );
    }
}

#[tokio::test]
async fn a_route_not_released_for_devices_refuses_a_phone_in_its_handler_too() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::past_the_guard(
        "second-wall",
        vec![
            "asset",
            "chapters",
            "report_file",
            "report_file_reveal",
            "code_open",
            "meeting/ics",
            "meeting/thumb",
            "meeting_parse",
            "board",
            "task_tree",
            "plan_history",
            "milestones",
            "takt",
        ],
    )
    .await;
    let (_, phone) = r.phone().await;
    for (method, path, body) in [
        (
            "GET",
            "/api/tasks/asset?kind=task&id=alpha.nvim/t1&file=assets/x.png",
            "",
        ),
        (
            "GET",
            "/api/tasks/media?kind=task&id=alpha.nvim/t1&file=assets/x.mp4",
            "",
        ),
        (
            "GET",
            "/api/tasks/asset?kind=time&id=alpha.nvim/2026-11-24&file=assets/abc123/images/x.png",
            "",
        ),
        (
            "GET",
            "/api/tasks/media?kind=time&id=alpha.nvim/2026-11-24&file=assets/abc123/videos/x.mp4",
            "",
        ),
        ("GET", "/api/tasks/chapters?id=alpha.nvim/t1", ""),
        ("GET", "/api/tasks/takt", ""),
        (
            "POST",
            "/api/tasks/takt",
            r#"{"kind":"task","id":"alpha.nvim/t1","file":"assets/x.mp4","at_ms":0}"#,
        ),
        (
            "GET",
            "/api/tasks/report_file?id=alpha.nvim/r&file=alpha.nvim/x.csv",
            "",
        ),
        (
            "POST",
            "/api/tasks/report_file_reveal",
            r#"{"id":"alpha.nvim/r","file":"alpha.nvim/x.csv"}"#,
        ),
        (
            "POST",
            "/api/tasks/code_open",
            r#"{"id":"alpha.nvim/t1","place":"lua/x.lua"}"#,
        ),
        ("GET", "/api/tasks/meeting/ics?id=alpha.nvim/m1", ""),
        ("GET", "/api/tasks/meeting/thumb?id=alpha.nvim/m1", ""),
        (
            "POST",
            "/api/tasks/meeting_parse",
            r#"{"text":"24.11. 9:30 Stand"}"#,
        ),
        (
            "POST",
            "/api/tasks/board",
            r#"{"id":"alpha.nvim/m1","name":"b","ink":"{}","svg":"<svg/>"}"#,
        ),
        ("GET", "/api/tasks/task_tree?id=alpha.nvim/t1", ""),
        ("GET", "/api/tasks/plan_history?id=alpha.nvim/p1", ""),
        ("GET", "/api/tasks/milestones", ""),
    ] {
        let (status, doc) = r.send(method, path, &phone, body).await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (403, json!("not_for_devices")),
            "{method} {path}: {doc}"
        );
    }
}

/// The places in code of a task (`code`): a phone reads those of a task of a released area, never with `open` (it
/// opens nothing on the PC); a task of an area that is not released is not there for it, and the engine is not asked.
#[tokio::test]
async fn a_phone_reads_the_places_in_code_of_a_released_area_without_open() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("code-phone").await;
    let (_, phone) = r.phone().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/code?id=alpha.nvim/t1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["places"][0]["place"], "lua/x.lua", "{doc}");
    assert_eq!(doc["places"][0]["open"], false, "{doc}");
    // cut for a phone like every route of a device: no digest of the vault (the fake engine sends one)
    assert!(doc.get("digest").is_none(), "{doc}");
    assert!(doc.get("vault").is_none(), "{doc}");
    for path in [
        "/api/tasks/code?id=secret-area/plan",
        "/api/tasks/code?id=beta.nvim/loose",
    ] {
        let (status, doc) = r.send("GET", path, &phone, "").await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{path}: {doc}"
        );
    }
}

/// The learning tree of a task (`task_tree`): the PC reads the engine's document, a malformed id is refused before the
/// engine is asked, and a phone gets nothing of it (the route is not one of its routes).
#[tokio::test]
async fn the_pc_reads_the_learning_tree_of_a_task_and_a_phone_does_not() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("task-tree").await;
    r.merge(
        "task_tree",
        &json!({ "id": "alpha.nvim/t1", "title": "T1", "etag": "sha256:1", "has_tree": true, "nodes": [],
                 "progress": { "learned": 0, "seen": 0, "dropped": 0, "open": 0, "blocked": 0, "total": 0 },
                 "tree_problems": [] }),
    );
    let pc = r.pc().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/task_tree?id=alpha.nvim/t1", &pc, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.task_tree", "{doc}");
    assert_eq!(doc["etag"], "sha256:1", "{doc}");
    for path in [
        "/api/tasks/task_tree",
        "/api/tasks/task_tree?id=..%2Fx",
        "/api/tasks/task_tree?id=a/t&x=1",
    ] {
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 400, "{path}: {doc}");
    }
    let (_, phone) = r.phone().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/task_tree?id=alpha.nvim/t1", &phone, "")
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (403, json!("not_for_devices")),
        "{doc}"
    );
}

/// How a plan grew (`plan_history`): the PC reads the engine's document, a query without one well-formed id is refused
/// before the engine is asked, and a phone gets nothing of it (the route is not one of its routes).
#[tokio::test]
async fn the_pc_reads_the_history_of_a_plan_and_a_phone_does_not() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("plan-history").await;
    r.merge(
        "plan_history",
        &json!({ "id": "alpha.nvim/p1", "title": "P1", "finished": false, "start": "2026-01-01", "basis": "git",
                 "undated": 0, "points": [{ "day": "2026-01-01", "total": 2, "done": 1 }], "incomplete": [] }),
    );
    let pc = r.pc().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/plan_history?id=alpha.nvim/p1", &pc, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.plan_history", "{doc}");
    assert_eq!(doc["points"][0]["total"], 2, "{doc}");
    for path in [
        "/api/tasks/plan_history",
        "/api/tasks/plan_history?id=..%2Fx",
        "/api/tasks/plan_history?id=a/p&x=1",
    ] {
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 400, "{path}: {doc}");
    }
    let (_, phone) = r.phone().await;
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/plan_history?id=alpha.nvim/p1",
            &phone,
            "",
        )
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (403, json!("not_for_devices")),
        "{doc}"
    );
}

/// The list of the milestones (`milestones`): the PC reads the engine's document, of the vault or of one area; a query
/// that names no area is refused before the engine is asked, and a phone gets nothing of it.
#[tokio::test]
async fn the_pc_reads_the_milestones_and_a_phone_does_not() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("milestones-list").await;
    r.merge(
        "milestones",
        &json!({ "items": [{ "id": "alpha.nvim/m1", "title": "First release" }], "incomplete": [] }),
    );
    let pc = r.pc().await;
    for path in [
        "/api/tasks/milestones",
        "/api/tasks/milestones?area=alpha.nvim",
    ] {
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 200, "{path}: {doc}");
        assert_eq!(doc["kind"], "tasks.milestones", "{doc}");
        assert_eq!(doc["items"][0]["id"], "alpha.nvim/m1", "{doc}");
    }
    for path in [
        "/api/tasks/milestones?area=..",
        "/api/tasks/milestones?id=alpha.nvim/m1",
    ] {
        let (status, doc) = r.send("GET", path, &pc, "").await;
        assert_eq!(status, 400, "{path}: {doc}");
    }
    let (_, phone) = r.phone().await;
    let (status, doc) = r.send("GET", "/api/tasks/milestones", &phone, "").await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (403, json!("not_for_devices")),
        "{doc}"
    );
}

/// The learning paths reach a phone cut (MOB-02): only those of released areas, without what names another area or a
/// file; a path of a private area is not there. A phone ticks a point with a state and a reason, nothing more.
#[tokio::test]
async fn a_phone_reads_the_paths_of_released_areas_and_ticks_a_point() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("paths").await;
    let entry = |id: &str, area: &str| {
        json!({ "id": id, "area": area, "slug": "p1", "title": format!("Path {id}"), "status": "doing",
                "areas": [area, "secret-area"], "file": format!("E:/v/{area}/ROADMAP/paths/p1.md"), "etag": "e1" })
    };
    r.merge(
        "paths",
        &json!({ "items": [entry("alpha.nvim/p1", "alpha.nvim"), entry("secret-area/p9", "secret-area")],
                 "incomplete": [] }),
    );
    r.merge(
        "path",
        &json!({ "path": entry("alpha.nvim/p1", "alpha.nvim"), "body": "Text",
                 "nodes": [{ "index": 1, "key": "a", "state": "open", "label": "A", "line": 4,
                             "link": "https://example.org", "promoted": "secret-area/t" }],
                 "levels": [] }),
    );
    let (device, phone) = r.phone().await;
    let (status, doc) = r.send("GET", "/api/tasks/paths", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    let ids: Vec<&str> = doc["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|i| i["id"].as_str())
        .collect();
    assert_eq!(ids, ["alpha.nvim/p1"], "{doc}");
    assert!(!doc.to_string().contains("secret-area"), "{doc}");
    assert!(!doc.to_string().contains("E:/"), "{doc}");

    let (status, doc) = r
        .send("GET", "/api/tasks/path?id=alpha.nvim/p1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["nodes"][0]["link"], "https://example.org");
    assert!(doc["nodes"][0].get("promoted").is_none(), "{doc}");
    assert!(doc["nodes"][0].get("line").is_none(), "{doc}");
    let (status, doc) = r
        .send("GET", "/api/tasks/path?id=secret-area/p9", &phone, "")
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );

    // A point ticked with its state and reason; a note or XP is not the phone's.
    let tick = json!({ "op": "node_set", "id": "alpha.nvim/p1", "point": "a", "state": "seen", "reason": "kenne ich" });
    let (status, doc) = r.op(&phone, &tick).await;
    assert_eq!(status, 200, "{doc}");
    // The confirmation of a point under {safety}, asked on the phone, goes with the tick (the engine wants it).
    let mut acked = tick.clone();
    acked["ack"] = json!(true);
    let (status, doc) = r.op(&phone, &acked).await;
    assert_eq!(status, 200, "{doc}");
    // The proof of an exercise point goes with its state in one call (capability `node_result`), as text only.
    let proved = json!({ "op": "node_set", "id": "alpha.nvim/p1", "point": "a", "state": "learned",
                         "result": "https://example.org/commit/1" });
    let (status, doc) = r.op(&phone, &proved).await;
    assert_eq!(status, 200, "{doc}");
    for extra in [
        json!({ "note": "x" }),
        json!({ "xp": 5 }),
        json!({ "result": 5 }),
        json!({ "result": { "x": 1 } }),
    ] {
        let mut op = tick.clone();
        op.as_object_mut()
            .unwrap()
            .extend(extra.as_object().unwrap().clone());
        let (status, doc) = r.op(&phone, &op).await;
        assert!(
            refused(status, &doc, "not_for_devices"),
            "{op}: {status} {doc}"
        );
    }
    let secret =
        json!({ "op": "node_set", "id": "secret-area/p9", "point": "a", "state": "learned" });
    let (status, doc) = r.op(&phone, &secret).await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );
    // Ticking changes the path: below `change` the phone may not.
    r.set_level(&device, "create").await;
    let (status, doc) = r.op(&phone, &tick).await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
}

/// The page Lernen of a phone (MOB-02): the next steps and the series of the learning figures are asked of the engine
/// for the released areas alone, so its sums and its streak are over what the phone may know, and come cut field by
/// field: no path of a private area, no project of another, no file, no link that is no web address.
#[tokio::test]
async fn a_phone_reads_the_next_steps_and_the_series_of_released_areas_only() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("learn").await;
    let point = json!({ "index": 1, "key": "a", "label": "A", "stage_index": 0, "stage_label": "S", "line": 4,
                        "link": "file:///E:/secret.pdf", "promoted": "secret-area/t", "xp": 10 });
    r.merge(
        "learn_next",
        &json!({ "items": [
            { "path": "alpha.nvim/p1", "area": "alpha.nvim", "title": "P1", "stage": "doing",
              "project": "secret-area/proj", "icon": { "kind": "file", "file": "E:/v/x.svg" }, "points": [point] },
            { "path": "secret-area/p9", "area": "secret-area", "title": "Secret", "stage": "doing", "points": [point] }
          ], "incomplete": ["secret-area"] }),
    );
    r.merge(
        "learn_history",
        &json!({ "since": "2026-11-01", "until": "2026-11-22", "step": "day", "first": "2026-11-01",
                 "streak": { "current": 1, "longest": 2 },
                 "points": [{ "date": "2026-11-02", "learned": 1, "seen": 0, "dropped": 0, "xp": 10, "done_h": 1, "days": 1,
                              "paths": [{ "id": "alpha.nvim/p1", "learned": 1, "seen": 0, "dropped": 0, "xp": 10, "done_h": 1 },
                                        { "id": "secret-area/p9", "learned": 5, "seen": 0, "dropped": 0, "xp": 0, "done_h": 0 }] }],
                 "paths": [{ "id": "alpha.nvim/p1", "area": "alpha.nvim", "title": "P1", "first": "2026-11-01",
                             "levels": [{ "ref": "l1", "reached_on": "2026-11-02", "file": "E:/v/badge.png" }], "rewards": [] },
                           { "id": "secret-area/p9", "area": "secret-area", "title": "Secret", "first": "2026-11-01", "levels": [], "rewards": [] }],
                 "incomplete": ["E:/v/_Telemetry/history/learn-2026-11.jsonl"] }),
    );
    let (_device, phone) = r.phone().await;
    // the hub holds a snapshot: it knows the areas of the vault
    let (status, _) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200);

    let (status, doc) = r.send("GET", "/api/tasks/learn_next", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    let ids: Vec<&str> = doc["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|i| i["path"].as_str())
        .collect();
    assert_eq!(ids, ["alpha.nvim/p1"], "{doc}");
    assert!(!doc.to_string().contains("secret"), "{doc}");
    assert!(!doc.to_string().contains("E:/"), "{doc}");
    assert!(doc["items"][0].get("project").is_none(), "{doc}");
    assert!(doc["items"][0].get("icon").is_none(), "{doc}");
    assert!(doc["items"][0]["points"][0].get("line").is_none(), "{doc}");
    assert_eq!(doc["items"][0]["points"][0]["xp"], 10);
    assert_eq!(doc["partial"], true);

    let (status, doc) = r
        .send("GET", "/api/tasks/learn_history?step=day", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["paths"].as_array().unwrap().len(), 1, "{doc}");
    assert_eq!(
        doc["points"][0]["paths"].as_array().unwrap().len(),
        1,
        "{doc}"
    );
    assert_eq!(doc["streak"]["longest"], 2);
    assert_eq!(
        doc["paths"][0]["levels"],
        json!([{ "ref": "l1", "reached_on": "2026-11-02" }]),
        "{doc}"
    );
    assert!(!doc.to_string().contains("secret"), "{doc}");
    assert!(!doc.to_string().contains("E:/"), "{doc}");
    assert_eq!(doc["partial"], true);

    // Asked of the engine for the released areas alone; a private area asked for is none.
    let (status, _) = r
        .send(
            "GET",
            "/api/tasks/learn_history?step=day&area=secret-area",
            &phone,
            "",
        )
        .await;
    assert_eq!(status, 200);
    let calls =
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-learn_history")).unwrap();
    let lines: Vec<&str> = calls.lines().collect();
    assert_eq!(lines.len(), 2, "{calls}");
    assert!(lines[0].contains(r#""areas":["alpha.nvim"]"#), "{calls}");
    assert!(lines[1].contains(r#""areas":[]"#), "{calls}");
    assert!(!calls.contains("secret-area"), "{calls}");
    // learn_next takes no `areas` (the engine refuses one): asked as asked, cut; a private area asked answers nothing
    // without asking the engine.
    let (status, doc) = r
        .send("GET", "/api/tasks/learn_next?area=secret-area", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["items"], json!([]), "{doc}");
    let next =
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-learn_next")).unwrap();
    assert_eq!(next.lines().count(), 1, "{next}");
    assert!(
        !next.contains("areas") && !next.contains("secret"),
        "{next}"
    );

    // The PC asks as it asked, and is given the whole document.
    let pc = r.pc().await;
    let (status, doc) = r.send("GET", "/api/tasks/learn_next", &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["items"].as_array().unwrap().len(), 2, "{doc}");
}

/// The question cards of a phone (MOB-02): the questions of the self checks are asked of the engine for the released areas
/// alone and come cut; an area or a path that is not released has none, there or not, in the same words. A phone says of
/// a question only whether it was known, at the level `change`, and is told on which day it comes again.
#[tokio::test]
async fn a_phone_reads_the_questions_of_released_areas_and_answers_one() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("questions").await;
    let question = |path: &str, area: &str, text: &str| {
        json!({ "path": path, "area": area, "title": path, "index": 1, "key": "e9a101d1fe8eea39", "text": text,
                "answer": "That.", "state": "due", "answered": "2026-01-01", "known": false, "streak": 0,
                "due": "2026-01-02" })
    };
    let counts = |path: &str, area: &str| json!({ "path": path, "area": area, "title": path, "total": 3, "due": 1, "new": 1 });
    // An engine that gives more than it was asked for: the cut alone still keeps it on the PC.
    r.merge(
        "learn_questions",
        &json!({ "today": "2026-01-02", "total": 2, "truncated": false,
                 "items": [question("alpha.nvim/p1", "alpha.nvim", "What?"),
                           question("secret-area/p9", "secret-area", "Which secret?")],
                 "paths": [counts("alpha.nvim/p1", "alpha.nvim"), counts("secret-area/p9", "secret-area")],
                 "incomplete": ["secret-area/p9: cannot be read"] }),
    );
    let (device, phone) = r.phone().await;
    // the hub holds a snapshot: it knows the areas of the vault
    let (status, _) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200);

    let all = "/api/tasks/learn_questions?all=1";
    let (status, doc) = r.send("GET", all, &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["items"],
        json!([question("alpha.nvim/p1", "alpha.nvim", "What?")]),
        "{doc}"
    );
    assert_eq!(
        doc["paths"],
        json!([counts("alpha.nvim/p1", "alpha.nvim")]),
        "{doc}"
    );
    assert!(!doc.to_string().contains("secret"), "{doc}");
    assert_eq!(doc["partial"], true);
    assert!(doc.get("total").is_none(), "{doc}");

    // An area or a path that is not released, there or not, is no area and no path of the engine's question.
    for query in [
        "?area=secret-area",
        "?area=no-such-area",
        "?all=1&path=secret-area/p9",
    ] {
        let path = format!("/api/tasks/learn_questions{query}");
        let (status, doc) = r.send("GET", &path, &phone, "").await;
        assert_eq!(status, 200, "{query}: {doc}");
        assert!(!doc.to_string().contains("secret"), "{query}: {doc}");
    }
    let calls =
        std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-learn_questions")).unwrap();
    let lines: Vec<&str> = calls.lines().collect();
    assert_eq!(lines.len(), 4, "{calls}");
    assert!(
        lines[0].contains(r#""areas":["alpha.nvim"]"#) && lines[0].contains(r#""all":true"#),
        "{calls}"
    );
    for line in &lines[1..3] {
        assert!(
            line.contains(r#""areas":[]"#) && !line.contains("-area"),
            "{calls}"
        );
    }
    assert!(lines[3].contains(r#""areas":["alpha.nvim"]"#), "{calls}");

    // The answer: known or not, and the day the question comes again.
    r.merge(
        "ops",
        &json!({ "each_result": { "changed_ids": [], "file": "_Telemetry/history/answers-2026-01.jsonl",
                 "question": { "key": "e9a101d1fe8eea39", "text": "What?", "state": "later", "answered": "2026-01-02",
                               "known": true, "streak": 1, "due": "2026-01-09" } } }),
    );
    let answer = |id: &str| json!({ "op": "question_answer", "id": id, "key": "e9a101d1fe8eea39", "known": true });
    let (status, doc) = r.op(&phone, &answer("alpha.nvim/p1")).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["results"][0]["question"]["due"], "2026-01-09", "{doc}");
    assert!(!doc.to_string().contains("_Telemetry"), "{doc}");
    for id in ["secret-area/p9", "beta.nvim/p9"] {
        let (status, doc) = r.op(&phone, &answer(id)).await;
        assert_eq!(
            (status, doc["error"]["code"].clone()),
            (404, json!("not_found")),
            "{id}: {doc}"
        );
    }

    // Below `change` a phone reads the questions and answers none.
    for level in ["create", "read"] {
        r.set_level(&device, level).await;
        let (status, doc) = r.op(&phone, &answer("alpha.nvim/p1")).await;
        assert!(
            refused(status, &doc, "level_too_low"),
            "{level}: {status} {doc}"
        );
        let (status, doc) = r.send("GET", all, &phone, "").await;
        assert_eq!(status, 200, "{level}: {doc}");
    }

    // The PC is given the whole document.
    let pc = r.pc().await;
    let (status, doc) = r.send("GET", all, &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["items"].as_array().unwrap().len(), 2, "{doc}");
    assert_eq!(doc["total"], 2, "{doc}");
}

/// The meetings reach a phone cut (MOB-02): those of released areas; of an internal area without the people and,
/// unless the settings say so, without the address to join; a meeting of a private area is not there. A phone writes
/// a line of the minutes (text, a task, a decision, a question), never a file and never a field more.
#[tokio::test]
async fn a_phone_reads_the_meetings_of_released_areas_and_writes_a_line_of_the_minutes() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("meetings").await;
    let entry = |id: &str, area: &str| {
        json!({ "id": id, "area": area, "slug": "m1", "title": format!("Meeting {id}"), "status": "planned",
                "date": "2026-11-24", "time": "10:00", "online": "https://teams.microsoft.com/l/x",
                "online_service": "teams", "notify_to": ["rick@example.org"], "file": format!("E:/v/{area}/MEETINGS/m1.md"),
                "participants": { "total": 1 }, "tasks": [], "etag": "e1" })
    };
    r.merge(
        "meetings",
        &json!({ "items": [entry("alpha.nvim/m1", "alpha.nvim"), entry("secret-area/m9", "secret-area")],
                 "total": 2 }),
    );
    r.merge(
        "meeting",
        &json!({ "meeting": entry("alpha.nvim/m1", "alpha.nvim"),
                 "body": "## Teilnehmer\n\n- [ ] Rick <rick@example.org>\n\n## Protokoll\n",
                 "participants": [{ "n": 1, "name": "Rick", "email": "rick@example.org", "present": false }],
                 "agenda": [], "documents": [], "followups": [] }),
    );
    let (device, phone) = r.phone().await;
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/meetings?since=2026-11-01&until=2026-11-30",
            &phone,
            "",
        )
        .await;
    assert_eq!(status, 200, "{doc}");
    let text = doc.to_string();
    assert!(text.contains("alpha.nvim/m1"), "{doc}");
    for word in ["secret-area", "teams", "rick", "E:/", "\"total\""] {
        assert!(!text.contains(word), "{word} in {doc}");
    }
    let (status, doc) = r
        .send("GET", "/api/tasks/meeting?id=alpha.nvim/m1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert!(!doc.to_string().contains("Rick"), "{doc}");
    assert!(
        doc["body"].as_str().unwrap().contains("## Protokoll"),
        "{doc}"
    );
    let (status, doc) = r
        .send("GET", "/api/tasks/meeting?id=secret-area/m9", &phone, "")
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );

    let line = json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "task", "text": "Mail" } });
    let (status, doc) = r.op(&phone, &line).await;
    assert_eq!(status, 200, "{doc}");
    // A photo or a voice note the phone uploaded: its line names the file in the folder of its kind.
    for media in [
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/photo-1.jpg", "at": "10:00" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "audio", "asset": "assets/audio/voice-1.webm" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/a.png", "text": "Tafel" } }),
    ] {
        let (status, doc) = r.op(&phone, &media).await;
        assert_eq!(status, 200, "{media}: {doc}");
    }
    for refused_op in [
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/audio/a.png" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "audio", "asset": "assets/images/a.webm" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/../../x.md" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/sub/a.png" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/.hidden" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/c.png" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "E:/x/a.png" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "board", "asset": "assets/boards/b.excalidraw" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "photo", "asset": "assets/images/a.png", "by": "x" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "text", "text": "x", "asset": "a" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "text", "text": "x", "asset": "assets/images/a.png" } }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": { "kind": "text", "text": "x" }, "if_match": "e1" }),
        json!({ "op": "meeting_capture", "id": "alpha.nvim/m1", "entry": "text" }),
        // The people of an internal meeting are not released by these settings: no tick.
        json!({ "op": "meeting_attend", "id": "alpha.nvim/m1", "n": 1, "present": true }),
        json!({ "op": "meeting_attend", "id": "alpha.nvim/m1", "name": "Rick", "present": true }),
    ] {
        let (status, doc) = r.op(&phone, &refused_op).await;
        assert!(
            refused(status, &doc, "not_for_devices"),
            "{refused_op}: {status} {doc}"
        );
    }
    let secret = json!({ "op": "meeting_capture", "id": "secret-area/m9", "entry": { "kind": "text", "text": "x" } });
    let (status, doc) = r.op(&phone, &secret).await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );
    r.set_level(&device, "create").await;
    let (status, doc) = r.op(&phone, &line).await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
}

/// The people of a meeting reach a phone, and are ticked by it, only by class and setting (fail closed): those of a
/// `public` area always, those of an `internal` one only with `meetings.internal_people`, never those of a private one;
/// a tick is a change (`change`), and holds only its own fields.
#[tokio::test]
async fn a_phone_ticks_the_people_of_a_meeting_only_where_they_are_released() {
    let _one = ONE_AT_A_TIME.lock().await;
    let attend =
        |id: &str| json!({ "op": "meeting_attend", "id": id, "name": "Rick", "present": true });
    let doc = |id: &str, area: &str| {
        json!({ "meeting": { "id": id, "area": area, "slug": "m1", "title": "M", "status": "planned",
                             "date": "2026-11-24", "participants": { "total": 1 }, "tasks": [], "etag": "e1" },
                "body": "## Teilnehmer\n\n- [ ] Rick <rick@example.org>\n",
                "participants": [{ "n": 1, "name": "Rick", "email": "rick@example.org", "role": "Chair", "present": false }],
                "agenda": [], "documents": [], "followups": [] })
    };

    // Without the setting: the public meeting yes, the internal one no.
    let r = Rig::new("people-off").await;
    let (device, phone) = r.phone().await;
    let (status, doc_out) = r.op(&phone, &attend("gamma.nvim/m1")).await;
    assert_eq!(status, 200, "{doc_out}");
    let (status, doc_out) = r.op(&phone, &attend("alpha.nvim/m1")).await;
    assert!(
        refused(status, &doc_out, "not_for_devices"),
        "{status} {doc_out}"
    );
    r.merge("meeting", &doc("alpha.nvim/m1", "alpha.nvim"));
    let (_, read) = r
        .send("GET", "/api/tasks/meeting?id=alpha.nvim/m1", &phone, "")
        .await;
    assert_eq!(read["participants"], json!([]), "{read}");
    // A public meeting gives its people by number, name and tick: no address, no role, no section of the body.
    r.merge("meeting", &doc("gamma.nvim/m1", "gamma.nvim"));
    let (status, read) = r
        .send("GET", "/api/tasks/meeting?id=gamma.nvim/m1", &phone, "")
        .await;
    assert_eq!(status, 200, "{read}");
    assert_eq!(
        read["participants"],
        json!([{ "n": 1, "name": "Rick", "present": false }]),
        "{read}"
    );
    for word in ["rick@", "Chair", "Teilnehmer"] {
        assert!(!read.to_string().contains(word), "{word} in {read}");
    }
    // A private area is not there at all.
    let (status, doc_out) = r.op(&phone, &attend("secret-area/m1")).await;
    assert_eq!(status, 404, "{doc_out}");
    // A tick is a change, and holds only its fields.
    r.set_level(&device, "create").await;
    let (status, doc_out) = r.op(&phone, &attend("gamma.nvim/m1")).await;
    assert!(
        refused(status, &doc_out, "level_too_low"),
        "{status} {doc_out}"
    );
    r.set_level(&device, "change").await;
    let extra = json!({ "op": "meeting_attend", "id": "gamma.nvim/m1", "name": "Rick", "present": true, "by": "x" });
    let (status, doc_out) = r.op(&phone, &extra).await;
    assert!(
        refused(status, &doc_out, "not_for_devices"),
        "{status} {doc_out}"
    );
    drop(r);

    // With the setting: the internal meeting too, its people by name only; a private one still not.
    let r = Rig::with_internal_people("people-on").await;
    let (_, phone) = r.phone().await;
    let (status, doc_out) = r.op(&phone, &attend("alpha.nvim/m1")).await;
    assert_eq!(status, 200, "{doc_out}");
    let (status, doc_out) = r.op(&phone, &attend("secret-area/m1")).await;
    assert_eq!(status, 404, "{doc_out}");
    r.merge("meeting", &doc("alpha.nvim/m1", "alpha.nvim"));
    let (status, read) = r
        .send("GET", "/api/tasks/meeting?id=alpha.nvim/m1", &phone, "")
        .await;
    assert_eq!(status, 200, "{read}");
    assert_eq!(
        read["participants"],
        json!([{ "n": 1, "name": "Rick", "present": false }]),
        "{read}"
    );
    let text = read.to_string();
    for word in ["rick@", "Chair", "Teilnehmer"] {
        assert!(!text.contains(word), "{word} in {read}");
    }
}

#[tokio::test]
async fn an_operation_of_a_phone_holds_only_the_fields_the_phone_page_sends() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("fields").await;
    let (device, phone) = r.phone().await;
    // At the highest level too: a field is no way past the level.
    r.set_level(&device, "trigger").await;
    let id = "alpha.nvim/t1";
    let status_only = json!({ "status": "doing" });
    let refused_ops = [
        // `set` sets the status and the reminder, nothing else.
        json!({ "op": "set", "id": id, "patch": { "title": "renamed" } }),
        json!({ "op": "set", "id": id, "patch": { "status": "doing", "title": "renamed" } }),
        json!({ "op": "set", "id": id, "patch": { "order": 1 } }),
        json!({ "op": "set", "id": id, "patch": { "plan": "other" } }),
        json!({ "op": "set", "id": id, "patch": { "project": "other" } }),
        json!({ "op": "set", "id": id, "patch": { "phase": "two" } }),
        json!({ "op": "set", "id": id, "patch": { "after": "alpha.nvim/t2" } }),
        json!({ "op": "set", "id": id, "patch": { "blocked_by": ["alpha.nvim/t2"] } }),
        json!({ "op": "set", "id": id, "patch": { "actor": "someone" } }),
        json!({ "op": "set", "id": id, "patch": { "remind_to": ["someone@example.com"] } }),
        json!({ "op": "set", "id": id, "patch": { "remind": "2026-01-01", "title": "renamed" } }),
        json!({ "op": "set", "id": id, "patch": { "due": "2026-01-01" } }),
        json!({ "op": "set", "id": id, "patch": {} }),
        json!({ "op": "set", "id": id, "patch": "doing" }),
        json!({ "op": "set", "id": id }),
        // No claim of another is broken, nobody else acts.
        json!({ "op": "set", "id": id, "patch": status_only, "force": true }),
        json!({ "op": "set", "id": id, "patch": status_only, "by": "someone" }),
        json!({ "op": "done", "id": id, "confirm": "x", "force": true }),
        json!({ "op": "done", "id": id, "confirm": "x", "by": "someone" }),
        json!({ "op": "answer", "id": id, "question": 1, "option": 1, "by": "someone" }),
        // A new task is an area, a title and a text.
        json!({ "op": "new", "area": "alpha.nvim", "title": "N", "plan": "p" }),
        json!({ "op": "new", "area": "alpha.nvim", "title": "N", "status": "doing" }),
        json!({ "op": "new", "area": "alpha.nvim", "title": "N", "by": "someone" }),
    ];
    for op in &refused_ops {
        let (status, doc) = r.op(&phone, op).await;
        assert!(
            refused(status, &doc, "not_for_devices"),
            "{op}: {status} {doc}"
        );
    }
    // What the phone page sends gets through, with its `if_match` and a text.
    for op in [
        json!({ "op": "set", "id": id, "patch": status_only, "if_match": "e1" }),
        json!({ "op": "set", "id": id, "patch": { "remind": "2026-01-01", "remind_at": "09:00" }, "if_match": "e1" }),
        json!({ "op": "set", "id": id, "patch": { "remind": null, "remind_at": null }, "if_match": "e1" }),
        json!({ "op": "new", "area": "alpha.nvim", "title": "N", "body": "b" }),
        json!({ "op": "answer", "id": id, "question": 1, "option": 1, "if_match": "e1" }),
    ] {
        let (status, doc) = r.op(&phone, &op).await;
        assert_eq!(status, 200, "{op}: {doc}");
    }
    // A screenshot of the PC is refused as not for devices, before the hub's folders are looked at: the phone learns
    // nothing of the settings of the PC (this hub has none).
    let latest = json!({ "op": "attach", "id": id, "from": "latest" });
    let (status, doc) = r.op(&phone, &latest).await;
    assert!(refused(status, &doc, "not_for_devices"), "{status} {doc}");
    // The PC is held to none of it.
    let pc = r.pc().await;
    let (status, doc) = r.op(&pc, &refused_ops[0]).await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc) = r.op(&pc, &latest).await;
    assert_eq!(doc["error"]["code"], "attach_no_folders", "{status} {doc}");
}

#[tokio::test]
async fn through_the_tailnet_a_phone_gets_the_same_routes_and_the_same_cut() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::with_tailnet("tailnet", Some("pc.example.ts.net")).await;
    let (_, phone) = r.phone().await;

    let (status, doc) = r
        .through_tailnet("GET", "/api/tasks/snapshot", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert!(!doc["tasks"].as_array().unwrap().is_empty(), "{doc}");
    let text = doc.to_string();
    assert!(
        !text.contains("secret-area") && !text.contains("beta.nvim"),
        "{doc}"
    );
    let (status, doc) = r
        .through_tailnet("GET", "/api/tasks/task?id=secret-area/plan", &phone, "")
        .await;
    assert_eq!(status, 404, "{doc}");
    assert_eq!(doc["error"]["code"], "not_found", "{doc}");
    let (status, doc) = r.through_tailnet("GET", "/api/vaults", &phone, "").await;
    assert!(refused(status, &doc, "not_for_devices"), "{status} {doc}");
    let set = json!({ "ops": [{ "op": "set", "id": "alpha.nvim/t1", "patch": { "title": "x" } }] })
        .to_string();
    let (status, doc) = r
        .through_tailnet("POST", "/api/tasks/ops", &phone, &set)
        .await;
    assert!(refused(status, &doc, "not_for_devices"), "{status} {doc}");

    // A session of the PC is not let in there at all; on loopback it still reads everything.
    let pc = r.pc().await;
    let (status, doc) = r
        .through_tailnet("GET", "/api/tasks/snapshot", &pc, "")
        .await;
    assert_eq!(status, 403, "{doc}");
    let (status, doc) = r.send("GET", "/api/tasks/snapshot", &pc, "").await;
    assert_eq!(status, 200, "{doc}");
    assert!(doc.to_string().contains("secret-area"), "{doc}");
}

/// A plan of a private area (`secret-area/umzug`) that holds only the internal area, a released plan that names a
/// private target and project, a released plan that names released ones; and the areas of the vault.
fn plans_of_the_vault() -> Value {
    json!({
        "areas": [{ "name": "secret-area" }, { "name": "beta.nvim" }, { "name": "alpha.nvim" }],
        "plans": [
            { "id": "secret-area/umzug", "title": "Umzug", "areas": ["alpha.nvim"],
              "target": "secret-area/kuendigung", "project": "secret-area/scheidung" },
            { "id": "alpha.nvim/open-plan", "title": "Open", "areas": ["alpha.nvim"],
              "target": "secret-area/kuendigung", "project": "secret-area/scheidung" },
            { "id": "alpha.nvim/good", "title": "Good", "areas": ["alpha.nvim"],
              "target": "alpha.nvim/t1", "project": "alpha.nvim/proj" },
        ],
        "projects": [
            { "id": "secret-area/scheidung", "title": "Scheidung", "areas": ["alpha.nvim"] },
            { "id": "alpha.nvim/proj", "title": "Proj", "areas": ["alpha.nvim"] },
        ],
    })
}

/// Words of what the phone may not know, in any document it is given.
fn tells_secret(doc: &Value) -> Option<&'static str> {
    let text = doc.to_string();
    [
        "secret-area",
        "umzug",
        "Umzug",
        "scheidung",
        "kuendigung",
        "beta.nvim",
        "E:/",
    ]
    .into_iter()
    .find(|word| text.contains(word))
}

impl Rig {
    /// Put `merge` into the answers of `method` of the fake engine.
    /// Areas the engine knows besides `alpha.nvim`, `beta.nvim` and `secret-area` (`areas` lists them).
    fn areas_extra(&self, areas: &[&str]) {
        std::fs::write(
            self._dir.join("vault").join(".fake-areas-extra"),
            areas.join("\n"),
        )
        .unwrap();
    }

    /// The hub holds a state of the vault from here on: the snapshot is answered from it. Before that it holds no
    /// answer of the engine at all.
    async fn holds_a_state(&self, token: &str) {
        let (status, _) = self.send("GET", "/api/tasks/snapshot", token, "").await;
        assert_eq!(status, 200);
    }

    /// How many `finished` questions reached the engine.
    fn finished_calls(&self) -> usize {
        std::fs::read_to_string(self._dir.join("vault").join(".fake-calls-finished"))
            .unwrap_or_default()
            .lines()
            .count()
    }

    fn merge(&self, method: &str, merge: &Value) {
        std::fs::write(
            self._dir
                .join("vault")
                .join(format!(".fake-merge-{method}.json")),
            merge.to_string(),
        )
        .unwrap();
    }
}

#[tokio::test]
async fn a_plan_is_given_to_a_phone_only_with_what_it_names_released() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("plans").await;
    r.merge("snapshot", &plans_of_the_vault());
    let (_, phone) = r.phone().await;
    let pc = r.pc().await;

    let (status, doc) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells_secret(&doc), None, "{doc}");
    let plans: Vec<&str> = doc["plans"]
        .as_array()
        .unwrap()
        .iter()
        .map(|p| p["id"].as_str().unwrap())
        .collect();
    // A plan whose file is in a private area is not there, whatever areas it holds.
    assert_eq!(plans, ["alpha.nvim/open-plan", "alpha.nvim/good"], "{doc}");
    // A target or a project the phone may not know is left out of the plan; released ones stay.
    assert!(doc["plans"][0].get("target").is_none(), "{doc}");
    assert!(doc["plans"][0].get("project").is_none(), "{doc}");
    assert_eq!(doc["plans"][1]["target"], "alpha.nvim/t1", "{doc}");
    assert_eq!(doc["plans"][1]["project"], "alpha.nvim/proj", "{doc}");
    assert_eq!(doc["projects"].as_array().unwrap().len(), 1, "{doc}");
    // The state of the whole vault is not told: a `rev` of its own, no `digest`.
    let (_, full) = r.send("GET", "/api/tasks/snapshot", &pc, "").await;
    assert!(full.to_string().contains("secret-area/umzug"), "{full}");
    assert!(doc.get("digest").is_none(), "{doc}");
    let rev = doc["rev"].as_str().unwrap();
    assert!(rev.starts_with("sha256:") && rev != full["rev"], "{rev}");
    let (_, task) = r
        .send("GET", "/api/tasks/task?id=alpha.nvim/t1", &phone, "")
        .await;
    assert!(
        task.get("rev").is_none() && task.get("digest").is_none(),
        "{task}"
    );

    // What finishing a task closes is told only of a plan or project the phone may know.
    r.merge(
        "done_preview",
        &json!({ "plan": "secret-area/umzug", "closes_plan": "secret-area/umzug",
                 "closes_project": "secret-area/scheidung", "digest": "sha256:vault" }),
    );
    let path = "/api/tasks/done_preview?id=alpha.nvim/t1";
    let (status, doc) = r.send("GET", path, &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells_secret(&doc), None, "{doc}");
    assert!(
        doc.get("closes_plan").is_none() && doc.get("digest").is_none(),
        "{doc}"
    );
    r.merge(
        "done_preview",
        &json!({ "closes_plan": "alpha.nvim/good", "closes_project": "alpha.nvim/proj" }),
    );
    let (_, doc) = r.send("GET", path, &phone, "").await;
    assert_eq!(doc["closes_plan"], "alpha.nvim/good", "{doc}");
    assert_eq!(doc["closes_project"], "alpha.nvim/proj", "{doc}");
}

#[tokio::test]
async fn a_write_tells_a_phone_only_what_it_may_know() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("results").await;
    r.merge("snapshot", &plans_of_the_vault());
    r.merge(
        "ops",
        &json!({ "each_result": {
            "plans_closed": ["secret-area/umzug", "alpha.nvim/good"],
            "projects_closed": ["secret-area/scheidung", "alpha.nvim/proj"],
            "changed_ids": ["alpha.nvim/t2", "secret-area/kuendigung"],
            "notes": ["E:/vault/secret-area/umzug-notes.md"],
            "file": "secret-area/ROADMAP/tasks/kuendigung.md",
            "index": { "action": "written" },
            "inverse": { "op": "set", "id": "secret-area/kuendigung", "patch": { "status": "open" } },
            "error": { "code": "conflict", "message": "secret-area/kuendigung changed", "retryable": true },
        }}),
    );
    let (_, phone) = r.phone().await;
    let pc = r.pc().await;
    // The plans the phone may know come from the snapshot the hub holds.
    let (status, _) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200);

    let done = json!({ "op": "done", "id": "alpha.nvim/t2", "confirm": "x" });
    let (status, doc) = r.op(&phone, &done).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells_secret(&doc), None, "{doc}");
    let entry = &doc["results"][0];
    assert_eq!(entry["id"], "alpha.nvim/t2", "{doc}");
    assert_eq!(entry["plans_closed"], json!(["alpha.nvim/good"]), "{doc}");
    assert_eq!(
        entry["projects_closed"],
        json!(["alpha.nvim/proj"]),
        "{doc}"
    );
    assert_eq!(entry["changed_ids"], json!(["alpha.nvim/t2"]), "{doc}");
    assert_eq!(
        entry["error"],
        json!({ "code": "conflict", "message": "", "retryable": true })
    );
    for field in ["notes", "file", "index", "inverse"] {
        assert!(entry.get(field).is_none(), "{field}: {doc}");
    }
    assert!(doc.get("digest").is_none(), "{doc}");
    // The PC is told everything.
    let (_, doc) = r.op(&pc, &done).await;
    assert!(doc.to_string().contains("secret-area/umzug"), "{doc}");

    // An upload answers in the same words.
    let origin = r.origin();
    let auth = format!("Bearer {phone}");
    let reply = hub_testkit::patient::request(
        r.server.addr().port(),
        "POST",
        "/api/tasks/upload?id=alpha.nvim/t2&exact=1",
        &[
            ("Authorization", auth.as_str()),
            ("Origin", origin.as_str()),
            ("Content-Type", "application/octet-stream"),
            ("X-Upload-Name", "photo.png"),
        ],
        hub_testkit::media::body_for("photo.png"),
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 200, "{}", reply.body);
    let doc: Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(tells_secret(&doc), None, "{doc}");
    assert_eq!(
        doc["results"][0]["changed_ids"],
        json!(["alpha.nvim/t2"]),
        "{doc}"
    );
}

#[tokio::test]
async fn a_phone_is_proposed_tasks_of_released_areas_when_the_vault_picks_others() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("next").await;
    r.merge("snapshot", &plans_of_the_vault());
    // The engine's pick over the vault is all of areas the phone may not see; asked per area, alpha.nvim has two.
    let brief = |id: &str| json!({ "id": id, "title": format!("Title {id}"), "status": "open" });
    r.merge(
        "next",
        &json!({ "by_area": {
            "": { "task": brief("secret-area/a"), "alternatives": [brief("beta.nvim/b"), brief("secret-area/c")] },
            "alpha.nvim": { "task": brief("alpha.nvim/t1"), "alternatives": [brief("alpha.nvim/t2"), brief("alpha.nvim/t0")] },
        }}),
    );
    let (_, phone) = r.phone().await;
    let (status, _) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200);

    let (status, doc) = r.send("GET", "/api/tasks/next?n=1", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(tells_secret(&doc), None, "{doc}");
    assert_eq!(doc["task"]["id"], "alpha.nvim/t1", "{doc}");
    // Shortened to what was asked: the pick and one alternative.
    assert_eq!(
        doc["alternatives"],
        json!([brief("alpha.nvim/t2")]),
        "{doc}"
    );
    // Without `n`, the engine's default: the pick and two alternatives.
    let (_, doc) = r.send("GET", "/api/tasks/next", &phone, "").await;
    assert_eq!(doc["alternatives"].as_array().unwrap().len(), 2, "{doc}");
    // The PC gets the engine's pick as it is.
    let pc = r.pc().await;
    let (_, doc) = r.send("GET", "/api/tasks/next?n=1", &pc, "").await;
    assert_eq!(doc["task"]["id"], "secret-area/a", "{doc}");
}

#[tokio::test]
async fn a_phone_may_leave_out_a_category_but_is_not_told_the_count_of_the_vault() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("next-not-category").await;
    r.merge("snapshot", &plans_of_the_vault());
    let brief = |id: &str| json!({ "id": id, "title": format!("Title {id}"), "status": "open" });
    // The engine counts what it left out over the whole vault: areas the phone may not see among them.
    r.merge(
        "next",
        &json!({ "left_out": 3, "by_area": {
            "": { "task": brief("secret-area/a"), "alternatives": [] },
            "alpha.nvim": { "task": brief("alpha.nvim/t1"), "alternatives": [] },
        }}),
    );
    let (_, phone) = r.phone().await;
    let (status, _) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200);
    let calls = r._dir.join("vault").join(".fake-calls-next");
    let _ = std::fs::remove_file(&calls);

    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/next?n=0&not_category=learning",
            &phone,
            "",
        )
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["task"]["id"], "alpha.nvim/t1", "{doc}");
    assert!(doc.get("left_out").is_none(), "{doc}");
    // Every question of the phone's answer (the vault, then an area) carried the category to leave out.
    let asked = std::fs::read_to_string(&calls).unwrap();
    assert!(asked.lines().count() >= 2, "{asked}");
    for line in asked.lines() {
        assert!(line.contains(r#""not_category":["learning"]"#), "{asked}");
    }
    // A query that is not plain words is refused for a phone as for the PC.
    let (status, _) = r
        .send("GET", "/api/tasks/next?not_category=Learning", &phone, "")
        .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn a_phone_is_told_its_level_as_it_is_now() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("level").await;
    let (device, phone) = r.phone().await;

    let (status, doc) = r.send("GET", "/api/tasks/device", &phone, "").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.device");
    assert_eq!(doc["level"], "change", "{doc}");
    // The PC lowers it: the same session is told at once.
    for level in ["read", "create", "trigger"] {
        r.set_level(&device, level).await;
        let (_, doc) = r.send("GET", "/api/tasks/device", &phone, "").await;
        assert_eq!(doc["level"], level, "{doc}");
    }
    // No question to ask it, and the PC has no level.
    let (status, _) = r.send("GET", "/api/tasks/device?x=1", &phone, "").await;
    assert_eq!(status, 400);
    let pc = r.pc().await;
    let (status, doc) = r.send("GET", "/api/tasks/device", &pc, "").await;
    assert!(refused(status, &doc, "device_required"), "{status} {doc}");
}

#[tokio::test]
async fn the_test_sheets_of_a_task_are_asked_at_the_level_they_need_and_only_of_released_areas() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("testing").await;
    let (device, phone) = r.phone().await;
    let start = |id: &str| json!({ "id": id }).to_string();
    let is = |status: u16, doc: &Value, want: u16, code: &str| {
        status == want && doc["error"]["code"] == code
    };

    // Reading is `read`; this hub has no way to the testing hub.
    let (status, doc) = r
        .send(
            "GET",
            "/api/tasks/testing_sheets?id=alpha.nvim/t1",
            &phone,
            "",
        )
        .await;
    // No way to the testing hub is the usual case, not an error: no sheets, and `linked` says why.
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["linked"], false, "{doc}");
    assert_eq!(doc["sheets"], json!([]), "{doc}");
    let (status, doc) = r.send("GET", "/api/tasks/testing_run", &phone, "").await;
    assert!(
        is(status, &doc, 404, "testing_unavailable"),
        "{status} {doc}"
    );

    // A task of an area that is not released: not there for a phone, before anything else is asked.
    for id in ["secret-area/plan", "beta.nvim/loose"] {
        let (status, doc) = r
            .send(
                "GET",
                &format!("/api/tasks/testing_sheets?id={id}"),
                &phone,
                "",
            )
            .await;
        assert!(is(status, &doc, 404, "not_found"), "{id}: {status} {doc}");
    }

    // Starting is `trigger`: a phone at `change` is refused by the guard.
    let (status, doc) = r
        .send(
            "POST",
            "/api/tasks/testing_start",
            &phone,
            &start("alpha.nvim/t1"),
        )
        .await;
    assert!(refused(status, &doc, "level_too_low"), "{status} {doc}");
    // At `trigger`, it needs the confirmation of that very request on the phone.
    r.set_level(&device, "trigger").await;
    let (status, doc) = r
        .send(
            "POST",
            "/api/tasks/testing_start",
            &phone,
            &start("alpha.nvim/t1"),
        )
        .await;
    assert!(refused(status, &doc, "confirm_required"), "{status} {doc}");

    // The PC reaches the route itself: a body of another shape, an id that is none.
    let pc = r.pc().await;
    for body in [
        r#"{"id":"alpha.nvim/t1","force":true}"#,
        r#"{"task":"alpha.nvim/t1"}"#,
        "[]",
    ] {
        let (status, doc) = r.send("POST", "/api/tasks/testing_start", &pc, body).await;
        assert!(is(status, &doc, 400, "bad_body"), "{body}: {status} {doc}");
    }
    let (status, doc) = r
        .send("POST", "/api/tasks/testing_start", &pc, &start("../x"))
        .await;
    assert!(is(status, &doc, 400, "bad_id"), "{status} {doc}");
    let (status, doc) = r
        .send(
            "POST",
            "/api/tasks/testing_start",
            &pc,
            &start("alpha.nvim/t1"),
        )
        .await;
    assert!(
        is(status, &doc, 404, "testing_unavailable"),
        "{status} {doc}"
    );
}

/// The areas of a phone come from the answer of `areas` the hub holds. An area that went since (an empty one, deleted:
/// the state of the vault does not move) made the engine refuse the whole `learn_history` as `not_found` until the held
/// answer ran out; now the hub reads the areas anew and asks once more.
#[tokio::test]
async fn learn_history_of_a_phone_survives_an_area_the_held_list_still_names() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("areas-gone").await;
    let vault = r._dir.join("vault");
    // gamma.nvim (public, released) is an area of the vault: the hub holds it in its answer of `areas`.
    std::fs::write(vault.join(".fake-areas-extra"), "gamma.nvim\n").unwrap();
    let (_device, phone) = r.phone().await;
    let (status, _) = r.send("GET", "/api/tasks/snapshot", &phone, "").await;
    assert_eq!(status, 200);
    let (status, doc) = r
        .send("GET", "/api/tasks/learn_history?step=day", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");

    // gamma.nvim is gone; the held answer still names it.
    std::fs::remove_file(vault.join(".fake-areas-extra")).unwrap();
    let (status, doc) = r
        .send("GET", "/api/tasks/learn_history?step=day", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    let calls = std::fs::read_to_string(vault.join(".fake-calls-learn_history")).unwrap();
    let lines: Vec<&str> = calls.lines().collect();
    assert_eq!(lines.len(), 3, "{calls}");
    assert!(
        lines[0].contains(r#""areas":["alpha.nvim","gamma.nvim"]"#),
        "{calls}"
    );
    assert!(
        lines[1].contains(r#""areas":["alpha.nvim","gamma.nvim"]"#),
        "{calls}"
    );
    // asked once more, with the areas read anew
    assert!(lines[2].contains(r#""areas":["alpha.nvim"]"#), "{calls}");
}

/// A milestone reaches a phone cut (MOB-02): only one of a released area, its members by name only when released, its
/// history and the ids as written stay on the PC.
#[tokio::test]
async fn a_milestone_is_given_to_a_phone_with_only_the_members_it_may_see() {
    let _one = ONE_AT_A_TIME.lock().await;
    let r = Rig::new("milestone").await;
    let milestone = |id: &str, area: &str| {
        json!({ "id": id, "area": area, "slug": "m1", "title": "Release", "status": "done", "due": "2026-12-01",
                "reached": "2026-12-05", "close": "auto",
                "includes": ["alpha.nvim/t1", "secret-area/t9", "other:alpha.nvim/x"],
                "progress": { "members": 3, "members_done": 2, "done": 2, "total": 3 }, "complete": false,
                "overdue": false, "summary": "Erst", "file": format!("E:/v/{area}/ROADMAP/milestones/m1.md"),
                "valid": true, "problems": ["secret-area/t9 kaputt"], "etag": "e1" })
    };
    r.merge(
        "milestone",
        &json!({ "milestone": milestone("alpha.nvim/m1", "alpha.nvim"),
                 "body": "Text\n\n## Verlauf\n\n- 2026-12-05 reached\n- 2026-12-04 opened again: secret-area/t9 is open\n\n### Alt\n\n- secret-area/t8\n\n## Danach\n\nMehr\n",
                 "body_truncated": false,
                 "members": [
                     { "id": "alpha.nvim/t1", "kind": "task", "state": "done", "title": "T1", "done": 1, "total": 1 },
                     { "id": "secret-area/t9", "kind": "task", "state": "done", "title": "Geheim", "done": 1, "total": 1 },
                     { "id": "other:alpha.nvim/x", "kind": "foreign", "done": 0, "total": 0 },
                 ],
                 "history": ["2026-12-05 reached", "2026-12-04 opened again: secret-area/t9"],
                 "overlaps": [{ "id": "secret-area/t9", "via": "alpha.nvim/p" }] }),
    );
    let (_device, phone) = r.phone().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/milestone?id=alpha.nvim/m1", &phone, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["milestone"]["title"], "Release");
    assert_eq!(doc["milestone"]["reached"], "2026-12-05");
    assert_eq!(doc["milestone"]["progress"]["total"], 3);
    // The section `## Verlauf` is the engine's, and its lines name members of any area: not on the phone.
    assert_eq!(doc["body"], "Text\n\n## Danach\n\nMehr\n");
    assert_eq!(
        doc["members"],
        json!([
            { "id": "alpha.nvim/t1", "kind": "task", "state": "done", "title": "T1", "done": 1, "total": 1 },
            { "hidden": true, "state": "done" },
            { "hidden": true },
        ])
    );
    let text = doc.to_string();
    for word in [
        "secret-area",
        "Geheim",
        "E:/",
        "other:",
        "includes",
        "history",
    ] {
        assert!(!text.contains(word), "{word}: {doc}");
    }
    // One of an area not released is not even asked of the engine.
    let (status, doc) = r
        .send("GET", "/api/tasks/milestone?id=secret-area/m9", &phone, "")
        .await;
    assert_eq!(
        (status, doc["error"]["code"].clone()),
        (404, json!("not_found")),
        "{doc}"
    );
    let calls = std::fs::read_to_string(r._dir.join("vault").join(".fake-calls-milestone"))
        .unwrap_or_default();
    assert!(!calls.contains("secret-area"), "{calls}");
    // The PC reads it whole.
    let pc = r.pc().await;
    let (status, doc) = r
        .send("GET", "/api/tasks/milestone?id=alpha.nvim/m1", &pc, "")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["history"][0], "2026-12-05 reached");
}
