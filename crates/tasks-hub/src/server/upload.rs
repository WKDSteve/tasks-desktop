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
//! The body is the file as it is, streamed to disk under a name the hub gives it, in a folder of the hub's own below its
//! configuration; the engine takes it from there (`from: upload`) and the hub removes it afterwards, whatever came of
//! it. The size is limited ([`DEFAULT_UPLOAD_MAX_BYTES`], `upload_max_mb` of `config.json`, `413 too_large`, asked up front when the size is known and counted
//! while the body streams in) and so is the type: the ending of the name must be on the allow-list of its kind
//! ([`extension_allowed`], `415 unsupported_type`), and the first bytes of a picture, a video or a recording must be those of
//! its format ([`content_matches`], `415 unsupported_type` too); the disk is asked for the room up front when the size is known.
//! The name the person sees travels in `X-Upload-Name`, percent-encoded; a name with a control character or a `..`
//! part is refused (`400 bad_name`, [`refused_name`]), any other is cleaned here to what the engine takes as an asset
//! name.

use std::io::Write as _;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use super::*;

/// A transfer that sends nothing for this long is over: the guard sets no time on this route.
const STALLED_AFTER: Duration = Duration::from_secs(60);
/// A file from this size on is refused by GitHub on a push: a vault that is a Git repository is told, not stopped.
const LARGE_FOR_GIT: u64 = 100 * 1024 * 1024;
/// The longest asset name: a file name has room for 255 bytes, and the slug's folder is in the path as well.
const MAX_NAME_BYTES: usize = 120;
/// The largest file one upload takes (ASVS 5.0 V5.2.1): a video of the camera fits, a disk image does not.
pub const DEFAULT_UPLOAD_MAX_BYTES: u64 = 2 * 1024 * 1024 * 1024;
/// A file left behind by a hub that was killed is gone after this long.
const LEFTOVER_AFTER: Duration = Duration::from_secs(24 * 60 * 60);

/// How many files of the page may be on their way at once, in units of the largest single file: the disk of the hub
/// holds them all until the engine has copied them, so a flood of parallel transfers would fill it.
const IN_FLIGHT_FILES: u64 = 2;

/// The bytes of all uploads that are on disk in the hub's folder right now.
static ON_DISK: AtomicU64 = AtomicU64::new(0);

/// A claim on the room for the bytes of one upload; gives them back when it goes.
struct Claim {
    counter: &'static AtomicU64,
    bytes: u64,
}

impl Claim {
    fn new(counter: &'static AtomicU64) -> Self {
        Self { counter, bytes: 0 }
    }

    /// Holds `bytes` altogether; false (and nothing more held) when that would pass `cap` for all uploads together.
    fn hold(&mut self, bytes: u64, cap: u64) -> bool {
        if bytes <= self.bytes {
            return true;
        }
        let more = bytes - self.bytes;
        let before = self.counter.fetch_add(more, Ordering::SeqCst);
        if before.saturating_add(more) > cap {
            self.counter.fetch_sub(more, Ordering::SeqCst);
            return false;
        }
        self.bytes = bytes;
        true
    }
}

impl Drop for Claim {
    fn drop(&mut self) {
        self.counter.fetch_sub(self.bytes, Ordering::SeqCst);
    }
}

/// The file while it is on its way; it goes when this does, also when the request is abandoned.
struct Incoming {
    path: PathBuf,
    /// Held as long as the file is on the disk.
    claim: Claim,
}

impl Drop for Incoming {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.path);
    }
}

/// A file name the hub gives: unique here, and nothing of it comes from the page.
fn fresh_name() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let millis = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    format!(
        "u{millis}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )
}

/// Percent-decoding of the name the page sends. What does not decode stays as it is; the name is cleaned afterwards.
fn percent_decoded(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        if let Some(byte) = hex {
            out.push(byte);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// A name the hub does not even clean: a control character (C0, DEL, C1: a NUL cuts a name short in some systems, a
/// newline splits a log line), a character that only formats text (a right-to-left override makes `gpj.exe` read as
/// `exe.jpg`), or a `..` part of a path. A plain separator is no reason (a client may send `C:\\dir\\file.txt`; the last
/// part is the name, see [`clean_name`]).
fn refused_name(name: &str) -> bool {
    let formatting = |c: char| {
        matches!(c,
            '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
    };
    name.chars().any(|c| c.is_control() || formatting(c))
        || name.split(['/', '\\']).any(|part| part == "..")
}

const IMAGES: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "heif", "bmp", "tif", "tiff", "svg",
];
const SCREENSHOTS: &[&str] = &["png", "jpg", "jpeg", "webp", "bmp"];
const VIDEOS: &[&str] = &["mp4", "m4v", "mov", "webm", "mkv", "avi", "ogv", "3gp"];
const AUDIOS: &[&str] = &[
    "m4a", "mp3", "aac", "ogg", "oga", "opus", "wav", "flac", "weba", "webm", "mp4", "3gp", "amr",
];
/// The transcript of a call (Teams and Zoom write `vtt` and `docx`, others `srt` or plain text).
const TRANSCRIPTS: &[&str] = &["vtt", "srt", "txt", "docx", "md"];
/// Documents, data and archives a person attaches to a task. Nothing a system runs when it is opened (`exe`, `bat`,
/// `cmd`, `com`, `scr`, `msi`, `ps1`, `vbs`, `jar`, `lnk`, `sh`, `apk`, `dll`) and nothing a browser runs (`html`, `htm`,
/// `xhtml`, `js`, `mjs`): they are not on any list, so they are refused.
const DOCUMENTS: &[&str] = &[
    "pdf", "txt", "md", "markdown", "log", "csv", "tsv", "json", "jsonl", "yaml", "yml", "toml",
    "xml", "ini", "conf", "diff", "patch", "sql", "ics", "vcf", "eml", "rtf", "odt", "ods", "odp",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx", "zip", "gz", "tgz", "tar", "7z",
];

/// Is the ending of the (cleaned) `name` one the hub takes? With a `kind` the ending must be one of that kind's (a
/// `.pdf` is no `image`); without, one of the documents or of any kind. A name with no ending is refused.
fn extension_allowed(name: &str, kind: Option<&str>) -> bool {
    let Some((_, ext)) = name.rsplit_once('.') else {
        return false;
    };
    let ext = ext.to_ascii_lowercase();
    let ext = ext.as_str();
    match kind {
        Some("image") => IMAGES.contains(&ext),
        Some("screenshot") => SCREENSHOTS.contains(&ext),
        Some("video") => VIDEOS.contains(&ext),
        Some("audio") => AUDIOS.contains(&ext),
        Some("transcript") => TRANSCRIPTS.contains(&ext),
        Some("badge") => BADGES.contains(&ext),
        _ => [DOCUMENTS, IMAGES, VIDEOS, AUDIOS, TRANSCRIPTS]
            .iter()
            .any(|list| list.contains(&ext)),
    }
}

/// How many bytes of the start of a file [`content_matches`] looks at.
const HEAD_BYTES: usize = 16;

/// Does the start of a file say what its ending says? A picture, a video or a voice note must begin the way its format
/// does: an `a.png` that is a script or a page is no picture, whatever the page called it. Documents and data have no
/// fixed start worth judging (a text may begin with anything), so they pass; an ending with no rule here passes too.
fn content_matches(name: &str, head: &[u8]) -> bool {
    let Some((_, ext)) = name.rsplit_once('.') else {
        return true;
    };
    let ext = ext.to_ascii_lowercase();
    let starts = |magic: &[u8]| head.starts_with(magic);
    let at = |from: usize, magic: &[u8]| head.get(from..from + magic.len()) == Some(magic);
    match ext.as_str() {
        "png" => starts(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
        "jpg" | "jpeg" => starts(&[0xff, 0xd8, 0xff]),
        "gif" => starts(b"GIF87a") || starts(b"GIF89a"),
        "webp" => starts(b"RIFF") && at(8, b"WEBP"),
        "bmp" => starts(b"BM"),
        "tif" | "tiff" => starts(&[b'I', b'I', 0x2a, 0]) || starts(&[b'M', b'M', 0, 0x2a]),
        "avif" | "heic" | "heif" | "mp4" | "m4v" | "m4a" | "3gp" => at(4, b"ftyp"),
        // A QuickTime file may begin with an atom other than `ftyp`.
        "mov" => [&b"ftyp"[..], b"moov", b"mdat", b"free", b"wide", b"skip"]
            .iter()
            .any(|atom| at(4, atom)),
        "webm" | "mkv" | "weba" => starts(&[0x1a, 0x45, 0xdf, 0xa3]),
        "avi" => starts(b"RIFF") && at(8, b"AVI "),
        "wav" => starts(b"RIFF") && at(8, b"WAVE"),
        "ogv" | "ogg" | "oga" | "opus" => starts(b"OggS"),
        "flac" => starts(b"fLaC"),
        "amr" => starts(b"#!AMR"),
        // MP3 and AAC: a tag, or the sync word of a frame.
        "mp3" | "aac" => {
            starts(b"ID3")
                || starts(b"ADIF")
                || (head.len() >= 2 && head[0] == 0xff && head[1] & 0xe0 == 0xe0)
        }
        "svg" => {
            let text = head.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(head);
            text.trim_ascii_start().first() == Some(&b'<')
        }
        _ => true,
    }
}

/// The first bytes of the file the hub wrote.
async fn head_of(path: &Path) -> std::io::Result<Vec<u8>> {
    let path = path.to_path_buf();
    tokio::task::spawn_blocking(move || {
        use std::io::Read as _;
        let mut head = vec![0u8; HEAD_BYTES];
        let mut file = std::fs::File::open(path)?;
        let mut filled = 0;
        while filled < HEAD_BYTES {
            let n = file.read(&mut head[filled..])?;
            if n == 0 {
                break;
            }
            filled += n;
        }
        head.truncate(filled);
        Ok(head)
    })
    .await
    .map_err(|e| std::io::Error::other(e.to_string()))?
}

fn too_busy() -> Response {
    error_body(
        StatusCode::SERVICE_UNAVAILABLE,
        "upload_busy",
        "other files are on their way: try again in a moment",
    )
}

fn too_large() -> Response {
    error_body(
        StatusCode::PAYLOAD_TOO_LARGE,
        "too_large",
        "the file is larger than the hub takes",
    )
}

/// What the engine takes as an asset name: the last part of a path, letters and digits of any language and `_ . -`, no
/// `..`, starting with a letter, a digit or `_`, not ending in a dot. Nothing left of it: `upload`.
fn clean_name(name: &str) -> String {
    let cleaned = clean_chars(name);
    // `nul` and its like are devices on Windows, whatever comes after the first dot: the engine refuses them.
    let device = cleaned.split('.').next().unwrap_or("").to_ascii_lowercase();
    let numbered = device
        .strip_prefix("com")
        .or_else(|| device.strip_prefix("lpt"))
        .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit());
    if numbered || matches!(device.as_str(), "con" | "prn" | "aux" | "nul") {
        return format!("_{cleaned}");
    }
    cleaned
}

fn clean_chars(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let mut out = String::new();
    for c in last.trim().chars() {
        let keep = c.is_alphanumeric() || matches!(c, '_' | '.' | '-');
        let c = if keep { c } else { '-' };
        // Two dots in a row are what the engine refuses, and they say nothing in a name.
        if c == '.' && out.ends_with('.') {
            continue;
        }
        out.push(c);
    }
    let out = out.trim_start_matches(['.', '-']).trim_end_matches('.');
    let mut short = String::new();
    // The end stays: it is the kind of the file.
    let (stem, ext) = match out.rsplit_once('.') {
        Some((stem, ext)) if ext.len() <= 16 && !stem.is_empty() => (stem, Some(ext)),
        _ => (out, None),
    };
    let room = MAX_NAME_BYTES - ext.map_or(0, |e| e.len() + 1);
    for c in stem.chars() {
        if short.len() + c.len_utf8() > room {
            break;
        }
        short.push(c);
    }
    let short = short.trim_end_matches('.');
    if short.is_empty() {
        return "upload".to_owned();
    }
    match ext {
        Some(ext) => format!("{short}.{ext}"),
        None => short.to_owned(),
    }
}

/// Remove what a hub that was killed left in the folder.
pub(super) fn sweep_leftovers(dir: &Path) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|at| at.elapsed().ok())
            .is_some_and(|age| age > LEFTOVER_AFTER);
        if old {
            let _ = std::fs::remove_file(entry.path());
        }
    }
}

fn too_little_room() -> Response {
    error_body(
        StatusCode::INSUFFICIENT_STORAGE,
        "disk_full",
        "there is no room for the file on the disk of the hub",
    )
}

/// The file in the hub's folder, written as it arrives. With a known size the room is taken first, so that a disk that
/// is too small says so before the transfer.
#[allow(clippy::result_large_err)]
async fn receive(
    dir: PathBuf,
    size: Option<u64>,
    max: u64,
    room: (&'static AtomicU64, u64),
    body: Body,
) -> Result<(Incoming, u64), Response> {
    let (counter, cap) = room;
    let mut claim = Claim::new(counter);
    // A size that is known is held at once: the second big file waits outside, not half way.
    if size.is_some_and(|size| !claim.hold(size, cap)) {
        return Err(too_busy());
    }
    let failed = |e: std::io::Error| {
        if e.kind() == std::io::ErrorKind::StorageFull {
            too_little_room()
        } else {
            eprintln!("upload: {e}");
            error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "upload_failed",
                "the file could not be written",
            )
        }
    };
    let (mut file, mut incoming) = tokio::task::spawn_blocking(move || {
        std::fs::create_dir_all(&dir)?;
        let path = dir.join(fresh_name());
        let file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)?;
        let incoming = Incoming { path, claim };
        if let Some(size) = size {
            file.set_len(size)?;
        }
        Ok::<_, std::io::Error>((file, incoming))
    })
    .await
    .map_err(|_| too_little_room())?
    .map_err(failed)?;

    let mut stream = body.into_data_stream();
    let mut written = 0u64;
    loop {
        let next = std::future::poll_fn(|cx| Pin::new(&mut stream).poll_next(cx));
        let chunk = match tokio::time::timeout(STALLED_AFTER, next).await {
            Err(_) => {
                return Err(error_body(
                    StatusCode::REQUEST_TIMEOUT,
                    "upload_stalled",
                    "the transfer stopped",
                ));
            }
            Ok(None) => break,
            Ok(Some(Err(_))) => {
                return Err(error_body(
                    StatusCode::BAD_REQUEST,
                    "upload_broken",
                    "the transfer broke off",
                ));
            }
            Ok(Some(Ok(chunk))) => chunk,
        };
        written += chunk.len() as u64;
        // A body without a size, or with a false one, is counted as it comes: it stops at the limit.
        if written > max {
            return Err(too_large());
        }
        // The files on their way together stay within the room of the hub (a body of no or a false size is held as it comes).
        if !incoming.claim.hold(written, cap) {
            return Err(too_busy());
        }
        file = tokio::task::spawn_blocking(move || file.write_all(&chunk).map(|()| file))
            .await
            .map_err(|_| too_little_room())?
            .map_err(failed)?;
    }
    // Fewer bytes than were announced is a transfer that broke off, whatever the connection says.
    if size.is_some_and(|s| s != written) {
        return Err(error_body(
            StatusCode::BAD_REQUEST,
            "upload_broken",
            "the transfer broke off",
        ));
    }
    tokio::task::spawn_blocking(move || file.flush())
        .await
        .map_err(|_| too_little_room())?
        .map_err(failed)?;
    Ok((incoming, written))
}

/// The kinds of an asset the engine has a folder for (`attach` with `kind`): `audio` since tasks.nvim@53c694e (a
/// recording of a meeting, `assets/audio/`), `transcript` since the capability `meeting_call_files` (the transcript of a
/// call, `assets/transcripts/`). `board` is not one: a board is saved with `board_save`, never uploaded.
/// `badge` with the capability `attach_badge` (the picture of a level of a learning path, `assets/badges/`): an
/// engine before it refuses the word, which the page then shows.
const KINDS: [&str; 6] = [
    "video",
    "image",
    "screenshot",
    "audio",
    "transcript",
    "badge",
];

/// The pictures a level of a learning path may name as its badge (`lernlevel.lua` of the engine).
/// Would the engine read the (cleaned) `name` as the chapters of a recording (`<name>.chapters.vtt`)? Compared with the
/// case folded both ways: a file system that ignores case (Windows, macOS) finds `X.Chapters.VTT` under that name, and
/// macOS takes a long s for an `s`, which only the way over the capitals sees.
fn is_chapters_name(name: &str) -> bool {
    name.to_uppercase()
        .to_lowercase()
        .ends_with(".chapters.vtt")
}

const BADGES: &[&str] = &["png", "jpg", "jpeg", "webp", "svg"];

/// The kind the page asked for: none, one of [`KINDS`], or `Err` for another word.
fn asked_kind(value: Option<&str>) -> Result<Option<&'static str>, ()> {
    match value {
        None => Ok(None),
        Some(word) => KINDS
            .iter()
            .find(|kind| **kind == word)
            .map(|kind| Some(*kind))
            .ok_or(()),
    }
}

/// The `attach` of an upload; `exact` and `kind` only when asked (an engine before them would not know the keys).
fn attach_op(
    id: &str,
    upload: &str,
    name: &str,
    exact: bool,
    kind: Option<&str>,
) -> serde_json::Value {
    let mut op =
        json!({ "op": "attach", "id": id, "from": "upload", "upload": upload, "name": name });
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

pub(super) async fn upload(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let params = match parse_query(query.as_deref(), &["id", "exact", "kind"]) {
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
    let Ok(kind) = asked_kind(params.get("kind").map(String::as_str)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "kind is video, image, screenshot, audio, transcript or badge",
        );
    };
    let Some(id) = params
        .get("id")
        .filter(|id| valid_task_id(id) || valid_entry_id(id))
        .cloned()
    else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        );
    };
    let rt = st.rt();
    let device = is_device(caller.as_deref());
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
    let Ok(Some(raw_name)) = single(&headers, &UPLOAD_NAME) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_name",
            "X-Upload-Name names the file",
        );
    };
    let decoded = percent_decoded(&raw_name);
    if refused_name(&decoded) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_name",
            "the name has a control character or a .. part",
        );
    }
    let name = clean_name(&decoded);
    if !extension_allowed(&name, kind) {
        return error_body(
            StatusCode::UNSUPPORTED_MEDIA_TYPE,
            "unsupported_type",
            "the hub takes no file of this type here",
        );
    }
    // Chapters are written on the PC only (`chapters_set` is no operation of a phone): nor as a file it attaches.
    if device && is_chapters_name(&name) {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "a phone does not write the chapters of a recording",
        );
    }
    let size = match single(&headers, &header::CONTENT_LENGTH) {
        Ok(Some(text)) => text.parse::<u64>().ok(),
        _ => None,
    };
    if size.is_some_and(|size| size > rt.upload_max_bytes) {
        return too_large();
    }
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
        "ops": [attach_op(&id, "pending", &name, exact, kind)],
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
    let (incoming, written) = match receive(
        dir.clone(),
        size,
        rt.upload_max_bytes,
        (
            &ON_DISK,
            rt.upload_max_bytes.saturating_mul(IN_FLIGHT_FILES),
        ),
        body,
    )
    .await
    {
        Ok(done) => done,
        Err(response) => return response,
    };
    // The start of the file must be what its ending says (a picture, a video, a voice note): the name came from the page.
    match head_of(&incoming.path).await {
        Ok(head) if content_matches(&name, &head) => {}
        Ok(_) => {
            return error_body(
                StatusCode::UNSUPPORTED_MEDIA_TYPE,
                "unsupported_type",
                "the content of the file is not what its ending says",
            )
        }
        Err(e) => {
            eprintln!("upload: {e}");
            return error_body(
                StatusCode::INTERNAL_SERVER_ERROR,
                "upload_failed",
                "the file could not be read",
            );
        }
    }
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
    let Some(file_name) = incoming.path.file_name().and_then(|n| n.to_str()) else {
        return error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "upload_failed",
            "the file could not be written",
        );
    };
    let request = json!({
        "ops": [attach_op(&id, file_name, &name, exact, kind)],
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

/// The header with the name of the file.
static UPLOAD_NAME: header::HeaderName = header::HeaderName::from_static("x-upload-name");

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

    use super::{
        asked_kind, attach_op, clean_name, content_matches, extension_allowed, kind_for_meeting,
        percent_decoded, receive, refused_name, AtomicU64, Ordering,
    };

    #[test]
    fn a_name_with_a_control_character_or_a_way_up_is_refused() {
        for bad in [
            "a\0.png",
            "a\n.png",
            "a\r\nX: y.png",
            "a\u{7f}.png",
            "a\u{85}.png",
            "a\u{202e}gpj.exe",
            "../x.png",
            "a/../x.png",
            "..\\x.png",
            "..",
            "a\tb.png",
        ] {
            assert!(refused_name(bad), "{bad:?}");
        }
        for good in [
            "a.png",
            "C:\\dir\\a.png",
            "/tmp/a.png",
            "Übersicht.md",
            "a..b.txt",
            ".hidden",
        ] {
            assert!(!refused_name(good), "{good:?}");
        }
        // The percent-encoded form is judged after it is decoded.
        assert!(refused_name(&percent_decoded("a%00.png")));
        assert!(refused_name(&percent_decoded("%2e%2e%2fx.png")));
    }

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
            assert!(extension_allowed(name, kind), "{name} {kind:?}");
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
            assert!(!extension_allowed(name, kind), "{name} {kind:?}");
        }
    }

    #[test]
    fn the_start_of_a_picture_or_a_recording_says_what_its_ending_says() {
        let png = [0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];
        let mut mp4 = vec![0, 0, 0, 0x18];
        mp4.extend_from_slice(b"ftypmp42");
        let mut webp = b"RIFF".to_vec();
        webp.extend_from_slice(&[1, 2, 3, 4]);
        webp.extend_from_slice(b"WEBPVP8 ");
        for (name, head) in [
            ("a.png", &png[..]),
            ("A.PNG", &png[..]),
            ("a.jpg", &[0xff, 0xd8, 0xff, 0xe0][..]),
            ("a.gif", b"GIF89a.."),
            ("a.webp", &webp[..]),
            ("a.mp4", &mp4[..]),
            ("a.m4a", &mp4[..]),
            ("a.webm", &[0x1a, 0x45, 0xdf, 0xa3, 1][..]),
            ("a.mp3", b"ID3\x04"),
            ("a.mp3", &[0xff, 0xfb, 0x90][..]),
            ("a.svg", b"\xef\xbb\xbf <svg xmlns"),
            // No rule for documents or an ending without one.
            ("a.txt", b"anything"),
            ("a.pdf", b""),
        ] {
            assert!(content_matches(name, head), "{name}");
        }
        for (name, head) in [
            ("a.png", &b"<script>alert(1)</script>"[..]),
            ("a.png", b""),
            ("a.jpg", &png[..]),
            ("a.gif", b"GIF"),
            ("a.webp", b"RIFF\0\0\0\0WAVE"),
            ("a.mp4", b"not really a video"),
            ("a.m4a", b"m4a"),
            ("a.webm", b"x"),
            ("a.mp3", b"MZ\x90"),
            ("a.svg", b"MZ\x90"),
        ] {
            assert!(!content_matches(name, head), "{name}");
        }
    }

    /// A body that sends more than the limit is stopped, whatever its header says (here: none).
    #[tokio::test]
    async fn a_body_over_the_limit_is_stopped_as_it_comes() {
        let dir = std::env::temp_dir().join(format!("upload-limit-{}", std::process::id()));
        let body = axum::body::Body::from(vec![0u8; 100]);
        let over = receive(dir.clone(), None, 99, (&FREE, u64::MAX), body).await;
        assert_eq!(over.err().map(|r| r.status().as_u16()), Some(413));
        let body = axum::body::Body::from(vec![0u8; 100]);
        let exact = receive(dir.clone(), None, 100, (&FREE, u64::MAX), body).await;
        assert_eq!(exact.ok().map(|(_, n)| n), Some(100));
        let left = std::fs::read_dir(&dir).map_or(0, Iterator::count);
        assert_eq!(left, 0, "a file that was refused or dropped is gone");
        let _ = std::fs::remove_dir_all(&dir);
    }

    static FREE: AtomicU64 = AtomicU64::new(0);
    static ROOM: AtomicU64 = AtomicU64::new(0);

    /// Files on their way together may not pass the room of the hub: the one that would is turned away at once (known
    /// size) or when its bytes pass it (no size), and what a file held is given back when it is gone.
    #[tokio::test]
    async fn files_on_their_way_together_stay_within_the_room() {
        let dir = std::env::temp_dir().join(format!("upload-room-{}", std::process::id()));
        let Ok(first) = receive(
            dir.clone(),
            Some(60),
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await
        else {
            panic!("the first file fits");
        };
        assert_eq!(ROOM.load(Ordering::SeqCst), 60);
        // Known size: refused before a byte is read.
        let known = receive(
            dir.clone(),
            Some(60),
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await;
        assert_eq!(known.err().map(|r| r.status().as_u16()), Some(503));
        // No size: stopped when its bytes pass the room.
        let unknown = receive(
            dir.clone(),
            None,
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await;
        assert_eq!(unknown.err().map(|r| r.status().as_u16()), Some(503));
        assert_eq!(ROOM.load(Ordering::SeqCst), 60, "a refusal holds nothing");
        drop(first);
        assert_eq!(
            ROOM.load(Ordering::SeqCst),
            0,
            "a gone file gives its room back"
        );
        let again = receive(
            dir.clone(),
            Some(60),
            100,
            (&ROOM, 100),
            axum::body::Body::from(vec![0u8; 60]),
        )
        .await;
        assert!(again.is_ok());
        let _ = std::fs::remove_dir_all(&dir);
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
        assert_eq!(asked_kind(None), Ok(None));
        for kind in ["video", "image", "screenshot", "audio", "transcript"] {
            assert_eq!(asked_kind(Some(kind)), Ok(Some(kind)));
        }
        for other in [
            "", "videos", "Video", "../x", "assets", "file", "board", "audios",
        ] {
            assert_eq!(asked_kind(Some(other)), Err(()), "{other:?}");
        }
    }

    #[test]
    fn the_op_names_a_kind_only_when_one_was_asked() {
        let plain = attach_op("a/b", "u1", "x.bin", false, None);
        assert!(plain.get("kind").is_none() && plain.get("exact").is_none());
        let video = attach_op("a/b", "u1", "x.webm", true, Some("video"));
        assert_eq!(video["kind"], "video");
        assert_eq!(video["exact"], true);
    }

    #[test]
    fn a_name_is_what_the_engine_takes_as_an_asset() {
        assert_eq!(clean_name("report.pdf"), "report.pdf");
        assert_eq!(clean_name("My Report (2).pdf"), "My-Report--2-.pdf");
        assert_eq!(clean_name(r"C:\Users\me\secret.txt"), "secret.txt");
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("..hidden"), "hidden");
        assert_eq!(clean_name("a..b.txt"), "a.b.txt");
        assert_eq!(clean_name("trailing."), "trailing");
        assert_eq!(clean_name("Übersicht.md"), "Übersicht.md");
        assert_eq!(clean_name("a\u{85}b"), "a-b");
        for device in ["aux.h", "NUL", "con", "COM1.txt", "lpt9"] {
            assert_eq!(clean_name(device), format!("_{device}"));
        }
        assert_eq!(clean_name("console.log"), "console.log");
        assert_eq!(clean_name("com10.txt"), "com10.txt");
        for nothing in ["", "...", "---", "/", " "] {
            assert_eq!(clean_name(nothing), "upload", "{nothing:?}");
        }
        let long = format!("{}.tar", "x".repeat(400));
        let short = clean_name(&long);
        assert!(short.len() <= 120, "{}", short.len());
        assert!(short.ends_with(".tar"));
    }

    #[test]
    fn a_name_comes_percent_encoded() {
        assert_eq!(percent_decoded("a%20b.txt"), "a b.txt");
        assert_eq!(percent_decoded("%C3%9Cbersicht.md"), "Übersicht.md");
        assert_eq!(percent_decoded("100%"), "100%");
        assert_eq!(percent_decoded("%zz"), "%zz");
    }
}
