//! `GET /api/tasks/media?kind=task|plan|project|path|meeting&id=<area>/<slug>&file=assets/...`: a recording (a video or
//! a sound) of a container, in parts (`Range`), so the page can play it from any second (`crate::assets`).
//!
//! The checks are those of the images (`super::assets`): the folder comes from the engine or its layout, the page names
//! only a plain path below `assets/`, judged before and after every link is followed. A recording may be some GiB, so
//! one answer carries at most `MAX_PART_BYTES` of it; the page asks on from there. Not for a paired phone.

use std::io::{Read as _, Seek as _, SeekFrom};

use axum::http::HeaderName;

use super::*;
use crate::assets::{self, Part, Refusal};

const NO_RECORDING: &str = "file is a video or a sound below assets/";

/// What the disk had for a request.
enum Found {
    /// The asker holds this version (its tag) already.
    Seen(String),
    Part(Read),
}

/// A part of a recording as read from the disk.
struct Read {
    kind: &'static str,
    size: u64,
    tag: String,
    part: Part,
    bytes: Vec<u8>,
}

/// The tag of a recording: its size and its time of change. No digest as for an image: that would read all of it for
/// every part.
fn tag_of(meta: &std::fs::Metadata) -> String {
    let changed = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_nanos());
    format!("m{}-{changed:x}", meta.len())
}

/// The part of the file at `path` that `range` asks for. `if_range`: the range counts only for the version it names
/// (another one is asked for whole, so nobody puts parts of two versions together). `seen`: with the tag of this
/// version nothing is read.
fn read_part(
    path: &std::path::Path,
    kind: &'static str,
    range: Option<&str>,
    if_range: Option<&str>,
    seen: Option<&str>,
) -> std::io::Result<Found> {
    let mut file = std::fs::File::open(path)?;
    // of the open file, not of the path: the size, the tag and the bytes are of one file
    let meta = file.metadata()?;
    let (size, tag) = (meta.len(), tag_of(&meta));
    if seen.is_some_and(|h| etag_matches(h, &tag)) {
        return Ok(Found::Seen(tag));
    }
    let same = if_range.is_none_or(|v| v.trim() == format!("\"{tag}\""));
    let part = assets::part_of(range.filter(|_| same), size);
    let (start, len) = match part {
        Part::Whole => (0, size),
        Part::Bytes { start, len } => (start, len),
        Part::Outside | Part::RangeNeeded => (0, 0),
    };
    let mut bytes = Vec::new();
    if len > 0 {
        file.seek(SeekFrom::Start(start))?;
        file.take(len).read_to_end(&mut bytes)?;
        // cut short while it was read: what the headers would say is not what is there
        if bytes.len() as u64 != len {
            return Err(std::io::ErrorKind::UnexpectedEof.into());
        }
    }
    Ok(Found::Part(Read {
        kind,
        size,
        tag,
        part,
        bytes,
    }))
}

fn missing() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "no_media",
        "the container has no such recording",
    )
}

/// The answer to a part that was read.
fn answer(read: Read, name: &str) -> Response {
    let mut response = match read.part {
        Part::RangeNeeded => {
            return error_body(
                StatusCode::PAYLOAD_TOO_LARGE,
                "range_needed",
                "the recording is larger than one answer: ask for a range of its bytes",
            )
        }
        Part::Outside => error_body(
            StatusCode::RANGE_NOT_SATISFIABLE,
            "bad_range",
            "the range begins behind the end of the recording",
        ),
        Part::Whole | Part::Bytes { .. } => Response::new(Body::from(read.bytes)),
    };
    let range = match read.part {
        Part::Bytes { start, len } => {
            *response.status_mut() = StatusCode::PARTIAL_CONTENT;
            Some(format!("bytes {start}-{}/{}", start + len - 1, read.size))
        }
        Part::Outside => Some(format!("bytes */{}", read.size)),
        Part::Whole | Part::RangeNeeded => None,
    };
    let headers = response.headers_mut();
    if let Some(value) = range.and_then(|r| HeaderValue::from_str(&r).ok()) {
        headers.insert(header::CONTENT_RANGE, value);
    }
    headers.insert(header::ACCEPT_RANGES, HeaderValue::from_static("bytes"));
    if read.part != Part::Outside {
        headers.insert(header::CONTENT_TYPE, HeaderValue::from_static(read.kind));
        if let Ok(value) = HeaderValue::from_str(&format!("\"{}\"", read.tag)) {
            headers.insert(header::ETAG, value);
        }
        self::meetings::inline_named(headers, name);
        self::meetings::sealed(headers);
    }
    response
}

/// `GET /api/tasks/media`: the part of the recording the `Range` header names (`206`), all of it without one while it
/// fits one answer (`200`), `304` when `If-None-Match` names its version; `400 bad_query`, `404 no_media`,
/// `413 range_needed`, `416 bad_range`.
pub(super) async fn media(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "the recordings are not released for devices",
        );
    }
    let (owner, id, file) = match super::assets::file_request(
        query.as_deref(),
        crate::assets::valid_media_path,
        NO_RECORDING,
    ) {
        Ok(q) => q,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(vault) = st.rt().vault.clone() else {
        return engine_unavailable(&st);
    };
    let container = match super::assets::container_file(&st, owner, &id).await {
        Ok(Some(file)) => file,
        Ok(None) => return missing(),
        Err(response) => return response,
    };
    let one = |name: &HeaderName| single(&headers, name).ok().flatten();
    let range = one(&header::RANGE);
    let if_range = one(&header::IF_RANGE);
    let seen = one(&header::IF_NONE_MATCH);
    let shown_as = file.rsplit('/').next().unwrap_or("file").to_owned();
    let read = tokio::task::spawn_blocking(move || {
        let (path, kind) = assets::resolve_media(&vault, &container, &file)?;
        read_part(
            &path,
            kind,
            range.as_deref(),
            if_range.as_deref(),
            seen.as_deref(),
        )
        .map_err(|_| Refusal::Missing)
    })
    .await;
    match read {
        Ok(Ok(Found::Part(read))) => answer(read, &shown_as),
        Ok(Ok(Found::Seen(tag))) => not_modified(&tag),
        Ok(Err(Refusal::BadPath)) => error_body(StatusCode::BAD_REQUEST, "bad_query", NO_RECORDING),
        Ok(Err(Refusal::Missing | Refusal::TooLarge)) | Err(_) => missing(),
    }
}
