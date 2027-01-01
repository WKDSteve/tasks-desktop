//! The way back of a phone's move in the working order, as a whole.
//!
//! A `reorder` may number neighbours of the moved task too. The engine answers with `inverse` (a `reorder`, which gets the
//! place back and leaves the numbers) and with `restore`: one `set { order }` per written file that gives each its old
//! value. A phone is not given `restore` and may not send such a `set`. The hub keeps it, for the last move of each phone
//! only, and when the phone then sends exactly the `inverse` it was given, carries `restore` out instead. So a phone can
//! write nothing it chose: only the state from before its own move, and only while no written file changed since
//! (`if_match` of every `set`). Kept in memory: after a restart of the hub the same request is the plain `reorder`.

use std::collections::HashMap;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use super::answer::ask_as;
use super::*;

#[derive(Clone)]
pub(super) struct WayBack {
    inverse: Value,
    restore: Vec<Value>,
}

/// The way back of the last move of each phone, by its device id.
#[derive(Default)]
pub(super) struct Undos(Mutex<HashMap<String, WayBack>>);

impl Undos {
    /// The kept way back, when `request` is exactly it: one operation, equal to the `inverse` the phone was given, and no
    /// dry run.
    pub(super) fn matching(&self, device: &str, request: &Value) -> Option<WayBack> {
        if request.get("dry_run").and_then(Value::as_bool) == Some(true) {
            return None;
        }
        let [op] = request.get("ops")?.as_array()?.as_slice() else {
            return None;
        };
        let held = self.0.lock().ok()?;
        held.get(device).filter(|w| &w.inverse == op).cloned()
    }

    /// What the engine answered to a move of the phone: its way back replaces the one before.
    pub(super) fn remember(&self, device: &str, reply: &str) {
        let Ok(doc) = serde_json::from_str::<Value>(reply) else {
            return;
        };
        let entry = &doc["results"][0];
        if doc["dry_run"] == json!(true) || entry["op"] != "reorder" || entry["ok"] != json!(true) {
            return;
        }
        let (Some(restore), true) = (entry["restore"].as_array(), entry["inverse"].is_object())
        else {
            return;
        };
        if let Ok(mut held) = self.0.lock() {
            let way = WayBack {
                inverse: entry["inverse"].clone(),
                restore: restore.clone(),
            };
            held.insert(device.to_owned(), way);
        }
    }
}

/// Carry `way` out for `request` (the `reorder` the phone sent) and answer as the engine answers that `reorder`. All the
/// `set`s are asked as a dry run first, so that a file changed since the move leaves every file as it is. The way back
/// stays kept whatever came of it: sent again (a lost answer, a second press), its `if_match`es no longer hold and it is
/// refused without a write, never taken for the plain `reorder` that would leave the numbers and report success.
// The error is the answer to send, as in `answer.rs`: a response is large, and rare.
#[allow(clippy::result_large_err)]
pub(super) async fn put_back(
    st: &Shared,
    request: &Value,
    way: &WayBack,
) -> Result<String, Response> {
    let sets = |dry_run: bool| {
        let mut ask = request.clone();
        ask["dry_run"] = json!(dry_run);
        ask["ops"] = Value::Array(way.restore.clone());
        ask
    };
    let mut reply = ask_as(st, true, Calls::Ops, Some(&sets(true))).await?.text;
    if refusal_of(&reply).is_none() {
        reply = ask_as(st, true, Calls::Ops, Some(&sets(false))).await?.text;
    }
    Ok(as_reorder(&reply, request))
}

/// The error of the first operation that did not go, if any (`None` too for an answer without one result per operation
/// being readable, which is then an error of its own).
fn refusal_of(reply: &str) -> Option<Value> {
    let doc: Value = serde_json::from_str(reply).unwrap_or(Value::Null);
    let unreadable = || json!({ "code": "internal", "retryable": false });
    match doc["results"].as_array() {
        Some(results) => results
            .iter()
            .find(|e| e["ok"] != json!(true))
            .map(|e| e.get("error").cloned().unwrap_or_else(unreadable)),
        None => Some(unreadable()),
    }
}

/// The answer to the `set`s, as one entry for the `reorder` they stand for.
fn as_reorder(reply: &str, request: &Value) -> String {
    let refused = refusal_of(reply);
    let mut doc: Map<String, Value> = serde_json::from_str(reply).unwrap_or_default();
    let results = doc
        .get("results")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let changed: Vec<Value> = results
        .iter()
        .filter_map(|e| e["changed_ids"].as_array())
        .flatten()
        .cloned()
        .collect();
    let mut entry = json!({
        "n": 1,
        "op": "reorder",
        "id": request["ops"][0]["id"],
        "ok": refused.is_none(),
        "outcome": if refused.is_none() { "changed" } else { "failed" },
        "writes": changed.len(),
        "changed_ids": changed,
    });
    if let Some(error) = &refused {
        entry["error"] = error.clone();
    }
    doc.insert("ok".to_owned(), Value::Bool(refused.is_none()));
    doc.insert("dry_run".to_owned(), Value::Bool(false));
    doc.insert("results".to_owned(), Value::Array(vec![entry]));
    Value::Object(doc).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(op: Value) -> Value {
        json!({ "client_op_id": "c", "ops": [op] })
    }

    fn moved() -> String {
        json!({ "results": [{ "op": "reorder", "ok": true,
            "inverse": { "op": "reorder", "id": "a/x", "after": "a/y", "if_match": "e" },
            "restore": [{ "op": "set", "id": "a/x", "patch": { "order": null }, "if_match": "e" }] }] })
        .to_string()
    }

    #[test]
    fn only_the_inverse_of_that_phone_is_the_way_back() {
        let undos = Undos::default();
        undos.remember("one", &moved());
        let back = json!({ "op": "reorder", "id": "a/x", "if_match": "e", "after": "a/y" });
        assert!(undos.matching("one", &request(back.clone())).is_some());
        assert!(undos.matching("two", &request(back.clone())).is_none());
        let mut other = back.clone();
        other["after"] = json!("a/z");
        assert!(undos.matching("one", &request(other)).is_none());
        let mut dry = request(back.clone());
        dry["dry_run"] = json!(true);
        assert!(undos.matching("one", &dry).is_none());
    }

    #[test]
    fn a_refused_set_is_one_failed_reorder() {
        let reply = json!({ "results": [
            { "ok": true, "changed_ids": [] },
            { "ok": false, "error": { "code": "conflict" } }] })
        .to_string();
        let doc: Value =
            serde_json::from_str(&as_reorder(&reply, &request(json!({ "id": "a/x" })))).unwrap();
        assert_eq!(doc["ok"], json!(false));
        assert_eq!(doc["results"][0]["op"], "reorder");
        assert_eq!(doc["results"][0]["error"]["code"], "conflict");
    }
}
