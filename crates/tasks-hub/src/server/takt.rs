//! `GET /api/tasks/takt`: whether takt can open a recording on this machine (`{ "available" }`).
//! `POST /api/tasks/takt` `{ "kind", "id", "file", "at_ms" }`: open the recording `assets/...` of a container in takt
//! at that position. The page names the container and the file below its `assets/`, never a path of the disk: the hub
//! resolves it with the checks of the player (`super::media`). Not for a paired phone: takt would run on the PC.

use super::*;
use crate::assets::{self, Owner, Refusal};
use crate::takt::{Takt, MAX_AT_MS};

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "takt opens a recording on the PC only",
    )
}

pub(super) async fn takt_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let available = match st.rt().takt.clone() {
        Some(takt) => tokio::task::spawn_blocking(move || takt.available())
            .await
            .unwrap_or(false),
        None => false,
    };
    axum::Json(json!({ "available": available })).into_response()
}

pub(super) async fn takt_open(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let Some(takt) = st.rt().takt.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "takt_unavailable",
            "this hub cannot open takt",
        );
    };
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_request", why);
    let map = match vault_request(&body, &["kind", "id", "file", "at_ms"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let text = |key: &str| map.get(key).and_then(serde_json::Value::as_str);
    let Some(owner) = text("kind").and_then(Owner::from_word) else {
        return bad("kind is task, plan, project, path, meeting or checklist");
    };
    let Some(id) = text("id").filter(|id| valid_task_id(id)) else {
        return bad("id must be <area>/<slug>");
    };
    let Some(file) = text("file").filter(|f| assets::valid_media_path(f)) else {
        return bad("file is a video or a sound below assets/");
    };
    // Whole milliseconds only: a fraction, a negative number or a text is no position.
    let Some(at_ms) = map
        .get("at_ms")
        .and_then(serde_json::Value::as_u64)
        .filter(|at| *at <= MAX_AT_MS)
    else {
        return bad("at_ms is a whole number up to 99:59:59.999 in milliseconds");
    };
    let Some(vault) = st.rt().vault.clone() else {
        return engine_unavailable(&st);
    };
    let container = match super::assets::container_file(&st, owner, id).await {
        Ok(Some(found)) => found,
        Ok(None) => return missing(),
        Err(response) => return response,
    };
    let file = file.to_owned();
    let opened =
        tokio::task::spawn_blocking(move || start(&*takt, &vault, &container, &file, at_ms)).await;
    match opened {
        Ok(Ok(())) => axum::Json(json!({ "ok": true })).into_response(),
        Ok(Err(Failed::Missing)) => missing(),
        Ok(Err(Failed::Absent)) => error_body(
            StatusCode::NOT_FOUND,
            "takt_absent",
            "takt is not installed on this PC",
        ),
        Ok(Err(Failed::Takt(why))) => error_body(StatusCode::BAD_GATEWAY, "takt_failed", &why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "takt_failed",
            "the start stopped unexpectedly",
        ),
    }
}

fn missing() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "no_media",
        "the container has no such recording",
    )
}

enum Failed {
    Missing,
    Absent,
    Takt(String),
}

fn start(
    takt: &dyn Takt,
    vault: &std::path::Path,
    container: &str,
    file: &str,
    at_ms: u64,
) -> Result<(), Failed> {
    let (path, _) =
        assets::resolve_media(vault, container, file).map_err(|_: Refusal| Failed::Missing)?;
    if !takt.available() {
        return Err(Failed::Absent);
    }
    let root = vault
        .join(container)
        .parent()
        .map(|dir| dir.join("assets"))
        .ok_or(Failed::Missing)?;
    takt.open(&path, &root, at_ms).map_err(Failed::Takt)
}
