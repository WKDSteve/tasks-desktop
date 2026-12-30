//! `GET /api/tasks/chapters?id=<area>/<slug>`: the recordings below `assets/` of a task, plan, project, path, meeting,
//! contact or checklist entry, each with the chapters of its `<name>.chapters.vtt` (`tasks.chapters`, capability
//! `chapters`).
//!
//! The document of the engine is passed on as it wrote it: the page lists the chapters beside the player and computes
//! nothing (WEB-13). It is asked each time: a chapters file is no task, so the state of the vault does not say when it
//! changed. The chapters are written through `ops` (`chapters_set`, on the version read). Not for a paired phone: it
//! plays only the recordings of reports (`media`), and the engine knows no chapters for those.

use super::*;

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "the chapters of a recording are not released for devices",
    )
}

pub(super) async fn chapters(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let id = match self::paths::path_id(query.as_deref()) {
        Ok(id) => id,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_id", why),
    };
    match ask(&st, Calls::Chapters, Some(&json!({ "id": id }))).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}
