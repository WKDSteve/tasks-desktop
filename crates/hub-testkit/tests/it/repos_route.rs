//! The routes of the repo tiles over a real hub: the document, a group and a tile, the image of a tile with its policy,
//! the folders that are refused (never named in the answer), and a save on a state that is gone.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::editor::FileOpener;
use tasks_hub::repos::status::{Status, SystemTools};
use tasks_hub::repos::Store;
use tasks_hub::server::{
    start_with, Extras, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig,
};
use tasks_hub::store::RefreshOptions;

struct Rig {
    server: RunningServer,
    token: String,
    _config: Scratch,
}

/// An opener that writes down what it would have started.
#[derive(Default)]
struct Seen(Mutex<Vec<(String, PathBuf)>>);

impl FileOpener for Seen {
    fn open(&self, file: &Path, _line: Option<u32>) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .push(("nvim".into(), file.to_path_buf()));
        Ok(())
    }
    fn reveal(&self, dir: &Path) -> Result<(), String> {
        self.0
            .lock()
            .unwrap()
            .push(("folder".into(), dir.to_path_buf()));
        Ok(())
    }
}

async fn rig(name: &str) -> Rig {
    rig_with(name, None).await
}

async fn rig_with(name: &str, opener: Option<Arc<dyn FileOpener>>) -> Rig {
    rig_below(name, opener, None).await
}

/// A hub whose `REPOS_DIR` is `repos_dir` (none: it knows no such folder).
async fn rig_below(
    name: &str,
    opener: Option<Arc<dyn FileOpener>>,
    repos_dir: Option<std::path::PathBuf>,
) -> Rig {
    rig_full(name, opener, repos_dir, None).await
}

/// `vault`: the folder the hub reads as its vault; with one, the hub also asks git (of this machine) about repos.
async fn rig_full(
    name: &str,
    opener: Option<Arc<dyn FileOpener>>,
    repos_dir: Option<std::path::PathBuf>,
    vault: Option<PathBuf>,
) -> Rig {
    let config = Scratch::new(&format!("repos-route-{name}"));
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
                engine_ready: false,
                problem: None,
                capabilities: Vec::new(),
            },
            engine: None,
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: vault.clone().map(|vault| WatchConfig {
                vault,
                refresh: RefreshOptions::default(),
            }),
        },
        Extras {
            phone_view: None,
            brief_mine: vault
                .as_ref()
                .and_then(|v| v.parent())
                .map(|dir| Arc::new(tasks_hub::briefmine::Mine::new(dir.to_path_buf()))),
            repo_status: vault.as_ref().map(|_| {
                let path = std::env::var_os("PATH");
                Arc::new(Status::new(Arc::new(SystemTools::on_path(path.as_deref()))))
            }),
            repos: Some(Arc::new(Store::open(&config))),
            opener,
            snapshot_root: repos_dir,
            ..Extras::default()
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
        token,
        _config: config,
    }
}

async fn get(r: &Rig, path: &str) -> patient::Reply {
    let auth = format!("Bearer {}", r.token);
    patient::request(
        r.server.addr().port(),
        "GET",
        path,
        &[("Authorization", &auth)],
        "",
    )
    .await
    .unwrap()
}

async fn post(r: &Rig, path: &str, body: &Value) -> (u16, Value, String) {
    let auth = format!("Bearer {}", r.token);
    let origin = format!("http://127.0.0.1:{}", r.server.addr().port());
    let reply = patient::request(
        r.server.addr().port(),
        "POST",
        path,
        &[
            ("Content-Type", "application/json"),
            ("Origin", &origin),
            ("Authorization", &auth),
        ],
        &body.to_string(),
    )
    .await
    .unwrap();
    (
        reply.status,
        serde_json::from_str(&reply.body).unwrap_or(Value::Null),
        reply.body,
    )
}

const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"></svg>"#;

#[tokio::test]
async fn a_group_and_a_tile_are_made_and_the_image_comes_with_a_policy_that_runs_nothing() {
    let r = rig("tile").await;
    let repo = Scratch::new("repos-route-repo");
    std::fs::write(repo.join("logo.svg"), SVG).unwrap();

    let first = get(&r, "/api/tasks/repos").await;
    assert_eq!(first.status, 200);
    let doc: Value = serde_json::from_str(&first.body).unwrap();
    assert_eq!(doc["kind"], "hub.repos");
    assert_eq!(doc["groups"], json!([]));

    let (status, doc, _) = post(&r, "/api/tasks/repos/save", &json!({
        "rev": doc["rev"], "groups": [{ "id": "gggg0001", "title": "UI", "tiles": [] }], "names": {}
    }))
    .await;
    assert_eq!(status, 200, "{doc}");
    let path = repo.to_string_lossy().into_owned();
    let (status, doc, body) = post(
        &r,
        "/api/tasks/repos/add",
        &json!({ "path": path, "group": "gggg0001" }),
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    assert!(
        !body.contains(&path) && !body.contains(&path.replace('\\', "\\\\")),
        "the path is never sent back: {body}"
    );
    let (id, tile) = doc["repos"]
        .as_object()
        .unwrap()
        .iter()
        .next()
        .map(|(k, v)| (k.clone(), v.clone()))
        .unwrap();
    assert_eq!(tile["image"], true);
    assert_eq!(
        tile["label"],
        json!(repo.file_name().unwrap().to_string_lossy())
    );
    assert_eq!(doc["groups"][0]["tiles"], json!([id]));

    let image = get(&r, &format!("/api/tasks/repos/image?id={id}")).await;
    assert_eq!(image.status, 200);
    assert_eq!(image.header("content-type"), Some("image/svg+xml"));
    assert_eq!(image.header("x-content-type-options"), Some("nosniff"));
    assert_eq!(
        image.header("content-disposition"),
        Some("inline; filename=\"repo-image.svg\"")
    );
    assert!(image
        .header("content-security-policy")
        .unwrap()
        .contains("sandbox"));
    assert_eq!(image.body, SVG);
    assert_eq!(
        get(&r, "/api/tasks/repos/image?id=nothere1").await.status,
        404
    );
    assert_eq!(get(&r, "/api/tasks/repos/image?id=../x").await.status, 400);
}

#[tokio::test]
async fn a_folder_that_is_not_one_is_refused_without_its_path_and_an_old_state_is_a_409_with_the_new_one(
) {
    let r = rig("refused").await;
    let doc: Value = serde_json::from_str(&get(&r, "/api/tasks/repos").await.body).unwrap();
    let old = doc["rev"].clone();
    let (status, _, _) = post(
        &r,
        "/api/tasks/repos/save",
        &json!({
            "rev": old, "groups": [{ "id": "gggg0001", "title": "UI", "tiles": [] }], "names": {}
        }),
    )
    .await;
    assert_eq!(status, 200);
    for path in [
        r"\\host\share\repo",
        "relative/repo",
        "C:/no/such/folder/at/all",
    ] {
        let (status, doc, body) = post(
            &r,
            "/api/tasks/repos/add",
            &json!({ "path": path, "group": "gggg0001" }),
        )
        .await;
        assert_eq!(status, 400, "{path}: {doc}");
        assert!(
            !body.contains("host") && !body.contains("relative") && !body.contains("no/such"),
            "{body}"
        );
    }
    let (status, doc, _) = post(
        &r,
        "/api/tasks/repos/save",
        &json!({ "rev": old, "groups": [], "names": {} }),
    )
    .await;
    assert_eq!(status, 409);
    assert_eq!(doc["error"]["code"], "stale");
    assert_eq!(doc["document"]["groups"][0]["title"], "UI");
    // A field the route does not take, and a group that names a repo that is not there.
    let rev = doc["document"]["rev"].clone();
    assert_eq!(
        post(
            &r,
            "/api/tasks/repos/save",
            &json!({ "rev": rev, "groups": [], "path": "x" })
        )
        .await
        .0,
        400
    );
    let (status, _, _) = post(&r, "/api/tasks/repos/save", &json!({
        "rev": rev, "groups": [{ "id": "gggg0001", "title": "UI", "tiles": ["zzzz9999"] }], "names": {}
    }))
    .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn a_tile_opens_its_folder_or_neovim_in_it_by_its_id_and_never_by_a_path() {
    let seen = Arc::new(Seen::default());
    let r = rig_with("open", Some(Arc::clone(&seen) as Arc<dyn FileOpener>)).await;
    let repo = Scratch::new("repos-route-open");
    let doc: Value = serde_json::from_str(&get(&r, "/api/tasks/repos").await.body).unwrap();
    post(&r, "/api/tasks/repos/save", &json!({
        "rev": doc["rev"], "groups": [{ "id": "gggg0001", "title": "UI", "tiles": [] }], "names": {}
    }))
    .await;
    let (_, doc, _) = post(
        &r,
        "/api/tasks/repos/add",
        &json!({ "path": repo.to_string_lossy(), "group": "gggg0001" }),
    )
    .await;
    let id = doc["repos"]
        .as_object()
        .unwrap()
        .keys()
        .next()
        .unwrap()
        .clone();
    assert_eq!(
        post(
            &r,
            "/api/tasks/repos/open",
            &json!({ "id": id, "what": "folder" })
        )
        .await
        .0,
        200
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/repos/open",
            &json!({ "id": id, "what": "nvim" })
        )
        .await
        .0,
        200
    );
    assert_eq!(
        *seen.0.lock().unwrap(),
        vec![
            ("folder".to_owned(), repo.to_path_buf()),
            ("nvim".to_owned(), repo.to_path_buf())
        ]
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/repos/open",
            &json!({ "id": id, "what": "shell" })
        )
        .await
        .0,
        400
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/repos/open",
            &json!({ "id": "nothere1", "what": "folder" })
        )
        .await
        .0,
        404
    );
    assert_eq!(
        post(
            &r,
            "/api/tasks/repos/open",
            &json!({ "path": "C:/x", "what": "folder" })
        )
        .await
        .0,
        400
    );
    assert_eq!(seen.0.lock().unwrap().len(), 2, "nothing else was started");
}

#[tokio::test]
async fn the_folders_below_repos_dir_are_suggested_by_name_and_a_name_adds_that_folder() {
    let below = Scratch::new("repos-route-suggest");
    for name in ["tasks.nvim", "Appkit", "lib.nvim", ".hidden", "with space"] {
        std::fs::create_dir_all(below.join(name)).unwrap();
    }
    std::fs::write(below.join("a-file.txt"), "x").unwrap();
    let root = below.to_path_buf();
    let r = rig_below("suggest", None, Some(root.clone())).await;

    let listed = get(&r, "/api/tasks/repos/suggest").await;
    assert_eq!(listed.status, 200, "{}", listed.body);
    let doc: Value = serde_json::from_str(&listed.body).unwrap();
    assert_eq!(doc["kind"], "hub.repo_suggestions");
    assert_eq!(
        doc["folders"],
        json!(["Appkit", "lib.nvim", "tasks.nvim", "with space"]),
        "folders only, no hidden one, sorted without regard to case"
    );
    assert_eq!(doc["truncated"], false);
    let whole = root.to_string_lossy().into_owned();
    assert!(
        !listed.body.contains(&whole) && !listed.body.contains(&whole.replace('\\', "\\\\")),
        "names, never the path: {}",
        listed.body
    );
    assert_eq!(get(&r, "/api/tasks/repos/suggest?x=1").await.status, 400);

    // A name of the list is the folder of that name below REPOS_DIR.
    let first = get(&r, "/api/tasks/repos").await;
    let doc: Value = serde_json::from_str(&first.body).unwrap();
    let (status, doc, _) = post(&r, "/api/tasks/repos/save", &json!({
        "rev": doc["rev"], "groups": [{ "id": "gggg0001", "title": "UI", "tiles": [] }], "names": {}
    }))
    .await;
    assert_eq!(status, 200, "{doc}");
    let (status, doc, body) = post(
        &r,
        "/api/tasks/repos/add",
        &json!({ "path": "tasks.nvim", "group": "gggg0001" }),
    )
    .await;
    assert_eq!(status, 200, "{doc}");
    assert!(
        !body.contains(&whole),
        "the path is never sent back: {body}"
    );
    let tile = doc["repos"].as_object().unwrap().values().next().unwrap();
    assert_eq!(tile["label"], "tasks.nvim");

    // It is a tile now, so it is not suggested any more.
    let listed = get(&r, "/api/tasks/repos/suggest").await;
    let doc: Value = serde_json::from_str(&listed.body).unwrap();
    assert_eq!(doc["folders"], json!(["Appkit", "lib.nvim", "with space"]));

    // A name that is no folder there, or that would leave the folder, adds nothing.
    for bad in ["nothere", "..", "../outside", "a-file.txt", ".hidden/x"] {
        let (status, doc, _) = post(
            &r,
            "/api/tasks/repos/add",
            &json!({ "path": bad, "group": "gggg0001" }),
        )
        .await;
        assert_eq!(status, 400, "{bad}: {doc}");
    }

    // A hub that knows no REPOS_DIR suggests nothing, and takes a plain name for no folder.
    let none = rig("suggest-none").await;
    let listed = get(&none, "/api/tasks/repos/suggest").await;
    let doc: Value = serde_json::from_str(&listed.body).unwrap();
    assert_eq!((listed.status, &doc["folders"]), (200, &json!([])));
    let first = get(&none, "/api/tasks/repos").await;
    let doc: Value = serde_json::from_str(&first.body).unwrap();
    post(&none, "/api/tasks/repos/save", &json!({
        "rev": doc["rev"], "groups": [{ "id": "gggg0001", "title": "UI", "tiles": [] }], "names": {}
    }))
    .await;
    let (status, _, _) = post(
        &none,
        "/api/tasks/repos/add",
        &json!({ "path": "tasks.nvim", "group": "gggg0001" }),
    )
    .await;
    assert_eq!(status, 400);
}

#[tokio::test]
async fn the_commit_times_of_the_repos_go_with_a_question_for_sessions_of_days_only() {
    let r = rig("sessions").await;
    let days = "since=2026-03-01&until=2026-03-07";
    for bad in [
        format!("{days}&by=week&repos=1"),
        format!("{days}&by=session&repos=2"),
        format!("{days}&by=session&repos=1&area=pub"),
        "since=2026-03-01&by=session&repos=1".to_owned(),
        "since=2026-03-07&until=2026-03-01&by=session&repos=1".to_owned(),
    ] {
        let reply = get(&r, &format!("/api/tasks/activity?{bad}")).await;
        assert_eq!(reply.status, 400, "{bad}: {}", reply.body);
    }
    // A good question reaches the engine, which this hub has none of: also with many repos left out, far more than one
    // plain value of a query holds.
    let ids: Vec<String> = (0..60).map(|i| format!("{i:08}")).collect();
    let good = format!(
        "/api/tasks/activity?{days}&by=session&repos=1&out={}",
        ids.join(".")
    );
    let reply = get(&r, &good).await;
    assert_ne!(reply.status, 400, "{}", reply.body);
    let bad = format!("/api/tasks/activity?{days}&by=session&repos=1&out=a,b");
    assert_eq!(get(&r, &bad).await.status, 400);
}

/// `git` in a throwaway repo, as the person `me@example.org`, at `date`.
fn git(folder: &Path, date: &str, args: &[&str]) {
    let out = std::process::Command::new("git")
        .args([
            "-c",
            "commit.gpgsign=false",
            "-c",
            "core.hooksPath=no-hooks",
        ])
        .args(args)
        .env("GIT_COMMITTER_NAME", "A Person")
        .env("GIT_COMMITTER_EMAIL", "me@example.org")
        .env("GIT_AUTHOR_NAME", "A Person")
        .env("GIT_AUTHOR_EMAIL", "me@example.org")
        .env("GIT_AUTHOR_DATE", date)
        .env("GIT_COMMITTER_DATE", date)
        .current_dir(folder)
        .output()
        .unwrap();
    assert!(out.status.success(), "{args:?}: {out:?}");
}

fn repo_with(folder: &Path, date: &str, subjects: &[&str]) {
    std::fs::create_dir_all(folder).unwrap();
    git(folder, date, &["init", "-q", "--initial-branch=main"]);
    git(folder, date, &["config", "user.email", "me@example.org"]);
    for subject in subjects {
        git(
            folder,
            date,
            &["commit", "-q", "--allow-empty", "-m", subject],
        );
    }
}

#[tokio::test]
async fn the_short_report_counts_by_kind_and_keeps_some_headlines_to_itself() {
    let base = Scratch::new("repos-route-brief");
    // 2026-12-27 12:00 UTC.
    let noon = 1_798_372_800_u64;
    let date = "2026-12-27T12:00:00Z";
    let vault = base.join("vault");
    repo_with(&vault, date, &[]);
    for (file, text) in [
        ("alpha/ROADMAP/tasks/one.md", "x"),
        ("alpha/Backlog/TASKS/2026-12-27_two.md", "x"),
        (
            "ALL/ROADMAP/kurzberichte/2026-12-27.md",
            "## 11:00 bis 12:00\nHello",
        ),
    ] {
        let path = vault.join(file);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, text).unwrap();
    }
    git(&vault, date, &["add", "."]);
    git(&vault, date, &["commit", "-q", "-m", "tasks"]);
    repo_with(
        &base.join("lib"),
        date,
        &["feat: a door", "fix(ui): a handle", "chore: nothing"],
    );
    repo_with(&base.join("casedesk.nvim"), date, &["fix: case 4711"]);
    let lib = base.join("lib");
    git(&lib, date, &["tag", "-a", "-m", "release", "v1.2.0"]);
    git(&lib, date, &["tag", "-a", "-m", "no version", "backup/x"]);
    git(
        &lib,
        "2026-12-01T12:00:00Z",
        &["tag", "-a", "-m", "old", "v1.1.0"],
    );
    git(
        &base.join("casedesk.nvim"),
        date,
        &["tag", "-a", "-m", "release", "v9.0.0"],
    );

    let r = rig_full("brief", None, None, Some(vault)).await;
    let first: Value = serde_json::from_str(&get(&r, "/api/tasks/repos").await.body).unwrap();
    let (status, doc, _) = post(&r, "/api/tasks/repos/save", &json!({
        "rev": first["rev"], "groups": [{ "id": "gggg0001", "title": "UI", "tiles": [] }], "names": {}
    }))
    .await;
    assert_eq!(status, 200, "{doc}");
    for name in ["lib", "casedesk.nvim"] {
        let path = base.join(name).to_string_lossy().into_owned();
        let (status, doc, _) = post(
            &r,
            "/api/tasks/repos/add",
            &json!({ "path": path, "group": "gggg0001" }),
        )
        .await;
        assert_eq!(status, 200, "{doc}");
    }

    let reply = get(
        &r,
        &format!(
            "/api/tasks/brief?since={}&until={}",
            noon - 3600,
            noon + 3600
        ),
    )
    .await;
    assert_eq!(reply.status, 200, "{}", reply.body);
    let doc: Value = serde_json::from_str(&reply.body).unwrap();
    let repo = |name: &str| {
        doc["repos"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == name)
            .unwrap_or_else(|| panic!("{name}: {doc}"))
            .clone()
    };
    assert_eq!(repo("lib")["counts"]["feat"], 1);
    assert_eq!(repo("lib")["counts"]["fix"], 1);
    assert_eq!(repo("lib")["counts"]["other"], 1);
    assert_eq!(repo("lib")["titles"].as_array().unwrap().len(), 2);
    // Counted, but no headline: it can hold a case number.
    assert_eq!(repo("casedesk.nvim")["counts"]["fix"], 1);
    assert_eq!(repo("casedesk.nvim")["titles"], json!([]));
    assert!(!reply.body.contains("4711"), "{}", reply.body);
    // The version of the span, of a repo whose headlines are shown; no other tag.
    let releases = doc["releases"].as_array().unwrap();
    assert_eq!(releases.len(), 1, "{doc}");
    assert_eq!(releases[0]["repo"], "lib");
    assert_eq!(releases[0]["tag"], "v1.2.0");
    assert_eq!(releases[0]["at"], noon);
    assert!(!reply.body.contains("v9.0.0"), "{}", reply.body);
    assert_eq!(doc["releases_unread"], 0);
    assert_eq!(doc["tasks"], json!({ "new": 1, "done": 1 }));
    assert_eq!(doc["files"][0]["name"], "2026-12-27.md");
    // A tag that points at nothing: the tags of that repo are said to be unread, its commits stay.
    std::fs::write(
        lib.join(".git/refs/tags/v0.0.1"),
        format!("{}\n", "1".repeat(40)),
    )
    .unwrap();
    let broken = get(
        &r,
        &format!(
            "/api/tasks/brief?since={}&until={}",
            noon - 3600,
            noon + 3600
        ),
    )
    .await;
    let doc: Value = serde_json::from_str(&broken.body).unwrap();
    assert_eq!(doc["releases_unread"], 1, "{doc}");
    assert_eq!(doc["releases"], json!([]));
    assert!(
        doc["repos"]
            .as_array()
            .unwrap()
            .iter()
            .any(|r| r["name"] == "lib"),
        "{doc}"
    );
    std::fs::remove_file(lib.join(".git/refs/tags/v0.0.1")).unwrap();
    // A commit of another address is not counted, but told; said to be one's own, it counts. A rolling build is told
    // apart from the versions.
    git(
        &lib,
        date,
        &[
            "commit",
            "-q",
            "--allow-empty",
            "--author=Me <Other@Example.org>",
            "-m",
            "feat: from elsewhere",
        ],
    );
    git(&lib, date, &["tag", "-a", "-m", "build", "latest"]);
    let span = format!(
        "/api/tasks/brief?since={}&until={}",
        noon - 3600,
        noon + 3600
    );
    let feats = |body: &str| {
        let doc: Value = serde_json::from_str(body).unwrap();
        let feat = doc["repos"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"] == "lib")
            .unwrap()["counts"]["feat"]
            .clone();
        (feat, doc)
    };
    let (feat, doc) = feats(&get(&r, &span).await.body);
    assert_eq!(feat, 1);
    assert_eq!(
        doc["others"],
        json!([{ "address": "other@example.org", "commits": 1 }])
    );
    assert_eq!(doc["rolling"][0]["tag"], "latest");
    assert_eq!(doc["releases"].as_array().unwrap().len(), 1, "{doc}");
    for (mine, expected) in [(true, 2), (false, 1)] {
        let (status, answer, _) = post(
            &r,
            "/api/tasks/brief/mine",
            &json!({ "address": "other@example.org", "mine": mine }),
        )
        .await;
        assert_eq!(status, 200, "{answer}");
        let (feat, doc) = feats(&get(&r, &span).await.body);
        assert_eq!(feat, expected, "{doc}");
    }
    let (status, _, _) = post(
        &r,
        "/api/tasks/brief/mine",
        &json!({ "address": "x<y>", "mine": true }),
    )
    .await;
    assert_eq!(status, 400);
    // Outside the span there is nothing.
    let later = get(
        &r,
        &format!(
            "/api/tasks/brief?since={}&until={}",
            noon + 3600,
            noon + 7200
        ),
    )
    .await;
    let doc: Value = serde_json::from_str(&later.body).unwrap();
    assert_eq!(doc["repos"], json!([]));
    assert_eq!(doc["tasks"], json!({ "new": 0, "done": 0 }));
    for bad in [
        "since=1&until=1",
        "since=0&until=9999999999",
        "since=a&until=2",
        "until=2",
    ] {
        let reply = get(&r, &format!("/api/tasks/brief?{bad}")).await;
        assert_eq!(reply.status, 400, "{bad}: {}", reply.body);
    }
}
