//! Opening a task in Neovim: the page names the task, the engine names the file, the hub checks that it is a plain
//! file inside the vault and starts the editor with that one argument. Here the editor is the test seam: the file it
//! would have opened is written to a log.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::agent::{Job, JobAnswer, JobIntake, LocalModel, Picture, Refusal};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::Env;
use tasks_hub::editor::terminal_opener;
use tasks_hub::engine::{CliEngine, CliEngineConfig, Engine};
use tasks_hub::family::{FamilyApps, NotWired, Presence};
use tasks_hub::keeprunning::{KeepRunning, SettingsFile};
use tasks_hub::loginentry::LoginEntry;
use tasks_hub::server::{
    start_with, Extras, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig,
};
use tasks_hub::sheetrun::{SheetRun, SheetRunJob, SheetRunner};
use tasks_hub::store::RefreshOptions;

struct Rig {
    server: RunningServer,
    vault: PathBuf,
    log: PathBuf,
    token: String,
    // Last: the folder is removed after the server, which has the vault open.
    _base: Scratch,
}

async fn rig(name: &str, with_opener: bool) -> Rig {
    rig_with(name, with_opener, None).await
}

/// `pick`: the folder the folder dialog "returns" (`None`: the dialog is closed without a choice).
async fn rig_with(name: &str, with_opener: bool, pick: Option<&str>) -> Rig {
    rig_full(name, with_opener, pick, None, None, None, None, None).await
}

/// A run of test sheets that answers at once, and says which task it was asked for.
struct FakeSheets;

impl SheetRunner for FakeSheets {
    fn run<'a>(&'a self, id: &'a str) -> appkit_hub::BoxFuture<'a, Result<SheetRun, String>> {
        Box::pin(async move {
            if id == "alpha.nvim/refused" {
                return Err("the run could not be started".to_owned());
            }
            Ok(SheetRun {
                code: Some(1),
                lines: vec![format!("sheet of {id}: fail at step 2")],
            })
        })
    }
}

async fn job_over(r: &Rig) -> Value {
    for _ in 0..200 {
        let (_, doc) = get(r, "/api/tasks/sheet_run").await;
        if doc["state"] != "running" {
            return doc;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    panic!("the run did not end");
}

/// A login entry that holds its value (no test touches the registry of the machine).
struct FakeLogin {
    on: Mutex<Option<bool>>,
    refuse: bool,
}

impl LoginEntry for FakeLogin {
    fn is_on(&self) -> Option<bool> {
        *self.on.lock().unwrap()
    }

    fn set(&self, on: bool) -> Result<(), String> {
        if self.refuse {
            return Err("the system said no".to_owned());
        }
        *self.on.lock().unwrap() = Some(on);
        Ok(())
    }
}

// One helper for every test of this file: each of the seams is a parameter of its own.
#[allow(clippy::too_many_arguments)]
async fn rig_full(
    name: &str,
    with_opener: bool,
    pick: Option<&str>,
    login_entry: Option<Arc<dyn LoginEntry>>,
    runs: Option<Arc<SheetRunJob>>,
    stay: Option<Arc<dyn KeepRunning>>,
    family: Option<Arc<dyn FamilyApps>>,
    agent: Option<Arc<dyn JobIntake>>,
) -> Rig {
    let policy = AreaPolicy::default();
    rig_with_classes(
        name,
        with_opener,
        pick,
        login_entry,
        runs,
        stay,
        family,
        agent,
        policy,
    )
    .await
}

/// `rig_full` on a hub that knows the classes of areas.
#[allow(clippy::too_many_arguments)]
async fn rig_with_classes(
    name: &str,
    with_opener: bool,
    pick: Option<&str>,
    login_entry: Option<Arc<dyn LoginEntry>>,
    runs: Option<Arc<SheetRunJob>>,
    stay: Option<Arc<dyn KeepRunning>>,
    family: Option<Arc<dyn FamilyApps>>,
    agent: Option<Arc<dyn JobIntake>>,
    policy: AreaPolicy,
) -> Rig {
    let base = Scratch::new(&format!("open-{name}"));
    let vault = base.join("vault");
    let tasks = vault.join("alpha.nvim").join("ROADMAP").join("tasks");
    std::fs::create_dir_all(&tasks).unwrap();
    std::fs::write(tasks.join("t1.md"), "---\ntitle: t1\n---\n").unwrap();
    std::fs::write(base.join("outside.md"), "x").unwrap();
    std::fs::write(vault.join(".fake-n"), "1").unwrap();
    std::fs::write(
        vault.join(".fake-task-file"),
        "alpha.nvim/ROADMAP/tasks/t1.md",
    )
    .unwrap();
    let log = base.join("opened.log");
    let snaps = base.join("repos/ui.nvim/TESTS/__snapshots__/sheets/a.sheet");
    std::fs::create_dir_all(&snaps).unwrap();
    std::fs::write(
        snaps.join("float.80x24.snap"),
        "row one
row two
",
    )
    .unwrap();
    std::fs::write(base.join("repos/secret.snap"), "no").unwrap();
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
    };
    let opener: Option<Arc<dyn tasks_hub::editor::FileOpener>> = with_opener.then(|| {
        Arc::new(terminal_opener(
            PathBuf::from("nvim"),
            Env::from_pairs(
                [(
                    "TASKS_DESKTOP_EDITOR_LOG",
                    log.to_string_lossy().into_owned(),
                )]
                .into_iter()
                .chain(pick.map(|p| ("TASKS_DESKTOP_PICK_RESULT", p.to_owned()))),
            ),
        )) as Arc<dyn tasks_hub::editor::FileOpener>
    });
    let server = start_with(
        cfg,
        Extras {
            takt: None,
            upload_dir: None,
            upload_max_bytes: None,
            upload_engine: None,
            attach_dirs: Vec::new(),
            snapshot_root: Some(base.join("repos")),
            vaults: None,
            opener,
            login: login_entry,
            keep_running: stay,
            brief_mine: None,
            phone_view: None,
            reading: with_opener.then(|| {
                let settings = base.join("reading");
                std::fs::create_dir_all(&settings).unwrap();
                Arc::new(tasks_hub::reading::SettingsFile::new(settings))
                    as Arc<dyn tasks_hub::reading::ReadingAdmin>
            }),
            cloud: with_opener.then(|| {
                let settings = base.join("cloud");
                std::fs::create_dir_all(&settings).unwrap();
                let home = base.join("home").to_string_lossy().into_owned();
                let env = Env::from_pairs([("USERPROFILE", home)]);
                Arc::new(tasks_hub::cloud::Cloud::new(settings, env).with_drives(Vec::new()))
            }),
            engine_vars: None,
            family,
            agent,
            first_start: None,
            github: None,
            all_vaults: None,
            other_vaults: None,
            sheet_run: runs,
            testing: None,
            repos: None,
            calendars: None,
            time_export: None,
            time_feed: None,
            mail: None,
            mail_account: None,
            meetings: None,
            // The real git, for the files of a repo that go to a local model; GitHub is never asked.
            repo_status: Some(Arc::new(tasks_hub::repos::status::Status::new(Arc::new(
                tasks_hub::repos::status::SystemTools::on_path(std::env::var_os("PATH").as_deref())
                    .without_gh(),
            )))),
            vault_sync: None,
            tailnet: None,
            push: None,
            past_the_guard: Vec::new(),
            look_at_areas: false,
            as_server: name.starts_with("server"),
        },
    )
    .await
    .unwrap();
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
    Rig {
        server,
        vault,
        log,
        token,
        _base: base,
    }
}

async fn open(r: &Rig, body: &str, session: bool) -> (u16, Value) {
    post(r, "/api/tasks/open", body, session).await
}

async fn post(r: &Rig, route: &str, body: &str, session: bool) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let mut headers: Vec<(&str, &str)> =
        vec![("Content-Type", "application/json"), ("Origin", &origin)];
    if session {
        headers.push(("Authorization", &auth));
    }
    let reply = patient::request(r.server.addr().port(), "POST", route, &headers, body)
        .await
        .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
    )
}

async fn get(r: &Rig, route: &str) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let headers = vec![
        ("Authorization", auth.as_str()),
        ("Origin", origin.as_str()),
    ];
    let reply = patient::request(r.server.addr().port(), "GET", route, &headers, "")
        .await
        .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
    )
}

fn opened(r: &Rig) -> Vec<String> {
    std::fs::read_to_string(&r.log)
        .map(|t| t.lines().map(str::to_owned).collect())
        .unwrap_or_default()
}

/// A hub that runs as a server starts nothing at its machine and takes no path of it, says so in `hello`, and does
/// everything else as before. The same requests on the person's own machine are answered by their routes.
#[tokio::test]
async fn as_a_server_the_hub_does_nothing_on_its_machine() {
    let asked = [
        ("open", r#"{"id":"alpha.nvim/t1"}"#),
        ("check_open", r#"{"file":"alpha.nvim/ROADMAP/tasks/t1.md"}"#),
        ("vault_reveal", "{}"),
        ("code_open", r#"{"id":"alpha.nvim/t1","index":0}"#),
        ("open_link", r#"{"id":"alpha.nvim/t1","index":0}"#),
        ("docmap_open", r#"{"id":"alpha.nvim/t1","index":0}"#),
        ("repos/open", r#"{"id":"r1","what":"folder"}"#),
        ("testing_start", r#"{"id":"alpha.nvim/t1"}"#),
        ("sheet_run", r#"{"id":"alpha.nvim/t1"}"#),
        ("vault_pick", "{}"),
        (
            "vault_create",
            r#"{"path":"/new","area":"a","confirm":true}"#,
        ),
        ("repos/add", r#"{"path":"/repo","group":"g"}"#),
        ("reading", r#"{"folders":["/books"]}"#),
        ("time_export", r#"{"write":true}"#),
        ("cloud", r#"{"pick":"dropbox"}"#),
        ("cloud_list", r#"{"service":"dropbox","path":""}"#),
        ("cloud_open", r#"{"id":"alpha.nvim/t1","ref":"dropbox:a"}"#),
        ("cloud_copy", r#"{"ref":"dropbox:a"}"#),
        ("setup_vault", "{}"),
        ("github_account", "{}"),
        ("github_sign_in", r#"{"step":"start"}"#),
        ("github_choose", r#"{"repo":"me/notes","step":"choose"}"#),
        ("github_job", r#"{"job":"0"}"#),
        ("github_stop", r#"{"job":"0"}"#),
        ("autostart", r#"{"on":true}"#),
        ("keep_running", r#"{"on":true}"#),
        ("setup_install", r#"{"autostart":true,"shortcut":true}"#),
        ("agent", r#"{"id":"alpha.nvim/t1"}"#),
        ("draft", r#"{"text":"a"}"#),
        (
            "ops",
            r#"{"ops":[{"op":"attach","id":"alpha.nvim/t1","from":"clipboard"}]}"#,
        ),
        (
            "ops",
            r#"{"ops":[{"op":"attach","id":"alpha.nvim/t1","from":"latest"}],"dry_run":true}"#,
        ),
        ("calendars", r#"{"name":"Work","path":"/work.ics"}"#),
    ];
    let names = serde_json::json!(["programs", "sheets", "folders", "install", "ai_desktop"]);
    for (name, offered) in [("server", serde_json::json!([])), ("own", names)] {
        let as_server = name == "server";
        let r = rig(name, true).await;
        let (_, hello) = get(&r, "/api/tasks/hello").await;
        assert_eq!(hello["local_actions"], offered, "{name}");
        for (route, body) in asked {
            let (status, doc) = post(&r, &format!("/api/tasks/{route}"), body, true).await;
            let refused =
                (status, doc["error"]["code"].as_str()) == (403, Some("local_action_off"));
            assert_eq!(refused, as_server, "{name} {route} {body}: {status} {doc}");
        }
        for path in ["/api/vaults/add", "/api/vaults/update"] {
            let (_, doc) = post(&r, path, r#"{"name":"v","path":"/v"}"#, true).await;
            assert_eq!(
                doc["error"]["code"] == "local_action_off",
                as_server,
                "{name} {path}: {doc}"
            );
        }
        // No ai-desktop is asked for a badge; the picture of a path (its GET) is not one of these.
        let (status, _) = post(&r, "/api/tasks/badge", r#"{"id":"a","text":"b"}"#, true).await;
        assert_ne!(status, 200, "{name}");
        // Only on the own machine something was started.
        assert_eq!(opened(&r).is_empty(), as_server, "{name}: {:?}", opened(&r));
        // The engine, a write and a calendar by its link go on.
        assert_eq!(get(&r, "/api/tasks/snapshot").await.0, 200, "{name}");
        let set = r#"{"ops":[{"op":"set","id":"alpha.nvim/t1","patch":{"status":"doing"},"if_match":"x"}]}"#;
        let (_, doc) = post(&r, "/api/tasks/ops", set, true).await;
        assert_ne!(doc["error"]["code"], "local_action_off", "{name}: {doc}");
        let link = r#"{"name":"Work","link":"https://example.org/a.ics"}"#;
        let (_, doc) = post(&r, "/api/tasks/calendars", link, true).await;
        assert_ne!(doc["error"]["code"], "local_action_off", "{name}: {doc}");
    }
}

#[tokio::test]
async fn the_file_the_engine_names_is_opened_and_nothing_else() {
    let r = rig("ok", true).await;
    let (status, doc) = open(&r, r#"{"id":"alpha.nvim/t1"}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    let seen = opened(&r);
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert!(seen[0].ends_with("t1.md"), "{seen:?}");
    // The answer does not hold a path.
    assert!(!doc.to_string().contains("t1.md"));
}

#[tokio::test]
async fn a_name_that_leads_out_of_the_vault_is_refused_and_nothing_is_started() {
    let r = rig("out", true).await;
    for name in [
        "../outside.md",
        "/etc/passwd",
        "alpha.nvim/ROADMAP/tasks/nope.md",
        "alpha.nvim",
    ] {
        std::fs::write(r.vault.join(".fake-task-file"), name).unwrap();
        let (status, doc) = open(&r, r#"{"id":"alpha.nvim/t1"}"#, true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (400, Some("open_refused")),
            "{name}"
        );
    }
    assert!(opened(&r).is_empty(), "something was started");
}

/// The answer of `competences` of the fake engine: one field of knowledge whose file is `file`.
fn competences_naming(r: &Rig, file: &str) {
    std::fs::write(
        r.vault.join(".fake-merge-competences.json"),
        serde_json::json!({ "kind": "tasks.competences", "items": [{ "id": "alpha.nvim/os", "file": file }] })
            .to_string(),
    )
    .unwrap();
}

#[tokio::test]
async fn the_file_of_a_field_of_knowledge_is_the_one_the_engine_names_and_never_one_of_the_page() {
    let r = rig("competence", true).await;
    let dir = r
        .vault
        .join("alpha.nvim")
        .join("ROADMAP")
        .join("competences");
    std::fs::create_dir_all(&dir).unwrap();
    std::fs::write(
        dir.join("os.md"),
        "---
title: OS
---
",
    )
    .unwrap();
    competences_naming(&r, "alpha.nvim/ROADMAP/competences/os.md");
    let (status, doc) = open(&r, r#"{"id":"alpha.nvim/os","kind":"competence"}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    let seen = opened(&r);
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert!(seen[0].ends_with("os.md"), "{seen:?}");
    assert!(
        !doc.to_string().contains("os.md"),
        "the answer holds no path"
    );
    // a field the engine does not know
    let (status, doc) = open(&r, r#"{"id":"alpha.nvim/nope","kind":"competence"}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("not_found"))
    );
    // a file the engine named that leads out of the vault, or is no plain file in it
    for name in [
        "../outside.md",
        "/etc/passwd",
        "C:/Windows/win.ini",
        "alpha.nvim/ROADMAP/competences",
        "alpha.nvim/../../outside.md",
    ] {
        competences_naming(&r, name);
        let (status, doc) = open(&r, r#"{"id":"alpha.nvim/os","kind":"competence"}"#, true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (400, Some("open_refused")),
            "{name}"
        );
    }
    // the page names a field, never a file; an unknown kind or a path is refused before the engine is asked
    for bad in [
        r#"{"id":"alpha.nvim/os","kind":"file"}"#,
        r#"{"id":"alpha.nvim/os","kind":5}"#,
        r#"{"id":"../alpha.nvim/os","kind":"competence"}"#,
        r#"{"id":"alpha.nvim/os","kind":"competence","file":"/etc/passwd"}"#,
    ] {
        let (status, _) = open(&r, bad, true).await;
        assert_eq!(status, 400, "{bad}");
    }
    assert_eq!(opened(&r).len(), 1, "nothing else was started");
}

#[tokio::test]
async fn the_form_the_credential_and_a_hub_without_an_editor() {
    let r = rig("form", true).await;
    for bad in [
        "{}",
        r#"{"id":"../x"}"#,
        r#"{"id":"alpha.nvim/t1","path":"/etc/passwd"}"#,
        r#"{"id":5}"#,
        "{not json",
    ] {
        let (status, _) = open(&r, bad, true).await;
        assert_eq!(status, 400, "{bad}");
    }
    let (status, _) = open(&r, r#"{"id":"alpha.nvim/t1"}"#, false).await;
    assert_eq!(status, 401, "the credential comes first");
    assert!(opened(&r).is_empty());
    let none = rig("none", false).await;
    let (status, doc) = open(&none, r#"{"id":"alpha.nvim/t1"}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("open_unavailable"))
    );
}

#[tokio::test]
async fn the_folder_of_the_vault_is_shown_and_the_page_names_nothing() {
    let r = rig("reveal", true).await;
    let (status, doc) = post(&r, "/api/tasks/vault_reveal", "{}", true).await;
    assert_eq!(status, 200, "{doc}");
    let seen = opened(&r);
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert!(seen[0].starts_with("reveal "), "{seen:?}");
    assert!(!doc.to_string().contains("vault"), "no path in the answer");
    // A folder named by the page is not taken, and the credential comes first.
    let (status, _) = post(&r, "/api/tasks/vault_reveal", r#"{"path":"/etc"}"#, true).await;
    assert_eq!(status, 400);
    let (status, _) = post(&r, "/api/tasks/vault_reveal", "{}", false).await;
    assert_eq!(status, 401);
    assert_eq!(opened(&r).len(), 1);
    let none = rig("reveal-none", false).await;
    let (status, doc) = post(&none, "/api/tasks/vault_reveal", "{}", true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("open_unavailable"))
    );
}

#[tokio::test]
async fn the_login_entry_is_read_set_and_taken_away_and_only_with_a_session() {
    let login = Arc::new(FakeLogin {
        on: Mutex::new(Some(false)),
        refuse: false,
    });
    let r = rig_full(
        "autostart",
        false,
        None,
        Some(login.clone()),
        None,
        None,
        None,
        None,
    )
    .await;
    let route = "/api/tasks/autostart";
    assert_eq!(get(&r, route).await.1["on"], false);
    let (status, doc) = post(&r, route, r#"{"on":true}"#, true).await;
    assert_eq!((status, doc["on"].as_bool()), (200, Some(true)), "{doc}");
    assert_eq!(*login.on.lock().unwrap(), Some(true));
    assert_eq!(get(&r, route).await.1["on"], true);
    let (status, doc) = post(&r, route, r#"{"on":false}"#, true).await;
    assert_eq!((status, doc["on"].as_bool()), (200, Some(false)), "{doc}");
    // Anything else is refused, and the credential comes first.
    for bad in [
        r#"{}"#,
        r#"{"on":"yes"}"#,
        r#"{"on":true,"exe":"x"}"#,
        "nonsense",
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }
    assert_eq!(post(&r, route, r#"{"on":true}"#, false).await.0, 401);
    assert_eq!(
        *login.on.lock().unwrap(),
        Some(false),
        "a refused request changed nothing"
    );

    // The system refuses: the page is told, the state stays.
    let refusing = Arc::new(FakeLogin {
        on: Mutex::new(Some(false)),
        refuse: true,
    });
    let r2 = rig_full(
        "autostart-refused",
        false,
        None,
        Some(refusing),
        None,
        None,
        None,
        None,
    )
    .await;
    let (status, doc) = post(&r2, route, r#"{"on":true}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (502, Some("autostart_failed"))
    );

    // A hub without an entry offers no switch.
    let none = rig("autostart-none", false).await;
    assert!(get(&none, route).await.1["on"].is_null());
    assert_eq!(post(&none, route, r#"{"on":true}"#, true).await.0, 404);
}

/// The job intake of ai-desktop as a double: it keeps every job and answers as it is told; `job` answers with
/// `doc`, `confirm` keeps the ids it was asked to run, `drop` the ids it was asked to put away.
struct FakeIntake {
    jobs: Mutex<Vec<Job>>,
    answer: Result<JobAnswer, Refusal>,
    doc: Mutex<Value>,
    confirmed: Mutex<Vec<String>>,
    dropped: Mutex<Vec<String>>,
    /// When set, `job` refuses with it (a job that ai-desktop no longer knows).
    job_refusal: Mutex<Option<Refusal>>,
    /// What `ticket` answers.
    ticket: Mutex<Result<Option<String>, Refusal>>,
    /// What `picture` answers, and the jobs it was asked for.
    picture: Mutex<Result<Picture, Refusal>>,
    taken: Mutex<Vec<String>>,
    /// What `models` answers.
    models: Mutex<Result<Vec<LocalModel>, Refusal>>,
}

impl JobIntake for FakeIntake {
    fn send<'a>(&'a self, job: &'a Job) -> appkit_hub::BoxFuture<'a, Result<JobAnswer, Refusal>> {
        Box::pin(async move {
            self.jobs.lock().unwrap().push(job.clone());
            self.answer.clone()
        })
    }

    fn job<'a>(&'a self, _id: &'a str) -> appkit_hub::BoxFuture<'a, Result<Value, Refusal>> {
        Box::pin(async move {
            match self.job_refusal.lock().unwrap().clone() {
                Some(refusal) => Err(refusal),
                None => Ok(self.doc.lock().unwrap().clone()),
            }
        })
    }

    fn models<'a>(&'a self) -> appkit_hub::BoxFuture<'a, Result<Vec<LocalModel>, Refusal>> {
        Box::pin(async move { self.models.lock().unwrap().clone() })
    }

    fn confirm<'a>(&'a self, id: &'a str) -> appkit_hub::BoxFuture<'a, Result<(), Refusal>> {
        Box::pin(async move {
            self.confirmed.lock().unwrap().push(id.to_owned());
            Ok(())
        })
    }

    fn discard<'a>(&'a self, id: &'a str) -> appkit_hub::BoxFuture<'a, Result<(), Refusal>> {
        Box::pin(async move {
            self.dropped.lock().unwrap().push(id.to_owned());
            Ok(())
        })
    }

    fn ticket<'a>(&'a self) -> appkit_hub::BoxFuture<'a, Result<Option<String>, Refusal>> {
        Box::pin(async move { self.ticket.lock().unwrap().clone() })
    }

    fn picture<'a>(&'a self, id: &'a str) -> appkit_hub::BoxFuture<'a, Result<Picture, Refusal>> {
        Box::pin(async move {
            self.taken.lock().unwrap().push(id.to_owned());
            self.picture.lock().unwrap().clone()
        })
    }
}

fn intake(answer: Result<JobAnswer, Refusal>) -> Arc<FakeIntake> {
    Arc::new(FakeIntake {
        jobs: Mutex::new(Vec::new()),
        answer,
        doc: Mutex::new(Value::Null),
        confirmed: Mutex::new(Vec::new()),
        dropped: Mutex::new(Vec::new()),
        job_refusal: Mutex::new(None),
        ticket: Mutex::new(Ok(None)),
        picture: Mutex::new(Err(Refusal::NotRunning)),
        taken: Mutex::new(Vec::new()),
        models: Mutex::new(Ok(vec![LocalModel {
            id: "qwen3:8b".to_owned(),
            name: "Qwen 3".to_owned(),
        }])),
    })
}

#[tokio::test]
async fn a_plan_goes_to_be_split_with_its_tasks_and_only_the_block_comes_back() {
    let job = JobAnswer {
        job_id: "0123456789abcdef".to_owned(),
        status: "running".to_owned(),
        private: true,
        note: None,
        port: 47123,
    };
    let fake = intake(Ok(job));
    let r = rig_full(
        "split",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    let plans = r.vault.join("alpha.nvim/ROADMAP/plans");
    std::fs::create_dir_all(&plans).unwrap();
    std::fs::write(
        plans.join("p1.md"),
        "---\ntitle: Plan one\nphase_order: [build]\n---\n\n## Definition of done\n\nIt ships.\n",
    )
    .unwrap();
    std::fs::write(
        r.vault.join(".fake-merge-snapshot.json"),
        r#"{"plans":[{"id":"alpha.nvim/p1","title":"Plan one","areas":["alpha.nvim"],"phase_order":["build"],"valid":true}],
            "tasks":[{"id":"alpha.nvim/t1","area":"alpha.nvim","title":"t1","status":"open","plan":"alpha.nvim/p1","phase":"build","tags":[]}]}"#,
    )
    .unwrap();
    std::fs::write(
        r.vault.join(".fake-merge-finished.json"),
        r#"{"items":[{"id":"alpha.nvim/old","area":"alpha.nvim","slug":"old","title":"Old one","plan":"alpha.nvim/p1","tags":[]}]}"#,
    )
    .unwrap();
    // The vault moved on: the snapshot is read again with the plan in it.
    std::fs::write(r.vault.join(".fake-n"), "2").unwrap();
    let route = "/api/tasks/split";
    let mut sent = (0, Value::Null);
    for _ in 0..50 {
        sent = post(&r, route, r#"{"plan":"alpha.nvim/p1"}"#, true).await;
        if sent.0 == 201 {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    assert_eq!(sent.0, 201, "{}", sent.1);
    {
        let jobs = fake.jobs.lock().unwrap();
        let job = jobs.last().unwrap();
        assert_eq!(
            (job.kind.as_str(), job.mode.as_str(), job.task_id.as_str()),
            ("split-plan", "run", "alpha.nvim/p1")
        );
        assert_eq!(job.area, "alpha.nvim");
        assert_eq!(job.title, "Plan one");
        assert!(job.private, "an unclassified area goes as private");
        assert!(job.markdown.contains("It ships."), "{}", job.markdown);
        assert!(
            job.markdown
                .contains("## Tasks of this plan\n\n- alpha.nvim/old (done, phase -): Old one\n- alpha.nvim/t1 (open, phase build): t1\n"),
            "{}",
            job.markdown
        );
    }
    assert_eq!(
        post(&r, route, r#"{"plan":"alpha.nvim/p1"}"#, false)
            .await
            .0,
        401
    );
    let (status, doc) = post(&r, route, r#"{"plan":"alpha.nvim/none"}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("plan_not_found")),
        "{doc}"
    );
    for bad in [
        r#"{"plan":"../p1"}"#,
        r#"{"plan":"alpha.nvim/p1","mode":"run"}"#,
        r#"{}"#,
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }

    // The block of the answer, nothing else of it.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef",
        "source": "tasks-desktop",
        "kind": "split-plan",
        "status": "done",
        "markdown": "the plan",
        "output": "Thinking.\n<!-- split:begin -->\n{\"tasks\":[]}\n<!-- split:end -->\nmore\n<!-- split:begin -->\n{\"tasks\":[{\"title\":\"B\"}]}\n<!-- split:end -->"
    });
    let (status, doc) = post(
        &r,
        "/api/tasks/split_job",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["block"], "{\"tasks\":[{\"title\":\"B\"}]}",
        "the last block"
    );
    assert!(
        doc.get("output").is_none() && doc.get("markdown").is_none(),
        "{doc}"
    );
    *fake.doc.lock().unwrap() = serde_json::json!({"source": "tasks-desktop", "kind": "split-plan", "status": "done", "output": "no block"});
    let (_, doc) = post(
        &r,
        "/api/tasks/split_job",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert!(
        doc["block"].is_null() && doc["block_error"].is_string(),
        "{doc}"
    );
    *fake.doc.lock().unwrap() = serde_json::json!({"source": "tasks-desktop", "kind": "split-plan", "status": "running", "output": "<!-- split:begin -->{}<!-- split:end -->"});
    let (_, doc) = post(
        &r,
        "/api/tasks/split_job",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert!(doc["block"].is_null(), "no block before it is done: {doc}");
    // A job this hub did not send as a split (a review the page knows the id of) is not shown through this route.
    for other in [
        serde_json::json!({"source": "tasks-desktop", "kind": "review-done", "status": "done", "note": "n",
            "output": "<!-- split:begin -->{\"tasks\":[]}<!-- split:end -->"}),
        serde_json::json!({"source": "another", "kind": "split-plan", "status": "done",
            "output": "<!-- split:begin -->{\"tasks\":[]}<!-- split:end -->"}),
    ] {
        *fake.doc.lock().unwrap() = other.clone();
        let (status, doc) = post(
            &r,
            "/api/tasks/split_job",
            r#"{"job":"0123456789abcdef"}"#,
            true,
        )
        .await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (409, Some("not_own_job")),
            "{other} {doc}"
        );
    }
    *fake.doc.lock().unwrap() =
        serde_json::json!({"source": "tasks-desktop", "kind": "split-plan", "status": "running"});
    // A split that runs already is not run a second time; one that waits for a yes is.
    let (status, _) = post(
        &r,
        "/api/tasks/split_confirm",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(status, 409);
    *fake.doc.lock().unwrap() = serde_json::json!({"source": "tasks-desktop", "kind": "split-plan", "status": "needs_confirmation"});
    let (status, _) = post(
        &r,
        "/api/tasks/split_confirm",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(status, 200);
    assert_eq!(
        post(
            &r,
            "/api/tasks/split_job",
            r#"{"job":"0123456789abcdef"}"#,
            false
        )
        .await
        .0,
        401
    );
    // A split that runs is not put away: only one that waits for a yes.
    *fake.doc.lock().unwrap() =
        serde_json::json!({"source": "tasks-desktop", "kind": "split-plan", "status": "running"});
    let (status, _) = post(
        &r,
        "/api/tasks/split_drop",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(status, 409);
    assert!(fake.dropped.lock().unwrap().is_empty());
    *fake.doc.lock().unwrap() = serde_json::json!({"source": "tasks-desktop", "kind": "split-plan", "status": "needs_confirmation"});
    // The person said no to a split of a private area (or closed the dialog while it asked): the job is put away.
    let (status, doc) = post(
        &r,
        "/api/tasks/split_drop",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(
        (status, doc["status"].as_str()),
        (200, Some("dropped")),
        "{doc}"
    );
    assert_eq!(
        fake.dropped.lock().unwrap().as_slice(),
        ["0123456789abcdef"]
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/split_drop",
            r#"{"job":"0123456789abcdef"}"#,
            false
        )
        .await
        .0,
        401
    );
    assert_eq!(
        post(&r, "/api/tasks/split_drop", r#"{"job":"../x"}"#, true)
            .await
            .0,
        400
    );
    assert_eq!(
        fake.dropped.lock().unwrap().len(),
        1,
        "nothing is put away without a session or with a bad id"
    );
}

/// A path with one question and two points; `areas` are the ones it names.
fn write_path(vault: &std::path::Path, areas: &str, label: &str) {
    std::fs::write(
        vault.join(".fake-merge-path.json"),
        serde_json::json!({
            "path": { "id": "alpha.nvim/p1", "area": "alpha.nvim", "title": "Learn it", "etag": "sha256:p1",
                      "areas": areas.split(',').collect::<Vec<_>>(), "summary": "To know it." },
            "body": "## Notizen\n\nNOT-FOR-A-MODEL\n",
            "nodes": [
                { "index": 1, "depth": 0, "children": 1, "label": label, "derived": "open", "note": "**Ergebnis:** NOT-FOR-A-MODEL" },
                { "index": 2, "depth": 1, "children": 0, "label": "[Second](https://NOT-FOR-A-MODEL.example)", "derived": "open" }
            ],
            "self_check": { "questions": ["Why?"], "min": 8, "max": 12 },
            "levels": [{ "ref": "1", "number": 1, "kind": "xp", "threshold": 50, "given": false }]
        })
        .to_string(),
    )
    .unwrap();
}

#[tokio::test]
async fn questions_of_a_path_go_as_the_text_that_was_shown_and_private_with_one_private_area() {
    let fake = intake(Ok(JobAnswer {
        job_id: "0123456789abcdef".to_owned(),
        status: "running".to_owned(),
        private: false,
        note: None,
        port: 47123,
    }));
    let entry = |class| tasks_hub::classes::Entry { class, repo: None };
    let policy = AreaPolicy::new(std::collections::BTreeMap::from([
        (
            "alpha.nvim".to_owned(),
            entry(tasks_hub::classes::Class::Public),
        ),
        (
            "secret".to_owned(),
            entry(tasks_hub::classes::Class::Private),
        ),
    ]))
    .unwrap();
    let r = rig_with_classes(
        "questions",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
        policy,
    )
    .await;
    let path = r#"{"path":"alpha.nvim/p1"}"#;
    let show = "/api/tasks/questions_text";
    let send = "/api/tasks/questions";
    let with = |digest: &Value| {
        serde_json::json!({ "path": "alpha.nvim/p1", "digest": digest }).to_string()
    };
    for (areas, private) in [
        ("alpha.nvim", false),
        ("alpha.nvim,secret", true),
        ("alpha.nvim,unheard-of", true),
    ] {
        write_path(&r.vault, areas, "First");
        let (status, shown) = post(&r, show, path, true).await;
        assert_eq!(status, 200, "{shown}");
        assert_eq!(shown["private"], private, "{areas}");
        assert_eq!((&shown["have"], &shown["count"]), (&1.into(), &11.into()));
        let before = fake.jobs.lock().unwrap().len();
        let (status, doc) = post(&r, send, &with(&shown["digest"]), true).await;
        assert_eq!(status, 201, "{doc}");
        let jobs = fake.jobs.lock().unwrap();
        assert_eq!(jobs.len(), before + 1);
        let job = jobs.last().unwrap();
        assert_eq!(shown["text"], job.markdown, "what was shown is what goes");
        assert!(
            !job.markdown.contains("NOT-FOR-A-MODEL"),
            "{}",
            job.markdown
        );
        assert_eq!(
            (
                job.kind.as_str(),
                job.mode.as_str(),
                job.task_id.as_str(),
                job.area.as_str()
            ),
            ("path-questions", "run", "alpha.nvim/p1", "alpha.nvim")
        );
        assert_eq!(job.private, private, "{areas}");
        assert_eq!(
            job.choices,
            Some(serde_json::json!({ "points": ["1", "2"], "count": 11 }))
        );
    }

    // The path changed after its text was read: nothing goes.
    let (_, shown) = post(&r, show, path, true).await;
    write_path(&r.vault, "alpha.nvim", "Another");
    let sent = fake.jobs.lock().unwrap().len();
    let (status, doc) = post(&r, send, &with(&shown["digest"]), true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("text_changed")),
        "{doc}"
    );
    for (route, bad) in [
        (send, path),
        (
            send,
            r#"{"path":"alpha.nvim/p1","digest":"x","text":"mine"}"#,
        ),
        (show, r#"{"path":"../p1"}"#),
        (show, "{}"),
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }
    for route in [show, send] {
        assert_eq!(post(&r, route, path, false).await.0, 401);
    }
    assert_eq!(fake.jobs.lock().unwrap().len(), sent);

    // The checked answer, and nothing else of the job; no other job through this route.
    let job = r#"{"job":"0123456789abcdef"}"#;
    *fake.doc.lock().unwrap() = serde_json::json!({
        "source": "tasks-desktop", "kind": "path-questions", "status": "done", "markdown": "the path", "output": "all",
        "draft": { "schema": "tasks-path-questions/1", "questions": [{ "question": "How?", "point": "1" }], "dropped": [] }
    });
    let (status, doc) = post(&r, "/api/tasks/questions_job", job, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["draft"]["questions"][0]["question"], "How?");
    assert!(
        doc.get("output").is_none() && doc.get("markdown").is_none(),
        "{doc}"
    );
    assert_eq!(
        post(&r, "/api/tasks/draft_job", job, true).await.0,
        409,
        "not a draft of a task"
    );
    *fake.doc.lock().unwrap() = serde_json::json!({"source": "tasks-desktop", "kind": "path-questions", "status": "needs_confirmation"});
    assert_eq!(
        post(&r, "/api/tasks/questions_confirm", job, true).await.0,
        200
    );
    assert_eq!(
        post(&r, "/api/tasks/questions_drop", job, true).await.0,
        200
    );
    assert_eq!(
        fake.dropped.lock().unwrap().as_slice(),
        ["0123456789abcdef"]
    );
}

#[tokio::test]
async fn xp_of_a_path_go_as_the_text_that_was_shown_and_only_their_own_answer_comes_back() {
    let fake = intake(Ok(JobAnswer {
        job_id: "0123456789abcdef".to_owned(),
        status: "running".to_owned(),
        private: true,
        note: None,
        port: 47123,
    }));
    let r = rig_full(
        "path-xp",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    write_path(&r.vault, "alpha.nvim", "First");
    let path = r#"{"path":"alpha.nvim/p1"}"#;
    let (status, shown) = post(&r, "/api/tasks/xp_text", path, true).await;
    assert_eq!(status, 200, "{shown}");
    assert_eq!(
        (&shown["points"], &shown["levels"], &shown["private"]),
        (&1.into(), &1.into(), &true.into()),
        "nobody classified the area"
    );
    let (_, page) = get(&r, "/api/tasks/path?id=alpha.nvim/p1").await;
    assert!(page["path"]["etag"].is_string(), "{page}");
    assert_eq!(shown["etag"], page["path"]["etag"], "the version it is of");
    let with =
        serde_json::json!({ "path": "alpha.nvim/p1", "digest": shown["digest"] }).to_string();
    let (status, doc) = post(&r, "/api/tasks/xp", &with, true).await;
    assert_eq!(status, 201, "{doc}");
    {
        let jobs = fake.jobs.lock().unwrap();
        let job = jobs.last().unwrap();
        assert_eq!(shown["text"], job.markdown, "what was shown is what goes");
        assert!(
            !job.markdown.contains("NOT-FOR-A-MODEL"),
            "{}",
            job.markdown
        );
        assert_eq!((job.kind.as_str(), job.private), ("path-xp", true));
        assert_eq!(
            job.choices,
            Some(serde_json::json!({ "points": ["2"], "levels": ["1"] }))
        );
    }

    // The text of the questions is another text: its digest sends no XP.
    let (_, other) = post(&r, "/api/tasks/questions_text", path, true).await;
    let wrong =
        serde_json::json!({ "path": "alpha.nvim/p1", "digest": other["digest"] }).to_string();
    let (status, doc) = post(&r, "/api/tasks/xp", &wrong, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("text_changed")),
        "{doc}"
    );
    assert_eq!(post(&r, "/api/tasks/xp", path, true).await.0, 400);
    for route in ["xp_text", "xp", "xp_job", "xp_confirm", "xp_drop"] {
        let route = format!("/api/tasks/{route}");
        assert_eq!(post(&r, &route, path, false).await.0, 401, "{route}");
    }
    assert_eq!(fake.jobs.lock().unwrap().len(), 1);

    let job = r#"{"job":"0123456789abcdef"}"#;
    *fake.doc.lock().unwrap() = serde_json::json!({
        "source": "tasks-desktop", "kind": "path-xp", "status": "done", "markdown": "the path", "output": "all",
        "draft": { "schema": "tasks-path-xp/1", "points": [{ "point": "2", "xp": 10, "why": "Short." }], "rewards": [], "dropped": [] }
    });
    let (status, doc) = post(&r, "/api/tasks/xp_job", job, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["draft"]["points"][0]["xp"], 10);
    assert!(
        doc.get("output").is_none() && doc.get("markdown").is_none(),
        "{doc}"
    );
    assert_eq!(
        post(&r, "/api/tasks/questions_job", job, true).await.0,
        409,
        "no questions"
    );
    *fake.doc.lock().unwrap() = serde_json::json!({"source": "tasks-desktop", "kind": "path-xp", "status": "needs_confirmation"});
    assert_eq!(post(&r, "/api/tasks/xp_confirm", job, true).await.0, 200);
    assert_eq!(post(&r, "/api/tasks/xp_drop", job, true).await.0, 200);
    assert_eq!(
        fake.dropped.lock().unwrap().as_slice(),
        ["0123456789abcdef"]
    );
}

#[tokio::test]
async fn a_badge_for_a_public_path_goes_as_private_too() {
    let fake = intake(Ok(JobAnswer {
        job_id: "0123456789abcdef".to_owned(),
        status: "running".to_owned(),
        private: true,
        note: None,
        port: 47123,
    }));
    let entry = |class| tasks_hub::classes::Entry { class, repo: None };
    let policy = AreaPolicy::new(std::collections::BTreeMap::from([(
        "alpha.nvim".to_owned(),
        entry(tasks_hub::classes::Class::Public),
    )]))
    .unwrap();
    let r = rig_with_classes(
        "path-badge-public",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
        policy,
    )
    .await;
    write_path(&r.vault, "alpha.nvim", "First");
    // The same path asks its questions as public: the class is known, and it is not what decides here.
    let ask = r#"{"path":"alpha.nvim/p1","prompt":"ein roter Stern"}"#;
    let (status, doc) = post(&r, "/api/tasks/badge", ask, true).await;
    assert_eq!(status, 201, "{doc}");
    let jobs = fake.jobs.lock().unwrap();
    let job = jobs.last().unwrap();
    assert_eq!(job.kind, "image");
    assert!(
        job.private,
        "the words of a badge leave the machine only after a yes, whatever the class of the path"
    );
}

#[tokio::test]
async fn a_badge_is_asked_for_with_the_prompt_alone_and_its_picture_comes_back_checked_and_once() {
    const SVG: &str =
        r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle r="4"/></svg>"#;
    let fake = intake(Ok(JobAnswer {
        job_id: "0123456789abcdef".to_owned(),
        status: "running".to_owned(),
        private: true,
        note: None,
        port: 47123,
    }));
    let r = rig_full(
        "path-badge",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    write_path(&r.vault, "alpha.nvim", "First");
    let ask = r#"{"path":"alpha.nvim/p1","prompt":"  ein roter Stern auf einem Pferd "}"#;
    let (status, doc) = post(&r, "/api/tasks/badge", ask, true).await;
    assert_eq!(status, 201, "{doc}");
    assert!(doc.get("secret").is_none(), "{doc}");
    {
        let jobs = fake.jobs.lock().unwrap();
        let job = jobs.last().unwrap();
        assert_eq!(
            job.markdown, "ein roter Stern auf einem Pferd",
            "the prompt and nothing of the path"
        );
        assert_eq!((job.kind.as_str(), job.mode.as_str()), ("image", "run"));
        assert_eq!(job.task_id, "alpha.nvim/p1");
        assert!(job.private, "a badge always goes as private");
        assert_eq!(
            job.image,
            Some(serde_json::json!({ "size": 256, "style": "badge" }))
        );
        assert_eq!(job.choices, None);
    }
    // No prompt, one that is too long, one with a line break, a field too many, a path that is none: nothing is sent.
    let long = "x".repeat(2001);
    // Two bytes a letter: within the characters, beyond the bytes ai-desktop counts.
    let wide = "ä".repeat(1500);
    for body in [
        r#"{"path":"alpha.nvim/p1"}"#.to_owned(),
        r#"{"path":"alpha.nvim/p1","prompt":"   "}"#.to_owned(),
        serde_json::json!({ "path": "alpha.nvim/p1", "prompt": long }).to_string(),
        serde_json::json!({ "path": "alpha.nvim/p1", "prompt": wide }).to_string(),
        serde_json::json!({ "path": "alpha.nvim/p1", "prompt": "a\nb" }).to_string(),
        r#"{"path":"alpha.nvim/p1","prompt":"x","size":4096}"#.to_owned(),
        r#"{"path":"../p1","prompt":"x"}"#.to_owned(),
    ] {
        assert_eq!(
            post(&r, "/api/tasks/badge", &body, true).await.0,
            400,
            "{body}"
        );
    }
    assert_eq!(fake.jobs.lock().unwrap().len(), 1);
    let job = r#"{"job":"0123456789abcdef"}"#;
    for route in [
        "badge",
        "badge_job",
        "badge_confirm",
        "badge_picture",
        "badge_drop",
    ] {
        let route = format!("/api/tasks/{route}");
        assert_eq!(post(&r, &route, job, false).await.0, 401, "{route}");
    }

    // Where it stands: what a person reads of the picture, never the file of ai-desktop or the text of the job.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "source": "tasks-desktop", "kind": "image", "status": "done", "markdown": "the prompt", "output": "all",
        "image": { "schema": "ai-desktop-image/1", "state": "ready", "format": "svg", "media_type": "text/html",
                   "file": "C:/Users/x/ai-desktop/images/0123456789abcdef-1.svg", "bytes": 81, "width": 256,
                   "height": 256, "backend": "svg", "model": "llama3.1" }
    });
    let (status, doc) = post(&r, "/api/tasks/badge_job", job, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["image"],
        serde_json::json!({ "state": "ready", "format": "svg", "bytes": 81, "width": 256, "height": 256,
                            "backend": "svg", "model": "llama3.1" })
    );
    assert!(
        doc.get("output").is_none() && doc.get("markdown").is_none(),
        "{doc}"
    );
    assert!(!doc.to_string().contains("C:/Users"), "{doc}");
    assert_eq!(
        post(&r, "/api/tasks/xp_job", job, true).await.0,
        409,
        "no XP"
    );

    // The picture: the bytes the hub checked, with the type it found, as a download that runs nothing.
    *fake.picture.lock().unwrap() = Ok(Picture {
        format: "svg",
        bytes: SVG.as_bytes().to_vec(),
    });
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let headers = [
        ("Content-Type", "application/json"),
        ("Origin", origin.as_str()),
        ("Authorization", auth.as_str()),
    ];
    let reply = patient::request(
        r.server.addr().port(),
        "POST",
        "/api/tasks/badge_picture",
        &headers,
        job,
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 200);
    assert_eq!(reply.body, SVG);
    assert_eq!(reply.header("Content-Type"), Some("image/svg+xml"));
    assert_eq!(reply.header("X-Content-Type-Options"), Some("nosniff"));
    assert_eq!(reply.header("Content-Disposition"), Some("attachment"));
    assert_eq!(reply.header("Cache-Control"), Some("no-store"));
    assert!(reply
        .header("Content-Security-Policy")
        .is_some_and(|p| p.contains("sandbox")));
    assert_eq!(fake.taken.lock().unwrap().as_slice(), ["0123456789abcdef"]);

    // Taken already (ai-desktop says 409): said as that, not as a failure of ai-desktop.
    *fake.picture.lock().unwrap() = Err(Refusal::Refused {
        status: 409,
        message: "no picture".to_owned(),
    });
    let (status, doc) = post(&r, "/api/tasks/badge_picture", job, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("no_picture")),
        "{doc}"
    );

    // A job of another kind is not one of these routes: its picture is never asked for.
    *fake.doc.lock().unwrap() =
        serde_json::json!({ "source": "tasks-desktop", "kind": "path-xp", "status": "done" });
    let (status, doc) = post(&r, "/api/tasks/badge_picture", job, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("not_own_job")),
        "{doc}"
    );
    assert_eq!(post(&r, "/api/tasks/badge_job", job, true).await.0, 409);
    assert_eq!(
        fake.taken.lock().unwrap().len(),
        2,
        "not asked a third time"
    );

    // The person's yes for a private path, and putting the job away (its picture goes with it in ai-desktop).
    *fake.doc.lock().unwrap() = serde_json::json!({ "source": "tasks-desktop", "kind": "image", "status": "needs_confirmation" });
    assert_eq!(post(&r, "/api/tasks/badge_confirm", job, true).await.0, 200);
    assert_eq!(
        fake.confirmed.lock().unwrap().as_slice(),
        ["0123456789abcdef"]
    );
    assert_eq!(post(&r, "/api/tasks/badge_drop", job, true).await.0, 200);
    assert_eq!(
        fake.dropped.lock().unwrap().as_slice(),
        ["0123456789abcdef"]
    );
}

#[tokio::test]
async fn an_ai_desktop_that_does_not_know_questions_of_a_path_is_said_to_be_too_old() {
    let fake = intake(Err(Refusal::Refused {
        status: 400,
        message: "'kind': expected handoff, review-done, draft-task, prepare-decision, split-plan or image".to_owned(),
    }));
    let r = rig_full(
        "questions-old",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    write_path(&r.vault, "alpha.nvim", "First");
    let (_, shown) = post(
        &r,
        "/api/tasks/questions_text",
        r#"{"path":"alpha.nvim/p1"}"#,
        true,
    )
    .await;
    let body =
        serde_json::json!({ "path": "alpha.nvim/p1", "digest": shown["digest"] }).to_string();
    let (status, doc) = post(&r, "/api/tasks/questions", &body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("ai_desktop_too_old")),
        "{doc}"
    );
}

#[tokio::test]
async fn a_draft_that_ai_desktop_no_longer_knows_counts_as_put_away() {
    let fake = intake(Err(Refusal::NotRunning));
    let r = rig_full(
        "draft-gone",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    let body = r#"{"job":"0123456789abcdef"}"#;
    // ai-desktop restarted: the read of the job is 404, but the person's no still means "put away".
    *fake.job_refusal.lock().unwrap() = Some(Refusal::Refused {
        status: 404,
        message: "no such job".to_owned(),
    });
    for route in ["/api/tasks/draft_drop", "/api/tasks/split_drop"] {
        let (status, doc) = post(&r, route, body, true).await;
        assert_eq!(
            (status, doc["status"].as_str()),
            (200, Some("dropped")),
            "{route} {doc}"
        );
    }
    // Any other refusal of the read is still an error.
    *fake.job_refusal.lock().unwrap() = Some(Refusal::Refused {
        status: 500,
        message: "boom".to_owned(),
    });
    let (status, doc) = post(&r, "/api/tasks/draft_drop", body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (502, Some("ai_desktop_refused")),
        "{doc}"
    );
}

#[tokio::test]
async fn a_draft_goes_as_private_with_the_choices_and_only_its_result_comes_back() {
    let job = JobAnswer {
        job_id: "0123456789abcdef".to_owned(),
        status: "needs_confirmation".to_owned(),
        private: true,
        note: None,
        port: 47123,
    };
    let fake = intake(Ok(job));
    let r = rig_full(
        "draft",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    // The page sends the text and nothing else: the values of the vault are the engine's, asked by the hub (WEB-13).
    let body = r#"{"text":"Der Knopf\nsoll blau sein"}"#;
    let (status, doc) = post(&r, "/api/tasks/draft", body, true).await;
    assert_eq!(status, 201, "{doc}");
    assert_eq!(doc["status"], "needs_confirmation", "{doc}");
    {
        let jobs = fake.jobs.lock().unwrap();
        let sent = &jobs[0];
        assert_eq!(
            (
                sent.kind.as_str(),
                sent.mode.as_str(),
                sent.task_id.as_str()
            ),
            ("draft-task", "run", "draft/new")
        );
        assert_eq!(sent.area, "", "the area is not chosen yet");
        assert!(sent.private, "the strictest class");
        assert_eq!(sent.title, "Der Knopf");
        assert_eq!(sent.markdown, "Der Knopf\nsoll blau sein");
        let choices = sent.choices.as_ref().unwrap();
        assert_eq!(
            choices["areas"],
            serde_json::json!(["alpha.nvim", "beta.nvim", "secret-area"]),
            "the areas of the engine, sorted"
        );
        assert_eq!(
            choices["kinds"],
            serde_json::json!(["bug", "feature", "idea", "research", "task"]),
            "the kinds of the engine's hello"
        );
        assert_eq!(choices["categories"], serde_json::json!(["bug", "docs"]));
        assert!(
            choices.get("tags").is_none() && choices.get("plans").is_none(),
            "an empty list is left out: {choices}"
        );
    }
    assert_eq!(post(&r, "/api/tasks/draft", body, false).await.0, 401);
    for bad in [
        r#"{"text":""}"#,
        r#"{"text":"   "}"#,
        r#"{}"#,
        // A list of the page is not taken any more, not even a well-formed one.
        r#"{"text":"x","choices":{"areas":["alpha.nvim"],"kinds":["task"]}}"#,
        r#"{"text":"x","area":"a"}"#,
    ] {
        assert_eq!(
            post(&r, "/api/tasks/draft", bad, true).await.0,
            400,
            "{bad}"
        );
    }
    assert_eq!(fake.jobs.lock().unwrap().len(), 1, "nothing more was sent");

    // The draft routes act only on a draft of this hub that waits for a yes: a running review the page knows the id
    // of is neither run nor put away, nor is a draft that runs already.
    let waiting = serde_json::json!({
        "source": "tasks-desktop", "task_id": "draft/new", "kind": "draft-task", "status": "needs_confirmation"
    });
    for (other, code) in [
        (
            serde_json::json!({"source": "tasks-desktop", "task_id": "alpha.nvim/t1", "kind": "review-done", "status": "running"}),
            "not_own_job",
        ),
        (
            serde_json::json!({"source": "tasks-desktop", "task_id": "alpha.nvim/t1", "kind": "review-done", "status": "needs_confirmation"}),
            "not_own_job",
        ),
        (
            serde_json::json!({"source": "another", "task_id": "draft/new", "kind": "draft-task", "status": "needs_confirmation"}),
            "not_own_job",
        ),
        (
            serde_json::json!({"source": "tasks-desktop", "task_id": "draft/new", "kind": "draft-task", "status": "running"}),
            "not_waiting",
        ),
    ] {
        *fake.doc.lock().unwrap() = other.clone();
        for route in ["/api/tasks/draft_drop", "/api/tasks/draft_confirm"] {
            let (status, doc) = post(&r, route, r#"{"job":"0123456789abcdef"}"#, true).await;
            assert_eq!(
                (status, doc["error"]["code"].as_str()),
                (409, Some(code)),
                "{route} {other} {doc}"
            );
        }
    }
    assert!(
        fake.dropped.lock().unwrap().is_empty() && fake.confirmed.lock().unwrap().is_empty(),
        "no other job was touched"
    );
    *fake.doc.lock().unwrap() = waiting;

    // The person said yes on the page: the hub runs the job.
    let (status, doc) = post(
        &r,
        "/api/tasks/draft_confirm",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(
        (status, doc["status"].as_str()),
        (200, Some("running")),
        "{doc}"
    );
    assert_eq!(
        fake.confirmed.lock().unwrap().as_slice(),
        ["0123456789abcdef"]
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/draft_confirm",
            r#"{"job":"0123456789abcdef"}"#,
            false
        )
        .await
        .0,
        401
    );
    // The person said no (or closed the form while it asked): the hub puts the waiting job away.
    let (status, doc) = post(
        &r,
        "/api/tasks/draft_drop",
        r#"{"job":"fedcba9876543210"}"#,
        true,
    )
    .await;
    assert_eq!(
        (status, doc["status"].as_str()),
        (200, Some("dropped")),
        "{doc}"
    );
    assert_eq!(
        fake.dropped.lock().unwrap().as_slice(),
        ["fedcba9876543210"]
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/draft_drop",
            r#"{"job":"fedcba9876543210"}"#,
            false
        )
        .await
        .0,
        401
    );
    assert_eq!(
        fake.dropped.lock().unwrap().len(),
        1,
        "nothing is put away without a session"
    );
    for bad in [
        r#"{"job":"../x"}"#,
        r#"{"job":"0123456789ABCDEF"}"#,
        r#"{}"#,
    ] {
        assert_eq!(
            post(&r, "/api/tasks/draft_drop", bad, true).await.0,
            400,
            "{bad}"
        );
        assert_eq!(
            post(&r, "/api/tasks/draft_confirm", bad, true).await.0,
            400,
            "{bad}"
        );
        assert_eq!(
            post(&r, "/api/tasks/draft_job", bad, true).await.0,
            400,
            "{bad}"
        );
    }

    // Only the result of the job reaches the page, not the text or the model's answer.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef",
        "source": "tasks-desktop",
        "task_id": "draft/new",
        "kind": "draft-task",
        "status": "done",
        "markdown": "Der Knopf soll blau sein",
        "output": "the whole answer",
        "draft": {"schema": "tasks-draft/1", "title": "Blau", "dropped": []},
        "note": "draft: one answer, no tools"
    });
    let (status, doc) = post(
        &r,
        "/api/tasks/draft_job",
        r#"{"job":"0123456789abcdef"}"#,
        true,
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["status"], "done");
    assert_eq!(doc["draft"]["title"], "Blau");
    assert!(
        doc.get("markdown").is_none() && doc.get("output").is_none(),
        "{doc}"
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/draft_job",
            r#"{"job":"0123456789abcdef"}"#,
            false
        )
        .await
        .0,
        401
    );
}

#[tokio::test]
async fn a_task_is_handed_to_the_agent_with_its_file_and_only_with_a_session() {
    let route = "/api/tasks/agent";
    let job = JobAnswer {
        job_id: "3f9c0a1b2c3d4e5f".to_owned(),
        status: "prefilled".to_owned(),
        private: false,
        note: None,
        port: 47123,
    };
    let fake = intake(Ok(job));
    let r = rig_full(
        "agent",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    std::fs::write(
        r.vault.join("alpha.nvim/ROADMAP/tasks/t1.md"),
        "---\ntitle: t1\n---\n\n## Akzeptanz\n\n- [ ] it works\n",
    )
    .unwrap();
    std::fs::write(r.vault.join(".fake-task-model"), "opus\n").unwrap();
    let body = r#"{"id":"alpha.nvim/t1","mode":"prefill","kind":"handoff"}"#;
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(status, 201, "{doc}");
    assert_eq!(doc["job_id"], "3f9c0a1b2c3d4e5f", "{doc}");
    assert_eq!(doc["status"], "prefilled", "{doc}");
    // The port of ai-desktop for its dashboard; nothing of the secret.
    assert_eq!(doc["port"], 47123, "{doc}");
    assert!(
        doc.get("secret").is_none() && !doc.to_string().contains("Bearer"),
        "{doc}"
    );
    {
        let jobs = fake.jobs.lock().unwrap();
        assert_eq!(jobs.len(), 1);
        let sent = &jobs[0];
        assert_eq!(sent.source, "tasks-desktop");
        assert_eq!(sent.task_id, "alpha.nvim/t1");
        assert_eq!(sent.area, "alpha.nvim");
        assert_eq!(
            (sent.mode.as_str(), sent.kind.as_str()),
            ("prefill", "handoff")
        );
        assert!(
            sent.markdown.contains("- [ ] it works"),
            "{}",
            sent.markdown
        );
        assert!(
            !sent.vault.contains('\\'),
            "the vault with forward slashes: {}",
            sent.vault
        );
        // The model the task recommends goes with it, as a hint.
        assert!(
            sent.markdown
                .contains("Recommended for this task: opus (a hint"),
            "{}",
            sent.markdown
        );
        // No classes in this hub: the area is unclassified, so it goes as private.
        assert!(sent.private);
    }
    // Refused before anything is sent: a credential is missing, a mode or kind ai-desktop does not take, a review of a
    // task that is not finished.
    assert_eq!(post(&r, route, body, false).await.0, 401);
    for bad in [
        r#"{"id":"alpha.nvim/t1","mode":"later","kind":"handoff"}"#,
        r#"{"id":"alpha.nvim/t1","mode":"run","kind":"anything"}"#,
        r#"{"id":"../t1","mode":"run","kind":"handoff"}"#,
        r#"{"id":"alpha.nvim/t1","mode":"run"}"#,
        r#"{"id":"alpha.nvim/t1","mode":"run","kind":"handoff","model":"x"}"#,
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }
    // A review is of a finished task: the engine reads it from the Backlog (`task` with `finished`); an id with no
    // finished file is not found, and nothing is sent.
    let review = r#"{"id":"alpha.nvim/t1","mode":"run","kind":"review-done"}"#;
    let (status, doc) = post(&r, route, review, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("not_found")),
        "{doc}"
    );
    assert_eq!(fake.jobs.lock().unwrap().len(), 1, "nothing more was sent");

    // The finished file goes, with its commits.
    let done_dir = r.vault.join("alpha.nvim/Backlog/FEATURES");
    std::fs::create_dir_all(&done_dir).unwrap();
    std::fs::write(
        done_dir.join("2026-11-01_t1.md"),
        "---\ntitle: Done one\nstatus: done\ncommits: [alpha.nvim@abc1234]\n---\n\n## Akzeptanz\n\n- [x] it works\n",
    )
    .unwrap();
    std::fs::write(
        r.vault.join(".fake-task-done-file"),
        "alpha.nvim/Backlog/FEATURES/2026-11-01_t1.md",
    )
    .unwrap();
    std::fs::write(
        r.vault.join(".fake-merge-task.json"),
        r#"{"task":{"id":"alpha.nvim/t1","area":"alpha.nvim","title":"Done one","status":"done","file":"alpha.nvim/Backlog/FEATURES/2026-11-01_t1.md"}}"#,
    )
    .unwrap();
    let (status, doc) = post(&r, route, review, true).await;
    assert_eq!(status, 201, "{doc}");
    {
        let jobs = fake.jobs.lock().unwrap();
        assert_eq!(
            (jobs[1].kind.as_str(), jobs[1].title.as_str()),
            ("review-done", "Done one")
        );
        assert!(
            jobs[1].markdown.contains("commits: [alpha.nvim@abc1234]"),
            "the finished file: {}",
            jobs[1].markdown
        );
    }
    // Another kind is asked of the open task (no `finished`): its status decides.
    let (status, doc) = post(
        &r,
        "/api/tasks/agent",
        r#"{"id":"alpha.nvim/t1","mode":"run","kind":"prepare-decision"}"#,
        true,
    )
    .await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("kind_unfit")),
        "the open task (status done by the merge) is no decision: {doc}"
    );
    std::fs::remove_file(r.vault.join(".fake-merge-task.json")).unwrap();
    std::fs::remove_file(r.vault.join(".fake-task-done-file")).unwrap();

    // A task file over 256 KiB is not sent.
    std::fs::write(
        r.vault.join("alpha.nvim/ROADMAP/tasks/t1.md"),
        "x".repeat(256 * 1024 + 1),
    )
    .unwrap();
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (413, Some("task_too_large")),
        "{doc}"
    );
    assert_eq!(fake.jobs.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn the_answer_of_a_review_comes_back_taken_apart_by_the_engine_and_never_whole() {
    let route = "/api/tasks/agent_result";
    let fake = intake(Err(Refusal::NotRunning));
    let r = rig_full(
        "agent-result",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    let body = r#"{"job":"0123456789abcdef","id":"alpha.nvim/t1","kind":"review-done"}"#;

    // While it runs: its status, nothing of the text.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef", "status": "running", "markdown": "the task", "output": "half"
    });
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(
        (status, doc["status"].as_str()),
        (200, Some("running")),
        "{doc}"
    );
    assert!(
        doc.get("output").is_none() && doc.get("markdown").is_none(),
        "{doc}"
    );

    // Done: the engine's sections and follow-up, not the model's whole answer.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef", "status": "done", "markdown": "the task",
        "output": "a review with a follow-up"
    });
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["status"], "done");
    assert_eq!(doc["sections"][0]["heading"], "## Prüfung", "{doc}");
    assert_eq!(doc["follow_up"]["title"], "Document it", "{doc}");
    assert!(
        doc.get("output").is_none() && doc.get("markdown").is_none(),
        "{doc}"
    );

    // A long answer: only its end goes to the engine (the block is the last thing in it), cut at a character.
    let long = format!("{}ü{}", "x".repeat(300 * 1024), "the end");
    *fake.doc.lock().unwrap() =
        serde_json::json!({ "id": "0123456789abcdef", "status": "done", "output": long });
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(status, 200, "{doc}");
    let text = doc["sections"][0]["text"].as_str().unwrap();
    assert!(
        text.len() <= 64 * 1024 && text.ends_with("the end"),
        "{}",
        text.len()
    );

    // An answer the engine refuses: its reason, nothing to adopt.
    *fake.doc.lock().unwrap() =
        serde_json::json!({ "id": "0123456789abcdef", "status": "done", "output": "broken" });
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(status, 400, "{doc}");
    assert!(doc.to_string().contains("no review block"), "{doc}");

    // A failed job: its status and error.
    *fake.doc.lock().unwrap() =
        serde_json::json!({ "id": "0123456789abcdef", "status": "failed", "error": "boom" });
    let (_, doc) = post(&r, route, body, true).await;
    assert_eq!(
        (doc["status"].as_str(), doc["error"].as_str()),
        (Some("failed"), Some("boom")),
        "{doc}"
    );

    // Refused before anything is asked: no session, a bad job, a kind that brings no answer back, a bad id.
    assert_eq!(post(&r, route, body, false).await.0, 401);
    for bad in [
        r#"{"job":"../x","id":"alpha.nvim/t1","kind":"review-done"}"#,
        r#"{"job":"0123456789abcdef","id":"alpha.nvim/t1","kind":"draft-task"}"#,
        r#"{"job":"0123456789abcdef","id":"../t1","kind":"review-done"}"#,
        r#"{"job":"0123456789abcdef","id":"alpha.nvim/t1"}"#,
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }
}

#[tokio::test]
async fn the_summary_of_a_hand_over_comes_back_checked_and_never_with_the_whole_output() {
    let route = "/api/tasks/agent_result";
    let fake = intake(Err(Refusal::NotRunning));
    let r = rig_full(
        "agent-summary",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    let body = r#"{"job":"0123456789abcdef","id":"alpha.nvim/t1","kind":"handoff"}"#;
    let markdown = "## Getan
- x

## Commits
repo@abc1234

## Prüfungen
CLEAN

## Offen
-
";

    // While it runs: its status only.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef", "status": "running", "output": "half"
    });
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(
        (status, doc["status"].as_str()),
        (200, Some("running")),
        "{doc}"
    );
    assert!(
        doc.get("summary").is_none() && doc.get("output").is_none(),
        "{doc}"
    );

    // Done with a summary: it passes, the output of the run does not.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef", "status": "done", "output": "the whole run",
        "summary": { "schema": "handoff-summary/1", "job_id": "0123456789abcdef",
                     "date": "2026-11-23", "markdown": markdown }
    });
    let (status, doc) = post(&r, route, body, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["summary"]["markdown"], markdown, "{doc}");
    assert_eq!(doc["summary"]["date"], "2026-11-23", "{doc}");
    assert!(
        doc.get("output").is_none() && doc.get("summary_error").is_none(),
        "{doc}"
    );

    // Done with a block ai-desktop refused: its reason, nothing to adopt.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef", "status": "done", "summary_error": "no summary block"
    });
    let (_, doc) = post(&r, route, body, true).await;
    assert_eq!(doc["summary_error"], "no summary block", "{doc}");
    assert!(doc.get("summary").is_none(), "{doc}");

    // A summary of another job (or one that breaks a rule the hub checks again) is no summary.
    *fake.doc.lock().unwrap() = serde_json::json!({
        "id": "0123456789abcdef", "status": "done",
        "summary": { "schema": "handoff-summary/1", "job_id": "ffffffffffffffff",
                     "date": "2026-11-23", "markdown": markdown }
    });
    let (_, doc) = post(&r, route, body, true).await;
    assert!(
        doc.get("summary").is_none() && doc["summary_error"].is_string(),
        "{doc}"
    );

    // A failed job: status and error, no summary.
    *fake.doc.lock().unwrap() =
        serde_json::json!({ "id": "0123456789abcdef", "status": "failed", "error": "boom" });
    let (_, doc) = post(&r, route, body, true).await;
    assert_eq!(
        (doc["status"].as_str(), doc["error"].as_str()),
        (Some("failed"), Some("boom")),
        "{doc}"
    );
}

#[tokio::test]
async fn a_refusal_of_ai_desktop_reaches_the_page_and_a_hub_without_an_intake_says_so() {
    let route = "/api/tasks/agent";
    let body = r#"{"id":"alpha.nvim/t1","mode":"run","kind":"handoff"}"#;
    for (name, refusal, status, code) in [
        (
            "agent-gone",
            Refusal::NotRunning,
            409,
            "ai_desktop_not_running",
        ),
        (
            "agent-refused",
            Refusal::Refused {
                status: 429,
                message: "more than 10 jobs in a minute".to_owned(),
            },
            502,
            "ai_desktop_refused",
        ),
        (
            "agent-other",
            Refusal::NotAiDesktop,
            502,
            "ai_desktop_mismatch",
        ),
    ] {
        let fake = intake(Err(refusal));
        let r = rig_full(
            name,
            false,
            None,
            None,
            None,
            None,
            None,
            Some(fake as Arc<dyn JobIntake>),
        )
        .await;
        let (got, doc) = post(&r, route, body, true).await;
        assert_eq!(
            (got, doc["error"]["code"].as_str()),
            (status, Some(code)),
            "{name}: {doc}"
        );
        let message = doc["error"]["message"].as_str().unwrap_or("");
        assert!(!message.is_empty(), "{name}: {doc}");
        if name == "agent-refused" {
            assert!(
                message.contains("429") && message.contains("10 jobs"),
                "{message}"
            );
        }
    }
    let none = rig("agent-none", false).await;
    let (status, doc) = post(&none, route, body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("agent_unavailable")),
        "{doc}"
    );
}

/// ai-desktop as some discovery sees it: the test says what is found.
struct FoundAi(Presence);

impl FamilyApps for FoundAi {
    fn ai_desktop(&self) -> Presence {
        self.0
    }
}

#[tokio::test]
async fn ai_desktop_is_reported_as_the_family_finds_it_and_only_with_a_session() {
    let route = "/api/tasks/ai_desktop";
    let found = Presence {
        installed: true,
        running: true,
        port: Some(47124),
    };
    let r = rig_full(
        "ai-found",
        false,
        None,
        None,
        None,
        None,
        Some(Arc::new(FoundAi(found))),
        None,
    )
    .await;
    let (status, doc) = get(&r, route).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        (doc["installed"].as_bool(), doc["running"].as_bool()),
        (Some(true), Some(true)),
        "{doc}"
    );
    assert_eq!(doc["port"], 47124, "{doc}");
    // Without a session the hub says nothing about the machine.
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let reply = patient::request(
        r.server.addr().port(),
        "GET",
        route,
        &[("Origin", origin.as_str())],
        "",
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 401, "{}", reply.body);

    // Until the discovery of appkit is wired, and in a hub without it: not found.
    for (name, family) in [
        (
            "ai-not-wired",
            Some(Arc::new(NotWired) as Arc<dyn FamilyApps>),
        ),
        ("ai-none", None),
    ] {
        let r = rig_full(name, false, None, None, None, None, family, None).await;
        let (status, doc) = get(&r, route).await;
        assert_eq!(status, 200, "{name}: {doc}");
        assert_eq!(
            doc,
            serde_json::json!({ "installed": false, "running": false, "port": null }),
            "{name}"
        );
    }
}

#[tokio::test]
async fn the_order_to_stay_is_the_key_of_the_settings_and_only_with_a_session() {
    let settings = Scratch::new("open-keep-running-settings");
    std::fs::write(settings.join("config.json"), r#"{"port":17615}"#).unwrap();
    let file = || std::fs::read_to_string(settings.join("config.json")).unwrap();
    let stay: Arc<dyn KeepRunning> = Arc::new(SettingsFile::new(settings.to_path_buf()));
    let r = rig_full(
        "keep-running",
        false,
        None,
        None,
        None,
        Some(stay),
        None,
        None,
    )
    .await;
    let route = "/api/tasks/keep_running";
    assert_eq!(get(&r, route).await.1["on"], false);
    let (status, doc) = post(&r, route, r#"{"on":true}"#, true).await;
    assert_eq!((status, doc["on"].as_bool()), (200, Some(true)), "{doc}");
    assert!(
        file().contains(r#""keep_running": true"#) || file().contains(r#""keep_running":true"#),
        "{}",
        file()
    );
    assert!(
        file().contains("17615"),
        "the rest of the settings stays: {}",
        file()
    );
    assert_eq!(get(&r, route).await.1["on"], true);
    let (status, doc) = post(&r, route, r#"{"on":false}"#, true).await;
    assert_eq!((status, doc["on"].as_bool()), (200, Some(false)), "{doc}");
    assert!(!file().contains("keep_running"), "{}", file());
    // Anything else is refused, and the credential comes first.
    for bad in [
        r#"{}"#,
        r#"{"on":"yes"}"#,
        r#"{"on":true,"dir":"x"}"#,
        "nonsense",
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }
    assert_eq!(post(&r, route, r#"{"on":true}"#, false).await.0, 401);
    assert!(
        !file().contains("keep_running"),
        "a refused request changed nothing"
    );

    // Settings that cannot be read: the page is told, the file is not written over.
    std::fs::write(settings.join("config.json"), "{ not json").unwrap();
    assert!(get(&r, route).await.1["on"].is_null());
    let (status, doc) = post(&r, route, r#"{"on":true}"#, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (502, Some("keep_running_failed"))
    );
    assert_eq!(file(), "{ not json");

    // A hub without settings offers no switch.
    let none = rig("keep-running-none", false).await;
    assert!(get(&none, route).await.1["on"].is_null());
    assert_eq!(post(&none, route, r#"{"on":true}"#, true).await.0, 404);
}

#[tokio::test]
async fn the_test_sheets_of_a_task_run_as_one_job_and_only_with_a_session() {
    let job = Arc::new(SheetRunJob::new(Arc::new(FakeSheets)));
    let r = rig_full("sheets", false, None, None, Some(job), None, None, None).await;
    let route = "/api/tasks/sheet_run";
    assert_eq!(get(&r, route).await.1["state"], "idle");
    let (status, doc) = post(&r, route, r#"{"id":"alpha.nvim/t1"}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    let over = job_over(&r).await;
    assert_eq!(over["state"], "done", "{over}");
    assert_eq!(over["code"], 1);
    assert_eq!(over["lines"][0], "sheet of alpha.nvim/t1: fail at step 2");

    // A name is all the page gives: not a path, not more fields, not without a session.
    for bad in [
        r#"{"id":"../x"}"#,
        r#"{"id":"a"}"#,
        "{}",
        r#"{"id":"a/b","sheet":"x"}"#,
    ] {
        assert_eq!(post(&r, route, bad, true).await.0, 400, "{bad}");
    }
    assert_eq!(
        post(&r, route, r#"{"id":"alpha.nvim/t1"}"#, false).await.0,
        401
    );

    // What could not start is told, and the next run may start.
    post(&r, route, r#"{"id":"alpha.nvim/refused"}"#, true).await;
    assert_eq!(job_over(&r).await["state"], "failed");

    // A hub without it says so.
    let none = rig("sheets-none", false).await;
    assert_eq!(
        post(&none, route, r#"{"id":"alpha.nvim/t1"}"#, true)
            .await
            .0,
        404
    );
}

#[tokio::test]
async fn the_folder_the_person_picks_is_answered_and_a_closed_dialog_says_so() {
    let r = rig_with("pick", true, Some("/home/me/my-vault")).await;
    let (status, doc) = post(&r, "/api/tasks/vault_pick", "{}", true).await;
    assert_eq!(
        (status, doc["path"].as_str()),
        (200, Some("/home/me/my-vault")),
        "{doc}"
    );
    assert_eq!(opened(&r), vec!["pick".to_owned()]);
    // The page names no folder, and the credential comes first.
    let (status, _) = post(&r, "/api/tasks/vault_pick", r#"{"path":"/etc"}"#, true).await;
    assert_eq!(status, 400);
    let (status, _) = post(&r, "/api/tasks/vault_pick", "{}", false).await;
    assert_eq!(status, 401);
    assert_eq!(opened(&r).len(), 1, "a refused request showed no dialog");
    // A dialog closed without a choice is an answer, not an error.
    let closed = rig_with("pick-closed", true, None).await;
    let (status, doc) = post(&closed, "/api/tasks/vault_pick", "{}", true).await;
    assert_eq!(status, 200, "{doc}");
    assert!(doc["path"].is_null(), "{doc}");
    let none = rig("pick-none", false).await;
    let (status, doc) = post(&none, "/api/tasks/vault_pick", "{}", true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (404, Some("open_unavailable"))
    );
}

#[tokio::test]
async fn a_new_vault_is_made_only_when_confirmed_and_never_over_something() {
    let r = rig("create", false).await;
    let target = r.vault.parent().unwrap().join("fresh");
    let body = |area: &str, extra: &str| {
        format!(
            r#"{{"path":{},"area":"{area}"{extra}}}"#,
            serde_json::to_string(&target.to_string_lossy()).unwrap()
        )
    };
    let route = "/api/tasks/vault_create";
    let (status, doc) = post(&r, route, &body("alpha.nvim", ""), true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (400, Some("not_confirmed"))
    );
    assert!(!target.exists());
    let (status, _) = post(&r, route, &body("alpha.nvim", r#","confirm":true"#), false).await;
    assert_eq!(status, 401);
    assert!(!target.exists());
    let (status, doc) = post(&r, route, &body("alpha.nvim", r#","confirm":true"#), true).await;
    assert_eq!(status, 200, "{doc}");
    assert!(target.join("alpha.nvim/ROADMAP/tasks").is_dir());
    // The same area again is the folder of the earlier try; another area would be merged into it, and is refused.
    let (status, doc) = post(&r, route, &body("beta.nvim", r#","confirm":true"#), true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (400, Some("not_empty"))
    );
    assert!(!target.join("beta.nvim").exists());
    let (status, _) = post(&r, route, &body("alpha.nvim", r#","confirm":true"#), true).await;
    assert_eq!(status, 200, "the folder of the earlier try is taken again");
    let bad = r#"{"path":"relative/v","area":"a","confirm":true}"#;
    let (status, doc) = post(&r, route, bad, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (400, Some("bad_path"))
    );
}

#[tokio::test]
async fn a_snapshot_of_a_checkout_is_read_and_a_name_that_climbs_is_refused() {
    let r = rig("snap", false).await;
    let (status, doc) = get(
        &r,
        "/api/tasks/sheet_snap?name=ui.nvim/TESTS/__snapshots__/sheets/a.sheet/float.80x24.snap",
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["text"],
        "row one
row two
"
    );
    for name in [
        "../secret.snap",
        "ui.nvim/TESTS/__snapshots__/../../../secret.snap",
        "ui.nvim/TESTS/__snapshots__/sheets/a.sheet/none.snap",
    ] {
        let (status, doc) = get(&r, &format!("/api/tasks/sheet_snap?name={name}")).await;
        assert_eq!(status, 404, "{name}: {doc}");
        assert!(doc.get("text").is_none(), "{name}: {doc}");
    }
}

#[tokio::test]
async fn an_intent_is_checked_before_it_is_parsed_and_the_engine_says_what_it_would_do() {
    let r = rig("intent", false).await;
    let route = "/api/tasks/intent";
    let wrap = |intent: &str| serde_json::json!({ "text": intent }).to_string();
    let new = r#"{"schema":"wkd-intent/1","action":"tasks.new","mode":"form","source":{"app":"testing"},"finding":{"fp":"0123456789abcdef","area":"alpha.nvim","title":"parse_spec: an empty line ends the list"},"target":null}"#;

    // A dry run: what would be created, and nothing was.
    let (status, doc) = post(&r, route, &wrap(new), true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["kind"], "tasks.intent");
    assert_eq!(doc["outcome"], "would_create");
    assert_eq!(doc["area"], "alpha.nvim");
    assert_eq!(doc["title"], "parse_spec: an empty line ends the list");
    // The finding is known to the vault already: the task that holds it.
    std::fs::write(r.vault.join(".fake-finding"), "0123456789abcdef").unwrap();
    let (status, doc) = post(&r, route, &wrap(new), true).await;
    assert_eq!(
        (status, doc["outcome"].as_str()),
        (200, Some("exists")),
        "{doc}"
    );
    assert_eq!(doc["id"], "alpha.nvim/t1");

    // tasks.show: a task that is there, and one that is not.
    let show = |id: &str| {
        wrap(&format!(
            r#"{{"schema":"wkd-intent/1","action":"tasks.show","mode":"form","source":{{"app":"testing"}},"finding":null,"target":{{"id":"{id}"}}}}"#
        ))
    };
    let (_, doc) = post(&r, route, &show("alpha.nvim/t1"), true).await;
    assert_eq!(doc["outcome"], "shown", "{doc}");
    let (_, doc) = post(&r, route, &show("alpha.nvim/gone"), true).await;
    assert_eq!(doc["outcome"], "not_found", "{doc}");

    // An action of another app is the engine's refusal, with its words.
    let foreign = new.replace("tasks.new", "rules.new");
    let (status, doc) = post(&r, route, &wrap(&foreign), true).await;
    assert_eq!(status, 400, "{doc}");
    assert_eq!(doc["error"]["code"], "invalid_argument");
    assert!(
        doc["error"]["message"]
            .as_str()
            .unwrap()
            .contains("rules.new"),
        "{doc}"
    );

    // Too large is refused before it is parsed (the text is no JSON at all), and so is what is no object.
    let big = "x".repeat(64 * 1024 + 1);
    let (status, doc) = post(&r, route, &wrap(&big), true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (400, Some("intent_too_large")),
        "{doc}"
    );
    for bad in ["", "not json", "[1,2]", "\"text\"", "7"] {
        let (status, doc) = post(&r, route, &wrap(bad), true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (400, Some("bad_intent")),
            "{bad}: {doc}"
        );
    }
    // The page cannot say yes for the person, name a vault or send the intent as an object.
    for bad in [
        format!(r#"{{"text":{},"yes":true}}"#, serde_json::json!(new)),
        format!(r#"{{"intent":{new}}}"#),
        r#"{"text":7}"#.to_owned(),
        "{}".to_owned(),
    ] {
        assert_eq!(post(&r, route, &bad, true).await.0, 400, "{bad}");
    }
    assert_eq!(post(&r, route, &wrap(new), false).await.0, 401);
}

#[tokio::test]
async fn the_page_gets_a_ticket_for_the_dashboard_of_ai_desktop_only_when_signed_in() {
    let fake = intake(Err(Refusal::NotRunning));
    let r = rig_full(
        "agent-ticket",
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(&fake) as Arc<dyn JobIntake>),
    )
    .await;
    *fake.ticket.lock().unwrap() = Ok(Some("0a1b2c3d".to_owned()));
    assert_eq!(
        post(&r, "/api/tasks/agent_ticket", "{}", false).await.0,
        401
    );
    let (status, doc) = post(&r, "/api/tasks/agent_ticket", "{}", true).await;
    assert_eq!(
        (status, doc["ticket"].as_str()),
        (200, Some("0a1b2c3d")),
        "{doc}"
    );
    // An ai-desktop without the route: `null`, and the page opens the address as it is.
    *fake.ticket.lock().unwrap() = Ok(None);
    let (status, doc) = post(&r, "/api/tasks/agent_ticket", "{}", true).await;
    assert_eq!((status, doc["ticket"].is_null()), (200, true), "{doc}");
    // Not running or refused: no ticket either, and no error status for the page to complain about.
    for refusal in [
        Refusal::NotRunning,
        Refusal::Refused {
            status: 403,
            message: "jobs are switched off".to_owned(),
        },
    ] {
        *fake.ticket.lock().unwrap() = Err(refusal);
        let (status, doc) = post(&r, "/api/tasks/agent_ticket", "{}", true).await;
        assert_eq!((status, doc["ticket"].is_null()), (200, true), "{doc}");
    }
}

/// A hub whose task `alpha.nvim/t1` names files of the repo of its area, and that repo with git in it.
async fn code_rig(name: &str, fake: &Arc<FakeIntake>) -> Rig {
    let r = rig_full(
        name,
        false,
        None,
        None,
        None,
        None,
        None,
        Some(Arc::clone(fake) as Arc<dyn JobIntake>),
    )
    .await;
    let repo = r._base.join("repos/alpha.nvim");
    std::fs::create_dir_all(repo.join("lua")).unwrap();
    for (file, text) in [
        ("lua/a.lua", "return { a = 1 }\n"),
        ("lua/b.lua", "return { b = 2 }\n"),
        (".env", "KEY=1\n"),
    ] {
        std::fs::write(repo.join(file), text).unwrap();
    }
    crate::vault_sync::git(&repo, &["init", "--quiet"]);
    crate::vault_sync::git(&repo, &["add", "--force", "."]);
    // In the folder, not in git.
    std::fs::write(repo.join("lua/new.lua"), "return {}\n").unwrap();
    std::fs::write(
        r.vault.join(".fake-task-refs"),
        "lua/a.lua:1\nlua/b.lua\n.env\nlua/new.lua\nlua/none.lua\nbeta.nvim/other\n",
    )
    .unwrap();
    r
}

fn code_job(status: &str) -> JobAnswer {
    JobAnswer {
        job_id: "3f9c0a1b2c3d4e5f".to_owned(),
        status: status.to_owned(),
        private: true,
        note: None,
        port: 47123,
    }
}

/// The body of `agent_code` for `lua/a.lua` as the hub lists it now.
async fn choose_a(r: &Rig, model: &str) -> String {
    let (status, doc) = post(
        r,
        "/api/tasks/agent_files",
        r#"{"id":"alpha.nvim/t1"}"#,
        true,
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    let sha = doc["files"][0]["sha256"].as_str().unwrap().to_owned();
    serde_json::json!({
        "id": "alpha.nvim/t1", "model": model,
        "files": [{ "repo": "alpha.nvim", "file": "lua/a.lua", "sha256": sha }],
    })
    .to_string()
}

#[tokio::test]
async fn the_files_a_task_names_are_listed_with_what_may_go_to_a_local_model() {
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-files", &fake).await;
    let body = r#"{"id":"alpha.nvim/t1"}"#;
    let (status, doc) = post(&r, "/api/tasks/agent_files", body, true).await;
    assert_eq!(status, 200, "{doc}");
    let seen: Vec<(&str, &str)> = doc["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| {
            (
                f["file"].as_str().unwrap(),
                f["why"].as_str().unwrap_or("ok"),
            )
        })
        .collect();
    assert_eq!(
        seen,
        [
            ("lua/a.lua", "ok"),
            ("lua/b.lua", "ok"),
            (".env", "denied"),
            ("lua/new.lua", "untracked"),
        ],
        "{doc}"
    );
    assert_eq!(doc["models"][0]["id"], "qwen3:8b", "{doc}");
    // Neither a path of this machine nor a text of a file.
    let text = doc.to_string();
    assert!(!text.contains("return {"), "{text}");
    assert!(
        !text.contains(&*r._base.file_name().unwrap().to_string_lossy()),
        "{text}"
    );
    assert!(fake.jobs.lock().unwrap().is_empty(), "nothing was sent");
    // Only with a session, only the id.
    for route in [
        "agent_files",
        "agent_code",
        "agent_code_result",
        "agent_code_drop",
    ] {
        let route = format!("/api/tasks/{route}");
        assert_eq!(post(&r, &route, body, false).await.0, 401, "{route}");
    }
    let more = r#"{"id":"alpha.nvim/t1","files":[]}"#;
    assert_eq!(post(&r, "/api/tasks/agent_files", more, true).await.0, 400);
    // ai-desktop is not there: the files are said all the same, and why there is no model.
    *fake.models.lock().unwrap() = Err(Refusal::NotRunning);
    let (status, doc) = post(&r, "/api/tasks/agent_files", body, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["models_error"], "ai-desktop is not running", "{doc}");
}

#[tokio::test]
async fn chosen_files_go_to_the_named_local_model_and_the_job_is_put_away_with_its_answer() {
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-send", &fake).await;
    std::fs::write(r.vault.join(".fake-task-model"), "opus").unwrap();
    let body = choose_a(&r, "qwen3:8b").await;
    let (status, doc) = post(&r, "/api/tasks/agent_code", &body, true).await;
    assert_eq!(status, 201, "{doc}");
    {
        let jobs = fake.jobs.lock().unwrap();
        assert_eq!(jobs.len(), 1);
        let job = &jobs[0];
        assert_eq!(job.model.as_deref(), Some("qwen3:8b"));
        assert_eq!(
            (job.mode.as_str(), job.kind.as_str(), job.private),
            ("run", "handoff", true)
        );
        assert!(
            job.markdown.contains("Recommended for this task: opus"),
            "{}",
            job.markdown
        );
        assert!(
            job.markdown.contains("return { a = 1 }"),
            "{}",
            job.markdown
        );
        assert!(
            !job.markdown.contains("return { b = 2 }") && !job.markdown.contains("KEY=1"),
            "only what was chosen: {}",
            job.markdown
        );
    }
    let job = r#"{"job":"3f9c0a1b2c3d4e5f"}"#;
    let result = "/api/tasks/agent_code_result";
    *fake.doc.lock().unwrap() = serde_json::json!({ "status": "running", "output": "half", "markdown": "return { a = 1 }" });
    let (status, doc) = post(&r, result, job, true).await;
    assert_eq!(
        (status, doc),
        (200, serde_json::json!({ "status": "running" }))
    );
    assert!(fake.dropped.lock().unwrap().is_empty());
    *fake.doc.lock().unwrap() = serde_json::json!({ "status": "done", "output": "<b>Look</b>\u{202e} at a.", "markdown": "x" });
    let (status, doc) = post(&r, result, job, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc,
        serde_json::json!({ "status": "done", "answer": "<b>Look</b> at a.", "cut": false, "left": false })
    );
    assert_eq!(*fake.dropped.lock().unwrap(), ["3f9c0a1b2c3d4e5f"]);
    // The answer was given once; the job is none of this hub any more.
    assert_eq!(post(&r, result, job, true).await.0, 404);
}

#[tokio::test]
async fn text_of_a_repo_goes_to_no_model_but_a_local_one() {
    let route = "/api/tasks/agent_code";
    // A model ai-desktop does not list as local: nothing is sent at all.
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-cloud", &fake).await;
    let body = choose_a(&r, "claude-code").await;
    let (status, doc) = post(&r, route, &body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("model_not_local")),
        "{doc}"
    );
    assert!(fake.jobs.lock().unwrap().is_empty());

    // ai-desktop holds the job after all (its Ollama is on another machine): it is put away, never confirmed.
    for (name, held, code) in [
        ("code-held", "needs_confirmation", "model_not_local"),
        ("code-busy", "prefilled", "agent_busy"),
    ] {
        let fake = intake(Ok(code_job(held)));
        let r = code_rig(name, &fake).await;
        let body = choose_a(&r, "qwen3:8b").await;
        let (status, doc) = post(&r, route, &body, true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (409, Some(code)),
            "{doc}"
        );
        assert_eq!(
            *fake.dropped.lock().unwrap(),
            ["3f9c0a1b2c3d4e5f"],
            "{held}"
        );
        assert!(fake.confirmed.lock().unwrap().is_empty(), "{held}");
        // No route of the hub reads or runs it.
        let job = r#"{"job":"3f9c0a1b2c3d4e5f"}"#;
        assert_eq!(
            post(&r, "/api/tasks/agent_code_result", job, true).await.0,
            404
        );
        *fake.doc.lock().unwrap() = serde_json::json!({
            "source": "tasks-desktop", "kind": "handoff", "status": "needs_confirmation",
        });
        assert_eq!(post(&r, "/api/tasks/draft_confirm", job, true).await.0, 409);
        assert!(fake.confirmed.lock().unwrap().is_empty(), "{held}");
    }
}

#[tokio::test]
async fn a_file_that_changed_since_it_was_shown_or_may_not_go_stops_the_hand_over() {
    let route = "/api/tasks/agent_code";
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-changed", &fake).await;
    let body = choose_a(&r, "qwen3:8b").await;
    let file = r._base.join("repos/alpha.nvim/lua/a.lua");
    std::fs::write(&file, "return { a = 9 }\n").unwrap();
    let (status, doc) = post(&r, route, &body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("file_changed")),
        "{doc}"
    );
    // Chosen, then a password came in: the file is refused, whatever digest the page names.
    let secret = format!("password = \"{}\"\n", "Tr0ub4dor&3xyz");
    std::fs::write(&file, secret).unwrap();
    let ask =
        |files: &str| format!(r#"{{"id":"alpha.nvim/t1","model":"qwen3:8b","files":{files}}}"#);
    for files in [
        r#"[{"repo":"alpha.nvim","file":"lua/a.lua","sha256":"sha256:0"}]"#,
        r#"[{"repo":"alpha.nvim","file":".env","sha256":"sha256:0"}]"#,
        r#"[{"repo":"alpha.nvim","file":"lua/new.lua","sha256":"sha256:0"}]"#,
        // Not named by the task.
        r#"[{"repo":"ui.nvim","file":"TESTS/__snapshots__/sheets/a.sheet/float.80x24.snap","sha256":"sha256:0"}]"#,
        r#"[{"repo":"..","file":"outside.md","sha256":"sha256:0"}]"#,
    ] {
        let (status, doc) = post(&r, route, &ask(files), true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (409, Some("file_refused")),
            "{files}: {doc}"
        );
    }
    // As many files as are offered, with long names, are judged and not cut off by the size of a small request.
    let twelve: Vec<String> = (0..12)
        .map(|n| {
            let (file, sha) = (format!("{}{n:02}.lua", "long/".repeat(60)), "0".repeat(64));
            format!(r#"{{"repo":"alpha.nvim","file":"{file}","sha256":"sha256:{sha}"}}"#)
        })
        .collect();
    let (status, doc) = post(&r, route, &ask(&format!("[{}]", twelve.join(","))), true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("file_refused")),
        "{doc}"
    );
    for files in ["[]", "{}", r#"[{"repo":"alpha.nvim"}]"#] {
        assert_eq!(post(&r, route, &ask(files), true).await.0, 400, "{files}");
    }
    assert!(fake.jobs.lock().unwrap().is_empty(), "nothing was sent");
}

#[tokio::test]
async fn nothing_of_a_repo_of_the_work_goes_to_any_model() {
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-work", &fake).await;
    // One by its folder, one a clone under another name, one a clone of something else.
    for (repo, url) in [
        ("Some-Tricentis", "https://example.invalid/me/x.git"),
        (
            "plain-name",
            "https://example.invalid/me/Tricentis-Vault.git",
        ),
        ("beta-tools", "https://example.invalid/me/beta-tools.git"),
    ] {
        let dir = r._base.join("repos").join(repo);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("a.md"), "text\n").unwrap();
        crate::vault_sync::git(&dir, &["init", "--quiet"]);
        crate::vault_sync::git(&dir, &["remote", "add", "server", url]);
        crate::vault_sync::git(&dir, &["add", "."]);
    }
    std::fs::write(
        r.vault.join(".fake-task-refs"),
        "Some-Tricentis/a.md\nplain-name/a.md\nof-the-work/a.md\nbeta-tools/a.md\n",
    )
    .unwrap();
    // A worktree of the first under another name: its repository is the one of the work.
    let first = r._base.join("repos/Some-Tricentis");
    crate::vault_sync::git(&first, &["remote", "remove", "server"]);
    crate::vault_sync::git(
        &first,
        &[
            "-c",
            "user.name=t",
            "-c",
            "user.email=t@example.invalid",
            "commit",
            "--quiet",
            "-m",
            "a",
        ],
    );
    crate::vault_sync::git(
        &first,
        &["worktree", "add", "--quiet", "--detach", "../of-the-work"],
    );
    let ask = r#"{"id":"alpha.nvim/t1"}"#;
    let (status, doc) = post(&r, "/api/tasks/agent_files", ask, true).await;
    assert_eq!(status, 200, "{doc}");
    let whys: Vec<&str> = doc["files"]
        .as_array()
        .unwrap()
        .iter()
        .map(|f| f["why"].as_str().unwrap_or("ok"))
        .collect();
    assert_eq!(whys, ["work", "work", "work", "ok"], "{doc}");
    let sha = doc["files"][3]["sha256"].as_str().unwrap();
    for repo in ["Some-Tricentis", "plain-name", "of-the-work"] {
        let body = format!(
            r#"{{"id":"alpha.nvim/t1","model":"qwen3:8b","files":[{{"repo":"{repo}","file":"a.md","sha256":"{sha}"}}]}}"#
        );
        let (status, doc) = post(&r, "/api/tasks/agent_code", &body, true).await;
        assert_eq!(
            (status, doc["error"]["code"].as_str()),
            (409, Some("file_refused")),
            "{repo}: {doc}"
        );
    }
    assert!(fake.jobs.lock().unwrap().is_empty(), "nothing was sent");
}

#[tokio::test]
async fn a_task_of_a_vault_of_the_work_goes_to_no_model_with_any_file() {
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-work-vault", &fake).await;
    // Chosen while the vault was none of the work, to have a body that would go.
    let body = choose_a(&r, "qwen3:8b").await;
    crate::vault_sync::git(&r.vault, &["init", "--quiet"]);
    crate::vault_sync::git(
        &r.vault,
        &[
            "remote",
            "add",
            "server",
            "https://example.invalid/Tricentis-Vault/.git",
        ],
    );
    let ask = r#"{"id":"alpha.nvim/t1"}"#;
    let (status, doc) = post(&r, "/api/tasks/agent_files", ask, true).await;
    assert_eq!(status, 200, "{doc}");
    let files = doc["files"].as_array().unwrap();
    assert!(!files.is_empty(), "{doc}");
    assert!(files.iter().all(|f| f["why"] == "work"), "{doc}");
    let (status, doc) = post(&r, "/api/tasks/agent_code", &body, true).await;
    assert_eq!(
        (status, doc["error"]["code"].as_str()),
        (409, Some("file_refused")),
        "{doc}"
    );
    assert!(fake.jobs.lock().unwrap().is_empty(), "nothing was sent");
}

#[tokio::test]
async fn a_job_with_text_of_a_repo_is_put_away_when_the_person_closes_it() {
    let fake = intake(Ok(code_job("running")));
    let r = code_rig("code-drop", &fake).await;
    let drop = "/api/tasks/agent_code_drop";
    let job = r#"{"job":"3f9c0a1b2c3d4e5f"}"#;
    assert_eq!(post(&r, drop, job, true).await.0, 404, "not sent by it");
    let body = choose_a(&r, "qwen3:8b").await;
    assert_eq!(post(&r, "/api/tasks/agent_code", &body, true).await.0, 201);
    assert_eq!(post(&r, drop, job, true).await.0, 200);
    assert_eq!(*fake.dropped.lock().unwrap(), ["3f9c0a1b2c3d4e5f"]);
    assert_eq!(post(&r, drop, job, true).await.0, 404);
}

/// A link of a learning point opens the PDF it names, below a folder the person entered and nowhere else; the page
/// names the point and the number of the link, never the file.
#[tokio::test]
async fn a_link_of_a_learning_point_opens_its_pdf_below_an_entered_folder() {
    const READING: &str = "/api/tasks/reading";
    const OPEN: &str = "/api/tasks/open_link";
    let r = rig("reading", true).await;
    let base = r.vault.parent().unwrap().to_path_buf();
    let books = base.join("books");
    std::fs::create_dir(&books).unwrap();
    std::fs::write(books.join("a b.pdf"), "x").unwrap();
    std::fs::write(base.join("other.pdf"), "x").unwrap();
    std::fs::write(books.join("run.exe"), "x").unwrap();
    // The file is alpha.nvim/ROADMAP/tasks/t1.md: four folders up is the one beside the vault.
    let nodes = json!([{ "index": 2, "label": "Read [a](../../../../books/a%20b.pdf#page=7), [b](../../../../other.pdf), \
        [c](../../../../books/run.exe), [d](../../../../books/gone.pdf) or [web](https://x.org)" }]);
    let file = "alpha.nvim/ROADMAP/tasks/t1.md";
    let path = json!({ "nodes": nodes, "path": { "id": "alpha.nvim/p", "file": file, "etag": "sha256:1" } });
    std::fs::write(r.vault.join(".fake-merge-path.json"), path.to_string()).unwrap();
    let tree = json!({ "nodes": nodes, "etag": "sha256:2" });
    std::fs::write(r.vault.join(".fake-merge-task_tree.json"), tree.to_string()).unwrap();
    let body = |kind: &str, link: u64, etag: &str| {
        json!({ "kind": kind, "id": "alpha.nvim/t1", "point": 2, "link": link, "etag": etag })
            .to_string()
    };
    let code = |doc: &Value| doc["error"]["code"].as_str().unwrap_or("").to_owned();

    // By default no folder is entered, and nothing opens.
    let (status, doc) = get(&r, READING).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        (&doc["folders"], &doc["viewer"]),
        (&json!([]), &json!("system"))
    );
    assert_eq!(doc["viewers"], json!(["system"]), "SumatraPDF is not there");
    let (status, doc) = post(&r, OPEN, &body("path", 0, "sha256:1"), true).await;
    assert_eq!((status, code(&doc).as_str()), (409, "no_reading_folder"));

    // A folder that is not there is refused by its number; the credential comes first.
    let gone = json!({ "folders": [books, base.join("no")], "viewer": "system" }).to_string();
    let (status, doc) = post(&r, READING, &gone, true).await;
    assert_eq!((status, code(&doc).as_str()), (400, "bad_folder"));
    assert_eq!(doc["error"]["folder"], 1);
    let wanted = json!({ "folders": [books], "viewer": "sumatra" }).to_string();
    assert_eq!(post(&r, READING, &wanted, false).await.0, 401);
    assert_eq!(get(&r, READING).await.1["folders"], json!([]));
    let (status, doc) = post(&r, READING, &wanted, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["folders"][0]["there"], true);
    assert_eq!(doc["viewer"], "sumatra");

    // The chosen viewer is not on this machine: the system's opens the file, and the answer says so.
    let real = tasks_hub::editor::strip_verbatim(books.join("a b.pdf").canonicalize().unwrap());
    let line = format!("pdf {}", real.display());
    for (kind, etag) in [("path", "sha256:1"), ("task", "sha256:2")] {
        let (status, doc) = post(&r, OPEN, &body(kind, 0, etag), true).await;
        assert_eq!(status, 200, "{kind}: {doc}");
        assert_eq!(
            doc,
            json!({ "ok": true, "viewer": "system", "instead": true, "page": 7, "at_page": false })
        );
    }
    assert_eq!(opened(&r), [line.clone(), line.clone()]);

    // Outside the folder, another kind of file, a file that is gone, an address, no such link, another state of the file.
    for (link, etag, want) in [
        (1, "sha256:1", (400, "open_refused")),
        (2, "sha256:1", (400, "open_refused")),
        (3, "sha256:1", (400, "open_refused")),
        (4, "sha256:1", (404, "no_link")),
        (5, "sha256:1", (404, "no_link")),
        (0, "sha256:9", (409, "link_changed")),
    ] {
        let (status, doc) = post(&r, OPEN, &body("path", link, etag), true).await;
        assert_eq!((status, code(&doc).as_str()), want, "link {link}: {doc}");
        assert!(!doc.to_string().contains("books"), "no path in an answer");
    }
    // A file named by the page is no request at all.
    for bad in [
        r#"{"kind":"path","id":"alpha.nvim/t1","point":2,"link":0,"etag":"sha256:1","file":"x.pdf"}"#,
        r#"{"kind":"plan","id":"alpha.nvim/t1","point":2,"link":0,"etag":"sha256:1"}"#,
        r#"{"kind":"path","id":"../x","point":2,"link":0,"etag":"sha256:1"}"#,
        r#"{"kind":"path","id":"alpha.nvim/t1","point":"2","link":0,"etag":"sha256:1"}"#,
        r#"{"kind":"path","id":"alpha.nvim/t1","point":2,"link":-1,"etag":"sha256:1"}"#,
        r#"{"kind":"path","id":"alpha.nvim/t1","point":2,"link":0}"#,
    ] {
        assert_eq!(post(&r, OPEN, bad, true).await.0, 400, "{bad}");
    }
    assert_eq!(
        post(&r, OPEN, &body("path", 0, "sha256:1"), false).await.0,
        401
    );
    assert_eq!(opened(&r).len(), 2, "what is refused opens nothing");

    // A hub without an opener has no reading places.
    let none = rig("reading-none", false).await;
    assert_eq!(get(&none, READING).await.0, 404);
    assert_eq!(
        post(&none, OPEN, &body("path", 0, "sha256:1"), true)
            .await
            .0,
        404
    );
}

/// A file in the folder of a sync service: the page lists the folder, resolves the references of a task, shows the
/// folder of one and takes a copy; it names a service and a path, never a path of the machine.
#[tokio::test]
async fn a_file_of_a_sync_service_is_listed_resolved_shown_and_copied() {
    let r = rig("cloud", true).await;
    let base = r.vault.parent().unwrap().to_path_buf();
    let code = |doc: &Value| doc["error"]["code"].as_str().unwrap_or("").to_owned();
    let (status, doc) = get(&r, "/api/tasks/cloud").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc, json!({ "roots": [], "copy_max_mb": 5, "max": 16 }));

    let dropbox = base.join("home/Dropbox");
    std::fs::create_dir_all(dropbox.join("plans")).unwrap();
    std::fs::write(dropbox.join("plans/a.txt"), "hello").unwrap();
    let doc = get(&r, "/api/tasks/cloud").await.1;
    assert_eq!(doc["roots"][0]["service"], "dropbox");
    assert_eq!(doc["roots"][0]["own"], false);

    let list = |path: &str| json!({ "service": "dropbox", "path": path }).to_string();
    let (status, doc) = post(&r, "/api/tasks/cloud_list", &list("plans"), true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc,
        json!({ "entries": [{ "name": "a.txt", "state": "file", "size": 5 }], "more": false })
    );
    let (status, doc) = post(&r, "/api/tasks/cloud_list", &list("no"), true).await;
    assert_eq!((status, code(&doc).as_str()), (404, "no_folder"));
    for bad in ["..", "plans/../..", "/etc", "C:/x"] {
        let (status, doc) = post(&r, "/api/tasks/cloud_list", &list(bad), true).await;
        assert_eq!((status, code(&doc).as_str()), (400, "bad_path"), "{bad}");
    }

    let refs = ["dropbox:plans/a.txt", "dropbox:gone", "onedrive:x"];
    let task = json!({ "task": { "id": "alpha.nvim/t1", "cloud_refs": refs } });
    std::fs::write(r.vault.join(".fake-merge-task.json"), task.to_string()).unwrap();
    let (status, doc) = get(&r, "/api/tasks/cloud_refs?id=alpha.nvim/t1").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        doc["refs"],
        json!([
            { "name": refs[0], "state": "file", "size": 5 },
            { "name": refs[1], "state": "missing" },
            { "name": refs[2], "state": "no_service" },
        ])
    );

    let open = |of: &str| json!({ "id": "alpha.nvim/t1", "ref": of }).to_string();
    let (status, doc) = post(&r, "/api/tasks/cloud_open", &open(refs[0]), true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(opened(&r).len(), 1, "{:?}", opened(&r));
    assert!(opened(&r)[0].replace('\\', "/").ends_with("Dropbox/plans"));
    // Not here; one the task does not name.
    for (of, want) in [
        (refs[1], "not_here"),
        (refs[2], "not_here"),
        ("dropbox:plans", "not_found"),
    ] {
        let (status, doc) = post(&r, "/api/tasks/cloud_open", &open(of), true).await;
        assert_eq!((status, code(&doc).as_str()), (404, want), "{of}");
        assert!(!doc.to_string().contains("home"), "no path in an answer");
    }
    assert_eq!(opened(&r).len(), 1, "what is refused opens nothing");

    let copy = |of: &str| json!({ "ref": of }).to_string();
    assert_eq!(
        post(&r, "/api/tasks/cloud_copy", &copy(refs[0]), true)
            .await
            .0,
        200
    );
    let (status, doc) = post(&r, "/api/tasks/cloud_copy", &copy("dropbox:plans"), true).await;
    assert_eq!((status, code(&doc).as_str()), (404, "not_here"));
    assert_eq!(
        post(&r, "/api/tasks/cloud_copy", &copy(refs[0]), false)
            .await
            .0,
        401
    );

    // The page names no folder: a request that does is none, and the dialog of the system gives it.
    for bad in [
        json!({ "roots": { "nextcloud": base } }),
        json!({ "pick": "Next cloud" }),
        json!({ "copy_max_mb": 201 }),
        json!({ "copy_max_mb": 9, "remove": "dropbox" }),
        json!({}),
    ] {
        let status = post(&r, "/api/tasks/cloud", &bad.to_string(), true).await.0;
        assert_eq!(status, 400, "{bad}");
    }
    let (status, doc) = post(&r, "/api/tasks/cloud", r#"{"copy_max_mb":9}"#, true).await;
    assert_eq!((status, &doc["copy_max_mb"]), (200, &json!(9)), "{doc}");
}

/// The folder of a service is the one the person chose in the dialog of the system; a dialog that was closed changes
/// nothing.
#[tokio::test]
async fn the_folder_of_a_service_comes_from_the_folder_dialog() {
    const CLOUD: &str = "/api/tasks/cloud";
    let own = hub_testkit::scratch::Scratch::new("cloud-own");
    let folder = own.to_string_lossy().into_owned();
    let r = rig_with("cloud-pick", true, Some(&folder)).await;
    let (status, doc) = post(&r, CLOUD, r#"{"pick":"nextcloud"}"#, true).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["roots"][0]["service"], "nextcloud");
    assert_eq!(doc["roots"][0]["own"], true);
    let (_, doc) = post(&r, CLOUD, r#"{"remove":"nextcloud"}"#, true).await;
    assert_eq!(doc["roots"], json!([]));
    let closed = rig_with("cloud-closed", true, None).await;
    let (status, doc) = post(&closed, CLOUD, r#"{"pick":"nextcloud"}"#, true).await;
    assert_eq!((status, &doc["roots"]), (200, &json!([])), "{doc}");
}

/// A conflict copy of a sync service is no task, so it has no id: it is opened by the file the last check named in a
/// `sync-conflict` finding, and by no other name.
#[tokio::test]
async fn a_conflict_copy_the_check_named_is_opened_and_no_other_file() {
    let r = rig("copy", true).await;
    let tasks = r.vault.join("alpha.nvim/ROADMAP/tasks");
    for name in ["t1 (conflicted copy).md", "other.md"] {
        std::fs::write(tasks.join(name), "x").unwrap();
    }
    let copy = "alpha.nvim/ROADMAP/tasks/t1 (conflicted copy).md";
    let ask = |file: &str| json!({ "file": file }).to_string();
    // Before any check there is nothing to open.
    let (status, doc) = post(&r, "/api/tasks/check_open", &ask(copy), true).await;
    assert_eq!(status, 404, "{doc}");
    let findings = json!({ "findings": [
        { "code": "sync-conflict", "severity": "error", "file": copy },
        { "code": "slug", "severity": "warn", "file": "alpha.nvim/ROADMAP/tasks/other.md" },
        { "code": "sync-conflict", "severity": "error", "file": "../outside.md" },
    ] });
    std::fs::write(r.vault.join(".fake-merge-check.json"), findings.to_string()).unwrap();
    let (status, doc) = post(&r, "/api/tasks/check", "{}", true).await;
    assert_eq!(status, 200, "{doc}");
    for _ in 0..200 {
        if get(&r, "/api/tasks/check").await.1["job"]["state"] != "running" {
            break;
        }
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
    for (file, want) in [
        ("alpha.nvim/ROADMAP/tasks/other.md", "no_finding"),
        ("alpha.nvim/ROADMAP/tasks/t1.md", "no_finding"),
        // Named by the engine, but not a file inside the vault.
        ("../outside.md", "open_refused"),
    ] {
        let (_, doc) = post(&r, "/api/tasks/check_open", &ask(file), true).await;
        assert_eq!(doc["error"]["code"].as_str(), Some(want), "{file}: {doc}");
    }
    assert!(opened(&r).is_empty(), "{:?}", opened(&r));
    let (status, doc) = post(&r, "/api/tasks/check_open", &ask(copy), true).await;
    assert_eq!(status, 200, "{doc}");
    let seen = opened(&r);
    assert_eq!(seen.len(), 1, "{seen:?}");
    assert!(seen[0].ends_with("t1 (conflicted copy).md"), "{seen:?}");
}
