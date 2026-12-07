//! The routes of an entry of a checklist made a task of ANOTHER vault (`crate::crossvault`): the areas of the other
//! vaults for the choice, and the promotion itself. For the page of this PC only: neither route is a device route (the
//! guard refuses a paired phone before a handler runs), and each refuses a device once more on its own, so that no vault
//! reaches a phone by this way, whatever it releases.

use super::*;

/// The longest name of a vault, of an area and of a version (`if_match`) the request may name.
const MAX_NAME: usize = 128;

fn unavailable() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "other_vaults_unavailable",
        "this hub has no other vaults",
    )
}

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "this is for the page of the PC",
    )
}

/// `GET /api/tasks/promote_targets`: `{ "vaults": [{ name, label, areas | error }] }`, every vault but the one read now.
pub(super) async fn promote_targets(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let Some(vaults) = st.rt().other_vaults.clone() else {
        return unavailable();
    };
    axum::Json(crate::crossvault::targets(vaults.as_ref()).await).into_response()
}

fn status_of(code: &str) -> StatusCode {
    match code {
        "not_found" => StatusCode::NOT_FOUND,
        "conflict" | "exists" => StatusCode::CONFLICT,
        "invalid_argument" | "bad_request" => StatusCode::BAD_REQUEST,
        "not_movable" => StatusCode::UNPROCESSABLE_ENTITY,
        "engine_unavailable" => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::BAD_GATEWAY,
    }
}

/// `POST /api/tasks/promote_across` `{ id, if_match, vault, area }`: the entry `id` of the vault read now (on the
/// version `if_match`) becomes a task of `area` in the vault `vault`; the entry stays, done, with the id of the task.
/// `200 { task, moved, vault }`; nothing written: the code of why (`404`, `409`, `400`, `422 not_movable`); the task made
/// and a later step failed: `500 partly_done` with `task`, `step` and `entry_gone`.
pub(super) async fn promote_across(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    if !st.post_limit.allow() {
        return too_many();
    }
    let map = match vault_request(&body, &["id", "if_match", "vault", "area"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let mut texts = Vec::with_capacity(4);
    for key in ["id", "if_match", "vault", "area"] {
        match vault_text(&map, key, MAX_NAME) {
            Ok(text) => texts.push(text),
            Err(r) => return r,
        }
    }
    let [id, if_match, vault, area]: [String; 4] = texts.try_into().unwrap_or_default();
    if !crate::crossvault::valid_entry_id(&id) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be _list-<list>/<slug>",
        );
    }
    if crate::config::valid_area_name(&area).is_err() || area.starts_with('_') {
        return error_body(StatusCode::BAD_REQUEST, "bad_request", "area is no area");
    }
    let rt = st.rt();
    let (Some(vaults), Some(upload_dir)) = (rt.other_vaults.clone(), rt.upload_dir.clone()) else {
        return unavailable();
    };
    // The vault must be one of the others: the one read now has its own `entry_promote`.
    if !vaults.others().iter().any(|(name, _)| *name == vault) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "unknown_vault",
            "the vault is not one of the other vaults of this hub",
        );
    }
    let (Some(source), Some(root)) = (rt.engine.clone(), rt.vault.clone()) else {
        return engine_unavailable(&st);
    };
    let target = match vaults.engine(&vault).await {
        Ok(engine) => engine,
        Err(why) => {
            eprintln!("promote_across: {why}");
            return error_body(
                StatusCode::SERVICE_UNAVAILABLE,
                "engine_unavailable",
                "the other vault cannot be read",
            );
        }
    };
    let request = crate::crossvault::Request {
        id: id.clone(),
        if_match,
        vault: vault.clone(),
        area,
    };
    let today = jiff::Zoned::now().date().to_string();
    let result = crate::crossvault::promote(
        source.as_ref(),
        &root,
        target.as_ref(),
        &upload_dir,
        &request,
        &today,
    )
    .await;
    // The vault read now may have changed from the delete of the entry on: the page reads it anew.
    let settle = || json!({ "results": [{ "changed_ids": [id] }] }).to_string();
    match result {
        Ok(done) => {
            settle_write(&st, &settle()).await;
            axum::Json(json!({ "task": done.task, "moved": done.moved, "vault": vault }))
                .into_response()
        }
        Err(crate::crossvault::Failure::Nothing { code, message }) => {
            error_body(status_of(&code), &code, &message)
        }
        Err(crate::crossvault::Failure::Partly {
            task,
            step,
            message,
            entry_gone,
        }) => {
            settle_write(&st, &settle()).await;
            let doc = json!({
                "error": {
                    "code": "partly_done",
                    "message": message,
                    "task": task,
                    "vault": vault,
                    "step": step,
                    "entry_gone": entry_gone,
                }
            });
            json_response(StatusCode::INTERNAL_SERVER_ERROR, doc.to_string(), None)
        }
    }
}
