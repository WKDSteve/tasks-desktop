//! What a paired phone is given (appkit `MOB-02`, docs/MOBILE.md "Data classes, fail closed"): the hub cuts, never the
//! phone. A route released for devices answers a device only with the areas of the class `public` or `internal`; an
//! area without a class, or a private one, stays on the PC. The PC (`Caller::Pc`) gets the documents as the engine
//! wrote them.
//!
//! The cut keeps what it names, not what it does not know: a task is copied field by field from a list of fields that
//! carry nothing of another task (no path, no reference, no problem text), and a list of ids keeps only the ids of
//! released areas. A new field of the engine reaches a phone only once it is named here.
//!
//! No document tells the state of the whole vault: its `rev` and `digest` move with every change, also in an area the
//! phone may not see. A snapshot gets a `rev` of its own, made over what the phone is given (`device_rev`); the other
//! documents get none.

use serde_json::{Map, Value};

use crate::classes::{AreaPolicy, Shown};

pub(crate) mod lists;

/// Is `area` released for a device?
pub(crate) fn released(classes: &AreaPolicy, area: &str) -> bool {
    matches!(classes.shown(area), Shown::Public | Shown::Internal)
}

/// The area of a task id (`<area>/<slug>`).
fn area_of(id: &str) -> Option<&str> {
    id.split_once('/').map(|(area, _)| area)
}

/// Is `id` a task of a released area?
pub(crate) fn released_id(classes: &AreaPolicy, id: &str) -> bool {
    area_of(id).is_some_and(|area| released(classes, area))
}

/// The fields of a task entry a phone is given; each holds only something of this task.
const TASK_FIELDS: &[&str] = &[
    "id",
    "area",
    "slug",
    "title",
    "status",
    "kind",
    "prio",
    "order",
    "effort",
    "effort_days",
    "value",
    "roi",
    "actor",
    "severity",
    "waits_for",
    "created",
    "updated",
    "remind",
    "remind_at",
    "due",
    "start",
    "repeat",
    "repeat_step",
    "repeat_from",
    "phase",
    "done_in",
    "tags",
    "category",
    "summary",
    "folder",
    "valid",
    "open_questions",
    // The places in code it names (`code:`): the phone shows them read only (section "Betrifft", `GET code`).
    "code",
    "etag",
];

/// The fields of a claim (who works on the task now) a phone is given, with `where` and the title of the chat
/// (`claim_entry`). Not its `ip`, and not the id of the chat: the phone shows neither, and an address or an id that
/// opens a chat has no business on it.
const CLAIM_FIELDS: &[&str] = &["by", "since", "until", "expired", "host", "role", "on"];

/// The fields of a task entry that name other tasks: only the released ones stay.
const TASK_ID_LISTS: &[&str] = &["blocked_by", "after"];

/// The fields of the head of a document (who wrote it, when). Not its `rev` and `digest`: those are of the whole vault.
const HEAD_FIELDS: &[&str] = &["kind", "schema", "plugin", "engine", "generated_at"];

/// A `rev` for a phone: a hash over what it is given, so it moves only with that (`sha256:` and 32 hex digits).
fn device_rev(doc: &Value) -> String {
    use sha2::{Digest, Sha256};
    let hash = Sha256::digest(doc.to_string().as_bytes());
    let hex: String = hash[..16].iter().map(|b| format!("{b:02x}")).collect();
    format!("sha256:{hex}")
}

fn copy(from: &Value, fields: &[&str]) -> Map<String, Value> {
    let mut out = Map::new();
    for field in fields {
        if let Some(value) = from.get(*field) {
            out.insert((*field).to_owned(), value.clone());
        }
    }
    out
}

fn ids(classes: &AreaPolicy, list: &Value) -> Value {
    Value::Array(
        list.as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter(|id| id.as_str().is_some_and(|id| released_id(classes, id)))
            .cloned()
            .collect(),
    )
}

/// The claim of a task for a phone, or `None` when there is none: a task shows as in progress there while it holds.
fn claim_entry(claim: &Value) -> Option<Value> {
    claim.as_object()?;
    let mut out = copy(claim, CLAIM_FIELDS);
    let place = copy(&claim["where"], &["repo", "worktree", "branch", "text"]);
    if !place.is_empty() {
        out.insert("where".to_owned(), Value::Object(place));
    }
    let chat = copy(&claim["session"], &["title"]);
    if !chat.is_empty() {
        out.insert("session".to_owned(), Value::Object(chat));
    }
    Some(Value::Object(out))
}

/// A task entry for a phone, or `None` when its area is not released. `plans`: the ids of the plans and projects the
/// phone is given (`released_plans`); a plan the task plays into (`touches`) stays only when it is one of them.
pub(crate) fn task_entry(classes: &AreaPolicy, task: &Value, plans: &[String]) -> Option<Value> {
    let id = task["id"].as_str()?;
    let area = task["area"].as_str().or_else(|| area_of(id))?;
    if !released(classes, area) || !released_id(classes, id) {
        return None;
    }
    let mut out = copy(task, TASK_FIELDS);
    for field in TASK_ID_LISTS {
        if let Some(list) = task.get(*field) {
            out.insert((*field).to_owned(), ids(classes, list));
        }
    }
    if let Some(claim) = claim_entry(&task["claim"]) {
        out.insert("claim".to_owned(), claim);
    }
    // What a routine waits for (`repeat_after`: a task, a path or a point of one) names another file: only one of a
    // released area stays. Without it the phone sees a routine with no due date, which is what it is.
    if let Some(after) = task["repeat_after"]
        .as_str()
        .filter(|after| released_id(classes, after))
    {
        out.insert("repeat_after".to_owned(), Value::from(after));
    }
    // The plan and the project of a task are not in `TASK_FIELDS`: a task of a released area may belong to a plan of a
    // private one, whose name would tell of it. A phone sees the plans of the snapshot (`plans`), not which task is in
    // which.
    // The plans it plays into (`touches`, never a membership): only those the phone is given, the field gone when none
    // is left.
    keep_touches(&mut out, task.get("touches"), |plan| {
        plans.iter().any(|known| known == plan)
    });
    Some(Value::Object(out))
}

/// Put into `out` the `touches` of `list` (plan ids) that `known` lets through, each once in its order; none at all
/// leaves the field out (the engine writes it only when it names some).
fn keep_touches(out: &mut Map<String, Value>, list: Option<&Value>, known: impl Fn(&str) -> bool) {
    out.remove("touches");
    let mut kept: Vec<Value> = Vec::new();
    for plan in list
        .and_then(Value::as_array)
        .map_or(&[][..], Vec::as_slice)
    {
        if plan.as_str().is_some_and(&known) && !kept.contains(plan) {
            kept.push(plan.clone());
        }
    }
    if !kept.is_empty() {
        out.insert("touches".to_owned(), Value::Array(kept));
    }
}

/// The fields of a finished task (`tasks.finished`) a phone is given; each holds only something of this task. Left out:
/// its file (`file`), its plan (a plan of a private area would tell of it, as with `task_entry`), its commits, its CI
/// state, its learning point (`point` names a path) and why it ended so (`outcome_reason`, free text).
const FINISHED_FIELDS: &[&str] = &[
    "id",
    "area",
    "slug",
    "title",
    "done",
    "created",
    "start",
    "started",
    "due",
    "updated",
    "remind",
    "actor",
    "category",
    "severity",
    "kind",
    "prio",
    "effort",
    "effort_days",
    "value",
    "tags",
    "phase",
    "outcome",
    "xp",
];

/// A finished task for a phone, or `None` when its area is not released.
pub(crate) fn finished_entry(classes: &AreaPolicy, task: &Value) -> Option<Value> {
    let id = task["id"].as_str()?;
    let area = task["area"].as_str()?;
    if area_of(id) != Some(area) || !released(classes, area) {
        return None;
    }
    Some(Value::Object(copy(task, FINISHED_FIELDS)))
}

/// The head of `tasks.finished` for a phone: who wrote it and when, the areas it could not read that are released. Not
/// its `digest` (of the whole vault), `total`, `undated` or `stats` (they count every area): the route counts again
/// over what it gives.
pub(crate) fn finished_head(classes: &AreaPolicy, doc: &Value) -> Map<String, Value> {
    let mut out = copy(doc, HEAD_FIELDS);
    let incomplete: Vec<Value> = doc["incomplete"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|a| a.as_str().is_some_and(|a| released(classes, a)))
        .cloned()
        .collect();
    out.insert("incomplete".to_owned(), Value::Array(incomplete));
    out
}

/// Is this plan (or project) one a phone may know: its own area (the area of its id, where its file is) and every area
/// it holds released (what is made of several areas has the class of the highest of them).
fn released_plan(classes: &AreaPolicy, plan: &Value) -> bool {
    let areas = plan["areas"].as_array().map_or(&[][..], Vec::as_slice);
    plan["id"]
        .as_str()
        .is_some_and(|id| released_id(classes, id))
        && !areas.is_empty()
        && areas
            .iter()
            .all(|a| a.as_str().is_some_and(|a| released(classes, a)))
}

/// The plans (or projects) a phone is given, with their own fields only. What a plan names outside itself stays only
/// when the phone may know it too: its target (a task) when that task is of a released area, its project when that
/// project is given too (`projects`); otherwise the field is left out.
fn plans(classes: &AreaPolicy, list: &Value, projects: &[String]) -> Vec<Value> {
    list.as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|plan| released_plan(classes, plan))
        .map(|plan| {
            let mut out = copy(plan, PLAN_FIELDS);
            if out
                .get("target")
                .is_some_and(|t| !t.as_str().is_some_and(|t| released_id(classes, t)))
            {
                out.remove("target");
            }
            if out
                .get("project")
                .is_some_and(|p| !p.as_str().is_some_and(|p| projects.iter().any(|k| k == p)))
            {
                out.remove("project");
            }
            Value::Object(out)
        })
        .collect()
}

/// The ids of the plans (or projects) of `list` a phone may know.
fn plan_ids(classes: &AreaPolicy, list: &Value) -> Vec<String> {
    list.as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|plan| released_plan(classes, plan))
        .filter_map(|plan| plan["id"].as_str().map(str::to_owned))
        .collect()
}

const PLAN_FIELDS: &[&str] = &[
    "id",
    "title",
    "status",
    "areas",
    "target",
    "phase_order",
    "gate",
    "project",
    "phase",
    "etag",
    "valid",
];

/// `tasks.snapshot` for a phone: the tasks, areas, reminders, plans and projects of released areas, and the counts of
/// what is left. The head of the plan (paths, cycles, conflicts, warnings), the estimate and the folders that could not
/// be read stay on the PC.
pub(crate) fn snapshot(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(doc, HEAD_FIELDS);
    let given = released_plans(classes, doc);
    let tasks: Vec<Value> = doc["tasks"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|t| task_entry(classes, t, &given))
        .collect();
    let areas: Vec<Value> = doc["areas"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|a| a["name"].as_str().is_some_and(|n| released(classes, n)))
        .cloned()
        .collect();
    let unlisted: Vec<Value> = doc["unlisted"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|u| u["id"].as_str().is_some_and(|id| released_id(classes, id)))
        .map(|u| Value::Object(copy(u, &["id", "status", "code"])))
        .collect();
    let mut by_status = Map::new();
    for task in &tasks {
        if let Some(status) = task["status"].as_str() {
            let n = by_status.get(status).and_then(Value::as_u64).unwrap_or(0);
            by_status.insert(status.to_owned(), Value::from(n + 1));
        }
    }
    out.insert(
        "counts".to_owned(),
        serde_json::json!({ "listed": tasks.len(), "unlisted": unlisted.len(), "by_status": by_status }),
    );
    if let Some(reminders) = doc["reminders"].as_array() {
        let kept: Vec<Value> = reminders
            .iter()
            .filter(|r| r["id"].as_str().is_some_and(|id| released_id(classes, id)))
            .map(|r| {
                Value::Object(copy(
                    r,
                    &[
                        "id",
                        "area",
                        "title",
                        "remind",
                        "remind_at",
                        "etag",
                        "done_in",
                    ],
                ))
            })
            .collect();
        out.insert("reminders".to_owned(), Value::Array(kept));
    }
    if let Some(groups) = doc["area_groups"].as_array() {
        let kept: Vec<Value> = groups
            .iter()
            .filter_map(|g| {
                let members = g["members"].as_array()?;
                // A group with a member that is not released would tell its counts of that member: it stays on the PC.
                members
                    .iter()
                    .all(|m| m.as_str().is_some_and(|m| released(classes, m)))
                    .then(|| g.clone())
            })
            .collect();
        out.insert("area_groups".to_owned(), Value::Array(kept));
    }
    let projects = plan_ids(classes, &doc["projects"]);
    let mut kept_plans = plans(classes, &doc["plans"], &projects);
    touched(classes, doc, &given, &mut kept_plans);
    out.insert("plans".to_owned(), Value::Array(kept_plans));
    // A project names no project; its `project` field, if any, is dropped as one not given.
    out.insert(
        "projects".to_owned(),
        Value::Array(plans(classes, &doc["projects"], &[])),
    );
    out.insert("areas".to_owned(), Value::Array(areas));
    out.insert("unlisted".to_owned(), Value::Array(unlisted));
    out.insert("tasks".to_owned(), Value::Array(tasks));
    let rev = device_rev(&Value::Object(out.clone()));
    out.insert("rev".to_owned(), Value::from(rev));
    Value::Object(out)
}

/// The `touches` and `touched_by` of the plans a phone is given (capability `touches`), from what it is given only: a
/// plan it plays into and a plan that plays into it stay when the phone is given that plan (`given`), a task that plays
/// into it when the task is of a released area. `open` is counted again over those (the open tasks of the snapshot of a
/// released area that name the plan, and the members of the plans that stay), never the engine's count, which holds
/// the tasks of every area. Nothing left: the field is left out, as the engine leaves it out.
fn touched(classes: &AreaPolicy, doc: &Value, given: &[String], kept: &mut [Value]) {
    let is_given = |plan: &str| given.iter().any(|known| known == plan);
    let source: Map<String, Value> = doc["plans"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|p| Some((p["id"].as_str()?.to_owned(), p.clone())))
        .collect();
    let open_tasks: Vec<&Value> = doc["tasks"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|t| {
            t["id"]
                .as_str()
                .is_some_and(|id| released_id(classes, id) && t["area"].as_str() == area_of(id))
        })
        .collect();
    for plan in kept.iter_mut() {
        let Some(id) = plan["id"].as_str().map(str::to_owned) else {
            continue;
        };
        let Some(from) = source.get(&id) else {
            continue;
        };
        let Some(map) = plan.as_object_mut() else {
            continue;
        };
        keep_touches(map, from.get("touches"), |p| is_given(p));
        map.remove("touched_by");
        let by = &from["touched_by"];
        let list = |key: &str, keep: &dyn Fn(&str) -> bool| -> Vec<String> {
            by[key]
                .as_array()
                .map_or(&[][..], Vec::as_slice)
                .iter()
                .filter_map(Value::as_str)
                .filter(|x| keep(x))
                .map(str::to_owned)
                .collect()
        };
        let plans_in = list("plans", &|p| is_given(p));
        let tasks_in = list("tasks", &|t| released_id(classes, t));
        if plans_in.is_empty() && tasks_in.is_empty() {
            continue;
        }
        let open = open_tasks
            .iter()
            .filter(|t| {
                let id = t["id"].as_str().unwrap_or_default();
                tasks_in.iter().any(|x| x == id)
                    || t["plan"]
                        .as_str()
                        .is_some_and(|p| plans_in.iter().any(|x| x == p))
            })
            .count();
        map.insert(
            "touched_by".to_owned(),
            serde_json::json!({ "plans": plans_in, "tasks": tasks_in, "open": open }),
        );
    }
}

/// A brief of a task (`tasks.next`) for a phone, or `None`.
fn brief(classes: &AreaPolicy, task: &Value) -> Option<Value> {
    let id = task["id"].as_str()?;
    released_id(classes, id).then(|| {
        Value::Object(copy(
            task,
            &["id", "title", "status", "prio", "effort", "reason"],
        ))
    })
}

/// `tasks.next` for a phone: the proposals of released areas (the first of them leads); the counts of the vault, which
/// hold every area, stay on the PC.
pub(crate) fn next(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(doc, HEAD_FIELDS);
    let mut picks: Vec<Value> = std::iter::once(&doc["task"])
        .chain(
            doc["alternatives"]
                .as_array()
                .map_or(&[][..], Vec::as_slice),
        )
        .filter_map(|t| brief(classes, t))
        .collect();
    let cdx: Vec<Value> = doc["cdx"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|t| brief(classes, t))
        .collect();
    if !picks.is_empty() {
        out.insert("task".to_owned(), picks.remove(0));
    }
    out.insert("alternatives".to_owned(), Value::Array(picks));
    out.insert("cdx".to_owned(), Value::Array(cdx));
    out.insert("freed".to_owned(), ids(classes, &doc["freed"]));
    Value::Object(out)
}

/// The proposals of a cut `tasks.next`, in order: its pick, then its alternatives.
pub(crate) fn next_picks(cut: &Value) -> Vec<Value> {
    std::iter::once(&cut["task"])
        .filter(|t| t.is_object())
        .chain(
            cut["alternatives"]
                .as_array()
                .map_or(&[][..], Vec::as_slice),
        )
        .cloned()
        .collect()
}

/// Put `picks` into a cut `tasks.next`: the first leads, the rest are the alternatives.
pub(crate) fn set_picks(cut: &mut Value, mut picks: Vec<Value>) {
    let Some(map) = cut.as_object_mut() else {
        return;
    };
    map.remove("task");
    if !picks.is_empty() {
        map.insert("task".to_owned(), picks.remove(0));
    }
    map.insert("alternatives".to_owned(), Value::Array(picks));
}

/// `tasks.task` for a phone, or `None` (the hub answers `not_found`) when the task is not of a released area. `plans`:
/// the plans and projects the phone is given (`released_plans`), for `touches`.
pub(crate) fn task(classes: &AreaPolicy, doc: &Value, plans: &[String]) -> Option<Value> {
    let entry = task_entry(classes, &doc["task"], plans)?;
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "body",
            "body_truncated",
            "steps",
            "questions",
        ],
    );
    out.insert("task".to_owned(), entry);
    Some(Value::Object(out))
}

/// The fields of a place in code a phone is given (`tasks.code_places`): what it shows, nothing the engine may add.
const CODE_PLACE_FIELDS: &[&str] = &[
    "place",
    "repo",
    "path",
    "name",
    "docmap",
    "github",
    "github_file",
];

/// `tasks.code_places` for a phone (the task is of a released area, the route checked it): the head without the
/// vault and its `digest`, the id, and of each place only the fields it shows; `open` is the PC's, a phone opens nothing.
pub(crate) fn code_places(doc: &Value) -> Value {
    let mut out = copy(doc, HEAD_FIELDS);
    if let Some(id) = doc.get("id") {
        out.insert("id".to_owned(), id.clone());
    }
    let places: Vec<Value> = doc["places"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .map(|place| {
            let mut p = copy(place, CODE_PLACE_FIELDS);
            p.insert("open".to_owned(), Value::Bool(false));
            Value::Object(p)
        })
        .collect();
    out.insert("places".to_owned(), Value::Array(places));
    Value::Object(out)
}

/// The fields of a report in the list: no path of the vault, no files beside it (a phone has no file view).
const REPORT_FIELDS: &[&str] = &["id", "area", "kind", "title", "date"];

/// A report of a released area, cut to what the phone shows. The area is the one of the id; an entry that names another
/// one is not given.
fn report_entry(classes: &AreaPolicy, entry: &Value) -> Option<Value> {
    let id = entry["id"].as_str()?;
    if !released_id(classes, id) || entry["area"].as_str() != area_of(id) {
        return None;
    }
    Some(Value::Object(copy(entry, REPORT_FIELDS)))
}

/// `tasks.reports` for a phone: the reports and reference works of the released areas, in the order of the engine.
/// `partial` says that a folder could not be read, not which one.
pub(crate) fn reports(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(doc, HEAD_FIELDS);
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|entry| report_entry(classes, entry))
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    let partial = doc["incomplete"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// `tasks.work_order` for a phone: the tasks of released areas in the engine's order, each with the reason of its place,
/// and those that cannot be started with the code of the reason. The engine's words of a held task name what it waits
/// for, so they stay on the PC: `waits_for` keeps the released ids, `hidden` says that there is another. The words of a
/// place name no task today; one that holds a `/` (an id, a path) is not given.
pub(crate) fn work_order(classes: &AreaPolicy, doc: &Value) -> Value {
    let given = |list: &Value| -> Vec<Value> {
        list.as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter(|e| e["id"].as_str().is_some_and(|id| released_id(classes, id)))
            .cloned()
            .collect()
    };
    let mut out = copy(doc, HEAD_FIELDS);
    out.extend(copy(doc, &["area", "variant"]));
    let entries = given(&doc["entries"])
        .iter()
        .map(|e| {
            let mut entry = copy(e, &["id"]);
            if let Some(why) = e["why"].as_str().filter(|why| !why.contains('/')) {
                entry.insert("why".to_owned(), Value::from(why));
            }
            Value::Object(entry)
        })
        .collect();
    out.insert("entries".to_owned(), Value::Array(entries));
    let held = given(&doc["held"])
        .iter()
        .map(|e| {
            let mut entry = copy(e, &["id", "code"]);
            if let Some(all) = e["waits_for"].as_array() {
                let kept = ids(classes, &e["waits_for"]);
                let hidden = kept.as_array().is_none_or(|k| k.len() < all.len());
                entry.insert("waits_for".to_owned(), kept);
                if hidden {
                    entry.insert("hidden".to_owned(), Value::Bool(true));
                }
            }
            Value::Object(entry)
        })
        .collect();
    out.insert("held".to_owned(), Value::Array(held));
    let partial = doc["incomplete"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// What a work entry says to a phone: when it was, and the version of its day (what `time_set` is judged on). Not its
/// title, tags, note, path or source: they may name a case or a customer, and the two buttons need none of them.
const WORKTIME_FIELDS: &[&str] = &[
    "id", "area", "date", "start", "end", "open", "minutes", "etag",
];

/// `tasks.time_entries` for the two buttons of the phone: the timed entries of the type `work` in the released areas. No
/// sums (they count the other areas too), no other type: an absence or a break is nothing a phone is told.
pub(crate) fn worktime(classes: &AreaPolicy, doc: &Value) -> Value {
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|e| {
            e["type"] == "work"
                && e["start"].is_string()
                && e["area"].as_str().is_some_and(|a| released(classes, a))
                && e["id"].as_str().is_some_and(|id| released_id(classes, id))
        })
        .map(|e| Value::Object(copy(e, WORKTIME_FIELDS)))
        .collect();
    let mut out = copy(doc, HEAD_FIELDS);
    out.insert("items".to_owned(), Value::Array(items));
    Value::Object(out)
}

/// What a decision says to a phone. Not the session that made it (`by`), the machine (`host`), the file or the refs.
const DECISION_FIELDS: &[&str] = &[
    "id",
    "area",
    "title",
    "decided",
    "weight",
    "reversible",
    "status",
    "why",
    "question",
    "options",
    "answer",
    "answered",
    "etag",
];

/// `tasks.decisions` for a phone: the decisions of released areas, each with its question and options as the session
/// wrote them, the task it is about and the one an answer left only when they are of released areas. The counts are those
/// of the released areas, so that they tell nothing of another.
pub(crate) fn decisions(classes: &AreaPolicy, doc: &Value) -> Value {
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|d| {
            d["id"].as_str().is_some_and(|id| released_id(classes, id))
                && d["area"].as_str().is_some_and(|a| released(classes, a))
        })
        .map(|d| {
            let mut entry = copy(d, DECISION_FIELDS);
            for field in ["task", "follow"] {
                if let Some(id) = d[field].as_str().filter(|id| released_id(classes, id)) {
                    entry.insert(field.to_owned(), Value::from(id));
                }
            }
            Value::Object(entry)
        })
        .collect();
    let by_area: Map<String, Value> = doc["open_by_area"]
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(area, _)| released(classes, area))
        .map(|(area, count)| (area.clone(), count.clone()))
        .collect();
    let open: u64 = by_area.values().filter_map(Value::as_u64).sum();
    let mut out = copy(doc, HEAD_FIELDS);
    out.insert("items".to_owned(), Value::Array(items));
    out.insert("open_count".to_owned(), Value::from(open));
    out.insert("open_by_area".to_owned(), Value::Object(by_area));
    let partial = doc["incomplete"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// `tasks.report` for a phone, or `None` (the hub answers `not_found`) when it is not of a released area. Of its table
/// of references only the tasks and reports of released areas: the table names ids of every area, and says of each that
/// it exists. A file, a rule or a commit leads nowhere on a phone. The text is the report's own, as the text of a task.
pub(crate) fn report(classes: &AreaPolicy, doc: &Value) -> Option<Value> {
    let entry = report_entry(classes, &doc["report"])?;
    let mut out = copy(doc, HEAD_FIELDS);
    out.insert("report".to_owned(), entry);
    for field in ["text", "text_truncated", "refs_truncated"] {
        if let Some(value) = doc.get(field) {
            out.insert(field.to_owned(), value.clone());
        }
    }
    let refs: Vec<Value> = doc["refs"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|r| {
            matches!(r["kind"].as_str(), Some("task" | "report"))
                && r["target"]
                    .as_str()
                    .is_some_and(|id| released_id(classes, id))
        })
        .map(|r| Value::Object(copy(r, &["raw", "kind", "target", "done"])))
        .collect();
    out.insert("refs".to_owned(), Value::Array(refs));
    Some(Value::Object(out))
}

/// `tasks.report_named_by` for a phone: the documents and tasks of released areas that name the document. `total` counts
/// those, so it says nothing of the others; `partial` that a folder could not be read, not which one.
pub(crate) fn report_named_by(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(doc, HEAD_FIELDS);
    if let Some(id) = doc.get("id") {
        out.insert("id".to_owned(), id.clone());
    }
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|item| {
            item["id"]
                .as_str()
                .is_some_and(|id| released_id(classes, id))
        })
        .map(|item| Value::Object(copy(item, &["kind", "id", "title", "date", "status"])))
        .collect();
    out.insert("total".to_owned(), Value::from(items.len()));
    out.insert("items".to_owned(), Value::Array(items));
    let partial = doc["incomplete"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// `tasks.donepreview` for a phone, or `None` when the task is not of a released area. What finishing it frees is told
/// only for released areas; a plan or project it closes only when every area of it is released (the snapshot of the
/// phone names those).
pub(crate) fn done_preview(
    classes: &AreaPolicy,
    doc: &Value,
    released_plans: &[String],
) -> Option<Value> {
    let id = doc["id"].as_str()?;
    if !released_id(classes, id) {
        return None;
    }
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "id",
            "already",
            "area",
            "bucket",
            "to",
            "resumed",
            "steps_ticked",
            "next_round",
            "ends_routine",
            "etag",
            "confirm",
        ],
    );
    for field in ["plan", "closes_plan", "closes_project"] {
        if let Some(name) = doc[field]
            .as_str()
            .filter(|n| released_plans.iter().any(|p| p == n))
        {
            out.insert(field.to_owned(), Value::from(name));
        }
    }
    if doc.get("freed").is_some() {
        out.insert("freed".to_owned(), ids(classes, &doc["freed"]));
    }
    Some(Value::Object(out))
}

/// The ids of the plans and projects a phone is given in `snapshot`.
pub(crate) fn released_plans(classes: &AreaPolicy, snapshot: &Value) -> Vec<String> {
    plan_ids(classes, &snapshot["plans"])
        .into_iter()
        .chain(plan_ids(classes, &snapshot["projects"]))
        .collect()
}

/// What a phone is told of a refused `reorder`: which rule stood in the way (`key`, a fixed word) and, when it is about
/// one task of a released area, that task (`task`). Nothing else of the engine's details, and never its text.
fn refused_place(classes: &AreaPolicy, details: &Value) -> Option<Value> {
    let key = details["key"]
        .as_str()
        .filter(|k| matches!(*k, "waits_for" | "after" | "before" | "neighbours"))?;
    let mut why = Map::new();
    why.insert("key".to_owned(), Value::from(key));
    if let Some(task) = details["expected"]
        .as_str()
        .filter(|id| released_id(classes, id))
    {
        why.insert("task".to_owned(), Value::from(task));
    }
    Some(Value::Object(why))
}

/// The fields of one entry of `tasks.result` a phone is given: what became of its operation. Not the files, the notes
/// (paths of documents), the index, the text of an error (it may name what the phone may not know).
const RESULT_FIELDS: &[&str] = &[
    "n",
    "op",
    "ok",
    "outcome",
    "etag_before",
    "etag_after",
    "to",
    "steps_ticked",
    // how many files a `reorder` writes (or would write): a count, the phone names it before it moves many
    "writes",
];

/// The fields of the question a `question_answer` wrote (`question` of its entry of `tasks.result`) a phone is given:
/// where it stands now, above all the day it comes again.
const ANSWERED_FIELDS: &[&str] = &["key", "text", "state", "answered", "known", "streak", "due"];

/// `tasks.result` (of `ops`, of an upload) for a phone: each entry with its own fields, the ids it names only of
/// released areas, the plans and projects it closed only when the phone may know them (`released_plans`), an error as
/// its code alone.
/// Whether the undo of a write may go to a phone: only an operation the phone may send itself, with only the fields it
/// may send (`device_op_level`, `device_op_shape`). Anything else carries what the phone is not given: the old body of a
/// meeting behind the undo of `meeting_capture` (`set_body`, with its participants and their addresses), the addresses
/// a reminder is mailed to behind a `set`, the note of a learning point behind a `node_set`. The phone could not send
/// such an undo anyway.
fn undo_for_a_phone(inverse: &Value) -> bool {
    inverse["op"]
        .as_str()
        .is_some_and(|op| super::routes::device_op_level(op).is_some())
        && super::routes::device_op_shape(inverse)
}

#[cfg(test)]
pub(crate) fn result(classes: &AreaPolicy, doc: &Value, released_plans: &[String]) -> Value {
    result_in(classes, doc, released_plans, &[])
}

/// `result`, for a request that wrote to the lists `lists` (each judged released before, `lists::released_list`): the
/// ids of their entries are given too, and no other id of a list.
pub(crate) fn result_in(
    classes: &AreaPolicy,
    doc: &Value,
    released_plans: &[String],
    lists: &[String],
) -> Value {
    let of_a_list =
        |id: &str| lists::list_of_entry(id).is_some_and(|l| lists.iter().any(|k| k == l));
    let mut out = copy(doc, HEAD_FIELDS);
    for field in ["client_op_id", "dry_run", "ok"] {
        if let Some(value) = doc.get(field) {
            out.insert(field.to_owned(), value.clone());
        }
    }
    let entries: Vec<Value> = doc["results"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|entry| {
            let mut e = copy(entry, RESULT_FIELDS);
            if let Some(id) = entry["id"]
                .as_str()
                .filter(|id| released_id(classes, id) || of_a_list(id))
            {
                e.insert("id".to_owned(), Value::from(id));
            }
            let mut changed = ids(classes, &entry["changed_ids"]);
            if let (Some(kept), Some(all)) =
                (changed.as_array_mut(), entry["changed_ids"].as_array())
            {
                kept.extend(
                    all.iter()
                        .filter(|id| id.as_str().is_some_and(of_a_list))
                        .cloned(),
                );
            }
            e.insert("changed_ids".to_owned(), changed);
            for field in ["plans_closed", "projects_closed"] {
                if let Some(list) = entry[field].as_array() {
                    let kept: Vec<Value> = list
                        .iter()
                        .filter(|p| {
                            p.as_str()
                                .is_some_and(|p| released_plans.iter().any(|k| k == p))
                        })
                        .cloned()
                        .collect();
                    e.insert(field.to_owned(), Value::Array(kept));
                }
            }
            // The routines this operation started (`repeat_after`): only those whose own task and whose cause are both of
            // released areas (each names the other).
            if let Some(list) = entry["routines_started"].as_array() {
                let kept: Vec<Value> = list
                    .iter()
                    .filter(|r| {
                        r["id"].as_str().is_some_and(|id| released_id(classes, id))
                            && r["after"]
                                .as_str()
                                .is_some_and(|after| released_id(classes, after))
                    })
                    .map(|r| Value::Object(copy(r, &["id", "due", "after"])))
                    .collect();
                e.insert("routines_started".to_owned(), Value::Array(kept));
            }
            // The question the phone answered, only of a path of a released area.
            if entry["op"] == "question_answer"
                && entry["id"]
                    .as_str()
                    .is_some_and(|id| released_id(classes, id))
                && entry["question"].is_object()
            {
                e.insert(
                    "question".to_owned(),
                    Value::Object(copy(&entry["question"], ANSWERED_FIELDS)),
                );
            }
            // Undoing a change of the phone's own task: the operation as the engine gives it, for a released task. A `set`
            // whose undo puts back a field the phone may not write is not given at all: the engine couples fields (taking
            // away `remind` also takes `remind_to`, the addresses a reminder is mailed to), and the phone would be shown
            // them and could not send the undo anyway (`device_op_shape`).
            if entry["inverse"]["id"]
                .as_str()
                .is_some_and(|id| released_id(classes, id) || of_a_list(id))
                && undo_for_a_phone(&entry["inverse"])
            {
                e.insert("inverse".to_owned(), entry["inverse"].clone());
            }
            if let Some(error) = entry["error"].as_object() {
                let mut kept = copy(&Value::Object(error.clone()), &["code", "retryable"]);
                kept.insert("message".to_owned(), Value::from(""));
                // Why a task cannot go to a place, as the engine names it: the phone says it.
                if entry["op"] == "reorder"
                    && let Some(why) = refused_place(classes, &error["details"])
                {
                    kept.insert("details".to_owned(), why);
                }
                e.insert("error".to_owned(), Value::Object(kept));
            }
            Value::Object(e)
        })
        .collect();
    out.insert("results".to_owned(), Value::Array(entries));
    Value::Object(out)
}

/// The area an operation of `ops` touches: the area of its task, or the area a new task goes to.
pub(crate) fn op_area(op: &Value) -> Option<&str> {
    match op["op"].as_str() {
        Some("new" | "contact_new" | "time_add") => op["area"].as_str(),
        _ => op["id"].as_str().and_then(area_of),
    }
}

/// The kind of the file `tasks-hub phone export` writes (the third way to a phone: a file it opens, read only).
pub(crate) const PHONE_EXPORT_KIND: &str = "tasks.phone_export";

/// The most proposals of `tasks.next` an export holds: the pick and two alternatives, as a phone asks by default.
const EXPORT_PICKS: usize = 3;

/// `tasks.phone_export`: what a paired phone would be given (`snapshot` and `next`, cut as for a device, MOB-02), as one
/// document for a file. `classes_asked: true` says the hub cut it by the data classes; `areas` names each area it holds
/// with its class as `data_class`, as `/api/tasks/areas` does (only `public` and `internal`), so the phone can refuse a
/// file that holds anything else (fail closed). `exported_at` is when it was written (UTC, `YYYY-MM-DDTHH:MM:SSZ`); the documents keep the time the engine wrote them.
pub(crate) fn phone_export(
    classes: &AreaPolicy,
    snapshot_doc: &Value,
    next_doc: &Value,
    exported_at: &str,
) -> Value {
    let snap = snapshot(classes, snapshot_doc);
    let mut next_cut = next(classes, next_doc);
    let mut picks = next_picks(&next_cut);
    picks.truncate(EXPORT_PICKS);
    set_picks(&mut next_cut, picks);
    let areas: Vec<Value> = snap["areas"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|a| a["name"].as_str())
        .filter_map(|name| {
            let class = match classes.shown(name) {
                Shown::Public => "public",
                Shown::Internal => "internal",
                Shown::Private | Shown::Unclassified => return None,
            };
            Some(serde_json::json!({ "name": name, "data_class": class }))
        })
        .collect();
    serde_json::json!({
        "kind": PHONE_EXPORT_KIND,
        "schema": 1,
        "classes_asked": true,
        "exported_at": exported_at,
        "areas": areas,
        "snapshot": snap,
        "next": next_cut,
    })
}

/// The fields of a path entry a phone is given: what is of this path alone. Left out: the other areas it names
/// (`areas`), the task it serves (`target`), its file and its folder (`file`, `folder`, `assets`, `cover`), and the
/// faults of its file as text (`problems`). Its project, `requires` and `waiting_on` are cut by `requirements`.
const PATH_FIELDS: &[&str] = &[
    "id",
    "area",
    "slug",
    "title",
    "status",
    "summary",
    "has_tree",
    "points",
    "progress",
    "links",
    "created",
    "updated",
    "etag",
    "valid",
    "xp",
    "stage",
    "requires_gate",
];

/// The fields of a learning point a phone is given. Left out: the line of the file and an image of the folder (the
/// files of a path are not released for devices); `link` only as a web address, `promoted` only as a task of a released
/// area.
const NODE_FIELDS: &[&str] = &[
    "index",
    "key",
    "parent",
    "depth",
    "state",
    "derived",
    "closed",
    "mark",
    "children",
    "progress",
    "xp",
    "xp_from",
    "xp_progress",
    "label",
    "note",
    "reason",
    // capability `path_needs_result`: the leaf is learned with a result, the phone opens its sheet instead of a tick
    "needs_result",
];

/// The fields of a level of a path a phone is given (its badge is a file of the folder: left out).
const LEVEL_FIELDS: &[&str] = &[
    "number",
    "name",
    "kind",
    "threshold",
    "reached",
    "given",
    "reward",
    "ref",
];

/// The level reached, as a path entry carries it (its badge left out).
const REACHED_FIELDS: &[&str] = &[
    "level",
    "name",
    "percent",
    "finished",
    "next",
    "open_rewards",
];

/// An icon a phone draws without the files of the vault: an emoji or a word, never a file.
fn plain_icon(icon: &Value) -> Option<Value> {
    matches!(icon["kind"].as_str(), Some("emoji" | "word")).then(|| icon.clone())
}

/// A path entry for a phone, or `None` when the path is not of a released area.
pub(crate) fn path_entry(classes: &AreaPolicy, entry: &Value) -> Option<Value> {
    let id = entry["id"].as_str()?;
    if !released_id(classes, id) || entry["area"].as_str() != area_of(id) {
        return None;
    }
    let mut out = copy(entry, PATH_FIELDS);
    if let Some(icon) = plain_icon(&entry["icon"]) {
        out.insert("icon".to_owned(), icon);
    }
    if entry["level"].is_object() {
        out.insert(
            "level".to_owned(),
            Value::Object(copy(&entry["level"], REACHED_FIELDS)),
        );
    }
    requirements(classes, entry, &mut out);
    Some(Value::Object(out))
}

/// What a path builds on, for a phone. The project only when it is of a released area. A requirement keeps its id only
/// when it is a path or project of a released area; any other keeps `kind`, `gate` and `met` without the id (its text
/// may name another area or vault), one of an area not released also says `hidden`. A hard requirement it waits on
/// keeps its id (and the project it comes `via`) only when released, else it is `{ "hidden": true }`: dropped, a
/// waiting path would look free.
fn requirements(classes: &AreaPolicy, entry: &Value, out: &mut Map<String, Value>) {
    let shown = |v: &Value| v.as_str().is_some_and(|id| released_id(classes, id));
    if shown(&entry["project"]) {
        out.insert("project".to_owned(), entry["project"].clone());
    }
    if let Some(list) = entry["requires"].as_array() {
        let cut = list
            .iter()
            .map(|r| {
                let mut one = copy(r, &["kind", "gate", "met"]);
                let named = matches!(r["kind"].as_str(), Some("path" | "project"));
                if named && shown(&r["id"]) {
                    one.insert("id".to_owned(), r["id"].clone());
                } else if named {
                    one.insert("hidden".to_owned(), Value::Bool(true));
                }
                Value::Object(one)
            })
            .collect();
        out.insert("requires".to_owned(), Value::Array(cut));
    }
    if let Some(list) = entry["waiting_on"].as_array() {
        let cut = list
            .iter()
            .map(|w| {
                if !shown(&w["id"]) {
                    return serde_json::json!({ "hidden": true });
                }
                let mut one = copy(w, &["id"]);
                if shown(&w["via"]) {
                    one.insert("via".to_owned(), w["via"].clone());
                }
                Value::Object(one)
            })
            .collect();
        out.insert("waiting_on".to_owned(), Value::Array(cut));
    }
}

/// `tasks.paths` for a phone: the paths of released areas. Which areas could not be read is told only as `partial`
/// (the engine's texts may name others).
pub(crate) fn paths(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(doc, &["kind", "schema", "plugin", "engine", "generated_at"]);
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|entry| path_entry(classes, entry))
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    if let Some(cycles) = doc["requires_cycles"].as_array() {
        let cut = cycles
            .iter()
            .filter(|cycle| {
                cycle.as_array().is_some_and(|ids| {
                    ids.iter()
                        .all(|id| id.as_str().is_some_and(|id| released_id(classes, id)))
                })
            })
            .cloned()
            .collect();
        out.insert("requires_cycles".to_owned(), Value::Array(cut));
    }
    if let Some(done) = doc["done_projects"].as_array() {
        let cut = done
            .iter()
            .filter(|p| {
                p["id"]
                    .as_str()
                    .is_some_and(|id| released_id(classes, id) && p["area"].as_str() == area_of(id))
            })
            .map(|p| Value::Object(copy(p, &["id", "area", "title"])))
            .collect();
        out.insert("done_projects".to_owned(), Value::Array(cut));
    }
    let partial = doc["incomplete"]
        .as_array()
        .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// The fields of a next point to learn a phone is given. Left out: a link that is no web address and a task it was
/// promoted to of an area not released (both added below when they may go).
const LEARN_POINT_FIELDS: &[&str] = &[
    "index",
    "key",
    "label",
    "stage_index",
    "stage_label",
    "h_min",
    "h_max",
    "xp",
    "safety",
    "machine",
    // capability `learn_next_needs_result`: the point is learned with a result, the phone leads to its sheet
    "needs_result",
];

/// Was the engine's document read from every area it was asked for? Which one was not is told only as `partial`.
fn partial(doc: &Value) -> Value {
    Value::Bool(
        doc["incomplete"]
            .as_array()
            .is_some_and(|list| !list.is_empty()),
    )
}

/// `tasks.learn_next` for a phone: the paths of released areas with their next points, each field by field; the
/// project a path serves (it may be of another area) stays on the PC.
pub(crate) fn learn_next(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "machine",
        ],
    );
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|item| {
            item["path"]
                .as_str()
                .is_some_and(|id| released_id(classes, id) && item["area"].as_str() == area_of(id))
        })
        .map(|item| {
            let mut cut = copy(item, &["path", "area", "title", "stage"]);
            if let Some(icon) = plain_icon(&item["icon"]) {
                cut.insert("icon".to_owned(), icon);
            }
            let points: Vec<Value> = item["points"]
                .as_array()
                .map_or(&[][..], Vec::as_slice)
                .iter()
                .map(|point| {
                    let mut p = copy(point, LEARN_POINT_FIELDS);
                    if let Some(link) = point["link"]
                        .as_str()
                        .filter(|l| l.starts_with("https://") || l.starts_with("http://"))
                    {
                        p.insert("link".to_owned(), json_str(link));
                    }
                    if let Some(task) = point["promoted"]
                        .as_str()
                        .filter(|id| released_id(classes, id))
                    {
                        p.insert("promoted".to_owned(), json_str(task));
                    }
                    Value::Object(p)
                })
                .collect();
            cut.insert("points".to_owned(), Value::Array(points));
            Value::Object(cut)
        })
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    out.insert("partial".to_owned(), partial(doc));
    Value::Object(out)
}

/// The figures of a step of the series, and of a path in it.
const STEP_FIELDS: &[&str] = &["learned", "seen", "dropped", "xp", "done_h"];

/// `tasks.learn_history` for a phone (asked for the released areas alone, so its sums and streak are over those): the
/// steps with the paths of released areas in them, and those paths with their days; field by field.
pub(crate) fn learn_history(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "since",
            "until",
            "step",
            "first",
            "streak",
        ],
    );
    let points: Vec<Value> = doc["points"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|step| {
            let mut cut = copy(step, STEP_FIELDS);
            cut.extend(copy(step, &["date", "days"]));
            let paths: Vec<Value> = step["paths"]
                .as_array()
                .map_or(&[][..], Vec::as_slice)
                .iter()
                .filter(|p| p["id"].as_str().is_some_and(|id| released_id(classes, id)))
                .map(|p| {
                    let mut one = copy(p, STEP_FIELDS);
                    one.extend(copy(p, &["id", "level"]));
                    Value::Object(one)
                })
                .collect();
            cut.insert("paths".to_owned(), Value::Array(paths));
            Value::Object(cut)
        })
        .collect();
    out.insert("points".to_owned(), Value::Array(points));
    let paths: Vec<Value> = doc["paths"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|p| {
            p["id"]
                .as_str()
                .is_some_and(|id| released_id(classes, id) && p["area"].as_str() == area_of(id))
        })
        .map(|p| {
            let mut one = copy(
                p,
                &[
                    "id",
                    "area",
                    "title",
                    "first",
                    "last_active",
                    "level",
                    "pace",
                    "forecast_weeks",
                ],
            );
            // the days of the levels and rewards, each field by field (a field the engine adds later stays on the PC)
            for (list, fields) in [
                ("levels", ["ref", "reached_on"]),
                ("rewards", ["ref", "given_on"]),
            ] {
                let items: Vec<Value> = p[list]
                    .as_array()
                    .map_or(&[][..], Vec::as_slice)
                    .iter()
                    .map(|item| Value::Object(copy(item, &fields)))
                    .collect();
                one.insert(list.to_owned(), Value::Array(items));
            }
            Value::Object(one)
        })
        .collect();
    out.insert("paths".to_owned(), Value::Array(paths));
    out.insert("partial".to_owned(), partial(doc));
    Value::Object(out)
}

/// The fields of a question of a self check a phone is given. Its `answer` is what the author wrote below it in the path,
/// whose text the phone is given anyway.
const QUESTION_FIELDS: &[&str] = &[
    "path",
    "area",
    "title",
    "path_done",
    "index",
    "key",
    "text",
    "answer",
    "state",
    "answered",
    "known",
    "streak",
    "due",
];

/// The counts of the questions of a path a phone is given.
const QUESTION_PATH_FIELDS: &[&str] = &[
    "path",
    "area",
    "title",
    "path_done",
    "total",
    "due",
    "new",
    "next_due",
];

/// `tasks.learn_questions` for a phone (asked for the released areas alone): the questions of the paths of released
/// areas and the counts of those paths, each field by field. The count over all (`total`) stays on the PC, which lines
/// of the answers or paths could not be read is told only as `partial`.
pub(crate) fn learn_questions(classes: &AreaPolicy, doc: &Value) -> Value {
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "today",
            "truncated",
        ],
    );
    for (list, fields) in [("items", QUESTION_FIELDS), ("paths", QUESTION_PATH_FIELDS)] {
        let kept: Vec<Value> = doc[list]
            .as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .filter(|one| {
                one["path"].as_str().is_some_and(|id| {
                    released_id(classes, id) && one["area"].as_str() == area_of(id)
                })
            })
            .map(|one| Value::Object(copy(one, fields)))
            .collect();
        out.insert(list.to_owned(), Value::Array(kept));
    }
    out.insert("partial".to_owned(), partial(doc));
    Value::Object(out)
}

/// The fields of a milestone a phone is given. Left out: its member ids as written (`includes`: they may name other
/// areas or vaults; its released members are in `members`), its file and folder, and the faults of its file as text.
const MILESTONE_FIELDS: &[&str] = &[
    "id", "area", "slug", "title", "status", "due", "reached", "close", "progress", "complete",
    "overdue", "summary", "created", "updated", "etag", "valid",
];

/// `tasks.milestone` for a phone, or `None` when the milestone is not of a released area: the milestone field by
/// field, its body, and its members. A member names itself only when it is a task, plan, project, path or meeting of a
/// released area; any other is `{ "hidden": true }` with its state, so the count stays right and nothing is named.
/// `## Verlauf` (its lines may name a member of another area: the engine writes `opened again: <id> is open` there) and
/// the overlaps stay on the PC, the section also out of the body (`without_history`).
pub(crate) fn milestone(classes: &AreaPolicy, doc: &Value) -> Option<Value> {
    let entry = &doc["milestone"];
    let id = entry["id"].as_str()?;
    if !released_id(classes, id) || entry["area"].as_str() != area_of(id) {
        return None;
    }
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "body_truncated",
        ],
    );
    if let Some(body) = doc["body"].as_str() {
        out.insert("body".to_owned(), json_str(&without_history(body)));
    }
    out.insert(
        "milestone".to_owned(),
        Value::Object(copy(entry, MILESTONE_FIELDS)),
    );
    let members: Vec<Value> = doc["members"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|m| {
            let named = matches!(
                m["kind"].as_str(),
                Some("task" | "plan" | "project" | "path" | "meeting")
            ) && m["id"].as_str().is_some_and(|id| released_id(classes, id));
            if named {
                Value::Object(copy(m, &["id", "kind", "state", "title", "done", "total"]))
            } else {
                let mut hidden = copy(m, &["state"]);
                hidden.insert("hidden".to_owned(), Value::Bool(true));
                Value::Object(hidden)
            }
        })
        .collect();
    out.insert("members".to_owned(), Value::Array(members));
    Some(Value::Object(out))
}

/// The body of a milestone without its section `## Verlauf` (`## History`): from that heading to the next heading of
/// the same or a higher level, or to the end. The engine writes the lines of that section, and they may name a member of
/// any area.
fn without_history(body: &str) -> String {
    let mut out = String::with_capacity(body.len());
    let mut skipping = false;
    for line in body.split_inclusive('\n') {
        let head = line.trim_end();
        if skipping {
            let level = head.bytes().take_while(|&b| b == b'#').count();
            if !(1..=2).contains(&level) || head.as_bytes().get(level) != Some(&b' ') {
                continue;
            }
            skipping = false;
        }
        let title = head.strip_prefix("## ").map(str::trim);
        if title
            .is_some_and(|t| t.eq_ignore_ascii_case("verlauf") || t.eq_ignore_ascii_case("history"))
        {
            skipping = true;
            continue;
        }
        out.push_str(line);
    }
    out
}

/// `tasks.path` for a phone, or `None` (the hub answers `not_found`) when the path is not of a released area.
pub(crate) fn path(classes: &AreaPolicy, doc: &Value) -> Option<Value> {
    let entry = path_entry(classes, &doc["path"])?;
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "body",
            "body_truncated",
            "progress",
            "xp",
        ],
    );
    out.insert("path".to_owned(), entry);
    let nodes: Vec<Value> = doc["nodes"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|node| {
            let mut cut = copy(node, NODE_FIELDS);
            if let Some(link) = node["link"]
                .as_str()
                .filter(|l| l.starts_with("https://") || l.starts_with("http://"))
            {
                cut.insert("link".to_owned(), json_str(link));
            }
            if let Some(task) = node["promoted"]
                .as_str()
                .filter(|id| released_id(classes, id))
            {
                cut.insert("promoted".to_owned(), json_str(task));
            }
            Value::Object(cut)
        })
        .collect();
    out.insert("nodes".to_owned(), Value::Array(nodes));
    let levels: Vec<Value> = doc["levels"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|level| Value::Object(copy(level, LEVEL_FIELDS)))
        .collect();
    out.insert("levels".to_owned(), Value::Array(levels));
    Some(Value::Object(out))
}

fn json_str(text: &str) -> Value {
    Value::String(text.to_owned())
}

/// The fields of a meeting entry a phone is given: its time, its place and its counts. The address to join and the
/// recording are given apart (`meeting_links`); left out: its file and folder (`file`, `folder`, `assets`, `cover`,
/// `image`), whom notices go to (`notify_to`) and the faults of its file as text (`problems`).
const MEETING_FIELDS: &[&str] = &[
    "id",
    "area",
    "slug",
    "title",
    "status",
    "date",
    "time",
    "end",
    "duration_min",
    "all_day",
    "starts_at",
    "ends_at",
    "tz",
    "location",
    "tags",
    "summary",
    "agenda",
    "followups",
    "has_result",
    "has_decisions",
    "has_protocol",
    "created",
    "updated",
    "etag",
    "valid",
    "repeat",
    "repeat_until",
    "except",
    "series",
    "occurrence",
    "virtual",
];

/// What the settings release of an `internal` meeting for a phone, beyond what every released meeting gives: its
/// addresses (`meetings.internal_links`) and its people (`meetings.internal_people`). A `public` one gives both, a
/// private or unclassified one nothing.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub(crate) struct Release {
    /// The addresses to join, of the recording and of the documents (`meetings.internal_links`).
    pub links: bool,
    /// The participants by name, and ticking them present (`meetings.internal_people`).
    pub people: bool,
}

impl Release {
    pub(crate) const fn new(links: bool, people: bool) -> Self {
        Self { links, people }
    }
}

/// Whether the addresses of a meeting of `area` (to join, of the recording, of its documents) may reach a phone: those
/// of a `public` area, those of an `internal` one only with the settings' `meetings.internal_links` (as for the mails).
fn meeting_links(classes: &AreaPolicy, area: &str, release: Release) -> bool {
    match classes.shown(area) {
        Shown::Public => true,
        Shown::Internal => release.links,
        Shown::Private | Shown::Unclassified => false,
    }
}

/// Whether the people of a meeting of `area` (their names, their count, whether they were there) may reach a phone, and
/// the phone may tick them present (`meeting_attend`): those of a `public` area, those of an `internal` one only with
/// the settings' `meetings.internal_people`. Fail closed: a private or unclassified area never.
pub(crate) fn meeting_people(classes: &AreaPolicy, area: &str, release: Release) -> bool {
    match classes.shown(area) {
        Shown::Public => true,
        Shown::Internal => release.people,
        Shown::Private | Shown::Unclassified => false,
    }
}

/// A web address, or nothing: a path of the vault or of this machine never leaves for a phone.
fn web_address(value: &Value) -> Option<Value> {
    value
        .as_str()
        .filter(|l| l.starts_with("https://") || l.starts_with("http://"))
        .map(json_str)
}

/// A meeting entry for a phone, or `None` when the meeting is not of a released area.
pub(crate) fn meeting_entry(
    classes: &AreaPolicy,
    entry: &Value,
    release: Release,
) -> Option<Value> {
    let id = entry["id"].as_str()?;
    let area = area_of(id)?;
    if !released(classes, area) || entry["area"].as_str() != Some(area) {
        return None;
    }
    let mut out = copy(entry, MEETING_FIELDS);
    if meeting_links(classes, area, release) {
        for field in ["online", "recording"] {
            if let Some(link) = web_address(&entry[field]) {
                out.insert(field.to_owned(), link);
            }
        }
        if let Some(service) = entry.get("online_service") {
            out.insert("online_service".to_owned(), service.clone());
        }
    }
    // Who comes is the people of the meeting: a count of them is given only where the people may leave.
    if meeting_people(classes, area, release)
        && let Some(count) = entry.get("participants")
    {
        out.insert("participants".to_owned(), count.clone());
    }
    if let Some(icon) = plain_icon(&entry["icon"]) {
        out.insert("icon".to_owned(), icon);
    }
    out.insert("tasks".to_owned(), ids(classes, &entry["tasks"]));
    Some(Value::Object(out))
}

/// `tasks.meetings` for a phone: the meetings of released areas. No count over the vault (`total`, `next_offset` tell
/// of the others too); `partial` says that the window held more than this page, or that an area could not be read.
pub(crate) fn meetings(classes: &AreaPolicy, doc: &Value, release: Release) -> Value {
    let mut out = copy(doc, &["kind", "schema", "plugin", "engine", "generated_at"]);
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|entry| meeting_entry(classes, entry, release))
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    let partial = doc.get("next_offset").is_some_and(|n| !n.is_null())
        || doc["incomplete"]
            .as_array()
            .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// The body of a meeting without its section of participants (`## Teilnehmer` / `## Participants`, it holds their
/// addresses), for a phone of any area, and without its documents (`## Unterlagen` / `## Documents`) unless its
/// addresses may leave.
fn without_participants(body: &str, links: bool) -> String {
    let mut out = Vec::new();
    let mut skipping = false;
    for line in body.lines() {
        let heading = line.trim_end();
        if heading.starts_with("## ") {
            // The documents are addresses: their section stays where the addresses of the meeting may not leave.
            skipping = heading == "## Teilnehmer"
                || heading == "## Participants"
                || (!links && (heading == "## Unterlagen" || heading == "## Documents"));
        }
        if !skipping {
            out.push(line);
        }
    }
    out.join("\n")
}

/// `tasks.meeting` for a phone, or `None` (the hub answers `not_found`) when the meeting is not of a released area.
pub(crate) fn meeting(classes: &AreaPolicy, doc: &Value, release: Release) -> Option<Value> {
    let entry = meeting_entry(classes, &doc["meeting"], release)?;
    let area = area_of(entry["id"].as_str()?)?;
    let links = meeting_links(classes, area, release);
    let people = meeting_people(classes, area, release);
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "body_truncated",
            "agenda",
        ],
    );
    out.insert("meeting".to_owned(), entry);
    let body = doc["body"].as_str().unwrap_or("");
    out.insert(
        "body".to_owned(),
        json_str(&without_participants(body, links)),
    );
    if people {
        // The people of a public meeting, or of an internal one the settings release: each by number, name and tick,
        // never an address or a role (decided 2026-11-21); the section of the body stays out (it holds the addresses).
        let names: Vec<Value> = doc["participants"]
            .as_array()
            .map_or(&[][..], Vec::as_slice)
            .iter()
            .map(|p| Value::Object(copy(p, &["n", "name", "present"])))
            .collect();
        out.insert("participants".to_owned(), Value::Array(names));
    } else {
        out.insert("participants".to_owned(), Value::Array(Vec::new()));
    }
    // A document's text is given; its address only as a web address the class lets out, never a path.
    let documents: Vec<Value> = doc["documents"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|d| {
            let mut cut = copy(d, &["n", "text"]);
            let web = d["kind"] == "web";
            cut.insert(
                "kind".to_owned(),
                json_str(if web { "web" } else { "text" }),
            );
            if let Some(href) = web
                .then(|| web_address(&d["href"]))
                .flatten()
                .filter(|_| links)
            {
                cut.insert("href".to_owned(), href);
            }
            Value::Object(cut)
        })
        .collect();
    out.insert("documents".to_owned(), Value::Array(documents));
    let followups: Vec<Value> = doc["followups"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .map(|f| {
            let mut cut = copy(f, &["n", "text", "ticked"]);
            if let Some(task) = f["task"].as_str().filter(|id| released_id(classes, id)) {
                cut.insert("task".to_owned(), json_str(task));
            }
            Value::Object(cut)
        })
        .collect();
    out.insert("followups".to_owned(), Value::Array(followups));
    Some(Value::Object(out))
}

/// The fields of a contact entry a phone is given when the people are released: the person and how to reach them. Not
/// its `file` (a path of the vault), nor its `problems` and `assets`.
const CONTACT_FIELDS: &[&str] = &[
    "id", "area", "slug", "name", "org", "role", "emails", "phones", "tz", "tags", "summary",
    "created", "updated", "etag", "valid",
];

/// What stays when the people are not released: who the person is, never a mail address or a number (the `summary`, the
/// first paragraph of the text, may hold one).
const CONTACT_FIELDS_NO_ADDRESS: &[&str] = &[
    "id", "area", "slug", "name", "org", "role", "tz", "tags", "created", "updated", "etag",
    "valid",
];

/// Whether the mail addresses, the numbers and the text of the contacts of `area` may reach a phone, and the phone may
/// write them: as the people of a meeting (`meeting_people`, the settings' `meetings.internal_people` for an internal
/// area). Fail closed.
pub(crate) fn contact_data(classes: &AreaPolicy, area: &str, release: Release) -> bool {
    meeting_people(classes, area, release)
}

/// A contact entry for a phone, or `None` when the contact is not of a released area.
pub(crate) fn contact_entry(
    classes: &AreaPolicy,
    entry: &Value,
    release: Release,
) -> Option<Value> {
    let id = entry["id"].as_str()?;
    let area = area_of(id)?;
    if !released(classes, area) || entry["area"].as_str() != Some(area) {
        return None;
    }
    let fields = if contact_data(classes, area, release) {
        CONTACT_FIELDS
    } else {
        CONTACT_FIELDS_NO_ADDRESS
    };
    Some(Value::Object(copy(entry, fields)))
}

/// `tasks.contacts` for a phone: the contacts of released areas. No count over the vault; `partial` says that the page
/// held more than this one or that an area could not be read.
pub(crate) fn contacts(classes: &AreaPolicy, doc: &Value, release: Release) -> Value {
    let mut out = copy(doc, &["kind", "schema", "plugin", "engine", "generated_at"]);
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|entry| contact_entry(classes, entry, release))
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    let partial = doc.get("next_offset").is_some_and(|n| !n.is_null())
        || doc["incomplete"]
            .as_array()
            .is_some_and(|list| !list.is_empty());
    out.insert("partial".to_owned(), Value::Bool(partial));
    Value::Object(out)
}

/// `tasks.contact` for a phone, or `None` (the hub answers `not_found`) when the contact is not of a released area. Its
/// text and notes only where the data is released; its meetings only those of released areas.
pub(crate) fn contact(classes: &AreaPolicy, doc: &Value, release: Release) -> Option<Value> {
    let entry = contact_entry(classes, &doc["contact"], release)?;
    let area = area_of(entry["id"].as_str()?)?.to_owned();
    let mut out = copy(
        doc,
        &[
            "kind",
            "schema",
            "plugin",
            "engine",
            "generated_at",
            "body_truncated",
        ],
    );
    out.insert("contact".to_owned(), entry);
    if contact_data(classes, &area, release) {
        for field in ["body", "notes"] {
            out.insert(
                field.to_owned(),
                json_str(doc[field].as_str().unwrap_or("")),
            );
        }
    } else {
        out.insert("body".to_owned(), json_str(""));
        out.insert("notes".to_owned(), json_str(""));
    }
    // Only the meetings whose people the phone may see: who was there (`present`) is what the cut of an internal meeting
    // without `meetings.internal_people` takes away (`meeting_people`), a history must not tell it either.
    let history: Vec<Value> = doc["history"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|h| {
            h["id"].as_str().is_some_and(|id| {
                released_id(classes, id)
                    && area_of(id).is_some_and(|area| meeting_people(classes, area, release))
            })
        })
        .map(|h| {
            Value::Object(copy(
                h,
                &["id", "title", "status", "date", "starts_at", "present"],
            ))
        })
        .collect();
    out.insert("history".to_owned(), Value::Array(history));
    Some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::classes::{Class, Entry};
    use serde_json::json;
    use std::collections::BTreeMap;

    #[test]
    fn a_phone_reads_the_decisions_of_released_areas_without_who_and_where() {
        let decision = |area: &str, n: u32| {
            json!({ "id": format!("{area}/dec/d{n}"), "area": area, "title": "T", "question": "Q",
                "options": [{ "n": 1, "text": "a", "ai": true, "chosen": false }], "status": "open",
                "etag": "e", "by": "a chat", "host": "A-PC", "file": "x.md", "refs": ["secret/x"],
                "task": "secret/t", "follow": "open/f" })
        };
        let doc = json!({ "schema": 1, "kind": "tasks.decisions",
            "items": [decision("open", 1), decision("secret", 2)],
            "open_count": 5, "open_by_area": { "open": 1, "secret": 4 }, "incomplete": [] });
        let cut = decisions(&classes(), &doc);
        assert_eq!(cut["items"].as_array().unwrap().len(), 1, "{cut}");
        let item = cut["items"][0].as_object().unwrap();
        for gone in ["by", "host", "file", "refs", "task"] {
            assert!(!item.contains_key(gone), "{gone} in {cut}");
        }
        assert_eq!(item["follow"], "open/f");
        assert_eq!(item["options"][0]["text"], "a");
        assert_eq!(
            (&cut["open_count"], &cut["open_by_area"]),
            (&json!(1), &json!({ "open": 1 })),
            "the counts tell nothing of another area"
        );
        assert!(!cut.to_string().contains("secret"), "{cut}");
    }

    fn classes() -> AreaPolicy {
        AreaPolicy::new(BTreeMap::from([
            (
                "open".to_owned(),
                Entry {
                    class: Class::Internal,
                    repo: None,
                },
            ),
            (
                "pub".to_owned(),
                Entry {
                    class: Class::Public,
                    repo: None,
                },
            ),
            (
                "secret".to_owned(),
                Entry {
                    class: Class::Private,
                    repo: None,
                },
            ),
        ]))
        .unwrap()
    }

    #[test]
    fn a_phone_is_told_only_the_released_areas_that_name_a_document() {
        let doc = json!({
            "schema": "tasks-export/1", "kind": "tasks.report_named_by", "id": "pub/2026-01-01_x",
            "items": [
                { "kind": "report", "id": "secret/2026-01-02_y", "title": "Secret report", "date": "2026-01-02" },
                { "kind": "reference", "id": "open/ref/status", "title": "Status", "file": "x" },
                { "kind": "task", "id": "secret/t", "title": "Secret task", "status": "open" },
                { "kind": "task", "id": "pub/t", "title": "Task", "status": "doing" },
                { "kind": "task", "id": "secret/old", "title": "Secret old", "status": "done", "date": "2026-01-03" },
                { "kind": "task", "id": "pub/old", "title": "Old", "status": "done", "date": "2026-01-04" },
            ],
            "total": 900,
            "incomplete": ["secret/ROADMAP/tasks"],
        });
        let cut = report_named_by(&classes(), &doc);
        assert_eq!(
            cut["items"],
            json!([
                { "kind": "reference", "id": "open/ref/status", "title": "Status" },
                { "kind": "task", "id": "pub/t", "title": "Task", "status": "doing" },
                { "kind": "task", "id": "pub/old", "title": "Old", "status": "done", "date": "2026-01-04" },
            ])
        );
        assert_eq!(cut["total"], 3);
        assert_eq!(cut["partial"], true);
        assert!(!cut.to_string().contains("secret"), "{cut}");
    }

    #[test]
    fn a_finished_task_reaches_a_phone_without_the_names_of_machines() {
        let task = json!({ "id": "open/t1", "area": "open", "title": "Done",
                           "worked_on": ["box-a"], "finished_on": "box-b", "checked_on": "box-c" });
        let cut = finished_entry(&classes(), &task).expect("the area is released");
        assert_eq!(cut["title"], "Done", "{cut}");
        assert!(!cut.to_string().contains("box-"), "{cut}");
    }

    /// A next point to learn reaches a phone with `needs_result` (an exercise learned with a result): the page offers
    /// no plain tick for it but leads to its sheet. Only what the engine says is carried, nothing is added.
    #[test]
    fn a_next_point_tells_a_phone_that_it_needs_a_result() {
        let doc = json!({
            "kind": "tasks.learn_next", "schema": 1,
            "items": [{ "path": "pub/p1", "area": "pub", "title": "P1", "stage": "doing", "points": [
                { "index": 1, "key": "a", "label": "Exercise", "stage_index": 0, "stage_label": "S", "line": 4,
                  "needs_result": true },
                { "index": 2, "key": "b", "label": "Plain", "stage_index": 0, "stage_label": "S", "line": 6 }
            ] }],
            "incomplete": []
        });
        let cut = learn_next(&classes(), &doc);
        let points = &cut["items"][0]["points"];
        assert_eq!(points[0]["needs_result"], json!(true), "{cut}");
        assert!(points[0].get("line").is_none(), "{cut}");
        assert!(points[1].get("needs_result").is_none(), "{cut}");
    }

    /// The document of the places for a phone: the head without the vault, its digest and its rev, of each place only what
    /// the page shows, never `open`.
    #[test]
    fn the_places_of_a_task_reach_a_phone_cut() {
        let doc = json!({
            "kind": "tasks.code_places", "schema": 1, "plugin": "tasks.nvim", "rev": "rev:1", "digest": "sha256:1",
            "vault": { "id": "my-vault" }, "id": "open/a", "later": "E:/repos",
            "places": [{ "place": "lua/x.lua", "repo": "open", "path": "lua/x.lua", "docmap": "found",
                         "github": "https://github.com/o/open", "open": true, "map": "E:/repos/open/docs/map" }],
        });
        let cut = code_places(&doc);
        let text = cut.to_string();
        for word in ["my-vault", "sha256", "rev:1", "E:/repos", "later"] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        assert_eq!(cut["id"], "open/a");
        assert_eq!(cut["kind"], "tasks.code_places");
        assert_eq!(
            cut["places"],
            json!([{ "place": "lua/x.lua", "repo": "open", "path": "lua/x.lua", "docmap": "found",
                     "github": "https://github.com/o/open", "open": false }])
        );
    }

    /// The places in code of a task reach a phone with its entry (it asks `code` for them only then); the file and the
    /// problems stay on the PC.
    #[test]
    fn a_task_entry_keeps_its_places_in_code_for_a_phone() {
        let doc = json!({
            "kind": "tasks.snapshot", "schema": 1, "rev": "rev:000001", "digest": "sha256:1",
            "areas": [{ "name": "open", "open": 1, "by_status": { "open": 1 } }],
            "tasks": [{ "id": "open/a", "area": "open", "slug": "a", "title": "A", "status": "open",
                        "code": ["lua/x.lua#M.f", "appkit:"], "cloud_refs": ["dropbox:secret/x.pdf"],
                        "file": "E:/vault/open/ROADMAP/tasks/a.md" }],
        });
        let cut = snapshot(&classes(), &doc);
        assert_eq!(cut["tasks"][0]["code"], json!(["lua/x.lua#M.f", "appkit:"]));
        // What lies in the folders of a sync service of the PC is not the phone's.
        assert!(!cut.to_string().contains("dropbox"), "{cut}");
        assert!(cut["tasks"][0].get("file").is_none());
    }

    /// A claim reaches a phone with who, where, on which machine and until when, in the list and in the opened task; its
    /// address and the id of the chat stay on the PC, and so does a field the cut does not know. The status and the
    /// counts stay the ones of the files: the page shows the claimed task as in progress itself.
    #[test]
    fn a_claim_reaches_a_phone_without_its_address_and_the_id_of_its_chat() {
        let mut entry = json!({
            "id": "open/a", "area": "open", "slug": "a", "title": "A", "status": "open",
            "claim": {
                "by": "cdx", "since": "2026-12-24T04:00:00Z", "until": "2026-12-24T08:00:00Z", "expired": false,
                "host": "box1", "role": "private", "on": "box2", "ip": "192.0.2.10", "pid": 4711,
                "where": { "repo": "shed", "worktree": "w1", "branch": "b1", "path": "E:/repos/shed" },
                "session": { "id": "0b1c-chat-id", "title": "Paint the shed" },
            },
        });
        let given = json!({
            "by": "cdx", "since": "2026-12-24T04:00:00Z", "until": "2026-12-24T08:00:00Z", "expired": false,
            "host": "box1", "role": "private", "on": "box2",
            "where": { "repo": "shed", "worktree": "w1", "branch": "b1" },
            "session": { "title": "Paint the shed" },
        });
        let doc = json!({
            "kind": "tasks.snapshot", "schema": 1, "rev": "rev:000001", "digest": "sha256:1",
            "areas": [{ "name": "open", "open": 1, "by_status": { "open": 1 } }],
            "tasks": [entry],
        });
        let cut = snapshot(&classes(), &doc);
        assert_eq!(cut["tasks"][0]["claim"], given);
        assert_eq!(cut["tasks"][0]["status"], "open");
        assert_eq!(cut["counts"]["by_status"], json!({ "open": 1 }));
        let opened = task(
            &classes(),
            &json!({ "kind": "tasks.task", "task": entry, "body": "" }),
            &[],
        )
        .unwrap();
        assert_eq!(opened["task"]["claim"], given);

        // A chat without a title and a place without a name leave no empty shell; no claim, no field.
        entry["claim"] =
            json!({ "by": "cdx", "until": "x", "session": { "id": "0b1c-chat-id" }, "where": {} });
        let cut = task_entry(&classes(), &entry, &[]).unwrap();
        assert_eq!(cut["claim"], json!({ "by": "cdx", "until": "x" }));
        entry["claim"] = Value::Null;
        assert!(task_entry(&classes(), &entry, &[])
            .unwrap()
            .get("claim")
            .is_none());
    }

    /// The conflict copies of a sync service (`sync_conflicts`) name files of any area, released or not: a phone is
    /// told none of them.
    #[test]
    fn conflict_copies_never_reach_a_phone() {
        let doc = json!({
            "kind": "tasks.snapshot", "schema": 1,
            "areas": [{ "name": "open" }, { "name": "secret" }],
            "plans": [], "projects": [], "tasks": [],
            "sync_conflicts": [{ "file": "secret/ROADMAP/tasks/x.sync-conflict.md",
                                 "original": "secret/ROADMAP/tasks/x.md", "original_there": true }]
        });
        let cut = snapshot(&classes(), &doc);
        assert!(cut.get("sync_conflicts").is_none());
        assert!(!cut.to_string().contains("sync-conflict"));
    }

    /// `touches` reaches a phone (capability `touches`): at a task the plans it plays into that the phone is given, at a
    /// plan the plans it plays into and who plays into it, all of it cut to what the phone is given; `open` counted
    /// again over that, never the engine's count with the tasks of a private area in it.
    #[test]
    fn touches_reach_a_phone_with_only_the_plans_and_tasks_it_is_given() {
        let doc = json!({
            "kind": "tasks.snapshot", "schema": 1,
            "areas": [{ "name": "open" }, { "name": "pub" }, { "name": "secret" }],
            "plans": [
                { "id": "open/p-a", "title": "A", "areas": ["open"], "phase_order": [], "valid": true,
                  "touches": ["open/p-b", "secret/p-hidden", "open/p-mixed"],
                  "touched_by": { "plans": ["open/p-b", "secret/p-hidden"],
                                  "tasks": ["open/t1", "secret/t9", "pub/t2"], "open": 7 } },
                { "id": "open/p-b", "title": "B", "areas": ["open"], "phase_order": [], "valid": true,
                  "touches": ["open/p-a"] },
                { "id": "open/p-mixed", "title": "Mixed", "areas": ["open", "secret"], "phase_order": [],
                  "valid": true },
                { "id": "open/p-c", "title": "C", "areas": ["open"], "phase_order": [], "valid": true,
                  "touched_by": { "plans": ["secret/p-hidden"], "tasks": ["secret/t9"], "open": 3 } },
            ],
            "projects": [],
            "tasks": [
                { "id": "open/t1", "area": "open", "slug": "t1", "title": "T1", "status": "open",
                  "touches": ["open/p-a", "secret/p-hidden", "open/p-mixed", "open/p-a"] },
                { "id": "pub/t2", "area": "pub", "slug": "t2", "title": "T2", "status": "open",
                  "touches": ["open/p-a"] },
                { "id": "open/t3", "area": "open", "slug": "t3", "title": "T3", "status": "open",
                  "plan": "open/p-b" },
                { "id": "open/t4", "area": "open", "slug": "t4", "title": "T4", "status": "open",
                  "touches": ["secret/p-hidden"] },
                { "id": "secret/t9", "area": "secret", "slug": "t9", "title": "T9", "status": "open",
                  "touches": ["open/p-a"] },
            ],
        });
        let cut = snapshot(&classes(), &doc);
        let text = cut.to_string();
        for word in ["secret", "p-hidden", "p-mixed", "\"open\":7"] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        let task = |id: &str| {
            cut["tasks"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["id"] == id)
                .cloned()
                .unwrap()
        };
        assert_eq!(task("open/t1")["touches"], json!(["open/p-a"]));
        assert_eq!(task("pub/t2")["touches"], json!(["open/p-a"]));
        // Nothing left that the phone is given: no field, as the engine writes none.
        assert_eq!(task("open/t4").get("touches"), None);
        let plan = |id: &str| {
            cut["plans"]
                .as_array()
                .unwrap()
                .iter()
                .find(|p| p["id"] == id)
                .cloned()
                .unwrap()
        };
        let a = plan("open/p-a");
        assert_eq!(a["touches"], json!(["open/p-b"]));
        // t1 and t2 name it, t3 is a member of p-b, which plays into it: three open tasks the phone sees.
        assert_eq!(
            a["touched_by"],
            json!({ "plans": ["open/p-b"], "tasks": ["open/t1", "pub/t2"], "open": 3 })
        );
        assert_eq!(plan("open/p-b")["touches"], json!(["open/p-a"]));
        assert_eq!(plan("open/p-b").get("touched_by"), None);
        // Played into only from what the phone may not see: nothing of it.
        assert_eq!(plan("open/p-c").get("touched_by"), None);
        // The document of one task: the same cut, with the plans the phone is given.
        let task_doc = json!({ "kind": "tasks.task", "task": doc["tasks"][0].clone() });
        let given = vec!["open/p-a".to_owned(), "open/p-b".to_owned()];
        let one = super::task(&classes(), &task_doc, &given).unwrap();
        assert_eq!(one["task"]["touches"], json!(["open/p-a"]));
    }

    #[test]
    fn a_snapshot_keeps_only_released_areas_and_no_word_of_the_others() {
        let doc = json!({
            "kind": "tasks.snapshot", "schema": 1, "rev": "rev:000001", "digest": "sha256:1",
            "counts": { "listed": 3, "unlisted": 1, "by_status": { "open": 2, "doing": 1 } },
            "areas": [
                { "name": "open", "open": 1, "by_status": { "open": 1 } },
                { "name": "secret", "open": 1, "by_status": { "open": 1 } },
                { "name": "nameless", "open": 1, "by_status": { "doing": 1 } },
            ],
            "area_groups": [{ "name": "g", "members": ["open", "secret"], "open": 2, "by_status": {} }],
            "reminders": [
                { "id": "open/r", "area": "open", "title": "R", "remind": "2026-11-12", "remind_at": "08:30",
                  "remind_to": ["boss@example.com"] },
                { "id": "secret/r", "area": "secret", "title": "Hidden reminder", "remind": "2026-11-12" },
            ],
            "unlisted": [{ "id": "secret/u", "status": "done", "code": "done-in-roadmap" }],
            "plan": { "critical_path": { "path": ["secret/a"] }, "warnings": [{ "code": "x", "msg": "secret/a" }] },
            "plans": [
                { "id": "open/p-open", "title": "Open plan", "areas": ["open"], "phase_order": [], "valid": true },
                { "id": "open/p-mixed", "title": "Mixed plan", "areas": ["open", "secret"], "phase_order": [], "valid": true },
            ],
            "projects": [],
            "tasks": [
                { "id": "open/a", "area": "open", "slug": "a", "title": "A", "status": "open",
                  "blocked_by": ["secret/a", "open/b"], "after": [], "refs": ["secret/a"],
                  "file": "E:/vault/open/ROADMAP/tasks/a.md", "problems": [{ "code": "x", "msg": "secret/a" }],
                  "plan": "open/p-mixed", "tags": [], "category": [],
                  "remind": "2026-11-13", "remind_at": "09:15", "remind_to": ["boss@example.com"] },
                { "id": "secret/a", "area": "secret", "slug": "a", "title": "Hidden title", "status": "doing" },
                { "id": "nameless/a", "area": "nameless", "slug": "a", "title": "Unclassified title", "status": "open" },
            ],
            "incomplete": ["E:/vault/secret"],
            "estimate": { "quick_wins": ["secret/a"] },
        });
        let cut = snapshot(&classes(), &doc);
        let text = cut.to_string();
        for word in [
            "secret",
            "Hidden",
            "nameless",
            "Unclassified",
            "Mixed",
            "E:/vault",
        ] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        assert_eq!(cut["tasks"][0]["id"], "open/a");
        assert_eq!(cut["tasks"][0]["blocked_by"], json!(["open/b"]));
        assert_eq!(cut["tasks"].as_array().unwrap().len(), 1);
        assert_eq!(
            cut["areas"],
            json!([{ "name": "open", "open": 1, "by_status": { "open": 1 } }])
        );
        assert_eq!(
            cut["counts"],
            json!({ "listed": 1, "unlisted": 0, "by_status": { "open": 1 } })
        );
        assert_eq!(cut["plans"][0]["id"], "open/p-open");
        assert_eq!(cut["reminders"].as_array().unwrap().len(), 1);
        // The time of day of a reminder reaches the phone (it sets it there); the addresses it is mailed to do not.
        assert_eq!(cut["reminders"][0]["remind_at"], "08:30");
        assert_eq!(cut["tasks"][0]["remind"], "2026-11-13");
        assert_eq!(cut["tasks"][0]["remind_at"], "09:15");
        assert!(cut["reminders"][0].get("remind_to").is_none());
        assert!(cut["tasks"][0].get("remind_to").is_none());
        assert_eq!(cut["kind"], "tasks.snapshot");
        // Not the vault's `rev`: one of its own, over what the phone is given; no `digest`.
        let rev = cut["rev"].as_str().unwrap();
        assert!(rev.starts_with("sha256:") && rev.len() == 39, "{rev}");
        assert!(cut.get("digest").is_none());
    }

    #[test]
    fn next_task_and_done_preview_tell_nothing_of_an_area_that_is_not_released() {
        let c = classes();
        let doc = json!({
            "kind": "tasks.next", "task": { "id": "secret/a", "title": "Hidden" },
            "alternatives": [{ "id": "open/a", "title": "A" }, { "id": "pub/b", "title": "B" }],
            "cdx": [{ "id": "secret/c", "title": "Hidden" }], "freed": ["secret/a", "open/a"],
            "ready": { "area": 1, "vault": 9 }, "incomplete": ["secret"],
        });
        let cut = next(&c, &doc);
        assert_eq!(cut["task"]["id"], "open/a");
        assert_eq!(
            cut["alternatives"],
            json!([{ "id": "pub/b", "title": "B" }])
        );
        assert!(
            !cut.to_string().contains("secret") && !cut.to_string().contains("Hidden"),
            "{cut}"
        );

        let task_doc = json!({ "kind": "tasks.task", "task": { "id": "secret/a", "area": "secret" }, "body": "x" });
        assert!(task(&c, &task_doc, &[]).is_none());
        let task_doc = json!({ "kind": "tasks.task", "task": { "id": "open/a", "area": "open",
            "blocked_by": ["secret/z"], "file": "E:/x" }, "body": "text", "steps": [] });
        let cut = task(&c, &task_doc, &[]).unwrap();
        assert_eq!(cut["body"], "text");
        assert_eq!(cut["task"]["blocked_by"], json!([]));
        assert!(cut["task"].get("file").is_none());

        let preview =
            json!({ "kind": "tasks.donepreview", "id": "secret/a", "to": "x", "confirm": "c" });
        assert!(done_preview(&c, &preview, &[]).is_none());
        let preview = json!({ "kind": "tasks.donepreview", "id": "open/a", "to": "x", "confirm": "c",
            "freed": ["secret/b", "open/b"], "closes_plan": "open/p-mixed", "plan": "open/p-open" });
        let cut = done_preview(&c, &preview, &["open/p-open".to_owned()]).unwrap();
        assert_eq!(cut["freed"], json!(["open/b"]));
        assert_eq!(cut["plan"], "open/p-open");
        assert!(cut.get("closes_plan").is_none());
        assert_eq!(cut["confirm"], "c");
    }

    #[test]
    fn the_area_of_an_operation() {
        assert_eq!(
            op_area(&json!({ "op": "new", "area": "secret", "title": "t" })),
            Some("secret")
        );
        assert_eq!(
            op_area(&json!({ "op": "set", "id": "secret/a" })),
            Some("secret")
        );
        assert_eq!(op_area(&json!({ "op": "set" })), None);
    }

    #[test]
    fn the_rev_of_a_phone_moves_only_with_what_it_is_given() {
        let c = classes();
        let doc = |hidden: &str, shown: &str| {
            json!({ "kind": "tasks.snapshot", "rev": format!("rev:{hidden}{shown}"), "tasks": [
                { "id": "secret/a", "area": "secret", "title": hidden, "status": "open" },
                { "id": "open/a", "area": "open", "title": shown, "status": "open" },
            ]})
        };
        let rev = |d: &Value| snapshot(&c, d)["rev"].as_str().unwrap().to_owned();
        assert_eq!(rev(&doc("one", "x")), rev(&doc("two", "x")));
        assert_ne!(rev(&doc("one", "x")), rev(&doc("one", "y")));
    }

    #[test]
    fn a_result_keeps_its_own_fields_and_ids_of_released_areas() {
        let c = classes();
        let doc = json!({ "kind": "tasks.result", "rev": "r", "digest": "d", "ok": true, "dry_run": false,
            "client_op_id": "c", "results": [{ "n": 1, "op": "done", "id": "open/a", "ok": true, "outcome": "done",
            "changed_ids": ["open/a", "secret/b"], "plans_closed": ["open/p", "secret/q"], "notes": ["x"],
            "file": "open/a.md", "error": { "code": "conflict", "message": "secret/b", "retryable": false } }] });
        let cut = result(&c, &doc, &["open/p".to_owned()]);
        assert!(!cut.to_string().contains("secret"), "{cut}");
        assert_eq!(cut["results"][0]["plans_closed"], json!(["open/p"]));
        assert!(cut.get("rev").is_none() && cut["results"][0].get("file").is_none());
        assert_eq!(cut["client_op_id"], "c");
    }

    /// The questions of the self checks for a phone: field by field, only of paths of released areas. An entry whose path
    /// and area do not agree, one without a path and one of an unclassified area are left out; the count over all, the
    /// names of what could not be read, `rev`, `vault` and a field the engine adds later stay on the PC.
    #[test]
    fn the_questions_of_released_areas_reach_a_phone_field_by_field() {
        let question = |path: &str, area: &str| {
            json!({ "path": path, "area": area, "title": path, "path_done": true, "index": 1, "key": "e9a101d1fe8eea39",
                    "text": "What?", "answer": "That.", "state": "due", "answered": "2026-01-01", "known": false,
                    "streak": 0, "due": "2026-01-02", "file": "E:/v/x.md", "later_field": "secret" })
        };
        let counts = |path: &str, area: &str| {
            json!({ "path": path, "area": area, "title": path, "path_done": true, "total": 3, "due": 1, "new": 1,
                    "next_due": "2026-01-08", "later_field": "secret" })
        };
        let of = |make: &dyn Fn(&str, &str) -> Value| {
            json!([
                make("open/p", "open"),
                make("pub/p", "pub"),
                make("secret/p", "secret"),
                make("unknown/p", "unknown"),
                make("secret/p", "open"),
                make("open/p", "secret"),
                { "area": "open", "title": "secret" },
            ])
        };
        let doc = json!({ "kind": "tasks.learn_questions", "schema": 1, "rev": "rev:1", "digest": "sha256:1",
            "vault": { "id": "secret-vault" }, "today": "2026-01-02", "total": 7, "truncated": false,
            "items": of(&question), "paths": of(&counts), "incomplete": ["secret/p: cannot be read"] });
        let cut = learn_questions(&classes(), &doc);
        let mut item = question("open/p", "open");
        let mut path = counts("open/p", "open");
        for (one, fields) in [
            (&mut item, ["file", "later_field"].as_slice()),
            (&mut path, ["later_field"].as_slice()),
        ] {
            for field in fields {
                one.as_object_mut().unwrap().remove(*field);
            }
        }
        assert_eq!(cut["items"][0], item, "{cut}");
        assert_eq!(cut["paths"][0], path, "{cut}");
        for list in ["items", "paths"] {
            let ids: Vec<&str> = cut[list]
                .as_array()
                .unwrap()
                .iter()
                .filter_map(|p| p["path"].as_str())
                .collect();
            assert_eq!(ids, ["open/p", "pub/p"], "{cut}");
        }
        for text in ["secret", "unknown", "E:/"] {
            assert!(!cut.to_string().contains(text), "{text}: {cut}");
        }
        for field in ["rev", "digest", "vault", "total", "incomplete"] {
            assert!(cut.get(field).is_none(), "{field}: {cut}");
        }
        assert_eq!(cut["today"], "2026-01-02");
        assert_eq!(cut["truncated"], false);
        assert_eq!(cut["partial"], true);
        // Nothing the hub can read is no question, not the engine's text.
        assert_eq!(
            learn_questions(&classes(), &Value::Null)["items"],
            json!([])
        );
    }

    /// What an answer to a question sets, above all the day it comes again, reaches the phone that gave it: only of a
    /// path of a released area, only for this operation, and without the file it was written to.
    #[test]
    fn the_answered_question_reaches_a_phone_field_by_field() {
        let entry = |op: &str, id: &str| {
            json!({ "n": 1, "op": op, "id": id, "ok": true, "outcome": "changed", "changed_ids": [],
                    "file": "_Telemetry/history/answers-2026-01.jsonl",
                    "question": { "key": "e9a101d1fe8eea39", "text": "What?", "state": "later",
                                  "answered": "2026-01-02", "known": true, "streak": 1, "due": "2026-01-09",
                                  "file": "E:/v/x.md" } })
        };
        let doc = json!({ "kind": "tasks.result", "ok": true, "results": [
            entry("question_answer", "open/p"), entry("question_answer", "secret/p"),
            entry("question_answer", "unknown/p"), entry("set", "open/p") ] });
        let cut = result(&classes(), &doc, &[]);
        assert_eq!(
            cut["results"][0]["question"],
            json!({ "key": "e9a101d1fe8eea39", "text": "What?", "state": "later", "answered": "2026-01-02",
                    "known": true, "streak": 1, "due": "2026-01-09" }),
            "{cut}"
        );
        for n in 1..4 {
            assert!(cut["results"][n].get("question").is_none(), "{n}: {cut}");
        }
        assert!(!cut.to_string().contains("answers-2026"), "{cut}");
    }

    #[test]
    fn a_ladder_and_what_a_routine_waits_for_reach_a_phone_only_of_released_areas() {
        let c = classes();
        let entry = |after: &str| {
            json!({ "id": "open/r", "area": "open", "title": "R", "repeat": "1w,4w,12w", "repeat_step": 2,
                "repeat_after": after })
        };
        let cut = task_entry(&c, &entry("pub/p#k1"), &[]).unwrap();
        assert_eq!(cut["repeat"], "1w,4w,12w");
        assert_eq!(cut["repeat_step"], 2);
        assert_eq!(cut["repeat_after"], "pub/p#k1");
        let cut = task_entry(&c, &entry("secret/p#k1"), &[]).unwrap();
        assert!(cut.get("repeat_after").is_none(), "{cut}");
        assert_eq!(cut["repeat_step"], 2);

        let preview = json!({ "kind": "tasks.donepreview", "id": "open/r", "to": "x", "confirm": "c",
            "ends_routine": true });
        assert_eq!(
            done_preview(&c, &preview, &[]).unwrap()["ends_routine"],
            true
        );

        let doc = json!({ "kind": "tasks.result", "ok": true, "results": [{ "n": 1, "op": "node_set", "id": "pub/p",
            "ok": true, "changed_ids": ["pub/p", "open/r", "secret/s"], "routines_started": [
                { "id": "open/r", "due": "2027-01-05", "after": "pub/p#k1", "file": "E:/x" },
                { "id": "secret/s", "due": "2027-01-05", "after": "pub/p#k1" },
                { "id": "open/t", "due": "2027-01-05", "after": "secret/q" }] }] });
        let cut = result(&c, &doc, &[]);
        assert_eq!(
            cut["results"][0]["routines_started"],
            json!([{ "id": "open/r", "due": "2027-01-05", "after": "pub/p#k1" }])
        );
        assert!(!cut.to_string().contains("secret"), "{cut}");
    }

    #[test]
    fn the_undo_of_a_reminder_taken_away_on_the_phone_names_no_address() {
        let c = classes();
        // The engine couples the fields: taking away `remind` also takes `remind_to`, so the undo would put back the
        // addresses the phone is never shown.
        let doc = json!({ "kind": "tasks.result", "ok": true, "results": [
            { "n": 1, "op": "set", "id": "open/r", "ok": true,
              "inverse": { "op": "set", "id": "open/r", "if_match": "e2",
                "patch": { "remind": "2026-12-10", "remind_at": "08:30", "remind_to": ["boss@example.com"] } } },
            { "n": 2, "op": "set", "id": "open/s", "ok": true,
              "inverse": { "op": "set", "id": "open/s", "if_match": "e3", "patch": { "remind": "2026-12-11", "status": "open" } } }] });
        let cut = result(&c, &doc, &[]);
        assert!(!cut.to_string().contains('@'), "{cut}");
        assert!(cut["results"][0].get("inverse").is_none(), "{cut}");
        // An undo the phone may send itself stays.
        assert_eq!(
            cut["results"][1]["inverse"]["patch"]["remind"],
            "2026-12-11"
        );
    }

    #[test]
    fn the_result_of_a_write_to_a_list_names_only_the_entries_of_the_lists_released_for_it() {
        let c = classes();
        let doc = json!({ "kind": "tasks.result", "ok": true, "results": [
            { "n": 1, "op": "entry_add", "id": "_list-a/milk", "ok": true, "changed_ids": ["_list-a/milk", "_list-secret/x"],
              "inverse": { "op": "entry_delete", "id": "_list-a/milk", "if_match": "e" } },
            { "n": 2, "op": "entry_set", "id": "_list-a/milk", "ok": true,
              "inverse": { "op": "entry_set", "id": "_list-a/milk", "done": false, "if_match": "e2" } },
            { "n": 3, "op": "entry_set", "id": "_list-secret/x", "ok": true,
              "inverse": { "op": "entry_set", "id": "_list-secret/x", "done": false, "if_match": "e3" } }] });
        let lists = ["_list-a".to_owned()];
        let cut = result_in(&c, &doc, &[], &lists);
        assert_eq!(cut["results"][0]["id"], "_list-a/milk");
        assert_eq!(cut["results"][0]["changed_ids"], json!(["_list-a/milk"]));
        assert!(
            cut["results"][0].get("inverse").is_none(),
            "an undo that deletes is not for a phone"
        );
        assert_eq!(cut["results"][1]["inverse"]["done"], false);
        // an entry of a list that was not judged released is named nowhere
        assert!(
            cut["results"][2].get("id").is_none() && cut["results"][2].get("inverse").is_none(),
            "{cut}"
        );
        assert!(!cut.to_string().contains("secret"), "{cut}");
        // without the list judged released nothing of a list is given at all
        let none = result_in(&c, &doc, &[], &[]);
        assert!(!none.to_string().contains("_list-"), "{none}");
    }

    #[test]
    fn the_undo_a_phone_is_given_is_only_an_operation_it_may_send_itself() {
        let c = classes();
        // The undo of a line of the minutes is the old body of the meeting (`set_body`), with its participants and their
        // addresses, which the phone's cut of a meeting never holds.
        let doc = json!({ "kind": "tasks.result", "ok": true, "results": [
            { "n": 1, "op": "meeting_capture", "id": "open/m", "ok": true,
              "inverse": { "op": "set_body", "id": "open/m", "if_match": "e1",
                "body": "## Teilnehmer\n\n- [ ] Rick <rick@example.org>\n" } },
            // A result of an exercise point gives back the note of the point, which the phone cannot write.
            { "n": 2, "op": "node_set", "id": "open/p", "ok": true,
              "inverse": { "op": "node_set", "id": "open/p", "point": "k1", "state": "open", "note": "old note", "if_match": "e2" } },
            // An undo the phone may send itself stays, as the engine gives it.
            { "n": 3, "op": "meeting_attend", "id": "open/m", "ok": true,
              "inverse": { "op": "meeting_attend", "id": "open/m", "n": 1, "present": false, "if_match": "e3" } },
            { "n": 4, "op": "answer", "id": "open/a", "ok": true,
              "inverse": { "op": "answer", "id": "open/a", "question": "q1", "option": 2, "if_match": "e4" } },
            { "n": 5, "op": "node_set", "id": "open/p", "ok": true,
              "inverse": { "op": "node_set", "id": "open/p", "point": "k1", "state": "open", "if_match": "e5" } }] });
        let cut = result(&c, &doc, &[]);
        assert!(!cut.to_string().contains('@'), "{cut}");
        assert!(!cut.to_string().contains("old note"), "{cut}");
        assert!(cut["results"][0].get("inverse").is_none(), "{cut}");
        assert!(cut["results"][1].get("inverse").is_none(), "{cut}");
        assert_eq!(cut["results"][2]["inverse"]["op"], "meeting_attend");
        assert_eq!(cut["results"][3]["inverse"]["option"], 2);
        assert_eq!(cut["results"][4]["inverse"]["state"], "open");
    }

    #[test]
    fn a_phone_export_holds_no_private_or_unclassified_area() {
        let c = classes();
        let snap = json!({ "kind": "tasks.snapshot", "schema": 1, "rev": "rev:1",
            "areas": [{ "name": "open", "open": 1 }, { "name": "pub", "open": 1 },
                      { "name": "secret", "open": 1 }, { "name": "nameless", "open": 1 }],
            "tasks": [
                { "id": "open/a", "area": "open", "title": "A", "status": "open" },
                { "id": "pub/b", "area": "pub", "title": "B", "status": "open" },
                { "id": "secret/a", "area": "secret", "title": "Hidden", "status": "open" },
                { "id": "nameless/a", "area": "nameless", "title": "Unclassified", "status": "open" },
            ] });
        let next_doc = json!({ "kind": "tasks.next", "task": { "id": "secret/a", "title": "Hidden" },
            "alternatives": [{ "id": "open/a" }, { "id": "pub/b" }, { "id": "open/c" }, { "id": "open/d" }],
            "cdx": [] });
        let doc = phone_export(&c, &snap, &next_doc, "2026-11-13T10:00:00Z");
        let text = doc.to_string();
        for word in ["secret", "Hidden", "nameless", "Unclassified", "private"] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        assert_eq!(doc["kind"], PHONE_EXPORT_KIND);
        assert_eq!(doc["classes_asked"], true);
        assert_eq!(doc["exported_at"], "2026-11-13T10:00:00Z");
        assert_eq!(
            doc["areas"],
            json!([{ "name": "open", "data_class": "internal" }, { "name": "pub", "data_class": "public" }])
        );
        assert_eq!(doc["snapshot"]["tasks"].as_array().unwrap().len(), 2);
        assert_eq!(doc["next"]["task"]["id"], "open/a");
        assert_eq!(doc["next"]["alternatives"].as_array().unwrap().len(), 2);
    }

    fn path_doc(id: &str) -> Value {
        let area = id.split_once('/').map_or("", |(a, _)| a);
        json!({
            "kind": "tasks.path", "schema": 1, "rev": "r", "digest": "d", "vault": { "id": "v" },
            "body": "Lernen.", "body_truncated": false, "progress": { "total": 3 }, "xp": { "earned": 10 },
            "tree_problems": ["secret/x is broken"],
            "path": {
                "id": id, "area": area, "slug": "lua", "title": "Lua lernen", "status": "doing",
                "areas": [area, "secret"], "target": "secret/goal", "project": "secret/p",
                "file": "E:/vault/open/ROADMAP/paths/lua.md", "folder": true, "assets": ["assets/a.png"],
                "cover": "assets/c.png", "problems": ["see secret/x"], "etag": "e1",
                "icon": { "kind": "asset", "value": "assets/i.svg" },
                "level": { "level": 1, "name": "Funke", "badge": "assets/badges/f.svg", "percent": 10 },
            },
            "nodes": [
                { "index": 1, "key": "a", "line": 12, "state": "open", "label": "Docs", "note": "lies das",
                  "link": "https://example.org/docs", "image": "assets/x.png", "promoted": "open/t1" },
                { "index": 2, "key": "b", "parent": 1, "state": "learned", "link": "file:///E:/secret.pdf",
                  "promoted": "secret/t2" },
                { "index": 3, "key": "c", "parent": 1, "state": "seen", "reason": "kenne ich", "link": "assets/y.pdf" },
                { "index": 4, "key": "d", "parent": 1, "state": "open", "label": "Übung", "needs_result": true },
            ],
            "levels": [{ "number": 1, "name": "Funke", "badge": "assets/badges/f.svg", "threshold": 50, "line": 3 }],
        })
    }

    #[test]
    fn a_path_reaches_a_phone_cut_to_what_is_its_own_and_only_of_a_released_area() {
        let c = classes();
        assert!(path(&c, &path_doc("secret/lua")).is_none());
        let cut = path(&c, &path_doc("open/lua")).expect("an internal area is released");
        let text = cut.to_string();
        for word in [
            "secret",
            "E:/",
            "assets/",
            "line",
            "tree_problems",
            "\"rev\"",
            "digest",
            "file:",
        ] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        assert_eq!(cut["path"]["title"], "Lua lernen");
        assert_eq!(cut["path"]["etag"], "e1");
        assert_eq!(
            cut["path"]["level"],
            json!({ "level": 1, "name": "Funke", "percent": 10 })
        );
        assert!(cut["path"].get("icon").is_none(), "{cut}");
        assert_eq!(cut["body"], "Lernen.");
        assert_eq!(cut["nodes"][0]["link"], "https://example.org/docs");
        assert_eq!(cut["nodes"][0]["promoted"], "open/t1");
        assert_eq!(cut["nodes"][0]["note"], "lies das");
        assert!(cut["nodes"][1].get("link").is_none());
        assert!(cut["nodes"][1].get("promoted").is_none());
        assert!(cut["nodes"][2].get("link").is_none());
        assert_eq!(cut["nodes"][2]["reason"], "kenne ich");
        // the engine's word for an exercise learned with its result (capability `path_needs_result`)
        assert_eq!(cut["nodes"][3]["needs_result"], json!(true), "{cut}");
        assert!(cut["nodes"][0].get("needs_result").is_none(), "{cut}");
        assert_eq!(
            cut["levels"],
            json!([{ "number": 1, "name": "Funke", "threshold": 50 }])
        );
    }

    #[test]
    fn the_list_of_paths_holds_those_of_released_areas_and_says_only_that_it_is_partial() {
        let c = classes();
        let mut emoji = path_doc("pub/rust")["path"].clone();
        emoji["icon"] = json!({ "kind": "emoji", "value": "🦀" });
        let doc = json!({
            "kind": "tasks.paths", "rev": "r",
            "items": [path_doc("open/lua")["path"], path_doc("secret/lua")["path"], emoji,
                      { "id": "nameless/x", "area": "nameless" }, { "id": "open/y", "area": "pub" }],
            "incomplete": ["secret: cannot read"],
        });
        let cut = paths(&c, &doc);
        let ids: Vec<&str> = cut["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|i| i["id"].as_str())
            .collect();
        assert_eq!(ids, ["open/lua", "pub/rust"]);
        assert_eq!(
            cut["items"][1]["icon"],
            json!({ "kind": "emoji", "value": "🦀" })
        );
        assert_eq!(cut["partial"], true);
        assert!(!cut.to_string().contains("secret"), "{cut}");
        assert!(cut.get("rev").is_none());
    }

    #[test]
    fn what_a_path_builds_on_reaches_a_phone_only_with_ids_of_released_areas() {
        let c = classes();
        let mut lua = path_doc("open/lua")["path"].clone();
        lua["stage"] = json!("waiting");
        lua["requires_gate"] = json!("hard");
        lua["project"] = json!("secret/proj");
        lua["requires"] = json!([
            { "id": "pub/rust", "gate": "hard", "kind": "path", "met": false },
            { "id": "secret/c", "gate": "hard", "kind": "project", "met": false },
            { "id": "secret/nope", "gate": "soft", "kind": "unknown", "met": false },
            { "id": "other:secret/x", "gate": "soft", "kind": "foreign", "met": false },
        ]);
        lua["waiting_on"] = json!([
            { "id": "pub/rust" },
            { "id": "secret/c" },
            { "id": "open/p", "via": "secret/proj" },
        ]);
        let mut rust = path_doc("pub/rust")["path"].clone();
        rust["project"] = json!("open/p");
        let doc = json!({
            "kind": "tasks.paths", "rev": "r", "items": [lua, rust], "incomplete": [],
            "requires_cycles": [["open/lua", "pub/rust"], ["open/lua", "secret/c"]],
            "done_projects": [
                { "id": "open/done", "area": "open", "title": "Fertig", "file": "E:/v/p.md" },
                { "id": "secret/done", "area": "secret", "title": "Geheim" },
            ],
        });
        let cut = paths(&c, &doc);
        let first = &cut["items"][0];
        assert_eq!(first["stage"], "waiting");
        assert_eq!(first["requires_gate"], "hard");
        assert!(first.get("project").is_none(), "{first}");
        assert_eq!(
            first["requires"],
            json!([
                { "id": "pub/rust", "gate": "hard", "kind": "path", "met": false },
                { "hidden": true, "gate": "hard", "kind": "project", "met": false },
                { "gate": "soft", "kind": "unknown", "met": false },
                { "gate": "soft", "kind": "foreign", "met": false },
            ])
        );
        assert_eq!(
            first["waiting_on"],
            json!([{ "id": "pub/rust" }, { "hidden": true }, { "id": "open/p" }])
        );
        assert_eq!(cut["items"][1]["project"], "open/p");
        assert_eq!(cut["requires_cycles"], json!([["open/lua", "pub/rust"]]));
        assert_eq!(
            cut["done_projects"],
            json!([{ "id": "open/done", "area": "open", "title": "Fertig" }])
        );
        assert!(!cut.to_string().contains("secret"), "{cut}");
    }

    fn meeting_doc(id: &str) -> Value {
        let area = id.split_once('/').map_or("", |(a, _)| a);
        json!({
            "kind": "tasks.meeting", "rev": "r", "digest": "d", "body_truncated": false,
            "body": "Kurz.\n\n## Teilnehmer\n\n- [ ] Rick <rick@example.org>\n\n## Unterlagen\n\n- https://example.org/slides\n\n## Protokoll\n\n- 10:00 Start\n",
            "meeting": {
                "id": id, "area": area, "slug": "m", "title": "Sync", "status": "planned", "date": "2026-11-24",
                "time": "10:00", "starts_at": "2026-11-24T10:00", "location": "Raum 3",
                "online": "https://teams.microsoft.com/l/x", "online_service": "teams",
                "recording": "https://example.org/rec", "notify_to": ["rick@example.org"],
                "participants": { "total": 1, "present": 0 }, "tasks": [format!("{area}/t1"), "secret/t2"],
                "file": "E:/v/m.md", "folder": true, "assets": ["assets/a.png"], "cover": "assets/c.png",
                "icon": { "kind": "emoji", "value": "📅" }, "problems": ["secret"], "etag": "e1",
            },
            "agenda": [{ "n": 1, "text": "Stand", "ticked": false }],
            "participants": [{ "n": 1, "name": "Rick", "email": "rick@example.org", "role": "Organisator", "present": false }],
            "documents": [
                { "n": 1, "text": "Folien", "kind": "web", "href": "https://example.org/slides" },
                { "n": 2, "text": "Notiz", "kind": "path", "href": "E:/notes/n.md" },
                { "n": 3, "text": "Bild", "kind": "asset", "href": "assets/a.png" },
            ],
            "followups": [
                { "n": 1, "text": "Mail", "ticked": false, "task": format!("{area}/t3") },
                { "n": 2, "text": "Geheim", "ticked": false, "task": "secret/t4" },
            ],
        })
    }

    #[test]
    fn a_meeting_of_an_internal_area_reaches_a_phone_without_its_people_and_without_its_links() {
        let c = classes();
        assert!(meeting(&c, &meeting_doc("secret/m"), Release::new(true, true)).is_none());
        let cut =
            meeting(&c, &meeting_doc("open/m"), Release::default()).expect("internal is released");
        let text = cut.to_string();
        for word in [
            "rick",
            "Rick",
            "teams",
            "example.org",
            "E:/",
            "assets/",
            "secret",
            "\"rev\"",
            "Teilnehmer",
        ] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        assert_eq!(cut["meeting"]["location"], "Raum 3");
        assert_eq!(cut["meeting"]["tasks"], json!(["open/t1"]));
        assert_eq!(
            cut["meeting"]["icon"],
            json!({ "kind": "emoji", "value": "📅" })
        );
        assert_eq!(cut["participants"], json!([]));
        assert!(cut["body"].as_str().unwrap().contains("## Protokoll"));
        assert_eq!(cut["agenda"][0]["text"], "Stand");
        assert_eq!(
            cut["documents"],
            json!([{ "n": 1, "text": "Folien", "kind": "web" }, { "n": 2, "text": "Notiz", "kind": "text" },
                   { "n": 3, "text": "Bild", "kind": "text" }])
        );
        assert_eq!(cut["followups"][0]["task"], "open/t3");
        assert!(cut["followups"][1].get("task").is_none());
        // With `meetings.internal_links` the addresses of an internal meeting may leave, its people still not.
        let linked = meeting(&c, &meeting_doc("open/m"), Release::new(true, false)).unwrap();
        assert_eq!(
            linked["meeting"]["online"],
            "https://teams.microsoft.com/l/x"
        );
        assert_eq!(linked["documents"][0]["href"], "https://example.org/slides");
        assert!(!linked.to_string().contains("rick"), "{linked}");
        assert!(linked["meeting"].get("participants").is_none(), "{linked}");
    }

    #[test]
    fn with_internal_people_an_internal_meeting_gives_its_people_by_name_only() {
        let c = classes();
        let cut = meeting(&c, &meeting_doc("open/m"), Release::new(false, true)).unwrap();
        assert_eq!(
            cut["participants"],
            json!([{ "n": 1, "name": "Rick", "present": false }])
        );
        assert_eq!(cut["meeting"]["participants"]["total"], 1);
        let text = cut.to_string();
        // No address of a person, and the section of the body (it holds the addresses) stays out; no link either.
        for word in ["rick@", "example.org", "Teilnehmer", "teams"] {
            assert!(!text.contains(word), "{word} in {text}");
        }
        // The people of a private area never, whatever the settings say.
        assert!(meeting(&c, &meeting_doc("secret/m"), Release::new(true, true)).is_none());
        // Off (the default): as before, no people.
        let off = meeting(&c, &meeting_doc("open/m"), Release::default()).unwrap();
        assert_eq!(off["participants"], json!([]));
        assert!(off["meeting"].get("participants").is_none(), "{off}");
    }

    #[test]
    fn the_people_of_a_meeting_are_released_by_class_and_setting() {
        let c = classes();
        for (area, off, on) in [
            ("pub", true, true),
            ("open", false, true),
            ("secret", false, false),
            ("nope", false, false),
        ] {
            assert_eq!(meeting_people(&c, area, Release::default()), off, "{area}");
            assert_eq!(
                meeting_people(&c, area, Release::new(true, true)),
                on,
                "{area}"
            );
        }
    }

    #[test]
    fn a_meeting_of_a_public_area_reaches_a_phone_with_its_people_and_links_but_no_file() {
        let c = classes();
        let cut = meeting(&c, &meeting_doc("pub/m"), Release::default()).unwrap();
        assert_eq!(cut["meeting"]["online"], "https://teams.microsoft.com/l/x");
        assert_eq!(cut["meeting"]["recording"], "https://example.org/rec");
        assert_eq!(cut["meeting"]["participants"]["total"], 1);
        // The people by number, name and tick: no address, no role, and the section of the body that holds them stays
        // out; the documents of a public meeting stay in.
        assert_eq!(
            cut["participants"],
            json!([{ "n": 1, "name": "Rick", "present": false }])
        );
        let body = cut["body"].as_str().unwrap();
        assert!(!body.contains("## Teilnehmer"), "{body}");
        assert!(
            body.contains("## Unterlagen") && body.contains("## Protokoll"),
            "{body}"
        );
        let text = cut.to_string();
        for word in [
            "notify_to",
            "E:/",
            "assets/",
            "problems",
            "secret",
            "rick@",
            "email",
            "Organisator",
            "role",
        ] {
            assert!(!text.contains(word), "{word} in {text}");
        }
    }

    #[test]
    fn no_meeting_gives_a_phone_an_address_or_a_role_of_its_people_whatever_its_class() {
        let c = classes();
        for (id, release) in [
            ("pub/m", Release::default()),
            ("pub/m", Release::new(true, true)),
            ("open/m", Release::new(true, true)),
            ("open/m", Release::default()),
        ] {
            let cut = meeting(&c, &meeting_doc(id), release).unwrap();
            let text = cut.to_string();
            for word in ["rick@", "email", "Organisator", "role", "Teilnehmer"] {
                assert!(!text.contains(word), "{id} {release:?}: {word} in {text}");
            }
            for p in cut["participants"].as_array().unwrap() {
                let keys: Vec<&String> = p.as_object().unwrap().keys().collect();
                assert_eq!(keys, ["n", "name", "present"], "{id} {release:?}");
            }
        }
    }

    #[test]
    fn the_list_of_meetings_holds_those_of_released_areas_and_no_count_of_the_vault() {
        let c = classes();
        let doc = json!({
            "kind": "tasks.meetings", "total": 3, "next_offset": 100,
            "items": [meeting_doc("open/m")["meeting"], meeting_doc("secret/m")["meeting"], meeting_doc("pub/m")["meeting"]],
        });
        let cut = meetings(&c, &doc, Release::default());
        let ids: Vec<&str> = cut["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|m| m["id"].as_str())
            .collect();
        assert_eq!(ids, ["open/m", "pub/m"]);
        assert!(
            cut.get("total").is_none() && cut.get("next_offset").is_none(),
            "{cut}"
        );
        assert_eq!(cut["partial"], true);
        assert!(cut["items"][0].get("online").is_none());
    }

    #[test]
    fn a_request_without_a_caller_is_taken_as_a_device() {
        use super::super::Caller;
        assert!(super::super::routes::is_device(None));
        assert!(super::super::routes::is_device(Some(&Caller::Device(
            "d".into()
        ))));
        assert!(!super::super::routes::is_device(Some(&Caller::Pc)));
    }
}
