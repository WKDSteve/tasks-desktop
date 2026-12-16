//! An entry of a checklist made a task of an area of ANOTHER vault ("Make it a task", tab "Lists").
//!
//! The engine's `entry_promote` works inside one vault (it renames the attachments and deletes the entry). Across two
//! vaults the hub strings together what each engine does on its own, every write through the engine of its vault (the
//! hub reads and writes no task file itself, concept 3.2):
//!
//! 1. the entry is read from the vault that is read now (`tasks.checklist`), on the version the page saw (`if_match`);
//! 2. everything that can be told before a write is told: the attachments are plain files in a folder the target's
//!    `attach` knows (`assets/`, `assets/<kind folder>/`), at most a page of them; a dry run of `new` in the target and
//!    of `entry_delete` in the vault read now;
//! 3. `new` in the target: the task with the entry's title, text and tags;
//! 4. each attachment is copied into the hub's upload folder and attached to the new task (`attach`, `from: upload`,
//!    under its own name and in the folder of its kind);
//! 5. the entry is deleted (with its attachments, which the target has now) and made again under its own id, done today,
//!    its text followed by the id of the task in the other vault (`<vault>:<area>/<slug>`, the form the engine reads as
//!    an id of another vault).
//!
//! A request of several writes is not all-or-nothing. When 4 or the delete of 5 fails, the task made in 3 is taken back
//! through the target's engine (`task_delete` on the version the last write left), and nothing stands
//! ([`Failure::Nothing`], the code of the step that failed). Only when that fails too (an engine without `task_delete`,
//! a refusal) does the task stand, and the failure says so ([`Failure::Partly`]), the entry as it was. The engine deletes
//! an entry file by file, its text last, and stops at the first that fails: after a failed delete the task is taken back
//! only when the entry still has its text and every attachment on disk; else the task (the only copy of what the entry
//! lost) stands, [`Failure::Partly`] with the step `entry_delete`. Should 5 fail
//! between its two writes, the entry is gone while the task holds all of it: that task stays (taking it back would lose
//! the entry), and the failure says the entry is gone. Nothing is ever lost: the attachments leave the entry only after
//! the target has them.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use appkit_hub::BoxFuture;
use serde_json::{json, Value};

use crate::engine::{Calls, Engine, EngineError};

/// The folders below `assets/` the target's `attach` puts a file of a kind into (`mutate.ASSET_KIND_DIRS` of
/// tasks.nvim), with that kind.
const KIND_DIRS: [(&str, &str); 6] = [
    ("videos", "video"),
    ("images", "image"),
    ("screenshots", "screenshot"),
    ("audio", "audio"),
    ("boards", "board"),
    ("transcripts", "transcript"),
];

/// The most entries of a list read to find the one asked for (pages of the engine's `list_items`).
const MAX_PAGES: u64 = 100;

/// The other vaults the hub knows, and an engine for each. The program asks its settings; a test has its own.
pub trait OtherVaults: Send + Sync {
    /// The vaults that are not read now, as `(name, label)`, in the order of the list of vaults.
    fn others(&self) -> Vec<(String, String)>;

    /// An engine for the vault `name`, without changing the vault that is read.
    fn engine<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<Arc<dyn Engine>, String>>;
}

/// What the page asks: the entry (on the version it saw) and where its task goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub id: String,
    pub if_match: String,
    pub vault: String,
    pub area: String,
}

/// Why it did not happen, or happened only in part.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// Nothing was written. `code` is the engine's (`not_found`, `conflict`, `invalid_argument`, ...) or this
    /// module's (`not_movable`, `engine_unavailable`).
    Nothing { code: String, message: String },
    /// The task `task` was made in the target, then `step` failed: what was done stands (see the module).
    /// `entry_gone`: the entry was deleted and could not be made again (the task holds its title, text and files).
    Partly {
        task: String,
        step: &'static str,
        message: String,
        entry_gone: bool,
    },
}

/// What came of it: the new task in the other vault and how many attachments went with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Done {
    pub task: String,
    pub moved: usize,
}

/// An entry of a checklist id: `_list-<list>/<slug>`, both plain.
#[must_use]
pub fn valid_entry_id(id: &str) -> bool {
    let plain = |s: &str| {
        !s.is_empty()
            && s.len() <= 128
            && s.bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            && !s.starts_with('-')
            && !s.ends_with('-')
    };
    id.split_once('/')
        .is_some_and(|(list, slug)| list.strip_prefix("_list-").is_some_and(plain) && plain(slug))
}

fn nothing(code: &str, message: impl Into<String>) -> Failure {
    Failure::Nothing {
        code: code.to_owned(),
        message: message.into(),
    }
}

fn refused(error: &EngineError) -> Failure {
    match error {
        EngineError::Refused(r) => nothing(&r.code, r.message.clone()),
        other => nothing("engine_failed", other.to_string()),
    }
}

/// The one result of a request of one operation: `Ok` with its entry, `Err` with the code and message of a failure.
fn one_result(text: &str) -> Result<Value, (String, String)> {
    let doc: Value = serde_json::from_str(text).map_err(|_| {
        (
            "protocol".to_owned(),
            "the engine's answer is not JSON".to_owned(),
        )
    })?;
    let entry = doc.pointer("/results/0").cloned().ok_or_else(|| {
        (
            "protocol".to_owned(),
            "the engine's answer holds no result".to_owned(),
        )
    })?;
    if let Some(error) = entry.get("error") {
        let code = error["code"].as_str().unwrap_or("failed").to_owned();
        let message = error["message"]
            .as_str()
            .unwrap_or("the write failed")
            .to_owned();
        return Err((code, message));
    }
    if entry["outcome"] == "failed" || entry["ok"] == false {
        return Err(("failed".to_owned(), "the write failed".to_owned()));
    }
    Ok(entry)
}

/// One write (or its dry run) of one operation, through `engine`.
async fn write(
    engine: &dyn Engine,
    op: Value,
    dry: bool,
    upload_dir: Option<&Path>,
) -> Result<Value, (String, String)> {
    let mut request = json!({ "schema": 1, "ops": [op] });
    if dry {
        request["dry_run"] = json!(true);
    }
    if let Some(dir) = upload_dir {
        request["upload_dir"] = json!(dir.to_string_lossy());
    }
    match engine.call(Calls::Ops, Some(&request)).await {
        Ok(reply) => one_result(&reply.text),
        Err(EngineError::Refused(r)) => Err((r.code, r.message)),
        Err(e) => Err(("engine_failed".to_owned(), e.for_write().to_string())),
    }
}

/// The entry `id` of the vault `engine` reads, from the pages of its list.
async fn read_entry(engine: &dyn Engine, id: &str) -> Result<Value, Failure> {
    let list = id.split_once('/').map_or(id, |(l, _)| l);
    let mut offset = 0u64;
    for _ in 0..MAX_PAGES {
        let params = json!({ "id": list, "state": "all", "limit": crate::engine::LIST_PAGE, "offset": offset });
        let reply = engine
            .call(Calls::Checklist, Some(&params))
            .await
            .map_err(|e| refused(&e))?;
        let doc: Value = serde_json::from_str(&reply.text)
            .map_err(|_| nothing("protocol", "the engine's answer is not JSON"))?;
        if let Some(entry) = doc["items"]
            .as_array()
            .and_then(|items| items.iter().find(|e| e["id"] == id))
        {
            return Ok(entry.clone());
        }
        match doc["next_offset"].as_u64() {
            Some(next) if next > offset => offset = next,
            _ => break,
        }
    }
    Err(nothing("not_found", "the entry is not in its list"))
}

/// An attachment of the entry as it goes: the file on disk, its name and the kind of its folder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attachment {
    pub path: PathBuf,
    pub name: String,
    pub kind: Option<&'static str>,
}

/// Where the attachment `rel` (`assets/...` as the engine lists it) goes: `None` when the target's `attach` cannot
/// take it where it is (a folder of no kind, a deeper path).
#[must_use]
pub fn kind_of(rel: &str) -> Option<(Option<&'static str>, &str)> {
    let rest = rel.strip_prefix("assets/")?;
    match rest.split_once('/') {
        None => Some((None, rest)),
        Some((dir, name)) if !name.contains('/') => KIND_DIRS
            .iter()
            .find(|(d, _)| *d == dir)
            .map(|(_, kind)| (Some(*kind), name)),
        Some(_) => None,
    }
}

/// The attachments of `entry` in the vault `root`, checked: each a plain file of the entry's own folder (no link).
fn attachments(root: &Path, entry: &Value) -> Result<Vec<Attachment>, Failure> {
    if entry["assets_truncated"] == true {
        return Err(nothing(
            "not_movable",
            "the entry has more attachments than one request moves",
        ));
    }
    let Some(list) = entry["assets"].as_array() else {
        return Ok(Vec::new());
    };
    let file = entry["file"].as_str().unwrap_or_default();
    if !crate::meetings::plain_relative(file) {
        return Err(nothing(
            "not_movable",
            "the file of the entry is not a plain path",
        ));
    }
    let folder = root
        .join(file)
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_default();
    let mut out = Vec::with_capacity(list.len());
    for rel in list {
        let rel = rel.as_str().unwrap_or_default();
        let (kind, name) = kind_of(rel)
            .filter(|_| crate::meetings::plain_relative(rel))
            .ok_or_else(|| {
                nothing(
                    "not_movable",
                    format!("the attachment {rel} lies where the other vault cannot take it"),
                )
            })?;
        let joined = folder.join(rel);
        let is_link = std::fs::symlink_metadata(&joined).is_ok_and(|m| m.file_type().is_symlink());
        let path = crate::meetings::inside(root, &folder, &joined)
            .filter(|_| !is_link)
            .ok_or_else(|| {
                nothing(
                    "not_movable",
                    format!("the attachment {rel} is no plain file of the entry"),
                )
            })?;
        out.push(Attachment {
            path,
            name: name.to_owned(),
            kind,
        });
    }
    Ok(out)
}

/// Whether the entry still has its text and every attachment on disk, after a delete of it failed (nothing of it was
/// deleted: taking its task back loses nothing).
fn untouched(root: &Path, entry: &Value, files: &[Attachment]) -> bool {
    let text = entry["file"].as_str().unwrap_or_default();
    crate::meetings::plain_relative(text)
        && root.join(text).is_file()
        && files.iter().all(|f| f.path.is_file())
}

/// A name in the upload folder no other upload has.
fn upload_name() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!(
        "x{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

/// `step` failed (`code`, `message`) after the task `task` was made: the task is taken back through the target's engine
/// (`task_delete` on `version`, the version the last write left). Taken back, nothing stands and the failure is the
/// step's own ([`Failure::Nothing`]); else (no version known, an engine without `task_delete`, a refusal) the task
/// stands and the failure says so ([`Failure::Partly`]), the entry as it was.
async fn take_back(
    target: &dyn Engine,
    task: &str,
    version: Option<&str>,
    step: &'static str,
    code: &str,
    message: String,
) -> Failure {
    let why = match version {
        Some(version) => {
            let op = json!({ "op": "task_delete", "id": task, "if_match": version });
            match write(target, op, false, None).await {
                Ok(_) => {
                    return nothing(
                        code,
                        format!("{message} (the task made in the other vault was taken back)"),
                    )
                }
                Err((_, why)) => why,
            }
        }
        None => "the engine named no version of the task".to_owned(),
    };
    Failure::Partly {
        task: task.to_owned(),
        step,
        message: format!("{message}; taking the task back failed: {why}"),
        entry_gone: false,
    }
}

/// The text of the entry as it stays: its own, then the id of its task in the other vault.
#[must_use]
pub fn text_with_link(text: &str, vault: &str, task: &str) -> String {
    let link = format!("→ `{vault}:{task}`");
    if text.trim().is_empty() {
        link
    } else {
        format!("{}\n\n{link}", text.trim_end())
    }
}

/// Make the entry `req.id` of the vault `source` reads a task of `req.area` in the vault `target` reads (see the module).
/// `upload_dir` is the hub's own folder for files on their way; `today` the day the entry is done (`YYYY-MM-DD`).
///
/// # Errors
///
/// [`Failure::Nothing`] when nothing was written, [`Failure::Partly`] when the task was made and a later step failed.
pub async fn promote(
    source: &dyn Engine,
    source_root: &Path,
    target: &dyn Engine,
    upload_dir: &Path,
    req: &Request,
    today: &str,
) -> Result<Done, Failure> {
    // 1: the entry, on the version the page saw
    let entry = read_entry(source, &req.id).await?;
    if entry["etag"].as_str() != Some(req.if_match.as_str()) {
        return Err(nothing("conflict", "the entry changed since it was shown"));
    }
    // 2: what can be told before a write
    let files = attachments(source_root, &entry)?;
    let title = entry["title"].as_str().unwrap_or_default().to_owned();
    let text = entry["text"].as_str().unwrap_or_default().to_owned();
    let tags = entry["tags"].clone();
    let mut fields = json!({});
    if tags.as_array().is_some_and(|t| !t.is_empty()) {
        fields["tags"] = tags.clone();
    }
    let mut new = json!({ "op": "new", "area": req.area, "title": title, "fields": fields });
    if !text.trim().is_empty() {
        new["body"] = json!(text);
    }
    let delete = json!({ "op": "entry_delete", "id": req.id, "if_match": req.if_match });
    write(target, new.clone(), true, None)
        .await
        .map_err(|(code, message)| nothing(&code, message))?;
    write(source, delete.clone(), true, None)
        .await
        .map_err(|(code, message)| nothing(&code, message))?;
    // 3: the task
    let made = write(target, new, false, None)
        .await
        .map_err(|(code, message)| nothing(&code, message))?;
    let Some(task) = made["id"].as_str().map(str::to_owned) else {
        return Err(nothing("protocol", "the engine named no task it made"));
    };
    // the version of the task as the last write left it: what `task_delete` takes it back on
    let mut version = made["etag_after"].as_str().map(str::to_owned);
    // 4: the attachments, one by one, each through a copy of its own in the upload folder
    for file in &files {
        let upload = upload_name();
        let copy = upload_dir.join(&upload);
        let copied =
            std::fs::create_dir_all(upload_dir).and_then(|()| std::fs::copy(&file.path, &copy));
        if let Err(e) = copied {
            let _ = std::fs::remove_file(&copy);
            let message = format!("the attachment {} could not be copied: {e}", file.name);
            return Err(
                take_back(target, &task, version.as_deref(), "attach", "io", message).await,
            );
        }
        let mut op = json!({ "op": "attach", "id": task, "from": "upload", "upload": upload, "name": file.name, "exact": true });
        if let Some(kind) = file.kind {
            op["kind"] = json!(kind);
        }
        let attached = write(target, op, false, Some(upload_dir)).await;
        let _ = std::fs::remove_file(&copy);
        match attached {
            Ok(entry) => {
                if let Some(after) = entry["etag_after"].as_str() {
                    version = Some(after.to_owned());
                }
            }
            Err((code, message)) => {
                return Err(
                    take_back(target, &task, version.as_deref(), "attach", &code, message).await,
                );
            }
        }
    }
    // 5: the entry: gone with its attachments, made again under its id, done, with the id of the task
    if let Err((code, message)) = write(source, delete, false, None).await {
        // The engine deletes an entry's files one by one, its text last, and stops at the first that fails: the entry
        // may have lost files the task now holds the only copy of. Taken back only when the entry still has them all.
        if !untouched(source_root, &entry, &files) {
            return Err(Failure::Partly {
                task,
                step: "entry_delete",
                message: format!(
                    "{message}; the entry lost some of its files on the way, the task holds them all and stays"
                ),
                entry_gone: false,
            });
        }
        return Err(take_back(
            target,
            &task,
            version.as_deref(),
            "entry_delete",
            &code,
            message,
        )
        .await);
    }
    let partly = |step: &'static str, message: String, entry_gone: bool| Failure::Partly {
        task: task.clone(),
        step,
        message,
        entry_gone,
    };
    let mut keep = json!({ "done": today });
    if let Some(created) = entry["created"].as_str().filter(|c| !c.is_empty()) {
        keep["created"] = json!(created);
    }
    if let Some(rank) = entry.get("rank").filter(|r| r.is_number()) {
        keep["rank"] = rank.clone();
    }
    let list = req.id.split_once('/').map_or("", |(l, _)| l);
    let add = json!({
        "op": "entry_add",
        "list": list,
        "id": req.id,
        "title": title,
        "tags": tags,
        "body": text_with_link(&text, &req.vault, &task),
        "fields": keep,
    });
    write(source, add, false, None)
        .await
        .map_err(|(_, message)| partly("entry_add", message, true))?;
    Ok(Done {
        task,
        moved: files.len(),
    })
}

/// The areas of every other vault, for the choice of the page: `{ "vaults": [{ name, label, areas | error }] }`. A
/// vault that cannot be read is listed with why (the page shows it, without areas).
pub async fn targets(vaults: &dyn OtherVaults) -> Value {
    let mut out = Vec::new();
    for (name, label) in vaults.others() {
        let areas = match vaults.engine(&name).await {
            Ok(engine) => match engine.call(Calls::Areas, None).await {
                Ok(reply) => serde_json::from_str::<Value>(&reply.text)
                    .ok()
                    .and_then(|doc| {
                        doc["areas"].as_array().map(|a| {
                            a.iter()
                                .filter_map(|area| area["name"].as_str().map(str::to_owned))
                                .collect::<Vec<_>>()
                        })
                    })
                    .ok_or_else(|| "the engine's answer holds no areas".to_owned()),
                Err(e) => Err(e.to_string()),
            },
            Err(why) => Err(why),
        };
        out.push(match areas {
            Ok(areas) => json!({ "name": name, "label": label, "areas": areas }),
            Err(why) => json!({ "name": name, "label": label, "error": why }),
        });
    }
    json!({ "vaults": out })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_id_is_a_list_and_a_slug() {
        assert!(valid_entry_id("_list-templist/20261202-140434-a-b"));
        for bad in [
            "",
            "_list-/a",
            "_list-x/",
            "list-x/a",
            "_list-x/a/b",
            "_list-x/../a",
            "_list-X/a",
            "_list-x/a b",
            "ALL/a",
        ] {
            assert!(!valid_entry_id(bad), "{bad:?}");
        }
    }

    #[test]
    fn an_attachment_keeps_the_folder_of_its_kind() {
        assert_eq!(kind_of("assets/a.png"), Some((None, "a.png")));
        assert_eq!(
            kind_of("assets/screenshots/s.png"),
            Some((Some("screenshot"), "s.png"))
        );
        assert_eq!(
            kind_of("assets/boards/b.json"),
            Some((Some("board"), "b.json"))
        );
        assert_eq!(kind_of("assets/other/x.png"), None);
        assert_eq!(kind_of("assets/images/deep/x.png"), None);
        assert_eq!(kind_of("notes.md"), None);
    }

    #[test]
    fn the_text_ends_with_the_id_of_the_task() {
        assert_eq!(text_with_link("", "tasks", "a/b"), "→ `tasks:a/b`");
        assert_eq!(
            text_with_link("Line\n\n", "tasks", "a/b"),
            "Line\n\n→ `tasks:a/b`"
        );
    }
}
