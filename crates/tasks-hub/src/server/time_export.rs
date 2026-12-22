//! The routes of the calendars as `.ics` files (`crate::time_export`): where the file of a calendar of the vault the hub
//! reads goes, and the word to write it now. The page never names a file of its own to write: it sets the target, which
//! the hub judges, and says "write". `?calendar=` names the calendar; without it, it is the work time.
//!
//! Not for devices: a phone may not choose a folder of this machine. The guard lets no paired phone through to this
//! route; the handlers refuse one all the same (the second wall).

use serde::Deserialize;

use super::*;
use crate::time_export::{Calendar, Of, Target, TimeExport};

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "the calendar file is not for paired devices",
    )
}

/// The calendar the query of a request names; none: the work time.
#[allow(clippy::result_large_err)]
pub(super) fn calendar_of(query: Option<&str>) -> Result<Calendar, Response> {
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_query", why);
    let params = parse_query(query, &["calendar"]).map_err(bad)?;
    params.get("calendar").map_or(Ok(Calendar::Work), |word| {
        Calendar::parse(word)
            .ok_or_else(|| bad("the calendar is one of work, study, meetings and tasks"))
    })
}

/// The exports of this hub and the calendar of the vault it reads now.
#[allow(clippy::result_large_err)]
fn of_hub(st: &Shared, query: Option<&str>) -> Result<(Arc<TimeExport>, Of), Response> {
    let calendar = calendar_of(query)?;
    let rt = st.rt();
    match (&rt.time_export, &rt.vault) {
        (Some(export), Some(vault)) if calendar.offered(&rt.status.capabilities) => Ok((
            Arc::clone(export),
            Of::new(vault.display().to_string(), calendar),
        )),
        _ => Err(error_body(
            StatusCode::NOT_FOUND,
            "no_time_export",
            "this hub writes no calendar file",
        )),
    }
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

/// The document `hub.time_export` of one calendar: the target (null: none is set) and what the last writing did; with
/// all calendars of the vault a target is set for (`chosen`).
#[allow(clippy::result_large_err)]
async fn state(export: Arc<TimeExport>, of: Of) -> Result<Response, Response> {
    let last = export.last(&of);
    let calendar = of.calendar;
    let (target, chosen) =
        blocking(move || Ok::<_, String>((export.target(&of)?, export.chosen(&of.vault)?)))
            .await?
            .map_err(|why| error_body(StatusCode::INTERNAL_SERVER_ERROR, "not_read", &why))?;
    let doc = json!({
        "kind": "hub.time_export",
        "calendar": calendar,
        "chosen": chosen,
        "target": target,
        "last": last,
    });
    Ok(json_response(StatusCode::OK, doc.to_string(), None))
}

/// `GET /api/tasks/time_export?calendar=`: the target of this vault and the last writing (`hub.time_export`).
pub(super) async fn time_export_get(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    match of_hub(&st, query.as_deref()) {
        Ok((export, of)) => state(export, of).await.unwrap_or_else(|r| r),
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

/// `POST /api/tasks/time_export?calendar=` `{ "target": {...} }`, `{ "write": true }` or `{ "remove": true }`. The answer is the
/// state afterwards; a writing that failed is in its `last.error`, the file from before stays.
pub(super) async fn time_export_set(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let (export, of) = match of_hub(&st, query.as_deref()) {
        Ok(found) => found,
        Err(response) => return response,
    };
    let change = match serde_json::from_slice::<Order>(&body) {
        Ok(Order::Target(target)) => Some(target),
        Ok(Order::Remove(true)) => None,
        Ok(Order::Write(true)) => return write(&st, export, of).await.unwrap_or_else(|r| r),
        _ => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_request",
                "the body is { target } or { write: true } or { remove: true }",
            );
        }
    };
    let (keeper, mine) = (Arc::clone(&export), of.clone());
    match blocking(move || keeper.set(&mine, change)).await {
        Ok(Ok(())) => state(export, of).await.unwrap_or_else(|r| r),
        Ok(Err(why)) => error_body(StatusCode::BAD_REQUEST, "bad_time_export", &why),
        Err(response) => response,
    }
}

#[allow(clippy::result_large_err)]
async fn write(st: &Shared, export: Arc<TimeExport>, of: Of) -> Result<Response, Response> {
    let engine = st
        .rt()
        .engine
        .clone()
        .ok_or_else(|| engine_unavailable(st))?;
    let (keeper, mine) = (Arc::clone(&export), of.clone());
    let target = blocking(move || keeper.target(&mine))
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
    let _ = export.write(engine.as_ref(), &of, &target).await;
    state(export, of).await
}
