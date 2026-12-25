//! The hub against the real engine (tasks.nvim) and the synthetic fixture
//! vault in `e2e/fixture/vault`.
//!
//! These tests need Neovim >= 0.12, a tasks.nvim checkout and a lib.nvim
//! checkout (found as the hub finds them: settings, environment, then
//! `REPOS_DIR`). Without them they skip and say so; set
//! `TASKS_DESKTOP_REQUIRE_ENGINE=1` (as CI does) to make a missing engine a
//! failure instead.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::config::{Env, FileConfig, TasksSettings};
use tasks_hub::discovery::{discover, Setup, SetupProblem};
use tasks_hub::engine::{probe, Calls, CliEngine, Engine, EngineError, Method};

fn fixture_vault() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

/// The areas of the fixture that have no `ROADMAP/` or `Backlog/` folder.
fn fixture_extra_areas() -> Vec<String> {
    ["ALL", "nvim-config", "docmap-desktop", "migrate.nvim"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect()
}

async fn engine() -> Option<(CliEngine, Setup)> {
    let env = Env::from_process();
    let file = FileConfig {
        vault: Some(fixture_vault()),
        app: TasksSettings {
            extra_areas: fixture_extra_areas(),
            ..TasksSettings::default()
        },
        ..FileConfig::default()
    };
    match discover(&file, &env).await {
        Ok(setup) => {
            let cfg = tasks_hub::engine::cli_config_from_setup(&setup, env);
            Some((CliEngine::new(cfg), setup))
        }
        Err(
            problem @ (SetupProblem::NvimNotFound { .. }
            | SetupProblem::NvimTooOld { .. }
            | SetupProblem::NvimProbeFailed(_)
            | SetupProblem::EngineNotFound { .. }
            | SetupProblem::LibNotFound { .. }),
        ) => {
            assert!(
                std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
                "the engine is required but not usable: {problem}"
            );
            eprintln!("skipped: {problem}");
            None
        }
        Err(other) => panic!("the fixture vault is not usable: {other}"),
    }
}

/// Every file below `root`: its relative path, length and modification time.
fn listing(root: &Path) -> BTreeMap<String, (u64, Option<SystemTime>)> {
    fn walk(dir: &Path, root: &Path, out: &mut BTreeMap<String, (u64, Option<SystemTime>)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            let meta = entry.metadata().unwrap();
            if meta.is_dir() {
                walk(&path, root, out);
            } else {
                let relative = path
                    .strip_prefix(root)
                    .unwrap()
                    .display()
                    .to_string()
                    .replace('\\', "/");
                out.insert(relative, (meta.len(), meta.modified().ok()));
            }
        }
    }
    let mut out = BTreeMap::new();
    walk(root, root, &mut out);
    out
}

#[tokio::test]
async fn a_read_leaves_the_vault_as_it_was() {
    // The watcher wakes a scan when the vault changes. A scan that wrote
    // into the vault would wake itself again and never rest.
    let Some((engine, _)) = engine().await else {
        return;
    };
    let vault = fixture_vault();
    let before = listing(&vault);
    assert!(!before.is_empty());
    let task = json!({ "id": "lib.nvim/alpha" });
    for (method, params) in [
        (Calls::Snapshot, None),
        (Calls::Areas, None),
        (Calls::Next, None),
        (Calls::Task, Some(&task)),
    ] {
        engine.call(method, params).await.expect("a read");
    }
    assert_eq!(listing(&vault), before, "a read changed the vault");
}

/// "Split into tasks" asks the finished tasks of a plan a page of `LIST_PAGE` at a time: the engine takes that size.
#[tokio::test]
async fn a_page_of_finished_tasks_of_a_plan_has_the_size_the_engine_takes() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let params = json!({ "plan": "ALL/none", "limit": tasks_hub::engine::LIST_PAGE, "offset": 0 });
    engine
        .call(Calls::Finished, Some(&params))
        .await
        .expect("a page of LIST_PAGE is taken");
    let more = json!({ "plan": "ALL/none", "limit": tasks_hub::engine::LIST_PAGE + 1 });
    assert!(
        engine.call(Calls::Finished, Some(&more)).await.is_err(),
        "one more is refused: LIST_PAGE is the engine's limit"
    );
}

/// The time travel asks the activity of a window by day once (`MAX_DAYS` of `ui/src/lib/timeTravelData.ts`): one row per
/// day, oldest first; 800 days are taken, 801 are refused.
#[tokio::test]
async fn the_activity_by_day_has_a_row_per_day_and_the_size_the_page_asks() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let params = json!({ "since": "2026-01-01", "until": "2026-01-31", "by": "day" });
    let reply = engine
        .call(Calls::Activity, Some(&params))
        .await
        .expect("activity");
    assert_eq!(reply.kind, "tasks.activity");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    let rows = doc["rows"].as_array().expect("rows");
    assert_eq!(rows.len(), 31, "{doc}");
    assert_eq!(rows[0]["start"], "2026-01-01");
    assert_eq!(rows[30]["end"], "2026-01-31");
    let most = json!({ "since": "2024-09-21", "until": "2026-11-29", "by": "day" });
    engine
        .call(Calls::Activity, Some(&most))
        .await
        .expect("800 days are taken");
    let more = json!({ "since": "2024-09-20", "until": "2026-11-29", "by": "day" });
    assert!(
        engine.call(Calls::Activity, Some(&more)).await.is_err(),
        "801 days are refused: MAX_DAYS is the engine's limit"
    );
}

/// The section "Period and sessions" of the statistics asks the sessions of a window with the pause as a number
/// (`by: session`, capability `activity_sessions`): the engine answers with sessions or says why it has no history to
/// read, keeps the sum of the window from the files, and refuses a pause outside 30 to 240 minutes and one that is text.
#[tokio::test]
async fn the_activity_by_session_takes_the_pause_as_a_number_and_keeps_the_sum() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let params =
        json!({ "since": "2026-01-01", "until": "2026-01-14", "by": "session", "gap": 90 });
    let reply = engine
        .call(Calls::Activity, Some(&params))
        .await
        .expect("activity by session");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert_eq!(doc["by"], "session", "{doc}");
    assert_eq!(doc["gap"], 90, "{doc}");
    assert_eq!(doc["rows"].as_array().map(Vec::len), Some(0), "{doc}");
    assert!(doc["total"]["created"].is_u64(), "{doc}");
    // a vault that is a repository has sessions (maybe none in the window); any other says why it has none
    assert!(
        doc["sessions"].is_array() || doc["unavailable"].is_string(),
        "{doc}"
    );
    for bad in [json!(29), json!(241), json!("90"), json!(60.5)] {
        let params =
            json!({ "since": "2026-01-01", "until": "2026-01-14", "by": "session", "gap": bad });
        assert!(
            engine.call(Calls::Activity, Some(&params)).await.is_err(),
            "a pause of {bad} is refused"
        );
    }
    // the commits of what the period is compared with are asked for by week: counted, or said why not
    let counted =
        json!({ "since": "2026-01-01", "until": "2026-01-14", "by": "week", "commits": true });
    let reply = engine
        .call(Calls::Activity, Some(&counted))
        .await
        .expect("activity with the commits");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert!(
        doc["total"]["commits"].is_u64() || doc["unavailable"].is_string(),
        "{doc}"
    );
    // the pause is for the sessions only
    let by_day = json!({ "since": "2026-01-01", "until": "2026-01-14", "by": "day", "gap": 60 });
    assert!(engine.call(Calls::Activity, Some(&by_day)).await.is_err());
}

#[tokio::test]
async fn the_engine_is_found_and_probed() {
    let Some((engine, setup)) = engine().await else {
        return;
    };
    assert!(setup.nvim_version >= tasks_hub::discovery::MIN_NVIM);
    let info = probe(&engine).await.expect("probe");
    assert!(info.schemas.contains(&1));
}

#[tokio::test]
async fn the_snapshot_of_the_fixture_vault_is_complete() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let reply = engine.call(Calls::Snapshot, None).await.expect("snapshot");
    assert_eq!(reply.kind, "tasks.snapshot");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    let tasks = doc["tasks"].as_array().expect("tasks");
    assert!(!tasks.is_empty());
    assert_eq!(doc["vault"]["id"], "vault");
    // No absolute path in any document (concept 4.1).
    let vault = fixture_vault().canonicalize().unwrap();
    let vault = vault.display().to_string().replace('\\', "/");
    assert!(!reply.text.replace("\\\\", "/").contains(&vault));
}

#[tokio::test]
async fn the_bodies_are_one_state_with_the_snapshot_and_the_search_finds_them() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let snapshot = engine.call(Calls::Snapshot, None).await.expect("snapshot");
    let snapshot: Value = serde_json::from_str(&snapshot.text).unwrap();
    let reply = engine
        .call(Calls::Bodies, Some(&json!({ "limit": 1000 })))
        .await
        .expect("bodies");
    assert_eq!(reply.kind, "tasks.bodies");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    // The same state as the snapshot: the text and the list belong together.
    assert_eq!(doc["rev"], snapshot["rev"]);
    assert_eq!(
        doc["items"].as_array().unwrap().len(),
        snapshot["counts"]["listed"].as_u64().unwrap() as usize
    );
    let alpha = doc["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["id"] == "lib.nvim/alpha")
        .expect("alpha");
    assert!(alpha["body"]
        .as_str()
        .unwrap()
        .contains("The body of alpha."));
    // The words are found where the hub's index looks for them.
    let query = tasks_hub::search::Query::parse("body ALPHA").unwrap();
    assert_eq!(query.tokens, ["body", "alpha"]);

    // A named id, and one that is not there.
    let named = engine
        .call(
            Calls::Bodies,
            Some(&json!({ "ids": ["lib.nvim/alpha", "nope.nvim/missing"] })),
        )
        .await
        .expect("named");
    let named: Value = serde_json::from_str(&named.text).unwrap();
    assert_eq!(named["items"].as_array().unwrap().len(), 1);
    assert_eq!(named["rev"], snapshot["rev"]);
}

#[tokio::test]
async fn one_task_comes_back_with_its_body() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let params = json!({ "id": "lib.nvim/alpha" });
    let reply = engine.call(Calls::Task, Some(&params)).await.expect("task");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert_eq!(doc["task"]["id"], "lib.nvim/alpha");
    assert!(doc["body"].is_string());
}

#[tokio::test]
async fn an_unknown_parameter_is_refused_by_the_engine() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let params = json!({ "colour": "red" });
    let err = engine
        .call(Calls::List, Some(&params))
        .await
        .expect_err("refused");
    match err {
        EngineError::Refused(r) => assert_eq!(r.code, "invalid_argument"),
        other => panic!("{other}"),
    }
}

#[tokio::test]
async fn text_mode_hazards_reach_the_engine_intact() {
    // CRLF and a byte 0x1A in stdin are what `nvim -l` changes or stops at
    // in text mode. The hub sends them as escapes; the engine must see the
    // request whole, which it proves by judging the operation, not the bytes.
    let Some((engine, _)) = engine().await else {
        return;
    };
    let count = |text: &str| -> usize {
        let doc: Value = serde_json::from_str(text).unwrap();
        doc["tasks"].as_array().map_or(0, Vec::len)
    };
    let before = engine.call(Calls::Snapshot, None).await.expect("snapshot");
    let new_task = |id: &str, title: &str| {
        json!({
            "schema": 1,
            "client_op_id": id,
            "dry_run": true,
            "ops": [{ "op": "new", "area": "lib.nvim", "title": title }],
        })
    };

    // A title with a control character (CRLF, 0x1A): the engine reads the
    // whole request and refuses the title itself. A raw 0x1A on stdin would
    // have cut the request off and been answered "not valid JSON".
    let hazard = new_task("c-hazard", "Zeile\r\nund\u{1a}danach");
    let reply = engine
        .call(Calls::Ops, Some(&hazard))
        .await
        .expect("a result document");
    assert_eq!(reply.kind, "tasks.result");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert_eq!(doc["client_op_id"], "c-hazard");
    let error = &doc["results"][0]["error"];
    assert_eq!(error["code"], "invalid_argument");
    assert!(
        error["message"]
            .as_str()
            .is_some_and(|m| m.contains("control character")),
        "{error}"
    );

    // Non-ASCII text arrives as it was written and is accepted.
    let clean = new_task("c-unicode", "K\u{e4}se \u{1f600} und \u{4e2d}\u{6587}");
    let reply = engine
        .call(Calls::Ops, Some(&clean))
        .await
        .expect("a result document");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert_eq!(doc["ok"], true, "{}", reply.text);

    // A dry run judged the operations and wrote nothing.
    let after = engine.call(Calls::Snapshot, None).await.expect("snapshot");
    assert_eq!(count(&before.text), count(&after.text), "a dry run wrote");
}

// ── the persistent host against the real engine ──────────────────────────

/// A copy of the fixture vault that a test may change; it is removed when the value drops. Declare it before the
/// engines that run on it.
fn copy_vault(name: &str) -> Scratch {
    fn copy(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).unwrap();
        for entry in std::fs::read_dir(from).unwrap() {
            let entry = entry.unwrap();
            let target = to.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy(&entry.path(), &target);
            } else {
                std::fs::copy(entry.path(), &target).unwrap();
            }
        }
    }
    let to = Scratch::new(&format!("host-real-{name}"));
    copy(&fixture_vault(), &to);
    to
}

async fn engines_on(vault: &Path) -> Option<(CliEngine, CliEngine)> {
    let env = Env::from_process();
    let file = FileConfig {
        vault: Some(vault.to_path_buf()),
        app: TasksSettings {
            extra_areas: fixture_extra_areas(),
            ..TasksSettings::default()
        },
        ..FileConfig::default()
    };
    match discover(&file, &env).await {
        Ok(setup) => {
            let cfg = tasks_hub::engine::cli_config_from_setup(&setup, env);
            Some((CliEngine::with_host(cfg.clone()), CliEngine::new(cfg)))
        }
        Err(problem) => {
            assert!(
                std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
                "the engine is required but not usable: {problem}"
            );
            eprintln!("skipped: {problem}");
            None
        }
    }
}

/// The document without what belongs to the run and not to the vault: the
/// moment it was made (`generated_at`; `time` and `today` of hello, whose
/// minute can turn between the call to the host and the one to the process,
/// seen in ci 43881223961), and the engine (its commit is looked up by a
/// process of git and is "unknown" when that is too slow on a loaded machine).
/// The contract leaves `generated_at` and the engine out of the digest as well.
fn steady(text: &str) -> Value {
    let mut doc: Value = serde_json::from_str(text).unwrap();
    if let Some(map) = doc.as_object_mut() {
        for key in ["generated_at", "time", "today", "engine"] {
            map.remove(key);
        }
    }
    doc
}

#[test]
fn a_hello_a_minute_later_is_the_same_document() {
    let before = r#"{"kind":"tasks.hello","time":"15:51","today":"2026-11-16","vault":{"id":"v"}}"#;
    let after = r#"{"kind":"tasks.hello","time":"15:52","today":"2026-11-17","vault":{"id":"v"}}"#;
    assert_eq!(steady(before), steady(after));
    let other = r#"{"kind":"tasks.hello","time":"15:52","today":"2026-11-17","vault":{"id":"w"}}"#;
    assert_ne!(steady(before), steady(other));
}

#[tokio::test]
async fn the_host_answers_with_the_documents_of_the_process_way() {
    let vault = copy_vault("same");
    let Some((host, process)) = engines_on(&vault).await else {
        return;
    };
    let cases: Vec<(Method, Option<Value>)> = vec![
        (Calls::Hello, None),
        (Calls::Snapshot, None),
        (Calls::Areas, None),
        (Calls::List, Some(json!({ "limit": 20 }))),
        (Calls::Bodies, Some(json!({ "limit": 50 }))),
        (Calls::Next, Some(json!({ "n": 3 }))),
        (Calls::Task, Some(json!({ "id": "lib.nvim/alpha" }))),
        (Calls::Task, Some(json!({ "id": "lib.nvim/no-such-task" }))),
    ];
    for (method, params) in cases {
        let a = host.call(method, params.as_ref()).await;
        let b = process.call(method, params.as_ref()).await;
        match (a, b) {
            (Ok(a), Ok(b)) => assert_eq!(steady(&a.text), steady(&b.text), "{}", method.as_str()),
            (Err(EngineError::Refused(a)), Err(EngineError::Refused(b))) => {
                assert_eq!(steady(&a.text), steady(&b.text), "{}", method.as_str());
            }
            (a, b) => panic!("{}: {a:?} / {b:?}", method.as_str()),
        }
    }
    assert!(host.host_running().await);
}

#[tokio::test]
async fn the_host_never_answers_from_before_a_change_of_the_vault() {
    let vault = copy_vault("fresh");
    let Some((host, _)) = engines_on(&vault).await else {
        return;
    };
    let before = host.call(Calls::Snapshot, None).await.unwrap();
    let before = steady(&before.text);
    let task = vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join("beta.md");

    // The same length at once after the first read (the case a cache keyed
    // on size and time alone gets wrong): `prio: 2` becomes `prio: 3`.
    let text = std::fs::read_to_string(&task).unwrap();
    let changed = text.replacen("prio: 2", "prio: 3", 1);
    assert_ne!(text, changed, "the fixture task has `prio: 2`");
    assert_eq!(text.len(), changed.len());
    std::fs::write(&task, &changed).unwrap();

    let after = steady(&host.call(Calls::Snapshot, None).await.unwrap().text);
    assert_ne!(before["digest"], after["digest"], "the change was not seen");
    assert_ne!(before["rev"], after["rev"]);
    let id = "lib.nvim/beta";
    let prio = |doc: &Value| {
        doc["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == id)
            .map(|t| t["prio"].clone())
    };
    assert_eq!(prio(&after), Some(json!(3)));
    assert_ne!(prio(&before), prio(&after));

    // A task that appears and one that goes.
    let fresh = vault
        .join("lib.nvim")
        .join("ROADMAP")
        .join("tasks")
        .join("fresh-one.md");
    std::fs::write(&fresh, "---\ntitle: Fresh one\nstatus: open\n---\nBody.\n").unwrap();
    let with = steady(&host.call(Calls::Snapshot, None).await.unwrap().text);
    assert!(with["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["id"] == "lib.nvim/fresh-one"));
    std::fs::remove_file(&fresh).unwrap();
    let without = steady(&host.call(Calls::Snapshot, None).await.unwrap().text);
    assert!(!without["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["id"] == "lib.nvim/fresh-one"));
}

#[tokio::test]
async fn a_write_through_the_host_is_seen_by_the_next_read() {
    let vault = copy_vault("write");
    let Some((host, process)) = engines_on(&vault).await else {
        return;
    };
    let before = steady(&host.call(Calls::Snapshot, None).await.unwrap().text);
    let task = before["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["id"] == "lib.nvim/beta")
        .unwrap()
        .clone();
    let request = json!({
        "client_op_id": "host-test-1",
        "ops": [{
            "op": "set",
            "id": "lib.nvim/beta",
            "if_match": task["etag"],
            "patch": { "prio": 3 }
        }]
    });
    let done = host.call(Calls::Ops, Some(&request)).await.unwrap();
    let done = steady(&done.text);
    assert_eq!(done["ok"], true, "{done}");

    // Through the host and through a fresh process: the same new state.
    let a = steady(&host.call(Calls::Snapshot, None).await.unwrap().text);
    let b = steady(&process.call(Calls::Snapshot, None).await.unwrap().text);
    assert_eq!(a, b);
    assert_ne!(a["digest"], before["digest"]);
}

/// A task set aside is parked whatever it waits for (tasks.nvim dd8e4e9), in its state and in the counters the page
/// shows; a task meant to move behind the same blocker stays stuck.
#[tokio::test]
async fn a_parked_task_with_an_open_blocker_is_parked_and_counted_so() {
    let vault = copy_vault("parked");
    let Some((_, engine)) = engines_on(&vault).await else {
        return;
    };
    let snapshot = |text: String| -> Value { serde_json::from_str(&text).unwrap() };
    let readiness = |doc: &Value| -> Value {
        doc["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == "lib.nvim/epsilon")
            .unwrap()["readiness"]
            .clone()
    };
    let count = |doc: &Value, state: &str| doc["plan"]["summary"][state].as_u64().unwrap();

    let before = snapshot(engine.call(Calls::Snapshot, None).await.unwrap().text);
    assert_eq!(readiness(&before)["state"], "stuck");

    let file = vault.join("lib.nvim/ROADMAP/tasks/epsilon.md");
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.contains("status: blocked"));
    std::fs::write(&file, text.replace("status: blocked", "status: parked")).unwrap();

    let after = snapshot(engine.call(Calls::Snapshot, None).await.unwrap().text);
    assert_eq!(readiness(&after)["state"], "parked");
    assert_eq!(
        readiness(&after)["open_blockers"],
        json!(["lib.nvim/delta"])
    );
    assert_eq!(count(&after, "stuck"), count(&before, "stuck") - 1);
    assert_eq!(count(&after, "parked"), count(&before, "parked") + 1);

    // The series of the figures says the same as the head of the plan.
    let record = json!({ "client_op_id": "parked-1", "ops": [{ "op": "history_record" }] });
    let done = snapshot(engine.call(Calls::Ops, Some(&record)).await.unwrap().text);
    assert_eq!(done["ok"], true, "{done}");
    let history = snapshot(engine.call(Calls::History, None).await.unwrap().text);
    let point = history["points"].as_array().unwrap().last().unwrap();
    for state in ["stuck", "parked"] {
        assert_eq!(
            point["by_state"][state].as_u64(),
            Some(count(&after, state)),
            "{state}: {point}"
        );
    }
}

#[tokio::test]
async fn a_patch_with_null_takes_a_key_away_through_the_host() {
    let vault = copy_vault("null");
    let Some((host, _)) = engines_on(&vault).await else {
        return;
    };
    let before = steady(&host.call(Calls::Snapshot, None).await.unwrap().text);
    let find = |doc: &Value| {
        doc["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == "lib.nvim/beta")
            .cloned()
            .unwrap()
    };
    let task = find(&before);
    assert!(task["prio"].is_number(), "the fixture task has a prio");
    // The page sends `null` for "no priority": the key must go, not become 0.
    let request = json!({
        "client_op_id": "null-1",
        "ops": [{ "op": "set", "id": "lib.nvim/beta", "if_match": task["etag"], "patch": { "prio": null } }]
    });
    let done = steady(&host.call(Calls::Ops, Some(&request)).await.unwrap().text);
    assert_eq!(done["ok"], true, "{done}");
    let after = find(&steady(
        &host.call(Calls::Snapshot, None).await.unwrap().text,
    ));
    assert!(after.get("prio").is_none_or(Value::is_null), "{after}");
}

#[tokio::test]
async fn an_estimate_is_one_state_with_the_snapshot_and_takes_assumptions_without_writing() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let snapshot: Value = serde_json::from_str(
        &engine
            .call(Calls::Snapshot, None)
            .await
            .expect("snapshot")
            .text,
    )
    .unwrap();
    let all = engine
        .call(Calls::Estimate, Some(&json!({})))
        .await
        .expect("estimate");
    assert_eq!(all.kind, "tasks.estimate");
    let all: Value = serde_json::from_str(&all.text).unwrap();
    assert_eq!(all["rev"], snapshot["rev"], "one state");
    assert_eq!(all["tasks"], snapshot["estimate"]["tasks"]);
    assert_eq!(all["days"], snapshot["estimate"]["days"]);
    // Assumptions change the figures; an engine refusal comes back as a refusal.
    let id = snapshot["tasks"][0]["id"].as_str().unwrap().to_owned();
    let drafted = engine
        .call(
            Calls::Estimate,
            Some(&json!({ "ids": [id], "assume": [{ "id": id, "effort": "XL", "value": 5 }] })),
        )
        .await
        .expect("estimate with assumptions");
    let drafted: Value = serde_json::from_str(&drafted.text).unwrap();
    assert_eq!(drafted["assumed"], 1);
    assert_eq!(drafted["tasks"], 1);
    assert_eq!(drafted["n_with_effort"], 1);
    let refused = engine
        .call(
            Calls::Estimate,
            Some(&json!({ "ids": [id], "assume": [{ "id": id, "effort": "huge" }] })),
        )
        .await;
    assert!(
        matches!(refused, Err(EngineError::Refused(_))),
        "{refused:?}"
    );
}

#[tokio::test]
async fn the_graph_of_a_task_is_one_state_with_the_snapshot() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let snapshot: Value = serde_json::from_str(
        &engine
            .call(Calls::Snapshot, None)
            .await
            .expect("snapshot")
            .text,
    )
    .unwrap();
    // A task that waits on another: the graph names both, with the edge between them.
    let waiting = snapshot["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| {
            t["readiness"]["open_blockers"]
                .as_array()
                .is_some_and(|b| !b.is_empty())
        })
        .expect("the fixture has a task that waits");
    let id = waiting["id"].as_str().unwrap();
    let reply = engine
        .call(Calls::PlanFor, Some(&json!({ "id": id })))
        .await
        .expect("plan_for");
    assert_eq!(reply.kind, "tasks.planfor");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert_eq!(doc["rev"], snapshot["rev"], "one state");
    assert_eq!(doc["nodes"][0]["id"], id);
    assert_eq!(doc["nodes"][0]["distance"], 0);
    assert!(doc["total"].as_u64().unwrap() >= 2);
    assert!(!doc["edges"].as_array().unwrap().is_empty());
    let unknown = engine
        .call(Calls::PlanFor, Some(&json!({ "id": "nope.nvim/missing" })))
        .await;
    assert!(
        matches!(unknown, Err(EngineError::Refused(_))),
        "{unknown:?}"
    );
}

#[tokio::test]
async fn a_check_is_one_state_with_the_snapshot_and_names_what_is_wrong_without_a_path() {
    let Some((engine, _)) = engine().await else {
        return;
    };
    let snapshot: Value = serde_json::from_str(
        &engine
            .call(Calls::Snapshot, None)
            .await
            .expect("snapshot")
            .text,
    )
    .unwrap();
    let reply = engine
        .call(Calls::Check, Some(&json!({})))
        .await
        .expect("check");
    assert_eq!(reply.kind, "tasks.check");
    let doc: Value = serde_json::from_str(&reply.text).unwrap();
    assert_eq!(doc["rev"], snapshot["rev"], "one state");
    let findings = doc["findings"].as_array().unwrap();
    assert!(!findings.is_empty(), "the fixture has things to find");
    assert_eq!(doc["total"].as_u64().unwrap() as usize, findings.len());
    for f in findings {
        let file = f["file"].as_str().unwrap();
        assert!(
            !file.contains(':') && !file.starts_with('/'),
            "relative: {file}"
        );
    }
    let refused = engine
        .call(Calls::Check, Some(&json!({ "stale": "all" })))
        .await;
    assert!(
        matches!(refused, Err(EngineError::Refused(_))),
        "{refused:?}"
    );
}
