//! The route of the calendar address (`crate::time_feed`): switch it on or off for the vault the hub reads, and ask for
//! the address. The address is a secret, so the state never holds it; it is told on the word of the person
//! (`{ "address": true }`) and after it was made.
//!
//! Not for devices: a paired phone neither reads the secret nor opens the address to the network. The guard lets no
//! paired phone through to this route; the handlers refuse one all the same (the second wall).

use std::net::Ipv4Addr;

use serde::Deserialize;

use super::*;
use crate::time_feed::{say, Refused, TimeFeed, Wish};

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "the calendar address is not for paired devices",
    )
}

/// The feeds of this hub and the folder of the vault it reads now.
#[allow(clippy::result_large_err)]
fn of_hub(st: &Shared) -> Result<(Arc<TimeFeed>, String), Response> {
    let rt = st.rt();
    match (&rt.time_feed, &rt.vault) {
        (Some(feed), Some(vault)) if super::time_export::can_export(&rt.status.capabilities) => {
            Ok((Arc::clone(feed), vault.display().to_string()))
        }
        _ => Err(error_body(
            StatusCode::NOT_FOUND,
            "no_time_feed",
            "this hub has no calendar address",
        )),
    }
}

/// What the page asked for.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "lowercase")]
enum Order {
    /// Switch it on, or change what it shows.
    On(Wish),
    /// Answer at this address of the PC in the local network too; `null`: on this PC only.
    Net(Option<Ipv4Addr>),
    /// `true`: a new address; the old one is dead.
    Renew(bool),
    /// `true`: switch it off and forget the address.
    Off(bool),
    /// `true`: tell the address.
    Address(bool),
}

/// Do `work` (settings and keyring) off the threads of the server, then answer with the state, and with the address
/// when `with_address`.
async fn answer(
    feed: Arc<TimeFeed>,
    vault: String,
    with_address: bool,
    work: impl FnOnce(&TimeFeed, &str) -> Result<(), Refused> + Send + 'static,
) -> Response {
    let done = tokio::task::spawn_blocking(move || {
        work(&feed, &vault)?;
        let mut doc = feed.view(&vault)?;
        doc["kind"] = json!("hub.time_feed");
        if with_address {
            let (here, net) = feed.address(&vault)?;
            doc["address"] = json!(here);
            doc["net_address"] = json!(net);
        }
        Ok(doc)
    })
    .await
    .unwrap_or_else(|_| Err(Refused::Failed("the hub stopped unexpectedly".to_owned())));
    match done {
        Ok(doc) => json_response(StatusCode::OK, doc.to_string(), None),
        Err(why) => {
            let (status, code) = match &why {
                Refused::Bad(_) => (StatusCode::BAD_REQUEST, "bad_time_feed"),
                Refused::NoKeyring => (StatusCode::CONFLICT, "no_keyring"),
                Refused::Off => (StatusCode::CONFLICT, "off"),
                Refused::Failed(_) => (StatusCode::INTERNAL_SERVER_ERROR, "failed"),
            };
            error_body(status, code, &say(&why))
        }
    }
}

/// `GET /api/tasks/time_feed`: whether the address is on, what it shows, and whether it answers (`hub.time_feed`).
pub(super) async fn time_feed_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    match of_hub(&st) {
        Ok((feed, vault)) => answer(feed, vault, false, |_, _| Ok(())).await,
        Err(response) => response,
    }
}

/// `POST /api/tasks/time_feed` `{ "on": { back, ahead, titles } }`, `{ "net": "192.168.1.5" }` (one of the
/// `choices` of the state; `null`: on this PC only), `{ "renew": true }`, `{ "off": true }` or `{ "address": true }`. The
/// answer is the state afterwards, with the `address` (and the `net_address`) unless it is off.
pub(super) async fn time_feed_set(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let (feed, vault) = match of_hub(&st) {
        Ok(found) => found,
        Err(response) => return response,
    };
    match serde_json::from_slice::<Order>(&body) {
        Ok(Order::On(wish)) => answer(feed, vault, true, move |f, v| f.on(v, wish)).await,
        Ok(Order::Net(net)) => answer(feed, vault, true, move |f, v| f.net(v, net)).await,
        Ok(Order::Renew(true)) => answer(feed, vault, true, TimeFeed::renew).await,
        Ok(Order::Off(true)) => answer(feed, vault, false, TimeFeed::off).await,
        Ok(Order::Address(true)) => answer(feed, vault, true, |_, _| Ok(())).await,
        _ => error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "the body is { on } or { net } or { renew: true } or { off: true } or { address: true }",
        ),
    }
}
