//! The documents the fake tasks engine answers with: the data routes of the tasks hub are tested
//! with them. The machine that answers is `appkit_testkit::fake_engine`.
//!
//! A test that cannot put a `fake` into the request (the routes build their own) steers the fake
//! with files in the folder of the vault:
//!
//! * `.fake-n`: the state of "the vault"; the snapshot, the bodies and a task follow it, a real
//!   `ops` run moves it on; every snapshot is counted in `.fake-calls`;
//! * `.fake-transient`: the next snapshot has a task with a passing problem (`duplicate-id`);
//! * `.fake-status`: lines `<id>=<status>`, the status these tasks have in the snapshot;
//! * `.fake-remind`: lines `<id>=<day>`, the reminder these tasks have in the snapshot;
//! * `.fake-today`: the day `hello` says it is (`today`); `.fake-time`: the time of day it says (`time`);
//! * `.fake-extra`: lines `<id>`, tasks of other areas in the snapshot;
//! * `.fake-merge-<method>.json`: keys put into the answer of that method (see the end of `tasks_fill`);
//! * `.fake-bodies-page`: how many bodies one page holds;
//! * `.fake-snapshot-ms`: a `snapshot` takes that long (an engine started slowly on a busy machine);
//! * `.fake-backlog-ms`: a `finished` and an `activity` take that long (the first read of the Backlog folders);
//! * `.fake-calls-warm`: the hub's own `finished` ahead of the Today tile (`engine::warm_finished`), one line each,
//!   kept apart from `.fake-calls-finished` (only in a vault with `.fake-n`);
//! * `.fake-snapshot-fail`: every `snapshot` fails (an engine that cannot read the vault); each attempt is still
//!   counted in `.fake-calls`, so a hub that never holds a state can be told from one that never asked;
//! * `.fake-task-ms`, `.fake-task-calls`: a `task` read takes that long, and every one is counted;
//! * `.fake-task-body`, `.fake-task-refs`: the body every task has and its refs (one per line);
//! * `.fake-task-model`: the model every task recommends;
//! * `.fake-task-file`: the file every task is in; `.fake-task-done-file`: the file a finished one (`task` with
//!   `finished`) is in, which then says `status: done` and `finished: true` (without it: `not_found`);
//! * `agent_answer`: one section `## Prüfung` whose text is the `output` it was given, and a follow-up when the output
//!   says `follow-up`; an output `broken` is refused (`invalid_argument`);
//! * `.fake-calls-areas`, `.fake-calls-next`, `.fake-calls-contacts`, `.fake-calls-finished`, `.fake-calls-time_stats`,
//!   `.fake-calls-time_by_path`, `.fake-calls-time_type_list`, `.fake-calls-time_entries`, `.fake-calls-reports`, `.fake-calls-report`,
//!   `.fake-calls-work_order`:
//!   every question of that name is counted, one line each with what it was asked (only in a vault with `.fake-n`);
//! * `.fake-check-ms`, `.fake-check-done`, `.fake-check-fail`: a `check` takes that long, leaves a
//!   note when it ran to its end, or fails;
//! * `.fake-ops-conflict`: every operation of `ops` is refused with `conflict` (the file changed
//!   since it was read), and nothing is written;
//! * `.fake-not-tasks`: lines `<id>`, files of the vault that are no task (a meeting, a plan, a learning path): `task`
//!   answers `not_found` for them, while `ops` (`attach`) takes them, as the engine's `attach` takes such a file when
//!   no open task has the id; `alpha.nvim/missing` names nothing at all, and `ops` refuses it with `not_found`;
//! * `.fake-areas-extra`: lines `<area>`, areas the engine knows besides `alpha.nvim`, `beta.nvim` and `secret-area`
//!   (`areas` lists them); `learn_history` and `learn_questions` refuse an `areas` naming one they do not know with
//!   `not_found`;
//! * `.fake-meetings`: lines `<id>`, the meetings of the vault: `meeting` answers one of them, `not_found` for others;
//! * `.fake-meeting-bodies`: the items of `meeting_bodies` as JSON (none: no meeting);
//! * `.fake-meeting-refused`: every `meeting` is refused with `invalid_argument`, its message naming a file of the vault;
//! * `tasks-vault.json` with the word `broken` in it: every `snapshot` is refused as the engine refuses such a marker file;
//! * `.fake-attach-dirs`: written by an `ops` request that carries `attach_dirs` (the folders the hub
//!   named), as JSON: what reached the engine;
//! * `.fake-upload`: written by an `ops` request that carries `upload_dir`: the name of the asset, and the bytes of the
//!   file the engine found in that folder;
//! * `.fake-exact`: a line per such request: whether it was a dry run, and the `exact` of its `attach`.

use std::io::Write as _;
use std::path::Path;
use std::time::Duration;

use appkit_testkit::fake_engine::{Call, Documents};
use serde_json::{json, Value};

/// The documents of the tasks engine.
pub const TASKS_DOCUMENTS: Documents = Documents {
    before: tasks_before,
    fill: tasks_fill,
};

fn tasks_before(call: &Call<'_>) {
    let base = Path::new(&call.vault);
    if call.method == "snapshot"
        && let Ok(text) = std::fs::read_to_string(base.join(".fake-snapshot-ms"))
    {
        std::thread::sleep(Duration::from_millis(text.trim().parse().unwrap_or(0)));
    }
    if call.method == "snapshot" && base.join(".fake-snapshot-fail").exists() {
        if let Ok(mut calls) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(base.join(".fake-calls"))
        {
            let _ = writeln!(calls, "failed");
        }
        eprintln!("fake-nvim snapshot failed in {}", call.vault);
        std::process::exit(1);
    }
    if matches!(call.method, "finished" | "activity")
        && let Ok(text) = std::fs::read_to_string(base.join(".fake-backlog-ms"))
    {
        std::thread::sleep(Duration::from_millis(text.trim().parse().unwrap_or(0)));
    }
    if call.method == "areas"
        && let Ok(text) = std::fs::read_to_string(base.join(".fake-areas-ms"))
    {
        std::thread::sleep(Duration::from_millis(text.trim().parse().unwrap_or(0)));
    }
    if call.method == "task"
        && let Ok(text) = std::fs::read_to_string(base.join(".fake-task-ms"))
    {
        if let Ok(mut calls) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(base.join(".fake-task-calls"))
        {
            let _ = writeln!(calls, "task");
        }
        std::thread::sleep(Duration::from_millis(text.trim().parse().unwrap_or(0)));
    }
    // Counted only in a vault that keeps a state (`.fake-n`), as `.fake-calls` of the snapshot is:
    // a test that counts sets one up. Any other folder the engine is pointed at (no vault, or the
    // working folder, which in CI is the job's temp folder) gets no file, so
    // tools/check-temp-leftovers.mjs finds nothing there.
    if matches!(
        call.method,
        "areas"
            | "next"
            | "learn_next"
            | "learn_history"
            | "learn_questions"
            | "history"
            | "contacts"
            | "reports"
            | "report"
            | "report_named_by"
            | "finished"
            | "time_stats"
            | "time_by_path"
            | "time_type_list"
            | "time_entries"
            | "done_preview"
            | "work_order"
    ) && state(base).is_some()
        && let Ok(mut calls) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(base.join(format!(".fake-calls-{}", call.method)))
    {
        // One line per question, the method and what it was asked (a test reads what reached the engine). The hub's own
        // question ahead of the Today tile (`engine::warm_finished`) goes to `.fake-calls-warm` instead: it comes once
        // after the start, at a moment of its own, and would make the counts of the pages' questions uncertain.
        if call.method == "finished" && *call.params == tasks_hub::engine::warm_finished() {
            if let Ok(mut warm) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(base.join(".fake-calls-warm"))
            {
                let _ = writeln!(warm, "{} {}", call.method, call.params);
            }
        } else {
            let _ = writeln!(calls, "{} {}", call.method, call.params);
        }
    }
    if call.method == "check" {
        if let Ok(text) = std::fs::read_to_string(base.join(".fake-check-ms")) {
            std::thread::sleep(Duration::from_millis(text.trim().parse().unwrap_or(0)));
            // Only a check that ran to its end leaves this: one that was stopped did not.
            let _ = std::fs::write(base.join(".fake-check-done"), b"done");
        }
        if base.join(".fake-check-fail").exists() {
            eprintln!("fake-nvim check failed in {}", call.vault);
            std::process::exit(1);
        }
    }
}

/// The state of "the vault", when a test keeps one.
fn state(vault: &Path) -> Option<u64> {
    std::fs::read_to_string(vault.join(".fake-n"))
        .ok()
        .and_then(|t| t.trim().parse().ok())
}

/// `.fake-areas-extra`: lines `<area>`, areas the engine knows besides its own three (`areas`).
fn extra_areas(vault: &Path) -> Vec<String> {
    std::fs::read_to_string(vault.join(".fake-areas-extra"))
        .map(|text| {
            text.lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// Does the engine know `area` now?
fn known_area(vault: &Path, area: &str) -> bool {
    matches!(area, "alpha.nvim" | "beta.nvim" | "secret-area")
        || extra_areas(vault).iter().any(|a| a == area)
}

fn tasks_fill(call: &Call<'_>, doc: &mut Value) {
    let vault = Path::new(&call.vault);
    let params = call.params;
    match call.method {
        "snapshot"
            if std::fs::read_to_string(vault.join(tasks_hub::marker::FILE))
                .is_ok_and(|text| text.contains("broken")) =>
        {
            doc["kind"] = json!(call.dialect.error_kind);
            doc["code"] = json!("invalid_argument");
            doc["message"] = json!("tasks-vault.json: not valid JSON");
            doc["retryable"] = json!(false);
        }
        "snapshot" => {
            if let Some(n) = state(vault) {
                let transient = std::fs::remove_file(vault.join(".fake-transient")).is_ok();
                if let Ok(mut calls) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(vault.join(".fake-calls"))
                {
                    let _ = writeln!(calls, "call");
                }
                let mut tasks: Vec<Value> = (0..=n)
                    .map(|i| {
                        json!({
                            "id": format!("alpha.nvim/t{i}"),
                            "area": "alpha.nvim",
                            "etag": format!("sha256:{i:016x}"),
                            "problems": [],
                        })
                    })
                    .collect();
                if transient {
                    tasks[0]["problems"] = json!([{ "code": "duplicate-id", "msg": "x" }]);
                }
                // `.fake-extra`: lines `<id>`, tasks of other areas ("Extra <id>", open).
                let extra = std::fs::read_to_string(vault.join(".fake-extra")).unwrap_or_default();
                for id in extra.lines().map(str::trim).filter(|l| l.contains('/')) {
                    tasks.push(json!({
                        "id": id,
                        "area": id.split('/').next().unwrap_or(""),
                        "title": format!("Extra {id}"),
                        "status": "open",
                        "problems": [],
                    }));
                }
                // `.fake-remind`: lines `<id>=<day>`, the reminder of these tasks.
                let reminders =
                    std::fs::read_to_string(vault.join(".fake-remind")).unwrap_or_default();
                for (id, day) in reminders.lines().filter_map(|l| l.split_once('=')) {
                    for task in tasks.iter_mut().filter(|t| t["id"] == id.trim()) {
                        task["remind"] = json!(day.trim());
                    }
                }
                // `.fake-status`: lines `<id>=<status>`, the status of these tasks.
                let statuses =
                    std::fs::read_to_string(vault.join(".fake-status")).unwrap_or_default();
                for (id, status) in statuses.lines().filter_map(|l| l.split_once('=')) {
                    for task in tasks.iter_mut().filter(|t| t["id"] == id.trim()) {
                        task["status"] = json!(status.trim());
                    }
                }
                doc["digest"] = json!(format!("sha256:{n:016x}"));
                doc["rev"] = json!(format!("rev:{n:06x}"));
                doc[call.dialect.list_key] = json!(tasks);
            } else {
                doc["digest"] = json!("sha256:00000000000000aa");
                doc["rev"] = json!("rev:000001");
                doc["counts"] = json!({ "listed": 1, "unlisted": 0 });
                doc[call.dialect.list_key] =
                    json!([{ "id": "alpha.nvim/one", "area": "alpha.nvim" }]);
            }
        }
        "bodies" => {
            // The task `t<i>` holds the word `needle<i>`.
            let n = state(vault).unwrap_or(0);
            let wanted: Option<Vec<String>> = params.get("ids").and_then(|v| {
                v.as_array().map(|a| {
                    a.iter()
                        .filter_map(|x| x.as_str().map(str::to_owned))
                        .collect()
                })
            });
            let page_size: usize = std::fs::read_to_string(vault.join(".fake-bodies-page"))
                .ok()
                .and_then(|t| t.trim().parse().ok())
                .unwrap_or(1000);
            let offset = params
                .get("offset")
                .and_then(Value::as_u64)
                .and_then(|o| usize::try_from(o).ok())
                .unwrap_or(0);
            let chosen: Vec<String> = (0..=n)
                .map(|i| format!("alpha.nvim/t{i}"))
                .filter(|id| wanted.as_ref().is_none_or(|w| w.contains(id)))
                .collect();
            let total = chosen.len();
            let items: Vec<Value> = chosen
                .into_iter()
                .skip(offset)
                .take(page_size)
                .map(|id| {
                    let i = id.trim_start_matches("alpha.nvim/t").to_owned();
                    json!({
                        "id": id,
                        "etag": format!("sha256:{:016x}", i.parse::<u64>().unwrap_or(0)),
                        "body": format!("Text of task {i}.\nIt mentions needle{i} and a shared word zebra.\n"),
                        "body_truncated": false,
                    })
                })
                .collect();
            doc["rev"] = json!(format!("rev:{n:06x}"));
            doc["total"] = json!(total);
            if offset + items.len() < total {
                doc["next_offset"] = json!(offset + items.len());
            }
            doc["offset"] = json!(offset);
            doc["limit"] = json!(1000);
            doc["items"] = json!(items);
            doc["incomplete"] = json!([]);
        }
        "meeting_bodies" => {
            let items: Value = std::fs::read_to_string(vault.join(".fake-meeting-bodies"))
                .ok()
                .and_then(|t| serde_json::from_str(&t).ok())
                .unwrap_or_else(|| json!([]));
            doc["rev"] = json!("rev:cccccc");
            doc["offset"] = json!(0);
            doc["items"] = items;
        }
        "groupings" => {
            doc["rev"] = json!("rev:aaaaaa");
            doc["digest"] = json!("sha256:00000000000000aa");
            doc["fields"] = json!([
                { "field": "status", "values": ["doing", "open"], "value_type": "string", "truncated": false, "writable": true, "mode": "set" },
                { "field": "prio", "values": ["1", "2", "3"], "value_type": "number", "truncated": false, "writable": true, "mode": "set" },
                { "field": "tags", "values": ["ui"], "value_type": "string", "truncated": false, "writable": true, "mode": "tags", "multi": true },
                { "field": "state", "values": ["ready", "waiting"], "value_type": "string", "truncated": false, "writable": false },
            ]);
        }
        "views" => {
            doc["rev"] = json!("rev:bbbbbb");
            doc["digest"] = json!("sha256:00000000000000bb");
            doc["views"] = json!([
                {
                    "id": "alpha.nvim/by-status", "area": "alpha.nvim", "title": "Columns by status",
                    "display": "columns", "group_by": "status", "collapsed": [],
                    "select": { "areas": [], "statuses": ["open", "doing"], "actors": [], "kinds": [], "tags": [], "plans": [] },
                    "etag": "sha256:00000000000000b1", "created": "2026-01-01", "updated": "2026-01-01",
                },
            ]);
            doc["problems"] = json!([]);
        }
        "lists" => {
            doc["lists"] = json!([
                {
                    "name": "quick-wins",
                    "source": "builtin",
                    "summary": "Quick wins",
                    "options": { "quick_win": true, "sort": "roi", "status": "open,doing" },
                },
                {
                    "name": "mine",
                    "source": "saved",
                    "desc": "small and worth it",
                    "summary": "small and worth it",
                    "options": { "effort": "<=S", "value": ">=4", "sort": "roi" },
                },
            ]);
            doc["notes"] = json!([]);
        }
        "hello" => {
            // `.fake-today`: the day the engine says it is (`today`); without it the engine says none.
            if let Ok(day) = std::fs::read_to_string(vault.join(".fake-today")) {
                doc["today"] = json!(day.trim());
            }
            // `.fake-time`: the time of day it says (`time`, HH:MM).
            if let Ok(time) = std::fs::read_to_string(vault.join(".fake-time")) {
                doc["time"] = json!(time.trim());
            }
            // `.fake-marker`: what it says of the marker file of the vault, as JSON; without it the engine tells of none.
            if let Ok(marker) = std::fs::read_to_string(vault.join(".fake-marker")) {
                doc["marker"] = serde_json::from_str(&marker).unwrap_or(Value::Null);
            }
            doc["enums"] = json!({
                "status": ["doing", "decision", "blocked", "open", "parked"],
                "kind": ["feature", "task", "bug", "idea", "research"],
                "prio": [1, 2, 3],
                "value": [1, 2, 3, 4, 5],
                "effort": ["XS", "S", "M", "L", "XL", "<n>d"],
                "actor": ["cdx", "me", "pair"],
                "category": ["bug", "docs"],
                "severity": ["low", "medium", "high", "critical"],
            });
        }
        "history" => {
            doc["digest"] = json!("sha256:00000000000000aa");
            doc["since"] = params.get("since").cloned().unwrap_or(json!("2026-01-01"));
            doc["until"] = params.get("until").cloned().unwrap_or(json!("2026-01-02"));
            doc["resolution"] = params.get("resolution").cloned().unwrap_or(json!("day"));
            if let Some(area) = params.get("area") {
                doc["area"] = area.clone();
            }
            doc["first"] = json!("2026-01-02");
            doc["last"] = json!("2026-01-02");
            doc["points"] = json!([
                { "day": "2026-01-01", "recorded": false, "done": 1, "created": 2 },
                {
                    "day": "2026-01-02", "recorded": true, "done": 0, "created": 1,
                    "open": 4,
                    "by_status": { "open": 3, "doing": 1, "blocked": 0, "decision": 0, "parked": 0 },
                    "by_state": { "ready": 2, "decision": 0, "waiting": 1, "stuck": 0, "freed": 0, "parked": 1 },
                    "with_effort": 2, "with_value": 3, "effort_days": 2.5, "value": 9
                },
            ]);
            doc["incomplete"] = json!([]);
        }
        "reports" => {
            doc["digest"] = json!("sha256:00000000000000ab");
            if let Some(area) = params.get("area") {
                doc["area"] = area.clone();
            }
            if let Some(kind) = params.get("kind") {
                doc["report_kind"] = kind.clone();
            }
            if let Some(search) = params.get("search") {
                doc["search"] = search.clone();
            }
            doc["items"] = json!([
                { "id": "alpha.nvim/2026-01-10_spike", "area": "alpha.nvim", "kind": "report", "title": "Spike",
                  "date": "2026-01-10", "file": "alpha.nvim/ROADMAP/reports/2026-01-10_spike.md", "files": [] },
                { "id": "alpha.nvim/ref/status", "area": "alpha.nvim", "kind": "reference", "title": "Status",
                  "file": "alpha.nvim/ROADMAP/nachschlagewerke/status.md", "files": [] },
            ]);
            doc["incomplete"] = json!([]);
        }
        "report" => {
            doc["digest"] = json!("sha256:00000000000000ac");
            let id = params.get("id").cloned().unwrap_or(json!("alpha.nvim/x"));
            doc["report"] = json!({ "id": id, "area": "alpha.nvim", "kind": "report", "title": "Spike",
                                    "file": "alpha.nvim/ROADMAP/reports/x.md", "files": [] });
            doc["text"] = json!("# Spike\n\nSee `alpha.nvim/t1`.\n");
            doc["text_truncated"] = json!(false);
            doc["refs"] =
                json!([{ "raw": "alpha.nvim/t1", "kind": "task", "target": "alpha.nvim/t1" }]);
        }
        "report_named_by" => {
            doc["digest"] = json!("sha256:00000000000000af");
            doc["id"] = params.get("id").cloned().unwrap_or(json!("alpha.nvim/x"));
            doc["items"] =
                json!([{ "kind": "task", "id": "alpha.nvim/t1", "title": "T1", "status": "open" }]);
            if params.get("finished") == Some(&json!(true)) {
                doc["items"].as_array_mut().expect("items").push(json!(
                    { "kind": "task", "id": "alpha.nvim/old", "title": "Old", "status": "done", "date": "2026-01-07" }
                ));
                // A test changes the finished task: the file holds its title.
                if let Ok(title) = std::fs::read_to_string(vault.join(".fake-finished-title")) {
                    doc["items"][1]["title"] = json!(title);
                }
                // `.fake-finished-extra`: lines `<id>`, further finished tasks that name it, of any area.
                if let Ok(extra) = std::fs::read_to_string(vault.join(".fake-finished-extra")) {
                    for id in extra.lines() {
                        doc["items"].as_array_mut().expect("items").push(json!(
                            { "kind": "task", "id": id, "title": "Extra", "status": "done", "date": "2026-01-07" }
                        ));
                    }
                }
            }
            doc["total"] = json!(doc["items"].as_array().map_or(0, Vec::len));
            doc["incomplete"] = json!([]);
            // `.fake-finished-broken`: the answer with the finished tasks has no list.
            if params.get("finished") == Some(&json!(true))
                && vault.join(".fake-finished-broken").exists()
            {
                doc["items"] = json!("broken");
            }
            // `.fake-finished-ms`: the read of the finished tasks takes that long; with a word after the number only
            // where the document asked for has it in its id.
            if params.get("finished") == Some(&json!(true))
                && let Ok(text) = std::fs::read_to_string(vault.join(".fake-finished-ms"))
                && let mut words = text.split_whitespace()
                && let Some(Ok(ms)) = words.next().map(str::parse::<u64>)
                && words.next().is_none_or(|word| {
                    params
                        .get("id")
                        .and_then(Value::as_str)
                        .is_some_and(|id| id.contains(word))
                })
            {
                std::thread::sleep(std::time::Duration::from_millis(ms));
            }
            // `.fake-finished-fail`: the read of the finished tasks is refused.
            if params.get("finished") == Some(&json!(true))
                && vault.join(".fake-finished-fail").exists()
            {
                doc["kind"] = json!(call.dialect.error_kind);
                doc["code"] = json!("invalid_argument");
                doc["message"] = json!("the finished tasks cannot be read");
                doc["retryable"] = json!(false);
            }
        }
        "code_places" => {
            doc["digest"] = json!("sha256:00000000000000ae");
            doc["id"] = params.get("id").cloned().unwrap_or(json!("alpha.nvim/t1"));
            doc["places"] = json!([{ "place": "lua/x.lua", "repo": "alpha.nvim", "path": "lua/x.lua",
                                     "docmap": "found", "github": "https://github.com/o/alpha.nvim",
                                     "github_file": "https://github.com/o/alpha.nvim/blob/HEAD/lua/x.lua" }]);
        }
        "chapters" => {
            doc["digest"] = json!("sha256:00000000000000ac");
            doc["id"] = params.get("id").cloned().unwrap_or(json!("alpha.nvim/t1"));
            doc["recordings"] = json!([{ "asset": "assets/videos/demo.webm", "file": "assets/videos/demo.chapters.vtt",
                                         "etag": "sha256:00000000000000c1",
                                         "chapters": [{ "start_ms": 0, "title": "Intro" },
                                                      { "start_ms": 65000, "end_ms": 90000, "title": "Budget" }],
                                         "problems": [] }]);
            doc["valid"] = json!(true);
            doc["problems"] = json!([]);
        }
        "rule" => {
            doc["digest"] = json!("sha256:00000000000000ad");
            let id = params.get("id").cloned().unwrap_or(json!("ABC-12"));
            doc["rule"] =
                json!({ "id": id, "ruleset": "work", "family": "ABC", "title": "A rule" });
            doc["text"] = json!("#### `ABC-12` - A rule\n\nIts text.\n");
            doc["text_truncated"] = json!(false);
        }
        // the names asked for are handed back, so a test sees what reached the engine
        "machines" => {
            doc["since"] = params.get("since").cloned().unwrap_or(json!("2026-01-01"));
            doc["until"] = params.get("until").cloned().unwrap_or(json!("2026-01-02"));
            if let Some(area) = params.get("area") {
                doc["area"] = area.clone();
            }
            doc["machines"] = json!([]);
        }
        "activity" => {
            if let Some(machine) = params.get("machine") {
                doc["machine"] = machine.clone();
            }
            doc["digest"] = json!("sha256:00000000000000aa");
            doc["since"] = params.get("since").cloned().unwrap_or(json!("2026-01-01"));
            doc["until"] = params.get("until").cloned().unwrap_or(json!("2026-01-02"));
            doc["by"] = params.get("by").cloned().unwrap_or(json!("day"));
            if let Some(area) = params.get("area") {
                doc["area"] = area.clone();
            }
            let row = |day: &str, created: u32, finished: u32| {
                json!({
                    "start": day, "end": day, "created": created, "finished": finished,
                    "balance": i64::from(finished) - i64::from(created),
                    "effort_days_done": 0, "done_without_effort": finished,
                    "effort_days_new": 0, "new_without_effort": created,
                    "lead_days": { "count": 0, "missing": finished },
                })
            };
            doc["rows"] = json!([row("2026-01-01", 2, 1), row("2026-01-02", 1, 0)]);
            // by session: no rows, the sessions and the pause as it was asked (a test sees what reached the engine)
            if doc["by"] == "session" {
                doc["rows"] = json!([]);
                doc["gap"] = params.get("gap").cloned().unwrap_or(json!(60));
                doc["sessions"] = json!([
                    { "start": "2026-01-01T08:12", "end": "2026-01-01T11:40", "commits": 41, "created": 2, "finished": 1 },
                    { "start": "2026-01-02T14:05", "end": "2026-01-02T14:05", "commits": 1, "created": 1, "finished": 0 },
                ]);
            }
            doc["total"] = row("2026-01-01", 3, 1);
            doc["total"]["end"] = json!("2026-01-02");
            if params.get("commits") == Some(&json!(true)) {
                doc["total"]["commits"] = json!(42);
            }
            doc["undated"] = json!(0);
            doc["incomplete"] = json!([]);
        }
        "finished" => {
            if let Some(machine) = params.get("machine") {
                doc["machine"] = machine.clone();
            }
            // An empty page that names what it was asked (`asked`), so a test sees what reached the engine.
            doc["digest"] = json!("sha256:00000000000000af");
            doc["items"] = json!([]);
            doc["total"] = json!(0);
            doc["offset"] = params.get("offset").cloned().unwrap_or(json!(0));
            doc["limit"] = params.get("limit").cloned().unwrap_or(json!(100));
            doc["undated"] = json!(0);
            doc["stats"] = json!({ "effort_days": 0, "without_effort": 0, "by_area": [], "by_kind": [],
                                   "by_prio": [], "by_month": [], "by_week": [] });
            doc["incomplete"] = json!([]);
            doc["asked"] = json!(params);
        }
        "waits" => {
            doc["rev"] = json!("rev:aaaaaa");
            doc["digest"] = json!("sha256:00000000000000aa");
            doc["parked"] = json!(4);
            doc["without_reason"] = json!(1);
            doc["invalid"] = json!(0);
            doc["keys"] = json!([
                { "key": "mac", "count": 2, "areas": ["alpha.nvim", "beta.nvim"] },
                { "key": "vendor", "count": 1, "areas": ["alpha.nvim"] },
            ]);
            doc["incomplete"] = json!([]);
        }
        "claims_refresh" => {
            doc["digest"] = json!("sha256:00000000000000aa");
            doc["shared"] = json!(true);
            doc["reached"] = json!(true);
            doc["as_of"] = json!("2026-12-25T09:00:00Z");
            doc["age"] = json!(0);
            doc["claims_rev"] =
                json!(std::fs::read_to_string(vault.join(".fake-claims-rev")).unwrap_or_default());
        }
        "work_order" => {
            doc["rev"] = json!("rev:aaaaaa");
            doc["digest"] = json!("sha256:00000000000000ab");
            doc["area"] = params.get("area").cloned().unwrap_or(json!(""));
            doc["variant"] = params.get("variant").cloned().unwrap_or(json!("default"));
            doc["entries"] = json!([
                { "id": "alpha.nvim/first", "why": "prio 1, value 4 for S", "actor": "cdx" },
                { "id": "alpha.nvim/second", "why": "prio 2, set by hand", "claimed_by": "someone" },
            ]);
            doc["held"] = json!([
                { "id": "alpha.nvim/held", "code": "external", "why": "waits for beta.nvim/other",
                  "waits_for": ["beta.nvim/other"] },
            ]);
            doc["incomplete"] = json!([]);
            doc["asked"] = json!(params);
        }
        "links" => {
            doc["rev"] = json!("rev:aaaaaa");
            doc["digest"] = json!("sha256:00000000000000aa");
            doc["edge_count"] = json!(1);
            doc["truncated"] = json!(false);
            doc["pairs"] = json!([{
                "a": "alpha.nvim",
                "b": "beta.nvim",
                "count": 1,
                "kinds": { "blocked_by": 1 },
                "edges": [{
                    "from": "beta.nvim/two",
                    "from_area": "beta.nvim",
                    "to": "alpha.nvim/one",
                    "to_area": "alpha.nvim",
                    "kind": "blocked_by",
                }],
            }]);
            doc["tasks"] = json!([{ "id": "beta.nvim/two", "areas": ["alpha.nvim", "beta.nvim"] }]);
            doc["incomplete"] = json!([]);
        }
        "areas" => {
            let mut areas = vec![
                json!({ "name": "alpha.nvim", "open": 1 }),
                json!({ "name": "beta.nvim", "open": 0 }),
                json!({ "name": "secret-area", "open": 2 }),
            ];
            areas.extend(
                extra_areas(vault)
                    .into_iter()
                    .map(|name| json!({ "name": name, "open": 0 })),
            );
            // A vault without one area (the wrong folder): `<vault>/.fake-areas-none`.
            if vault.join(".fake-areas-none").exists() {
                areas.clear();
            }
            // The areas are the folders of the vault, as the engine reads them: `<vault>/.fake-areas-folders`.
            if vault.join(".fake-areas-folders").exists() {
                let mut names: Vec<String> = std::fs::read_dir(vault)
                    .into_iter()
                    .flatten()
                    .flatten()
                    .filter(|e| {
                        e.path().join("ROADMAP").is_dir() || e.path().join("Backlog").is_dir()
                    })
                    .map(|e| e.file_name().to_string_lossy().into_owned())
                    .collect();
                names.sort();
                areas = names
                    .into_iter()
                    .map(|name| json!({ "name": name, "open": 0 }))
                    .collect();
            }
            doc["areas"] = json!(areas);
        }
        // An area asked for that the engine does not know (any more): the whole read is refused, as the engine does.
        "learn_history" | "learn_questions"
            if params
                .get("areas")
                .and_then(Value::as_array)
                .is_some_and(|asked| {
                    asked
                        .iter()
                        .filter_map(Value::as_str)
                        .any(|a| !known_area(vault, a))
                }) =>
        {
            doc["kind"] = json!(call.dialect.error_kind);
            doc["code"] = json!("not_found");
            doc["message"] = json!("unknown area");
            doc["retryable"] = json!(false);
        }
        // `.fake-meeting-refused`: every `meeting` is refused with `invalid_argument` and a message naming a file of the
        // vault (wording a phone must never see).
        "meeting" if vault.join(".fake-meeting-refused").exists() => {
            doc["kind"] = json!(call.dialect.error_kind);
            doc["code"] = json!("invalid_argument");
            doc["message"] = json!(
                "broken front matter in C:/private/vault/alpha.nvim/ROADMAP/meetings/standup.md"
            );
            doc["retryable"] = json!(false);
        }
        // `.fake-meetings`: lines `<id>`, the meetings of the vault. With the file, `meeting` answers one of them as that
        // meeting and anything else `not_found`; without it, the plain document (a test merges its own).
        "meeting" if vault.join(".fake-meetings").exists() => {
            let id = params.get("id").and_then(Value::as_str).unwrap_or("");
            let known = std::fs::read_to_string(vault.join(".fake-meetings"))
                .is_ok_and(|text| text.lines().any(|line| line.trim() == id));
            if known {
                let area = id.split_once('/').map_or("", |(a, _)| a);
                doc["meeting"] = json!({ "id": id, "area": area, "title": "Meeting", "status": "planned",
                                         "date": "2026-11-24", "etag": "e1" });
                doc["body"] = json!("");
            } else {
                doc["kind"] = json!(call.dialect.error_kind);
                doc["code"] = json!("not_found");
                doc["message"] = json!("no such meeting");
                doc["retryable"] = json!(false);
            }
        }
        "task" => {
            let id = params.get("id").and_then(Value::as_str).unwrap_or("");
            let not_a_task = std::fs::read_to_string(vault.join(".fake-not-tasks"))
                .is_ok_and(|text| text.lines().any(|line| line.trim() == id));
            if id == "alpha.nvim/missing" || not_a_task {
                doc["kind"] = json!(call.dialect.error_kind);
                doc["code"] = json!("not_found");
                doc["message"] = json!("no such task");
                doc["retryable"] = json!(false);
            } else if params.get("finished").and_then(Value::as_bool) == Some(true) {
                // A finished task only where the vault names its file, as the engine finds one in the Backlog.
                if let Ok(file) = std::fs::read_to_string(vault.join(".fake-task-done-file")) {
                    doc["task"] = json!({ "id": id, "status": "done", "file": file.trim() });
                    doc["finished"] = json!(true);
                    doc["body"] = json!("");
                } else {
                    doc["kind"] = json!(call.dialect.error_kind);
                    doc["code"] = json!("not_found");
                    doc["message"] = json!("no such finished task");
                    doc["retryable"] = json!(false);
                }
            } else {
                doc["task"] = json!({ "id": id });
                if let Ok(file) = std::fs::read_to_string(vault.join(".fake-task-file")) {
                    doc["task"]["file"] = json!(file.trim());
                }
                if let Ok(model) = std::fs::read_to_string(vault.join(".fake-task-model")) {
                    doc["task"]["model"] = json!(model.trim());
                }
                // The text the vault gives every task (`.fake-task-body`) and its refs (`.fake-task-refs`, one per line).
                doc["body"] = json!(
                    std::fs::read_to_string(vault.join(".fake-task-body")).unwrap_or_default()
                );
                if let Ok(refs) = std::fs::read_to_string(vault.join(".fake-task-refs")) {
                    doc["task"]["refs"] = json!(refs.lines().collect::<Vec<_>>());
                }
                // The state the task was read in follows the snapshot, in another form than the
                // snapshot's, as the engine's is.
                if let Some(n) = state(vault) {
                    doc["rev"] = json!(format!("rev:t{n:05x}"));
                }
            }
        }
        "intent" => {
            // What the engine does with an intent, in short: a foreign action is refused, `tasks.show` shows a task
            // that is there, `tasks.new` would create unless the vault names the finding as known (`.fake-finding`).
            let intent = params.get("intent").cloned().unwrap_or(Value::Null);
            let action = intent["action"].as_str().unwrap_or("");
            let said_yes = params.get("yes").is_some();
            if said_yes || !matches!(action, "tasks.new" | "tasks.show") {
                doc["kind"] = json!(call.dialect.error_kind);
                doc["code"] = json!("invalid_argument");
                doc["message"] = json!(if said_yes {
                    "the hub said yes".to_owned()
                } else {
                    format!("intent refused: action '{action}' is not offered")
                });
                doc["retryable"] = json!(false);
            } else if action == "tasks.show" {
                let id = intent["target"]["id"].as_str().unwrap_or("");
                doc["action"] = json!(action);
                doc["id"] = json!(id);
                doc["outcome"] = json!(if id == "alpha.nvim/t1" {
                    "shown"
                } else {
                    "not_found"
                });
            } else {
                let fp = intent["finding"]["fp"].as_str().unwrap_or("");
                let known =
                    std::fs::read_to_string(vault.join(".fake-finding")).unwrap_or_default();
                doc["action"] = json!(action);
                doc["area"] = intent["finding"]["area"].clone();
                doc["title"] = intent["finding"]["title"].clone();
                if !fp.is_empty() && known.trim() == fp {
                    doc["outcome"] = json!("exists");
                    doc["id"] = json!("alpha.nvim/t1");
                } else {
                    doc["outcome"] = json!("would_create");
                }
            }
        }
        "agent_answer" => {
            let output = params.get("output").and_then(Value::as_str).unwrap_or("");
            if output == "broken" {
                doc["kind"] = json!(call.dialect.error_kind);
                doc["code"] = json!("invalid_argument");
                doc["message"] = json!("the answer has no review block");
                doc["retryable"] = json!(false);
            } else {
                doc["answer_kind"] = params.get("kind").cloned().unwrap_or(Value::Null);
                doc["sections"] = json!([{ "heading": "## Prüfung", "text": output }]);
                if output.contains("follow-up") {
                    doc["follow_up"] = json!({ "title": "Document it" });
                }
            }
        }
        "next" | "order" | "list" => {
            doc["echoed"] = params.clone();
        }
        "done_preview" => {
            let id = params.get("id").and_then(Value::as_str).unwrap_or("");
            doc["id"] = json!(id);
            doc["confirm"] = json!("confirm-fake");
        }
        "ops" => {
            // Every operation `changed` the task it names, and a real run moves the state on, as
            // a write moves the vault.
            let dry = params.get("dry_run").and_then(Value::as_bool) == Some(true);
            let conflict = vault.join(".fake-ops-conflict").exists();
            if let Some(dir) = params.get("upload_dir").and_then(Value::as_str) {
                let op = &params["ops"][0];
                let name = op["name"].as_str().unwrap_or("");
                let file = Path::new(dir).join(op["upload"].as_str().unwrap_or(""));
                let bytes = std::fs::read(file).map_or(0, |b| b.len());
                let _ = std::fs::write(vault.join(".fake-upload"), format!("{name} {bytes}"));
                // Each request's `exact` (dry run or not), one line each.
                if let Ok(mut file) = std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(vault.join(".fake-exact"))
                {
                    let _ = writeln!(file, "{dry} {}", op["exact"]);
                }
            }
            if let Some(dirs) = params.get("attach_dirs") {
                let _ = std::fs::write(vault.join(".fake-attach-dirs"), dirs.to_string());
            }
            let ops = params
                .get("ops")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let results: Vec<Value> = ops
                .iter()
                .enumerate()
                .map(|(i, op)| {
                    let id = op
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or("alpha.nvim/new");
                    if conflict {
                        return json!({
                            "n": i + 1,
                            "op": op.get("op").cloned().unwrap_or(Value::Null),
                            "id": id,
                            "ok": false,
                            "outcome": "failed",
                            "changed_ids": [],
                            "error": { "code": "conflict", "message": "the file changed since it was read", "retryable": true },
                        });
                    }
                    if id == "alpha.nvim/missing" {
                        return json!({
                            "n": i + 1,
                            "op": op.get("op").cloned().unwrap_or(Value::Null),
                            "id": id,
                            "ok": false,
                            "outcome": "failed",
                            "changed_ids": [],
                            "error": { "code": "not_found", "message": "no such open task", "retryable": false },
                        });
                    }
                    json!({
                        "n": i + 1,
                        "op": op.get("op").cloned().unwrap_or(Value::Null),
                        "id": id,
                        "ok": true,
                        "outcome": if dry { "would_change" } else { "changed" },
                        "changed_ids": if dry { json!([]) } else { json!([id]) },
                    })
                })
                .collect();
            // Only a vault that keeps a state moves: a test that has none must not leave a file
            // behind (a vault may be the temp dir).
            if !dry
                && !conflict
                && let Some(n) = state(vault)
            {
                let _ = std::fs::write(vault.join(".fake-n"), (n + 1).to_string());
            }
            doc["digest"] = json!("sha256:0000000000000001");
            doc["dry_run"] = json!(dry);
            doc["ok"] = json!(!conflict);
            doc["results"] = json!(results);
            if let Some(id) = params.get("client_op_id") {
                doc["client_op_id"] = id.clone();
            }
        }
        _ => {}
    }
    // `.fake-merge-<method>.json`: an object whose keys are put into the answer of that method; `each_result` is put
    // into every entry of `results` (ops), `by_area` holds per area (`""`: the whole vault) what `next` answers.
    if let Some(merge) =
        std::fs::read_to_string(vault.join(format!(".fake-merge-{}.json", call.method)))
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .and_then(|v| v.as_object().cloned())
    {
        let merge_later = merge.get("paged_items_later").cloned();
        for (key, value) in merge {
            match key.as_str() {
                "paged_items_later" => {}
                "each_result" => {
                    if let Some(entries) = doc["results"].as_array_mut() {
                        for entry in entries {
                            for (k, v) in value.as_object().into_iter().flatten() {
                                entry[k] = v.clone();
                            }
                        }
                    }
                }
                // `paged_items`: the whole list, answered a page at a time by `offset` and `limit` (100 without one),
                // with `next_offset` while there is more, as the engine pages `contacts`. A `finished` asked with
                // `area` pages the entries of that area only, as the engine does. `paged_items_later`
                // (`{ "call": n, "items": [...] }`): from the n-th question of the method on (counted in
                // `.fake-calls-<method>`), that list is paged instead (the list changed between two pages).
                "paged_items" => {
                    let asked =
                        std::fs::read_to_string(vault.join(format!(".fake-calls-{}", call.method)))
                            .map_or(0, |t| t.lines().count());
                    let later = merge_later.as_ref().filter(|l| {
                        l["call"]
                            .as_u64()
                            .is_some_and(|n| usize::try_from(n).is_ok_and(|n| asked >= n))
                    });
                    let mut all = later
                        .map_or(&value, |l| &l["items"])
                        .as_array()
                        .cloned()
                        .unwrap_or_default();
                    if call.method == "finished"
                        && let Some(area) = params.get("area").and_then(Value::as_str)
                    {
                        all.retain(|entry| entry["area"].as_str() == Some(area));
                    }
                    let offset = params.get("offset").and_then(Value::as_u64).unwrap_or(0);
                    let limit = params.get("limit").and_then(Value::as_u64).unwrap_or(100);
                    let from = usize::try_from(offset).unwrap_or(usize::MAX).min(all.len());
                    let to = from
                        .saturating_add(usize::try_from(limit).unwrap_or(usize::MAX))
                        .min(all.len());
                    doc["items"] = Value::Array(all[from..to].to_vec());
                    doc["total"] = json!(all.len());
                    doc["offset"] = json!(offset);
                    doc["limit"] = json!(limit);
                    if to < all.len() {
                        doc["next_offset"] = json!(to);
                    }
                }
                "by_area" => {
                    let area = params.get("area").and_then(Value::as_str).unwrap_or("");
                    for (k, v) in value[area].as_object().into_iter().flatten() {
                        doc[k] = v.clone();
                    }
                }
                _ => doc[key] = value,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dialect::TASKS;

    fn call<'a>(method: &'a str, vault: &str, params: &'a Value) -> Call<'a> {
        Call {
            dialect: &TASKS,
            method,
            params,
            vault: vault.to_owned(),
        }
    }

    #[test]
    fn areas_and_next_without_a_vault_leave_no_count_in_the_working_folder() {
        let params = Value::Null;
        for method in ["areas", "next"] {
            let stray = std::env::current_dir()
                .unwrap()
                .join(format!(".fake-calls-{method}"));
            let existed = stray.exists();
            tasks_before(&call(method, "", &params));
            let written = !existed && stray.exists();
            if written {
                let _ = std::fs::remove_file(&stray);
            }
            assert!(!written, "a call without a vault wrote {}", stray.display());
        }
    }

    #[test]
    fn areas_and_next_are_counted_in_the_vault_of_the_test() {
        let dir =
            std::env::temp_dir().join(format!("hub-testkit-fake-calls-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(".fake-n"), "2").unwrap();
        let params = Value::Null;
        let vault = dir.to_string_lossy().into_owned();
        tasks_before(&call("areas", &vault, &params));
        tasks_before(&call("areas", &vault, &params));
        tasks_before(&call("next", &vault, &params));
        let count = |m: &str| {
            std::fs::read_to_string(dir.join(format!(".fake-calls-{m}")))
                .map(|t| t.lines().count())
                .unwrap_or(0)
        };
        let (areas, next) = (count("areas"), count("next"));
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!((areas, next), (2, 1));
    }

    #[test]
    fn areas_and_next_in_a_folder_without_a_state_leave_no_count() {
        // The folder exists, as the job's temp folder does, but it is no vault of a test.
        let dir = std::env::temp_dir().join(format!(
            "hub-testkit-fake-calls-plain-{}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let params = Value::Null;
        let vault = dir.to_string_lossy().into_owned();
        tasks_before(&call("areas", &vault, &params));
        tasks_before(&call("next", &vault, &params));
        let left: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok().map(|e| e.file_name()))
            .collect();
        let _ = std::fs::remove_dir_all(&dir);
        assert!(left.is_empty(), "the fake wrote {left:?}");
    }
}
