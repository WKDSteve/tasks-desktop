//! The text search through the server: the index is built in the
//! background, answers a query with where the words are, and follows a
//! change of the vault.

use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::Value;
use tasks_hub::classes::AreaPolicy;
use tasks_hub::config::Env;
use tasks_hub::engine::{CliEngine, CliEngineConfig, Engine};
use tasks_hub::server::{start, HubStatus, Limits, RunningServer, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;

struct Rig {
    server: RunningServer,
    vault: PathBuf,
    token: String,
    // Last: the folder is removed after the server, which has the vault open.
    _dir: Scratch,
}

async fn rig(name: &str) -> Rig {
    let dir = Scratch::new(&format!("search-{name}"));
    let vault = dir.to_path_buf();
    std::fs::create_dir_all(vault.join("alpha.nvim").join("ROADMAP").join("tasks")).unwrap();
    std::fs::write(vault.join(".fake-n"), "2").unwrap();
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
    let server = start(ServerConfig {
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
            capabilities: vec!["meeting_bodies".to_owned()],
        },
        engine: Some(engine),
        policy: Arc::new(AreaPolicy::default()),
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
    })
    .await
    .unwrap();
    let addr: SocketAddr = server.addr();
    let port = addr.port();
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
    // The kit builds the index after the first snapshot (appkit v0.87.0): a page reads the list first, so does the test.
    let first = patient::request(
        port,
        "GET",
        "/api/tasks/snapshot",
        &[("Authorization", &format!("Bearer {token}"))],
        "",
    )
    .await
    .unwrap();
    assert_eq!(first.status, 200, "{}", first.body);
    Rig {
        server,
        vault,
        token,
        _dir: dir,
    }
}

async fn search(r: &Rig, query: &str) -> (u16, Value) {
    let auth = format!("Bearer {}", r.token);
    let reply = patient::request(
        r.server.addr().port(),
        "GET",
        &format!("/api/tasks/search?{query}"),
        &[("Authorization", &auth)],
        "",
    )
    .await
    .unwrap();
    let doc = serde_json::from_str(&reply.body).unwrap_or(Value::Null);
    (reply.status, doc)
}

/// Ask until the index says it is there (it is built a moment after start).
async fn until_ready(r: &Rig) -> Value {
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let (status, doc) = search(r, "q=zebra").await;
        assert_eq!(status, 200, "{doc}");
        if doc["status"] == "ready" {
            return doc;
        }
        assert!(Instant::now() < deadline, "the index was not built: {doc}");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

fn touch(vault: &Path, file: &str) {
    std::fs::write(
        vault
            .join("alpha.nvim")
            .join("ROADMAP")
            .join("tasks")
            .join(file),
        "---\ntitle: x\nstatus: open\n---\n",
    )
    .unwrap();
}

#[tokio::test]
async fn the_text_is_searched_in_the_hub_and_the_hit_says_where() {
    let r = rig("hits").await;
    let doc = until_ready(&r).await;
    // Three tasks (t0..t2) all hold the shared word.
    assert_eq!(doc["total"], 3, "{doc}");
    assert_eq!(doc["indexed"], 3);

    let (_, one) = search(&r, "q=NEEDLE1").await;
    assert_eq!(one["total"], 1, "{one}");
    let hit = &one["hits"][0];
    assert_eq!(hit["id"], "alpha.nvim/t1");
    let text = hit["snippet"]["text"].as_str().unwrap();
    let units: Vec<u16> = text.encode_utf16().collect();
    let [a, b] = [
        hit["snippet"]["marks"][0][0].as_u64().unwrap() as usize,
        hit["snippet"]["marks"][0][1].as_u64().unwrap() as usize,
    ];
    assert_eq!(String::from_utf16(&units[a..b]).unwrap(), "needle1");
    // The text of the snippet holds no line break.
    assert!(!text.contains('\n'));

    // Words in any order, all of them; and an escaped query.
    let (_, two) = search(&r, "q=zebra%20needle2").await;
    assert_eq!(two["total"], 1);
    let (_, none) = search(&r, "q=zebra%20nothing-like-this").await;
    assert_eq!(none["total"], 0);
    let (_, limited) = search(&r, "q=zebra&limit=2").await;
    assert_eq!(limited["hits"].as_array().unwrap().len(), 2);
    assert_eq!(limited["total"], 3);
}

#[tokio::test]
async fn the_index_follows_a_change_of_the_vault() {
    let r = rig("follow").await;
    until_ready(&r).await;
    // Two more tasks exist from now on, and a file the watcher sees changed.
    std::fs::write(r.vault.join(".fake-n"), "4").unwrap();
    touch(&r.vault, "new-task.md");
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let (_, doc) = search(&r, "q=needle4").await;
        if doc["total"] == 1 {
            assert_eq!(doc["hits"][0]["id"], "alpha.nvim/t4");
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the new text was not found: {doc}"
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    let (_, all) = search(&r, "q=zebra").await;
    assert_eq!(all["total"], 5);
}

#[tokio::test]
async fn a_change_of_many_tasks_is_read_over_the_pages_of_the_engine() {
    let r = rig("pages").await;
    // The engine ends a page after two tasks.
    std::fs::write(r.vault.join(".fake-bodies-page"), "2").unwrap();
    until_ready(&r).await;
    std::fs::write(r.vault.join(".fake-n"), "9").unwrap();
    touch(&r.vault, "many.md");
    let deadline = Instant::now() + Duration::from_secs(15);
    loop {
        let (_, doc) = search(&r, "q=needle9").await;
        if doc["total"] == 1 {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "the last task was not found: {doc}"
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    // All of the seven new ones are in, not only the first page of them.
    let (_, all) = search(&r, "q=zebra").await;
    assert_eq!(all["total"], 10, "{all}");
}

#[tokio::test]
async fn a_bad_query_is_refused_and_a_session_is_needed() {
    let r = rig("bad").await;
    for q in [
        "",
        "q=",
        "q=a",
        "q=%00%01",
        "q=%E4",
        "q=ab&limit=0",
        "q=ab&x=1",
        "q=a%20b%20c%20d%20e%20f%20g%20h%20i",
    ] {
        let (status, doc) = search(&r, q).await;
        assert_eq!(status, 400, "{q:?}: {doc}");
    }
    let reply = patient::request(
        r.server.addr().port(),
        "GET",
        "/api/tasks/search?q=zebra",
        &[],
        "",
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 401);
}

#[tokio::test]
async fn a_meeting_is_found_by_its_text_and_by_a_word_of_its_transcript() {
    let r = rig("meetings").await;
    let folder = r.vault.join("alpha.nvim").join("MEETINGS").join("call");
    let transcripts = folder.join("assets").join("transcripts");
    std::fs::create_dir_all(&transcripts).unwrap();
    std::fs::write(folder.join("call.md"), "x").unwrap();
    std::fs::write(
        r.vault.join(".fake-meeting-bodies"),
        r###"[{ "id": "alpha.nvim/call", "etag": "sha256:1", "title": "Weekly call", "date": "2026-12-01",
            "file": "alpha.nvim/MEETINGS/call/call.md", "folder": true,
            "transcript": "assets/transcripts/call.vtt", "body": "## Ergebnis\nresultword", "body_truncated": false }]"###,
    )
    .unwrap();
    // A change of the vault: what was read before the meeting was there does not stand.
    std::fs::write(r.vault.join(".fake-n"), "3").unwrap();
    touch(&r.vault, "beside.md");
    let deadline = Instant::now() + Duration::from_secs(15);
    let found = loop {
        let (status, doc) = search(&r, "q=resultword").await;
        assert_eq!(status, 200, "{doc}");
        if doc["meetings"]["total"] == 1 {
            break doc;
        }
        assert!(
            Instant::now() < deadline,
            "the meeting was not found: {doc}"
        );
        tokio::time::sleep(Duration::from_millis(200)).await;
    };
    let hit = &found["meetings"]["hits"][0];
    assert_eq!(hit["id"], "alpha.nvim/call");
    assert_eq!(hit["title"], "Weekly call");
    assert_eq!(hit["date"], "2026-12-01");
    assert!(hit["snippet"]["text"]
        .as_str()
        .unwrap()
        .contains("resultword"));
    assert_eq!(found["total"], 0, "a meeting is no task: {found}");

    // The transcript is new on the disk; no task and no meeting file changed.
    std::fs::write(
        transcripts.join("call.vtt"),
        "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Ada>spokenword at last</v>\n",
    )
    .unwrap();
    let (_, spoken) = search(&r, "q=spokenword").await;
    assert_eq!(spoken["meetings"]["total"], 1, "{spoken}");
    let (_, speaker) = search(&r, "q=webvtt").await;
    assert_eq!(speaker["meetings"]["total"], 0, "{speaker}");
}
