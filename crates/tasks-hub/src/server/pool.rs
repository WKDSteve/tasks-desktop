//! The routes of the view *Machines*: the pool of machines as the kit answers it (`appkit_hub::pool`), and the name of
//! this computer, by which the page finds the tasks worked on here.

use super::*;

fn unavailable() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "pool_unavailable",
        "this hub asks for no machines",
    )
}

/// `GET /api/tasks/pool[?refresh=1]`: the machines of testing.nvim (`hub.pool`), always `200` with a `status`. Read
/// only: it wakes no machine and starts no run. A phone gets the cut of the kit (no repository, no commit, no
/// capabilities).
pub(super) async fn pool(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let Some(pool) = st.rt().pool.clone() else {
        return unavailable();
    };
    pool.pool.respond(query.as_deref(), caller.as_deref()).await
}

/// `GET /api/tasks/pool/self`: the name of this computer (`hub.pool_self`), as a claim made here gives it; empty where
/// it is not known. For the page of this PC only, a phone does not get it.
pub(super) async fn pool_self(State(st): State<Arc<Shared>>) -> Response {
    let Some(pool) = st.rt().pool.clone() else {
        return unavailable();
    };
    let body = json!({ "kind": "hub.pool_self", "host": pool.host });
    json_response(StatusCode::OK, body.to_string(), None)
}
