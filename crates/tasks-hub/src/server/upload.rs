//! `POST /api/tasks/upload?id=<area>/<slug>`: a file from the page becomes an asset of the task.
//!
//! `kind=video|image|screenshot|audio|transcript` puts it into the folder of its kind below `assets/` (the engine's
//! `attach` with `kind`; `transcript` since the capability `meeting_call_files`, the transcript of a call: `vtt`, `srt`,
//! `txt`, `docx`, `md`); without it the asset lies in `assets/` itself. Another word is refused here: the folder is never the
//! page's to name.
//!
//! A paired phone attaches to an open task of a released area, and a photo or a voice note (`kind=image|audio`, nothing
//! else) to a meeting of a released area (`device_target`); a plan, a project or a learning path stays the PC's.
//!
//! Taking the file (its name, its type, its size, the room on the disk, its first bytes, the removal afterwards) is
//! [`appkit_hub::upload`]; what a task takes is [`TYPES`], the largest file [`DEFAULT_UPLOAD_MAX_BYTES`] or
//! `upload_max_mb` of `config.json`. The engine takes the file from the hub's folder (`from: upload`).

use appkit_hub::upload::{self, Kind, Room, Types};

use super::*;

/// A file from this size on is refused by GitHub on a push: a vault that is a Git repository is told, not stopped.
const LARGE_FOR_GIT: u64 = 100 * 1024 * 1024;
/// The largest file one upload takes (ASVS 5.0 V5.2.1): a video of the camera fits, a disk image does not.
pub const DEFAULT_UPLOAD_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// The bytes of all uploads that are on disk in the hub's folder right now.
static ROOM: Room = Room::new();

/// The transcript of a call (Teams and Zoom write `vtt` and `docx`, others `srt` or plain text).
const TRANSCRIPTS: &[&str] = &["vtt", "srt", "txt", "docx", "md"];
/// The pictures a level of a learning path may name as its badge (`lernlevel.lua` of the engine).
const BADGES: &[&str] = &["png", "jpg", "jpeg", "webp", "svg"];

/// What is attached to a task, with a kind and without one.
///
/// The kinds of an asset the engine has a folder for (`attach` with `kind`): `audio` since tasks.nvim@53c694e (a
/// recording of a meeting, `assets/audio/`), `transcript` since the capability `meeting_call_files` (the transcript of a
/// call, `assets/transcripts/`). `board` is not one: a board is saved with `board_save`, never uploaded.
/// `badge` with the capability `attach_badge` (the picture of a level of a learning path, `assets/badges/`): an
/// engine before it refuses the word, which the page then shows.
const TYPES: Types = Types {
    kinds: &[
        Kind {
            name: "video",
            endings: upload::VIDEOS,
        },
        Kind {
            name: "image",
            endings: upload::IMAGES,
        },
        Kind {
            name: "screenshot",
            endings: upload::SCREENSHOTS,
        },
        Kind {
            name: "audio",
            endings: upload::AUDIOS,
        },
        Kind {
            name: "transcript",
            endings: TRANSCRIPTS,
        },
        Kind {
            name: "badge",
            endings: BADGES,
        },
    ],
    plain: &[
        upload::DOCUMENTS,
        &["md", "markdown"],
        upload::IMAGES,
        upload::VIDEOS,
        upload::AUDIOS,
        TRANSCRIPTS,
    ],
};

/// Would the engine read the (cleaned) `name` as the chapters of a recording (`<name>.chapters.vtt`)? Compared with the
/// case folded both ways: a file system that ignores case (Windows, macOS) finds `X.Chapters.VTT` under that name, and
/// macOS takes a long s for an `s`, which only the way over the capitals sees.
fn is_chapters_name(name: &str) -> bool {
    name.to_uppercase()
        .to_lowercase()
        .ends_with(".chapters.vtt")
}

/// The attach op of an upload (`attach` for a task, `time_attach` for a calendar or study entry); `exact` and `kind`
/// only when asked (an engine before them would not know the keys). Both take the same keys (`from: upload`, the file
/// in the hub's folder); the engine binds a time entry's file to its stable key (`aid`), not to its place `#<n>`.
fn attach_op(
    op_name: &str,
    id: &str,
    upload: &str,
    name: &str,
    exact: bool,
    kind: Option<&str>,
) -> serde_json::Value {
    let mut op =
        json!({ "op": op_name, "id": id, "from": "upload", "upload": upload, "name": name });
    if exact {
        op["exact"] = json!(true);
    }
    if let Some(kind) = kind {
        op["kind"] = json!(kind);
    }
    op
}

/// For a phone: is there no open task under `id`? The engine's `attach` takes a plan, a project, a learning path or a
/// meeting of that name when no open task has it; of those only a meeting is released for devices, and only for a photo
/// or a voice note (`device_target`). The engine's `not_found` for the task is `true`; any other failure is the answer
/// to send (fail closed).
// The error is the answer to send, as everywhere in this file: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn no_open_task(st: &Shared, id: &str) -> Result<bool, Response> {
    match ask_as(st, true, Calls::Task, Some(&json!({ "id": id }))).await {
        Ok(_) => Ok(false),
        Err(response) if response.status() == StatusCode::NOT_FOUND => Ok(true),
        Err(response) => Err(response),
    }
}

/// What a phone attaches to under `id`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum DeviceTarget {
    /// An open task: any kind.
    Task,
    /// A meeting, with a photo or a voice note (`kind=image|audio`).
    Meeting,
    /// An entry of a list of a released class, with a photo (`kind=image`).
    Entry,
    /// Anything else the engine's `attach` would take (a plan, a project, a learning path, a meeting with another kind),
    /// or nothing: refused, or left to the engine's own `not_found`.
    Other,
}

/// An entry id of a list (`_list-<slug>/<slug>`), plain names only.
fn valid_entry_id(id: &str) -> bool {
    device_cut::lists::list_of_entry(id).is_some()
}

/// The kinds a phone may attach to a meeting: a photo and a voice note of the minutes.
fn kind_for_meeting(kind: Option<&str>) -> bool {
    matches!(kind, Some("image" | "audio"))
}

/// For a phone: what `id` names, asked of the engine (fail closed: a failure is the answer to send). A meeting counts
/// only for a photo or a voice note; the meeting is not asked of for another kind.
#[allow(clippy::result_large_err)]
async fn device_target(
    st: &Shared,
    id: &str,
    kind: Option<&str>,
) -> Result<DeviceTarget, Response> {
    // An entry of a list: a photo only, and only while the class of its list is released (asked again after the
    // transfer, the class may have changed meanwhile).
    if let Some(list) = device_cut::lists::list_of_entry(id) {
        return Ok(
            if kind == Some("image") && super::checklists::list_released(st, list).await {
                DeviceTarget::Entry
            } else {
                DeviceTarget::Other
            },
        );
    }
    if !no_open_task(st, id).await? {
        return Ok(DeviceTarget::Task);
    }
    if kind_for_meeting(kind) && super::meetings::is_meeting(st, id).await? {
        return Ok(DeviceTarget::Meeting);
    }
    Ok(DeviceTarget::Other)
}

pub(super) async fn attach(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let params = match parse_query(query.as_deref(), &["id", "exact", "kind", "n"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    // `exact=1`: a name the task already has is `exists`, not a second asset under a counter. Asked by a client that
    // sends a file again when the answer was lost (the queue of the phone page); the desktop page keeps the counter.
    let exact = match params.get("exact").map(String::as_str) {
        None | Some("0") => false,
        Some("1") => true,
        Some(_) => return error_body(StatusCode::BAD_REQUEST, "bad_query", "exact is 0 or 1"),
    };
    let Ok(kind) = TYPES.kind(params.get("kind").map(String::as_str)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "kind is video, image, screenshot, audio, transcript or badge",
        );
    };
    // A calendar or study entry carries its place `#<n>` as a separate `n` (the query parser takes no `#`); here it is
    // put back on, so `<area>/<date>` with `n=2` becomes `<area>/<date>#2`.
    let n = params.get("n").map(String::as_str);
    if let Some(n) = n
        && (n.is_empty() || n.len() > 6 || !n.bytes().all(|b| b.is_ascii_digit()))
    {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "n is 1 to 6 digits");
    }
    let id = match (params.get("id"), n) {
        (Some(base), Some(n)) => format!("{base}#{n}"),
        (Some(base), None) => base.clone(),
        (None, _) => String::new(),
    };
    if id.is_empty() || !(valid_task_id(&id) || valid_entry_id(&id) || valid_time_entry_id(&id)) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>, or a calendar entry <area>/<date> with n=<n>",
        );
    }
    // A calendar or study entry (`<area>/<date>#<n>`) is attached to with the engine's `time_attach`, a task with
    // `attach`; both carry the file the same way (`from: upload`).
    let is_time = valid_time_entry_id(&id);
    let op_name = if is_time { "time_attach" } else { "attach" };
    let rt = st.rt();
    let device = is_device(caller.as_deref());
    // A calendar or study entry is attached to from the PC only; a phone has no editor for it (the mobile side is its
    // own task). Refuse before any byte is taken.
    if device && is_time {
        return not_found();
    }
    // A phone attaches only to a task of a released area (MOB-02); another is not there for it.
    if device
        && !device_cut::released_id(&rt.classes, &id)
        && !device_cut::lists::list_of_entry(&id).is_some()
    {
        return not_found();
    }
    let Some(dir) = rt.upload_dir.as_deref().cloned() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "not_available",
            "this hub takes no files",
        );
    };
    let name = match upload::name(&headers, &TYPES, kind) {
        Ok(name) => name,
        Err(response) => return response,
    };
    // Chapters are written on the PC only (`chapters_set` is no operation of a phone): nor as a file it attaches.
    if device && is_chapters_name(&name) {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "a phone does not write the chapters of a recording",
        );
    }
    let size = match upload::size(&headers, rt.upload_max_bytes) {
        Ok(size) => size,
        Err(response) => return response,
    };
    if !st.post_limit.allow() {
        return too_many();
    }
    // A phone attaches to a task, or a photo or a voice note to a meeting, nothing else (`device_target`): for anything
    // else the dry run below tells "nothing there" (its refusal, as before) from "there, but not for a phone"
    // (`not_for_devices`), before any byte of the file is taken. Asked behind the limit of writes, so a flood of uploads
    // costs the engine nothing.
    let target = if device {
        match device_target(&st, &id, kind).await {
            // An entry of a list that is not released, or not a photo, is not there for the phone (fail closed): asked
            // here and nowhere before, so that a list that turns private in between is never "not for a phone".
            Ok(DeviceTarget::Other) if device_cut::lists::list_of_entry(&id).is_some() => {
                return not_found()
            }
            Ok(target) => Some(target),
            Err(response) => return response,
        }
    } else {
        None
    };
    // Asked before the transfer: a task that is gone or read-only should not cost the whole file first. Nothing is read
    // in a dry run, so the file need not be there yet.
    let look = json!({
        "dry_run": true,
        "ops": [attach_op(op_name, &id, "pending", &name, exact, kind)],
        "upload_dir": dir.to_string_lossy(),
    });
    let refused = match ask_as(&st, device, Calls::Ops, Some(&look)).await {
        Ok(reply) => {
            let doc = serde_json::from_str::<serde_json::Value>(&reply.text).ok();
            let good = doc.is_some_and(|d| d["results"][0]["ok"] == serde_json::Value::Bool(true));
            (!good).then_some(reply.text)
        }
        Err(response) => return response,
    };
    if let Some(text) = refused {
        if device {
            return device_result(&st, &text, &[]);
        }
        return json_response(StatusCode::OK, text, None);
    }
    if target == Some(DeviceTarget::Other) {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "a phone attaches only to a task, and a photo or a voice note to a meeting",
        );
    }
    let max = rt.upload_max_bytes;
    let incoming = match upload::receive(&dir, &ROOM, &name, size, max, body).await {
        Ok(incoming) => incoming,
        Err(response) => return response,
    };
    // The file was meant for the vault that was read when it was sent.
    if st.rt().vault != rt.vault {
        return error_body(
            StatusCode::CONFLICT,
            "vault_changed",
            "another vault was chosen while the file was on its way: nothing was attached",
        );
    }
    // The transfer may have taken minutes: a task finished meanwhile leaves its id to a plan or meeting of that name, a
    // meeting gone meanwhile to a plan or a task. What the phone attaches to must be what it was asked for.
    if let Some(asked) = target {
        match device_target(&st, &id, kind).await {
            Ok(now) if now == asked => {}
            Ok(_) => {
                return error_body(
                    StatusCode::NOT_FOUND,
                    "not_found",
                    "the task is no longer open: nothing was attached",
                )
            }
            Err(response) => return response,
        }
    }
    let request = json!({
        "ops": [attach_op(op_name, &id, incoming.file_name(), &name, exact, kind)],
        "upload_dir": dir.to_string_lossy(),
    });
    // A large file takes its time to copy, longer than the engine of the page may take for a question, and the page must
    // not wait for it: it goes to an engine process of its own.
    let answered = match &rt.upload_engine {
        Some(engine) => match engine().await {
            Ok(engine) => {
                // An engine of its own, past the one that waits while the vault is moved forward (`vault_sync::Gated`).
                let _writing = rt.vault_gate.read().await;
                engine
                    .call(Calls::Ops, Some(&request))
                    .await
                    .map_err(|e| engine_failure(if device { quiet_for_device(e) } else { e }))
            }
            Err(why) => {
                eprintln!("upload: {why}");
                Err(error_body(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "engine_unavailable",
                    "the engine is not ready",
                ))
            }
        },
        None => ask_as(&st, device, Calls::Ops, Some(&request)).await,
    };
    let reply = match answered {
        Ok(reply) => reply,
        Err(response) => {
            st.rt().store.request_rescan();
            return response;
        }
    };
    let written = incoming.bytes();
    drop(incoming);
    settle_write(&st, &reply.text).await;
    // A phone is told what became of its file, in the words of `tasks.result` it may know (MOB-02).
    if device {
        return device_result(&st, &reply.text, &[]);
    }
    let large_for_git = written >= LARGE_FOR_GIT
        && rt
            .vault
            .as_ref()
            .is_some_and(|vault| vault.join(".git").exists());
    if !large_for_git {
        return json_response(StatusCode::OK, reply.text, None);
    }
    let mut doc: serde_json::Value = match serde_json::from_str(&reply.text) {
        Ok(doc) => doc,
        Err(_) => return json_response(StatusCode::OK, reply.text, None),
    };
    doc["large_for_git"] = serde_json::Value::Bool(true);
    json_response(StatusCode::OK, doc.to_string(), None)
}

#[cfg(test)]
mod tests {
    #[test]
    fn an_entry_id_of_a_phone_upload_is_a_list_and_an_entry_of_plain_names() {
        use super::valid_entry_id;
        assert!(valid_entry_id("_list-a/milk"));
        assert!(valid_entry_id("_list-a-b/m.1_x"));
        for bad in [
            "_list-a",
            "_list-a/",
            "_list-a/../x",
            "_list-a/.x",
            "_list-a/x/y",
            "_list-a/x y",
            "_list-/",
            "area/x",
            "_list-a/%2e%2e",
            "",
        ] {
            assert!(!valid_entry_id(bad), "{bad:?}");
        }
    }

    use super::{attach_op, kind_for_meeting, TYPES};

    #[test]
    fn the_ending_of_a_name_is_on_the_list_of_its_kind() {
        for (name, kind) in [
            ("a.pdf", None),
            ("A.PDF", None),
            ("a.png", None),
            ("a.m4a", None),
            ("a.png", Some("image")),
            ("a.png", Some("screenshot")),
            ("a.webm", Some("video")),
            ("a.webm", Some("audio")),
            ("a.m4a", Some("audio")),
            ("a.vtt", Some("transcript")),
            ("a.VTT", None),
            ("a.docx", Some("transcript")),
            ("a.srt", Some("transcript")),
            ("a.tar.gz", None),
        ] {
            assert!(TYPES.takes(name, kind), "{name} {kind:?}");
        }
        for (name, kind) in [
            ("a.exe", None),
            ("a.bat", None),
            ("a.ps1", None),
            ("a.html", None),
            ("a.htm", None),
            ("a.js", None),
            ("a.sh", None),
            ("a.lnk", None),
            ("a.dll", None),
            ("noending", None),
            ("upload", None),
            ("a.exe", Some("image")),
            ("a.pdf", Some("image")),
            ("a.svg", Some("screenshot")),
            ("a.mp4", Some("image")),
            ("a.png", Some("audio")),
            ("a.png", Some("video")),
            ("a.pdf", Some("audio")),
            ("a.mp4", Some("transcript")),
            ("a.pdf", Some("transcript")),
            ("a.html", Some("transcript")),
        ] {
            assert!(!TYPES.takes(name, kind), "{name} {kind:?}");
        }
    }

    #[test]
    fn a_meeting_takes_from_a_phone_a_photo_and_a_voice_note_only() {
        assert!(kind_for_meeting(Some("image")));
        assert!(kind_for_meeting(Some("audio")));
        for other in [
            None,
            Some("video"),
            Some("screenshot"),
            Some("board"),
            Some(""),
        ] {
            assert!(!kind_for_meeting(other), "{other:?}");
        }
    }

    #[test]
    fn a_kind_is_one_of_the_engines_or_refused() {
        assert_eq!(TYPES.kind(None), Ok(None));
        for kind in ["video", "image", "screenshot", "audio", "transcript"] {
            assert_eq!(TYPES.kind(Some(kind)), Ok(Some(kind)));
        }
        for other in [
            "", "videos", "Video", "../x", "assets", "file", "board", "audios",
        ] {
            assert!(TYPES.kind(Some(other)).is_err(), "{other:?}");
        }
    }

    #[test]
    fn the_op_names_a_kind_only_when_one_was_asked() {
        let plain = attach_op("attach", "a/b", "u1", "x.bin", false, None);
        assert!(plain.get("kind").is_none() && plain.get("exact").is_none());
        let video = attach_op("attach", "a/b", "u1", "x.webm", true, Some("video"));
        assert_eq!(video["kind"], "video");
        assert_eq!(video["exact"], true);
    }

    #[test]
    fn a_calendar_entry_id_builds_a_time_attach_op() {
        use super::valid_time_entry_id;
        assert!(valid_time_entry_id("area/2026-12-28#1"));
        assert!(valid_time_entry_id("area/STUDY/2026-12-28#12"));
        for bad in [
            "area/2026-12-28",   // no place
            "area/2026-12-28#",  // empty place
            "area/2026-12-28#x", // place not a number
            "area/2026-13-99",   // no place, date-looking only
            "area/28-12-2026#1", // not YYYY-MM-DD
            "area/x#1",          // not a date
            "area/slug",         // a task id
            "../2026-12-28#1",   // not an area
            "",
        ] {
            assert!(!valid_time_entry_id(bad), "{bad:?}");
        }
        let op = attach_op(
            "time_attach",
            "area/2026-12-28#1",
            "u1",
            "shot.png",
            false,
            None,
        );
        assert_eq!(op["op"], "time_attach");
        assert_eq!(op["from"], "upload");
        assert_eq!(op["id"], "area/2026-12-28#1");
    }
}
