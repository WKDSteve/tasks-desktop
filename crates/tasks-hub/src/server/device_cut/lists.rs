//! The checklists a paired phone is given (appkit `MOB-02`, decision of 2026-12-06: the class is **per list**).
//!
//! `list.md` of a list may say `class: public | internal | private`; no entry in the file means `internal`, and the
//! **engine** says so: it always gives `class` (`internal` for a missing entry, otherwise the value as written) in
//! `tasks.checklists` and `tasks.checklist`. A phone sees and writes `public` and `internal` lists, never a `private`
//! one. **Fail closed:** a value that is not exactly one of the two released words (another word, another case, a
//! number, a list, an empty text) counts as `private`, and so does a list **without** the key: that is an engine too old
//! to know the class, which would otherwise open every private list to the phone. The policy is this module's.
//!
//! The cut holds on every way: the lists, one list with its entries, the writes (`entry_add`, `entry_set`) and the
//! photo of an entry (`upload`). A list the phone may not see answers like one that is not there, and a phone never
//! writes `class` itself (it is no field of any operation released for it).

use serde_json::{Map, Value};

use super::{copy, HEAD_FIELDS};

/// The class of a list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ListClass {
    Public,
    Internal,
    Private,
}

impl ListClass {
    /// The class a list has by what the engine gave as its `class`: exactly a known word is that class, anything else is
    /// `private`, also no key at all (the engine always gives one; a missing one means an engine too old).
    pub(crate) fn of(raw: Option<&Value>) -> Self {
        match raw {
            Some(Value::String(word)) => match word.as_str() {
                "public" => Self::Public,
                "internal" => Self::Internal,
                _ => Self::Private,
            },
            _ => Self::Private,
        }
    }

    /// Whether a phone may see and write a list of this class.
    pub(crate) fn released(self) -> bool {
        matches!(self, Self::Public | Self::Internal)
    }
}

/// Whether a phone may see the list `head` of a document (an item of `tasks.checklists`, the `list` of `tasks.checklist`).
pub(crate) fn released_list(head: &Value) -> bool {
    head["id"].is_string() && ListClass::of(head.get("class")).released()
}

/// Whether a list of the engine's `tasks.checklists` has no `class` at all: the engine is too old to give the class, and
/// the phone gets no list (`released_list`). The PC says so.
pub(crate) fn engine_gives_no_class(doc: &Value) -> bool {
    doc["items"]
        .as_array()
        .is_some_and(|items| items.iter().any(|head| head.get("class").is_none()))
}

/// The list an entry id (`_list-<list>/<slug>`) belongs to, or `None` when it is no such id.
pub(crate) fn list_of_entry(id: &str) -> Option<&str> {
    // Plain names only: no dots at the start, no `..`, no character a path could use (an id of a phone reaches the engine
    // and, for a photo, the folder of the entry).
    let plain = |t: &str| {
        !t.is_empty()
            && t.len() <= 128
            && !t.starts_with('.')
            && !t.contains("..")
            && t.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    };
    let (list, slug) = id.split_once('/')?;
    (list.starts_with("_list-") && plain(list) && plain(slug)).then_some(list)
}

/// The list an operation of a phone writes to: the list of `entry_add`, the list of the entry of `entry_set`; `None` for
/// any other operation.
pub(crate) fn op_list(op: &Value) -> Option<&str> {
    match op["op"].as_str() {
        Some("entry_add") => op["list"]
            .as_str()
            .filter(|l| l.starts_with("_list-") && !l.contains('/')),
        Some("entry_set") => op["id"].as_str().and_then(list_of_entry),
        _ => None,
    }
}

/// Whether `op` is one of the writes to a list a phone may do (`device_op_level`).
pub(crate) fn is_entry_op(op: &str) -> bool {
    matches!(op, "entry_add" | "entry_set")
}

/// The fields of the head of a list a phone is given: no `class`, no path.
const LIST_FIELDS: &[&str] = &["id", "title", "created", "total", "open", "etag"];

/// The fields of an entry a phone is given: the entry as it is written. Not the file (a path of the PC), not the assets
/// (their files and folders), not the points.
const ENTRY_FIELDS: &[&str] = &[
    "id",
    "slug",
    "title",
    "created",
    "rank",
    "done",
    "favorite",
    "parent",
    "depth",
    "children",
    "children_open",
    "tags",
    "text",
    "folder",
    "etag",
];

/// `tasks.checklists` for a phone: the lists of a released class, their counts as the engine counted them.
pub(crate) fn lists(doc: &Value) -> Value {
    let mut out = copy(doc, HEAD_FIELDS);
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|head| released_list(head))
        .map(|head| Value::Object(copy(head, LIST_FIELDS)))
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    Value::Object(out)
}

/// `tasks.checklist` for a phone, or `None` (the hub answers `not_found`, the same as for a list that is not there)
/// when the list is not of a released class. The entries are those of that list and only theirs.
pub(crate) fn list(doc: &Value) -> Option<Value> {
    if !released_list(&doc["list"]) {
        return None;
    }
    let id = doc["list"]["id"].as_str()?;
    let mut out = copy(doc, HEAD_FIELDS);
    out.insert(
        "list".to_owned(),
        Value::Object(copy(&doc["list"], LIST_FIELDS)),
    );
    for field in [
        "state",
        "total",
        "matching",
        "offset",
        "limit",
        "next_offset",
    ] {
        if let Some(value) = doc.get(field) {
            out.insert(field.to_owned(), value.clone());
        }
    }
    let items: Vec<Value> = doc["items"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter(|entry| entry["id"].as_str().and_then(list_of_entry) == Some(id))
        .map(|entry| Value::Object(copy(entry, ENTRY_FIELDS)))
        .collect();
    out.insert("items".to_owned(), Value::Array(items));
    Some(Value::Object(out))
}

/// The fields of the operations a phone may send to a list, as `device_op_fields` has them.
pub(crate) fn op_fields(op: &str) -> &'static [&'static str] {
    match op {
        // A new entry: its title, its text and its tags, and the `id` the phone chose for it (`new_entry_id`), so that a
        // write sent again after its answer was lost is `exists` and no second entry. Not `fields` (they make an entry
        // again, with a time, a state and a rank), nothing of the list itself.
        "entry_add" => &["op", "list", "id", "title", "body", "tags"],
        // Ticked or opened again, its title, text and tags; not pinned, nested or moved.
        "entry_set" => &["op", "id", "title", "done", "body", "tags", "if_match"],
        _ => &[],
    }
}

/// Whether `id` is one a phone may choose for a new entry of `list`: `<list>/<yyyymmdd>-<hhmmss>-<32 lower-case hex
/// digits>`, exactly. The random part (a whole UUID) hits no entry that is there; no other name may be chosen.
fn new_entry_id(id: &str, list: &str) -> bool {
    let Some(slug) = id.strip_prefix(list).and_then(|r| r.strip_prefix('/')) else {
        return false;
    };
    let parts: Vec<&str> = slug.split('-').collect();
    let digits = |t: &str, n: usize| t.len() == n && t.bytes().all(|b| b.is_ascii_digit());
    matches!(parts.as_slice(), [day, time, random]
        if digits(day, 8)
            && digits(time, 6)
            && random.len() == 32
            && random.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')))
}

fn text(value: &Value, max: usize) -> bool {
    value
        .as_str()
        .is_some_and(|t| t.len() <= max && !t.chars().any(char::is_control))
}

/// The text of an entry may run over several lines: line breaks and tabs are allowed, every other control character is not.
fn body_text(value: &Value, max: usize) -> bool {
    value.as_str().is_some_and(|t| {
        t.len() <= max
            && !t
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    })
}

/// Whether one operation of a phone to a list holds only what is released for it: texts of a plausible length, tags as
/// a list of short texts, `done` as a flag, a list or an entry id of the form `_list-<slug>[/<slug>]`.
pub(crate) fn op_shape(op: &Map<String, Value>) -> bool {
    let name = op.get("op").and_then(Value::as_str).unwrap_or("");
    if !op.keys().all(|k| op_fields(name).contains(&k.as_str())) {
        return false;
    }
    let ok_text = |key: &str, max: usize| op.get(key).is_none_or(|v| text(v, max));
    let ok_tags = op.get("tags").is_none_or(|t| {
        t.as_array()
            .is_some_and(|l| l.len() <= 20 && l.iter().all(|t| text(t, 40)))
    });
    let ok_body = op.get("body").is_none_or(|v| body_text(v, 20_000));
    let common = ok_text("title", 400) && ok_body && ok_tags;
    match name {
        "entry_add" => {
            common
                && op
                    .get("title")
                    .is_some_and(|t| t.as_str().is_some_and(|t| !t.trim().is_empty()))
                && op.get("list").and_then(Value::as_str).is_some_and(|l| {
                    l.starts_with("_list-")
                        && !l.contains('/')
                        && op
                            .get("id")
                            .is_none_or(|id| id.as_str().is_some_and(|id| new_entry_id(id, l)))
                })
        }
        "entry_set" => {
            common
                && op
                    .get("id")
                    .and_then(Value::as_str)
                    .and_then(list_of_entry)
                    .is_some()
                && op.get("done").is_none_or(Value::is_boolean)
                && ok_text("if_match", 200)
                && op
                    .keys()
                    .any(|k| matches!(k.as_str(), "title" | "done" | "body" | "tags"))
        }
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn head(id: &str, class: Option<Value>) -> Value {
        let mut h = json!({ "id": id, "title": id, "created": "2026-01-01", "total": 2, "open": 1, "etag": "e" });
        if let Some(c) = class {
            h["class"] = c;
        }
        h
    }

    // ── the class: fail closed ────────────────────────────────────────────────

    #[test]
    fn only_the_three_words_are_known_and_no_key_is_private() {
        assert_eq!(
            ListClass::of(None),
            ListClass::Private,
            "no key: an engine too old"
        );
        assert_eq!(ListClass::of(Some(&json!(null))), ListClass::Private);
        assert_eq!(ListClass::of(Some(&json!("public"))), ListClass::Public);
        assert_eq!(ListClass::of(Some(&json!("internal"))), ListClass::Internal);
        assert_eq!(ListClass::of(Some(&json!("private"))), ListClass::Private);
    }

    #[test]
    fn a_broken_or_unknown_class_is_private() {
        for bad in [
            json!("Public"),
            json!("PRIVATE"),
            json!(" public"),
            json!("public "),
            json!("secret"),
            json!(""),
            json!(1),
            json!(true),
            json!(["public"]),
            json!({ "class": "public" }),
        ] {
            assert_eq!(ListClass::of(Some(&bad)), ListClass::Private, "{bad}");
        }
    }

    // ── the list of lists ────────────────────────────────────────────────────

    #[test]
    fn the_lists_give_the_released_ones_and_never_name_a_private_one() {
        let doc = json!({ "kind": "tasks.checklists", "items": [
            head("_list-a", Some(json!("internal"))),
            head("_list-b", Some(json!("public"))),
            head("_list-secret", Some(json!("private"))),
            head("_list-odd", Some(json!("Private "))),
            head("_list-num", Some(json!(7))),
        ]});
        let cut = lists(&doc);
        let ids: Vec<&str> = cut["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["id"].as_str().unwrap())
            .collect();
        assert_eq!(ids, ["_list-a", "_list-b"]);
        let text = cut.to_string();
        assert!(
            !text.contains("secret") && !text.contains("odd") && !text.contains("num"),
            "{text}"
        );
        assert!(
            cut["items"][0].get("class").is_none(),
            "the class is not given to the phone"
        );
    }

    #[test]
    fn an_entry_id_is_a_list_and_a_slug_of_plain_names_only() {
        assert_eq!(list_of_entry("_list-a/milk"), Some("_list-a"));
        for bad in [
            "_list-a/..",
            "_list-a/.x",
            "_list-a/a..b",
            "_list-a/x y",
            "_list-a/x\\y",
            "_list-a/%2e%2e",
            "_list-a/",
            "_list-a/x/y",
            "area/x",
        ] {
            assert_eq!(list_of_entry(bad), None, "{bad:?}");
            let op = json!({ "op": "entry_set", "id": bad, "done": true });
            assert!(!op_shape(op.as_object().unwrap()), "{bad:?}");
        }
    }

    #[test]
    fn an_engine_that_gives_no_class_opens_no_list_and_is_noticed() {
        let old = json!({ "items": [head("_list-a", None), head("_list-b", None)] });
        assert!(engine_gives_no_class(&old));
        assert_eq!(lists(&old)["items"], json!([]), "no list for the phone");
        let one = json!({ "kind": "tasks.checklist", "list": head("_list-a", None), "items": [entry("_list-a/s")] });
        assert!(list(&one).is_none());
        let new = json!({ "items": [head("_list-a", Some(json!("internal")))] });
        assert!(!engine_gives_no_class(&new));
        assert!(!engine_gives_no_class(&json!({ "items": [] })));
    }

    #[test]
    fn a_head_without_an_id_is_not_given() {
        let doc = json!({ "items": [{ "title": "x" }] });
        assert_eq!(lists(&doc)["items"], json!([]));
    }

    // ── one list ─────────────────────────────────────────────────────────────

    fn entry(id: &str) -> Value {
        json!({ "id": id, "slug": "s", "title": "t", "created": "c", "tags": [], "text": "x", "file": "C:/vault/_list-a/s.md",
                "assets": { "images": ["a.png"] }, "points": ["p"], "etag": "e" })
    }

    #[test]
    fn a_private_list_is_not_there_for_the_phone() {
        let doc = json!({ "kind": "tasks.checklist", "list": head("_list-secret", Some(json!("private"))),
                          "items": [entry("_list-secret/s")] });
        assert!(list(&doc).is_none());
        let broken =
            json!({ "list": head("_list-secret", Some(json!(["internal"]))), "items": [] });
        assert!(list(&broken).is_none());
        assert!(
            list(&json!({ "items": [] })).is_none(),
            "no head at all: closed"
        );
    }

    #[test]
    fn a_released_list_gives_its_entries_without_a_path_or_assets_and_none_of_another_list() {
        let doc = json!({ "kind": "tasks.checklist", "list": head("_list-a", Some(json!("internal"))),
                          "items": [entry("_list-a/s"), entry("_list-secret/s"), entry("task-area/x")] });
        let cut = list(&doc).unwrap();
        let items = cut["items"].as_array().unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0]["id"], "_list-a/s");
        for gone in ["file", "assets", "points"] {
            assert!(items[0].get(gone).is_none(), "{gone}");
        }
        assert!(cut["list"].get("class").is_none());
    }

    // ── the writes ───────────────────────────────────────────────────────────

    #[test]
    fn the_list_of_a_write_is_read_from_the_operation() {
        assert_eq!(
            op_list(&json!({ "op": "entry_add", "list": "_list-a", "title": "t" })),
            Some("_list-a")
        );
        assert_eq!(
            op_list(&json!({ "op": "entry_set", "id": "_list-a/x" })),
            Some("_list-a")
        );
        assert_eq!(
            op_list(&json!({ "op": "entry_add", "list": "area/x" })),
            None
        );
        assert_eq!(
            op_list(&json!({ "op": "entry_add", "list": "_list-a/x" })),
            None
        );
        assert_eq!(op_list(&json!({ "op": "entry_set", "id": "area/x" })), None);
        assert_eq!(op_list(&json!({ "op": "set", "id": "_list-a/x" })), None);
    }

    fn shape(op: Value) -> bool {
        op_shape(op.as_object().unwrap())
    }

    #[test]
    fn a_phone_writes_no_class_and_no_other_field() {
        assert!(shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "milk", "tags": ["x"] })
        ));
        assert!(shape(
            json!({ "op": "entry_set", "id": "_list-a/m", "done": true, "if_match": "e" })
        ));
        // the class, a made-again entry, pinning, nesting: not for a phone
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "class": "public" })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "fields": { "rank": 1 } })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "id": "_list-a/x", "title": "t" })
        ));
        assert!(!shape(
            json!({ "op": "entry_set", "id": "_list-a/m", "favorite": true })
        ));
        assert!(!shape(
            json!({ "op": "entry_set", "id": "_list-a/m", "parent": "_list-a/z" })
        ));
        assert!(!shape(
            json!({ "op": "entry_set", "id": "_list-a/m", "class": "public", "done": true })
        ));
        assert!(
            !shape(json!({ "op": "entry_set", "id": "_list-a/m" })),
            "nothing to set"
        );
        // a list of the checklists itself
        assert!(!shape(
            json!({ "op": "checklist_set", "id": "_list-a", "class": "public" })
        ));
        assert!(!shape(json!({ "op": "checklist_new", "title": "t" })));
        assert!(!shape(json!({ "op": "entry_delete", "id": "_list-a/m" })));
    }

    #[test]
    fn a_phone_chooses_the_id_of_a_new_entry_only_in_the_one_form_and_only_there() {
        const RANDOM: &str = "0123456789abcdef0123456789abcdef";
        let add = |id: Value| {
            shape(json!({ "op": "entry_add", "list": "_list-a", "id": id, "title": "t" }))
        };
        assert!(add(json!(format!("_list-a/20261224-001530-{RANDOM}"))));
        for bad in [
            json!(format!("_list-b/20261224-001530-{RANDOM}")),
            json!(format!("_list-a/20261224-001530-{RANDOM}0")),
            json!(format!("_list-a/20261224-001530-{}", &RANDOM[1..])),
            json!(format!("_list-a/20261224-001530-{}", RANDOM.to_uppercase())),
            json!(format!("_list-a/2026122-001530-{RANDOM}")),
            json!(format!("_list-a/20261224-00153x-{RANDOM}")),
            json!(format!("_list-a/20261224-001530-{RANDOM}-2")),
            json!(format!("_list-a/../20261224-001530-{RANDOM}")),
            json!(format!("20261224-001530-{RANDOM}")),
            json!("_list-a/milk"),
            json!("_list-a/"),
            json!(null),
            json!(7),
        ] {
            assert!(!add(bad.clone()), "{bad}");
        }
        // Without a list the id names none, and `fields` stays closed also with a good id.
        let id = format!("_list-a/20261224-001530-{RANDOM}");
        assert!(!shape(json!({ "op": "entry_add", "id": id, "title": "t" })));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "id": id, "title": "t", "fields": { "done": "2026-12-24" } })
        ));
    }

    #[test]
    fn the_values_of_a_write_are_checked() {
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "  " })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": 3 })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "a\u{0}b" })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "tags": "x" })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "body": "x".repeat(20_001) })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "area/x", "title": "t" })
        ));
        assert!(!shape(
            json!({ "op": "entry_set", "id": "_list-a/m", "done": "yes" })
        ));
        assert!(
            !shape(json!({ "op": "entry_set", "id": "_list-a", "done": true })),
            "a list is no entry"
        );
    }
}
