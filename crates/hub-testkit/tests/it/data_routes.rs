//! The data routes behind the guard, with the fake engine: what they pass
//! on, what they add (the class of an area), what they refuse.
//! The real engine is exercised end to end in `tasks-hub/tests/cli.rs`.

use std::collections::BTreeMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::patient;
use serde_json::Value;
use tasks_hub::classes::{AreaPolicy, Class, Entry};
use tasks_hub::config::Env;
use tasks_hub::engine::{
    CallFuture, Calls, CliEngine, CliEngineConfig, Engine, EngineError, EngineRefusal, Method,
    Reply,
};
use tasks_hub::server::{start, HubStatus, Limits, RunningServer, ServerConfig};

struct Hub {
    server: RunningServer,
    control: String,
    token: Option<String>,
}

fn fake_engine() -> Arc<dyn Engine> {
    let dir = std::env::temp_dir();
    Arc::new(CliEngine::new(CliEngineConfig {
        dialect: tasks_hub::engine::DIALECT,
        nvim: PathBuf::from(env!("CARGO_BIN_EXE_fake-nvim")),
        script: dir.join("scripts").join("tasks.lua"),
        vault: dir,
        lib_dir: None,
        extra_areas: vec![],
        env: Env::from_process(),
        timeout: Duration::from_secs(10),
        max_queue: 8,
        max_reply_bytes: 1024 * 1024,
    }))
}

fn policy() -> Arc<AreaPolicy> {
    let mut map = BTreeMap::new();
    map.insert(
        "alpha.nvim".to_owned(),
        Entry {
            class: Class::Internal,
            repo: Some("alpha.nvim".to_owned()),
        },
    );
    map.insert(
        "secret-area".to_owned(),
        Entry {
            class: Class::Private,
            repo: None,
        },
    );
    Arc::new(AreaPolicy::new(map).unwrap())
}

async fn hub(engine: Option<Arc<dyn Engine>>, status: HubStatus) -> Hub {
    hub_with(engine, status, policy()).await
}

async fn hub_with(
    engine: Option<Arc<dyn Engine>>,
    status: HubStatus,
    policy: Arc<AreaPolicy>,
) -> Hub {
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let cfg = ServerConfig {
        devices: None,
        addr: "127.0.0.1:0".parse().unwrap(),
        limits: Limits {
            snapshot_max_age: Some(Duration::ZERO),
            ..Limits::default()
        },
        clock: Arc::new(ManualClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: Secret::generate(CODE_BYTES).unwrap(),
        status,
        engine,
        policy,
        usage: None,
        ui: tasks_hub::ui::UiFiles::none(),
        watch: None,
    };
    let server = start(cfg).await.unwrap();
    let mut h = Hub {
        server,
        control: control.to_hex(),
        token: None,
    };
    h.token = Some(session(&h).await);
    h
}

fn ready() -> HubStatus {
    HubStatus {
        engine_ready: true,
        problem: None,
        capabilities: Vec::new(),
    }
}

fn port(h: &Hub) -> u16 {
    let addr: SocketAddr = h.server.addr();
    addr.port()
}

async fn session(h: &Hub) -> String {
    let auth = format!("Bearer {}", h.control);
    let r = patient::request(
        port(h),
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
    let origin = format!("http://127.0.0.1:{}", port(h));
    let r = patient::request(
        port(h),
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

async fn get(h: &Hub, path: &str, extra: &[(&str, &str)]) -> patient::Reply {
    let auth = format!("Bearer {}", h.token.as_ref().unwrap());
    let mut headers = vec![("Authorization", auth.as_str())];
    headers.extend_from_slice(extra);
    patient::request(port(h), "GET", path, &headers, "")
        .await
        .unwrap()
}

#[tokio::test]
async fn areas_say_what_class_they_are_shown_with() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/areas", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "hub.areas");
    let class_of = |name: &str| {
        doc["areas"]
            .as_array()
            .unwrap()
            .iter()
            .find(|a| a["name"] == name)
            .unwrap_or_else(|| panic!("{name} missing: {doc}"))["data_class"]
            .clone()
    };
    assert_eq!(class_of("alpha.nvim"), "internal");
    assert_eq!(class_of("secret-area"), "private");
    // beta.nvim is in the vault and not in the file: marked, not hidden.
    assert_eq!(class_of("beta.nvim"), "unclassified");
    assert_eq!(doc["unclassified"], serde_json::json!(["beta.nvim"]));
    assert_eq!(doc["private"], serde_json::json!(["secret-area"]));
    // The engine's own fields are still there.
    assert!(doc["areas"][0]["open"].is_number());
}

#[tokio::test]
async fn without_an_engine_the_data_routes_say_so_and_hello_still_answers() {
    let status = HubStatus {
        engine_ready: false,
        problem: Some("no_vault"),
        capabilities: Vec::new(),
    };
    let h = hub(None, status).await;
    for path in [
        "/api/tasks/snapshot",
        "/api/tasks/areas",
        "/api/tasks/task?id=a/b",
        "/api/tasks/next",
    ] {
        let r = get(&h, path, &[]).await;
        assert_eq!(r.status, 503, "{path}: {r:?}");
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(doc["error"]["code"], "engine_unavailable");
        assert_eq!(doc["error"]["problem"], "no_vault");
    }
    let hello = patient::request(port(&h), "GET", "/api/tasks/hello", &[], "")
        .await
        .unwrap();
    assert_eq!(hello.status, 200);
    let hello: Value = serde_json::from_str(&hello.body).unwrap();
    assert_eq!(hello["engine"]["ready"], false);
    assert_eq!(hello["engine"]["problem"], "no_vault");
    // A missing vault is the one problem a person fixes by setting the app up (the table of codes is the kit's).
    assert_eq!(hello["setup_required"], true);
    // The hub hands its build to the kit; the hub of a rolling build says its commit, any other says nothing.
    assert_eq!(
        hello["build"],
        serde_json::json!(tasks_hub::BUILD.filter(|b| !b.is_empty()))
    );
}

#[tokio::test]
async fn hello_tells_what_the_engine_can_do() {
    let status = HubStatus {
        engine_ready: true,
        problem: None,
        capabilities: vec!["hello".to_owned(), "reorder".to_owned()],
    };
    let h = hub(None, status).await;
    let hello = patient::request(port(&h), "GET", "/api/tasks/hello", &[], "")
        .await
        .unwrap();
    let hello: Value = serde_json::from_str(&hello.body).unwrap();
    assert_eq!(
        hello["engine"]["capabilities"],
        serde_json::json!(["hello", "reorder"])
    );
}

#[tokio::test]
async fn a_refusal_of_the_engine_keeps_its_code() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/task?id=alpha.nvim/missing", &[]).await;
    assert_eq!(r.status, 404, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["error"]["code"], "not_found");
    assert_eq!(doc["error"]["message"], "no such task");
    assert_eq!(doc["error"]["retryable"], false);
}

#[tokio::test]
async fn the_snapshot_has_an_etag_and_answers_not_modified() {
    let h = hub(Some(fake_engine()), ready()).await;
    let first = get(&h, "/api/tasks/snapshot", &[]).await;
    assert_eq!(first.status, 200, "{first:?}");
    assert_eq!(first.header("etag"), Some("\"sha256:00000000000000aa\""));
    assert_eq!(first.header("cache-control"), Some("no-store"));
    let doc: Value = serde_json::from_str(&first.body).unwrap();
    assert_eq!(doc["tasks"][0]["id"], "alpha.nvim/one");

    for seen in [
        "\"sha256:00000000000000aa\"",
        "W/\"sha256:00000000000000aa\"",
        "*",
        "\"other\", \"sha256:00000000000000aa\"",
    ] {
        let r = get(&h, "/api/tasks/snapshot", &[("If-None-Match", seen)]).await;
        assert_eq!(r.status, 304, "{seen}: {r:?}");
        assert!(r.body.is_empty());
        assert_eq!(r.header("etag"), Some("\"sha256:00000000000000aa\""));
    }
    for seen in ["\"other\"", "sha256:00000000000000aa", ""] {
        let r = get(&h, "/api/tasks/snapshot", &[("If-None-Match", seen)]).await;
        assert_eq!(r.status, 200, "{seen:?}: {r:?}");
    }
}

#[tokio::test]
async fn next_passes_only_what_was_asked_and_with_the_right_types() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/next?n=3&actor=cdx&area=alpha.nvim", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(
        doc["echoed"],
        serde_json::json!({ "n": 3, "actor": "cdx", "area": "alpha.nvim" })
    );
    let r = get(&h, "/api/tasks/next", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    assert_eq!(
        serde_json::from_str::<Value>(&r.body).unwrap()["echoed"],
        serde_json::json!({})
    );
    // `not_category` goes on as the list the engine takes (capability `next_not_category`), words joined by dots.
    for (query, list) in [
        ("not_category=learning", serde_json::json!(["learning"])),
        (
            "n=5&not_category=learning.docs",
            serde_json::json!(["learning", "docs"]),
        ),
    ] {
        let r = get(&h, &format!("/api/tasks/next?{query}"), &[]).await;
        assert_eq!(r.status, 200, "{query}: {r:?}");
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(doc["echoed"]["not_category"], list, "{query}: {doc}");
    }
}

#[tokio::test]
async fn reports_and_report_pass_their_parameters_on() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/reports?area=alpha.nvim&kind=reference", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.reports", "{doc}");
    assert_eq!(doc["area"], "alpha.nvim", "{doc}");
    assert_eq!(doc["report_kind"], "reference", "{doc}");
    // the words of a person arrive percent-encoded and are decoded, the other values stay as they are
    let r = get(
        &h,
        "/api/tasks/reports?kind=report&search=%C3%9Cber%20a%2Bb%26c",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["search"], "Über a+b&c", "{doc}");
    for id in ["alpha.nvim/2026-01-10_spike", "alpha.nvim/ref/status"] {
        let r = get(&h, &format!("/api/tasks/report?id={id}"), &[]).await;
        assert_eq!(r.status, 200, "{id}: {r:?}");
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(doc["kind"], "tasks.report", "{doc}");
        assert_eq!(doc["report"]["id"], id, "{doc}");
        let r = get(&h, &format!("/api/tasks/report_named_by?id={id}"), &[]).await;
        assert_eq!(r.status, 200, "{id}: {r:?}");
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(doc["kind"], "tasks.report_named_by", "{doc}");
        assert_eq!(doc["id"], id, "{doc}");
        assert_eq!(doc["total"], 1, "{doc}");
        let r = get(
            &h,
            &format!("/api/tasks/report_named_by?id={id}&finished=1"),
            &[],
        )
        .await;
        assert_eq!(r.status, 200, "{id}: {r:?}");
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(doc["items"][1]["status"], "done", "{doc}");
    }
}

#[tokio::test]
async fn rule_passes_its_id_on() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/rule?id=ABC-12", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.rule", "{doc}");
    assert_eq!(doc["rule"]["id"], "ABC-12", "{doc}");
}

#[tokio::test]
async fn chapters_passes_its_id_on_and_the_chapters_as_the_engine_wrote_them() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/chapters?id=alpha.nvim/t2", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.chapters", "{doc}");
    assert_eq!(doc["id"], "alpha.nvim/t2", "{doc}");
    assert_eq!(
        doc["recordings"][0]["chapters"][1]["start_ms"], 65000,
        "{doc}"
    );
    assert_eq!(
        doc["recordings"][0]["etag"], "sha256:00000000000000c1",
        "{doc}"
    );
    // an id that is no <area>/<slug>, or a word the route does not know, never reaches the engine
    for bad in ["", "?id=../x", "?id=alpha.nvim/t2&asset=a.webm"] {
        let r = get(&h, &format!("/api/tasks/chapters{bad}"), &[]).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
}

#[tokio::test]
async fn activity_passes_the_area_the_days_and_the_resolution_on() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(
        &h,
        "/api/tasks/activity?area=alpha.nvim&since=2026-03-01&until=2026-03-31&by=week",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.activity", "{doc}");
    assert_eq!(doc["area"], "alpha.nvim", "{doc}");
    assert_eq!(doc["since"], "2026-03-01", "{doc}");
    assert_eq!(doc["until"], "2026-03-31", "{doc}");
    assert_eq!(doc["by"], "week", "{doc}");
    assert_eq!(doc["rows"].as_array().map(Vec::len), Some(2), "{doc}");
    assert!(doc["total"].get("commits").is_none(), "{doc}");
    // the commits are counted only when they are asked for
    let r = get(&h, "/api/tasks/activity?by=week&commits=1", &[]).await;
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["total"]["commits"], 42, "{doc}");
}

#[tokio::test]
async fn the_machines_of_a_question_reach_the_engine_as_a_list() {
    let h = hub(Some(fake_engine()), ready()).await;
    for route in ["finished?limit=5&", "activity?by=week&"] {
        let r = get(
            &h,
            &format!("/api/tasks/{route}machine=box-1.box_2.none"),
            &[],
        )
        .await;
        assert_eq!(r.status, 200, "{route}: {r:?}");
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(
            doc["machine"],
            serde_json::json!(["box-1", "box_2", "none"]),
            "{route}: {doc}"
        );
    }
    let long = "x".repeat(64);
    let many = vec!["a"; 22].join(".");
    for bad in ["", "a..b", "a/b", "a%20b", "a%0Ab", "a%00", &long, &many] {
        for route in ["finished", "activity"] {
            let r = get(&h, &format!("/api/tasks/{route}?machine={bad}"), &[]).await;
            assert_eq!(r.status, 400, "{route} {bad}: {r:?}");
        }
    }
    let r = get(
        &h,
        "/api/tasks/machines?area=alpha.nvim&since=2026-03-01&until=2026-03-31",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.machines", "{doc}");
    assert_eq!(doc["area"], "alpha.nvim", "{doc}");
    assert_eq!(doc["since"], "2026-03-01", "{doc}");
    for bad in ["?area=../x", "?machine=box", "?since=a%20b"] {
        let r = get(&h, &format!("/api/tasks/machines{bad}"), &[]).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }
}

#[tokio::test]
async fn activity_by_session_passes_the_pause_on_as_a_number() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(
        &h,
        "/api/tasks/activity?since=2026-01-01&until=2026-01-02&by=session&gap=90",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["by"], "session", "{doc}");
    // a number, not the text of the query: the engine refuses "90"
    assert_eq!(doc["gap"], serde_json::json!(90), "{doc}");
    assert_eq!(doc["sessions"].as_array().map(Vec::len), Some(2), "{doc}");

    for bad in [
        "gap=",
        "gap=ninety",
        "gap=-30",
        "gap=60.5",
        "gap=60&gap=90",
        "commits=",
        "commits=0",
        "commits=true",
    ] {
        let r = get(&h, &format!("/api/tasks/activity?by=session&{bad}"), &[]).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
        assert!(r.body.contains("bad_query"), "{bad}: {r:?}");
    }
}

/// The task calendar asks the finished tasks made in a period (`window=created`, capability `finished_window`): the
/// word reaches the engine as it is, beside the days and the CI states; the engine checks it.
#[tokio::test]
async fn finished_passes_the_window_the_days_and_the_ci_states_on() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(
        &h,
        "/api/tasks/finished?area=alpha.nvim&since=2026-03-01&until=2026-03-31&window=created&ci=pending.red&limit=100&offset=0",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.finished", "{doc}");
    let asked = &doc["asked"];
    assert_eq!(asked["window"], "created", "{doc}");
    assert_eq!(asked["area"], "alpha.nvim", "{doc}");
    assert_eq!(asked["since"], "2026-03-01", "{doc}");
    assert_eq!(asked["until"], "2026-03-31", "{doc}");
    assert_eq!(asked["ci"], serde_json::json!(["pending", "red"]), "{doc}");
    assert_eq!(asked["limit"], 100, "{doc}");
    // Without the word the engine takes its default (`done`): nothing is put in its place.
    let r = get(&h, "/api/tasks/finished?since=2026-03-01", &[]).await;
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert!(doc["asked"].get("window").is_none(), "{doc}");
}

#[tokio::test]
async fn order_passes_the_sort_and_the_area_and_nothing_else() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/order?sort=prio-effort&area=alpha.nvim", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(
        doc["echoed"],
        serde_json::json!({ "sort": "prio-effort", "area": "alpha.nvim" })
    );
    for word in ["default", "severity", "frecency", "roi"] {
        let r = get(&h, &format!("/api/tasks/order?sort={word}"), &[]).await;
        assert_eq!(r.status, 200, "{word}: {r:?}");
    }
    let r = get(&h, "/api/tasks/order", &[]).await;
    assert_eq!(
        serde_json::from_str::<Value>(&r.body).unwrap()["echoed"],
        serde_json::json!({})
    );
}

#[tokio::test]
async fn list_groups_asks_the_sums_by_area_with_the_words_of_the_filter_and_nothing_else() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(
        &h,
        "/api/tasks/list_groups?area=alpha.nvim/web&status=open/doing&effort_min=XL&missing=prio/value",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(
        doc["echoed"],
        serde_json::json!({
            "group_by": "area",
            "limit": 1,
            "area": "alpha.nvim,web",
            "status": ["open", "doing"],
            "effort": ">=XL",
            "missing": ["prio", "value"],
        })
    );
    // Sizes, and the upper bound, in the engine's words.
    for (query, effort) in [("effort=S/M", "S,M"), ("effort_max=0.5d", "<=0.5d")] {
        let r = get(&h, &format!("/api/tasks/list_groups?{query}"), &[]).await;
        let doc: Value = serde_json::from_str(&r.body).unwrap();
        assert_eq!(doc["echoed"]["effort"], effort, "{query}");
    }
    // Nothing chosen: only the grouping.
    let r = get(&h, "/api/tasks/list_groups", &[]).await;
    assert_eq!(
        serde_json::from_str::<Value>(&r.body).unwrap()["echoed"],
        serde_json::json!({ "group_by": "area", "limit": 1 })
    );
    for (query, why) in [
        ("area=..", "a name that climbs"),
        ("area=a,b", "a comma (no plain query value)"),
        ("status=Open", "a status not in lower case"),
        ("effort=S&effort_min=M", "two words of the effort"),
        ("effort_min=XL&effort_max=1d", "two bounds"),
        ("effort_min=-", "an effort with another character"),
        ("missing=title", "a key the engine does not miss"),
        ("sort=roi", "a word the route does not pass"),
    ] {
        let r = get(&h, &format!("/api/tasks/list_groups?{query}"), &[]).await;
        assert_eq!(r.status, 400, "{why}: {r:?}");
    }
}

#[tokio::test]
async fn lists_passes_the_lists_of_the_engine_as_they_are() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/lists", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.lists");
    assert_eq!(doc["lists"][1]["name"], "mine");
    assert_eq!(doc["lists"][1]["options"]["effort"], "<=S");
}

#[tokio::test]
async fn the_groupings_of_the_engine_come_through_unchanged() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/groupings", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.groupings");
    assert_eq!(doc["fields"][0]["field"], "status");
    assert_eq!(doc["fields"][1]["value_type"], "number");
    assert_eq!(doc["fields"][2]["mode"], "tags");
    assert_eq!(doc["fields"][2]["multi"], true);
    assert_eq!(doc["fields"][3]["writable"], false);
    // No engine: the route says so and does not invent a list of fields.
    let none = hub(None, ready()).await;
    let r = get(&none, "/api/tasks/groupings", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
}

#[tokio::test]
async fn waits_passes_the_area_and_the_answer_of_the_engine() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/waits?area=alpha.nvim", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.waits");
    assert_eq!(doc["parked"], 4);
    assert_eq!(doc["keys"][0]["key"], "mac");
    assert_eq!(doc["keys"][0]["areas"][1], "beta.nvim");
    let none = hub(None, ready()).await;
    let r = get(&none, "/api/tasks/waits", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
}

#[tokio::test]
async fn work_order_passes_what_was_asked_and_the_answer_of_the_engine() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(
        &h,
        "/api/tasks/work_order?area=alpha.nvim&variant=quick&first_plan=alpha.nvim/plan-a&actor=none",
        &[],
    )
    .await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.work_order");
    // The order and the reasons are the engine's: they come through as they are.
    assert_eq!(doc["entries"][0]["id"], "alpha.nvim/first");
    assert_eq!(doc["entries"][1]["claimed_by"], "someone");
    assert_eq!(doc["held"][0]["code"], "external");
    assert_eq!(doc["held"][0]["waits_for"][0], "beta.nvim/other");
    assert_eq!(
        doc["asked"],
        serde_json::json!({ "area": "alpha.nvim", "variant": "quick", "first_plan": "alpha.nvim/plan-a", "actor": "none" })
    );
    // Only what was asked reaches the engine: no variant, plan or actor is made up.
    let r = get(&h, "/api/tasks/work_order?area=alpha.nvim", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["asked"], serde_json::json!({ "area": "alpha.nvim" }));
    let none = hub(None, ready()).await;
    let r = get(&none, "/api/tasks/work_order?area=alpha.nvim", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
}

#[tokio::test]
async fn the_views_of_the_engine_come_through_unchanged() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/views", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.views");
    assert_eq!(doc["views"][0]["id"], "alpha.nvim/by-status");
    assert_eq!(doc["views"][0]["etag"], "sha256:00000000000000b1");
    assert_eq!(doc["problems"], serde_json::json!([]));
    // No engine: the route says so and does not invent a view.
    let none = hub(None, ready()).await;
    let r = get(&none, "/api/tasks/views", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
}

#[tokio::test]
async fn the_links_of_the_engine_come_through_unchanged() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/links", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "tasks.links");
    assert_eq!(doc["pairs"][0]["a"], "alpha.nvim");
    assert_eq!(doc["pairs"][0]["kinds"]["blocked_by"], 1);
    assert_eq!(doc["pairs"][0]["edges"][0]["from_area"], "beta.nvim");
    assert_eq!(doc["tasks"][0]["areas"][1], "beta.nvim");
    assert_eq!(doc["edge_count"], 1);
    // No engine: the route says so and does not invent an empty answer.
    let none = hub(None, ready()).await;
    let r = get(&none, "/api/tasks/links", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
}

#[tokio::test]
async fn the_ranges_of_the_fields_come_from_the_hello_of_the_engine() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/enums", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "hub.enums");
    assert_eq!(doc["enums"]["kind"][0], "feature");
    assert_eq!(doc["enums"]["prio"], serde_json::json!([1, 2, 3]));
    // Only the ranges: nothing else of the hello (versions, vault, limits) is passed on.
    assert_eq!(doc.as_object().unwrap().len(), 2, "{doc}");
    let none = hub(None, ready()).await;
    let r = get(&none, "/api/tasks/enums", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
    let r = get(&h, "/api/tasks/enums?x=1", &[]).await;
    assert_eq!(r.status, 400, "{r:?}");
}

#[tokio::test]
async fn queries_that_are_not_plain_are_refused_before_the_engine() {
    let h = hub(Some(fake_engine()), ready()).await;
    for path in [
        "/api/tasks/next?n=-1",
        "/api/tasks/next?n=11",
        "/api/tasks/next?n=1.5",
        "/api/tasks/next?n=1&n=2",
        "/api/tasks/next?area=..",
        "/api/tasks/next?area=a/b",
        "/api/tasks/next?unknown=1",
        "/api/tasks/next?n",
        "/api/tasks/next?n=%31",
        "/api/tasks/next?actor=a+b",
        "/api/tasks/next?not_category=",
        "/api/tasks/next?not_category=Learning",
        "/api/tasks/next?not_category=learning..docs",
        "/api/tasks/next?not_category=learning.",
        "/api/tasks/next?not_category=learn_ing",
        "/api/tasks/next?not_category=learning/docs",
        "/api/tasks/next?not_category=a.b.c.d.e.f.g.h.i.j.k.l.m.n.o.p.q",
        "/api/tasks/next?not_category=learning&not_category=docs",
        "/api/tasks/task?id=",
        "/api/tasks/task?id=a/.hidden",
        "/api/tasks/task?id=a/b%2fc",
        "/api/tasks/task?id=/b",
        "/api/tasks/task?id=a/",
        "/api/tasks/areas?x=1",
        "/api/tasks/groupings?x=1",
        "/api/tasks/groupings?field=status",
        "/api/tasks/views?x=1",
        "/api/tasks/views?area=a",
        "/api/tasks/links?x=1",
        "/api/tasks/links?area=a",
        "/api/tasks/finished?x=1",
        "/api/tasks/finished?limit=abc",
        "/api/tasks/finished?offset=-1",
        "/api/tasks/finished?area=a&area=b",
        "/api/tasks/history?x=1",
        "/api/tasks/history?area=..",
        "/api/tasks/history?since=2026-01-01&since=2026-01-02",
        "/api/tasks/activity?x=1",
        "/api/tasks/activity?area=..",
        "/api/tasks/activity?by=day&by=week",
        "/api/tasks/reports?x=1",
        "/api/tasks/reports?area=..",
        "/api/tasks/reports?kind=memo",
        "/api/tasks/reports?search=",
        "/api/tasks/reports?search=%20",
        "/api/tasks/reports?search=a%0Ab",
        "/api/tasks/reports?search=%zz",
        "/api/tasks/reports?search=%2",
        "/api/tasks/reports?search=%FF",
        "/api/tasks/reports?search=a&search=b",
        "/api/tasks/report",
        "/api/tasks/report?id=ALL",
        "/api/tasks/report?id=ALL/../x",
        "/api/tasks/report?id=ALL/.hidden",
        "/api/tasks/report?id=../ALL/x",
        "/api/tasks/report?id=ALL/a/b",
        "/api/tasks/report?id=ALL/ref/a/b",
        "/api/tasks/report?id=ALL/ref/../x",
        "/api/tasks/report?id=ALL/ref/",
        "/api/tasks/report?id=ALL/x&id=ALL/y",
        "/api/tasks/report_named_by",
        "/api/tasks/report_named_by?id=ALL/../x",
        "/api/tasks/report_named_by?id=ALL/x&id=ALL/y",
        "/api/tasks/report_named_by?id=ALL/x&finished=0",
        "/api/tasks/report_named_by?id=ALL/x&finished=true",
        "/api/tasks/rule",
        "/api/tasks/rule?id=abc-12",
        "/api/tasks/rule?id=ABC",
        "/api/tasks/rule?id=ABC-",
        "/api/tasks/rule?id=-12",
        "/api/tasks/rule?id=ABC-12x",
        "/api/tasks/rule?id=ABC-1-2",
        "/api/tasks/rule?id=../ABC-12",
        "/api/tasks/rule?id=ABC-12&id=ABC-13",
        "/api/tasks/waits?x=1",
        "/api/tasks/waits?area=..",
        "/api/tasks/waits?area=a&area=b",
        "/api/tasks/work_order",
        "/api/tasks/work_order?area=..",
        "/api/tasks/work_order?area=a&area=b",
        "/api/tasks/work_order?area=a&variant=slow",
        "/api/tasks/work_order?area=a&first_plan=no-area",
        "/api/tasks/work_order?area=a&first_plan=a/../b",
        "/api/tasks/work_order?area=a&actor=you",
        "/api/tasks/work_order?area=a&x=1",
        "/api/tasks/order?sort=sideways",
        "/api/tasks/order?sort=roi&sort=roi",
        "/api/tasks/order?limit=5",
        "/api/tasks/order?area=..",
        "/api/tasks/order?x=1",
        "/api/tasks/lists?x=1",
        "/api/tasks/snapshot?x=1",
    ] {
        let r = get(&h, path, &[]).await;
        assert_eq!(r.status, 400, "{path}: {r:?}");
    }
}

#[tokio::test]
async fn about_names_the_build_and_the_engine_and_no_path() {
    let h = hub(Some(fake_engine()), ready()).await;
    let r = get(&h, "/api/tasks/about", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "hub.about");
    assert_eq!(doc["app"], "tasks-desktop");
    assert!(doc["version"].as_str().is_some_and(|v| !v.is_empty()));
    assert!(doc["os"].as_str().is_some_and(|v| !v.is_empty()));
    assert!(doc["arch"].as_str().is_some_and(|v| !v.is_empty()));
    // The three words of the engine's hello, as the fake engine says them.
    assert_eq!(doc["engine"]["version"], "0.0.0-fake");
    assert_eq!(doc["engine"]["git"], "0000000");
    assert_eq!(doc["engine"]["nvim"], "0.12.2");
    assert_eq!(doc["pinned"]["engine"].as_str().map(str::len), Some(40));
    assert_eq!(doc["pinned"]["lib"].as_str().map(str::len), Some(40));
    // The fake engine runs in the temp folder; no part of that path may leave the hub (ENG-06).
    let temp = std::env::temp_dir().to_string_lossy().replace('\\', "/");
    assert!(
        !r.body
            .replace('\\', "/")
            .contains(temp.trim_end_matches('/')),
        "{}",
        r.body
    );
    assert!(!r.body.contains("vault"), "{}", r.body);
    // A query is refused like on every other data route.
    let r = get(&h, "/api/tasks/about?x=1", &[]).await;
    assert_eq!(r.status, 400, "{r:?}");
}

#[tokio::test]
async fn about_without_an_engine_still_names_the_build() {
    let status = HubStatus {
        engine_ready: false,
        problem: Some("no_vault"),
        capabilities: Vec::new(),
    };
    let h = hub(None, status).await;
    let r = get(&h, "/api/tasks/about", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "hub.about");
    assert!(doc["engine"].is_null(), "{doc}");
    assert!(doc["version"].as_str().is_some_and(|v| !v.is_empty()));
    assert_eq!(doc["pinned"]["engine"].as_str().map(str::len), Some(40));
}

/// The engine of a vault whose marker file it refuses: `hello` says why, every other question gets the refusal.
struct RefusesTheMarker;

const REFUSAL: &str = "tasks-vault.json: missing key 'kind'";

impl Engine for RefusesTheMarker {
    fn call<'a>(&'a self, method: Method, _params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async move {
            if method == Calls::Hello {
                return Ok(Reply {
                    kind: "tasks.hello".to_owned(),
                    text: serde_json::json!({
                        "kind": "tasks.hello",
                        "engine": { "version": "1", "git": "0000000", "nvim": "0.12.2" },
                        "marker": { "present": true, "problem": REFUSAL },
                    })
                    .to_string(),
                });
            }
            Err(EngineError::Refused(EngineRefusal {
                code: "invalid_argument".to_owned(),
                message: REFUSAL.to_owned(),
                retryable: false,
                text: String::new(),
            }))
        })
    }
}

/// A marker file that was changed after the hub started: the page asks for its list, and from then on the hub says what
/// is wrong instead of an engine that is ready. The Info route names the reason, for the page of the refused file.
#[tokio::test]
async fn a_refused_marker_file_is_a_problem_of_the_vault_and_about_says_why() {
    let h = hub(Some(Arc::new(RefusesTheMarker)), ready()).await;
    let r = get(&h, "/api/tasks/snapshot", &[]).await;
    assert_eq!(r.status, 503, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["error"]["code"], "engine_unavailable");
    assert_eq!(doc["error"]["problem"], "vault_invalid");
    let hello: Value = serde_json::from_str(&get(&h, "/api/tasks/hello", &[]).await.body).unwrap();
    assert_eq!(hello["engine"]["ready"], false);
    assert_eq!(hello["engine"]["problem"], "vault_invalid");
    assert!(
        !hello.to_string().contains("kind'"),
        "no reason without a session: {hello}"
    );
    let about: Value = serde_json::from_str(&get(&h, "/api/tasks/about", &[]).await.body).unwrap();
    assert_eq!(about["marker"]["present"], true);
    assert_eq!(about["marker"]["problem"], REFUSAL);
    assert_eq!(about["engine"]["version"], "1");
}

/// An engine that answers everything, as after the repair of its marker file, and counts what it was asked but `hello`.
struct Repaired(std::sync::atomic::AtomicUsize);

impl Engine for Repaired {
    fn call<'a>(&'a self, method: Method, _params: Option<&'a Value>) -> CallFuture<'a> {
        if method != Calls::Hello {
            self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        }
        Box::pin(async move {
            Ok(Reply {
                kind: format!("tasks.{}", method.as_str()),
                text: serde_json::json!({
                    "kind": format!("tasks.{}", method.as_str()),
                    "engine": { "version": "1", "git": "0000000", "nvim": "0.12.2" },
                    "marker": { "present": true, "layout_version": 1 },
                    "results": [],
                    "areas": [],
                })
                .to_string(),
            })
        })
    }
}

/// The marker file was refused when the hub started and is repaired since, without a new start: the hub judged and
/// watches nothing of that vault, so neither a read nor a write reaches the engine, on a PC and on a server.
#[tokio::test]
async fn a_repaired_marker_file_opens_nothing_before_the_vault_is_read_again() {
    let on_a_server = Arc::new(AreaPolicy::default().all_released(true));
    for (place, policy) in [("pc", policy()), ("server", on_a_server)] {
        let engine = Arc::new(Repaired(std::sync::atomic::AtomicUsize::new(0)));
        let shut = tasks_hub::marker::HelloOnly::new(Arc::clone(&engine) as Arc<dyn Engine>);
        let status = HubStatus {
            engine_ready: false,
            problem: Some(tasks_hub::marker::PROBLEM),
            capabilities: Vec::new(),
        };
        let h = hub_with(Some(Arc::new(shut)), status, policy).await;
        for route in [
            "/api/tasks/snapshot",
            "/api/tasks/areas",
            "/api/tasks/next",
            "/api/tasks/task?id=alpha.nvim/t-0",
        ] {
            let r = get(&h, route, &[]).await;
            assert_ne!(r.status, 200, "{place} {route}: {r:?}");
        }
        let auth = format!("Bearer {}", h.token.as_ref().unwrap());
        let origin = format!("http://127.0.0.1:{}", port(&h));
        let r = patient::request(
            port(&h),
            "POST",
            "/api/tasks/ops",
            &[
                ("Authorization", auth.as_str()),
                ("Origin", origin.as_str()),
                ("Content-Type", "application/json"),
            ],
            r#"{"ops":[{"op":"set","id":"alpha.nvim/t-0","set":{"status":"doing"}}]}"#,
        )
        .await
        .unwrap();
        assert_ne!(r.status, 200, "{place} ops: {r:?}");
        let asked = engine.0.load(std::sync::atomic::Ordering::SeqCst);
        assert_eq!(asked, 0, "{place}: the engine was asked");
        let hello = get(&h, "/api/tasks/hello", &[]).await;
        let hello: Value = serde_json::from_str(&hello.body).unwrap();
        assert_eq!(hello["engine"]["ready"], false, "{place}");
        assert_eq!(hello["engine"]["problem"], "vault_invalid", "{place}");
    }
}

/// An engine that is there and never answers: every question times out.
struct Mute;

impl Engine for Mute {
    fn call<'a>(&'a self, _method: Method, _params: Option<&'a Value>) -> CallFuture<'a> {
        Box::pin(async { Err(EngineError::Timeout) })
    }
}

#[tokio::test]
async fn about_tells_an_engine_that_did_not_answer_apart_from_no_engine() {
    let h = hub(Some(Arc::new(Mute)), ready()).await;
    let r = get(&h, "/api/tasks/about", &[]).await;
    assert_eq!(r.status, 200, "{r:?}");
    let doc: Value = serde_json::from_str(&r.body).unwrap();
    assert_eq!(doc["kind"], "hub.about");
    // Not "no engine": the hub says the engine is running (hello) and that it did not answer, by its word.
    assert!(doc["engine"].is_null(), "{doc}");
    assert_eq!(doc["engine_problem"], "engine_timeout");
    assert!(doc["version"].as_str().is_some_and(|v| !v.is_empty()));
}
