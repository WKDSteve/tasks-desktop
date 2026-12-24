//! The event stream of one session.

use super::*;
use appkit_hub::guard::SessionEnd;

/// One open event stream in the usage log; ends with the stream.
pub(super) struct VisitGuard(Option<Arc<UsageLog>>);

impl VisitGuard {
    pub(super) fn new(log: Option<Arc<UsageLog>>) -> Self {
        if let Some(log) = &log {
            log.stream_opened();
        }
        Self(log)
    }
}

impl Drop for VisitGuard {
    fn drop(&mut self) {
        if let Some(log) = &self.0 {
            log.stream_closed();
        }
    }
}

/// The status of the hub changed after the start: the page reads `hello` again.
const STATUS_EVENT: &str = "event: status\ndata: {}\n\n";

/// There is a new look at the server of the vault: the page reads `vault_sync` again.
const VAULT_SYNC_EVENT: &str = "event: vault_sync\ndata: {}\n\n";

/// Resolves when the session of the stream ends; never, for a request that carries none.
async fn session_ended(end: Option<&SessionEnd>) {
    match end {
        Some(end) => end.ended().await,
        None => std::future::pending().await,
    }
}

/// The longest a stream waits for what its `hello` says of the marker file: an engine that is busy with a long read of
/// the vault answers it only after that.
const MARKER_WAIT: Duration = Duration::from_secs(1);

/// The marker file of the vault as the engine sees it now; `null` when it does not say so in a moment. The question goes
/// on by itself then: a call of the engine is not cut off in the middle.
async fn marker_soon(engine: Option<&Arc<dyn Engine>>) -> serde_json::Value {
    let Some(engine) = engine.map(Arc::clone) else {
        return serde_json::Value::Null;
    };
    let asked = tokio::spawn(async move { crate::marker::ask(engine.as_ref()).await });
    match tokio::time::timeout(MARKER_WAIT, asked).await {
        Ok(Ok(Some(marker))) => marker.brief(),
        _ => serde_json::Value::Null,
    }
}

/// `GET /api/tasks/events`: server-sent events (concept 3.4). A `hello`
/// first (with where the stream stands, and the marker file of the vault), then one `tasks` event per change.
/// An event is a hint: what changed, as ids; the client reads again. There
/// is no replay: a client that connects reads the snapshot first.
pub(super) async fn events(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
    session_end: Option<axum::Extension<SessionEnd>>,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let rt = st.rt();
    if !rt.store.has_engine() {
        return engine_unavailable(&st);
    }
    // The guard has checked the session; the token is the key of the count.
    let token = bearer(&headers).unwrap_or_default();
    let Some(guard) = rt
        .streams
        .acquire(&token, st.limits.max_streams_per_session)
    else {
        return appkit_hub::streams::too_many_streams();
    };
    // Start from a known state: the snapshot is held before the stream is.
    if let Err(error) = rt.store.current().await {
        return scan_failure(&st, error);
    }
    let marker = marker_soon(rt.engine.as_ref()).await;
    let (mut changes, seq, rev) = rt.store.subscribe();
    // The finished tasks are not in the snapshot: a change only there is an event of its own.
    let mut finished = rt.finished.subscribe();
    // Neither are the calendar entries.
    let mut times = rt.times.subscribe();
    // A status that came after the start (no area in the vault): the page reads `hello` again.
    let mut late = rt.late_status.watch();
    // How far the vault lies behind its server; the page reads the state of before the stream by itself.
    let mut sync = rt.vault_sync.clone();
    let (tx, rx) = mpsc::channel::<Bytes>(16);
    let heartbeat = st.limits.heartbeat;
    let instance = st.instance.clone();
    let shared = Arc::clone(&st);
    let session_end = session_end.map(|axum::Extension(end)| end);
    // The visit is counted while the stream lives, and ends with it.
    let visit = VisitGuard::new(rt.usage.clone());
    tokio::spawn(async move {
        let _guard = guard;
        let _visit = visit;
        let hello = format!(
            "event: hello\ndata: {}\n\n",
            json!({ "rev": rev, "seq": seq, "instance": instance, "marker": marker })
        );
        if tx.send(Bytes::from(hello)).await.is_err() {
            return;
        }
        // Said before the stream was opened (the page read `hello` before it came): said now.
        if *late.borrow_and_update() && tx.send(Bytes::from(STATUS_EVENT)).await.is_err() {
            return;
        }
        // The sender goes with the runtime (another vault was chosen): that branch is left alone then.
        let mut late_open = true;
        let mut sync_open = true;
        let mut ticker =
            tokio::time::interval_at(tokio::time::Instant::now() + heartbeat, heartbeat);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);
        loop {
            let message = tokio::select! {
                change = changes.recv() => match change {
                    Ok(c) => c.to_sse(crate::store::SHAPE.event),
                    // This client was too slow for the buffer: it must read again.
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        "event: resync\ndata: {}\n\n".to_owned()
                    }
                    Err(broadcast::error::RecvError::Closed) => return,
                },
                // A hint like the others: the client reads what it shows of the finished tasks again. One it missed
                // is told as one with no count.
                count = finished.recv() => match count {
                    Ok(n) => format!("event: finished\ndata: {}\n\n", json!({ "seq": n })),
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        "event: finished\ndata: {}\n\n".to_owned()
                    }
                    Err(broadcast::error::RecvError::Closed) => return,
                },
                count = times.recv() => match count {
                    Ok(n) => format!("event: time\ndata: {}\n\n", json!({ "seq": n })),
                    Err(broadcast::error::RecvError::Lagged(_)) => {
                        "event: time\ndata: {}\n\n".to_owned()
                    }
                    Err(broadcast::error::RecvError::Closed) => return,
                },
                said = late.changed(), if late_open => match said {
                    Ok(()) => STATUS_EVENT.to_owned(),
                    Err(_) => {
                        late_open = false;
                        continue;
                    }
                },
                said = sync.changed(), if sync_open => match said {
                    Ok(()) => VAULT_SYNC_EVENT.to_owned(),
                    // This hub does not look at the server, or the runtime is gone.
                    Err(_) => {
                        sync_open = false;
                        continue;
                    }
                },
                _ = ticker.tick() => ": ping\n\n".to_owned(),
                () = tx.closed() => return,
                // The session was signed out, revoked or pushed out: the stream ends now, not at the next message.
                () = session_ended(session_end.as_ref()) => return,
            };
            // The session was checked when the stream was opened. One that
            // was closed since (the oldest is closed when newer ones open)
            // takes its streams with it: no id goes to a token that is no
            // longer one.
            if !shared.sessions.check(&token) {
                return;
            }
            if tx.send(Bytes::from(message)).await.is_err() {
                return;
            }
        }
    });
    appkit_hub::streams::sse_response(rx)
}
