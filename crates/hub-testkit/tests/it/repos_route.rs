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
use tasks_hub::repos::Store;
use tasks_hub::server::{start_with, Extras, HubStatus, Limits, RunningServer, ServerConfig};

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
            watch: None,
        },
        Extras {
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
