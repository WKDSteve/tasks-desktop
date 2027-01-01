//! The lists of a phone against the real engine, over a copy of the fixture vault (appkit `MOB-02`, decision of
//! 2026-12-06: the class is per list, in `list.md`). The engine says the class of every list (`internal` where `list.md`
//! has none); the hub gives a phone the lists of `public` and `internal` and treats every other value as `private`. The
//! cut holds on every way: the lists, one list, the writes and the photo of an entry, also when the class changes while
//! a photo is on its way.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::{engine_env, settle};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::calendars::{Calendars, NetFetch, SettingsFile};
use tasks_hub::classes::{AreaPolicy, Class, Entry};
use tasks_hub::config::{Env, FileConfig, TasksSettings};
use tasks_hub::discovery::{discover, SetupProblem};
use tasks_hub::engine::{probe, CliEngine, Engine};
use tasks_hub::meetings::MeetingFiles;
use tasks_hub::server::{start_with, Extras, HubStatus, Limits, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;

/// The public key a paired phone names (any valid P-256 point; the tests of the guard take the same).
const DEVICE_KEY: &str = "046b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c2964fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5";

fn copy_dir(from: &Path, to: &Path) {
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

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

async fn engine(vault: &Path, home: &Scratch) -> Option<Arc<CliEngine>> {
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
    if !info.capabilities.iter().any(|c| c == "checklist_class") {
        assert!(
            std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
            "the engine gives no class per list: engine.lock names an older one than the checkout"
        );
        eprintln!("skipped: the engine has no checklist_class");
        return None;
    }
    Some(Arc::new(engine))
}

fn policy() -> AreaPolicy {
    let mut areas = std::collections::BTreeMap::new();
    for (area, class) in [
        ("lib.nvim", Class::Public),
        ("cascade.nvim", Class::Private),
    ] {
        areas.insert(area.to_owned(), Entry { class, repo: None });
    }
    AreaPolicy::new(areas).unwrap()
}

/// A hub, the session of the PC and the token of a paired phone.
struct Rig {
    port: u16,
    origin: String,
    pc: String,
    phone: String,
}

impl Rig {
    async fn call(&self, who: &str, method: &str, path: &str, body: &str) -> (u16, Value) {
        let reply = patient::request(
            self.port,
            method,
            path,
            &[
                ("Authorization", who),
                ("Origin", &self.origin),
                ("Content-Type", "application/json"),
            ],
            body,
        )
        .await
        .unwrap();
        (
            reply.status,
            serde_json::from_str(&reply.body).unwrap_or(Value::Null),
        )
    }

    /// The PC makes something through `ops`; it must work.
    async fn pc_op(&self, op: Value) -> Value {
        let (status, doc) = self
            .call(
                &self.pc,
                "POST",
                "/api/tasks/ops",
                &json!({ "ops": [op] }).to_string(),
            )
            .await;
        assert_eq!(status, 200, "{doc}");
        assert_eq!(doc["results"][0]["ok"], true, "{doc}");
        doc["results"][0].clone()
    }

    async fn phone_op(&self, op: Value) -> (u16, Value) {
        self.call(
            &self.phone,
            "POST",
            "/api/tasks/ops",
            &json!({ "client_op_id": "c-1", "ops": [op] }).to_string(),
        )
        .await
    }

    async fn phone_get(&self, path: &str) -> (u16, Value) {
        self.call(&self.phone, "GET", path, "").await
    }

    async fn upload(&self, id: &str, kind: &str, name: &str) -> (u16, Value) {
        let reply = patient::request(
            self.port,
            "POST",
            &format!("/api/tasks/upload?id={id}&exact=1&kind={kind}"),
            &[
                ("Authorization", &self.phone),
                ("Origin", &self.origin),
                ("Content-Type", "application/octet-stream"),
                ("X-Upload-Name", name),
            ],
            hub_testkit::media::body_for(name),
        )
        .await
        .unwrap();
        (
            reply.status,
            serde_json::from_str(&reply.body).unwrap_or(Value::Null),
        )
    }
}

async fn pair(port: u16, control: &Secret, origin: &str, device: bool) -> String {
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
    let (path, body) = if device {
        (
            "/auth/device/pair",
            json!({ "code": code, "name": "Phone", "key": DEVICE_KEY }).to_string(),
        )
    } else {
        ("/auth/exchange", json!({ "code": code }).to_string())
    };
    let reply = patient::request(
        port,
        "POST",
        path,
        &[("Content-Type", "application/json"), ("Origin", origin)],
        &body,
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 200, "{}", reply.body);
    format!(
        "Bearer {}",
        serde_json::from_str::<Value>(&reply.body).unwrap()["token"]
            .as_str()
            .unwrap()
    )
}

/// The file `list.md` of the list `_list-<slug>`, wherever the engine put it.
fn list_file(vault: &Path, id: &str) -> PathBuf {
    fn find(dir: &Path, id: &str) -> Option<PathBuf> {
        for entry in std::fs::read_dir(dir).ok()?.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            if path.file_name().is_some_and(|n| n == id) {
                return Some(path.join("list.md"));
            }
            if let Some(found) = find(&path, id) {
                return Some(found);
            }
        }
        None
    }
    find(vault, id).unwrap_or_else(|| panic!("no folder {id} in the vault"))
}

/// Writes `class: <value>` into the head of `list.md` (replacing a line that is there), as a person would.
fn set_class(vault: &Path, id: &str, value: Option<&str>) {
    let file = list_file(vault, id);
    let text = std::fs::read_to_string(&file).unwrap();
    let mut lines: Vec<String> = text
        .lines()
        .filter(|l| !l.starts_with("class:"))
        .map(str::to_owned)
        .collect();
    if let Some(value) = value {
        let at = lines.iter().position(|l| *l == "---").unwrap();
        lines.insert(at + 1, format!("class: {value}"));
    }
    std::fs::write(&file, lines.join("\n") + "\n").unwrap();
}

async fn start(name: &str) -> Option<(Rig, PathBuf, Scratch, Arc<CliEngine>, Scratch, impl Sized)> {
    start_rig(name, false).await
}

/// `watched`: the hub knows the folder of its vault (it keeps the calendar sources per vault) and watches it.
async fn start_rig(
    name: &str,
    watched: bool,
) -> Option<(Rig, PathBuf, Scratch, Arc<CliEngine>, Scratch, impl Sized)> {
    let dir = Scratch::new(name);
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    let settings = dir.join("settings");
    let home = Scratch::new(&format!("{name}-home"));
    let engine = engine(&vault, &home).await?;
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let server = start_with(
        ServerConfig {
            devices: Some(settings.join("devices.json")),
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
            policy: Arc::new(policy()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: watched.then(|| WatchConfig {
                vault: vault.clone(),
                refresh: RefreshOptions::default(),
            }),
        },
        Extras {
            meetings: Some(Arc::new(MeetingFiles::in_dir(&settings, false))),
            upload_dir: Some(settings.join("uploads")),
            calendars: Some(Arc::new(Calendars::new(
                Arc::new(SettingsFile::new(settings.clone(), Arc::default())),
                None,
                Arc::new(NetFetch::new(&[], false).unwrap()),
            ))),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let port = server.addr().port();
    let origin = format!("http://127.0.0.1:{port}");
    let pc = pair(port, &control, &origin, false).await;
    let phone = pair(port, &control, &origin, true).await;
    Some((
        Rig {
            port,
            origin,
            pc,
            phone,
        },
        vault,
        dir,
        engine,
        home,
        server,
    ))
}

fn ids(doc: &Value) -> Vec<String> {
    doc["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn a_phone_sees_and_writes_only_the_lists_of_a_released_class_and_never_the_class() {
    let Some((rig, vault, _dir, engine, _home, server)) = start("real-lists").await else {
        return;
    };
    // Six lists on the PC; their classes are written into `list.md` the way a person writes them.
    let mut made = std::collections::BTreeMap::new();
    for (title, class) in [
        ("Plain", None),
        ("Open", Some("public")),
        ("Inner", Some("internal")),
        ("Secret", Some("private")),
        ("Odd", Some("Public")),
        ("Empty", Some("\"\"")),
    ] {
        let result = rig
            .pc_op(json!({ "op": "checklist_new", "title": title }))
            .await;
        let id = result["id"].as_str().unwrap().to_owned();
        set_class(&vault, &id, class);
        let entry = rig
            .pc_op(json!({ "op": "entry_add", "list": id, "title": format!("{title} entry") }))
            .await;
        made.insert(title, (id, entry["id"].as_str().unwrap().to_owned()));
    }
    let id = |t: &str| made[t].0.clone();
    let entry = |t: &str| made[t].1.clone();

    // The engine says the class of every list, the PC sees them all.
    let (_, doc) = rig.call(&rig.pc, "GET", "/api/tasks/checklists", "").await;
    let classes: Vec<(String, String)> = doc["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| {
            (
                i["id"].as_str().unwrap().to_owned(),
                i["class"].as_str().unwrap().to_owned(),
            )
        })
        .collect();
    assert!(
        classes.contains(&(id("Plain"), "internal".to_owned())),
        "{doc}"
    );
    assert!(classes.contains(&(id("Odd"), "Public".to_owned())), "{doc}");

    // The phone: the lists of a released class, without the class, and not a trace of the others.
    let (status, doc) = rig.phone_get("/api/tasks/checklists").await;
    assert_eq!(status, 200, "{doc}");
    let mut seen = ids(&doc);
    seen.sort();
    let mut want = vec![id("Plain"), id("Open"), id("Inner")];
    want.sort();
    assert_eq!(seen, want, "{doc}");
    for item in doc["items"].as_array().unwrap() {
        assert!(item.get("class").is_none(), "{item}");
        assert!(item.get("file").is_none(), "{item}");
    }
    for hidden in ["Secret", "Odd", "Empty"] {
        assert!(!doc.to_string().contains(hidden), "{hidden} in {doc}");
    }

    // One list: the released ones with their entries only; the others answer as a list that is not there.
    let (status, doc) = rig
        .phone_get(&format!("/api/tasks/checklist?id={}&state=all", id("Open")))
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(ids(&doc), vec![entry("Open")], "{doc}");
    assert!(doc["list"].get("class").is_none(), "{doc}");
    assert!(doc["items"][0].get("file").is_none(), "{doc}");
    let (_, absent) = rig
        .phone_get("/api/tasks/checklist?id=_list-nowhere&state=all")
        .await;
    for hidden in ["Secret", "Odd", "Empty"] {
        let (status, doc) = rig
            .phone_get(&format!("/api/tasks/checklist?id={}", id(hidden)))
            .await;
        assert_eq!(status, 404, "{hidden}: {doc}");
        assert_eq!(
            doc, absent,
            "{hidden} answers unlike a list that is not there"
        );
    }

    // Writes: an entry is added to a released list and ticked; to a hidden one it is refused like for a list that is
    // not there, and nothing is written. A phone never changes a class or makes a list.
    let (status, doc) = rig
        .phone_op(json!({ "op": "entry_add", "list": id("Open"), "title": "from the phone", "body": "one\ntwo" }))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    let new = doc["results"][0]["id"].as_str().unwrap().to_owned();
    let (status, doc) = rig
        .phone_op(json!({ "op": "entry_set", "id": new, "done": true }))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    for hidden in ["Secret", "Odd", "Empty"] {
        let before = std::fs::read_dir(list_file(&vault, &id(hidden)).parent().unwrap())
            .unwrap()
            .count();
        for op in [
            json!({ "op": "entry_add", "list": id(hidden), "title": "sneak" }),
            json!({ "op": "entry_set", "id": entry(hidden), "done": true }),
        ] {
            let (status, doc) = rig.phone_op(op).await;
            assert_eq!(status, 404, "{hidden}: {doc}");
            assert!(!doc.to_string().contains(hidden), "{hidden}: {doc}");
        }
        let after = std::fs::read_dir(list_file(&vault, &id(hidden)).parent().unwrap())
            .unwrap()
            .count();
        assert_eq!(before, after, "{hidden}: a file was written");
    }
    for op in [
        json!({ "op": "checklist_set", "id": id("Open"), "class": "private" }),
        json!({ "op": "checklist_new", "title": "by phone" }),
        json!({ "op": "entry_set", "id": entry("Open"), "class": "private", "done": true }),
        json!({ "op": "entry_delete", "id": entry("Open") }),
        // a learning path from a draft is the PC's, whatever the draft (`device_op_level` knows none)
        json!({ "op": "path_from_draft", "area": "pub", "text": "---\ntitle: By phone\n---\n\n## Lernpunkte\n\n- [ ] A {#a}\n" }),
        // a milestone names members of every area: the PC's
        json!({ "op": "milestone_new", "area": "pub", "title": "By phone" }),
        json!({ "op": "milestone_set", "id": "pub/by-phone", "patch": { "title": "Sneak" } }),
        // the chapters of a recording are the PC's: a phone plays no recording and writes none of their chapters
        json!({ "op": "chapters_set", "id": id("Open"), "asset": "assets/a.webm", "chapters": { "list": [] } }),
    ] {
        let (status, doc) = rig.phone_op(op.clone()).await;
        assert!(status >= 400, "{op}: {status} {doc}");
    }
    assert!(
        std::fs::read_to_string(list_file(&vault, &id("Open")))
            .unwrap()
            .contains("class: public"),
        "the class of a list is the PC's"
    );

    // The photo: of a released entry, as an image; not of a hidden one, not of another kind.
    let (status, doc) = rig
        .upload(&entry("Open"), "image", "photo-2026-12-23-1000.png")
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["results"][0]["ok"], true, "{doc}");
    let (_, again) = rig
        .upload(&entry("Open"), "image", "photo-2026-12-23-1000.png")
        .await;
    assert_eq!(again["results"][0]["error"]["code"], "exists", "{again}");
    for hidden in ["Secret", "Odd", "Empty"] {
        let (status, doc) = rig
            .upload(&entry(hidden), "image", "photo-2026-12-23-1001.png")
            .await;
        assert_eq!(status, 404, "{hidden}: {doc}");
    }
    let (status, doc) = rig
        .upload(&entry("Open"), "audio", "voice-2026-12-23-1002.webm")
        .await;
    assert_eq!(status, 404, "{doc}");

    // A list that turns private while the phone has it: closed at once, and an engine too old to give a class would
    // be closed the same way (the cut reads a missing class as closed, `device_cut::lists`).
    set_class(&vault, &id("Open"), Some("private"));
    let (status, _) = rig
        .phone_get(&format!("/api/tasks/checklist?id={}", id("Open")))
        .await;
    assert_eq!(status, 404);
    let (status, _) = rig
        .phone_op(json!({ "op": "entry_add", "list": id("Open"), "title": "late" }))
        .await;
    assert_eq!(status, 404);
    drop(server);
    settle(&engine).await;
}

/// A photo on its way while its list turns private: the hub asks for the class again after the transfer, refuses, and
/// no file stays behind (neither in the upload folder nor in the entry).
#[tokio::test]
async fn a_photo_on_its_way_is_refused_when_its_list_turns_private_meanwhile() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let Some((rig, vault, dir, engine, _home, server)) = start("real-lists-race").await else {
        return;
    };
    let list = rig
        .pc_op(json!({ "op": "checklist_new", "title": "Race" }))
        .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let entry = rig
        .pc_op(json!({ "op": "entry_add", "list": list, "title": "Photo here" }))
        .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let name = "photo-2026-12-23-1100.png";
    let body = hub_testkit::media::body_for(name);
    assert!(body.len() > 16, "a body to cut in two");
    let head = format!(
        "POST /api/tasks/upload?id={entry}&exact=1&kind=image HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nAuthorization: {}\r\nOrigin: {}\r\nContent-Type: application/octet-stream\r\nX-Upload-Name: {name}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        rig.port,
        rig.phone,
        rig.origin,
        body.len()
    );
    let mut stream = tokio::net::TcpStream::connect(("127.0.0.1", rig.port))
        .await
        .unwrap();
    stream.write_all(head.as_bytes()).await.unwrap();
    stream.write_all(&body[..8]).await.unwrap();
    stream.flush().await.unwrap();
    // The hub has taken the head and asked the class once: now it turns private, then the rest of the file comes.
    tokio::time::sleep(Duration::from_millis(1500)).await;
    set_class(&vault, &list, Some("private"));
    stream.write_all(&body[8..]).await.unwrap();
    let mut reply = Vec::new();
    tokio::time::timeout(patient::TIMEOUT, stream.read_to_end(&mut reply))
        .await
        .unwrap()
        .unwrap();
    let text = String::from_utf8_lossy(&reply).into_owned();
    assert!(text.starts_with("HTTP/1.1 404"), "{text}");
    assert!(!text.contains("Race"), "{text}");
    // Nothing stays: not in the upload folder, not in the entry.
    let leftovers: Vec<PathBuf> = std::fs::read_dir(dir.join("settings").join("uploads"))
        .map(|d| d.flatten().map(|e| e.path()).collect())
        .unwrap_or_default();
    assert!(leftovers.is_empty(), "{leftovers:?}");
    let folder = list_file(&vault, &list).parent().unwrap().to_path_buf();
    fn has_png(dir: &Path) -> bool {
        std::fs::read_dir(dir).is_ok_and(|d| {
            d.flatten().any(|e| {
                let p = e.path();
                p.is_dir() && has_png(&p) || p.extension().is_some_and(|x| x == "png")
            })
        })
    }
    assert!(
        !has_png(&folder),
        "an image is in the entry of a private list"
    );
    drop(server);
    settle(&engine).await;
}

/// The phone chooses the id of a new entry and keeps it with the write: sent again after its answer was lost, the engine
/// says `exists` and makes no second entry. For a private list the same id is "not there", like every other write.
#[tokio::test]
async fn an_entry_sent_again_under_its_id_is_there_once() {
    let Some((rig, vault, _dir, engine, _home, _server)) = start("lists-again").await else {
        return;
    };
    let list = rig
        .pc_op(json!({ "op": "checklist_new", "title": "Again" }))
        .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let id = format!("{list}/20261224-001530-0123456789abcdef0123456789abcdef");
    let op =
        json!({ "op": "entry_add", "list": list, "id": id, "title": "Eggs", "tags": ["Cold"] });
    let (status, doc) = rig.phone_op(op.clone()).await;
    assert_eq!(
        (status, &doc["results"][0]["id"]),
        (200, &json!(id)),
        "{doc}"
    );
    let (_, doc) = rig.phone_op(op.clone()).await;
    assert!(doc.to_string().contains("\"exists\""), "{doc}");
    settle(&engine).await;
    let (status, doc) = rig
        .phone_get(&format!("/api/tasks/checklist?id={list}"))
        .await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(ids(&doc), std::slice::from_ref(&id), "{doc}");
    assert_eq!(doc["items"][0]["title"], "Eggs");
    assert_eq!(doc["items"][0]["tags"], json!(["cold"]));

    // A photo that waited and went out first does not move the entry on: a tick on the version read before still holds.
    let etag = doc["items"][0]["etag"].clone();
    assert!(etag.is_string(), "{doc}");
    let (status, made) = rig.upload(&id, "image", "eggs.png").await;
    assert_eq!(status, 200, "{made}");
    let (status, doc) = rig
        .phone_op(json!({ "op": "entry_set", "id": id, "done": true, "if_match": etag }))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );

    set_class(&vault, &list, Some("private"));
    settle(&engine).await;
    let (status, doc) = rig.phone_op(op).await;
    assert_eq!(status, 404, "{doc}");
    assert!(!doc.to_string().contains("exists"), "{doc}");
}

/// The `#words` of a line: the engine splits them for a line of the PC, not for an entry that comes with its id, so the
/// phone splits them itself (tasks-mobile, `listWrites.ts`). Both are held to the same cases (`entryTags.cases.json`
/// there, the copy here).
#[tokio::test]
async fn the_tags_of_a_line_are_the_same_from_the_phone_and_from_the_pc() {
    let Some((rig, _vault, _dir, engine, _home, _server)) = start("lists-tags").await else {
        return;
    };
    let cases: Vec<Value> =
        serde_json::from_str(include_str!("entryTags.cases.json")).expect("the cases");
    assert!(cases.len() > 8);
    let list = rig
        .pc_op(json!({ "op": "checklist_new", "title": "Tags" }))
        .await["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut wanted = Vec::new();
    for (n, case) in cases.iter().enumerate() {
        let made = rig
            .pc_op(json!({ "op": "entry_add", "list": list, "title": case["line"] }))
            .await;
        wanted.push((made["id"].as_str().unwrap().to_owned(), case));
        let id = format!("{list}/20261224-001530-{n:032x}");
        let mut op = json!({ "op": "entry_add", "list": list, "id": id, "title": case["title"] });
        if case["tags"] != json!([]) {
            op["tags"] = case["tags"].clone();
        }
        let (status, doc) = rig.phone_op(op).await;
        assert_eq!(
            (status, &doc["results"][0]["ok"]),
            (200, &json!(true)),
            "{case}: {doc}"
        );
        wanted.push((id, case));
    }
    settle(&engine).await;
    let (_, doc) = rig
        .phone_get(&format!("/api/tasks/checklist?id={list}&limit=100"))
        .await;
    let items = doc["items"].as_array().unwrap();
    for (id, case) in wanted {
        let entry = items
            .iter()
            .find(|i| i["id"] == json!(id))
            .unwrap_or_else(|| panic!("{id} is not in {doc}"));
        assert_eq!(entry["title"], case["title"], "{id} {case}");
        let tags = entry.get("tags").cloned().unwrap_or_else(|| json!([]));
        assert_eq!(tags, case["tags"], "{id} {case}");
    }
}

/// The three rights of a phone beside its lists (2026-12-27), against the real engine: reading the decisions of released
/// areas, answering one with an option that is there, and moving a task in the working order of its area.
#[tokio::test]
async fn a_phone_reads_and_answers_decisions_and_moves_a_task_in_the_working_order() {
    let Some((rig, vault, _dir, engine, _home, server)) = start("real-phone-rights").await else {
        return;
    };
    let info = probe(engine.as_ref()).await.expect("hello");
    for needed in ["decisions", "reorder_area", "work_order"] {
        assert!(
            info.capabilities.iter().any(|c| c == needed),
            "the pinned engine has {needed}"
        );
    }
    // A decision of a session in a released and in a private area, as the engine writes the file (no page makes one).
    for area in ["lib.nvim", "cascade.nvim"] {
        let folder = vault.join(area).join("ROADMAP").join("decisions");
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(folder.join("2026-12-27_which-way.md"), "---\ntitle: Which way\ndecided: 2026-12-27T10:00:00+01:00\nby: a-session\nchosen: 1\nweight: normal\nreversible: true\nstatus: open\n---\n\n## Kontext\n\nShorter.\n\n## Offene Fragen\n\n### Which way? [q1]\n\n- [ ] Left\n- [ ] Right\n").unwrap();
    }
    let stranger = "Bearer nobody";
    let code = |doc: &Value| doc["results"][0]["error"]["code"].clone();
    let answer = |id: &str, choice: Value, etag: &str| json!({ "op": "decision_answer", "id": id, "choice": choice, "if_match": etag });

    // -- reading
    let (status, doc) = rig.call(stranger, "GET", "/api/tasks/decisions", "").await;
    assert_eq!(status, 401, "without a pairing: {doc}");
    let (status, doc) = rig.phone_get("/api/tasks/decisions").await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(
        (doc["items"].as_array().unwrap().len(), &doc["open_count"]),
        (1, &json!(1)),
        "the private area is not there: {doc}"
    );
    assert!(!doc.to_string().contains("cascade"), "{doc}");
    let (status, _) = rig
        .phone_get("/api/tasks/decisions?area=cascade.nvim")
        .await;
    assert_eq!(status, 404);
    let id = doc["items"][0]["id"].as_str().unwrap().to_owned();
    let first = doc["items"][0]["etag"].as_str().unwrap().to_owned();
    let (_, all) = rig.call(&rig.pc, "GET", "/api/tasks/decisions", "").await;
    let private = all["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|d| d["area"] == "cascade.nvim")
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();

    // -- answering
    let body =
        json!({ "client_op_id": "c-0", "ops": [answer(&id, json!({ "ok": true }), &first)] });
    let (status, doc) = rig
        .call(stranger, "POST", "/api/tasks/ops", &body.to_string())
        .await;
    assert_eq!(status, 401, "without a pairing: {doc}");
    for refused in [
        json!({ "other": "a".repeat(2001) }),
        json!({ "other": "  " }),
    ] {
        let (status, doc) = rig.phone_op(answer(&id, refused, &first)).await;
        assert_eq!(
            (status, &doc["error"]["code"]),
            (403, &json!("not_for_devices")),
            "no words of an answer: {doc}"
        );
    }
    let (status, doc) = rig
        .phone_op(answer(&private, json!({ "other": "my own way" }), &first))
        .await;
    assert_eq!(status, 404, "own words for a private area: {doc}");
    let (_, doc) = rig
        .phone_op(answer(&id, json!({ "other": "# A heading" }), &first))
        .await;
    assert_eq!(code(&doc), json!("invalid_argument"), "{doc}");
    let (status, doc) = rig
        .phone_op(answer(&private, json!({ "ok": true }), &first))
        .await;
    assert_eq!(status, 404, "a decision of a private area: {doc}");
    let (status, doc) = rig
        .phone_op(answer(&id, json!({ "option": 9 }), &first))
        .await;
    assert_eq!(
        (status, code(&doc)),
        (200, json!("invalid_argument")),
        "an answer that is not there: {doc}"
    );
    let (status, doc) = rig
        .phone_op(answer(&id, json!({ "option": 2 }), &first))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    let second = doc["results"][0]["etag_after"].as_str().unwrap().to_owned();
    let (_, doc) = rig
        .phone_op(answer(&id, json!({ "option": 1 }), &first))
        .await;
    assert_eq!(code(&doc), json!("conflict"), "an old version: {doc}");
    let (_, doc) = rig
        .phone_op(answer(&id, json!({ "ok": true }), &second))
        .await;
    assert_eq!(
        doc["results"][0]["ok"], true,
        "the choice is changed: {doc}"
    );
    let (_, doc) = rig.phone_get("/api/tasks/decisions").await;
    assert_eq!(doc["items"][0]["status"], "ok", "{doc}");
    let third = doc["items"][0]["etag"].as_str().unwrap().to_owned();
    let (status, doc) = rig
        .phone_op(answer(
            &id,
            json!({ "other": "  Neither, wait for the new kit.\nThen left. " }),
            &third,
        ))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "own words: {doc}"
    );
    let text = std::fs::read_to_string(
        vault
            .join("lib.nvim/ROADMAP/decisions")
            .join("2026-12-27_which-way.md"),
    )
    .unwrap()
    .replace("\r\n", "\n");
    assert!(
        text.contains("Neither, wait for the new kit.\nThen left.")
            && text.contains("status: other")
            && !text.contains("[x]"),
        "the answer stands in the file as the PC writes it: {text}"
    );

    // -- the working order
    for title in ["Order one", "Order two"] {
        rig.pc_op(json!({ "op": "new", "area": "lib.nvim", "title": title }))
            .await;
    }
    let order = |doc: &Value| -> Vec<String> {
        doc["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|e| e["id"].as_str().unwrap().to_owned())
            .collect()
    };
    let read = "/api/tasks/work_order?area=lib.nvim";
    let (_, doc) = rig.phone_get(read).await;
    let before = order(&doc);
    let at = before
        .iter()
        .position(|id| id.ends_with("order-two"))
        .unwrap();
    let (moved, neighbour) = (before[at].clone(), before[at - 1].clone());
    let (_, snapshot) = rig.phone_get("/api/tasks/snapshot").await;
    let etag = snapshot["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == moved.as_str())
        .unwrap()["etag"]
        .as_str()
        .unwrap()
        .to_owned();
    let reorder = |etag: &str| {
        json!({ "op": "reorder", "id": moved, "before": neighbour, "basis": "work_order",
            "area": "lib.nvim", "if_match": etag })
    };
    let body = json!({ "client_op_id": "c-2", "ops": [reorder(&etag)] });
    let (status, doc) = rig
        .call(stranger, "POST", "/api/tasks/ops", &body.to_string())
        .await;
    assert_eq!(status, 401, "without a pairing: {doc}");
    let (_, doc) = rig.phone_op(reorder("sha256:0000000000000000")).await;
    assert_eq!(code(&doc), json!("conflict"), "an old version: {doc}");
    // The `order` of each task file of the area, before the move.
    let numbers = || -> std::collections::BTreeMap<String, Option<String>> {
        std::fs::read_dir(vault.join("lib.nvim").join("ROADMAP").join("tasks"))
            .unwrap()
            .map(|file| file.unwrap())
            .map(|file| {
                let text = std::fs::read_to_string(file.path()).unwrap();
                let order = text
                    .lines()
                    .find(|l| l.starts_with("order:"))
                    .map(str::to_owned);
                (file.file_name().to_string_lossy().into_owned(), order)
            })
            .collect()
    };
    let numbers_before = numbers();
    let (status, doc) = rig.phone_op(reorder(&etag)).await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    assert!(doc["results"][0]["writes"].as_u64().is_some(), "{doc}");
    assert_eq!(doc["results"][0]["restore"], Value::Null, "{doc}");
    let inverse = doc["results"][0]["inverse"].clone();
    let (_, doc) = rig.phone_get(read).await;
    let after = order(&doc);
    let place = |id: &str| after.iter().position(|e| e == id).unwrap();
    assert!(place(&moved) < place(&neighbour), "{before:?} -> {after:?}");

    // -- the way back: the phone sends the `inverse` it was given, every file gets its number back
    let numbers_moved = numbers();
    assert_ne!(numbers_moved, numbers_before, "the move numbered something");

    let (status, doc) = rig.phone_op(inverse.clone()).await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    assert_eq!(numbers(), numbers_before, "{doc}");
    // Sent once more, as after a lost answer: refused, nothing written.
    let (_, doc) = rig.phone_op(inverse.clone()).await;
    assert_eq!(code(&doc), json!("conflict"), "{doc}");
    assert_eq!(numbers(), numbers_before);
    let (_, doc) = rig.phone_get(read).await;
    assert_eq!(order(&doc), before);

    // -- a place the engine refuses: the rule and the task in the way, no text of the engine
    rig.pc_op(
        json!({ "op": "new", "area": "lib.nvim", "title": "Order three",
        "fields": { "after": ["lib.nvim/order-one"] } }),
    )
    .await;
    let (_, doc) = rig.phone_get(read).await;
    let listed = order(&doc);
    let (_, snapshot) = rig.phone_get("/api/tasks/snapshot").await;
    let third = "lib.nvim/order-three";
    assert!(listed.iter().any(|id| id == third), "{listed:?}");
    let etag = snapshot["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == third)
        .unwrap()["etag"]
        .clone();
    let (_, doc) = rig
        .phone_op(
            json!({ "op": "reorder", "id": third, "before": "lib.nvim/order-one",
            "basis": "work_order", "area": "lib.nvim", "if_match": etag }),
        )
        .await;
    assert_eq!(
        doc["results"][0]["error"],
        json!({ "code": "conflict", "retryable": false, "message": "",
            "details": { "key": "waits_for", "task": "lib.nvim/order-one" } }),
        "{doc}"
    );
    // The other way round, the awaited task dragged behind the one that waits: the task named is still the awaited one.
    let etag = snapshot["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == "lib.nvim/order-one")
        .unwrap()["etag"]
        .clone();
    let (_, doc) = rig
        .phone_op(
            json!({ "op": "reorder", "id": "lib.nvim/order-one", "after": third,
            "basis": "work_order", "area": "lib.nvim", "if_match": etag }),
        )
        .await;
    assert_eq!(
        doc["results"][0]["error"]["details"],
        json!({ "key": "waits_for", "task": "lib.nvim/order-one" }),
        "{doc}"
    );

    // -- a refused way back stays refused: two more tasks without a number, one moved into the middle (before `four`, behind `five`), so
    // that the tasks ahead of the place are numbered too
    for title in ["Order four", "Order five"] {
        rig.pc_op(json!({ "op": "new", "area": "lib.nvim", "title": title }))
            .await;
    }
    let (_, snapshot) = rig.phone_get("/api/tasks/snapshot").await;
    let etag = snapshot["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == "lib.nvim/order-one")
        .unwrap()["etag"]
        .clone();
    let numbers_before = numbers();
    let (_, doc) = rig
        .phone_op(
            json!({ "op": "reorder", "id": "lib.nvim/order-one", "before": "lib.nvim/order-four",
            "basis": "work_order", "area": "lib.nvim", "if_match": etag }),
        )
        .await;
    let inverse = doc["results"][0]["inverse"].clone();
    let numbers_moved = numbers();
    // A neighbour the move numbered is changed on the PC: the way back writes nothing, and pressed again it is refused
    // again (never the plain move, which would keep the numbers and report success).
    let (neighbour_file, _) = numbers_moved
        .iter()
        .find(|(file, order)| *file != "order-one.md" && numbers_before[*file] != **order)
        .unwrap_or_else(|| panic!("no neighbour was numbered: {doc}"));
    let neighbour_path = vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join(neighbour_file);
    let text = std::fs::read_to_string(&neighbour_path).unwrap();
    std::fs::write(&neighbour_path, format!("{text}\nChanged on the PC.\n")).unwrap();
    for press in 1..=2 {
        let (_, doc) = rig.phone_op(inverse.clone()).await;
        assert_eq!(code(&doc), json!("conflict"), "press {press}: {doc}");
        assert_eq!(numbers(), numbers_moved, "press {press}");
    }
    drop(server);
}

/// The calendars of other programs for a paired phone, against the real engine: a new source is private and no route tells
/// it; a released one is told for the next days, cut to when, title and link; taken back, it is gone again.
#[tokio::test]
async fn a_phone_reads_the_events_of_released_calendars_and_nothing_of_the_others() {
    let Some((rig, vault, dir, engine, _home, server)) =
        start_rig("real-phone-calendars", true).await
    else {
        return;
    };
    let info = probe(engine.as_ref()).await.expect("hello");
    assert!(info.capabilities.iter().any(|c| c == "time_read_ics"));
    let settings = dir.join("settings");
    std::fs::create_dir_all(&settings).unwrap();
    let today = jiff::Zoned::now().date();
    let day = |n: i64| {
        today
            .checked_add(jiff::Span::new().days(n))
            .unwrap()
            .strftime("%Y%m%d")
            .to_string()
    };
    let event = |title: &str, n: i64| {
        format!(
            "BEGIN:VEVENT\r\nUID:{title}@test\r\nSUMMARY:{title}\r\nDTSTART:{0}T080000Z\r\nDTEND:{0}T083000Z\r\n\
             DESCRIPTION:Fall Muster\r\nLOCATION:Room Muster\r\nCATEGORIES:Muster\r\nORGANIZER;CN=Muster:mailto:m@example.com\r\n\
             ATTENDEE;CN=Muster:mailto:n@example.com\r\nURL:https://meet.example.com/{title}\r\nEND:VEVENT\r\n",
            day(n)
        )
    };
    let mut ids = Vec::new();
    for (name, events) in [
        ("Shared", event("Standup", 1) + &event("Faraway", 40)),
        ("Quiet", event("Hidden", 1)),
    ] {
        let file = dir.join(format!("{name}.ics"));
        std::fs::write(
            &file,
            format!(
                "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\n{events}END:VCALENDAR\r\n"
            ),
        )
        .unwrap();
        let body = json!({ "name": name, "path": file.to_str().unwrap() }).to_string();
        let (status, doc) = rig
            .call(&rig.pc, "POST", "/api/tasks/calendars", &body)
            .await;
        assert_eq!(status, 200, "{doc}");
        let source = doc["sources"].as_array().unwrap().last().unwrap().clone();
        assert_eq!(source["class"], "private", "a new source: {doc}");
        ids.push(source["id"].as_str().unwrap().to_owned());
    }
    let last = today.checked_add(jiff::Span::new().days(13)).unwrap();
    let read = format!("/api/tasks/calendar_released?from={today}&to={last}&tz=UTC");
    let set = |id: String, class: &'static str| {
        let body = json!({ "set": id, "class": class }).to_string();
        let rig = &rig;
        async move {
            rig.call(&rig.pc, "POST", "/api/tasks/calendars", &body)
                .await
        }
    };

    let (status, doc) = rig.call("Bearer nobody", "GET", &read, "").await;
    assert_eq!(status, 401, "without a pairing: {doc}");
    let (status, doc) = rig.phone_get(&read).await;
    assert_eq!((status, &doc["sources"]), (200, &json!([])), "{doc}");

    let (status, doc) = set(ids[0].clone(), "devices").await;
    assert_eq!(
        (
            status,
            &doc["sources"][0]["class"],
            &doc["sources"][1]["class"]
        ),
        (200, &json!("devices"), &json!("private")),
        "{doc}"
    );
    let (status, doc) = rig.phone_get(&read).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["sources"].as_array().unwrap().len(), 1, "{doc}");
    assert_eq!(doc["sources"][0]["name"], "Shared");
    let events = doc["sources"][0]["events"].as_array().unwrap();
    assert_eq!(events.len(), 1, "only the next days: {doc}");
    assert_eq!(
        (&events[0]["title"], &events[0]["start"], &events[0]["link"]),
        (
            &json!("Standup"),
            &json!("08:00"),
            &json!("https://meet.example.com/Standup")
        ),
        "{doc}"
    );
    // The other source on no route a phone may ask, and of the released one nothing but what is told above.
    let window = format!("from={today}&to={last}");
    for path in [
        read.clone(),
        "/api/tasks/calendars".to_owned(),
        format!("/api/tasks/calendar_events?{window}"),
        "/api/tasks/snapshot".to_owned(),
        "/api/tasks/meetings".to_owned(),
        format!("/api/tasks/worktime?date={today}"),
        "/api/tasks/hello".to_owned(),
    ] {
        let (status, doc) = rig.phone_get(&path).await;
        let told = doc.to_string();
        for word in ["Quiet", "Hidden", "Muster", ".ics"] {
            assert!(
                !told.contains(word),
                "{path} ({status}) tells {word}: {told}"
            );
        }
    }
    let (status, _) = rig
        .call(
            &rig.phone,
            "POST",
            "/api/tasks/calendars",
            &json!({ "set": ids[1], "class": "devices" }).to_string(),
        )
        .await;
    assert_eq!(status, 403, "a phone releases nothing itself");
    let (status, _) = rig.phone_get(&format!("{read}&refresh=1")).await;
    assert_eq!(status, 400);

    let (status, doc) = set(ids[0].clone(), "private").await;
    assert_eq!(status, 200, "{doc}");
    let (_, doc) = rig.phone_get(&read).await;
    assert_eq!(doc["sources"], json!([]), "taken back: {doc}");
    for body in [
        json!({ "set": ids[0], "class": "public" }),
        json!({ "set": ids[0], "class": "devices", "icon": "zoom" }),
        json!({ "name": "New", "path": "C:/new.ics", "class": "devices" }),
    ] {
        let (status, doc) = rig
            .call(&rig.pc, "POST", "/api/tasks/calendars", &body.to_string())
            .await;
        assert_eq!(status, 400, "{doc}");
    }
    // Nothing of an event is on the disk but the calendar files themselves.
    let mut kept = Vec::new();
    files_with(&vault, "Standup", &mut kept);
    files_with(&settings, "Standup", &mut kept);
    assert!(kept.is_empty(), "{kept:?}");
    drop(server);
}

/// Every file below `root` that holds `word`.
fn files_with(root: &Path, word: &str, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files_with(&path, word, found);
        } else if String::from_utf8_lossy(&std::fs::read(&path).unwrap()).contains(word) {
            found.push(path);
        }
    }
}

/// "Work from now" and "End now" of a phone against the real engine: the entry stands in the work time of the PC with the
/// time of the press, only released areas are written and shown, and nothing but the times is told.
#[tokio::test]
async fn a_phone_begins_work_and_ends_it_with_the_times_of_the_press() {
    let Some((rig, vault, _dir, engine, _home, server)) = start("real-phone-worktime").await else {
        return;
    };
    let info = probe(engine.as_ref()).await.expect("hello");
    for needed in ["time_entries", "time_ops", "time_open_entries"] {
        assert!(
            info.capabilities.iter().any(|c| c == needed),
            "the pinned engine has {needed}"
        );
    }
    let today = jiff::Zoned::now().date().to_string();
    let read = format!("/api/tasks/worktime?date={today}");
    let begin = |area: &str, rest: Value| {
        let mut entry = json!({ "type": "work", "start": "00:00" });
        entry
            .as_object_mut()
            .unwrap()
            .extend(rest.as_object().unwrap().clone());
        json!({ "op": "time_add", "area": area, "date": today, "entry": entry })
    };
    // What the PC keeps in the day of the released area and in the one of the private area.
    let secret = "Fall Muster";
    for (area, kind) in [("lib.nvim", "meeting"), ("cascade.nvim", "work")] {
        rig.pc_op(json!({ "op": "time_add", "area": area, "date": today,
            "entry": { "type": kind, "title": secret, "start": "01:00", "end": "02:00" } }))
            .await;
    }

    let (status, doc) = rig.call("Bearer nobody", "GET", &read, "").await;
    assert_eq!(status, 401, "without a pairing: {doc}");
    let (status, doc) = rig.phone_get(&read).await;
    assert_eq!((status, &doc["items"]), (200, &json!([])), "{doc}");
    let window = format!("/api/tasks/time_entries?since={today}&until={today}");
    let (status, _) = rig.phone_get(&window).await;
    assert_eq!(status, 403, "the entries themselves stay on the PC");
    let (status, doc) = rig
        .phone_op(begin("cascade.nvim", json!({ "open": true })))
        .await;
    assert_eq!(status, 404, "a private area: {doc}");
    let (status, doc) = rig
        .phone_op(begin("lib.nvim", json!({ "open": true, "title": "x" })))
        .await;
    assert_eq!(
        (status, &doc["error"]["code"]),
        (403, &json!("not_for_devices")),
        "{doc}"
    );

    // -- begun: open, with the time the phone named
    let (status, doc) = rig
        .phone_op(begin("lib.nvim", json!({ "open": true })))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    let (_, doc) = rig.phone_get(&read).await;
    let item = doc["items"][0].clone();
    assert_eq!(doc["items"].as_array().unwrap().len(), 1, "{doc}");
    assert_eq!(
        (&item["start"], &item["open"]),
        (&json!("00:00"), &json!(true)),
        "{doc}"
    );
    assert!(
        !doc.to_string().contains(secret) && !doc.to_string().contains("cascade"),
        "{doc}"
    );

    // -- ended
    let end = |etag: &Value| json!({ "op": "time_set", "id": item["id"], "patch": { "end": "00:30" }, "if_match": etag });
    let (_, doc) = rig.phone_op(end(&json!("sha256:0000000000000000"))).await;
    assert_eq!(
        doc["results"][0]["error"]["code"], "conflict",
        "an old version: {doc}"
    );
    let (status, doc) = rig.phone_op(end(&item["etag"])).await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    let (_, doc) = rig.phone_get(&read).await;
    assert_eq!(doc["items"][0]["end"], "00:30", "{doc}");
    assert!(
        doc["items"][0].get("open").is_none(),
        "it runs no more: {doc}"
    );
    let (_, doc) = rig.call(&rig.pc, "GET", &window, "").await;
    assert!(
        doc["items"]
            .as_array()
            .unwrap()
            .iter()
            .any(|e| e["area"] == "lib.nvim"
                && e["type"] == "work"
                && e["start"] == "00:00"
                && e["end"] == "00:30"),
        "it stands in the work time of the PC: {doc}"
    );
    assert!(vault
        .join("lib.nvim")
        .join("TIME")
        .join(format!("{today}.md"))
        .is_file());
    drop(server);
}

/// A decision of a released area whose `task` is in a private one: an answer that differs leaves its note there, and
/// nothing the phone is told names that task or its area.
#[tokio::test]
async fn a_follow_up_in_a_private_area_is_never_named_to_the_phone() {
    let Some((rig, vault, _dir, _engine, _home, server)) = start("real-phone-follow").await else {
        return;
    };
    let made = rig
        .pc_op(json!({ "op": "new", "area": "cascade.nvim", "title": "Hidden errand" }))
        .await;
    let task = made["id"].as_str().unwrap().to_owned();
    let folder = vault.join("lib.nvim").join("ROADMAP").join("decisions");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("2026-12-27_which-way.md"),
        format!("---\ntitle: Which way\ndecided: 2026-12-27T10:00:00+01:00\nby: a-session\nchosen: 1\nweight: normal\nreversible: true\nstatus: open\ntask: {task}\n---\n\n## Kontext\n\nShorter.\n\n## Offene Fragen\n\n### Which way? [q1]\n\n- [ ] Left\n- [ ] Right\n"),
    )
    .unwrap();
    let id = "lib.nvim/dec/2026-12-27_which-way";
    let tells = |doc: &Value| {
        let text = doc.to_string();
        text.contains("cascade") || text.contains("hidden-errand") || text.contains("Hidden errand")
    };
    let (_, doc) = rig.phone_get("/api/tasks/decisions").await;
    assert_eq!(doc["items"][0]["id"], id, "{doc}");
    assert!(!tells(&doc), "{doc}");
    let etag = doc["items"][0]["etag"].as_str().unwrap().to_owned();

    let (status, doc) = rig
        .phone_op(json!({ "op": "decision_answer", "id": id, "choice": { "option": 2 }, "if_match": etag }))
        .await;
    assert_eq!(
        (status, &doc["results"][0]["ok"]),
        (200, &json!(true)),
        "{doc}"
    );
    assert!(!tells(&doc), "{doc}");

    // The PC is told where the note went: the follow-up was made there.
    let (_, all) = rig.call(&rig.pc, "GET", "/api/tasks/decisions", "").await;
    assert_eq!(all["items"][0]["follow"], task.as_str(), "{all}");
    for path in [
        "/api/tasks/decisions",
        "/api/tasks/snapshot",
        "/api/tasks/next",
    ] {
        let (status, doc) = rig.phone_get(path).await;
        assert_eq!(status, 200, "{path}: {doc}");
        assert!(!tells(&doc), "{path}: {doc}");
    }
    drop(server);
}
