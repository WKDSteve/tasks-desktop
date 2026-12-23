//! `GET /api/tasks/badge`: the number on the tray symbol of the shell (`tasks-app`, `crate::badge`). A read of the
//! desktop only: it is not among the routes a paired phone may use (`GuardRules::with_device_route`, MOB-02), so the
//! guard refuses a phone before this handler runs. The count is the hub's, from the snapshot it holds and the person's
//! day (`hello.today`); the shell shows it and counts nothing itself (`WEB-13`).

use super::*;

pub(super) async fn badge(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let rt = st.rt();
    if !rt.store.has_engine() {
        return engine_unavailable(&st);
    }
    // The day is the engine's (the snapshot is held across midnight); an engine that does not say it counts no reminder
    // (`crate::notices` does the same).
    let today = match ask(&st, Calls::Hello, None).await {
        Ok(reply) => serde_json::from_str::<serde_json::Value>(&reply.text)
            .ok()
            .and_then(|doc| doc["today"].as_str().map(str::to_owned))
            .filter(|day| crate::badge::plain_day(day)),
        Err(response) => return response,
    };
    let cached = match rt.store.current().await {
        Ok(c) => c,
        Err(error) => return engine_failure(error),
    };
    let Ok(doc) = serde_json::from_slice::<serde_json::Value>(&cached.text) else {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine gave no usable snapshot",
        );
    };
    let badge = crate::badge::count(&doc, today.as_deref().unwrap_or(""));
    json_response(
        StatusCode::OK,
        json!({
            "kind": "hub.badge",
            "decisions": badge.decisions,
            "reminders": badge.reminders,
            "total": badge.total,
            "day": today,
        })
        .to_string(),
        None,
    )
}
