//! The switch "hide private areas from this phone" of the page of the PC, and what makes a request of a phone see all
//! areas (`crate::phoneview`).

use axum::extract::Request;
use axum::middleware::Next;

use super::*;

pub(super) async fn apply(State(st): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    let all = match request.extensions().get::<Caller>() {
        Some(Caller::Device(id)) => st.rt().phone_view.as_ref().is_some_and(|v| v.sees_all(id)),
        _ => false,
    };
    if all {
        crate::classes::for_a_phone_that_sees_all(next.run(request)).await
    } else {
        next.run(request).await
    }
}

fn answer(view: &crate::phoneview::View, paired: bool) -> Response {
    json_response(
        StatusCode::OK,
        json!({ "hidden": view.hidden, "told": view.told, "paired": paired }).to_string(),
        None,
    )
}

fn pc_only(caller: Option<&Caller>) -> Option<Response> {
    is_device(caller).then(|| {
        error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "set on the PC only",
        )
    })
}

fn unavailable() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "phone_view_unavailable",
        "this hub cuts phones by class only",
    )
}

pub(super) async fn get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if let Some(refused) = pc_only(caller.as_deref()) {
        return refused;
    }
    let kept = st.rt().phone_view.clone();
    match kept.and_then(|v| v.read().map(|view| (view, v.paired()))) {
        Some((view, paired)) => answer(&view, paired),
        None => unavailable(),
    }
}

/// `{"device": "<id>", "hide": true|false}` and/or `{"told": true}`.
pub(super) async fn set(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if let Some(refused) = pc_only(caller.as_deref()) {
        return refused;
    }
    let doc: serde_json::Value = serde_json::from_slice(&body).unwrap_or_default();
    let hide = match (doc["device"].as_str(), doc["hide"].as_bool()) {
        (Some(id), Some(hide)) => Some((id.to_owned(), hide)),
        _ => None,
    };
    let told = doc["told"].as_bool() == Some(true);
    if hide.is_none() && !told {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "device and hide, or told",
        );
    }
    let Some(kept) = st.rt().phone_view.clone() else {
        return unavailable();
    };
    let done = tokio::task::spawn_blocking(move || {
        kept.change(hide.as_ref().map(|(id, hide)| (id.as_str(), *hide)), told)
            .map(|view| (view, kept.paired()))
    })
    .await;
    match done {
        Ok(Ok((view, paired))) => answer(&view, paired),
        Ok(Err(why)) => error_body(StatusCode::BAD_GATEWAY, "phone_view_failed", why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "phone_view_failed",
            "the change stopped unexpectedly",
        ),
    }
}
