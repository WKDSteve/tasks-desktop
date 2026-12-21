//! The routes of the calendar entries as an `.ics` file (`crate::time_export`): where the file of the vault the hub reads
//! goes, and the word to write it now. The page never names a file of its own to write: it sets the target, which the
//! hub judges, and says "write".
//!
//! Not for devices: a phone may not choose a folder of this machine. The guard lets no paired phone through to this
//! route; the handlers refuse one all the same (the second wall).

use serde::Deserialize;

use super::*;
use crate::time_export::{Target, TimeExport};

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "the calendar file is not for paired devices",
    )
}

/// The exports of this hub and the folder of the vault it reads now.
#[allow(clippy::result_large_err)]
fn of_hub(st: &Shared) -> Result<(Arc<TimeExport>, String), Response> {
    let rt = st.rt();
    match (&rt.time_export, &rt.vault) {
        (Some(export), Some(vault)) if can_export(&rt.status.capabilities) => {
            Ok((Arc::clone(export), vault.display().to_string()))
        }
        _ => Err(error_body(
            StatusCode::NOT_FOUND,
            "no_time_export",
            "this hub writes no calendar file",
        )),
    }
}

/// Does the engine write the entries as a calendar?
pub(super) fn can_export(capabilities: &[String]) -> bool {
    capabilities.iter().any(|c| c == "time_export_ics")
}

/// Run `work`, which reads or writes the settings, off the threads of the server.
#[allow(clippy::result_large_err)]
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, Response> {
    tokio::task::spawn_blocking(work).await.map_err(|_| {
        error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "internal",
            "the hub stopped unexpectedly",
        )
    })
}

/// The document `hub.time_export`: the target (null: none is set) and what the last writing did.
#[allow(clippy::result_large_err)]
async fn state(export: Arc<TimeExport>, vault: String) -> Result<Response, Response> {
    let last = export.last(&vault);
    let target = blocking(move || export.target(&vault))
        .await?
        .map_err(|why| error_body(StatusCode::INTERNAL_SERVER_ERROR, "not_read", &why))?;
    let doc = json!({ "kind": "hub.time_export", "target": target, "last": last });
    Ok(json_response(StatusCode::OK, doc.to_string(), None))
}

/// `GET /api/tasks/time_export`: the target of this vault and the last writing (`hub.time_export`).
pub(super) async fn time_export_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    match of_hub(&st) {
        Ok((export, vault)) => state(export, vault).await.unwrap_or_else(|r| r),
        Err(response) => response,
    }
}

/// The body of `POST /api/tasks/time_export`: one of the three.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "lowercase")]
enum Order {
    /// Keep this target.
    Target(Target),
    /// `true`: write the file of the target that is kept.
    Write(bool),
    /// `true`: forget the target; the file stays.
    Remove(bool),
}

/// `POST /api/tasks/time_export` `{ "target": {...} }`, `{ "write": true }` or `{ "remove": true }`. The answer is the
/// state afterwards; a writing that failed is in its `last.error`, the file from before stays.
pub(super) async fn time_export_set(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let (export, vault) = match of_hub(&st) {
        Ok(found) => found,
        Err(response) => return response,
    };
    let change = match serde_json::from_slice::<Order>(&body) {
        Ok(Order::Target(target)) => Some(target),
        Ok(Order::Remove(true)) => None,
        Ok(Order::Write(true)) => return write(&st, export, vault).await.unwrap_or_else(|r| r),
        _ => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_request",
                "the body is { target } or { write: true } or { remove: true }",
            );
        }
    };
    let (keeper, of) = (Arc::clone(&export), vault.clone());
    match blocking(move || keeper.set(&of, change)).await {
        Ok(Ok(())) => state(export, vault).await.unwrap_or_else(|r| r),
        Ok(Err(why)) => error_body(StatusCode::BAD_REQUEST, "bad_time_export", &why),
        Err(response) => response,
    }
}

#[allow(clippy::result_large_err)]
async fn write(st: &Shared, export: Arc<TimeExport>, vault: String) -> Result<Response, Response> {
    let engine = st
        .rt()
        .engine
        .clone()
        .ok_or_else(|| engine_unavailable(st))?;
    let (keeper, of) = (Arc::clone(&export), vault.clone());
    let target = blocking(move || keeper.target(&of))
        .await?
        .map_err(|why| error_body(StatusCode::INTERNAL_SERVER_ERROR, "not_read", &why))?
        .ok_or_else(|| {
            error_body(
                StatusCode::CONFLICT,
                "no_target",
                "no folder is set for the calendar file",
            )
        })?;
    // what became of it is in the state
    let _ = export.write(engine.as_ref(), &vault, &target).await;
    state(export, vault).await
}
