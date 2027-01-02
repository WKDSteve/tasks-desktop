//! The route of the calendar entries that are no meetings (`<area>/TIME/<day>.md` of the engine, capability
//! `time_entries`): the entries of a window of days with their sums per day and type, as the engine wrote them. The
//! page draws them as a layer of the calendar and computes nothing (WEB-13). The writes are the operations `time_add`,
//! `time_set`, `time_remove` and `time_import` of `ops`.
//!
//! Not for devices: a calendar entry is a record of the person's own day (work on a case, an absence). The guard lets no
//! paired phone through to these routes; the handlers refuse one all the same (the second wall). The one exception is
//! `worktime`: the work entries of one day of the released areas, their times alone, for "Work from now" and "End now" on
//! the phone (its writes: `device_op_shape`).

use super::*;

/// The keys of the query of `time_entries`.
const TIME_QUERY: [&str; 7] = [
    "since", "until", "area", "type", "tag", "source", "calendar",
];

/// The longest window, in days (the engine's `MAX_DAYS`).
const MAX_DAYS: i64 = 400;

fn bad_query(why: &str) -> Response {
    error_body(StatusCode::BAD_REQUEST, "bad_query", why)
}

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "calendar entries are not for paired devices",
    )
}

/// A word of a tag or a source: letters, digits, `_`, `.`, `-` (the engine's `is_tag`, `is_source`).
fn plain_word(s: &str, max: usize) -> bool {
    !s.is_empty()
        && s.len() <= max
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

/// The question of `time_entries` from its query; `Err`: why it is refused.
pub(super) fn time_request(query: Option<&str>) -> Result<serde_json::Value, &'static str> {
    let params = parse_query(query, &TIME_QUERY)?;
    let mut request = serde_json::Map::new();
    let mut days = Vec::new();
    for key in ["since", "until"] {
        let Some(day) = params.get(key) else {
            return Err("since and until are needed, days YYYY-MM-DD");
        };
        let Some(n) = crate::schedule::day_of(day) else {
            return Err("since and until are days, YYYY-MM-DD");
        };
        days.push(n);
        request.insert(key.to_owned(), json!(day));
    }
    // whole days from since to until (jiff counts in days for a civil date)
    let span = i64::from(
        days[0]
            .until(days[1])
            .map_err(|_| "since and until are days, YYYY-MM-DD")?
            .get_days(),
    );
    if span < 0 {
        return Err("since is after until");
    }
    if span + 1 > MAX_DAYS {
        return Err("a window holds 400 days at most");
    }
    if let Some(area) = params.get("area") {
        if crate::config::valid_area_name(area).is_err() {
            return Err("area is not a name");
        }
        request.insert("area".to_owned(), json!(area));
    }
    if let Some(kind) = params.get("type") {
        // Only the form is judged here: which types there are is the engine's word (`time_types`), and it refuses one
        // it does not know.
        if !plain_word(kind, 40) {
            return Err("type holds letters, digits, _ . - only");
        }
        request.insert("type".to_owned(), json!(kind));
    }
    if let Some(tag) = params.get("tag") {
        if !plain_word(tag, 60) {
            return Err("tag holds letters, digits, _ . - only");
        }
        request.insert("tag".to_owned(), json!(tag));
    }
    if let Some(source) = params.get("source") {
        if !plain_word(source, 40) {
            return Err("source holds letters, digits, _ . - only");
        }
        request.insert("source".to_owned(), json!(source));
    }
    if let Some(calendar) = params.get("calendar") {
        // the private study time instead of the work time (capability `time_study`); one read never holds both
        if calendar != "work" && calendar != "study" {
            return Err("calendar is work or study");
        }
        request.insert("calendar".to_owned(), json!(calendar));
    }
    Ok(serde_json::Value::Object(request))
}

/// The key an answer about the calendar entries is held under: the question, and how many changes of the day files the
/// watcher has seen. The day files are in no `rev` of the engine; a day file changed outside the hub gives a new key,
/// so the next question reads it (a change while the engine is asked leaves the answer under the old key, which nobody
/// asks for again). A window that holds today also names the minute of now: an open entry of today (capability
/// `time_open_entries`) counts up to now, so its answer is held for that minute only.
pub(super) fn time_key(st: &Shared, what: &str, request: &serde_json::Value) -> String {
    let seen = st.rt().time_seen.load(std::sync::atomic::Ordering::Relaxed);
    let now = jiff::Zoned::now();
    let live = live_minute(
        request,
        &now.date().to_string(),
        &now.strftime("%H:%M").to_string(),
    );
    format!("{what} {seen} {request}{live}")
}

/// What the key of [`time_key`] takes in of now: the minute (` now=HH:MM`) when the window of `request` holds `today`,
/// else nothing (a window of days gone by or to come does not change with the clock).
fn live_minute(request: &serde_json::Value, today: &str, minute: &str) -> String {
    let day = |key: &str| request.get(key).and_then(serde_json::Value::as_str);
    match (day("since"), day("until")) {
        (Some(since), Some(until)) if since <= today && today <= until => format!(" now={minute}"),
        _ => String::new(),
    }
}

/// `GET /api/tasks/time_entries?since=&until=&area=&type=&tag=&source=&calendar=`: the calendar entries of the window
/// (`tasks.time_entries`). A window is always named on both ends, so the answer is held for the state of the vault and
/// the changes of the day files seen ([`time_key`]).
pub(super) async fn time_entries(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let request = match time_request(query.as_deref()) {
        Ok(r) => r,
        Err(why) => return bad_query(why),
    };
    match ask_held(
        &st,
        false,
        &time_key(&st, "time_entries", &request),
        Calls::TimeEntries,
        Some(&request),
    )
    .await
    {
        Ok(text) => json_response(StatusCode::OK, text, None),
        Err(response) => response,
    }
}

/// The question of `worktime` from its query: one day, asked as a window of the entries of the type `work` in the work
/// time (never the private study time); `Err`: why it is refused.
fn worktime_request(query: Option<&str>) -> Result<serde_json::Value, &'static str> {
    let params = parse_query(query, &["date"])?;
    let Some(day) = params.get("date") else {
        return Err("date is needed, a day YYYY-MM-DD");
    };
    if crate::schedule::day_of(day).is_none() {
        return Err("date is a day, YYYY-MM-DD");
    }
    Ok(json!({ "since": day, "until": day, "type": "work" }))
}

/// `GET /api/tasks/worktime?date=`: the work entries of a day in the released areas with their times, the running one
/// (`open`) among them, and the version of their day (`device_cut::worktime`): no title, tag or note, no other type. The
/// day is the one on the clock of the person, which the phone names. For a paired phone; the page of the PC reads
/// `time_entries`, and is given the same cut here.
pub(super) async fn worktime(State(st): State<Arc<Shared>>, RawQuery(query): RawQuery) -> Response {
    let request = match worktime_request(query.as_deref()) {
        Ok(r) => r,
        Err(why) => return bad_query(why),
    };
    match ask_held(
        &st,
        false,
        &time_key(&st, "time_entries", &request),
        Calls::TimeEntries,
        Some(&request),
    )
    .await
    {
        Ok(text) => {
            let doc = serde_json::from_str::<serde_json::Value>(&text).unwrap_or_default();
            let cut = device_cut::worktime(&st.rt().classes, &doc);
            json_response(StatusCode::OK, cut.to_string(), None)
        }
        Err(response) => response,
    }
}

/// The keys of the query of `time_stats` and `time_by_path`.
const STATS_QUERY: [&str; 3] = ["since", "until", "area"];

/// The question of `time_stats` from its query: a window named on both ends (at most 400 days, as `time_entries`) and
/// an area; `Err`: why it is refused.
pub(super) fn stats_request(query: Option<&str>) -> Result<serde_json::Value, &'static str> {
    let params = parse_query(query, &STATS_QUERY)?;
    // The window is judged as the one of `time_entries`; only the keys differ. The values are plain text cut at `&`
    // (`parse_query` decodes nothing), so none brings a key of its own into the query made here.
    let mut window = String::new();
    for key in ["since", "until", "area"] {
        if let Some(value) = params.get(key) {
            if !window.is_empty() {
                window.push('&');
            }
            window.push_str(key);
            window.push('=');
            window.push_str(value);
        }
    }
    time_request(Some(&window))
}

/// `GET /api/tasks/time_stats?since=&until=&area=`: the figures of the calendar entries of the window
/// (`tasks.time_stats`), held for the state of the vault and the changes of the day files like `time_entries`. Not for a
/// paired phone.
pub(super) async fn time_stats(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let request = match stats_request(query.as_deref()) {
        Ok(r) => r,
        Err(why) => return bad_query(why),
    };
    match ask_held(
        &st,
        false,
        &time_key(&st, "time_stats", &request),
        Calls::TimeStats,
        Some(&request),
    )
    .await
    {
        Ok(text) => json_response(StatusCode::OK, text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/time_by_path?since=&until=&area=`: the recorded time per learning path of the window
/// (`tasks.time_by_path`), from the work time and from the private study time apart. Asked, judged and held as
/// `time_stats`. Not for a paired phone.
pub(super) async fn time_by_path(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let request = match stats_request(query.as_deref()) {
        Ok(r) => r,
        Err(why) => return bad_query(why),
    };
    match ask_held(
        &st,
        false,
        &time_key(&st, "time_by_path", &request),
        Calls::TimeByPath,
        Some(&request),
    )
    .await
    {
        Ok(text) => json_response(StatusCode::OK, text, None),
        Err(response) => response,
    }
}

/// `GET /api/tasks/time_type_list`: the types and categories of the calendar entries, those of the vault's own
/// `time-types.json` among them, and what of that file does not hold (`tasks.time_type_list`). A read without
/// parameters, held until the watcher sees a change of that file or of a day file. Not for a paired phone.
pub(super) async fn time_type_list(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    if let Some(response) = no_query(query.as_deref()) {
        return response;
    }
    let seen = st.rt().time_seen.load(std::sync::atomic::Ordering::Relaxed);
    let key = format!("time_type_list {seen}");
    match ask_held(&st, false, &key, Calls::TimeTypeList, None).await {
        Ok(text) => json_response(StatusCode::OK, text, None),
        Err(response) => response,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_window_that_holds_today_is_held_for_the_minute_only() {
        let window = |since: &str, until: &str| json!({ "since": since, "until": until });
        assert_eq!(
            live_minute(&window("2026-12-14", "2026-12-20"), "2026-12-16", "09:31"),
            " now=09:31"
        );
        assert_eq!(
            live_minute(&window("2026-12-16", "2026-12-16"), "2026-12-16", "09:31"),
            " now=09:31"
        );
        assert_eq!(
            live_minute(&window("2026-12-01", "2026-12-15"), "2026-12-16", "09:31"),
            "",
            "days gone by do not change with the clock"
        );
        assert_eq!(
            live_minute(&window("2026-12-17", "2026-12-31"), "2026-12-16", "09:31"),
            ""
        );
        assert_eq!(live_minute(&json!({}), "2026-12-16", "09:31"), "");
    }

    #[test]
    fn the_query_of_worktime_is_one_day_and_asks_for_work_alone() {
        assert_eq!(
            worktime_request(Some("date=2026-12-28")),
            Ok(json!({ "since": "2026-12-28", "until": "2026-12-28", "type": "work" }))
        );
        for bad in [
            None,
            Some(""),
            Some("date=today"),
            Some("date=2026-12-28&type=absence"),
            Some("date=2026-12-28&calendar=study"),
            Some("date=2026-12-28&area=lib"),
        ] {
            assert!(worktime_request(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn the_query_of_time_stats_is_a_window_and_an_area_or_is_refused() {
        assert_eq!(
            stats_request(Some("since=2026-01-01&until=2026-12-31&area=Zeit")),
            Ok(json!({ "since": "2026-01-01", "until": "2026-12-31", "area": "Zeit" }))
        );
        assert_eq!(
            stats_request(Some("until=2026-12-31&since=2026-12-01")),
            Ok(json!({ "since": "2026-12-01", "until": "2026-12-31" }))
        );
        assert_eq!(
            stats_request(Some("since=2026-12-01")),
            Err("since and until are needed, days YYYY-MM-DD")
        );
        assert_eq!(
            stats_request(Some("since=2025-01-01&until=2026-12-01")),
            Err("a window holds 400 days at most")
        );
        assert_eq!(
            stats_request(Some("since=2026-12-01&until=2026-12-01&area=../x")),
            Err("area is not a name")
        );
        // the filters of the entries are no keys of the figures
        assert!(stats_request(Some("since=2026-12-01&until=2026-12-01&type=work")).is_err());
        // the figures know the work time only: no calendar is chosen for them
        assert!(stats_request(Some("since=2026-12-01&until=2026-12-01&calendar=study")).is_err());
        // a value that would smuggle a key of its own in is refused before a query is made of it
        assert_eq!(
            stats_request(Some("since=2026-12-01%26type%3Dwork&until=2026-12-01")),
            Err("a query value is not plain text")
        );
    }

    #[test]
    fn the_query_of_time_entries_becomes_the_engine_s_question_or_is_refused() {
        assert_eq!(
            time_request(Some(
                "since=2026-12-01&until=2026-12-07&area=Zeit&type=absence&tag=sap-1&source=casedesk"
            )),
            Ok(json!({
                "since": "2026-12-01", "until": "2026-12-07", "area": "Zeit", "type": "absence",
                "tag": "sap-1", "source": "casedesk"
            }))
        );
        assert_eq!(
            time_request(Some("since=2026-12-01&until=2026-12-01")),
            Ok(json!({ "since": "2026-12-01", "until": "2026-12-01" }))
        );
        assert_eq!(
            time_request(None),
            Err("since and until are needed, days YYYY-MM-DD")
        );
        assert_eq!(
            time_request(Some("since=2026-12-01")),
            Err("since and until are needed, days YYYY-MM-DD")
        );
        assert_eq!(
            time_request(Some("since=2026-12-01&until=1.12.")),
            Err("since and until are days, YYYY-MM-DD")
        );
        assert_eq!(
            time_request(Some("since=2026-12-02&until=2026-12-01")),
            Err("since is after until")
        );
        assert_eq!(
            time_request(Some("since=2025-01-01&until=2026-12-01")),
            Err("a window holds 400 days at most")
        );
        // A type the hub does not know goes to the engine, which refuses it or (a new one) answers.
        assert_eq!(
            time_request(Some("since=2026-12-01&until=2026-12-01&type=flex_time")),
            Ok(json!({ "since": "2026-12-01", "until": "2026-12-01", "type": "flex_time" }))
        );
        // the private study time is asked for by its name, and only the two calendars of the engine are
        for calendar in ["work", "study"] {
            assert_eq!(
                time_request(Some(&format!(
                    "since=2026-12-01&until=2026-12-01&calendar={calendar}"
                ))),
                Ok(json!({ "since": "2026-12-01", "until": "2026-12-01", "calendar": calendar }))
            );
        }
        for bad in ["calendar=meetings", "calendar=Study", "calendar="] {
            assert!(
                time_request(Some(&format!("since=2026-12-01&until=2026-12-01&{bad}"))).is_err(),
                "{bad}"
            );
        }
        for bad in ["type=a/b".to_owned(), format!("type={}", "a".repeat(41))] {
            assert_eq!(
                time_request(Some(&format!("since=2026-12-01&until=2026-12-01&{bad}"))),
                Err("type holds letters, digits, _ . - only"),
                "{bad}"
            );
        }
        for kind in [
            "meeting",
            "customer_call",
            "internal_call",
            "online_meeting",
            "lunch_break",
            "pto",
            "vacation",
            "paid_absence",
            "unpaid",
        ] {
            assert!(
                time_request(Some(&format!(
                    "since=2026-12-01&until=2026-12-01&type={kind}"
                )))
                .is_ok(),
                "{kind}"
            );
        }
        assert_eq!(
            time_request(Some("since=2026-12-01&until=2026-12-01&tag=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")),
            Err("tag holds letters, digits, _ . - only")
        );
        assert_eq!(
            time_request(Some("since=2026-12-01&until=2026-12-01&area=../x")),
            Err("area is not a name")
        );
        assert!(time_request(Some("since=2026-12-01&until=2026-12-01&limit=5")).is_err());
    }
}
