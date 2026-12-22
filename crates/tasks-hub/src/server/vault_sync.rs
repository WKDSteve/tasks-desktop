//! How far the vault lies behind its server (`crate::vault_sync`), for the page of this PC.

use super::*;

/// `GET /api/tasks/vault_sync`: the last look at the server (`hub.vault_sync`): `state` (`none`: nothing to follow,
/// `looking`, `known`, `unknown`), `behind` in commits, `held` (why the hub does not move the vault forward), `reason`
/// (why the state is unknown) and when the server answered last. It starts no look; the stream says `vault_sync` when
/// there is a new one. No folder and no address is named. Not for devices.
pub(super) async fn vault_sync(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let standing = *st.rt().vault_sync.borrow();
    json_response(StatusCode::OK, standing.document().to_string(), None)
}
