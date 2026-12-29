//! The routes of the other calendars (`crate::calendars`): the sources of this device for the vault the hub reads, and
//! their events in a window of days. The events are read by the engine (`time_read_ics`), which writes nothing; the hub
//! keeps the text in memory only.
//!
//! Not for devices: a calendar of another program is the person's own, and its link is a secret. The guard lets no paired
//! phone through to these routes; the handlers refuse one all the same (the second wall). The one exception is
//! `calendar_released`: of the sources the person released (`Class::Devices`; a new one never is), the events of the next
//! days, cut to when, title and link.

use serde::Deserialize;

use super::*;
use crate::calendars::{Calendars, Class, Content, Icon, Refused, Source, Verdict};
use crate::engine::{Engine, EngineError};

/// The longest window, in days (the engine's `MAX_DAYS`).
const MAX_DAYS: i64 = 400;

/// The days a paired device may ask for (`calendar_released`).
const RELEASED_DAYS: i64 = 14;

/// The longest request of the engine (`api.MAX_REQUEST_BYTES`; the kit holds it too, but not in public).
const MAX_REQUEST_BYTES: usize = 256 * 1024;

/// The longest the events may take, all sources together: the links (and files) at the same time, then the engine one
/// source after the other. A source that has no time left says so and is read with the next question.
const EVENTS_TIME: Duration = Duration::from_secs(50);

/// The limit of the route in the guard, past its 30 s: a slow link (`calendars::FETCH_TIMEOUT`) and the engine behind it
/// ended all sources with a 408.
pub(super) const ROUTE_TIME: Duration = Duration::from_secs(60);

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "calendar sources are not for paired devices",
    )
}

/// The calendars of this hub and the folder of the vault it reads now.
#[allow(clippy::result_large_err)]
fn of_hub(st: &Shared) -> Result<(Arc<Calendars>, String), Response> {
    let rt = st.rt();
    match (&rt.calendars, &rt.vault) {
        (Some(calendars), Some(vault)) => Ok((Arc::clone(calendars), vault.display().to_string())),
        _ => Err(error_body(
            StatusCode::NOT_FOUND,
            "no_calendars",
            "this hub keeps no calendar sources",
        )),
    }
}

/// Run `work`, which reads files and the keyring, off the threads of the server.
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

fn refused(why: Refused) -> Response {
    match why {
        Refused::Bad(what) => error_body(StatusCode::BAD_REQUEST, "bad_request", what),
        Refused::NoKeyring => error_body(
            StatusCode::CONFLICT,
            "no_keyring",
            "this system has no keyring to keep a link in",
        ),
        Refused::Unknown => error_body(StatusCode::NOT_FOUND, "not_found", "no such source"),
        Refused::Failed(what) => error_body(StatusCode::INTERNAL_SERVER_ERROR, "not_saved", &what),
    }
}

/// Ask the links of `vault` every [`crate::calendars::REFRESH_EVERY`].
pub(super) fn spawn_refresh(calendars: Arc<Calendars>, vault: String) -> JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(crate::calendars::REFRESH_EVERY).await;
            calendars.refresh_links(&vault).await;
        }
    })
}

/// The document `hub.calendars`.
#[allow(clippy::result_large_err)]
async fn list(st: &Shared) -> Result<Response, Response> {
    let (calendars, vault) = of_hub(st)?;
    let reader = st
        .rt()
        .status
        .capabilities
        .iter()
        .any(|c| c == "time_read_ics");
    let doc = blocking(move || {
        calendars.sources(&vault).map(|sources| {
            json!({
                "kind": "hub.calendars",
                "keyring": calendars.has_keyring(),
                "reader": reader,
                "sources": calendars.view(&sources),
            })
        })
    })
    .await?
    .map_err(|why| error_body(StatusCode::INTERNAL_SERVER_ERROR, "not_read", &why))?;
    Ok(json_response(StatusCode::OK, doc.to_string(), None))
}

/// `GET /api/tasks/calendars`: the sources of this vault (`hub.calendars`). A link is never in the answer.
pub(super) async fn calendars_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    list(&st).await.unwrap_or_else(|r| r)
}

/// `POST /api/tasks/calendars`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    /// The id of the source to take away; with it nothing else.
    #[serde(default)]
    remove: Option<String>,
    /// The id of the source that gets another symbol or class; with it only `icon` or `class`.
    #[serde(default)]
    set: Option<String>,
    #[serde(default)]
    icon: Option<Icon>,
    #[serde(default)]
    class: Option<Class>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    link: Option<String>,
}

/// `POST /api/tasks/calendars` `{ "name", "path" | "link", "icon"? }`, `{ "set": <id>, "icon" | "class" }` or `{ "remove":
/// <id> }`: add a source of this vault, change its symbol, release it to paired devices (`class` `devices`) or not
/// (`private`, what every new one is), or take it away. The answer is the list after the change.
pub(super) async fn calendars_set(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let bad = || {
        error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "the body is { name, path, icon? } or { name, link, icon? } or { set, icon } or { set, class } or { remove }, an icon general, outlook, zoom or google, a class private or devices",
        )
    };
    let Ok(change) = serde_json::from_slice::<Change>(&body) else {
        return bad();
    };
    if change.path.is_some()
        && let Some(refused) = super::local::off(&st)
    {
        return refused;
    }
    let (calendars, vault) = match of_hub(&st) {
        Ok(found) => found,
        Err(response) => return response,
    };
    let done = match change {
        Change {
            remove: Some(id),
            set: None,
            icon: None,
            class: None,
            name: None,
            path: None,
            link: None,
        } => blocking(move || calendars.remove(&vault, &id)).await,
        Change {
            remove: None,
            set: Some(id),
            icon: Some(icon),
            class: None,
            name: None,
            path: None,
            link: None,
        } => blocking(move || calendars.set_icon(&vault, &id, icon)).await,
        Change {
            remove: None,
            set: Some(id),
            icon: None,
            class: Some(class),
            name: None,
            path: None,
            link: None,
        } => blocking(move || calendars.set_class(&vault, &id, class)).await,
        Change {
            remove: None,
            set: None,
            icon,
            class: None,
            name: Some(name),
            path,
            link,
        } => {
            let icon = icon.unwrap_or_default();
            blocking(move || {
                calendars
                    .add(&vault, &name, path.as_deref(), link.as_deref(), icon)
                    .map(|_| ())
            })
            .await
        }
        _ => return bad(),
    };
    match done {
        Ok(Ok(())) => list(&st).await.unwrap_or_else(|r| r),
        Ok(Err(why)) => refused(why),
        Err(response) => response,
    }
}

/// The window of `calendar_events`.
struct Window {
    from: String,
    to: String,
    tz: Option<String>,
    refresh: bool,
}

fn window(query: Option<&str>) -> Result<Window, &'static str> {
    // `tz` holds a `/` the page encodes, so it is decoded by itself; the rest is plain text.
    let mut tz_raw = None;
    let mut rest = Vec::new();
    for pair in query.unwrap_or("").split('&').filter(|p| !p.is_empty()) {
        match pair.split_once('=') {
            Some(("tz", value)) if tz_raw.is_none() => tz_raw = Some(value),
            Some(("tz", _)) => return Err("a query parameter is given twice"),
            _ => rest.push(pair),
        }
    }
    let rest = rest.join("&");
    let params = parse_query(Some(&rest), &["from", "to", "refresh"])?;
    let (Some(from), Some(to)) = (params.get("from"), params.get("to")) else {
        return Err("from and to are needed, days YYYY-MM-DD");
    };
    let (Some(first), Some(last)) = (crate::schedule::day_of(from), crate::schedule::day_of(to))
    else {
        return Err("from and to are days, YYYY-MM-DD");
    };
    let span = first
        .until(last)
        .map_err(|_| "from and to are days, YYYY-MM-DD")?
        .get_days();
    if span < 0 {
        return Err("from is after to");
    }
    if i64::from(span) + 1 > MAX_DAYS {
        return Err("a window holds 400 days at most");
    }
    let tz = match tz_raw {
        Some(raw) => {
            Some(super::checklists::decoded_text(raw, 64).ok_or("tz is the name of a time zone")?)
        }
        None => None,
    };
    // as the engine takes it: `UTC` or `Area/City`, so that a refusal of the engine is about the calendar
    let plain = |t: &str| {
        (t == "UTC" || t.contains('/'))
            && t.len() <= 64
            && t.bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'/' | b'+' | b'-'))
    };
    if tz.as_deref().is_some_and(|t| !plain(t)) {
        return Err("tz is the name of a time zone");
    }
    Ok(Window {
        from: from.clone(),
        to: to.clone(),
        tz,
        refresh: params.get("refresh").is_some_and(|v| v == "1"),
    })
}

/// Whether a failed read says something about the calendar (its text is refused) or only about the engine just now.
fn verdict_of(error: EngineError) -> Verdict {
    match error {
        EngineError::Refused(r)
            if !r.retryable
                && matches!(r.code.as_str(), "invalid_argument" | "payload_too_large") =>
        {
            Verdict::Bad(
                r.message
                    .chars()
                    .filter(|c| !c.is_control())
                    .take(512)
                    .collect(),
            )
        }
        _ => Verdict::Unknown("the engine could not read the calendar".to_owned()),
    }
}

/// What the engine reads out of `text` before `until`, or why not.
async fn read(
    engine: Option<&Arc<dyn Engine>>,
    until: tokio::time::Instant,
    window: &Window,
    text: &str,
) -> Result<serde_json::Value, Verdict> {
    let unreadable = || Verdict::Unknown("the engine could not read the calendar".to_owned());
    let mut request = json!({ "text": text, "from": window.from, "to": window.to });
    if let Some(tz) = &window.tz {
        request["tz"] = json!(tz);
    }
    // The kit's channel to the engine has a limit of its own, on the request as it is written (escapes, and `\uXXXX`
    // for every letter outside ASCII), which is longer than the text.
    let written = appkit_hub::engine::ascii_json(&request)
        .map_err(|_| Verdict::Bad("the calendar cannot be handed to the engine".to_owned()))?;
    if written.len() > MAX_REQUEST_BYTES {
        return Err(Verdict::Bad(format!(
            "the calendar is too long to hand to the engine (the request is limited to {MAX_REQUEST_BYTES} bytes)"
        )));
    }
    let Some(engine) = engine else {
        return Err(Verdict::Unknown("the engine is not there".to_owned()));
    };
    let reply = tokio::time::timeout_at(until, engine.call(Calls::TimeReadIcs, Some(&request)))
        .await
        .map_err(|_| Verdict::Unknown("the calendars take too long to read".to_owned()))?
        .map_err(verdict_of)?;
    serde_json::from_str(&reply.text).map_err(|_| unreadable())
}

/// One source of the answer: its events in the window, or why there are none.
async fn row(
    engine: Option<&Arc<dyn Engine>>,
    until: tokio::time::Instant,
    calendars: &Arc<Calendars>,
    window: &Window,
    mut content: Content,
) -> serde_json::Value {
    let mut doc = None;
    if let Some(text) = content.text.clone() {
        let answer = read(engine, until, window, &text).await;
        if content.candidate {
            let verdict = answer.as_ref().err().cloned().unwrap_or(Verdict::Good);
            content = calendars.judged(content, verdict);
            doc = match answer {
                Ok(doc) => Some(doc),
                // the text before is still there, whether this one is bad or only not judged yet
                Err(_) => match content.text.clone() {
                    Some(before) => read(engine, until, window, &before).await.ok(),
                    None => None,
                },
            };
        } else {
            match answer {
                Ok(found) => doc = Some(found),
                Err(Verdict::Bad(why) | Verdict::Unknown(why)) => content.error = Some(why),
                Err(Verdict::Good) => {}
            }
        }
    }
    json!({
        "id": content.source.id,
        "name": content.source.name,
        "kind": content.source.kind,
        "ok": content.error.is_none(),
        "error": content.error,
        "read_at": content.read_at.map(|at| at.to_string()),
        "blocks": doc.as_ref().map(|d| &d["blocks"]),
        "report": doc.as_ref().map(|d| &d["report"]),
    })
}

/// `GET /api/tasks/calendar_events?from=&to=&tz=&refresh=1`: the events of every source of this vault in the window
/// (`hub.calendar_events`). A source that cannot be read carries `error`, and the events of the text read last when
/// there is one. `refresh=1` asks the links now.
pub(super) async fn calendar_events(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let window = match window(query.as_deref()) {
        Ok(w) => w,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let (calendars, vault) = match of_hub(&st) {
        Ok(found) => found,
        Err(response) => return response,
    };
    let asked = Arc::clone(&calendars);
    let sources = match blocking(move || asked.sources(&vault)).await {
        Ok(Ok(sources)) => sources,
        Ok(Err(why)) => {
            return error_body(StatusCode::INTERNAL_SERVER_ERROR, "not_read", &why);
        }
        Err(response) => return response,
    };
    let until = tokio::time::Instant::now() + EVENTS_TIME;
    let rt = st.rt();
    let mut rows = Vec::with_capacity(sources.len());
    for content in calendars.contents(sources, window.refresh).await {
        rows.push(row(rt.engine.as_ref(), until, &calendars, &window, content).await);
    }
    let doc = json!({
        "kind": "hub.calendar_events",
        "from": window.from,
        "to": window.to,
        "sources": rows,
    });
    json_response(StatusCode::OK, doc.to_string(), None)
}

/// The window of `calendar_released`: at most [`RELEASED_DAYS`] days, none before yesterday or past the days ahead (the
/// day of the phone may be another one than that of this PC), and no word on asking the links again.
fn released_window(query: Option<&str>, today: jiff::civil::Date) -> Result<Window, &'static str> {
    const ONLY: &str = "a device reads the days from today on, 14 at most";
    let window = window(query)?;
    if window.refresh {
        return Err("a device does not ask the links again");
    }
    let day = |text: &str| crate::schedule::day_of(text).ok_or(ONLY);
    let days = |n: i64| jiff::Span::new().days(n);
    let (from, to) = (day(&window.from)?, day(&window.to)?);
    let first = today.checked_sub(days(1)).map_err(|_| ONLY)?;
    let last = today.checked_add(days(RELEASED_DAYS)).map_err(|_| ONLY)?;
    let end = from
        .checked_add(days(RELEASED_DAYS - 1))
        .map_err(|_| ONLY)?;
    if from < first || to > last || to > end {
        return Err(ONLY);
    }
    Ok(window)
}

/// What a device is told of an event. Nothing else the engine reads out of the calendar or may read one day (tags, a
/// reason, a description, people).
const RELEASED_FIELDS: [&str; 6] = ["key", "date", "all_day", "start", "end", "title"];

/// One source as a device gets it, from its row on the page: the name, whether it could be read, and its events. Not why
/// it could not (the words may name a file or a host), nor whether it is a file or a link.
fn released_row(row: &serde_json::Value) -> serde_json::Value {
    let events: Vec<serde_json::Value> = row["blocks"]["entries"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(serde_json::Value::as_object)
        .map(|block| {
            let mut event: serde_json::Map<String, serde_json::Value> = RELEASED_FIELDS
                .iter()
                .filter_map(|name| Some(((*name).to_owned(), block.get(*name)?.clone())))
                .collect();
            if let Some(link) = block
                .get("link")
                .and_then(|l| l.as_str())
                .and_then(web_link)
            {
                event.insert("link".to_owned(), json!(link));
            }
            serde_json::Value::Object(event)
        })
        .collect();
    json!({
        "id": row["id"],
        "name": row["name"],
        "ok": row["ok"],
        "read_at": row["read_at"],
        "events": events,
    })
}

/// An `https` address without a user or a password in it, else nothing.
fn web_link(text: &str) -> Option<String> {
    let url = reqwest::Url::parse(text).ok()?;
    (url.scheme() == "https" && url.username().is_empty() && url.password().is_none())
        .then(|| url.to_string())
}

/// The released ones of the sources of `vault` now. Blocking.
fn released(calendars: &Calendars, vault: &str) -> Result<Vec<Source>, String> {
    let mut sources = calendars.sources(vault)?;
    sources.retain(|s| s.class == Class::Devices);
    Ok(sources)
}

/// `GET /api/tasks/calendar_released?from=&to=&tz=`: the events of the sources the person released to paired devices, in
/// a window of the next days (`hub.calendar_released`), cut to when, title and link (`released_row`). Only the released
/// sources are read at all, and one that was taken back while they were read is left out. For a paired phone; the page of
/// the PC reads `calendar_events`, and is given the same cut here.
pub(super) async fn calendar_released(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    let window = match released_window(query.as_deref(), jiff::Zoned::now().date()) {
        Ok(w) => w,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let (calendars, vault) = match of_hub(&st) {
        Ok(found) => found,
        Err(response) => return response,
    };
    let ask = || {
        let (calendars, vault) = (Arc::clone(&calendars), vault.clone());
        async move {
            match blocking(move || released(&calendars, &vault)).await {
                Ok(Ok(sources)) => Ok(sources),
                // the reason names a file of this PC
                Ok(Err(_)) => Err(error_body(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "not_read",
                    "the calendar sources cannot be read",
                )),
                Err(response) => Err(response),
            }
        }
    };
    let sources = match ask().await {
        Ok(sources) => sources,
        Err(response) => return response,
    };
    let until = tokio::time::Instant::now() + EVENTS_TIME;
    let rt = st.rt();
    let mut rows = Vec::with_capacity(sources.len());
    for content in calendars.contents(sources, false).await {
        rows.push(row(rt.engine.as_ref(), until, &calendars, &window, content).await);
    }
    let still = match ask().await {
        Ok(sources) => sources,
        Err(response) => return response,
    };
    let rows: Vec<serde_json::Value> = rows
        .iter()
        .filter(|row| still.iter().any(|s| row["id"] == s.id.as_str()))
        .map(released_row)
        .collect();
    let doc = json!({
        "kind": "hub.calendar_released",
        "from": window.from,
        "to": window.to,
        "sources": rows,
    });
    json_response(StatusCode::OK, doc.to_string(), None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_names_two_days_in_order_and_a_plain_time_zone() {
        let ok = window(Some(
            "from=2026-03-01&to=2026-03-31&tz=Europe%2FBerlin&refresh=1",
        ))
        .unwrap();
        assert_eq!(ok.tz.as_deref(), Some("Europe/Berlin"));
        assert!(ok.refresh);
        for bad in [
            "from=2026-03-01",
            "from=2026-03-02&to=2026-03-01",
            "from=2025-01-01&to=2026-06-01",
            "from=2026-03-01&to=2026-03-02&tz=a%20b",
            "from=2026-03-01&to=2026-03-02&url=x",
            "from=2026-03-01&to=2026-03-02&tz=Berlin",
        ] {
            assert!(window(Some(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_device_asks_for_the_next_days_only() {
        let today = jiff::civil::date(2026, 12, 28);
        let ask = |q: &str| released_window(Some(q), today);
        for good in [
            "from=2026-12-28&to=2026-12-28",
            // the phone lives in another time zone
            "from=2026-12-27&to=2027-01-09",
            "from=2026-12-29&to=2027-01-11&tz=Europe%2FBerlin",
        ] {
            assert!(ask(good).is_ok(), "{good}");
        }
        for bad in [
            "",
            "from=2026-12-26&to=2026-12-28",
            "from=2026-12-28&to=2027-01-11",
            "from=2027-01-11&to=2027-01-12",
            "from=2026-12-28&to=2026-12-28&refresh=1",
            "from=2026-12-28&to=2026-12-28&source=x",
        ] {
            assert!(ask(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_device_is_told_when_the_title_and_a_web_link_and_no_more() {
        let block = |link: &str| {
            json!({ "key": "k", "date": "2026-12-28", "all_day": false, "start": "09:00", "end": "10:00", "title": "Dentist",
                "link": link, "tags": ["SECRET"], "reason": "SECRET", "description": "SECRET", "attendees": ["SECRET"] })
        };
        let row = json!({ "id": "a", "name": "Own", "kind": "file", "ok": false, "error": "C:/SECRET.ics is gone",
            "read_at": "2026-12-28T08:00:00Z", "report": { "messages": ["SECRET"] },
            "blocks": { "entries": [block("https://meet.example.com/a"), block("http://example.com/SECRET"), block("https://u:SECRET@example.com/")] } });
        let told = released_row(&row);
        assert!(!told.to_string().contains("SECRET"), "{told}");
        assert_eq!(
            told["events"][0],
            json!({ "key": "k", "date": "2026-12-28", "all_day": false, "start": "09:00", "end": "10:00", "title": "Dentist",
                "link": "https://meet.example.com/a" })
        );
        assert!(told["events"][1].get("link").is_none() && told["events"][2].get("link").is_none());
        assert!(told.get("kind").is_none() && told.get("error").is_none());
        assert_eq!(
            released_row(&json!({ "id": "a", "blocks": null }))["events"],
            json!([])
        );
    }

    /// Reads every text into its own words, except the ones it was told to fail or hang on.
    struct Reader;

    impl Engine for Reader {
        fn call<'a>(
            &'a self,
            _method: Method,
            params: Option<&'a serde_json::Value>,
        ) -> crate::engine::CallFuture<'a> {
            let text = params.unwrap()["text"].as_str().unwrap().to_owned();
            Box::pin(async move {
                match text.as_str() {
                    "busy" => Err(EngineError::Busy),
                    "hangs" => std::future::pending().await,
                    _ => Ok(crate::engine::Reply {
                        kind: "tasks.time_ics".to_owned(),
                        text: json!({ "blocks": text, "report": {} }).to_string(),
                    }),
                }
            })
        }
    }

    struct NoNet;

    impl crate::calendars::Fetch for NoNet {
        fn get<'a>(
            &'a self,
            _url: &'a reqwest::Url,
            _tags: &'a crate::calendars::Tags,
        ) -> appkit_hub::BoxFuture<'a, Result<crate::calendars::Fetched, String>> {
            Box::pin(async { Err("no network".to_owned()) })
        }
    }

    #[tokio::test]
    async fn a_text_the_engine_did_not_judge_leaves_the_events_before() {
        let dir = hub_testkit::scratch::Scratch::new("cal-row");
        let calendars = Arc::new(Calendars::new(
            Arc::new(crate::calendars::SettingsFile::new(
                dir.path().to_path_buf(),
                Arc::default(),
            )),
            None,
            Arc::new(NoNet),
        ));
        let path = dir.path().join("own.ics");
        std::fs::write(&path, "first").unwrap();
        let (adding, name) = (Arc::clone(&calendars), path.to_str().unwrap().to_owned());
        let source = tokio::task::spawn_blocking(move || {
            adding
                .add("E:/vault", "Own", Some(&name), None, Icon::General)
                .unwrap()
        })
        .await
        .unwrap();
        let window = window(Some("from=2026-03-01&to=2026-03-02")).unwrap();
        let engine: Arc<dyn Engine> = Arc::new(Reader);
        let ask = |ms: u64| {
            let (engine, calendars, source) = (&engine, &calendars, source.clone());
            let window = &window;
            async move {
                let content = calendars.content(source, true).await;
                let until = tokio::time::Instant::now() + Duration::from_millis(ms);
                row(Some(engine), until, calendars, window, content).await
            }
        };
        let good = ask(5000).await;
        assert_eq!(
            (&good["ok"], &good["blocks"]),
            (&json!(true), &json!("first"))
        );

        std::fs::write(&path, "busy").unwrap();
        let busy = ask(5000).await;
        assert_eq!(
            (&busy["ok"], &busy["blocks"]),
            (&json!(false), &json!("first"))
        );

        // an engine that hangs ends with the time of the route, not with the engine's own
        std::fs::write(&path, "hangs").unwrap();
        let hung = tokio::time::timeout(Duration::from_secs(10), ask(100))
            .await
            .expect("the time of the route ends the read");
        assert!(
            hung["error"].as_str().unwrap().contains("too long"),
            "{hung}"
        );
    }

    #[test]
    fn the_route_has_time_for_a_slow_link_and_the_engine_behind_it() {
        let limit = super::super::routes::guard_rules()
            .long_limit(&crate::IDENTITY.route("calendar_events"));
        assert_eq!(limit, Some(ROUTE_TIME));
        let released = super::super::routes::guard_rules()
            .long_limit(&crate::IDENTITY.route("calendar_released"));
        assert_eq!(released, Some(ROUTE_TIME));
        assert!(ROUTE_TIME > EVENTS_TIME);
        assert!(EVENTS_TIME > crate::calendars::FETCH_TIMEOUT + Duration::from_secs(10));
    }

    #[test]
    fn only_a_refusal_of_the_text_is_a_verdict_on_it() {
        let refusal = |code: &str, retryable| {
            EngineError::Refused(crate::engine::EngineRefusal {
                code: code.to_owned(),
                message: "no calendar".to_owned(),
                retryable,
                text: String::new(),
            })
        };
        for code in ["invalid_argument", "payload_too_large"] {
            assert_eq!(
                verdict_of(refusal(code, false)),
                Verdict::Bad("no calendar".to_owned())
            );
        }
        for error in [
            refusal("internal", false),
            refusal("invalid_argument", true),
            EngineError::Busy,
            EngineError::Timeout,
            EngineError::Spawn("gone".to_owned()),
        ] {
            assert!(matches!(verdict_of(error), Verdict::Unknown(_)));
        }
    }
}
