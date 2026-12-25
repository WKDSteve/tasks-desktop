//! `GET`/`POST /api/tasks/reading`: the folders whose PDFs a learning point may open, and the viewer (`crate::reading`).
//! `POST /api/tasks/open_link` `{ "kind", "id", "point", "link", "etag" }`: open the PDF a link of a learning point names.
//!
//! The page never names a file: it names the tree (`kind` is `path` or `task`), the point (its `index`) and the number of
//! the link in the label. The hub reads the label out of the engine's document and appkit opens the file only when it is
//! a PDF below one of the folders. The page of the PC only: neither route is one of a paired phone.

use super::*;
use crate::editor::{FileOpener, Viewer};
use crate::reading::{ReadingAdmin, ReadingSettings, SetError, ViewerName};

type Admin = Arc<dyn ReadingAdmin>;
type Opener = Arc<dyn FileOpener>;

/// The settings and the opener of this hub; `Err`: it opens no file (the answer to send).
#[allow(clippy::result_large_err)]
fn parts(st: &Shared, caller: Option<&Caller>) -> Result<(Admin, Opener), Response> {
    if is_device(caller) {
        return Err(error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "the reading places are not released for devices",
        ));
    }
    let rt = st.rt();
    match (rt.reading.clone(), rt.opener.clone()) {
        (Some(admin), Some(opener)) => Ok((admin, opener)),
        _ => Err(error_body(
            StatusCode::NOT_FOUND,
            "reading_unavailable",
            "this hub opens no reading place",
        )),
    }
}

fn stopped() -> Response {
    error_body(
        StatusCode::INTERNAL_SERVER_ERROR,
        "reading_failed",
        "the work stopped unexpectedly",
    )
}

/// What the page is told of the settings: each folder with whether it is there now, the viewer, and the viewers this
/// machine has. Looks at the disk.
fn document(settings: &ReadingSettings, opener: &dyn FileOpener) -> serde_json::Value {
    let viewers: Vec<ViewerName> = [ViewerName::System, ViewerName::Sumatra]
        .into_iter()
        .filter(|name| opener.has_viewer(Viewer::from(*name)))
        .collect();
    json!({
        "folders": settings
            .folders
            .iter()
            .map(|folder| json!({ "path": folder.to_string_lossy(), "there": folder.is_dir() }))
            .collect::<Vec<_>>(),
        "viewer": settings.viewer,
        "viewers": viewers,
        "max": crate::reading::MAX_FOLDERS,
    })
}

pub(super) async fn reading_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    let (admin, opener) = match parts(&st, caller.as_deref()) {
        Ok(parts) => parts,
        Err(response) => return response,
    };
    let read =
        tokio::task::spawn_blocking(move || admin.get().map(|now| document(&now, opener.as_ref())));
    match read.await {
        Ok(Ok(doc)) => axum::Json(doc).into_response(),
        Ok(Err(why)) => error_body(StatusCode::BAD_GATEWAY, "reading_failed", &why),
        Err(_) => stopped(),
    }
}

pub(super) async fn reading_set(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let (admin, opener) = match parts(&st, caller.as_deref()) {
        Ok(parts) => parts,
        Err(response) => return response,
    };
    let wanted = match crate::reading::settings_of(&body) {
        Ok(wanted) => wanted,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_reading", why),
    };
    let done = tokio::task::spawn_blocking(move || {
        admin.set(wanted)?;
        admin
            .get()
            .map(|now| document(&now, opener.as_ref()))
            .map_err(SetError::File)
    });
    match done.await {
        Ok(Ok(doc)) => axum::Json(doc).into_response(),
        Ok(Err(SetError::Folder(i, why))) => (
            StatusCode::BAD_REQUEST,
            axum::Json(json!({
                "error": { "code": "bad_folder", "message": why, "folder": i }
            })),
        )
            .into_response(),
        Ok(Err(SetError::File(why))) => error_body(StatusCode::BAD_GATEWAY, "reading_failed", &why),
        Err(_) => stopped(),
    }
}

/// The tree a request names: its points, the Markdown file it stands in (relative to the vault) and that file's tag.
#[allow(clippy::result_large_err)]
async fn tree_of(
    st: &Shared,
    path: bool,
    id: &str,
) -> Result<(serde_json::Value, Option<String>, Option<String>), Response> {
    let text = |value: &serde_json::Value| value.as_str().map(str::to_owned);
    let question = json!({ "id": id });
    if path {
        let reply = ask(st, Calls::Path, Some(&question)).await?;
        let mut doc: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
        let (file, etag) = (text(&doc["path"]["file"]), text(&doc["path"]["etag"]));
        return Ok((doc["nodes"].take(), file, etag));
    }
    let reply = ask(st, Calls::TaskTree, Some(&question)).await?;
    let mut tree: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    let reply = ask(st, Calls::Task, Some(&question)).await?;
    let task: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    let etag = text(&tree["etag"]);
    Ok((tree["nodes"].take(), text(&task["task"]["file"]), etag))
}

pub(super) async fn open_link(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let (admin, opener) = match parts(&st, caller.as_deref()) {
        Ok(parts) => parts,
        Err(response) => return response,
    };
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_link", why);
    let map = match vault_request(&body, &["kind", "id", "point", "link", "etag"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let path = match map.get("kind").and_then(|k| k.as_str()) {
        Some("path") => true,
        Some("task") => false,
        _ => return bad("kind is path or task"),
    };
    let id = match vault_text(&map, "id", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => return bad("id must be <area>/<slug>"),
        Err(r) => return r,
    };
    let number = |key: &str| map.get(key).and_then(serde_json::Value::as_u64);
    let (Some(point), Some(Ok(link))) = (number("point"), number("link").map(usize::try_from))
    else {
        return bad("point and link are numbers");
    };
    let Some(seen) = map.get("etag").and_then(|e| e.as_str()) else {
        return bad("etag is the tag of the file the page shows");
    };
    let Some(vault) = st.rt().vault.clone() else {
        return engine_unavailable(&st);
    };
    let (nodes, file, etag) = match tree_of(&st, path, &id).await {
        Ok(tree) => tree,
        Err(response) => return response,
    };
    // Another file than the page shows: the numbers may mean another link by now.
    if etag.as_deref() != Some(seen) {
        return error_body(
            StatusCode::CONFLICT,
            "link_changed",
            "the file changed since the page read it",
        );
    }
    let Some(file) = file else {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine named no file",
        );
    };
    // Why nothing opened: the status, the code and the words of the answer.
    type Refused = (StatusCode, &'static str, String);
    let opened = tokio::task::spawn_blocking(move || {
        let refused = |why: String| (StatusCode::BAD_REQUEST, "open_refused", why);
        let from =
            crate::editor::file_in_vault(&vault, &file).map_err(|why| refused(why.to_owned()))?;
        let place = crate::reading::place_of(&nodes, point, link, &from).ok_or_else(|| {
            let why = "the point has no such link to a file".to_owned();
            (StatusCode::NOT_FOUND, "no_link", why)
        })?;
        let settings = admin
            .get()
            .map_err(|why| (StatusCode::BAD_GATEWAY, "reading_failed", why))?;
        if settings.folders.is_empty() {
            let why = "no folder is entered that files may be opened from".to_owned();
            return Err((StatusCode::CONFLICT, "no_reading_folder", why));
        }
        let chosen = Viewer::from(settings.viewer);
        let opened = opener
            .open_pdf(&place.file, &settings.folders, place.page, chosen)
            .map_err(refused)?;
        Ok::<_, Refused>(json!({
            "ok": true,
            "viewer": ViewerName::from(opened.viewer),
            // The chosen viewer is not there any more: the page says so.
            "instead": opened.viewer != chosen,
            "page": place.page,
            "at_page": opened.at_page,
        }))
    });
    match opened.await {
        Ok(Ok(doc)) => axum::Json(doc).into_response(),
        Ok(Err((status, code, why))) => error_body(status, code, &why),
        Err(_) => stopped(),
    }
}
