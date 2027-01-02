//! The data routes: each is under `/api/`, so the guard asked for a session before a handler runs.

use super::*;

// ── data routes ─────────────────────────────────────────────────────────────
//
// Each of these is under `/api/`, so the guard has asked for a session
// before the handler runs. The documents of the engine are passed on as the
// engine wrote them; the hub adds only the class of an area (`hub.areas`).

pub(super) async fn snapshot(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
    headers: HeaderMap,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let rt = st.rt();
    if !rt.store.has_engine() {
        return engine_unavailable(&st);
    }
    let cached = match rt.store.current().await {
        Ok(c) => c,
        Err(error) => return scan_failure(&st, error),
    };
    // A phone gets the released areas only (MOB-02), cut each time (the classes may have changed): no ETag, the PC's
    // would name the whole vault.
    if is_device(caller.as_deref()) {
        return match serde_json::from_slice::<serde_json::Value>(&cached.text) {
            Ok(doc) => json_response(
                StatusCode::OK,
                device_cut::snapshot(&rt.classes, &doc).to_string(),
                None,
            ),
            Err(_) => engine_failed(),
        };
    }
    if let Some(etag) = &cached.etag {
        let seen = single(&headers, &header::IF_NONE_MATCH).ok().flatten();
        if seen.is_some_and(|h| etag_matches(&h, etag)) {
            return not_modified(etag);
        }
    }
    json_response(StatusCode::OK, cached.text.clone(), cached.etag.as_deref())
}

/// `GET /api/tasks/device`: the level this device has now (`read`, `create`, `change`, `trigger`), read at each call
/// (the PC may change it at any time, `tasks-hub devices level`). The phone page offers only what it allows; the hub
/// still judges every request (`device_refusal`, the guard). A session of the PC is no device: `403 device_required`.
pub(super) async fn device(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let Some(Caller::Device(id)) = caller.as_deref() else {
        return error_body(
            StatusCode::FORBIDDEN,
            "device_required",
            "only a paired device has a level",
        );
    };
    // The guard let the session through a moment ago; a device revoked since has no level.
    match st.devices.as_ref().and_then(|d| d.level_of(id)) {
        Some(level) => json_response(
            StatusCode::OK,
            json!({
                "kind": "tasks.device", "schema": 1, "level": level.word(),
                "brief": super::phone_view::brief_for_this_phone(&st),
            })
            .to_string(),
            None,
        ),
        None => error_body(StatusCode::UNAUTHORIZED, "unauthorized", "session required"),
    }
}

/// `<area>/<slug>`: two plain names. The engine says whether the task is
/// there; this only keeps anything else from ever reaching it.
pub(super) fn valid_task_id(id: &str) -> bool {
    let Some((area, slug)) = id.split_once('/') else {
        return false;
    };
    let plain = |t: &str| {
        t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    };
    crate::config::valid_area_name(area).is_ok()
        && plain(area)
        && !slug.is_empty()
        && slug.len() <= 128
        && !slug.starts_with('.')
        && plain(slug)
}

/// A date as the day files name it: `YYYY-MM-DD`, ten characters, digits but for the two dashes.
fn valid_iso_date(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, &c)| {
            if i == 4 || i == 7 {
                c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
}

/// `<area>/<YYYY-MM-DD>#<n>` (a calendar entry) or `<area>/STUDY/<YYYY-MM-DD>#<n>` (a private study entry): the place
/// `#<n>` of an entry in its day file. The engine says whether the entry is there and binds the attachment to the
/// entry's stable key (`aid`), not to `#<n>`; this only keeps anything else from ever reaching it.
pub(super) fn valid_time_entry_id(id: &str) -> bool {
    let Some((head, n)) = id.rsplit_once('#') else {
        return false;
    };
    if n.is_empty() || n.len() > 6 || !n.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    valid_time_day_id(head)
}

/// `<area>/<YYYY-MM-DD>` (a day of the calendar) or `<area>/STUDY/<YYYY-MM-DD>` (one of the private study time).
pub(super) fn valid_time_day_id(id: &str) -> bool {
    let Some((area, rest)) = id.split_once('/') else {
        return false;
    };
    let date = rest.strip_prefix("STUDY/").unwrap_or(rest);
    let plain = |t: &str| {
        t.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    };
    crate::config::valid_area_name(area).is_ok() && plain(area) && valid_iso_date(date)
}

pub(super) async fn task(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    let rt = st.rt();
    if device {
        // A phone asks for open tasks only: the finished ones it reads cut, page by page (`device_finished`).
        let asked = parse_query(query.as_deref(), &["id", "finished"]).ok();
        if asked.as_ref().is_some_and(|p| p.contains_key("finished")) {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_query",
                "finished is not for a phone",
            );
        }
        // Not even asked for a task a phone may not see: the engine's answer would tell whether it is there.
        if asked
            .and_then(|p| p.get("id").cloned())
            .is_some_and(|id| !device_cut::released_id(&rt.classes, &id))
        {
            return not_found();
        }
    }
    match task_document(&st, query.as_deref()).await {
        Ok(text) if device => {
            let whole = serde_json::from_str::<serde_json::Value>(&text).unwrap_or_default();
            let mut cut = device_cut::task(&rt.classes, &whole, &device_plans(&st));
            if let Some(cut) = &mut cut {
                self::linked::add(&st, "task", &whole, cut).await;
            }
            match cut {
                Some(doc) => json_response(StatusCode::OK, doc.to_string(), None),
                None => not_found(),
            }
        }
        Ok(text) => json_response(StatusCode::OK, text, None),
        Err(response) => response,
    }
}

/// The document of `task?id=` (with `finished=1` the finished task of the id, read from its area's Backlog, capability
/// `task_finished`), from the details the hub holds or from the engine; `Err`: the answer to send.
// The error is the answer to send, as with `ask`: a response is large, and rare.
#[allow(clippy::result_large_err)]
pub(super) async fn task_document(st: &Shared, query: Option<&str>) -> Result<String, Response> {
    let query = query.map(str::to_owned);
    let params = match parse_query(query.as_deref(), &["id", "finished"]) {
        Ok(p) => p,
        Err(why) => return Err(error_body(StatusCode::BAD_REQUEST, "bad_query", why)),
    };
    let finished = match params.get("finished").map(String::as_str) {
        None => false,
        Some("1") => true,
        Some(_) => {
            return Err(error_body(
                StatusCode::BAD_REQUEST,
                "bad_query",
                "finished is 1 or absent",
            ))
        }
    };
    let Some(id) = params.get("id").filter(|id| valid_task_id(id)) else {
        return Err(error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        ));
    };
    if finished {
        // Held apart from the open task of the same id (a key with a space is no task id), and for the count of changes
        // of the finished tasks as well: a change of a Backlog alone (a CI state set there) leaves the snapshot as it
        // was, as `held_finished` holds the pages of a phone.
        let seen = st
            .rt()
            .finished_seen
            .load(std::sync::atomic::Ordering::Relaxed);
        let key = format!("finished {seen} {id}");
        let question = json!({ "id": id, "finished": true });
        return ask_held(st, false, &key, Calls::Task, Some(&question)).await;
    }
    // Held for the state of the snapshot the hub holds: the document names its own `rev`, which is not the snapshot's
    // (it is made over the task and what it touches), so the state is the one of the held snapshot.
    ask_held(st, false, id, Calls::Task, Some(&json!({ "id": id }))).await
}

/// Does a paired device ask (not the PC)? A request the guard named no caller for is one: every route that answers a
/// device sits behind a session, so `None` is not expected, and the narrower answer is the safe one (fail closed).
pub(super) fn is_device(caller: Option<&Caller>) -> bool {
    !matches!(caller, Some(Caller::Pc))
}

/// The areas a phone may know: the areas of the vault (the answer of `areas` the hub holds, as the route `areas` gives
/// it) that are released; none when the engine cannot tell them (fail closed).
pub(super) async fn device_areas(st: &Shared) -> Vec<String> {
    let Ok(text) = ask_held(st, false, AREAS_KEY, Calls::Areas, None).await else {
        return Vec::new();
    };
    let classes = Arc::clone(&st.rt().classes);
    serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .map(|doc| {
            doc["areas"]
                .as_array()
                .map_or(&[][..], Vec::as_slice)
                .iter()
                .filter_map(|a| a["name"].as_str())
                .filter(|name| device_cut::released(&classes, name))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_default()
}

/// The ids of the plans and projects a phone may know, from the snapshot the hub holds.
pub(super) fn device_plans(st: &Shared) -> Vec<String> {
    let rt = st.rt();
    rt.store
        .latest()
        .and_then(|c| serde_json::from_slice::<serde_json::Value>(&c.text).ok())
        .map(|snap| device_cut::released_plans(&rt.classes, &snap))
        .unwrap_or_default()
}

/// What a write answers a phone: `tasks.result` cut (`device_cut::result`), with the plans it may know.
pub(super) fn device_result(st: &Shared, text: &str, plans: &[String]) -> Response {
    device_result_in(st, text, plans, &[])
}

/// `device_result` for a request that wrote to the lists `lists` (judged released, `checklists::device_list_refusal`).
pub(super) fn device_result_in(
    st: &Shared,
    text: &str,
    plans: &[String],
    lists: &[String],
) -> Response {
    match serde_json::from_str::<serde_json::Value>(text) {
        Ok(doc) => json_response(
            StatusCode::OK,
            device_cut::result_in(&st.rt().classes, &doc, plans, lists).to_string(),
            None,
        ),
        Err(_) => engine_failed(),
    }
}

/// What a phone is told of a task it may not see, or that is not there: the same.
pub(super) fn not_found() -> Response {
    error_body(StatusCode::NOT_FOUND, "not_found", "no such task")
}

fn engine_failed() -> Response {
    error_body(
        StatusCode::BAD_GATEWAY,
        "engine_failed",
        "the engine could not answer",
    )
}

pub(super) async fn next(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let params = match parse_query(query.as_deref(), &["n", "actor", "area", "not_category"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let mut request = serde_json::Map::new();
    if let Some(words) = params.get("not_category") {
        match not_category(words) {
            Some(list) => {
                request.insert("not_category".to_owned(), json!(list));
            }
            None => {
                return error_body(
                    StatusCode::BAD_REQUEST,
                    "bad_query",
                    "not_category is words of small letters, joined by dots",
                )
            }
        }
    }
    let mut asked_n = None;
    if let Some(n) = params.get("n") {
        match n.parse::<u8>() {
            Ok(n) if n <= 10 => {
                request.insert("n".to_owned(), json!(n));
                asked_n = Some(n);
            }
            _ => return error_body(StatusCode::BAD_REQUEST, "bad_query", "n is 0 to 10"),
        }
    }
    if let Some(actor) = params.get("actor") {
        request.insert("actor".to_owned(), json!(actor));
    }
    if let Some(area) = params.get("area") {
        if crate::config::valid_area_name(area).is_err() {
            return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
        }
        request.insert("area".to_owned(), json!(area));
    }
    // A phone asks only for an area it may see.
    if is_device(caller.as_deref())
        && params
            .get("area")
            .is_some_and(|area| !device_cut::released(&st.rt().classes, area))
    {
        return not_found();
    }
    if is_device(caller.as_deref()) {
        return device_next(&st, request, asked_n).await;
    }
    let request = serde_json::Value::Object(request);
    match ask_held_for(
        &st,
        false,
        &next_key(&request),
        NEXT_TTL,
        Calls::Next,
        Some(&request),
    )
    .await
    {
        Ok(text) => json_response(StatusCode::OK, text, None),
        Err(response) => response,
    }
}

/// The most categories `not_category` of `next` names (the engine knows eleven).
const NOT_CATEGORY_MAX: usize = 16;

/// `not_category` of `next` (`learning`, `learning.docs`) as the list the engine takes (capability
/// `next_not_category`), or `None` when it is not plain words: which words are categories is the engine's to say.
fn not_category(words: &str) -> Option<Vec<&str>> {
    let list: Vec<&str> = words.split('.').collect();
    let plain =
        |w: &&str| !w.is_empty() && w.len() <= 32 && w.bytes().all(|b| b.is_ascii_lowercase());
    (list.len() <= NOT_CATEGORY_MAX && list.iter().all(plain)).then_some(list)
}

/// How many alternatives the engine proposes when it is not told (`tasks.next`).
const NEXT_DEFAULT_N: usize = 2;
/// The most alternatives the engine proposes (`tasks.next`).
const NEXT_MAX_N: u8 = 10;

/// `next` for a phone. The engine picks over the whole vault, and what it picks in an area the phone may not see is cut
/// away: so it is asked for the most, and when the cut holds fewer than asked, each released area is asked in turn
/// (in the order of the snapshot) until there are enough. The pick of the vault leads; the cut is shortened to what was
/// asked.
async fn device_next(
    st: &Shared,
    mut request: serde_json::Map<String, serde_json::Value>,
    asked_n: Option<u8>,
) -> Response {
    let wanted = 1 + asked_n.map_or(NEXT_DEFAULT_N, usize::from);
    let scoped = request.contains_key("area");
    request.insert("n".to_owned(), json!(NEXT_MAX_N));
    let rt = st.rt();
    let asked = json!(request);
    let mut cut = match ask_held_for(
        st,
        true,
        &next_key(&asked),
        NEXT_TTL,
        Calls::Next,
        Some(&asked),
    )
    .await
    {
        Ok(text) => match serde_json::from_str::<serde_json::Value>(&text) {
            Ok(doc) => device_cut::next(&rt.classes, &doc),
            Err(_) => return engine_failed(),
        },
        Err(response) => return response,
    };
    let mut picks = device_cut::next_picks(&cut);
    if picks.len() < wanted && !scoped {
        let areas: Vec<String> = rt
            .store
            .latest()
            .and_then(|c| serde_json::from_slice::<serde_json::Value>(&c.text).ok())
            .map(|snap| {
                snap["areas"]
                    .as_array()
                    .map_or(&[][..], Vec::as_slice)
                    .iter()
                    .filter_map(|a| a["name"].as_str())
                    .filter(|name| device_cut::released(&rt.classes, name))
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        for area in areas {
            if picks.len() >= wanted {
                break;
            }
            request.insert("area".to_owned(), json!(area));
            let Ok(reply) = ask_as(st, true, Calls::Next, Some(&json!(request))).await else {
                continue;
            };
            let Ok(doc) = serde_json::from_str::<serde_json::Value>(&reply.text) else {
                continue;
            };
            for pick in device_cut::next_picks(&device_cut::next(&rt.classes, &doc)) {
                if !picks.iter().any(|p| p["id"] == pick["id"]) {
                    picks.push(pick);
                }
            }
        }
    }
    picks.truncate(wanted);
    device_cut::set_picks(&mut cut, picks);
    json_response(StatusCode::OK, cut.to_string(), None)
}

/// `GET /api/tasks/about`: what this build is and which engine it runs (versions and commits, the
/// platform, the pins of `engine.lock`), for the Info dialog and a bug report (APP-09). Nothing in
/// it names a path, a vault or a person (ENG-06). Without an engine, or with one that does not
/// answer, the part of the app is still told: that is when a report is needed most.
pub(super) async fn about(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let rt = st.rt();
    // An engine that is there but does not answer is told apart from no engine: the report says which.
    let mut problem: Option<&'static str> = None;
    let mut marker = None;
    let engine = match &rt.engine {
        None => None,
        Some(engine) => match engine.call(Calls::Hello, None).await {
            Ok(reply) => match serde_json::from_str::<serde_json::Value>(&reply.text) {
                Ok(doc) => {
                    marker = crate::marker::Marker::of_hello(&doc);
                    Some(doc["engine"].clone())
                }
                Err(_) => {
                    problem = Some("engine_failed");
                    None
                }
            },
            Err(error) => {
                problem = Some(about_problem(&error));
                None
            }
        },
    };
    let body = crate::about::document(engine.as_ref(), problem, marker.as_ref());
    json_response(StatusCode::OK, body.to_string(), None)
}

/// A short, fixed word for why the engine did not answer `hello` (no text of the engine, no path).
fn about_problem(error: &EngineError) -> &'static str {
    match error {
        EngineError::Refused(_) => "engine_refused",
        EngineError::BadRequest(_) => "bad_request",
        EngineError::Busy => "engine_busy",
        EngineError::Timeout => "engine_timeout",
        EngineError::Spawn(_) => "engine_spawn",
        EngineError::Process(_) | EngineError::Failed { .. } | EngineError::OutcomeUnknown(_) => {
            "engine_failed"
        }
        EngineError::Protocol(_) => "engine_protocol",
    }
}

/// The areas, each with the class it is shown with. An area the file does
/// not name is `unclassified`; so the list tells a person what still needs
/// a decision.
pub(super) async fn areas(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let text = match ask_held(&st, false, AREAS_KEY, Calls::Areas, None).await {
        Ok(text) => text,
        Err(response) => return response,
    };
    let Ok(doc) = serde_json::from_str::<serde_json::Value>(&text) else {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine could not answer",
        );
    };
    let mut out = Vec::new();
    let mut unclassified = Vec::new();
    let mut private = Vec::new();
    let classes = Arc::clone(&st.rt().classes);
    for area in doc["areas"].as_array().map_or(&[][..], Vec::as_slice) {
        let Some(name) = area["name"].as_str() else {
            continue;
        };
        let shown = classes.shown(name);
        // A phone is told only of the released areas, not even the names of the others (MOB-02).
        if device && !matches!(shown, Shown::Public | Shown::Internal) {
            continue;
        }
        match shown {
            Shown::Unclassified => unclassified.push(name.to_owned()),
            Shown::Private => private.push(name.to_owned()),
            Shown::Public | Shown::Internal => {}
        }
        let mut entry = area.clone();
        entry["data_class"] = json!(shown);
        out.push(entry);
    }
    let body = json!({
        "schema": 1,
        "kind": "hub.areas",
        "areas": out,
        "unclassified": unclassified,
        "private": private,
    });
    json_response(StatusCode::OK, body.to_string(), None)
}

fn snippet_json(snippet: &search::Snippet) -> serde_json::Value {
    json!({
        "text": snippet.text,
        "marks": snippet.marks,
        "more_before": snippet.more_before,
        "more_after": snippet.more_after,
    })
}

/// The meetings of a search, as `search_route` answers them: like the tasks, each with the title and the day.
fn meetings_json(found: &crate::meeting_search::Found) -> serde_json::Value {
    let (status, partial) = match found.status {
        search::Status::Ready { partial, .. } => ("ready", partial),
        search::Status::Building => ("building", false),
        search::Status::Failed => ("failed", false),
    };
    let hits: Vec<serde_json::Value> = found
        .outcome
        .iter()
        .flat_map(|o| &o.hits)
        .map(|h| {
            let head = found.heads.get(&h.id).cloned().unwrap_or_default();
            let mut hit = json!({
                "id": h.id,
                "title": head.title,
                "score": h.score,
                "snippet": snippet_json(&h.snippet),
            });
            if let Some(date) = head.date {
                hit["date"] = json!(date);
            }
            hit
        })
        .collect();
    json!({
        "status": status,
        "partial": partial,
        "total": found.outcome.as_ref().map_or(0, |o| o.total),
        "hits": hits,
    })
}

/// `GET /api/tasks/search?q=<escaped text>&limit=<1..50>`: the tasks whose
/// text holds every word of the query, best first, each with a piece of the
/// text around the match (marks in UTF-16 units). The text comes from the
/// index the hub keeps; while there is none, `status` says so. `meetings` are the
/// meetings that hold it, in their text or their transcript (with an engine that
/// hands over their text).
pub(super) async fn search_route(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    let rt = st.rt();
    let Some(index) = &rt.search else {
        return engine_unavailable(&st);
    };
    let (text, limit) = match search::parse_request(query.as_deref()) {
        Ok(parsed) => parsed,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let query = match search::Query::parse(&text) {
        Ok(q) => q,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let (status, tasks, partial, outcome) = match index.status() {
        search::Status::Ready { items, partial } => {
            ("ready", items, partial, index.search(&query, limit))
        }
        search::Status::Building => ("building", 0, false, None),
        search::Status::Failed => ("failed", 0, false, None),
    };
    let hits: Vec<serde_json::Value> = outcome
        .as_ref()
        .map(|o| {
            o.hits
                .iter()
                .map(|h| {
                    json!({
                        "id": h.id,
                        "score": h.score,
                        "snippet": snippet_json(&h.snippet),
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let mut body = json!({
        "schema": 1,
        "kind": "hub.search",
        "status": status,
        "indexed": tasks,
        "partial": partial,
        "total": outcome.as_ref().map_or(0, |o| o.total),
        "hits": hits,
    });
    if let Some(meetings) = &rt.meeting_search {
        let rev = rt.store.latest().and_then(|c| c.rev.clone());
        body["meetings"] = meetings_json(&meetings.search(rev, &query, limit).await);
    }
    json_response(StatusCode::OK, body.to_string(), None)
}

/// The operations the page may ask for. `move_area` asked as a dry run is the
/// report of what the move would break; without it the engine moves the task. A dry
/// run of `plan_new` names the plan without making it. `tick_step`, `add_steps`, `answer`, `append_note` and `set_body` change the text of one open task
/// (a step, the answer to a question, a line of the notes, the text); the engine checks the version and the text. `view_save` and `view_delete` make,
/// replace and delete a saved view (a small file of the vault, not a task); the engine checks the view and its version.
/// `attach` makes the image on the clipboard of this machine, or its newest screenshot, an asset of a task: the request
/// names no path (the folders are the hub's settings, `attach_dirs`, added by `with_attach_dirs`), and the answer holds
/// the path below the task and its link, never the image. `project_new`, `plan_set` and `project_set` make a project file
/// and change the frontmatter of an open plan or project file (the project level); the engine judges the relation.
/// `plan_close` and `project_close` finish a plan or a project by hand; the engine refuses while something holds it open.
pub(super) const OPS_ALLOWED: [&str; 69] = [
    "set",
    "new",
    "reorder",
    "done",
    "move_area",
    "plan_new",
    "project_new",
    "plan_set",
    "project_set",
    "plan_close",
    "project_close",
    "tick_step",
    "answer",
    "add_steps",
    "append_note",
    "reopen",
    "set_body",
    "set_section",
    "view_save",
    "view_delete",
    "attach",
    // the meetings (capability `meeting_ops`); not for devices. `board_save` is not here: its `upload` is a file of the
    // hub's folder, which a request of `ops` does not name; the page saves a board through `board` (`server/boards.rs`).
    "meeting_new",
    "meeting_set",
    "meeting_close",
    "meeting_capture",
    "meeting_attend",
    "meeting_followups",
    // the contacts (capabilities `contacts`, `contact`); a phone does them only where their data is released (`device_refusal`)
    "contact_new",
    "contact_set",
    "contact_delete",
    // a vCard or CSV text the person picked made into contacts (capability `contacts_import`); a dry run is the preview,
    // a duplicate is reported and never overwritten. Not for devices.
    "contacts_import",
    // the calendar entries that are no meetings (capability `time_ops`): one added, changed, removed, begun by a
    // log line, and the entries of a time-blocks/1 document of another program by key; a dry run is the preview. Not for
    // devices.
    "time_add",
    "time_set",
    "time_remove",
    "time_log",
    "time_import",
    // a file taken off a calendar or study entry (capability `time_detach`); attaching one goes through `upload`
    // (`server/upload.rs`), which supplies the file, as a task's attachment does.
    "time_detach",
    // their types and categories of the vault itself (`time-types.json`, capability `time_types_edit`); a dry run says which
    // entries count otherwise afterwards. Not for devices.
    "time_type_set",
    "time_type_remove",
    "time_category_set",
    "time_category_remove",
    // the checklists (capability `checklists`): lists and their entries; a phone writes an entry (`entry_add`, `entry_set`)
    // only to a list of a released class (`checklists::device_list_refusal`), nothing else of them. The attachments of
    // an entry go through `upload` and `board` as those of a task.
    "checklist_new",
    "checklist_set",
    "checklist_delete",
    "entry_add",
    "entry_set",
    "entry_delete",
    "entry_move",
    "entry_relist",
    "entry_promote",
    // a point of an entry's text made an entry below it and back (capability `entry_children`)
    "entry_from_item",
    "entry_to_item",
    // the learning paths (capabilities `node_set`, `promote`, `path_reward`, `path_levels`): the state (and XP) of a
    // point, a point made a task and taken back, a reward of a level granted, the levels written; not for devices
    "node_set",
    "promote",
    "unpromote",
    "path_reward",
    "path_levels",
    // questions of the self check of a path added or taken out (capability `path_questions`)
    "path_questions",
    // a question of a self check answered, known or not (capability `learn_questions`); a phone too (`device_question`)
    "question_answer",
    // a decision of a session answered (capability `decisions`); not for devices
    "decision_answer",
    // the XP of several points and the rewards of the levels of a path in one write (capability `path_xp`)
    "path_xp",
    // the head of a learning path (capability `path_set`): title, status, project, areas, links, icon, cover, tags
    "path_set",
    // a whole learning path made of the text of a draft (capability `path_from_draft`): checked as `check` checks a path and
    // written only when nothing is wrong; a dry run is the probe. Not for devices (`device_op_level` knows none).
    "path_from_draft",
    // the milestones (capabilities `milestone_new`, `milestone_set`): one made, its head and members changed, reached by
    // hand. A member may be of any area, so not for devices.
    "milestone_new",
    "milestone_set",
    // no task changes: the engine writes down the figures of today in its series (`tasks.history`); not for devices
    "history_record",
    // a reservation of an open task under a name (capability `claims`): the engine writes it into `.claims/` of the vault,
    // never into the task file, and refuses a valid claim of somebody else (`conflict` with the holder). Not for devices.
    "claim",
    "release",
    "chapters_set",
];
/// The fields of a request of `ops` (the engine checks the rest, strictly).
pub(super) const OPS_FIELDS: [&str; 4] = ["schema", "client_op_id", "dry_run", "ops"];
/// The most operations in one request (the engine's limit).
pub(super) const OPS_MAX: usize = 100;

/// The form and the size of a request of `ops`, before an engine process is
/// asked: what is plainly not one is refused here, the rules of the tasks
/// are the engine's. Returns the request to send on.
pub(super) fn check_ops_request(body: &[u8]) -> Result<serde_json::Value, String> {
    let value: serde_json::Value =
        serde_json::from_slice(body).map_err(|_| "the body is not JSON".to_owned())?;
    let Some(map) = value.as_object() else {
        return Err("the request must be a JSON object".to_owned());
    };
    if let Some(key) = map.keys().find(|k| !OPS_FIELDS.contains(&k.as_str())) {
        return Err(format!("unknown field {key:.40} in the request"));
    }
    let Some(ops) = map.get("ops").and_then(serde_json::Value::as_array) else {
        return Err("ops must be a list".to_owned());
    };
    if ops.is_empty() || ops.len() > OPS_MAX {
        return Err(format!("ops holds 1 to {OPS_MAX} operations"));
    }
    for (i, op) in ops.iter().enumerate() {
        let name = op
            .get("op")
            .and_then(serde_json::Value::as_str)
            .ok_or_else(|| format!("ops[{}] has no op", i + 1))?;
        if !OPS_ALLOWED.contains(&name) {
            return Err(format!("ops[{}]: unknown operation", i + 1));
        }
    }
    // One screenshot a request: each reads the clipboard of this machine (seconds on Windows), and a hundred would run
    // into the time the engine has.
    if ops
        .iter()
        .filter(|op| op.get("op").and_then(serde_json::Value::as_str) == Some("attach"))
        .count()
        > 1
    {
        return Err("at most one attach in a request".to_owned());
    }
    if let Some(id) = map.get("client_op_id") {
        let ok = id.as_str().is_some_and(|s| {
            (1..=64).contains(&s.len())
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
        });
        if !ok {
            return Err("client_op_id is 1 to 64 letters, digits and . _ : -".to_owned());
        }
    }
    if map.get("dry_run").is_some_and(|d| !d.is_boolean()) {
        return Err("dry_run must be true or false".to_owned());
    }
    Ok(value)
}

/// Does the request take an attachment from the machine of the hub (its clipboard, its screenshot folder)? Only an upload
/// comes from the page.
pub(super) fn from_the_machine(request: &serde_json::Value) -> bool {
    request["ops"].as_array().is_some_and(|ops| {
        ops.iter()
            .any(|op| op["op"] == "attach" && op["from"] != "upload")
    })
}

/// The folders of `attach` with `from: latest` are the hub's (its settings), never the page's: the door above refuses
/// `attach_dirs` from a page. With none, `latest` is refused here without asking the engine (only the clipboard is
/// read); with some, the request carries them to the engine.
pub(super) fn with_attach_dirs(
    mut request: serde_json::Value,
    dirs: &[String],
) -> Result<serde_json::Value, String> {
    let latest = request["ops"].as_array().is_some_and(|ops| {
        ops.iter()
            .any(|op| op["op"] == "attach" && op["from"] == "latest")
    });
    if !latest {
        return Ok(request);
    }
    if dirs.is_empty() {
        return Err(
            "no screenshot folders are set for the hub (attach_dirs in config.json): only the clipboard is read"
                .to_owned(),
        );
    }
    request["attach_dirs"] = serde_json::json!(dirs);
    Ok(request)
}

/// The most ids and the most assumptions a question of `estimate` holds (the engine's limit too).
pub(super) const ESTIMATE_MAX: usize = 1000;

/// The form and the size of a question of `estimate`, before an engine process is asked: what is plainly not one is
/// refused here, the values are judged by the engine. Returns the parameters to send on.
pub(super) fn check_estimate_request(body: &[u8]) -> Result<serde_json::Value, String> {
    let value: serde_json::Value =
        serde_json::from_slice(body).map_err(|_| "the body is not JSON".to_owned())?;
    let Some(map) = value.as_object() else {
        return Err("the request must be a JSON object".to_owned());
    };
    if let Some(key) = map.keys().find(|k| !matches!(k.as_str(), "ids" | "assume")) {
        return Err(format!("unknown field {key:.40} in the request"));
    }
    if let Some(ids) = map.get("ids") {
        let list = ids
            .as_array()
            .ok_or_else(|| "ids must be a list".to_owned())?;
        if list.len() > ESTIMATE_MAX {
            return Err(format!("ids holds at most {ESTIMATE_MAX} ids"));
        }
        if !list.iter().all(|id| id.as_str().is_some_and(valid_task_id)) {
            return Err("every id must be <area>/<slug>".to_owned());
        }
    }
    if let Some(assume) = map.get("assume") {
        let list = assume
            .as_array()
            .ok_or_else(|| "assume must be a list".to_owned())?;
        if list.len() > ESTIMATE_MAX {
            return Err(format!("assume holds at most {ESTIMATE_MAX} entries"));
        }
        for (i, entry) in list.iter().enumerate() {
            let at = i + 1;
            let Some(entry) = entry.as_object() else {
                return Err(format!("assume[{at}] must be an object"));
            };
            if let Some(key) = entry
                .keys()
                .find(|k| !matches!(k.as_str(), "id" | "effort" | "value"))
            {
                return Err(format!("assume[{at}]: unknown field {key:.40}"));
            }
            if !entry
                .get("id")
                .and_then(serde_json::Value::as_str)
                .is_some_and(valid_task_id)
            {
                return Err(format!("assume[{at}].id must be <area>/<slug>"));
            }
            if entry.get("effort").is_some_and(|e| {
                !e.as_str()
                    .is_some_and(|s| !s.is_empty() && s.len() <= 12 && s.is_ascii())
            }) {
                return Err(format!("assume[{at}].effort must be a short word"));
            }
            if entry.get("value").is_some_and(|v| !v.is_i64()) {
                return Err(format!("assume[{at}].value must be a whole number"));
            }
        }
    }
    Ok(value)
}

/// `POST /api/tasks/estimate`: the figures of an estimate for some tasks, also as they would be with other efforts
/// and values (`assume`). A read: nothing is written, nothing is scanned. The sums are the engine's, never the
/// page's.
pub(super) async fn estimate(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let request = match check_estimate_request(&body) {
        Ok(r) => r,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_request", &why),
    };
    match ask(&st, Calls::Estimate, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// What follows a write: a scan when it changed something or met a file the snapshot does not hold yet, so that the next
/// read is the new state and the open streams hear of it. The scan runs in the background; the answer does not wait.
pub(super) async fn settle_write(st: &Shared, reply: &str) {
    let wrote = serde_json::from_str::<serde_json::Value>(reply)
        .ok()
        .and_then(|d| {
            d.get("results")
                .and_then(serde_json::Value::as_array)
                .map(|a| {
                    a.iter().any(|e| {
                        e.get("changed_ids")
                            .and_then(serde_json::Value::as_array)
                            .is_some_and(|ids| !ids.is_empty())
                    })
                })
        })
        // A document this hub cannot read for it: scan anyway.
        .unwrap_or(true);
    // A refusal as a conflict says the engine read a file the snapshot does not hold yet (changed outside, the
    // watcher has not scanned): the page reads the list again after it and must get that version, or its next
    // write is refused the same way.
    let conflict = serde_json::from_str::<serde_json::Value>(reply)
        .ok()
        .and_then(|d| {
            d.get("results")
                .and_then(serde_json::Value::as_array)
                .map(|a| {
                    a.iter().any(|e| {
                        e.pointer("/error/code").and_then(serde_json::Value::as_str)
                            == Some("conflict")
                    })
                })
        })
        .unwrap_or(false);
    if wrote || conflict {
        // Not waited for: the answer is the engine's (a scan of a large vault takes seconds, and it held every write
        // and the busy state of the page). The snapshot held is old from here on, so the next read joins this scan
        // and is the new state; the streams hear of it when it is done.
        st.rt().store.refresh_soon("ops");
        // The documents held for the state (a task's, a meeting's) are dropped too: the state of the vault is its
        // Markdown files, and a write can change a document without them (a file attached to a folder lists a new
        // asset, the Markdown stays as it was), so the same state would still answer with the document of before.
        if let Ok(mut details) = st.rt().details.lock() {
            details.forget();
        }
    }
    if let Some(usage) = &st.rt().usage {
        usage.touched();
    }
}

/// `POST /api/tasks/ops`: changes, through the one door of the engine. The
/// answer is the engine's `tasks.result`, with a part that failed told per
/// operation (not all-or-nothing). A write that changed something starts a
/// scan (not waited for), so that the next read is the new state, and the open
/// streams hear of it.
pub(super) async fn ops(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let request = match check_ops_request(&body) {
        Ok(r) => r,
        Err(why) => {
            // A request that is not one still counts as a mutation.
            if !st.post_limit.allow() {
                return too_many();
            }
            return error_body(StatusCode::BAD_REQUEST, "bad_request", &why);
        }
    };
    // A device does only the operations released for it, at its level; a dry run too (it would tell what it may not
    // do). Before anything of the PC is looked at: the settings of the PC (its screenshot folders) are none of its
    // business.
    if let Some(refused) = device_refusal(&st, caller.as_deref(), &request) {
        return refused;
    }
    // The class of a list stands in its `list.md`: the lists a phone writes to are asked of the engine (fail closed).
    let lists = if is_device(caller.as_deref()) {
        match super::checklists::device_list_refusal(&st, &request).await {
            Ok(lists) => lists,
            Err(refused) => return refused,
        }
    } else {
        Vec::new()
    };
    if from_the_machine(&request)
        && let Some(refused) = super::local::off(&st)
    {
        return refused;
    }
    let request = match with_attach_dirs(request, &st.rt().attach_dirs) {
        Ok(r) => r,
        Err(why) => {
            if !st.post_limit.allow() {
                return too_many();
            }
            return error_body(StatusCode::BAD_REQUEST, "attach_no_folders", &why);
        }
    };
    let dry_run = request.get("dry_run").and_then(serde_json::Value::as_bool) == Some(true);
    // A dry run changes nothing and was counted by the guard only: it costs the writes nothing.
    if !dry_run && !st.post_limit.allow() {
        return too_many();
    }
    let device = is_device(caller.as_deref());
    // The plans a phone may know, before the write (a plan it closes is one of them).
    let plans = if device {
        device_plans(&st)
    } else {
        Vec::new()
    };
    // A phone that sends the way back of its own last move gets every file it wrote put back (`phone_undo`).
    let phone = match caller.as_deref() {
        Some(Caller::Device(id)) => Some(id.as_str()),
        _ => None,
    };
    let way_back = phone.and_then(|id| st.rt().undos.matching(id, &request));
    let answer = match &way_back {
        Some(way) => super::phone_undo::put_back(&st, &request, way).await,
        None => ask_as(&st, device, Calls::Ops, Some(&request))
            .await
            .map(|reply| reply.text.to_string()),
    };
    let text = match answer {
        Ok(text) => text,
        Err(response) => {
            // A write that ended without an answer may have been carried out:
            // look again, so the page does not stand on an old state.
            st.rt().store.request_rescan();
            return response;
        }
    };
    // A way back stays kept until the next move of this phone (`put_back`).
    if let (Some(id), None) = (phone, &way_back) {
        st.rt().undos.remember(id, &text);
    }
    if !dry_run {
        if writes_time(&request) {
            // The page reads the entries and their types again right after this answer: not what is held of before. The
            // watcher counts the change too, later.
            st.rt()
                .time_seen
                .fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        }
        settle_write(&st, &text).await;
    }
    if device {
        return device_result_in(&st, &text, &plans, &lists);
    }
    json_response(StatusCode::OK, text, None)
}

/// The query without a last part `by=<name>`, and that name: who holds the claim of a task. Apart from [`parse_query`]
/// because a name of a claim has `:` and `@`, which no other value has. A part that is no such name stays in the query,
/// which is refused for it.
fn take_claimant(query: &str) -> (&str, Option<&str>) {
    let (rest, part) = query.rsplit_once('&').unwrap_or(("", query));
    let name = part.strip_prefix("by=").filter(|name| {
        (1..=64).contains(&name.len())
            && name
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._:@-".contains(&b))
    });
    match name {
        Some(name) => (rest, Some(name)),
        None => (query, None),
    }
}

/// `GET /api/tasks/done_preview?id=[&by=]`: what finishing a task would do, and
/// the token that `done` needs for exactly that version of the file. `by` names who asks: a task claimed under that name
/// is theirs to finish, one claimed under another is the engine's `conflict`.
pub(super) async fn done_preview(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let (query, by) = query.as_deref().map_or((None, None), |q| {
        let (rest, by) = take_claimant(q);
        (Some(rest), by)
    });
    let params = match parse_query(query, &["id"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_task_id(id)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        );
    };
    let mut asked = json!({ "id": id });
    if let Some(by) = by {
        asked["by"] = json!(by);
    }
    let rt = st.rt();
    let device = is_device(caller.as_deref());
    // Not even asked: the engine's answer would tell whether the task is there.
    if device && !device_cut::released_id(&rt.classes, id) {
        return not_found();
    }
    match ask(&st, Calls::DonePreview, Some(&asked)).await {
        Ok(reply) if device => {
            // The plans the phone may know are the ones of its snapshot.
            let plans = rt
                .store
                .latest()
                .and_then(|c| serde_json::from_slice::<serde_json::Value>(&c.text).ok())
                .map(|snap| device_cut::released_plans(&rt.classes, &snap))
                .unwrap_or_default();
            let cut = serde_json::from_str::<serde_json::Value>(&reply.text)
                .ok()
                .and_then(|doc| device_cut::done_preview(&rt.classes, &doc, &plans));
            match cut {
                Some(doc) => json_response(StatusCode::OK, doc.to_string(), None),
                None => not_found(),
            }
        }
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/sheet_snap?name=<repo>/TESTS/__snapshots__/<path>.snap`: the text of a snapshot a test-sheet block
/// names, read from the plugin checkouts (`REPOS_DIR`). The page sends the name the block holds, never a path; the
/// hub keeps everything but a snapshot file of a checkout out (`snapshots::read_snapshot`).
pub(super) async fn sheet_snap(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    let params = match parse_query(query.as_deref(), &["name"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(name) = params.get("name") else {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "name is required");
    };
    let Some(root) = st.rt().snapshot_root.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "snapshots_unavailable",
            "this hub knows no folder of plugin checkouts",
        );
    };
    let name = name.clone();
    let read = tokio::task::spawn_blocking(move || crate::snapshots::read_snapshot(&root, &name))
        .await
        .unwrap_or(Err("the snapshot could not be read"));
    match read {
        Ok(text) => axum::Json(json!({ "text": text })).into_response(),
        Err(why) => error_body(StatusCode::NOT_FOUND, "snapshot_refused", why),
    }
}

/// `GET /api/tasks/links`: where the areas hang together (the links between the open tasks of different areas). A
/// read without parameters; the finding of the links is the engine's.
pub(super) async fn links(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    match ask(&st, Calls::Links, None).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/plan_compare`: the open plans side by side (tasks, effort, the rest of each plan's critical path, the
/// pace of the last weeks). A read without parameters; every figure is the engine's.
pub(super) async fn plan_compare(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    match ask(&st, Calls::PlanCompare, None).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/release_state`: where the release of every plan and project that names one stands (`release:`), as the
/// engine reads it from the tags of the local checkouts (capability `release_state`). A read without parameters.
pub(super) async fn release_state(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    match ask(&st, Calls::ReleaseState, None).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/claims_refresh`: how fresh the claims of other machines are, after the engine asked `origin` for them
/// (capability `claims_refresh`; at most once a minute for a clone, it only fetches). A page asks now and then while it is
/// looked at. The claims themselves are in the entries of the list: when `origin` holds others than at the last answer
/// (`claims_rev`), the vault is read again and the event streams say so. The watcher does not see them come, the engine
/// keeps them in the git folder. Not for devices (the guard lets no phone here).
pub(super) async fn claims_refresh(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let rt = st.rt();
    let reply = match ask(&st, Calls::ClaimsRefresh, None).await {
        Ok(reply) => reply,
        Err(response) => return response,
    };
    let rev = serde_json::from_str::<serde_json::Value>(&reply.text)
        .ok()
        .and_then(|doc| doc["claims_rev"].as_str().map(str::to_owned));
    if rev.is_some() {
        let mut held = rt
            .claims_rev
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if *held != rev {
            *held = rev;
            rt.store.request_rescan();
        }
    }
    json_response(StatusCode::OK, reply.text, None)
}

/// `GET /api/tasks/enums`: the ranges of the fields (status, kind, prio, value, effort, ...) as the engine names them in
/// its `hello`, so that the page offers what the engine accepts and keeps no list of its own. A read without
/// parameters; the engine alone says what the ranges are.
pub(super) async fn enums(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let reply = match ask(&st, Calls::Hello, None).await {
        Ok(reply) => reply,
        Err(response) => return response,
    };
    let ranges = serde_json::from_str::<serde_json::Value>(&reply.text)
        .ok()
        .and_then(|doc| doc.get("enums").filter(|e| e.is_object()).cloned());
    match ranges {
        Some(enums) => axum::Json(json!({ "kind": "hub.enums", "enums": enums })).into_response(),
        // An engine older than the ranges in its hello.
        None => error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine named no ranges of fields",
        ),
    }
}

/// `GET /api/tasks/finished?area=&plan=&since=&until=&window=&limit=&offset=&ci=`: the finished tasks of the Backlogs,
/// newest first, and what all that match add up to. A read; the counting is the engine's. The days and the `window`
/// (`done`, `created` or another day of the file: which day `since`..`until` look at, capabilities `finished_window` and
/// `finished_window_dates`) are checked by the engine.
/// `ci` is the CI states joined by dots (`pending.red`: a query value is plain text, `parse_query` takes no comma),
/// handed on as a list; the engine checks the words.
/// A paired phone gets the finished tasks of the released areas only, cut (`device_finished`).
pub(super) async fn finished(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let params = match parse_query(
        query.as_deref(),
        &[
            "area", "plan", "since", "until", "window", "limit", "offset", "ci", "machine",
        ],
    ) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let mut request = serde_json::Map::new();
    for key in ["area", "plan", "since", "until", "window"] {
        if let Some(value) = params.get(key) {
            request.insert(key.to_owned(), json!(value));
        }
    }
    if let Some(value) = params.get("ci") {
        let states: Vec<&str> = value.split('.').collect();
        request.insert("ci".to_owned(), json!(states));
    }
    if let Some(value) = params.get("machine") {
        // A phone is told no name of a machine, so it may not narrow by one either.
        if is_device(caller.as_deref()) {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_query",
                "unknown query parameter",
            );
        }
        let Some(names) = machine_list(value) else {
            return bad_machine();
        };
        request.insert("machine".to_owned(), names);
    }
    for key in ["limit", "offset"] {
        if let Some(value) = params.get(key) {
            let Ok(n) = value.parse::<u32>() else {
                return error_body(
                    StatusCode::BAD_REQUEST,
                    "bad_query",
                    "limit and offset are whole numbers",
                );
            };
            request.insert(key.to_owned(), json!(n));
        }
    }
    if is_device(caller.as_deref()) {
        return device_finished(&st, request).await;
    }
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::Finished, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// The most pages of the engine (100 finished tasks each) one question of a phone reads, over all its released areas.
const DEVICE_FINISHED_WALK: u64 = 120;
/// How often a walk begins anew when the finished tasks of an area moved under it, before the phone is told to ask
/// again (`busy`).
const DEVICE_FINISHED_TRIES: u32 = 3;

/// What a phone is given of the finished tasks of one question, before its page is cut out: the head, every task that
/// matches (cut, newest first) and whether the walk stopped at `DEVICE_FINISHED_WALK`.
struct DeviceFinished {
    head: serde_json::Map<String, serde_json::Value>,
    items: Vec<serde_json::Value>,
    partial: bool,
}

/// One page of a phone's finished tasks: the head, the tasks of the page, how many the whole walk holds, and `partial`.
struct FinishedPage {
    head: serde_json::Map<String, serde_json::Value>,
    items: Vec<serde_json::Value>,
    total: usize,
    partial: bool,
}

/// The most bytes of one piece of a held walk. A walk of a large vault is megabytes, more than `DETAILS_ONE_MAX`: it is
/// held in pieces, each one entry of `Details`, so a page needs only the pieces it covers.
const FINISHED_PIECE: usize = 1024 * 1024;

/// The entry of `Details` that stands for one held walk: the head, `partial`, the number of tasks, where each piece
/// begins, and the number of the walk (the pieces are held under it, so pieces of two walks never mix).
#[derive(serde::Serialize, serde::Deserialize)]
struct HeldWalk {
    head: serde_json::Map<String, serde_json::Value>,
    partial: bool,
    total: usize,
    starts: Vec<usize>,
    walk: u64,
}

/// Numbers the walks held, for the keys of their pieces.
static FINISHED_WALKS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// The key of piece `n` of walk `walk` held under `key`.
fn piece_key(key: &str, walk: u64, n: usize) -> String {
    format!("{key} piece {walk} {n}")
}

/// Cut `items` into pieces of at most `FINISHED_PIECE` bytes each (one task larger than that is a piece of its own):
/// where each begins, and each piece as the bytes of a JSON array.
fn finished_pieces(items: &[serde_json::Value]) -> (Vec<usize>, Vec<Bytes>) {
    let mut starts = Vec::new();
    let mut pieces = Vec::new();
    let mut piece: Vec<u8> = Vec::new();
    for (n, item) in items.iter().enumerate() {
        let one = serde_json::to_vec(item).unwrap_or_default();
        if !piece.is_empty() && piece.len() + one.len() + 2 > FINISHED_PIECE {
            piece.push(b']');
            pieces.push(Bytes::from(std::mem::take(&mut piece)));
        }
        if piece.is_empty() {
            starts.push(n);
            piece.push(b'[');
        } else {
            piece.push(b',');
        }
        piece.extend_from_slice(&one);
    }
    if !piece.is_empty() {
        piece.push(b']');
        pieces.push(Bytes::from(piece));
    }
    (starts, pieces)
}

/// The page `offset`..`offset + limit` of a held walk, when the hub still holds every piece it covers.
fn held_page(
    details: &mut Details,
    rev: &str,
    key: &str,
    offset: usize,
    limit: usize,
) -> Option<FinishedPage> {
    let doc = details.get_within(rev, key, DETAILS_TTL)?;
    let held: HeldWalk = serde_json::from_slice(&doc).ok()?;
    // Every piece of the walk, or the walk is not held: no page is made of a part of it.
    let pieces: Option<Vec<Bytes>> = (0..held.starts.len())
        .map(|n| details.get_within(rev, &piece_key(key, held.walk, n), DETAILS_TTL))
        .collect();
    let pieces = pieces?;
    let end = offset.saturating_add(limit).min(held.total);
    let mut items = Vec::new();
    if offset < end {
        // The pieces that hold a task of the page: from the last one that begins at or before `offset`.
        let first = held
            .starts
            .partition_point(|&s| s <= offset)
            .checked_sub(1)?;
        for (&begins, piece) in held.starts.iter().zip(&pieces).skip(first) {
            if begins >= end {
                break;
            }
            let tasks: Vec<serde_json::Value> = serde_json::from_slice(piece).ok()?;
            items.extend(
                tasks
                    .into_iter()
                    .enumerate()
                    .filter(|(i, _)| (offset..end).contains(&(begins + i)))
                    .map(|(_, task)| task),
            );
        }
        if items.len() != end - offset {
            return None;
        }
    }
    Some(FinishedPage {
        head: held.head,
        items,
        total: held.total,
        partial: held.partial,
    })
}

/// Hold a walk in `details` for `rev` (unless a write dropped the table since `epoch`): its pieces and the entry that
/// stands for it, as one group (`Details::put_group`), so they are pushed out and replaced together. A walk that does
/// not fit in the table on its own is not held (each page reads it anew) and pushes nothing else out. The pieces
/// (`finished_pieces`) are cut before, outside the lock of the table.
fn hold_walk(
    details: &mut Details,
    epoch: u64,
    rev: &str,
    key: &str,
    read: &DeviceFinished,
    (starts, pieces): (Vec<usize>, Vec<Bytes>),
) {
    let walk = FINISHED_WALKS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let entry = HeldWalk {
        head: read.head.clone(),
        partial: read.partial,
        total: read.items.len(),
        starts,
        walk,
    };
    let Ok(entry) = serde_json::to_vec(&entry) else {
        return;
    };
    let members = pieces
        .into_iter()
        .enumerate()
        .map(|(n, piece)| (piece_key(key, walk, n), piece))
        .collect();
    details.put_group(epoch, rev, key, Bytes::from(entry), members);
}

/// The order of the engine's pages: the day it was finished, newest first (a task without one last), then the id.
fn finished_order(a: &serde_json::Value, b: &serde_json::Value) -> std::cmp::Ordering {
    let day = |t: &serde_json::Value| t["done"].as_str().unwrap_or("").to_owned();
    let id = |t: &serde_json::Value| t["id"].as_str().unwrap_or("").to_owned();
    day(b).cmp(&day(a)).then_with(|| id(a).cmp(&id(b)))
}

/// Read the finished tasks of `areas` (all released) for one question, area by area with `area` (no question and no
/// count of the walk depends on an area the phone may not see), and merge them in the engine's order. A page after the
/// first of an area asks one task back (`offset` one less) and must start with the last one read, and say the same
/// `total`: otherwise a task was finished or opened again between the pages, and the walk is `None` (begin anew).
// The error is the answer to send, as everywhere in this file: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn walk_finished(
    st: &Shared,
    classes: &AreaPolicy,
    request: &serde_json::Map<String, serde_json::Value>,
    areas: &[String],
) -> Result<Option<DeviceFinished>, Response> {
    let mut budget = DEVICE_FINISHED_WALK;
    let mut head: Option<serde_json::Map<String, serde_json::Value>> = None;
    let mut incomplete: Vec<serde_json::Value> = Vec::new();
    let mut kept: Vec<serde_json::Value> = Vec::new();
    let mut partial = false;
    'areas: for area in areas {
        let mut question = request.clone();
        question.insert("area".to_owned(), json!(area));
        question.insert("limit".to_owned(), json!(crate::engine::LIST_PAGE));
        let mut from: u64 = 0;
        let mut last: Option<String> = None;
        let mut total: Option<u64> = None;
        loop {
            if budget == 0 {
                partial = true;
                break 'areas;
            }
            budget -= 1;
            let asked = if last.is_some() { from - 1 } else { from };
            question.insert("offset".to_owned(), json!(asked));
            let params = serde_json::Value::Object(question.clone());
            let reply = ask_as(st, true, Calls::Finished, Some(&params)).await?;
            let Ok(doc) = serde_json::from_str::<serde_json::Value>(&reply.text) else {
                return Err(engine_failed());
            };
            if doc["kind"] != "tasks.finished" {
                return Err(engine_failed());
            }
            let mut items = doc["items"].as_array().map_or(&[][..], Vec::as_slice);
            if let Some(last) = &last {
                let joined = items.first().and_then(|t| t["id"].as_str()) == Some(last.as_str());
                if !joined || doc["total"].as_u64() != total {
                    return Ok(None);
                }
                items = &items[1..];
            } else {
                total = doc["total"].as_u64();
            }
            let cut = device_cut::finished_head(classes, &doc);
            for gap in cut["incomplete"].as_array().map_or(&[][..], Vec::as_slice) {
                if !incomplete.contains(gap) {
                    incomplete.push(gap.clone());
                }
            }
            head.get_or_insert(cut);
            kept.extend(
                items
                    .iter()
                    .filter_map(|task| device_cut::finished_entry(classes, task)),
            );
            if let Some(id) = items.last().and_then(|t| t["id"].as_str()) {
                last = Some(id.to_owned());
            }
            match doc["next_offset"].as_u64() {
                Some(next) if next > asked && last.is_some() => from = next,
                _ => break,
            }
        }
    }
    kept.sort_by(finished_order);
    let mut head = head.unwrap_or_default();
    head.insert("kind".to_owned(), json!("tasks.finished"));
    head.insert(
        "incomplete".to_owned(),
        serde_json::Value::Array(incomplete),
    );
    Ok(Some(DeviceFinished {
        head,
        items: kept,
        partial,
    }))
}

/// `finished` for a phone (MOB-02, fail closed): the finished tasks of the released areas, cut field by field
/// (`device_cut::finished_entry`). The engine is asked area by area, only for the released ones (`walk_finished`), and
/// `offset`/`limit` of the question, `total` and `next_offset` count what is left after the cut: none of them, nor the
/// number of questions to the engine, tells how many tasks an area holds that the phone may not see. `stats`,
/// `undated` and the `digest` are left out. An area asked that is not released is not there; `plan` and `ci` are not
/// for a phone (a plan of a private area would be told by its count). A walk that stops at `DEVICE_FINISHED_WALK`
/// says `partial`. What a question was given is held for the state of the vault and of the finished tasks
/// (`finished_seen`), so the next pages of the same question ask the engine nothing.
async fn device_finished(
    st: &Shared,
    mut request: serde_json::Map<String, serde_json::Value>,
) -> Response {
    let classes = st.rt().classes.clone();
    if request.contains_key("plan") || request.contains_key("ci") {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "plan and ci are not released for devices",
        );
    }
    if request.get("area").is_some_and(|area| {
        !area
            .as_str()
            .is_some_and(|a| device_cut::released(&classes, a))
    }) {
        return not_found();
    }
    let page_of = |key: &str, default: u64| {
        request
            .get(key)
            .and_then(serde_json::Value::as_u64)
            .unwrap_or(default)
    };
    let limit = page_of("limit", crate::engine::LIST_PAGE);
    if limit == 0 || limit > crate::engine::LIST_PAGE {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "limit is 1 to 100");
    }
    let offset = page_of("offset", 0);
    request.remove("limit");
    request.remove("offset");
    let areas = match request.remove("area") {
        Some(area) => vec![area.as_str().unwrap_or_default().to_owned()],
        None => device_areas(st).await,
    };
    let held = match held_finished(
        st,
        &classes,
        &request,
        &areas,
        usize::try_from(offset).unwrap_or(usize::MAX),
        usize::try_from(limit).unwrap_or(usize::MAX),
    )
    .await
    {
        Ok(held) => held,
        Err(response) => return response,
    };
    let total = held.total as u64;
    let page = held.items;
    let mut out = held.head;
    let end = offset.saturating_add(page.len() as u64);
    out.insert("total".to_owned(), json!(total));
    out.insert("offset".to_owned(), json!(offset));
    out.insert("limit".to_owned(), json!(limit));
    out.insert("items".to_owned(), serde_json::Value::Array(page));
    if end < total {
        out.insert("next_offset".to_owned(), json!(end));
    }
    out.insert("partial".to_owned(), json!(held.partial));
    json_response(
        StatusCode::OK,
        serde_json::Value::Object(out).to_string(),
        None,
    )
}

/// The page `offset`..`offset + limit` of the finished tasks of one question of a phone (`request` without `limit` and
/// `offset`), from what the hub holds or read anew: the walk is held in `Details` under the question, the areas and the
/// count of changes of the finished tasks (`finished_seen`), for the state of the snapshot, as `ask_held` holds an
/// answer, in pieces (`hold_walk`), so a walk larger than `DETAILS_ONE_MAX` is held too. A walk that met a change
/// between its pages begins anew, `DEVICE_FINISHED_TRIES` times, then the phone is told to ask again.
// The error is the answer to send, as everywhere in this file: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn held_finished(
    st: &Shared,
    classes: &AreaPolicy,
    request: &serde_json::Map<String, serde_json::Value>,
    areas: &[String],
    offset: usize,
    limit: usize,
) -> Result<FinishedPage, Response> {
    let rt = st.rt();
    let seen = rt.finished_seen.load(std::sync::atomic::Ordering::Relaxed);
    let key = format!(
        "finished {seen} {} {}",
        serde_json::Value::Object(request.clone()),
        json!(areas)
    );
    let rev = rt.store.latest().and_then(|c| c.rev.clone());
    let epoch = rt.details.lock().map_or(0, |d| d.epoch);
    if let Some(rev) = &rev {
        let hit = rt
            .details
            .lock()
            .ok()
            .and_then(|mut d| held_page(&mut d, rev, &key, offset, limit));
        if let Some(page) = hit {
            return Ok(page);
        }
    }
    for _ in 0..DEVICE_FINISHED_TRIES {
        let Some(read) = walk_finished(st, classes, request, areas).await? else {
            continue;
        };
        if let Some(rev) = &rev {
            // Megabytes for a large vault: cut before the table is locked, which every task document waits for.
            let pieces = finished_pieces(&read.items);
            let now = rt.store.latest().and_then(|c| c.rev.clone());
            let unchanged = rt.finished_seen.load(std::sync::atomic::Ordering::Relaxed) == seen;
            let table = rt
                .details
                .lock()
                .ok()
                .filter(|_| unchanged && now.as_ref() == Some(rev));
            if let Some(mut details) = table {
                hold_walk(&mut details, epoch, rev, &key, &read, pieces);
            }
        }
        let total = read.items.len();
        return Ok(FinishedPage {
            items: read.items.into_iter().skip(offset).take(limit).collect(),
            head: read.head,
            total,
            partial: read.partial,
        });
    }
    let mut busy = error_body(
        StatusCode::SERVICE_UNAVAILABLE,
        "busy",
        "the finished tasks changed while they were read, try again",
    );
    busy.headers_mut()
        .insert(header::RETRY_AFTER, HeaderValue::from_static("1"));
    Err(busy)
}

/// The `out` of a query apart from the rest: the repos the person left out, more than a plain value of `parse_query`
/// may hold (128 bytes), so checked here.
fn take_left_out(query: &str) -> Result<(String, String), &'static str> {
    const MOST: usize = 4096;
    let (mut rest, mut out) = (Vec::new(), None);
    for pair in query.split('&') {
        match pair.strip_prefix("out=") {
            None => rest.push(pair),
            Some(ids)
                if out.is_none()
                    && ids.len() <= MOST
                    && ids.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'.') =>
            {
                out = Some(ids.to_owned());
            }
            Some(_) => return Err("out is ids of repos with dots between them"),
        }
    }
    Ok((rest.join("&"), out.unwrap_or_default()))
}

/// `GET /api/tasks/activity?area=&since=&until=&by=&gap=&commits=1`: the tasks created and finished per day or week of a window,
/// from the files alone (capability `activity`), or with `by=session` the working sessions of the window from the
/// history of the vault (capability `activity_sessions`; `gap` is the longest pause inside one, in minutes).
/// `commits=1` asks for the commits per row and in the sum too (capability `activity_commits`). A read the
/// page asks once per filter and window and then plays back (the time travel of the timeline); the counting is the
/// engine's, which also checks the days, `by`, the range of `gap` and the number of rows.
///
/// `repos=1` (with `by=session`, without an area; capability `activity_extra_commits`): the commit times of the repos of
/// the tiles go with the question, without the repos `out` names, and the answer says in `repo_commits.cut` whether
/// commits are missing. `out` is ids with dots between them.
pub(super) async fn activity(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let (query, out) = match take_left_out(query.as_deref().unwrap_or_default()) {
        Ok(split) => split,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let params = match parse_query(
        Some(&query),
        &[
            "area", "since", "until", "by", "gap", "commits", "repos", "machine",
        ],
    ) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    if let Some(area) = params.get("area")
        && crate::config::valid_area_name(area).is_err()
    {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
    }
    let mut request = serde_json::Map::new();
    for key in ["area", "since", "until", "by"] {
        if let Some(value) = params.get(key) {
            request.insert(key.to_owned(), json!(value));
        }
    }
    if let Some(value) = params.get("machine") {
        let Some(names) = machine_list(value) else {
            return bad_machine();
        };
        request.insert("machine".to_owned(), names);
    }
    // the engine takes the pause as a number; which numbers, and that it is for sessions only, is its rule
    if let Some(value) = params.get("gap") {
        let Ok(minutes) = value.parse::<u32>() else {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_query",
                "gap is a whole number of minutes",
            );
        };
        request.insert("gap".to_owned(), json!(minutes));
    }
    match params.get("commits").map(String::as_str) {
        None => {}
        Some("1") => {
            request.insert("commits".to_owned(), json!(true));
        }
        Some(_) => return error_body(StatusCode::BAD_REQUEST, "bad_query", "commits is 1"),
    }
    let mut cut = None;
    match params.get("repos").map(String::as_str) {
        None => {}
        Some("1") => {
            let (Some(since), Some(until)) = (params.get("since"), params.get("until")) else {
                return error_body(
                    StatusCode::BAD_REQUEST,
                    "bad_query",
                    "repos needs since and until",
                );
            };
            // An area does not narrow commit times: with one, those of every repo would count in it.
            if params.get("by").map(String::as_str) != Some("session")
                || params.contains_key("area")
                || !crate::repos::commits::is_day(since)
                || !crate::repos::commits::is_day(until)
                || since > until
            {
                return error_body(
                    StatusCode::BAD_REQUEST,
                    "bad_query",
                    "repos is for sessions of days, without an area",
                );
            }
            if let Some((times, missing)) =
                super::repos::session_commit_times(&st, since, until, &out).await
            {
                if !times.is_empty() {
                    request.insert("commit_times".to_owned(), json!(times));
                }
                cut = Some(missing);
            }
        }
        Some(_) => return error_body(StatusCode::BAD_REQUEST, "bad_query", "repos is 1"),
    }
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::Activity, Some(&request)).await {
        Ok(reply) => {
            let text = match (cut, serde_json::from_str::<serde_json::Value>(&reply.text)) {
                (Some(cut), Ok(mut doc)) if doc.is_object() => {
                    doc["repo_commits"] = json!({ "cut": cut });
                    doc.to_string()
                }
                _ => reply.text,
            };
            json_response(StatusCode::OK, text, None)
        }
        Err(response) => response,
    }
}

/// The names of `machine=a.b.none`, or `None` when one is no name of a machine. A name is what the engine takes
/// (letters, digits, `_` and `-`, at most 63; no dot), `none` stands for the tasks that name none.
fn machine_list(value: &str) -> Option<serde_json::Value> {
    let names: Vec<&str> = value.split('.').collect();
    let name = |n: &&str| {
        (1..=63).contains(&n.len())
            && n.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    };
    (names.len() <= MAX_MACHINES && names.iter().all(name)).then(|| json!(names))
}

/// The most names one question holds: the 20 machines a task may name, and `none` (the engine's limit).
const MAX_MACHINES: usize = 21;

fn bad_machine() -> Response {
    error_body(
        StatusCode::BAD_REQUEST,
        "bad_query",
        "machine is not a list of machine names",
    )
}

/// `GET /api/tasks/machines?area=&since=&until=`: what each machine did and does (capability `machines`). Not for a
/// phone: it holds the names of the machines and who works on what.
pub(super) async fn machines(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let params = match parse_query(query.as_deref(), &["area", "since", "until"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    if let Some(area) = params.get("area")
        && crate::config::valid_area_name(area).is_err()
    {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
    }
    let mut request = serde_json::Map::new();
    for key in ["area", "since", "until"] {
        if let Some(value) = params.get(key) {
            request.insert(key.to_owned(), json!(value));
        }
    }
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::Machines, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/reports?area=&kind=&search=`: the reports and reference works of the vault or an area, by area and newest
/// first (capability `reports`). `search` (capability `reports_filter`) keeps the documents whose title, tags or text hold every
/// word; it is for the PC: a phone gets the list without it, those of the released areas, cut (`device_cut::reports`).
pub(super) async fn reports(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    // `search` is words of a person, percent-encoded; the other values are plain text (`parse_query`).
    let (rest, search) = match split_search(query.as_deref()) {
        Ok(split) => split,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let params = match parse_query(rest.as_deref(), &["area", "kind"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    // The words search the whole text, of which a phone is only shown a cut: whether a word is in it would tell more.
    if device && search.is_some() {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "search is not served to a phone",
        );
    }
    if let Some(area) = params.get("area")
        && crate::config::valid_area_name(area).is_err()
    {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
    }
    if let Some(kind) = params.get("kind")
        && kind != "report"
        && kind != "reference"
    {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "kind is report or reference",
        );
    }
    // An area a phone may not see is no area at all, and the engine is not asked: its empty list would tell it is there.
    if device
        && params
            .get("area")
            .is_some_and(|area| !device_cut::released(&st.rt().classes, area))
    {
        return not_found();
    }
    let mut request = serde_json::Map::new();
    for key in ["area", "kind"] {
        if let Some(value) = params.get(key) {
            request.insert(key.to_owned(), json!(value));
        }
    }
    if let Some(search) = search {
        request.insert("search".to_owned(), json!(search));
    }
    let request = serde_json::Value::Object(request);
    match ask_as(&st, device, Calls::Reports, Some(&request)).await {
        Ok(reply) if device => {
            let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
            let cut = device_cut::reports(&st.rt().classes, &doc);
            json_response(StatusCode::OK, cut.to_string(), None)
        }
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// The query without its `search` part, and the words of that part decoded: one line of UTF-8, not empty, at most 200
/// characters.
fn split_search(query: Option<&str>) -> Result<(Option<String>, Option<String>), &'static str> {
    const BAD: &str = "search is at most 200 characters of one line";
    let mut rest = Vec::new();
    let mut search = None;
    for part in query.into_iter().flat_map(|q| q.split('&')) {
        match part.strip_prefix("search=") {
            Some(_) if search.is_some() => return Err("a query parameter is given twice"),
            Some(raw) => {
                let words = decoded_words(raw).ok_or(BAD)?;
                if words.trim().is_empty()
                    || words.chars().count() > 200
                    || words.chars().any(char::is_control)
                {
                    return Err(BAD);
                }
                search = Some(words);
            }
            None => rest.push(part),
        }
    }
    let rest = rest.join("&");
    Ok(((!rest.is_empty()).then_some(rest), search))
}

/// Strict percent-decoding: every `%` has its two hex digits, the bytes are UTF-8.
fn decoded_words(raw: &str) -> Option<String> {
    let mut out = Vec::with_capacity(raw.len());
    let mut bytes = raw.bytes();
    while let Some(b) = bytes.next() {
        if b == b'%' {
            let hex = |b: u8| char::from(b).to_digit(16);
            let high = hex(bytes.next()?)?;
            let low = hex(bytes.next()?)?;
            out.push(u8::try_from(high * 16 + low).ok()?);
        } else {
            out.push(b);
        }
    }
    String::from_utf8(out).ok()
}

/// Whether `id` can be the id of a report: `<area>/<name>` (a reference work `<area>/ref/<name>`), the area a name of the
/// vault, the name one file name without a way up. Which file it is, is the engine's to say.
pub(super) fn valid_report_id(id: &str) -> bool {
    let Some((area, rest)) = id.split_once('/') else {
        return false;
    };
    let name = rest.strip_prefix("ref/").unwrap_or(rest);
    crate::config::valid_area_name(area).is_ok()
        && !name.is_empty()
        && name.len() <= 200
        && !name.contains(['/', '\\'])
        && !name.starts_with('.')
        && !name.contains("..")
        && !name.chars().any(char::is_control)
}

/// `GET /api/tasks/report?id=<area>/<name>`: one report or reference work with its text and the table of its references
/// that lead somewhere (capability `reports`). A phone gets one of a released area, cut (`device_cut::report`): another
/// one is not there, and the engine is not asked for it.
pub(super) async fn report(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    let params = match parse_query(query.as_deref(), &["id"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_report_id(id)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "id must be <area>/<name>",
        );
    };
    if device && !device_cut::released_id(&st.rt().classes, id) {
        return not_found();
    }
    match ask_as(&st, device, Calls::Report, Some(&json!({ "id": id }))).await {
        Ok(reply) if device => {
            let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
            device_cut::report(&st.rt().classes, &doc).map_or_else(not_found, |cut| {
                json_response(StatusCode::OK, cut.to_string(), None)
            })
        }
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/report_named_by?id=<area>/<name>`: the documents and open tasks whose text names one report or
/// reference work (capability `report_named_by`); with `finished=1` the finished tasks too (capability
/// `report_named_by_finished`), read beside the queue (`NAMED_BY_FINISHED`), one such read at a time. A phone asks for
/// one of a released area and gets the names of released areas (`device_cut::report_named_by`).
pub(super) async fn report_named_by(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    let params = match parse_query(query.as_deref(), &["id", "finished"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_report_id(id)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "id must be <area>/<name>",
        );
    };
    let finished = match params.get("finished").map(String::as_str) {
        None => false,
        Some("1") => true,
        Some(_) => return error_body(StatusCode::BAD_REQUEST, "bad_query", "finished must be 1"),
    };
    if device && !device_cut::released_id(&st.rt().classes, id) {
        return not_found();
    }
    let question = json!({ "id": id });
    let plain = match ask_as(&st, device, Calls::ReportNamedBy, Some(&question)).await {
        Ok(reply) => reply.text,
        Err(response) => return response,
    };
    let text = if finished {
        match with_finished_naming(&st, device, id, &plain).await {
            Ok(text) => text,
            Err(response) => return response,
        }
    } else {
        plain
    };
    if device {
        let doc = serde_json::from_str::<serde_json::Value>(&text).unwrap_or_default();
        let cut = device_cut::report_named_by(&st.rt().classes, &doc);
        json_response(StatusCode::OK, cut.to_string(), None)
    } else {
        json_response(StatusCode::OK, text, None)
    }
}

/// The most items an answer of `report_named_by` lists (the engine's bound).
const NAMED_BY_LISTED: usize = 500;

/// How many documents have their finished tasks read at once: each read is a process of its own over all of them.
const NAMED_BY_READS: usize = 2;

/// The lock of one document: who asks while it is read waits for that read, not for the read of another one.
fn naming_lock(id: &str) -> Arc<tokio::sync::Mutex<()>> {
    type Locks = std::collections::BTreeMap<String, std::sync::Weak<tokio::sync::Mutex<()>>>;
    static LOCKS: std::sync::Mutex<Locks> = std::sync::Mutex::new(Locks::new());
    let mut locks = LOCKS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    locks.retain(|_, lock| lock.strong_count() > 0);
    if let Some(lock) = locks.get(id).and_then(std::sync::Weak::upgrade) {
        return lock;
    }
    let lock = Arc::default();
    locks.insert(id.to_owned(), Arc::downgrade(&lock));
    lock
}

/// What is held under `key` for `rev`. A watched vault tells of every change of a finished task (`finished_seen` is part
/// of the key), so the entry holds as long as the state does; without a watcher it is believed for `DETAILS_TTL`.
fn held_naming(
    details: &mut Details,
    rev: &str,
    key: &str,
    watched: bool,
) -> Option<serde_json::Value> {
    let ttl = if watched { Duration::MAX } else { DETAILS_TTL };
    serde_json::from_slice(&details.get_within(rev, key, ttl)?).ok()
}

/// `plain` (the answer without the finished tasks, asked just now) with the finished tasks that name `id` behind it.
///
/// Reading them takes the engine seconds, so what it found is held in `Details` for the state of the snapshot and the
/// count of changes of the finished tasks (`finished_seen`): an edit, a new or deleted file or a pull in a Backlog
/// counts, and the next question reads again. Only the finished tasks are held; the documents and open tasks of `plain`
/// are those of now, so a report written meanwhile is named at once. What is held is answered without waiting. One read
/// per document, however many ask: who waited takes what the read before them found; no more than `NAMED_BY_READS`
/// documents are read at once. A failed read, or an answer that cannot be read, is not held.
// The error is the answer to send, as everywhere in this file: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn with_finished_naming(
    st: &Shared,
    device: bool,
    id: &str,
    plain: &str,
) -> Result<String, Response> {
    static READS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(NAMED_BY_READS);
    let rt = st.rt();
    let look = || {
        let seen = rt.finished_seen.load(std::sync::atomic::Ordering::Relaxed);
        let key = format!("named-finished {seen} {id}");
        let rev = rt.store.latest().and_then(|c| c.rev.clone());
        let held = rev.as_ref().and_then(|rev| {
            let mut details = rt.details.lock().ok()?;
            held_naming(&mut details, rev, &key, rt._watcher.is_some())
        });
        (seen, key, rev, held)
    };
    let lock = naming_lock(id);
    let mut turn = None;
    let mut looked = look();
    if looked.3.is_none() {
        // Looked again under the lock: the one before may have read it meanwhile.
        turn = Some(lock.lock().await);
        looked = look();
    }
    let (seen, key, rev, held) = looked;
    let epoch = rt.details.lock().map_or(0, |d| d.epoch);
    let mut doc: serde_json::Value = serde_json::from_str(plain).unwrap_or_default();
    let found = if let Some(found) = held {
        found
    } else {
        let question = json!({ "id": id, "finished": true });
        let _read = READS.acquire().await.ok();
        let reply = ask_as(
            st,
            device,
            crate::engine::NAMED_BY_FINISHED,
            Some(&question),
        )
        .await?;
        let full = serde_json::from_str::<serde_json::Value>(&reply.text).ok();
        let Some(full) = full.filter(|full| full["items"].is_array()) else {
            return Err(error_body(
                StatusCode::BAD_GATEWAY,
                "bad_reply",
                "the answer of the engine could not be read",
            ));
        };
        let done: Vec<&serde_json::Value> = full["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|item| item["kind"] == "task" && item["status"] == "done")
            .collect();
        let count = |doc: &serde_json::Value| doc["total"].as_u64().unwrap_or(0);
        let found = json!({
            "items": done,
            "total": count(&full).saturating_sub(count(&doc)),
            "incomplete": full["incomplete"],
        });
        if let Some(rev) = &rev {
            let now = rt.store.latest().and_then(|c| c.rev.clone());
            let unchanged = rt.finished_seen.load(std::sync::atomic::Ordering::Relaxed) == seen;
            let table = rt
                .details
                .lock()
                .ok()
                .filter(|_| unchanged && now.as_ref() == Some(rev));
            if let Some(mut details) = table {
                details.put_since(epoch, rev, &key, Bytes::from(found.to_string()));
            }
        }
        found
    };
    drop(turn);
    let total = doc["total"].as_u64().unwrap_or(0) + found["total"].as_u64().unwrap_or(0);
    doc["total"] = json!(total);
    if let Some(items) = doc["items"].as_array_mut() {
        items.extend(found["items"].as_array().into_iter().flatten().cloned());
        items.truncate(NAMED_BY_LISTED);
    }
    if let Some(folders) = doc["incomplete"].as_array_mut() {
        for folder in found["incomplete"].as_array().into_iter().flatten() {
            if !folders.contains(folder) {
                folders.push(folder.clone());
            }
        }
    }
    Ok(doc.to_string())
}

/// A rule id as the engine takes it (`ABC-12`: capital letters, a dash, digits; at most 100 bytes). Checked here so a
/// request that cannot be one never reaches the engine.
pub(super) fn valid_rule_id(id: &str) -> bool {
    let Some((family, number)) = id.split_once('-') else {
        return false;
    };
    id.len() <= 100
        && !family.is_empty()
        && family.bytes().all(|b| b.is_ascii_uppercase())
        && !number.is_empty()
        && number.bytes().all(|b| b.is_ascii_digit())
}

/// `GET /api/tasks/rule?id=<ID>`: one rule of the rules-vault the engine knows (setting or `$RULES_VAULT`), with its
/// title, ruleset and text (capability `rule`): what a rule reference of a report shows. The page of the PC only.
pub(super) async fn rule(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let params = match parse_query(query.as_deref(), &["id"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_rule_id(id)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "id must be a rule id like ABC-12",
        );
    };
    match ask(&st, Calls::Rule, Some(&json!({ "id": id }))).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/history?area=&since=&until=&resolution=`: the figures of the overview over time (open, ready, with a
/// value, ...), one point per day or week. A read; the series is the engine's (it writes the figures down below
/// `_Telemetry/history` of the vault), the page only draws it. The days and the resolution are checked by the engine.
pub(super) async fn history(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let params = match parse_query(query.as_deref(), &["area", "since", "until", "resolution"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    if let Some(area) = params.get("area")
        && crate::config::valid_area_name(area).is_err()
    {
        return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
    }
    let mut request = serde_json::Map::new();
    for key in ["area", "since", "until", "resolution"] {
        if let Some(value) = params.get(key) {
            request.insert(key.to_owned(), json!(value));
        }
    }
    // The rows of an area stay when it leaves the vault: a server asks for the areas there are (the engine takes
    // several names joined by a comma) and answers as if nothing had been narrowed.
    let narrowed = match st.rt().released.clone() {
        Some(watch) => {
            let asked: Vec<String> = params.get("area").cloned().into_iter().collect();
            let Some(areas) = watch.series_areas(&asked).await else {
                return not_found();
            };
            request.insert("area".to_owned(), json!(areas.join(",")));
            asked.is_empty()
        }
        None => false,
    };
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::History, Some(&request)).await {
        Ok(reply) if narrowed => {
            let mut doc =
                serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
            if let Some(map) = doc.as_object_mut() {
                map.remove("area");
            }
            json_response(StatusCode::OK, doc.to_string(), None)
        }
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/waits?area=`: what the parked tasks wait for (per `waits_for` key the number of tasks and their areas,
/// the parked ones without a reason). A read; the counting is the engine's.
pub(super) async fn waits(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let params = match parse_query(query.as_deref(), &["area"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let mut request = serde_json::Map::new();
    if let Some(area) = params.get("area") {
        if crate::config::valid_area_name(area).is_err() {
            return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
        }
        request.insert("area".to_owned(), json!(area));
    }
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::Waits, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/work_order?area=&variant=&first_plan=&actor=`: the open tasks of an area (or area group) in the
/// order to work through them, each with the reason for its place, and apart what cannot be started (capability
/// `work_order`). A read: the order is the engine's, computed on each call and stored nowhere. A phone asks for a
/// released area and a variant only, and gets the answer cut (`device_cut::work_order`).
pub(super) async fn work_order(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    let known: &[&str] = if device {
        &["area", "variant"]
    } else {
        &["area", "variant", "first_plan", "actor"]
    };
    let params = match parse_query(query.as_deref(), known) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let bad = |why: &'static str| error_body(StatusCode::BAD_REQUEST, "bad_query", why);
    let mut request = serde_json::Map::new();
    match params.get("area") {
        // An area a phone may not see is not there, and the engine is not asked.
        Some(area)
            if device
                && crate::config::valid_area_name(area).is_ok()
                && !device_cut::released(&st.rt().classes, area) =>
        {
            return not_found();
        }
        Some(area) if crate::config::valid_area_name(area).is_ok() => {
            request.insert("area".to_owned(), json!(area));
        }
        Some(_) => return bad("area is not a name"),
        None => return bad("area is required"),
    }
    if let Some(variant) = params.get("variant") {
        if !matches!(variant.as_str(), "default" | "quick") {
            return bad("variant is default or quick");
        }
        request.insert("variant".to_owned(), json!(variant));
    }
    if let Some(plan) = params.get("first_plan") {
        if !valid_task_id(plan) {
            return bad("first_plan is not the id of a plan");
        }
        request.insert("first_plan".to_owned(), json!(plan));
    }
    if let Some(actor) = params.get("actor") {
        if !matches!(actor.as_str(), "cdx" | "me" | "pair" | "none") {
            return bad("actor is cdx, me, pair or none");
        }
        request.insert("actor".to_owned(), json!(actor));
    }
    let request = serde_json::Value::Object(request);
    match ask_as(&st, device, Calls::WorkOrder, Some(&request)).await {
        Ok(reply) if device => {
            let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
            let cut = device_cut::work_order(&st.rt().classes, &doc);
            json_response(StatusCode::OK, cut.to_string(), None)
        }
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// The orders of `tasks list --sort` that the engine takes in the contract (`default` is the plan's order). A word
/// outside this list never reaches the engine.
const SORTS: [&str; 12] = [
    "default",
    "prio-effort",
    "severity",
    "frecency",
    "roi",
    "due",
    "created-desc",
    "created-asc",
    "updated-desc",
    "updated-asc",
    "remind",
    "title",
];

/// `GET /api/tasks/groupings`: the fields the open tasks can be grouped by, with the values of each and how it is written
/// (`set`, `tags`, `move_area`, or not at all). A read without parameters; which fields there are and what they allow is the
/// engine's: the page names no field and no value itself.
pub(super) async fn groupings(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    match ask(&st, Calls::Groupings, None).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/views`: the saved views of the vault (a selection, a grouping and how it is drawn), each with the version of
/// its file. A read without parameters; the views are the engine's, kept in the vault, so they are the same on every machine.
pub(super) async fn views(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    match ask(&st, Calls::Views, None).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/lists`: the named lists of the engine (built-in, saved with the editor, from its configuration), read
/// only. The page shows them next to its own and lays their option words onto its filter; nothing is written.
pub(super) async fn lists(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    match ask(&st, Calls::Lists, None).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/order?sort=&area=`: the ids of the open tasks in the order of `sort` (the plan's order without it), all
/// in one answer. A read; the order is the engine's, the page only lays the tasks it holds along the ids.
pub(super) async fn order(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let params = match parse_query(query.as_deref(), &["sort", "area"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let mut request = serde_json::Map::new();
    if let Some(sort) = params.get("sort") {
        if !SORTS.contains(&sort.as_str()) {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_sort",
                "sort must be default, prio-effort, severity, frecency or roi",
            );
        }
        request.insert("sort".to_owned(), json!(sort));
    }
    if let Some(area) = params.get("area") {
        if crate::config::valid_area_name(area).is_err() {
            return error_body(StatusCode::BAD_REQUEST, "bad_query", "area is not a name");
        }
        request.insert("area".to_owned(), json!(area));
    }
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::Order, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// The keys `missing` of the engine's `list` takes (capability `list_query`).
const MISSING_KEYS: [&str; 3] = ["prio", "effort", "value"];

/// One size of an effort (`XS`..`XL`, or days like `0.5d`): letters, digits and a dot. Which sizes there are is the
/// engine's (an unknown one is its `invalid_argument`).
fn effort_size(word: &str) -> bool {
    !word.is_empty()
        && word.len() <= 16
        && word.chars().all(|c| c.is_ascii_alphanumeric() || c == '.')
}

/// `GET /api/tasks/list_groups?area=&status=&effort=&effort_min=&effort_max=&missing=`: the open tasks that match,
/// summed up by area (the engine's `list` with `group_by` `area`, capability `list_query`): per area the count, the
/// days of effort and how many of them have one. The lists are joined by `/` (a query value holds no comma), and the
/// hub says them in the words of `tasks list`: `area` areas and groups (`a,b`), `status` and `missing` lists, `effort`
/// sizes (`S,M`), `effort_min` / `effort_max` one bound (`>=XL`, `<=1d`; one of the three effort words at most).
/// Nothing else is passed. One item is asked for: the sums cover every matching task.
pub(super) async fn list_groups(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    let params = match parse_query(
        query.as_deref(),
        &[
            "area",
            "status",
            "effort",
            "effort_min",
            "effort_max",
            "missing",
        ],
    ) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let bad = |why: &'static str| error_body(StatusCode::BAD_REQUEST, "bad_query", why);
    let list = |key: &str| -> Vec<String> {
        params.get(key).map_or_else(Vec::new, |v| {
            v.split('/')
                .filter(|w| !w.is_empty())
                .map(str::to_owned)
                .collect()
        })
    };
    let mut request = serde_json::Map::new();
    request.insert("group_by".to_owned(), json!("area"));
    request.insert("limit".to_owned(), json!(1));
    let areas = list("area");
    if areas
        .iter()
        .any(|a| crate::config::valid_area_name(a).is_err())
    {
        return bad("area is not a list of names");
    }
    if !areas.is_empty() {
        request.insert("area".to_owned(), json!(areas.join(",")));
    }
    let statuses = list("status");
    if statuses
        .iter()
        .any(|s| s.len() > 32 || !s.chars().all(|c| c.is_ascii_lowercase() || c == '_'))
    {
        return bad("status is not a list of words");
    }
    if !statuses.is_empty() {
        request.insert("status".to_owned(), json!(statuses));
    }
    let sizes = list("effort");
    let bounds = [("effort_min", ">="), ("effort_max", "<=")]
        .into_iter()
        .filter_map(|(key, op)| params.get(key).map(|v| (op, v)))
        .collect::<Vec<_>>();
    if usize::from(!sizes.is_empty()) + bounds.len() > 1 {
        return bad("effort, effort_min and effort_max are one word of the engine: one of them");
    }
    if !sizes.iter().all(|s| effort_size(s)) || !bounds.iter().all(|(_, v)| effort_size(v)) {
        return bad("an effort is a size or days");
    }
    if !sizes.is_empty() {
        request.insert("effort".to_owned(), json!(sizes.join(",")));
    }
    if let Some((op, size)) = bounds.first() {
        request.insert("effort".to_owned(), json!(format!("{op}{size}")));
    }
    let missing = list("missing");
    if missing.iter().any(|m| !MISSING_KEYS.contains(&m.as_str())) {
        return bad("missing must name prio, effort or value");
    }
    if !missing.is_empty() {
        request.insert("missing".to_owned(), json!(missing));
    }
    let request = serde_json::Value::Object(request);
    match ask(&st, Calls::List, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/plan_for?id=&direction=`: the tasks a task needs before it can start (`direction=needs`, the
/// default) or the tasks that wait for it (`direction=unlocks`), with the edges between them. A read; the walk of the
/// graph is the engine's.
pub(super) async fn plan_for(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let params = match parse_query(query.as_deref(), &["id", "direction"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_task_id(id)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        );
    };
    let direction = params.get("direction").map_or("needs", String::as_str);
    if !matches!(direction, "needs" | "unlocks") {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_direction",
            "direction must be needs or unlocks",
        );
    }
    let request = json!({ "id": id, "direction": direction });
    match ask(&st, Calls::PlanFor, Some(&request)).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// `POST /api/tasks/open` `{ "id", "kind"? }`: show the file of a task in Neovim, in a window of its own. The page names
/// the task, never a file: the engine says which file it is, the hub checks that it is a plain file inside the vault, and
/// starts the editor with that one argument (no shell). With `"kind": "competence"` the id is that of a field of
/// knowledge (`<area>/<slug>`), and the file is the one `competences` of the engine names for it.
pub(super) async fn open_file(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let rt = st.rt();
    let Some(opener) = &rt.opener else {
        return error_body(
            StatusCode::NOT_FOUND,
            "open_unavailable",
            "this hub cannot open a file in an editor",
        );
    };
    let map = match vault_request(&body, &["id", "kind"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let competence = match map.get("kind").map(|k| k.as_str()) {
        None | Some(Some("task")) => false,
        Some(Some("competence")) => true,
        Some(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_kind",
                "kind is task or competence",
            )
        }
    };
    let id = match vault_text(&map, "id", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_id",
                "id must be <area>/<slug>",
            )
        }
        Err(r) => return r,
    };
    let rt = st.rt();
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    let name = if competence {
        match competence_file(&st, &id).await {
            Ok(name) => name,
            Err(response) => return response,
        }
    } else {
        let reply = match ask(&st, Calls::Task, Some(&json!({ "id": id }))).await {
            Ok(r) => r,
            Err(response) => return response,
        };
        let name = serde_json::from_str::<serde_json::Value>(&reply.text)
            .ok()
            .and_then(|doc| doc["task"]["file"].as_str().map(str::to_owned));
        let Some(name) = name else {
            return error_body(
                StatusCode::BAD_GATEWAY,
                "engine_failed",
                "the engine named no file for this task",
            );
        };
        name
    };
    let file = match crate::editor::file_in_vault(&vault, &name) {
        Ok(f) => f,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "open_refused", why),
    };
    match opener.open(&file, None) {
        Ok(()) => axum::Json(json!({ "ok": true })).into_response(),
        Err(why) => error_body(StatusCode::BAD_GATEWAY, "open_failed", &why),
    }
}

/// The file of the field of knowledge `id`, as `competences` of the engine names it (asked for the area of the id only).
// The error is the answer to send, as for the routes: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn competence_file(st: &Shared, id: &str) -> Result<String, Response> {
    let area = id.split_once('/').map_or(id, |(area, _)| area);
    let reply = ask(st, Calls::Competences, Some(&json!({ "area": area }))).await?;
    let doc: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    let items = doc["items"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let Some(item) = items.iter().find(|item| item["id"] == id) else {
        return Err(error_body(
            StatusCode::NOT_FOUND,
            "not_found",
            "the engine knows no field of knowledge of this id",
        ));
    };
    item["file"].as_str().map(str::to_owned).ok_or_else(|| {
        error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine named no file for this field of knowledge",
        )
    })
}

/// `POST /api/tasks/vault_reveal` `{}`: show the folder of the vault the hub reads in the file manager. The page names
/// nothing: the folder is the one the hub holds.
pub(super) async fn vault_reveal(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    if let Err(r) = vault_request(&body, &[]) {
        return r;
    }
    let rt = st.rt();
    let Some(opener) = &rt.opener else {
        return error_body(
            StatusCode::NOT_FOUND,
            "open_unavailable",
            "this hub cannot open a folder",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    if !vault.is_dir() {
        return error_body(
            StatusCode::NOT_FOUND,
            "vault_missing",
            "the folder of the vault is not there",
        );
    }
    match opener.reveal(&vault) {
        Ok(()) => axum::Json(json!({ "ok": true })).into_response(),
        Err(why) => error_body(StatusCode::BAD_GATEWAY, "open_failed", &why),
    }
}

/// `GET /api/tasks/sheet_run`: where the run of test sheets stands.
pub(super) async fn sheet_run_state(State(st): State<Arc<Shared>>) -> Response {
    match st.rt().sheet_run.clone() {
        Some(job) => axum::Json(job.state()).into_response(),
        None => error_body(
            StatusCode::NOT_FOUND,
            "sheet_run_unavailable",
            "this hub cannot run test sheets",
        ),
    }
}

/// `POST /api/tasks/sheet_run` `{ "id": "<area>/<slug>" }`: run the test sheets of that task, unless a run is under way. The
/// page names a task and nothing else: which sheets, where they lie and whether they may run is decided behind the engine.
pub(super) async fn sheet_run_start(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["id"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let Some(id) = map
        .get("id")
        .and_then(serde_json::Value::as_str)
        .filter(|id| valid_task_id(id))
    else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be the id of a task",
        );
    };
    match st.rt().sheet_run.clone() {
        Some(job) => axum::Json(job.start(id)).into_response(),
        None => error_body(
            StatusCode::NOT_FOUND,
            "sheet_run_unavailable",
            "this hub cannot run test sheets",
        ),
    }
}

/// `GET /api/tasks/check_all`: where the check over all vaults stands.
pub(super) async fn check_all_state(State(st): State<Arc<Shared>>) -> Response {
    match st.rt().all_vaults.clone() {
        Some(job) => axum::Json(job.state()).into_response(),
        None => error_body(
            StatusCode::NOT_FOUND,
            "check_all_unavailable",
            "this hub has no list of vaults",
        ),
    }
}

/// `POST /api/tasks/check_all` `{}`: start it, unless it runs. The page names no vault.
pub(super) async fn check_all_start(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    if let Err(r) = vault_request(&body, &[]) {
        return r;
    }
    match st.rt().all_vaults.clone() {
        Some(job) => axum::Json(job.start()).into_response(),
        None => error_body(
            StatusCode::NOT_FOUND,
            "check_all_unavailable",
            "this hub has no list of vaults",
        ),
    }
}

/// `GET /api/tasks/autostart`: whether the hub starts at login (`{ "on": true | false }`); `{ "on": null }` where this
/// system cannot tell or this hub has no such entry: the page then offers no switch.
pub(super) async fn autostart_get(State(st): State<Arc<Shared>>) -> Response {
    let Some(login) = st.rt().login.clone() else {
        return axum::Json(json!({ "on": null })).into_response();
    };
    match tokio::task::spawn_blocking(move || login.is_on()).await {
        Ok(on) => axum::Json(json!({ "on": on })).into_response(),
        Err(_) => axum::Json(json!({ "on": null })).into_response(),
    }
}

/// `POST /api/tasks/autostart` `{ "on": bool }`: register the hub at login, or take it away. The answer is what the
/// system says afterwards, not what was asked.
pub(super) async fn autostart_set(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let on = match switch_body(&body) {
        Ok(on) => on,
        Err(response) => return response,
    };
    let Some(login) = st.rt().login.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "autostart_unavailable",
            "this hub has no login entry",
        );
    };
    let done = tokio::task::spawn_blocking(move || login.set(on).map(|()| login.is_on())).await;
    match done {
        Ok(Ok(now)) => axum::Json(json!({ "on": now })).into_response(),
        Ok(Err(why)) => error_body(StatusCode::BAD_GATEWAY, "autostart_failed", &why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "autostart_failed",
            "the change stopped unexpectedly",
        ),
    }
}

/// `POST /api/tasks/vault_pick` `{}`: show the folder dialog of the system on the machine of the hub and answer with
/// the folder the person chose (`{ "path" }`) or that the dialog was closed (`{ "path": null }`). The page names
/// nothing; what the answer holds is the person's own choice, put in the field of the form to look at and change.
pub(super) async fn vault_pick(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    if let Err(r) = vault_request(&body, &[]) {
        return r;
    }
    let rt = st.rt();
    let Some(opener) = rt.opener.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "open_unavailable",
            "this hub cannot show a folder dialog",
        );
    };
    // The dialog waits for the person: it runs on a thread of its own, not on one of the server.
    match tokio::task::spawn_blocking(move || opener.pick_folder()).await {
        Ok(Ok(chosen)) => axum::Json(json!({
            "path": chosen.map(|p| p.to_string_lossy().into_owned()),
        }))
        .into_response(),
        Ok(Err(why)) => error_body(StatusCode::BAD_GATEWAY, "pick_failed", &why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "pick_failed",
            "the folder dialog stopped unexpectedly",
        ),
    }
}

/// `POST /api/tasks/vault_create` `{ "path", "area", "confirm": true }`: make a folder that is new (or empty) a vault
/// with one area. It writes on the machine of the hub, so the person has been asked and the body says so; it does not
/// register the vault (the page does that with `vaults/add`, as for any folder).
pub(super) async fn vault_create(body: Bytes) -> Response {
    let map = match vault_request(&body, &["path", "area", "confirm"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    if map.get("confirm") != Some(&serde_json::Value::Bool(true)) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "not_confirmed",
            "a new vault is made only after the person confirmed it",
        );
    }
    let path = match vault_text(&map, "path", 1024) {
        Ok(p) => p,
        Err(r) => return r,
    };
    let area = match vault_text(&map, "area", 128) {
        Ok(a) => a,
        Err(r) => return r,
    };
    let path = std::path::PathBuf::from(path);
    let made = tokio::task::spawn_blocking(move || crate::newvault::create(&path, &area)).await;
    match made {
        Ok(Ok(())) => axum::Json(json!({ "ok": true })).into_response(),
        Ok(Err(refused)) => error_body(StatusCode::BAD_REQUEST, refused.code, refused.why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "vault_create_failed",
            "the vault could not be made",
        ),
    }
}

/// `POST /api/tasks/rescan`: a client that got the focus again asks for a
/// full scan. Many asks while one runs are one scan.
pub(super) async fn rescan(State(st): State<Arc<Shared>>) -> Response {
    let rt = st.rt();
    if !rt.store.has_engine() {
        return engine_unavailable(&st);
    }
    rt.store.request_rescan();
    // The page asks for this when its window gets the focus back.
    if let Some(usage) = &st.rt().usage {
        usage.touched();
    }
    (StatusCode::ACCEPTED, axum::Json(json!({ "ok": true }))).into_response()
}

/// `GET /api/tasks/keep_running`: whether a hub in the background stays without a page (`{ "on": bool }`); `null`: this
/// hub offers no switch, or its settings cannot be read now.
pub(super) async fn keep_running_get(State(st): State<Arc<Shared>>) -> Response {
    let Some(order) = st.rt().keep_running.clone() else {
        return axum::Json(json!({ "on": null })).into_response();
    };
    match tokio::task::spawn_blocking(move || order.is_on()).await {
        Ok(Ok(on)) => axum::Json(json!({ "on": on })).into_response(),
        _ => axum::Json(json!({ "on": null })).into_response(),
    }
}

/// `POST /api/tasks/keep_running` `{ "on": bool }`: give a hub in the background the order to stay, or take it back
/// (`keep_running` of the settings). The answer is what the settings say afterwards, not what was asked.
pub(super) async fn keep_running_set(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let on = match switch_body(&body) {
        Ok(on) => on,
        Err(response) => return response,
    };
    let Some(order) = st.rt().keep_running.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "keep_running_unavailable",
            "this hub has no settings to keep the order in",
        );
    };
    let done =
        tokio::task::spawn_blocking(move || order.set(on).and_then(|()| order.is_on())).await;
    match done {
        Ok(Ok(now)) => axum::Json(json!({ "on": now })).into_response(),
        Ok(Err(why)) => error_body(StatusCode::BAD_GATEWAY, "keep_running_failed", &why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "keep_running_failed",
            "the change stopped unexpectedly",
        ),
    }
}

/// `GET /api/tasks/engine_vars`: the variables of the hub's environment the engine gets besides the fixed ones, each with
/// whether it is set on this machine (never its value), and the list the hub starts from. The page of the PC only.
pub(super) async fn engine_vars_get(State(st): State<Arc<Shared>>) -> Response {
    let Some(admin) = st.rt().engine_vars.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "engine_vars_unavailable",
            "this hub has no settings to keep the list in",
        );
    };
    axum::Json(crate::enginevars::document(&admin.list())).into_response()
}

/// `POST /api/tasks/engine_vars` `{ "vars": ["NAME", ...] }`: keep the list and start the engine anew with it, the way
/// choosing a vault does (one change at a time); the answer is the list as `GET` gives it afterwards. A name that is
/// not one, twice, or more than the limit is refused and nothing changes; so is a list the engine does not start with.
pub(super) async fn engine_vars_set(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let names = match crate::enginevars::names_of(&body) {
        Ok(names) => names,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_engine_vars", &why),
    };
    let Some(admin) = st.rt().engine_vars.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "engine_vars_unavailable",
            "this hub has no settings to keep the list in",
        );
    };
    let _one_at_a_time = st.switching.lock().await;
    match admin.set(names).await {
        Ok(target) => {
            st.replace_runtime((st.build)(target));
            axum::Json(crate::enginevars::document(&admin.list())).into_response()
        }
        Err(why) => error_body(StatusCode::CONFLICT, "engine_vars_refused", &why),
    }
}

/// The only action of `POST /api/tasks/control`: start the engine of the vault that is read anew.
const RESTART_ENGINE: &str = "restart_engine";

/// The answer of `GET /api/tasks/control`: whether the engine answers, the code of its problem, and the actions this
/// hub offers (none without the settings the engine is started from).
fn control_document(st: &Shared) -> serde_json::Value {
    let rt = st.rt();
    let status = Runtime::status(rt.as_ref());
    let actions: Vec<&str> = if rt.engine_vars.is_some() {
        vec![RESTART_ENGINE]
    } else {
        Vec::new()
    };
    json!({
        "engine": { "ready": status.engine_ready, "problem": status.problem },
        "actions": actions,
    })
}

/// `GET /api/tasks/control`: the state of the hub's engine for the section Hub of the options. The page of the PC only.
pub(super) async fn control_get(State(st): State<Arc<Shared>>) -> Response {
    axum::Json(control_document(&st)).into_response()
}

/// `POST /api/tasks/control` `{ "action": "restart_engine" }`: start the engine of the vault that is read anew, with the
/// settings as the hub holds them (one change at a time, as choosing a vault); nothing is written. The old engine answers
/// until the new one is there and stays when it does not start (409). Any other body is refused (400).
pub(super) async fn control_post(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let action = serde_json::from_slice::<serde_json::Value>(&body)
        .ok()
        .and_then(|v| {
            let obj = v.as_object()?;
            (obj.len() == 1)
                .then(|| obj.get("action")?.as_str().map(str::to_owned))
                .flatten()
        });
    if action.as_deref() != Some(RESTART_ENGINE) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_action",
            "the body is { \"action\": \"restart_engine\" }",
        );
    }
    let Some(admin) = st.rt().engine_vars.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "control_unavailable",
            "this hub starts no engine anew",
        );
    };
    let _one_at_a_time = st.switching.lock().await;
    match admin.restart().await {
        Ok(target) => {
            st.replace_runtime((st.build)(target));
            axum::Json(control_document(&st)).into_response()
        }
        Err(why) => error_body(StatusCode::CONFLICT, "restart_refused", &why),
    }
}

/// `GET /api/tasks/ai_desktop`: whether ai-desktop is on this machine and running (`{ "installed", "running" }`), for
/// the switch "Show AI functions" of the page. A hub without the discovery of the family says it is not found; the web
/// variant has no such route, and its page offers no switch.
pub(super) async fn ai_desktop_get(State(st): State<Arc<Shared>>) -> Response {
    let presence = match st.rt().family.clone() {
        Some(family) => tokio::task::spawn_blocking(move || family.ai_desktop())
            .await
            .unwrap_or_default(),
        None => crate::family::Presence::default(),
    };
    axum::Json(presence).into_response()
}

/// The places in code the task `id` names, each with where it is on this machine. The engine hands over the body and the
/// refs of the task; nothing is read from the vault by the hub itself.
// The error is the answer to send, as for the routes: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn docmap_places(
    st: &Arc<Shared>,
    id: &str,
) -> Result<Vec<(crate::docmap::CodeRef, crate::docmap::Resolved)>, Response> {
    let reply = ask(st, Calls::Task, Some(&json!({ "id": id }))).await?;
    let doc: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    let body = doc["body"].as_str().unwrap_or_default();
    let refs: Vec<String> = doc["task"]["refs"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter_map(|r| r.as_str().map(str::to_owned))
        .collect();
    let places = crate::docmap::collect(body, &refs);
    let folders = st
        .rt()
        .repos
        .as_ref()
        .map(|store| store.folders())
        .unwrap_or_default();
    Ok(places
        .into_iter()
        .map(|place| {
            let found = crate::docmap::resolve(&place, &folders);
            (place, found)
        })
        .collect())
}

/// How an "Open in DocMap" opens a repo.
enum DocmapWay {
    /// docmap-desktop, started at the place.
    App,
    /// The generated page of the repo (`<out_dir>/index.html`, this path), in the browser.
    Page(String),
}

impl DocmapWay {
    fn name(&self) -> &'static str {
        match self {
            Self::App => "app",
            Self::Page(_) => "page",
        }
    }
}

/// The way for the repo in `folder`: docmap-desktop when it is on this machine (`app`), else the generated page of the
/// repo when it is there and this machine opens it, else none (the button is not shown). Reads files.
fn docmap_way(
    family: Option<&dyn crate::family::FamilyApps>,
    app: bool,
    folder: &std::path::Path,
) -> Option<DocmapWay> {
    if app {
        return Some(DocmapWay::App);
    }
    family?.docmap_page(folder).map(DocmapWay::Page)
}

/// `GET /api/tasks/docmap?id=`: the places in code the task names and whether DocMap can be opened at each
/// (`{ "found", "places": [{ "label", "repo", "ok", "way"?, "why"? }] }`; `way` is `app` for docmap-desktop, `page` for the
/// generated page of the repo, which opens when docmap-desktop is not there; `found` says docmap-desktop is). The label is `<file>:<lines>` relative to the repo,
/// `repo` the name of the folder: no path of this machine leaves the hub. A hub without the discovery of the family says
/// DocMap is not found, and a web variant has no such route (its page offers no button).
pub(super) async fn docmap_get(
    State(st): State<Arc<Shared>>,
    RawQuery(query): RawQuery,
) -> Response {
    let params = match parse_query(query.as_deref(), &["id"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_task_id(id)) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        );
    };
    let family = st.rt().family.clone();
    let places = match docmap_places(&st, id).await {
        Ok(p) => p,
        Err(response) => return response,
    };
    // File reads (the page, `.docmap.json`) and the discovery of the app: off the executor.
    let listed = tokio::task::spawn_blocking(move || {
        let app = family.as_ref().is_some_and(|f| f.docmap_desktop().installed);
        let list: Vec<serde_json::Value> = places
            .iter()
            .map(|(place, found_at)| match found_at {
                crate::docmap::Resolved::Found { repo, folder } => {
                    match docmap_way(family.as_deref(), app, folder) {
                        Some(way) => {
                            json!({ "label": place.at(), "repo": repo, "ok": true, "way": way.name() })
                        }
                        None => json!({
                            "label": place.at(), "repo": repo, "ok": false,
                            "why": "neither docmap-desktop nor a generated page of the repo is here",
                        }),
                    }
                }
                crate::docmap::Resolved::Refused(why) => {
                    json!({ "label": place.at(), "repo": place.repo, "ok": false, "why": why })
                }
            })
            .collect();
        (app, list)
    })
    .await;
    let Ok((found, places)) = listed else {
        return error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "docmap_failed",
            "the check stopped unexpectedly",
        );
    };
    axum::Json(json!({ "found": found, "places": places })).into_response()
}

/// `POST /api/tasks/docmap_open` `{ "id", "index" }`: open docmap-desktop (or, without it, the generated page of the repo) at the `index`-th place of the task (the order
/// of `docmap`). The page names the task and the number, never a path: the hub reads the place again, checks it (a path
/// inside a repo of the tiles) and starts the program with the folder and `<file>:<lines>` as arguments of their own.
pub(super) async fn docmap_open(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let Some(family) = st.rt().family.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "docmap_unavailable",
            "this hub cannot open DocMap",
        );
    };
    let map = match vault_request(&body, &["id", "index"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match vault_text(&map, "id", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_id",
                "id must be <area>/<slug>",
            )
        }
        Err(r) => return r,
    };
    let Some(index) = map
        .get("index")
        .and_then(serde_json::Value::as_u64)
        .and_then(|n| usize::try_from(n).ok())
    else {
        return error_body(StatusCode::BAD_REQUEST, "bad_index", "index is a number");
    };
    let places = match docmap_places(&st, &id).await {
        Ok(p) => p,
        Err(response) => return response,
    };
    let Some((place, found)) = places.into_iter().nth(index) else {
        return error_body(
            StatusCode::NOT_FOUND,
            "not_found",
            "the task names no such place",
        );
    };
    let crate::docmap::Resolved::Found { folder, .. } = found else {
        let crate::docmap::Resolved::Refused(why) = found else {
            unreachable!("a place is found or refused");
        };
        return error_body(StatusCode::BAD_REQUEST, "docmap_refused", why);
    };
    let at = place.at();
    let node = place.node.clone();
    let opened = tokio::task::spawn_blocking(move || {
        let app = family.docmap_desktop().installed;
        match docmap_way(Some(&*family), app, &folder) {
            Some(DocmapWay::App) => family.open_docmap(&folder, &at),
            Some(DocmapWay::Page(page)) => family.open_docmap_page(&folder, &page, node.as_deref()),
            None => {
                Err("neither docmap-desktop nor a generated page of the repo is here".to_owned())
            }
        }
    })
    .await;
    match opened {
        Ok(Ok(())) => axum::Json(json!({ "ok": true })).into_response(),
        Ok(Err(why)) => error_body(StatusCode::BAD_GATEWAY, "docmap_failed", &why),
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "docmap_failed",
            "the start stopped unexpectedly",
        ),
    }
}

/// `POST /api/tasks/commits_ci` `{ "commits": ["<repo>@<sha>", ...] }`: show the CI state of these commits (those of a
/// task) in testing-desktop. The page of the PC only; nothing is written. A testing-desktop that is not there is
/// `404 testing_absent`, one that does not know the word yet `409 testing_old`: the page says the next step.
pub(super) async fn commits_ci(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    use crate::testing_commits::{is_commit, COMMITS_WORD, MAX_COMMITS};
    let map = match vault_request(&body, &["commits"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let commits: Option<Vec<&str>> = map
        .get("commits")
        .and_then(serde_json::Value::as_array)
        .filter(|list| (1..=MAX_COMMITS).contains(&list.len()))
        .and_then(|list| {
            list.iter()
                .map(|c| c.as_str().filter(|c| is_commit(c)))
                .collect()
        });
    let Some(commits) = commits else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_commits",
            "commits are 1 to 20 of <repo>@<sha>",
        );
    };
    show_in_testing(&st, COMMITS_WORD, &commits.join(",")).await
}

/// `POST /api/tasks/testing_machine` `{ "name" }`: show what testing.nvim ran on this machine in testing-desktop (`this`:
/// the one of the hub). The page of the PC only; nothing is written; refused as `commits_ci` is.
pub(super) async fn testing_machine(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    use crate::testing_commits::{is_machine, MACHINE_WORD};
    let map = match vault_request(&body, &["name"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    match map.get("name").and_then(serde_json::Value::as_str) {
        Some(name) if is_machine(name) => show_in_testing(&st, MACHINE_WORD, name).await,
        _ => error_body(
            StatusCode::BAD_REQUEST,
            "bad_name",
            "name is the plain name of a machine",
        ),
    }
}

async fn show_in_testing(st: &Shared, word: &'static str, what: &str) -> Response {
    use crate::testing_commits::ShowError;
    let shown = match st.rt().family.clone() {
        Some(family) => family.show_in_testing(word, what).await,
        None => Err(ShowError::Absent),
    };
    match shown {
        Ok(()) => axum::Json(json!({ "ok": true })).into_response(),
        Err(ShowError::Absent) => error_body(
            StatusCode::NOT_FOUND,
            "testing_absent",
            "testing-desktop is not installed on this machine",
        ),
        Err(ShowError::Old) => error_body(
            StatusCode::CONFLICT,
            "testing_old",
            &format!("this testing-desktop does not know `open {word}` yet"),
        ),
        Err(ShowError::Failed(why)) => error_body(StatusCode::BAD_GATEWAY, "testing_failed", &why),
    }
}

/// `POST /api/tasks/agent` `{ "id", "mode", "kind" }`: hand a task to an agent of ai-desktop (`crate::agent`). The page
/// names the task and what it asks for; the engine names the file, the hub checks that it lies in the vault, reads it
/// and sends it with the secret of ai-desktop, which the page never sees. A private or unclassified area goes with
/// `private`: ai-desktop then sends it to a local model only, or asks first. The answer is the job (`job_id`, `status`,
/// `private`, `note`).
pub(super) async fn agent_send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["id", "mode", "kind"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match vault_text(&map, "id", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_id",
                "id must be <area>/<slug>",
            )
        }
        Err(r) => return r,
    };
    let mode = match vault_text(&map, "mode", 16) {
        Ok(m) if crate::agent::MODES.contains(&m.as_str()) => m,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_mode",
                "mode must be prefill or run",
            )
        }
        Err(r) => return r,
    };
    let kind = match vault_text(&map, "kind", 32) {
        Ok(k) if crate::agent::KINDS.contains(&k.as_str()) => k,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_kind",
                "kind is not one ai-desktop takes",
            )
        }
        Err(r) => return r,
    };
    let rt = st.rt();
    let Some(intake) = rt.agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    // A review is of a finished task: the engine reads it from the Backlog of its area (capability `task_finished`).
    let question = if kind == "review-done" {
        json!({ "id": id, "finished": true })
    } else {
        json!({ "id": id })
    };
    let reply = match ask(&st, Calls::Task, Some(&question)).await {
        Ok(r) => r,
        Err(response) => return response,
    };
    let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
    let entry = &doc["task"];
    let Some(name) = entry["file"].as_str() else {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine named no file for this task",
        );
    };
    // The area of the task; the id begins with it.
    let area = entry["area"]
        .as_str()
        .or_else(|| id.split('/').next())
        .unwrap_or_default()
        .to_owned();
    let status = entry["status"].as_str().unwrap_or("open");
    if !crate::agent::kind_fits(&kind, status) {
        return error_body(
            StatusCode::CONFLICT,
            "kind_unfit",
            "this kind is not for a task of this status",
        );
    }
    let title = entry["title"]
        .as_str()
        .filter(|t| !t.trim().is_empty())
        .unwrap_or(&id)
        .to_owned();
    let recommended = entry["model"].as_str().map(str::to_owned);
    let file = match crate::editor::file_in_vault(&vault, name) {
        Ok(f) => f,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "agent_refused", why),
    };
    let read = tokio::task::spawn_blocking(move || -> Result<String, &'static str> {
        let size = std::fs::metadata(&file).map_err(|_| "unreadable")?.len();
        if size > crate::agent::MAX_MARKDOWN {
            return Err("too_large");
        }
        let text = std::fs::read_to_string(&file).map_err(|_| "unreadable")?;
        let rule = crate::model_rule::current();
        let text = crate::model_rule::with_note(text, recommended.as_deref(), &rule);
        if text.len() as u64 > crate::agent::MAX_MARKDOWN {
            return Err("too_large");
        }
        Ok(text)
    })
    .await;
    let markdown = match read {
        Ok(Ok(text)) => text,
        Ok(Err("too_large")) => {
            return error_body(
                StatusCode::PAYLOAD_TOO_LARGE,
                "task_too_large",
                "the task file is larger than 256 KiB, ai-desktop takes no more",
            )
        }
        _ => {
            return error_body(
                StatusCode::BAD_GATEWAY,
                "task_unreadable",
                "the task file cannot be read as text",
            )
        }
    };
    let job = crate::agent::Job {
        source: crate::agent::SOURCE.to_owned(),
        task_id: id,
        title,
        markdown,
        vault: vault.to_string_lossy().replace('\\', "/"),
        area: area.clone(),
        mode,
        kind,
        private: !rt.classes.allows(&area, crate::classes::Use::CloudRunner),
        choices: None,
        image: None,
        model: None,
    };
    match intake.send(&job).await {
        Ok(answer) => (StatusCode::CREATED, axum::Json(answer)).into_response(),
        Err(refusal) => {
            let status = if refusal == crate::agent::Refusal::NotRunning {
                StatusCode::CONFLICT
            } else {
                StatusCode::BAD_GATEWAY
            };
            error_body(status, refusal.code(), &refusal.message())
        }
    }
}

/// The kinds whose answer comes back to the page as sections to adopt (`agent_result`).
const ANSWER_KINDS: [&str; 3] = ["review-done", "prepare-decision", "handoff"];

/// The headings of the summary of a hand-over, in the order ai-desktop checks them (`docs/JOBS.md` of ai-desktop).
const SUMMARY_HEADINGS: [&str; 4] = ["## Getan", "## Commits", "## Prüfungen", "## Offen"];
/// The most the summary of a hand-over weighs, in bytes (the limit of ai-desktop; checked here again: the text comes
/// out of an agent's run).
const SUMMARY_MAX: usize = 4096;

/// The summary of a hand-over (`summary` of the job `job`) as the page may show it: `{ job_id, date, markdown }`, or the
/// reason it is none. ai-desktop cleans and checks the text; the hub does not rely on that, since the text is an
/// agent's: the schema, the job it belongs to, the date, the size, no control character but the line break and the
/// tab, and the four headings, each alone on its line and in order.
fn handoff_summary(doc: &serde_json::Value, job: &str) -> Result<serde_json::Value, String> {
    let Some(summary) = doc.get("summary").filter(|v| v.is_object()) else {
        let why = doc["summary_error"]
            .as_str()
            .map(|e| {
                e.chars()
                    .filter(|c| !c.is_control())
                    .take(200)
                    .collect::<String>()
            })
            .filter(|e| !e.is_empty())
            .unwrap_or_else(|| "the run left no summary".to_owned());
        return Err(why);
    };
    if summary["schema"].as_str() != Some("handoff-summary/1") {
        return Err("the summary is not of the schema handoff-summary/1".to_owned());
    }
    if summary["job_id"].as_str() != Some(job) {
        return Err("the summary belongs to another job".to_owned());
    }
    let date = summary["date"].as_str().unwrap_or_default();
    let b = date.as_bytes();
    let date_ok = b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        });
    if !date_ok {
        return Err("the date of the summary is not YYYY-MM-DD".to_owned());
    }
    let markdown = summary["markdown"].as_str().unwrap_or_default();
    if markdown.len() > SUMMARY_MAX {
        return Err("the summary is longer than 4 KiB".to_owned());
    }
    if markdown
        .chars()
        .any(|c| c.is_control() && c != '\n' && c != '\t')
    {
        return Err("the summary holds a control character".to_owned());
    }
    let mut want = SUMMARY_HEADINGS.iter();
    let mut next = want.next();
    for line in markdown.lines() {
        if next == Some(&line.trim_end()) {
            next = want.next();
        }
    }
    if next.is_some() {
        return Err("the summary lacks one of its four headings".to_owned());
    }
    Ok(json!({ "job_id": job, "date": date, "markdown": markdown }))
}
/// The most of a job's answer the engine is given: its end, where the block stands. The block itself is at most 32 KiB;
/// the engine takes a request of 256 KiB, and escaped for it (line breaks, quotes, `\uXXXX` for what is not ASCII) a
/// text can grow threefold, so 64 KiB stay below that.
const ANSWER_TAIL: usize = 64 * 1024;

/// The last `max` bytes of `text`, cut at a character.
fn tail_of(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut start = text.len() - max;
    while !text.is_char_boundary(start) {
        start += 1;
    }
    &text[start..]
}

/// `POST /api/tasks/agent_result` `{ "job", "id", "kind" }`: where a review (`review-done`) or a prepared decision
/// (`prepare-decision`) of the task `id` stands. While the job runs or waits for a yes, its `status` (and `note`,
/// `private`); a failed or cancelled one its `error`. Once it is done, the engine takes the answer of ai-desktop apart
/// (`agent_answer`, by the rules of `:Tasks agent`): `sections` to write with `set_section` after a yes, a review's
/// `follow_up`, a decision's `questions_added`. Only that reaches the page, never the whole answer of the model; an
/// answer that breaks a rule is the engine's refusal with its reason.
pub(super) async fn agent_result(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["job", "id", "kind"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let job = match job_of(&map) {
        Ok(j) => j,
        Err(r) => return r,
    };
    let id = match vault_text(&map, "id", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_id",
                "id must be <area>/<slug>",
            )
        }
        Err(r) => return r,
    };
    let kind = match vault_text(&map, "kind", 32) {
        Ok(k) if ANSWER_KINDS.contains(&k.as_str()) => k,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_kind",
                "kind is review-done, prepare-decision or handoff",
            )
        }
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    let doc = match intake.job(&job).await {
        Ok(doc) => doc,
        Err(refusal) => return agent_refusal(&refusal),
    };
    let mut out = serde_json::Map::new();
    if doc["status"].as_str() != Some("done") {
        for key in ["status", "error", "note", "private"] {
            if let Some(v) = doc.get(key).filter(|v| !v.is_null()) {
                out.insert(key.to_owned(), v.clone());
            }
        }
        return axum::Json(serde_json::Value::Object(out)).into_response();
    }
    if kind == "handoff" {
        // No engine: the summary is the job's own, checked here; only it (never `output`) reaches the page.
        out.insert("status".to_owned(), json!("done"));
        match handoff_summary(&doc, &job) {
            Ok(summary) => out.insert("summary".to_owned(), summary),
            Err(why) => out.insert("summary_error".to_owned(), json!(why)),
        };
        return axum::Json(serde_json::Value::Object(out)).into_response();
    }
    let output = tail_of(doc["output"].as_str().unwrap_or_default(), ANSWER_TAIL);
    let question = json!({ "kind": kind, "output": output, "id": id });
    let reply = match ask(&st, Calls::AgentAnswer, Some(&question)).await {
        Ok(r) => r,
        Err(response) => return response,
    };
    let answer = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
    out.insert("status".to_owned(), json!("done"));
    for key in ["sections", "follow_up", "questions_added"] {
        if let Some(v) = answer.get(key).filter(|v| !v.is_null()) {
            out.insert(key.to_owned(), v.clone());
        }
    }
    axum::Json(serde_json::Value::Object(out)).into_response()
}

/// The most an intent `wkd-intent/1` weighs (UTF-8 bytes, measured before it is parsed): the limit of the schema.
const INTENT_MAX_BYTES: usize = 64 * 1024;

/// `POST /api/tasks/intent` `{ "text" }`: "Paste an intent". `text` is the intent as the person pasted it or as the
/// file they chose holds it (`wkd-intent/1`, appkit `schemas/wkd-intent/1`). It is untrusted input: more than 64 KiB
/// is refused before it is parsed, anything that is not one JSON object as well, and the rest is the engine's check
/// (its `intent`: schema, an action tasks offers, the class, no absolute path, lengths, control characters, the run
/// URL), every problem in the message. The hub asks without `yes`, always: the answer is what the engine *would* do
/// (`would_create`, `exists` with the task that holds the finding already, `shown` or `not_found` for `tasks.show`),
/// and nothing is written here. The page shows its form; a task is made through `ops` after the person's *Create*.
pub(super) async fn intent_check(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["text"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let Some(text) = map.get("text").and_then(serde_json::Value::as_str) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_intent",
            "text: the intent as text",
        );
    };
    if text.len() > INTENT_MAX_BYTES {
        return error_body(
            StatusCode::BAD_REQUEST,
            "intent_too_large",
            "the intent is larger than 64 KiB",
        );
    }
    let intent = match serde_json::from_str::<serde_json::Value>(text) {
        Ok(doc) if doc.is_object() => doc,
        _ => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_intent",
                "the intent is not one JSON object",
            )
        }
    };
    // Never `yes`: the engine says what it would do.
    match ask(&st, Calls::Intent, Some(&json!({ "intent": intent }))).await {
        Ok(reply) => json_response(StatusCode::OK, reply.text, None),
        Err(response) => response,
    }
}

/// The longest free text a draft takes (a note, a piece of a mail; ai-desktop would take more).
const DRAFT_TEXT_MAX: usize = 64 * 1024;
/// The lists of `choices` of a draft, as ai-desktop takes them (`docs/JOBS.md` "Drafts" of ai-desktop).
const DRAFT_LISTS: [&str; 5] = ["areas", "kinds", "tags", "categories", "plans"];

/// The most names a list of `choices` holds (ai-desktop takes no more).
const DRAFT_LIST_MAX: usize = 1000;

/// Is `name` one ai-desktop takes in a list of `choices`: `[A-Za-z0-9._/-]`, 1-200 bytes, not `.` or `..`?
fn draft_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._/-".contains(&b))
}

/// The `choices` of a draft from what the engine said: the areas (`areas`), the kinds and the categories (the ranges
/// of `hello`), and the tags and the plans of the snapshot. Each list holds every name once, sorted, at most
/// `DRAFT_LIST_MAX`; a name ai-desktop would refuse (`draft_name`) is left out, and so is an empty list (ai-desktop
/// takes a missing one as empty). `Err` when no area or no kind is left: a draft needs both.
fn draft_choices(
    areas: &serde_json::Value,
    enums: &serde_json::Value,
    snapshot: &serde_json::Value,
) -> Result<serde_json::Value, &'static str> {
    let strings = |list: &serde_json::Value| -> Vec<String> {
        list.as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect()
    };
    let tasks = || snapshot["tasks"].as_array().into_iter().flatten();
    let mut lists: [(&str, Vec<String>); 5] = [
        (
            "areas",
            areas["areas"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|a| a["name"].as_str().map(str::to_owned))
                .chain(tasks().filter_map(|t| t["area"].as_str().map(str::to_owned)))
                .collect(),
        ),
        ("kinds", strings(&enums["kind"])),
        ("tags", tasks().flat_map(|t| strings(&t["tags"])).collect()),
        ("categories", strings(&enums["category"])),
        (
            "plans",
            snapshot["plans"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| p["id"].as_str().map(str::to_owned))
                .collect(),
        ),
    ];
    let mut out = serde_json::Map::new();
    for (key, names) in &mut lists {
        debug_assert!(DRAFT_LISTS.contains(key));
        names.retain(|n| draft_name(n));
        names.sort();
        names.dedup();
        names.truncate(DRAFT_LIST_MAX);
        if !names.is_empty() {
            out.insert((*key).to_owned(), json!(names));
        }
    }
    if !out.contains_key("areas") || !out.contains_key("kinds") {
        return Err("the engine named no area or no kind a draft could use");
    }
    Ok(serde_json::Value::Object(out))
}

/// The `choices` of a draft, asked of the engine now (WEB-13: the page sends none, the hub trusts no list of a page).
// The error is the answer to send, as with `ask`: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn vault_choices(st: &Shared) -> Result<serde_json::Value, Response> {
    let parse = |text: &str| serde_json::from_str::<serde_json::Value>(text).unwrap_or_default();
    let areas = parse(&ask_held(st, false, AREAS_KEY, Calls::Areas, None).await?);
    let hello = parse(&ask(st, Calls::Hello, None).await?.text);
    let cached = st.rt().store.current().await.map_err(engine_failure)?;
    let snapshot = serde_json::from_slice::<serde_json::Value>(&cached.text).unwrap_or_default();
    draft_choices(&areas, &hello["enums"], &snapshot)
        .map_err(|why| error_body(StatusCode::BAD_GATEWAY, "engine_failed", why))
}

/// The answer to the page when the job did not reach ai-desktop.
pub(super) fn agent_refusal(refusal: &crate::agent::Refusal) -> Response {
    let status = if *refusal == crate::agent::Refusal::NotRunning {
        StatusCode::CONFLICT
    } else {
        StatusCode::BAD_GATEWAY
    };
    error_body(status, refusal.code(), &refusal.message())
}

/// `POST /api/tasks/draft` `{ "text" }`: "Suggest fields" of the new-task form. The free text and the values of the
/// vault (`vault_choices`: asked of the engine here, the page names none) go to ai-desktop as a job of the kind
/// `draft-task`; its area is not chosen yet, so it goes as private (ai-desktop runs a local model at once and holds
/// any other for a yes, `draft_confirm`, or is put away after a no, `draft_drop`). Nothing is created: the page reads
/// the draft (`draft_job`) and fills its form. The answer is the job (`job_id`, `status`, `private`, `note`).
pub(super) async fn draft_send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["text"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    // Lines are allowed in the text (vault_text refuses them); ai-desktop refuses any other control character.
    let text = match map.get("text").and_then(serde_json::Value::as_str) {
        Some(t) if !t.trim().is_empty() && t.len() <= DRAFT_TEXT_MAX => t.to_owned(),
        _ => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_text",
                "text: 1 byte to 64 KiB",
            )
        }
    };
    let rt = st.rt();
    let Some(intake) = rt.agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    let choices = match vault_choices(&st).await {
        Ok(c) => c,
        Err(r) => return r,
    };
    let first: String = text
        .trim()
        .lines()
        .next()
        .unwrap_or("")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(80)
        .collect();
    let job = crate::agent::Job {
        source: crate::agent::SOURCE.to_owned(),
        task_id: "draft/new".to_owned(),
        title: if first.is_empty() {
            "New task".to_owned()
        } else {
            first
        },
        markdown: text,
        vault: vault.to_string_lossy().replace('\\', "/"),
        area: String::new(),
        mode: "run".to_owned(),
        kind: "draft-task".to_owned(),
        private: true,
        choices: Some(choices),
        image: None,
        model: None,
    };
    match intake.send(&job).await {
        Ok(answer) => (StatusCode::CREATED, axum::Json(answer)).into_response(),
        Err(refusal) => agent_refusal(&refusal),
    }
}

/// The job id of a draft route: the 16 hex digits ai-desktop gives.
#[allow(clippy::result_large_err)]
fn draft_job_id(body: &Bytes) -> Result<String, Response> {
    let map = vault_request(body, &["job"])?;
    job_of(&map)
}

/// The field `job` of a request: the 16 hex digits of a job of ai-desktop.
// The error is the answer to send, as with `ask`: a response is large, and rare.
#[allow(clippy::result_large_err)]
fn job_of(map: &serde_json::Map<String, serde_json::Value>) -> Result<String, Response> {
    match map.get("job").and_then(serde_json::Value::as_str) {
        Some(id)
            if id.len() == 16 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) =>
        {
            Ok(id.to_owned())
        }
        _ => Err(error_body(
            StatusCode::BAD_REQUEST,
            "bad_job",
            "job: the 16 hex digits of a job of ai-desktop",
        )),
    }
}

/// The kinds whose yes and no the page gives through `draft_confirm` and `draft_drop`.
const ASKED_KINDS: [&str; 5] = [
    "draft-task",
    "split-plan",
    "path-questions",
    "path-xp",
    crate::agent::IMAGE_KIND,
];

/// The job `id` of ai-desktop, if this hub sent it (`source`) as one of `kinds` and, with `waiting`, it still waits for
/// the person's yes (`needs_confirmation`). The draft and split routes act on no other job: an id the page knows (a
/// running review) is neither shown, run nor put away through them.
#[allow(clippy::result_large_err)]
async fn own_job(
    intake: &Arc<dyn crate::agent::JobIntake>,
    id: &str,
    kinds: &[&str],
    waiting: bool,
) -> Result<serde_json::Value, Response> {
    let doc = intake.job(id).await.map_err(|r| agent_refusal(&r))?;
    check_own(doc, kinds, waiting)
}

/// The checks of `own_job` on the job `doc` that ai-desktop gave.
#[allow(clippy::result_large_err)]
fn check_own(
    doc: serde_json::Value,
    kinds: &[&str],
    waiting: bool,
) -> Result<serde_json::Value, Response> {
    let own = doc["source"].as_str() == Some(crate::agent::SOURCE)
        && doc["kind"].as_str().is_some_and(|k| kinds.contains(&k));
    if !own {
        return Err(error_body(
            StatusCode::CONFLICT,
            "not_own_job",
            "this job is not one this route acts on",
        ));
    }
    if waiting && doc["status"].as_str() != Some("needs_confirmation") {
        return Err(error_body(
            StatusCode::CONFLICT,
            "not_waiting",
            "this job does not wait for a yes",
        ));
    }
    Ok(doc)
}

/// `POST /api/tasks/draft_job` `{ "job" }`: where a draft stands. The page asks until `status` is no longer `running`;
/// then `draft` (the checked fields, schema `tasks-draft/1`) or `draft_error` says what to fill in. Only these fields
/// of the job reach the page (not the text it was given, not the model's whole answer).
pub(super) async fn draft_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    checked_answer(&st, &body, "draft-task").await
}

/// Where the job of the request stands, a job of `kind`: its status and, once done, the answer ai-desktop checked.
async fn checked_answer(st: &Arc<Shared>, body: &Bytes, kind: &str) -> Response {
    let id = match draft_job_id(body) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    match own_job(&intake, &id, &[kind], false).await {
        Ok(doc) => {
            let mut out = serde_json::Map::new();
            for key in ["status", "draft", "draft_error", "error", "note", "private"] {
                if let Some(v) = doc.get(key).filter(|v| !v.is_null()) {
                    out.insert(key.to_owned(), v.clone());
                }
            }
            axum::Json(serde_json::Value::Object(out)).into_response()
        }
        Err(r) => r,
    }
}

/// `POST /api/tasks/draft_confirm` `{ "job" }`: the person said yes on the page to sending the text to a model that is
/// not local (`needs_confirmation`); the hub runs the job with the control secret.
pub(super) async fn draft_confirm(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let id = match draft_job_id(&body) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    // Also the yes of a split and of the questions of a path (`split_confirm`, `questions_confirm` are this route).
    if let Err(r) = own_job(&intake, &id, &ASKED_KINDS, true).await {
        return r;
    }
    match intake.confirm(&id).await {
        Ok(()) => axum::Json(json!({ "status": "running" })).into_response(),
        Err(refusal) => agent_refusal(&refusal),
    }
}

/// `POST /api/tasks/draft_drop` `{ "job" }`: nobody waits for this job any more (the person said no to sending the
/// text, or closed the form while it asked); the hub puts it away in ai-desktop with the control secret
/// (`DELETE /jobs/<id>`), so that it does not stay in the dashboard with the free text. A job that is gone already
/// counts as put away.
pub(super) async fn draft_drop(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let id = match draft_job_id(&body) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    // Also the no of a split and of questions (`split_drop`, `questions_drop`, `xp_drop` are this route). A job that ai-desktop no
    // longer knows (it restarted) is put away already: 404 on the read counts as dropped, as the delete does.
    match intake.job(&id).await {
        Ok(doc) => {
            if let Err(r) = check_own(doc, &ASKED_KINDS, true) {
                return r;
            }
        }
        Err(crate::agent::Refusal::Refused { status: 404, .. }) => {
            return axum::Json(json!({ "status": "dropped" })).into_response();
        }
        Err(refusal) => return agent_refusal(&refusal),
    }
    match intake.discard(&id).await {
        Ok(()) => axum::Json(json!({ "status": "dropped" })).into_response(),
        Err(refusal) => agent_refusal(&refusal),
    }
}

/// `POST /api/tasks/agent_ticket`: a one-time ticket for the dashboard of ai-desktop, so that the address the page opens
/// there (`/#job=<id>&ticket=<ticket>`) signs in. The hub asks ai-desktop for it with the control secret, which the page
/// never sees; the answer is `{ "ticket": "<hex>" }`, or `{ "ticket": null }` whenever ai-desktop gives none (older, not running, a refusal: the
/// page then opens the address as it is). The ticket is short lived and goes only into the fragment: it is not logged.
pub(super) async fn agent_ticket(State(st): State<Arc<Shared>>) -> Response {
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    // A ticket is a convenience: whatever keeps ai-desktop from giving one (not running, refused, an older version) is
    // "no ticket", not an error of the page (a failed request would be a complaint in the console of the browser).
    let ticket = intake.ticket().await.ok().flatten();
    axum::Json(json!({ "ticket": ticket })).into_response()
}

/// The plan file of `id` (`<area>/<slug>`): `<area>/ROADMAP/plans/<slug>.md`, or its folder form
/// `<area>/ROADMAP/plans/<slug>/<slug>.md`; checked to lie in the vault.
fn plan_file(vault: &std::path::Path, id: &str) -> Option<PathBuf> {
    let (area, slug) = id.split_once('/')?;
    [
        format!("{area}/ROADMAP/plans/{slug}.md"),
        format!("{area}/ROADMAP/plans/{slug}/{slug}.md"),
    ]
    .into_iter()
    .find_map(|name| {
        crate::editor::file_in_vault(vault, &name)
            .ok()
            .filter(|f| f.is_file())
    })
}

/// One line of the list of a plan's tasks: `- <id> (<status>, phase <phase>): <title>`.
fn plan_task_line(task: &serde_json::Value, status: &str) -> Option<String> {
    let id = task["id"].as_str()?;
    let one = |s: &str| s.replace(['\r', '\n'], " ");
    Some(format!(
        "- {id} ({status}, phase {}): {}",
        one(task["phase"].as_str().unwrap_or("-")),
        one(task["title"].as_str().unwrap_or(""))
    ))
}

/// `POST /api/tasks/split` `{ "plan" }`: "Split into tasks" of a plan. The hub reads the plan file and appends the list
/// of the plan's tasks, open (the snapshot) and finished (the engine's `finished`), so that the drafts do not repeat
/// them, and sends it to ai-desktop as a job of the kind `split-plan`, run at once (`docs/JOBS.md` "Splitting a plan"
/// of ai-desktop). A private or unclassified area goes as private. Nothing is created: the page reads the drafts
/// (`split_job`), the person ticks them, and the page creates the ticked ones through `ops`.
pub(super) async fn split_send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["plan"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match vault_text(&map, "plan", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_plan",
                "plan must be <area>/<slug>",
            )
        }
        Err(r) => return r,
    };
    let rt = st.rt();
    let Some(intake) = rt.agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    let cached = match rt.store.current().await {
        Ok(c) => c,
        Err(error) => return engine_failure(error),
    };
    let snapshot = serde_json::from_slice::<serde_json::Value>(&cached.text).unwrap_or_default();
    let Some(plan) = snapshot["plans"]
        .as_array()
        .and_then(|plans| plans.iter().find(|p| p["id"].as_str() == Some(id.as_str())))
        .cloned()
    else {
        return error_body(
            StatusCode::NOT_FOUND,
            "plan_not_found",
            "there is no open plan of this id",
        );
    };
    let mut lines: Vec<String> = snapshot["tasks"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|t| t["plan"].as_str() == Some(id.as_str()))
        .filter_map(|t| plan_task_line(t, t["status"].as_str().unwrap_or("open")))
        .collect();
    // The finished ones, page by page (the engine gives at most `LIST_PAGE` a page; five pages are plenty for a plan).
    let mut offset = 0u64;
    for _ in 0..5 {
        let Ok(reply) = ask(
            &st,
            Calls::Finished,
            Some(&json!({ "plan": id, "limit": crate::engine::LIST_PAGE, "offset": offset })),
        )
        .await
        else {
            break;
        };
        let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
        lines.extend(
            doc["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|t| plan_task_line(t, "done")),
        );
        match doc["next_offset"].as_u64() {
            Some(next) if next > offset => offset = next,
            _ => break,
        }
    }
    lines.sort();
    lines.dedup();
    let file = {
        let vault = vault.clone();
        let id = id.clone();
        tokio::task::spawn_blocking(move || -> Result<String, &'static str> {
            let file = plan_file(&vault, &id).ok_or("missing")?;
            let size = std::fs::metadata(&file).map_err(|_| "missing")?.len();
            if size > crate::agent::MAX_MARKDOWN / 2 {
                return Err("too_large");
            }
            std::fs::read_to_string(&file).map_err(|_| "missing")
        })
        .await
    };
    let text = match file {
        Ok(Ok(text)) => text,
        Ok(Err("too_large")) => {
            return error_body(
                StatusCode::PAYLOAD_TOO_LARGE,
                "plan_too_large",
                "the plan file is larger than 128 KiB",
            )
        }
        _ => {
            return error_body(
                StatusCode::BAD_GATEWAY,
                "plan_unreadable",
                "the plan file cannot be read",
            )
        }
    };
    let listed = if lines.is_empty() {
        "(none yet)".to_owned()
    } else {
        lines.join("\n")
    };
    let mut markdown = format!("{}\n\n## Tasks of this plan\n\n{listed}\n", text.trim());
    if markdown.len() as u64 > crate::agent::MAX_MARKDOWN {
        // Many tasks: the list is cut at a line, and says so.
        let mut cut = (crate::agent::MAX_MARKDOWN as usize).saturating_sub(64);
        while !markdown.is_char_boundary(cut) {
            cut -= 1;
        }
        let at = markdown[..cut].rfind('\n').unwrap_or(cut);
        markdown.truncate(at);
        markdown.push_str("\n- (the list is cut here)\n");
    }
    let area = id.split('/').next().unwrap_or_default().to_owned();
    let title = plan["title"]
        .as_str()
        .filter(|t| !t.trim().is_empty())
        .unwrap_or(&id)
        .replace(['\r', '\n'], " ");
    let job = crate::agent::Job {
        source: crate::agent::SOURCE.to_owned(),
        task_id: id,
        title,
        markdown,
        vault: vault.to_string_lossy().replace('\\', "/"),
        area: area.clone(),
        mode: "run".to_owned(),
        kind: "split-plan".to_owned(),
        private: !rt.classes.allows(&area, crate::classes::Use::CloudRunner),
        choices: None,
        image: None,
        model: None,
    };
    match intake.send(&job).await {
        Ok(answer) => (StatusCode::CREATED, axum::Json(answer)).into_response(),
        Err(refusal) => agent_refusal(&refusal),
    }
}

/// The last block between `<!-- split:begin -->` and `<!-- split:end -->` of an answer, or None.
fn split_block(output: &str) -> Option<&str> {
    const BEGIN: &str = "<!-- split:begin -->";
    const END: &str = "<!-- split:end -->";
    let start = output.rfind(BEGIN)? + BEGIN.len();
    let end = output[start..].find(END)? + start;
    Some(output[start..end].trim())
}

/// `POST /api/tasks/split_job` `{ "job" }`: where a split stands. Once it is done, `block` is the JSON of its drafts
/// (the last block of the answer, at most 64 KiB), `block_error` says why there is none. The rest of the answer and the
/// text sent do not reach the page.
pub(super) async fn split_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let id = match draft_job_id(&body) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    match own_job(&intake, &id, &["split-plan"], false).await {
        Ok(doc) => {
            let mut out = serde_json::Map::new();
            for key in ["status", "error", "note", "private"] {
                if let Some(v) = doc.get(key).filter(|v| !v.is_null()) {
                    out.insert(key.to_owned(), v.clone());
                }
            }
            if doc["status"].as_str() == Some("done") {
                match doc["output"].as_str().and_then(split_block) {
                    Some(block) if block.len() <= 64 * 1024 => {
                        out.insert("block".to_owned(), json!(block));
                    }
                    Some(_) => {
                        out.insert(
                            "block_error".to_owned(),
                            json!("the drafts are larger than 64 KiB"),
                        );
                    }
                    None => {
                        out.insert(
                            "block_error".to_owned(),
                            json!("the answer holds no block of drafts"),
                        );
                    }
                }
            }
            axum::Json(serde_json::Value::Object(out)).into_response()
        }
        Err(r) => r,
    }
}

/// What the page may ask ai-desktop about a learning path.
#[derive(Clone, Copy)]
enum PathJob {
    /// Questions of the self check (`crate::path_questions`).
    Questions,
    /// The XP of its points and rewards of its levels (`crate::path_xp`).
    Xp,
}

impl PathJob {
    /// The kind of the job of ai-desktop.
    fn kind(self) -> &'static str {
        match self {
            Self::Questions => "path-questions",
            Self::Xp => "path-xp",
        }
    }
}

/// What a model would see of the path `id` for `what`, and whether the path is private: as soon as one of its areas is
/// private or not classified. The hub judges that itself, from the document of the engine; the page names only the path.
// The error is the answer to send, as with `ask`: a response is large, and rare.
#[allow(clippy::result_large_err)]
async fn text_of(
    st: &Arc<Shared>,
    what: PathJob,
    id: &str,
) -> Result<(crate::path_questions::Built, bool), Response> {
    let reply = ask(st, Calls::Path, Some(&json!({ "id": id }))).await?;
    let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
    let built = match what {
        PathJob::Questions => crate::path_questions::build(id, &doc),
        PathJob::Xp => crate::path_xp::build(id, &doc),
    };
    let built = built.map_err(|why| error_body(StatusCode::CONFLICT, why.code(), why.message()))?;
    let private = built.private(&st.rt().classes);
    Ok((built, private))
}

/// The path a request names, `<area>/<slug>`.
#[allow(clippy::result_large_err)]
fn path_of(map: &serde_json::Map<String, serde_json::Value>) -> Result<String, Response> {
    let id = vault_text(map, "path", 200)?;
    if valid_task_id(&id) {
        return Ok(id);
    }
    Err(error_body(
        StatusCode::BAD_REQUEST,
        "bad_path",
        "path must be <area>/<slug>",
    ))
}

/// `POST /api/tasks/questions_text` `{ "path" }`: the text ai-desktop would get for questions of this path
/// (`crate::path_questions`), so that the person reads it before anything is sent. Nothing leaves the hub here.
pub(super) async fn questions_text(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    path_text(&st, PathJob::Questions, &body).await
}

/// `POST /api/tasks/xp_text` `{ "path" }`: as `questions_text`, for the XP and rewards of the path (`crate::path_xp`).
pub(super) async fn xp_text(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    path_text(&st, PathJob::Xp, &body).await
}

async fn path_text(st: &Arc<Shared>, what: PathJob, body: &Bytes) -> Response {
    let map = match vault_request(body, &["path"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match path_of(&map) {
        Ok(id) => id,
        Err(r) => return r,
    };
    match text_of(st, what, &id).await {
        Ok((built, private)) => {
            let mut out = built.facts;
            out["text"] = json!(built.text);
            out["digest"] = json!(built.digest);
            out["etag"] = built.etag;
            out["private"] = json!(private);
            axum::Json(out).into_response()
        }
        Err(r) => r,
    }
}

/// `POST /api/tasks/questions` `{ "path", "digest" }`: ask ai-desktop for questions of the self check, a job of the kind
/// `path-questions`, run at once. The hub builds the text anew; when it is not the one of `digest` (the path changed
/// since the person read it) nothing is sent (`409 text_changed`). Nothing is written: the page shows the proposals
/// (`questions_job`), and the ones the person takes go through `ops`.
pub(super) async fn questions_send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    path_send(&st, PathJob::Questions, &body).await
}

/// `POST /api/tasks/xp` `{ "path", "digest" }`: as `questions`, a job of the kind `path-xp`. The values the person takes
/// go through `ops` (`path_xp`).
pub(super) async fn xp_send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    path_send(&st, PathJob::Xp, &body).await
}

async fn path_send(st: &Arc<Shared>, what: PathJob, body: &Bytes) -> Response {
    let map = match vault_request(body, &["path", "digest"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match path_of(&map) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let digest = match vault_text(&map, "digest", 80) {
        Ok(d) => d,
        Err(r) => return r,
    };
    let rt = st.rt();
    let Some(intake) = rt.agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(st);
    };
    let (built, private) = match text_of(st, what, &id).await {
        Ok(both) => both,
        Err(r) => return r,
    };
    if built.digest != digest {
        return error_body(
            StatusCode::CONFLICT,
            "text_changed",
            "the path changed since its text was shown; nothing was sent",
        );
    }
    let job = crate::agent::Job {
        source: crate::agent::SOURCE.to_owned(),
        title: if built.title.is_empty() {
            id.clone()
        } else {
            built.title
        },
        markdown: built.text,
        vault: vault.to_string_lossy().replace('\\', "/"),
        area: id.split('/').next().unwrap_or_default().to_owned(),
        task_id: id,
        mode: "run".to_owned(),
        kind: what.kind().to_owned(),
        private,
        choices: Some(built.choices),
        image: None,
        model: None,
    };
    match intake.send(&job).await {
        Ok(answer) => (StatusCode::CREATED, axum::Json(answer)).into_response(),
        // An ai-desktop older than this kind refuses it as a wrong field: the page says that an update is needed.
        Err(crate::agent::Refusal::Refused {
            status: 400,
            message,
        }) if message.contains("'kind'") => error_body(
            StatusCode::CONFLICT,
            "ai_desktop_too_old",
            "this ai-desktop does not know this kind of job yet",
        ),
        Err(refusal) => agent_refusal(&refusal),
    }
}

/// `POST /api/tasks/questions_job` `{ "job" }`: where the questions stand; once done, `draft` (schema
/// `tasks-path-questions/1`: the questions, each with its point) or `draft_error`, as `draft_job`.
pub(super) async fn questions_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    checked_answer(&st, &body, PathJob::Questions.kind()).await
}

/// `POST /api/tasks/xp_job` `{ "job" }`: where the XP stand; once done, `draft` (schema `tasks-path-xp/1`: the XP of
/// points, each with its reason, and rewards of levels) or `draft_error`.
pub(super) async fn xp_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    checked_answer(&st, &body, PathJob::Xp.kind()).await
}

/// The side of a badge in pixels, as ai-desktop is asked for it (a level shows it small).
const BADGE_SIZE: u32 = 256;

/// `POST /api/tasks/badge` `{ "path", "prompt" }`: ask ai-desktop to draw a badge for a level of the path from the
/// person's few words, a job of the kind `image`, run at once. Only the prompt goes out, nothing of the path but its
/// id and title. The job always goes as private, also for a path whose areas are all public: the person's own words
/// leave this machine only after a yes in this very dialog (`badge_confirm`), so ai-desktop draws with a local model
/// or asks first, whatever its image backend is set to. Nothing is written.
pub(super) async fn badge_send(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let map = match vault_request(&body, &["path", "prompt"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match path_of(&map) {
        Ok(id) => id,
        Err(r) => return r,
    };
    // Characters first (no control character), then the bytes ai-desktop counts.
    let prompt = match vault_text(&map, "prompt", crate::agent::MAX_IMAGE_PROMPT) {
        Ok(text) => text.trim().to_owned(),
        Err(r) => return r,
    };
    if prompt.is_empty() || prompt.len() > crate::agent::MAX_IMAGE_PROMPT {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "prompt: a few words, at most 2000 bytes",
        );
    }
    let rt = st.rt();
    let Some(intake) = rt.agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    let reply = match ask(&st, Calls::Path, Some(&json!({ "id": id }))).await {
        Ok(reply) => reply,
        Err(r) => return r,
    };
    let doc = serde_json::from_str::<serde_json::Value>(&reply.text).unwrap_or_default();
    let built = match crate::path_questions::Built::of(
        &id,
        &doc["path"],
        prompt,
        0,
        serde_json::Value::Null,
        serde_json::Value::Null,
    ) {
        Ok(built) => built,
        Err(why) => return error_body(StatusCode::CONFLICT, why.code(), why.message()),
    };
    let job = crate::agent::Job {
        source: crate::agent::SOURCE.to_owned(),
        title: if built.title.is_empty() {
            id.clone()
        } else {
            built.title
        },
        markdown: built.text,
        vault: vault.to_string_lossy().replace('\\', "/"),
        area: id.split('/').next().unwrap_or_default().to_owned(),
        task_id: id,
        mode: "run".to_owned(),
        kind: crate::agent::IMAGE_KIND.to_owned(),
        // Never the class of the path: a public path would let a cloud backend draw without a question.
        private: true,
        choices: None,
        image: Some(json!({ "size": BADGE_SIZE, "style": "badge" })),
        model: None,
    };
    match intake.send(&job).await {
        Ok(answer) => (StatusCode::CREATED, axum::Json(answer)).into_response(),
        // An ai-desktop older than this kind refuses it as a wrong field: the page says that an update is needed.
        Err(crate::agent::Refusal::Refused {
            status: 400,
            message,
        }) if message.contains("'kind'") => error_body(
            StatusCode::CONFLICT,
            "ai_desktop_too_old",
            "this ai-desktop does not know this kind of job yet",
        ),
        Err(refusal) => agent_refusal(&refusal),
    }
}

/// What the page learns of the picture of a job: never the file of ai-desktop, only what a person reads.
fn picture_facts(image: &serde_json::Value) -> Option<serde_json::Value> {
    let mut out = serde_json::Map::new();
    for key in ["state", "format", "backend", "model"] {
        if let Some(text) = image[key].as_str().filter(|t| t.len() <= 80) {
            out.insert(key.to_owned(), json!(text));
        }
    }
    for key in ["bytes", "width", "height"] {
        if let Some(n) = image[key].as_u64() {
            out.insert(key.to_owned(), json!(n));
        }
    }
    (!out.is_empty()).then_some(serde_json::Value::Object(out))
}

/// `POST /api/tasks/badge_job` `{ "job" }`: where the badge stands; once done, `image` (its state, format and size,
/// never where ai-desktop keeps it) or `image_error`.
pub(super) async fn badge_job(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let id = match draft_job_id(&body) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    match own_job(&intake, &id, &[crate::agent::IMAGE_KIND], false).await {
        Ok(doc) => {
            let mut out = serde_json::Map::new();
            for key in ["status", "image_error", "error", "note", "private"] {
                if let Some(v) = doc.get(key).filter(|v| !v.is_null()) {
                    out.insert(key.to_owned(), v.clone());
                }
            }
            if let Some(facts) = picture_facts(&doc["image"]) {
                out.insert("image".to_owned(), facts);
            }
            axum::Json(serde_json::Value::Object(out)).into_response()
        }
        Err(r) => r,
    }
}

/// `POST /api/tasks/badge_picture` `{ "job" }`: the picture of the badge, taken from ai-desktop (which then holds it
/// no more) and handed to the page as it is, once. The hub looks at the bytes itself (`agent::picture_of`: an SVG or a
/// PNG by what they are, within the size) and says the type from that. The answer is a download with a policy that
/// runs nothing: the page shows it as an `<img>` from a `blob:` and never as a document; nothing is written here, the
/// page sends the picture back (`upload` with `kind=badge`) when the person saves the levels.
pub(super) async fn badge_picture(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let id = match draft_job_id(&body) {
        Ok(id) => id,
        Err(r) => return r,
    };
    let Some(intake) = st.rt().agent.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "agent_unavailable",
            "this hub hands no task to an agent",
        );
    };
    if let Err(r) = own_job(&intake, &id, &[crate::agent::IMAGE_KIND], false).await {
        return r;
    }
    let picture = match intake.picture(&id).await {
        Ok(picture) => picture,
        // Taken already, or the job drew none.
        Err(crate::agent::Refusal::Refused {
            status: 404 | 409, ..
        }) => {
            return error_body(
                StatusCode::CONFLICT,
                "no_picture",
                "this job has no picture to take (any more)",
            )
        }
        Err(refusal) => return agent_refusal(&refusal),
    };
    let media = if picture.format == "png" {
        "image/png"
    } else {
        "image/svg+xml"
    };
    (
        [
            (header::CONTENT_TYPE, media),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CONTENT_DISPOSITION, "attachment"),
            (
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'; sandbox",
            ),
        ],
        picture.bytes,
    )
        .into_response()
}

/// The body of a switch, `{ "on": true | false }` and nothing else; `Err`: the answer to send.
// The error is the answer to send, as with `ask`: a response is large, and rare.
#[allow(clippy::result_large_err)]
fn switch_body(body: &[u8]) -> Result<bool, Response> {
    match serde_json::from_slice::<serde_json::Value>(body) {
        Ok(doc) => match (
            doc.as_object().map(serde_json::Map::len),
            doc["on"].as_bool(),
        ) {
            (Some(1), Some(on)) => Ok(on),
            _ => Err(error_body(
                StatusCode::BAD_REQUEST,
                "bad_request",
                "the body is { \"on\": true | false }",
            )),
        },
        Err(_) => Err(error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "the body is not JSON",
        )),
    }
}

/// What this app tells the guard: its `hello` and the two POST routes that have the coarse limit of
/// `ops`. `ops` takes writes and dry runs (only its body tells them apart: the writes are counted
/// again, strictly, by the handler). `estimate` is a read that is a POST (its question is too long
/// for a query): it changes nothing.
pub(super) fn guard_rules() -> GuardRules {
    GuardRules::new(
        crate::IDENTITY.route("hello"),
        [
            crate::IDENTITY.route("ops"),
            crate::IDENTITY.route("estimate"),
        ],
    )
    .with_upload_path(crate::IDENTITY.route("upload"))
    // A whiteboard with a picture behind is a body of several MiB: past the guard's 1 MiB only as an upload path. Its
    // own limit (48 MiB), the JSON it must carry and the time it may take are then the route's (`boards::within_board`).
    .with_upload_path(crate::IDENTITY.route("board"))
    // The list waits for the scan of the whole vault, whose first run on a large one takes minutes
    // (`engine::SCAN_TIMEOUT`), behind at most one other call of the engine (30 s): past the guard's 30 s it was
    // ended with a 408 and the page said "offline".
    .with_long_path(
        crate::IDENTITY.route("snapshot"),
        crate::engine::SCAN_TIMEOUT + std::time::Duration::from_secs(30),
    )
    // So do the counts of the Today tile: the first `finished` and `activity` of a fresh engine read every finished
    // task of the vault (`engine::SCAN_CALLS`).
    .with_long_path(
        crate::IDENTITY.route("finished"),
        crate::engine::SCAN_TIMEOUT + std::time::Duration::from_secs(30),
    )
    .with_long_path(
        crate::IDENTITY.route("activity"),
        crate::engine::SCAN_TIMEOUT + std::time::Duration::from_secs(30),
    )
    // With `finished=1` it reads every finished task too (`engine::NAMED_BY_FINISHED`), past the guard's 30 s on a
    // large vault whose files were never read; without, the call of the engine still ends at its own 30 s.
    .with_long_path(
        crate::IDENTITY.route("report_named_by"),
        crate::engine::SCAN_TIMEOUT + std::time::Duration::from_secs(30),
    )
    // And the machines: they are counted over every finished task too.
    .with_long_path(
        crate::IDENTITY.route("machines"),
        crate::engine::SCAN_TIMEOUT + std::time::Duration::from_secs(30),
    )
    // The folder dialog of the system waits for the person.
    .with_long_path(
        crate::IDENTITY.route("cloud"),
        std::time::Duration::from_secs(600),
    )
    .with_long_path(
        crate::IDENTITY.route("calendar_events"),
        super::calendars::ROUTE_TIME,
    )
    .with_long_path(
        crate::IDENTITY.route("calendar_released"),
        super::calendars::ROUTE_TIME,
    )
    // The phone page (tasks-mobile) under /m/, with its manifest, its worker and the Trusted Types policy it
    // registers the worker with (tasks-mobile/src/lib/worker.ts).
    .with_installable_page("/m", MOBILE_WORKER_POLICY)
    // The phone page records a voice note for a new task: only under /m/ the microphone is let on (and media from its
    // own blobs, to hear the note before it is sent); the desktop page keeps it off.
    .with_installable_microphone()
    // The desktop page takes a photo or records a video as an attachment of a task (the detail's Video and Image
    // buttons): its permissions allow the camera and the microphone to this origin. The browser still asks the
    // person each time; the phone page and the data routes stay as they are.
    .with_page_capture()
    // It plays a recording from the bytes it read itself (`media-src blob:`), from no address of the hub or a host.
    .with_page_playback()
    // What a paired phone reaches (appkit `MOB-02`, fail closed): exactly the routes tasks-mobile asks, nothing the
    // desktop page alone needs (the vaults, events, search, sheets, repos ...). `ops` is released at `create` and
    // judges each operation and its fields itself (`device_op_level`, `device_op_fields`). `upload` adds a file to a
    // task that is there, which changes it: `change`.
    .with_device_route(crate::IDENTITY.route("snapshot"), Level::Read)
    .with_device_route(crate::IDENTITY.route("areas"), Level::Read)
    .with_device_route(crate::IDENTITY.route("next"), Level::Read)
    .with_device_route(crate::IDENTITY.route("task"), Level::Read)
    .with_device_route(crate::IDENTITY.route("done_preview"), Level::Read)
    // The finished tasks of the released areas, cut and counted after the cut, for the task calendar of the phone
    // (`device_finished`).
    .with_device_route(crate::IDENTITY.route("finished"), Level::Read)
    // The places in code of a task of a released area, read only, never with `open` (`server/code_places.rs`).
    .with_device_route(crate::IDENTITY.route("code"), Level::Read)
    // What this device may do now, so the phone page offers only that (the hub still judges every request).
    .with_device_route(crate::IDENTITY.route("device"), Level::Read)
    // The test sheets of a task, run by the testing hub (`server/testing.rs`): reading what there is and where a run
    // stands is `read`; starting one is `trigger`, with the phone's confirmation of that very request.
    .with_device_route(crate::IDENTITY.route("testing_sheets"), Level::Read)
    .with_device_route(crate::IDENTITY.route("testing_run"), Level::Read)
    .with_device_route(crate::IDENTITY.route("testing_start"), Level::Trigger)
    // The learning paths of the released areas, cut for a phone (`device_cut::paths`, `device_cut::path`).
    .with_device_route(crate::IDENTITY.route("paths"), Level::Read)
    // The meetings of the released areas, cut for a phone (`device_cut::meetings`, `device_cut::meeting`).
    // The short report, read only: the handler refuses a phone it is not there for.
    .with_device_route(crate::IDENTITY.route("brief"), Level::Read)
    .with_device_route(crate::IDENTITY.route("meetings"), Level::Read)
    .with_device_route(crate::IDENTITY.route("meeting"), Level::Read)
    // The contacts of the released areas, cut for a phone (`device_cut::contacts`, `device_cut::contact`).
    .with_device_route(crate::IDENTITY.route("contacts"), Level::Read)
    .with_device_route(crate::IDENTITY.route("contact"), Level::Read)
    .with_device_route(crate::IDENTITY.route("path"), Level::Read)
    // The checklists of a released class, cut for a phone (`device_cut::lists`): the class is per list, a private one is
    // not there for it.
    .with_device_route(crate::IDENTITY.route("checklists"), Level::Read)
    .with_device_route(crate::IDENTITY.route("checklist"), Level::Read)
    // The reports and reference works of the released areas, cut for a phone (`device_cut::reports`,
    // `device_cut::report`): the list and the reader, who names a document (`device_cut::report_named_by`), not the
    // files beside a report (but for its recordings, below) nor the rules.
    .with_device_route(crate::IDENTITY.route("reports"), Level::Read)
    .with_device_route(crate::IDENTITY.route("report"), Level::Read)
    .with_device_route(crate::IDENTITY.route("report_named_by"), Level::Read)
    // The recordings a report of a released area links to; the handler refuses a phone every other kind (`media`).
    .with_device_route(crate::IDENTITY.route("media"), Level::Read)
    // The files the text of a task or a path of a released area links to (`linked`).
    .with_device_route(crate::IDENTITY.route("linked_file"), Level::Read)
    // The working order of a released area, cut (`device_cut::work_order`). A task is moved in it through `ops`
    // (`reorder` with the basis `work_order`, level `change`).
    .with_device_route(crate::IDENTITY.route("work_order"), Level::Read)
    // What AI sessions decided by themselves in the released areas, cut (`device_cut::decisions`); a phone answers one
    // through `ops` (`decision_answer`, level `change`) with an option that is there, never with text of its own.
    .with_device_route(crate::IDENTITY.route("decisions"), Level::Read)
    // The work entries of a day of the released areas, their times alone (`device_cut::worktime`): "Work from now" and
    // "End now" write through `ops` (`time_add`, level `create`; `time_set`, level `change`).
    .with_device_route(crate::IDENTITY.route("worktime"), Level::Read)
    // The events of the other calendars the person released to paired devices, for the next days, cut to when, title and
    // link (`calendars::calendar_released`). The sources themselves and `calendar_events` stay on the PC.
    .with_device_route(crate::IDENTITY.route("calendar_released"), Level::Read)
    // The milestone a notice `milestone` names, of a released area, cut (`device_cut::milestone`).
    .with_device_route(crate::IDENTITY.route("milestone"), Level::Read)
    // The page Lernen of the phone: the next steps, the series and the questions of the self checks of the released areas
    // (`learn::read_for`). A question is answered through `ops` (`question_answer`, level `change`).
    .with_device_route(crate::IDENTITY.route("learn_next"), Level::Read)
    .with_device_route(crate::IDENTITY.route("learn_history"), Level::Read)
    .with_device_route(crate::IDENTITY.route("learn_questions"), Level::Read)
    .with_device_route(crate::IDENTITY.route("ops"), Level::Create)
    .with_device_route(crate::IDENTITY.route("upload"), Level::Change)
    // A new phone reads, creates and changes; it never triggers (the PC raises one device at a time, if ever).
    .with_device_default_level(Level::Change)
}

/// The level a device needs for one operation of `ops`; `None`: the operation is not for devices at all. Only what
/// tasks-mobile sends: a new task and the answer to a question create; a status, finishing a task, moving a task in the
/// working order of its area, picking an answer to a decision and saying whether a question of a self check was known
/// change. The rest stays on the PC: `attach` reads the
/// clipboard of this machine, the others (plans, projects, views, the order of the plan, moving a task to another area,
/// the text of a task) the phone page does not offer.
pub(super) fn device_op_level(op: &str) -> Option<Level> {
    match op {
        "new" | "answer" | "contact_new" | "entry_add" | "time_add" => Some(Level::Create),
        // A participant ticked present: only where the people of the meeting may reach the phone (`device_refusal`).
        "set" | "done" | "node_set" | "meeting_capture" | "meeting_attend" | "contact_set"
        | "entry_set" | "reorder" | "decision_answer" | "question_answer" | "time_set" => {
            Some(Level::Change)
        }
        _ => None,
    }
}

/// The fields a device may send in one operation: exactly what tasks-mobile sends (`src/lib/types.ts`). An operation the
/// phone may do is no way to the rest: no title, order, plan, project or reminder through `set`, no `force` that breaks
/// another's claim, no `by` that acts for someone else.
pub(super) fn device_op_fields(op: &str) -> &'static [&'static str] {
    match op {
        "new" => &["op", "area", "title", "body"],
        "set" => &["op", "id", "patch", "if_match"],
        "answer" => &["op", "id", "question", "option", "if_match"],
        "done" => &["op", "id", "confirm"],
        // A learning point ticked: its state and the reason of `seen` or `dropped`, and `ack` once the person confirmed
        // closing a point under `{safety}` on the phone (the engine refuses such a point without it); the `result` of an
        // exercise point, its proof, which the engine writes as the `Ergebnis` of the block before the state (capability
        // `node_result`; the engine refuses it for a point without a block); no note, no XP.
        "node_set" => &[
            "op", "id", "point", "state", "reason", "ack", "result", "if_match",
        ],
        // A line of the minutes written on the phone: text, a task, a decision or a question, or a photo or a voice note
        // the phone uploaded to the meeting before (`device_op_shape`).
        "meeting_capture" => &["op", "id", "entry"],
        // A participant ticked present or not, by number or by name.
        "meeting_attend" => &["op", "id", "n", "name", "present", "if_match"],
        // A contact written on the phone: only where the data of the contacts is released (`device_refusal`).
        "contact_new" => &["op", "area", "name", "fields"],
        "contact_set" => &["op", "id", "patch", "if_match"],
        // A task moved in the working order of its area (`device_reorder`).
        "reorder" => &["op", "id", "before", "after", "basis", "area", "if_match"],
        // An answer to a decision of a session (`device_choice`): no `follow`, the title of a task.
        "decision_answer" => &["op", "id", "choice", "if_match"],
        // Whether a question of a self check was known (`device_question`): never what the person typed as an answer.
        "question_answer" => &["op", "id", "key", "known"],
        // Work begun or ended on the phone (`device_time`): the times of an entry of the type `work`, nothing else.
        "time_add" => &["op", "area", "date", "entry"],
        "time_set" => &["op", "id", "patch", "if_match"],
        // An entry of a list written on the phone (`device_cut::lists`, where the class of its list is judged).
        "entry_add" | "entry_set" => device_cut::lists::op_fields(op),
        _ => &[],
    }
}

/// The frontmatter fields of a contact a device may write (what the form of tasks-mobile has).
const DEVICE_CONTACT_FIELDS: [&str; 6] = ["org", "role", "emails", "phones", "tz", "tags"];

/// What a device may set through `set`: the status and the reminder (day and time of day; the engine checks the values,
/// a time without a day is refused there). Not the addresses a reminder is mailed to (`remind_to`), nothing else.
pub(super) const DEVICE_PATCH_FIELDS: [&str; 3] = ["status", "remind", "remind_at"];

/// Whether one operation of a device holds only the fields released for it (`device_op_fields`, `DEVICE_PATCH_FIELDS`).
pub(super) fn device_op_shape(op: &serde_json::Value) -> bool {
    let Some(map) = op.as_object() else {
        return false;
    };
    let name = map
        .get("op")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("");
    let fields = device_op_fields(name);
    if !map.keys().all(|k| fields.contains(&k.as_str())) {
        return false;
    }
    // The result of an exercise point is text: the proof the person typed, nothing else.
    if name == "node_set" && map.get("result").is_some_and(|r| !r.is_string()) {
        return false;
    }
    // A contact: the name and the fields of the form, nothing else (no `type`, no id by hand).
    if device_cut::lists::is_entry_op(name) {
        return device_cut::lists::op_shape(map);
    }
    if name == "reorder" {
        return device_reorder(map);
    }
    if name == "decision_answer" {
        return device_choice(map);
    }
    if name == "question_answer" {
        return device_question(map);
    }
    if name == "time_add" || name == "time_set" {
        return device_time(name, map);
    }
    if name == "contact_set" {
        return map
            .get("patch")
            .and_then(serde_json::Value::as_object)
            .is_some_and(|p| {
                !p.is_empty()
                    && p.keys()
                        .all(|k| k == "name" || DEVICE_CONTACT_FIELDS.contains(&k.as_str()))
            });
    }
    if name == "contact_new" {
        // No fields at all is a contact with a name only; fields that are not an object are refused here, not
        // left to the engine.
        return match map.get("fields") {
            None => true,
            Some(f) => f.as_object().is_some_and(|f| {
                f.keys()
                    .all(|k| DEVICE_CONTACT_FIELDS.contains(&k.as_str()))
            }),
        };
    }
    if name == "meeting_capture" {
        return map
            .get("entry")
            .and_then(serde_json::Value::as_object)
            .is_some_and(device_capture_entry);
    }
    if name != "set" {
        return true;
    }
    map.get("patch")
        .and_then(serde_json::Value::as_object)
        .is_some_and(|patch| {
            !patch.is_empty()
                && patch
                    .keys()
                    .all(|k| DEVICE_PATCH_FIELDS.contains(&k.as_str()))
        })
}

/// A `reorder` of a phone: in the working order of one area only (the basis `work_order`), the task and its neighbours of
/// that area, so that nothing of another area is moved or numbered; `if_match` is the version the phone read. The order
/// of the plan, over the whole vault, is not for a phone. Whether the area is released is judged by the id of the task
/// (`device_refusal`).
fn device_reorder(map: &serde_json::Map<String, serde_json::Value>) -> bool {
    let text = |key: &str| map.get(key).and_then(serde_json::Value::as_str);
    let Some(area) = text("area") else {
        return false;
    };
    let of_area = |id: &str| id.split_once('/').is_some_and(|(a, _)| a == area);
    text("basis") == Some("work_order")
        && text("if_match").is_some()
        && text("id").is_some_and(of_area)
        && ["before", "after"]
            .iter()
            .all(|key| !map.contains_key(*key) || text(key).is_some_and(of_area))
}

/// Whether `text` is a time of the day, `HH:MM`; `24:00` is one only as an end.
fn clock(text: &str, end: bool) -> bool {
    let two = |s: &str, max: u8| {
        s.len() == 2
            && s.bytes().all(|b| b.is_ascii_digit())
            && s.parse().is_ok_and(|n: u8| n <= max)
    };
    (end && text == "24:00")
        || text
            .split_once(':')
            .is_some_and(|(h, m)| two(h, 23) && two(m, 59))
}

/// Work begun or ended on a phone. `time_add` ("Work from now"): an entry of the type `work` with its beginning, open
/// (`open: true`) or, where both were pressed without a connection, with its end; the times are those of the press, not
/// of the arrival. `time_set` ("End now"): the end of one entry of the work time (`<area>/<day>#<n>`; the private study
/// time has an id of another form), on the version the phone read. No title, note, tag, type or beginning is written.
fn device_time(name: &str, map: &serde_json::Map<String, serde_json::Value>) -> bool {
    let object = |key: &str| map.get(key).and_then(serde_json::Value::as_object);
    let end = |fields: &serde_json::Map<String, serde_json::Value>| {
        fields
            .get("end")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|t| clock(t, true))
    };
    let day = |text: &str| crate::schedule::day_of(text).is_some();
    if name == "time_set" {
        return map
            .get("if_match")
            .is_some_and(serde_json::Value::is_string)
            && object("patch").is_some_and(|p| p.len() == 1 && end(p))
            && map
                .get("id")
                .and_then(serde_json::Value::as_str)
                .and_then(|id| id.split_once('/'))
                .and_then(|(_, rest)| rest.split_once('#'))
                .is_some_and(|(date, n)| {
                    day(date) && !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())
                });
    }
    map.get("area").is_some_and(serde_json::Value::is_string)
        && map
            .get("date")
            .and_then(serde_json::Value::as_str)
            .is_some_and(day)
        && object("entry").is_some_and(|e| {
            let open = e.get("open").and_then(serde_json::Value::as_bool) == Some(true);
            e.len() == 3
                && e.get("type").and_then(serde_json::Value::as_str) == Some("work")
                && e.get("start")
                    .and_then(serde_json::Value::as_str)
                    .is_some_and(|t| clock(t, false))
                && (open || end(e))
        })
}

/// A `question_answer` of a phone: the path, the key of the question as the engine makes it (16 hex digits,
/// `selfcheck.key`) and whether it was known, all three and nothing else.
fn device_question(map: &serde_json::Map<String, serde_json::Value>) -> bool {
    map.get("id").is_some_and(serde_json::Value::is_string)
        && map
            .get("key")
            .and_then(serde_json::Value::as_str)
            .is_some_and(|key| key.len() == 16 && key.bytes().all(|b| b.is_ascii_hexdigit()))
        && map.get("known").is_some_and(serde_json::Value::is_boolean)
}

/// The longest answer of a phone in its own words, in characters (the engine's `decisions.LIMITS.answer`).
const DEVICE_ANSWER_MAX: usize = 2000;

/// The own words of a phone as the answer to a decision (`{"other": "<text>"}`): not empty once trimmed, no longer than
/// [`DEVICE_ANSWER_MAX`], no control character but a line break or a tab. The engine trims it and looks once more (also at
/// a line that would read as a heading or a checkbox of the file).
fn device_words(text: &str) -> bool {
    let text = text.trim();
    !text.is_empty()
        && text.chars().count() <= DEVICE_ANSWER_MAX
        && !text
            .chars()
            .any(|c| c.is_control() && c != '\n' && c != '\t')
}

/// A `decision_answer` of a phone: exactly one of "as the session chose" (`{"ok": true}`), one of the options that are
/// there (`{"option": n}`; the engine refuses one that is not) and an answer in its own words (`{"other": text}`,
/// [`device_words`]; allowed by Stefan 2026-12-29, told as [`crate::app::DECISION_OTHER`]). No `text` beside an option.
/// `if_match` is the version it read.
fn device_choice(map: &serde_json::Map<String, serde_json::Value>) -> bool {
    let Some(choice) = map.get("choice").and_then(serde_json::Value::as_object) else {
        return false;
    };
    map.get("if_match")
        .is_some_and(serde_json::Value::is_string)
        && choice.len() == 1
        && (choice.get("ok").and_then(serde_json::Value::as_bool) == Some(true)
            || choice
                .get("option")
                .and_then(serde_json::Value::as_u64)
                .is_some_and(|n| n >= 1)
            || choice
                .get("other")
                .and_then(serde_json::Value::as_str)
                .is_some_and(device_words))
}

/// The entry of a `meeting_capture` of a phone: a line of text (`text`, `task`, `decision`, `question`; its text and a
/// time, never a file), or a photo or a voice note (`photo`, `audio`) that names its file in the folder of its kind, as
/// the upload of a phone puts it (`kind=image` into `assets/images/`, `kind=audio` into `assets/audio/`): one plain name,
/// no folder below, no `..`. A board, a file elsewhere in the folder or anything else is not for a phone.
fn device_capture_entry(entry: &serde_json::Map<String, serde_json::Value>) -> bool {
    let kind = entry.get("kind").and_then(serde_json::Value::as_str);
    match kind {
        Some("text" | "task" | "decision" | "question") => entry
            .keys()
            .all(|k| matches!(k.as_str(), "kind" | "text" | "at")),
        Some(media @ ("photo" | "audio")) => {
            let folder = if media == "photo" {
                "assets/images/"
            } else {
                "assets/audio/"
            };
            entry
                .keys()
                .all(|k| matches!(k.as_str(), "kind" | "text" | "asset" | "at"))
                && entry
                    .get("asset")
                    .and_then(serde_json::Value::as_str)
                    .and_then(|asset| asset.strip_prefix(folder))
                    .is_some_and(plain_asset_name)
        }
        _ => false,
    }
}

/// A file name as the upload of the hub makes it (`appkit_hub::upload::clean_name`): letters, digits and `_ . -`, starting with a
/// letter, a digit or `_`, no `..`, at most 120 bytes; nothing of a path.
fn plain_asset_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 120
        && !name.contains("..")
        && name
            .chars()
            .next()
            .is_some_and(|c| c.is_alphanumeric() || c == '_')
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

/// For a request of a device: refuse it when one of its operations, or one of their fields, is not for devices, or
/// needs more than the level the device has now. `None` for the PC, and for a device that may do all of them.
fn device_refusal(
    st: &Shared,
    caller: Option<&Caller>,
    request: &serde_json::Value,
) -> Option<Response> {
    let id = match caller {
        Some(Caller::Pc) => return None,
        Some(Caller::Device(id)) => id,
        // No caller: no session (`is_device`), nothing is done.
        None => {
            return Some(error_body(
                StatusCode::UNAUTHORIZED,
                "unauthorized",
                "session required",
            ))
        }
    };
    // The guard let the session through a moment ago; a device that is gone since gets nothing.
    let has = st.devices.as_ref().and_then(|d| d.level_of(id));
    let ops = request["ops"].as_array().map_or(&[][..], Vec::as_slice);
    let mut needed = Level::Read;
    for op in ops {
        match op["op"].as_str().and_then(device_op_level) {
            Some(level) if device_op_shape(op) => needed = needed.max(level),
            _ => {
                return Some(error_body(
                    StatusCode::FORBIDDEN,
                    "not_for_devices",
                    "this operation, or one of its fields, is not released for devices",
                ))
            }
        }
        // An entry of a list is judged by the class of its list, which only the engine knows (`device_list_refusal`).
        if op["op"]
            .as_str()
            .is_some_and(device_cut::lists::is_entry_op)
        {
            continue;
        }
        // A task, or a new task's area, the phone may not see is not there for it (MOB-02).
        let area = device_cut::op_area(op);
        if !area.is_some_and(|area| device_cut::released(&st.rt().classes, area)) {
            return Some(not_found());
        }
        // The people of a meeting are ticked only where they may reach the phone: a public area, an internal one
        // with the settings' `meetings.internal_people` (fail closed).
        if op["op"] == "meeting_attend"
            && !area.is_some_and(|area| {
                device_cut::meeting_people(&st.rt().classes, area, super::meetings::release_of(st))
            })
        {
            return Some(error_body(
                StatusCode::FORBIDDEN,
                "not_for_devices",
                "the people of this meeting are not released for devices",
            ));
        }
        // A contact is written only where its data is released (public; internal with `meetings.internal_people`):
        // its result and its undo hold the old addresses and numbers (fail closed).
        if op["op"].as_str().is_some_and(|o| o.starts_with("contact_"))
            && !area.is_some_and(|area| {
                device_cut::contact_data(&st.rt().classes, area, super::meetings::release_of(st))
            })
        {
            return Some(error_body(
                StatusCode::FORBIDDEN,
                "not_for_devices",
                "the contacts of this area are not released for devices",
            ));
        }
    }
    match has {
        Some(has) if has >= needed => None,
        Some(_) => Some(error_body(
            StatusCode::FORBIDDEN,
            "level_too_low",
            "this device may not do this; the PC can raise its level",
        )),
        None => Some(error_body(
            StatusCode::UNAUTHORIZED,
            "unauthorized",
            "session required",
        )),
    }
}

/// The Trusted Types policy of the phone page, named in tasks-mobile (`src/lib/worker.ts`).
pub(super) const MOBILE_WORKER_POLICY: &str = "tasks-mobile-worker";

#[cfg(test)]
mod sort_words {
    use super::SORTS;
    use std::path::PathBuf;

    /// The quoted words between `open` and `close` that follow `marker` in `text`.
    fn words_after(text: &str, marker: &str, open: char, close: char) -> Vec<String> {
        let from = text
            .find(marker)
            .unwrap_or_else(|| panic!("{marker:?} not found"))
            + marker.len();
        let rest = &text[from..];
        let start = rest.find(open).expect("opening bracket") + 1;
        let end = rest[start..].find(close).expect("closing bracket");
        rest[start..start + end]
            .split(',')
            .map(|w| w.trim().trim_matches(|c| c == '"' || c == '\'').to_owned())
            .filter(|w| !w.is_empty())
            .collect()
    }

    fn repo_file(parts: &[&str]) -> String {
        let mut path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..");
        path.extend(parts);
        std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
    }

    #[test]
    fn the_words_of_the_hub_are_those_of_the_page() {
        let page = words_after(
            &repo_file(&["ui", "src", "lib", "sort.ts"]),
            "export const SORTS =",
            '[',
            ']',
        );
        assert_eq!(
            page, SORTS,
            "ui/src/lib/sort.ts and SORTS of the hub differ"
        );
    }

    /// The engine of the checkout the CI pins (`TASKS_ENGINE_DIR`); a machine without one skips this part.
    #[test]
    fn the_words_of_the_hub_are_those_of_the_engine() {
        let Some(dir) = std::env::var_os("TASKS_ENGINE_DIR") else {
            eprintln!("skipped: TASKS_ENGINE_DIR is not set");
            return;
        };
        let model = PathBuf::from(dir)
            .join("lua")
            .join("tasks_nvim")
            .join("model.lua");
        let text =
            std::fs::read_to_string(&model).unwrap_or_else(|e| panic!("{}: {e}", model.display()));
        let engine = words_after(&text, "M.SORTS =", '{', '}');
        assert_eq!(
            engine, SORTS,
            "model.SORTS of the engine and SORTS of the hub differ"
        );
    }

    #[test]
    fn the_choices_of_a_draft_are_the_engines_names_once_sorted_and_only_those_ai_desktop_takes() {
        use super::{draft_choices, DRAFT_LIST_MAX};
        use serde_json::json;
        let areas = json!({ "areas": [{ "name": "beta" }, { "name": "alpha.nvim" }, { "name": "with space" }] });
        let enums =
            json!({ "kind": ["task", "bug", "task"], "category": ["docs"], "prio": [1, 2] });
        let snapshot = json!({
            "tasks": [
                { "id": "gamma/a", "area": "gamma", "tags": ["ui", "ux", "ui"] },
                { "id": "beta/b", "area": "beta", "tags": ["..", "a b", ""] },
            ],
            "plans": [{ "id": "beta/plan-1" }, { "id": 7 }],
        });
        assert_eq!(
            draft_choices(&areas, &enums, &snapshot).unwrap(),
            json!({
                "areas": ["alpha.nvim", "beta", "gamma"],
                "kinds": ["bug", "task"],
                "tags": ["ui", "ux"],
                "categories": ["docs"],
                "plans": ["beta/plan-1"],
            })
        );
        // No more than ai-desktop takes in a list.
        let many: Vec<serde_json::Value> = (0..1500)
            .map(|i| json!({ "name": format!("a{i:04}") }))
            .collect();
        let cut = draft_choices(&json!({ "areas": many }), &enums, &json!({})).unwrap();
        assert_eq!(cut["areas"].as_array().unwrap().len(), DRAFT_LIST_MAX);
        assert!(
            cut.get("tags").is_none() && cut.get("plans").is_none(),
            "{cut}"
        );
        // A draft needs an area and a kind: an engine that names none gets no job.
        assert!(draft_choices(&json!({}), &enums, &json!({})).is_err());
        assert!(draft_choices(&areas, &json!({}), &snapshot).is_err());
        assert!(draft_choices(&areas, &json!(null), &json!(null)).is_err());
    }
}

#[cfg(test)]
mod claimant_rules {
    use super::take_claimant;

    #[test]
    fn a_name_of_a_claim_is_taken_from_the_end_and_anything_else_stays_in_the_query() {
        assert_eq!(
            take_claimant("id=a/b&by=ui:me@pc"),
            ("id=a/b", Some("ui:me@pc"))
        );
        assert_eq!(take_claimant("by=me"), ("", Some("me")));
        let long = format!("id=a/b&by={}", "x".repeat(65));
        for query in [
            "",
            "id=a/b",
            "id=a/b&by=",
            "id=a/b&by=a%20b",
            "by=me&id=a/b",
            long.as_str(),
        ] {
            assert_eq!(take_claimant(query), (query, None));
        }
    }
}

#[cfg(test)]
mod handoff_summary_rules {
    use super::handoff_summary;
    use serde_json::json;

    const JOB: &str = "0123456789abcdef";
    const GOOD: &str =
        "## Getan\n- x\n\n## Commits\nrepo@abc1234\n\n## Prüfungen\nCLEAN\n\n## Offen\nnothing\n";

    fn doc(markdown: &str) -> serde_json::Value {
        json!({ "summary": {
            "schema": "handoff-summary/1", "job_id": JOB, "date": "2026-11-23", "markdown": markdown
        } })
    }

    #[test]
    fn a_summary_that_keeps_the_rules_passes_as_it_is() {
        let got = handoff_summary(&doc(GOOD), JOB).unwrap();
        assert_eq!(got["markdown"], GOOD);
        assert_eq!(
            (got["job_id"].as_str(), got["date"].as_str()),
            (Some(JOB), Some("2026-11-23"))
        );
    }

    #[test]
    fn a_summary_that_breaks_a_rule_is_refused_with_its_reason() {
        let mut other_job = doc(GOOD);
        other_job["summary"]["job_id"] = json!("ffffffffffffffff");
        let mut schema = doc(GOOD);
        schema["summary"]["schema"] = json!("handoff-summary/2");
        let mut date = doc(GOOD);
        date["summary"]["date"] = json!("23.11.2026");
        for (name, d, part) in [
            ("another job", other_job, "another job"),
            ("schema", schema, "schema"),
            ("date", date, "YYYY-MM-DD"),
            (
                "too long",
                doc(&format!("{GOOD}{}", "x".repeat(4096))),
                "4 KiB",
            ),
            (
                "control",
                doc(&GOOD.replace("nothing", "no\u{1b}[31mthing")),
                "control",
            ),
            (
                "heading",
                doc(&GOOD.replace("## Offen", "Offen")),
                "headings",
            ),
            (
                "order",
                doc("## Commits\n## Getan\n## Prüfungen\n## Offen\n"),
                "headings",
            ),
            ("none", json!({ "summary_error": "no block" }), "no block"),
            ("neither", json!({}), "no summary"),
        ] {
            let why = handoff_summary(&d, JOB).expect_err(name);
            assert!(why.contains(part), "{name}: {why}");
        }
    }

    #[test]
    fn the_reason_an_agent_run_left_is_cleaned_of_control_characters() {
        let why = handoff_summary(&json!({ "summary_error": "a\u{7}b\nc" }), JOB).unwrap_err();
        assert_eq!(why, "abc");
    }
}

#[cfg(test)]
mod held_walk_rules {
    use super::*;
    use serde_json::json;

    fn walk(n: usize, size: usize) -> DeviceFinished {
        let long = "x".repeat(size);
        DeviceFinished {
            head: serde_json::Map::new(),
            items: (0..n)
                .map(|i| json!({ "id": format!("a/f{i:05}"), "title": long }))
                .collect(),
            partial: false,
        }
    }

    fn ids(page: &FinishedPage) -> Vec<String> {
        page.items
            .iter()
            .map(|t| t["id"].as_str().unwrap_or_default().to_owned())
            .collect()
    }

    /// A walk larger than one entry may be is held in pieces; a page that spans two pieces, the last page and a page
    /// past the end are cut from them.
    #[test]
    fn a_large_walk_is_held_in_pieces_and_paged_across_them() {
        let read = walk(300, 20 * 1024);
        let (starts, pieces) = finished_pieces(&read.items);
        assert!(pieces.len() > 1);
        assert!(pieces.iter().all(|p| p.len() <= FINISHED_PIECE));
        let mut details = Details::default();
        let epoch = details.epoch;
        hold_walk(
            &mut details,
            epoch,
            "rev:1",
            "q",
            &read,
            finished_pieces(&read.items),
        );
        let across = starts[1] - 1;
        let page = held_page(&mut details, "rev:1", "q", across, 3).unwrap();
        assert_eq!(
            ids(&page),
            (across..across + 3)
                .map(|i| format!("a/f{i:05}"))
                .collect::<Vec<_>>()
        );
        assert_eq!(page.total, 300);
        let last = held_page(&mut details, "rev:1", "q", 295, 100).unwrap();
        assert_eq!(ids(&last).len(), 5);
        let past = held_page(&mut details, "rev:1", "q", 400, 100).unwrap();
        assert!(past.items.is_empty());
        assert_eq!(past.total, 300);
        // A piece gone, even one the page does not need: the walk is not held, the page is read anew.
        let entry = details.get_within("rev:1", "q", DETAILS_TTL).unwrap();
        let held: HeldWalk = serde_json::from_slice(&entry).unwrap();
        let last_piece = held.starts.len() - 1;
        details.remove_piece_for_test(&piece_key("q", held.walk, last_piece));
        assert!(held_page(&mut details, "rev:1", "q", 0, 3).is_none());
    }

    /// A walk larger than the whole table is not held, and what the table held before stays.
    #[test]
    fn a_walk_over_the_budget_is_not_held_and_pushes_nothing_out() {
        let mut details = Details::default();
        details.put("rev:1", "a/t", Bytes::from_static(b"a task document"));
        let read = walk(900, 20 * 1024);
        let epoch = details.epoch;
        hold_walk(
            &mut details,
            epoch,
            "rev:1",
            "q",
            &read,
            finished_pieces(&read.items),
        );
        assert!(held_page(&mut details, "rev:1", "q", 0, 3).is_none());
        assert_eq!(
            details.get_within("rev:1", "a/t", DETAILS_TTL),
            Some(Bytes::from_static(b"a task document"))
        );
        assert_eq!(details.order.len(), 1);
    }

    /// A write since the question (`epoch`) holds nothing of the walk.
    #[test]
    fn a_walk_asked_before_a_write_is_not_held() {
        let mut details = Details::default();
        let asked = details.epoch;
        details.forget();
        let read = walk(10, 10);
        hold_walk(
            &mut details,
            asked,
            "rev:1",
            "q",
            &read,
            finished_pieces(&read.items),
        );
        assert!(held_page(&mut details, "rev:1", "q", 0, 10).is_none());
        assert_eq!(details.bytes, 0);
    }
}

/// Whether a request of `ops` changes the calendar entries that are no meetings, or their types: what is held of them
/// (`server/time.rs`) is old then.
fn writes_time(request: &serde_json::Value) -> bool {
    request
        .get("ops")
        .and_then(serde_json::Value::as_array)
        .is_some_and(|ops| {
            ops.iter().any(|op| {
                op.get("op")
                    .and_then(serde_json::Value::as_str)
                    .is_some_and(|name| name.starts_with("time_"))
            })
        })
}

#[cfg(test)]
mod time_type_ops {
    use super::{
        check_ops_request, device_op_fields, device_op_level, device_op_shape, writes_time, Level,
    };
    use serde_json::json;

    #[test]
    fn the_page_may_change_the_types_of_the_entries_but_a_phone_may_not() {
        for op in [
            "time_type_set",
            "time_type_remove",
            "time_category_set",
            "time_category_remove",
            "time_log",
        ] {
            let body = json!({ "schema": "tasks-ops/1", "ops": [{ "op": op, "id": "club", "if_match": "" }] });
            let checked = check_ops_request(body.to_string().as_bytes());
            assert!(checked.is_ok(), "{op}: {checked:?}");
            assert_eq!(device_op_level(op), None, "{op}");
            assert!(device_op_fields(op).is_empty(), "{op}");
        }
    }

    #[test]
    fn a_phone_begins_and_ends_work_and_writes_nothing_else_of_an_entry() {
        assert_eq!(device_op_level("time_add"), Some(Level::Create));
        assert_eq!(device_op_level("time_set"), Some(Level::Change));
        for op in ["time_remove", "time_import"] {
            assert_eq!(device_op_level(op), None, "{op}");
        }
        let add = |entry: serde_json::Value| json!({ "op": "time_add", "area": "a", "date": "2026-12-28", "entry": entry });
        let work = |rest: serde_json::Value| {
            let mut entry = json!({ "type": "work", "start": "08:00" });
            entry
                .as_object_mut()
                .unwrap()
                .extend(rest.as_object().unwrap().clone());
            add(entry)
        };
        let set = |id: &str, patch: serde_json::Value| json!({ "op": "time_set", "id": id, "patch": patch, "if_match": "e" });
        for good in [
            work(json!({ "open": true })),
            work(json!({ "end": "09:30" })),
            work(json!({ "end": "24:00" })),
            set("a/2026-12-28#1", json!({ "end": "17:05" })),
        ] {
            assert!(device_op_shape(&good), "{good}");
        }
        for bad in [
            work(json!({})),
            work(json!({ "open": false })),
            work(json!({ "open": true, "end": "09:00" })),
            work(json!({ "open": true, "title": "a case" })),
            work(json!({ "end": "9:30" })),
            work(json!({ "end": "25:00" })),
            work(json!({ "end": "+9:30" })),
            work(json!({ "start": "24:00", "open": true })),
            work(json!({ "type": "absence", "open": true })),
            json!({ "op": "time_add", "area": "a", "date": "today", "entry": { "type": "work", "start": "08:00", "open": true } }),
            json!({ "op": "time_add", "id": "a/2026-12-28", "date": "2026-12-28", "entry": { "type": "work", "start": "08:00", "open": true } }),
            json!({ "op": "time_add", "area": "a", "date": "2026-12-28", "calendar": "study", "entry": { "type": "work", "start": "08:00", "open": true } }),
            set("a/2026-12-28#1", json!({})),
            set("a/2026-12-28#1", json!({ "end": null })),
            set("a/2026-12-28#1", json!({ "end": "17:05", "title": "x" })),
            set("a/2026-12-28#1", json!({ "start": "07:00" })),
            set("a/STUDY/2026-12-28#1", json!({ "end": "17:05" })),
            set("a/2026-12-28", json!({ "end": "17:05" })),
            set("a/2026-12-28#", json!({ "end": "17:05" })),
            json!({ "op": "time_set", "id": "a/2026-12-28#1", "patch": { "end": "17:05" } }),
        ] {
            assert!(!device_op_shape(&bad), "{bad}");
        }
    }

    #[test]
    fn a_write_of_the_entries_or_their_types_is_known_by_its_operation() {
        let of = |op: &str| json!({ "ops": [{ "op": "set" }, { "op": op }] });
        for op in ["time_type_set", "time_category_remove", "time_add"] {
            assert!(writes_time(&of(op)), "{op}");
        }
        assert!(!writes_time(&of("done")));
        assert!(!writes_time(&json!({})));
    }
}

#[cfg(test)]
mod claim_ops {
    use super::{check_ops_request, device_op_level};
    use serde_json::json;

    #[test]
    fn the_page_may_claim_and_release_a_task_but_a_phone_may_not() {
        for op in ["claim", "release"] {
            let body = json!({ "schema": "tasks-ops/1", "ops": [{ "op": op, "id": "a/x", "by": "me@pc" }] });
            let checked = check_ops_request(body.to_string().as_bytes());
            assert!(checked.is_ok(), "{op}: {checked:?}");
            assert_eq!(
                device_op_level(op),
                None,
                "{op} is not released for devices"
            );
        }
    }
}

#[cfg(test)]
mod path_draft_ops {
    use super::{check_ops_request, device_op_fields, device_op_level, device_op_shape};
    use serde_json::json;

    #[test]
    fn the_page_may_make_a_path_of_a_draft_but_a_phone_never() {
        let body = json!({ "schema": "tasks-ops/1", "dry_run": true,
            "ops": [{ "op": "path_from_draft", "area": "a", "text": "---\ntitle: x\n---\n" }] });
        let checked = check_ops_request(body.to_string().as_bytes());
        assert!(checked.is_ok(), "{checked:?}");
        // closed for a device on every level and in every shape, however small the draft
        assert_eq!(device_op_level("path_from_draft"), None);
        assert!(device_op_fields("path_from_draft").is_empty());
        let op = json!({ "op": "path_from_draft", "area": "a", "text": "x" });
        assert!(!device_op_shape(&op));
    }
}

#[cfg(test)]
mod list_ops {
    use super::{device_op_level, device_op_shape, Level};
    use serde_json::json;

    #[test]
    fn a_phone_adds_and_ticks_an_entry_and_does_nothing_else_to_a_list() {
        assert_eq!(device_op_level("entry_add"), Some(Level::Create));
        assert_eq!(device_op_level("entry_set"), Some(Level::Change));
        for op in [
            "checklist_new",
            "checklist_set",
            "checklist_delete",
            "entry_delete",
            "entry_move",
            "entry_relist",
            "entry_promote",
            "entry_from_item",
            "entry_to_item",
        ] {
            assert_eq!(device_op_level(op), None, "{op} stays on the PC");
        }
    }

    #[test]
    fn the_text_of_an_entry_may_run_over_lines_but_a_title_and_a_tag_may_not() {
        let shape = |op: serde_json::Value| device_op_shape(&op);
        assert!(shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "body": "one\r\ntwo\tx\nthree" })
        ));
        assert!(shape(
            json!({ "op": "entry_set", "id": "_list-a/x", "body": "one\ntwo" })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t\nu" })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "tags": ["a\nb"] })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "body": "bell\u{7}" })
        ));
        assert!(!shape(
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "body": "esc\u{1b}[0m" })
        ));
    }

    #[test]
    fn a_phone_cannot_write_the_class_of_a_list_by_any_operation() {
        for op in [
            json!({ "op": "checklist_set", "id": "_list-a", "class": "public" }),
            json!({ "op": "checklist_set", "id": "_list-a", "patch": { "class": "public" } }),
            json!({ "op": "entry_add", "list": "_list-a", "title": "t", "class": "public" }),
            json!({ "op": "entry_set", "id": "_list-a/e", "done": true, "class": "public" }),
            json!({ "op": "set", "id": "_list-a", "patch": { "class": "public" } }),
        ] {
            let name = op["op"].as_str().unwrap();
            let allowed = device_op_level(name).is_some() && device_op_shape(&op);
            assert!(!allowed, "{op}");
        }
    }
}

#[cfg(test)]
mod named_by_limit_tests {
    use super::guard_rules;

    /// The read of the finished tasks that name a document must not be cut off by the guard's 30 s.
    #[test]
    fn who_names_a_document_may_take_as_long_as_the_other_scans() {
        let rules = guard_rules();
        let limit = rules.long_limit("/api/tasks/report_named_by");
        assert!(limit.is_some());
        assert_eq!(limit, rules.long_limit("/api/tasks/finished"));
        assert_eq!(rules.long_limit("/api/tasks/report"), None);
    }
}

#[cfg(test)]
mod phone_order_and_decision_ops {
    use super::{device_op_level, device_op_shape, Level};
    use serde_json::{json, Value};

    #[test]
    fn a_phone_moves_a_task_only_in_the_working_order_of_its_own_area() {
        assert_eq!(device_op_level("reorder"), Some(Level::Change));
        let good = json!({ "op": "reorder", "id": "a/x", "before": "a/y", "basis": "work_order",
            "area": "a", "if_match": "e" });
        assert!(device_op_shape(&good));
        let with = |key: &str, value: Value| {
            let mut op = good.clone();
            op[key] = value;
            op
        };
        for bad in [
            with("basis", json!("plan")),
            with("basis", Value::Null),
            // another area (an area group, a private area) than the one of the task: it would number its tasks
            with("area", json!("b")),
            with("area", Value::Null),
            with("id", json!("b/x")),
            with("before", json!("b/y")),
            with("after", json!("b/y")),
            with("before", json!(1)),
            with("if_match", Value::Null),
            with("group", json!("doing|1")),
        ] {
            assert!(!device_op_shape(&bad), "{bad}");
        }
    }

    #[test]
    fn a_phone_picks_an_answer_that_is_there_or_writes_one_text_of_its_own() {
        assert_eq!(device_op_level("decision_answer"), Some(Level::Change));
        let of = |choice: Value| json!({ "op": "decision_answer", "id": "a/dec/x", "choice": choice, "if_match": "e" });
        for good in [
            json!({ "ok": true }),
            json!({ "option": 2 }),
            json!({ "other": "my own words" }),
            json!({ "other": "two\nlines" }),
            json!({ "other": "\u{e4}".repeat(2000) }),
        ] {
            assert!(device_op_shape(&of(good.clone())), "{good}");
        }
        for bad in [
            json!({ "other": "" }),
            json!({ "other": " \n " }),
            json!({ "other": "a".repeat(2001) }),
            json!({ "other": "a\u{1b}[31m" }),
            json!({ "other": "a\u{85}b" }),
            json!({ "other": 1 }),
            json!({ "other": "mine", "option": 1 }),
            json!({ "other": "mine", "text": "and why" }),
            json!({ "option": 1, "text": "and why" }),
            json!({ "ok": true, "option": 1 }),
            json!({ "ok": false }),
            json!({ "option": 0 }),
            json!({ "option": -1 }),
            json!({ "option": "1" }),
            json!({}),
            json!("ok"),
        ] {
            assert!(!device_op_shape(&of(bad.clone())), "{bad}");
        }
        let mut follow = of(json!({ "option": 2 }));
        follow["follow"] = json!("A title of the phone");
        assert!(!device_op_shape(&follow), "no title of a task");
        let mut unread = of(json!({ "ok": true }));
        unread.as_object_mut().unwrap().remove("if_match");
        assert!(!device_op_shape(&unread), "the version that was read");
    }

    #[test]
    fn a_phone_says_of_a_question_only_whether_it_was_known() {
        assert_eq!(device_op_level("question_answer"), Some(Level::Change));
        let good = json!({ "op": "question_answer", "id": "a/p", "key": "e9a101d1fe8eea39", "known": false });
        assert!(device_op_shape(&good));
        let with = |key: &str, value: Value| {
            let mut op = good.clone();
            op[key] = value;
            op
        };
        for bad in [
            // what the person typed as an answer never goes, under no name
            with("text", json!("my answer")),
            with("answer", json!("my answer")),
            with("note", json!("x")),
            with("today", json!("2026-01-01")),
            with("if_match", json!("e")),
            with("by", json!("someone")),
            with("known", json!("yes")),
            with("known", json!(1)),
            with("known", Value::Null),
            with("key", json!("")),
            with("key", json!("e9a101d1fe8eea3")),
            with("key", json!("e9a101d1fe8eea399")),
            with("key", json!("../../secret/p.m")),
            with("key", json!(1)),
            with("id", json!(["a/p"])),
        ] {
            assert!(!device_op_shape(&bad), "{bad}");
        }
        for missing in ["id", "key", "known"] {
            let mut op = good.clone();
            op.as_object_mut().unwrap().remove(missing);
            assert!(!device_op_shape(&op), "without {missing}");
        }
    }
}

#[cfg(test)]
mod held_naming_rules {
    use super::{held_naming, Bytes, Details, DETAILS_TTL};

    #[test]
    fn a_watched_vault_keeps_what_is_held_and_an_unwatched_one_lets_it_run_out() {
        let mut details = Details::default();
        details.put("rev:1", "k", Bytes::from_static(br#"{"total":1}"#));
        let entry = details.docs.get_mut("k").expect("held");
        entry.0 = std::time::Instant::now()
            .checked_sub(DETAILS_TTL * 2)
            .expect("a machine that runs for a minute");
        assert!(held_naming(&mut details, "rev:1", "k", true).is_some());
        assert!(held_naming(&mut details, "rev:1", "k", false).is_none());
        assert!(held_naming(&mut details, "rev:2", "k", true).is_none());
    }
}
