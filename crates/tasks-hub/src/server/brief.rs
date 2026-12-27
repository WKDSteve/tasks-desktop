//! `GET /api/tasks/brief?since=&until=`: the short report of a span (seconds since 1970). The page of the PC only: the
//! commits, headlines and texts of a span are no business of a phone.

use std::collections::{BTreeMap, HashSet};

use super::*;
use crate::brief::{self, Kind};
use crate::repos::commits;

pub(super) async fn brief(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "the short report is shown on the PC only",
        );
    }
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_request", why);
    let q = match parse_query(query.as_deref(), &["since", "until"]) {
        Ok(q) => q,
        Err(why) => return bad(why),
    };
    let seconds = |key: &str| {
        q.get(key)
            .filter(|v| !v.is_empty() && v.len() <= 11 && v.bytes().all(|b| b.is_ascii_digit()))
            .and_then(|v| v.parse::<u64>().ok())
    };
    let (Some(since), Some(until)) = (seconds("since"), seconds("until")) else {
        return bad("since and until are seconds since 1970");
    };
    if since >= until || until - since > brief::MAX_SPAN {
        return bad("since comes before until, at most 32 days before");
    }
    let rt = st.rt();
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    if crate::repo_text::of_work(&vault) {
        return error_body(
            StatusCode::NOT_FOUND,
            "brief_unavailable",
            "there is no short report of a vault of the work",
        );
    }
    let mut repos = Vec::new();
    let mut releases = Vec::new();
    let mut releases_unread = 0_u32;
    let mut failed = 0_u32;
    let mut tasks = serde_json::Value::Null;
    if let Some(status) = rt.repo_status.clone() {
        if let Ok(log) = commits::file_changes(&status, &vault, since, until).await {
            let (new, done) = brief::task_counts(&log);
            tasks = json!({ "new": new, "done": done });
        }
        if let Some(store) = rt.repos.clone() {
            let areas = super::repos::area_names(&st).await;
            let doc = store.document(&areas, &rt.classes);
            let mut read = tokio::task::JoinSet::new();
            for (id, name, folder) in store.all() {
                let status = Arc::clone(&status);
                let workstation = super::repos::on_workstation();
                let area = doc["repos"][&id]["area"].as_str().map(str::to_owned);
                let titles = brief::headlines_allowed(&name, &folder, area.as_deref(), &rt.classes);
                read.spawn(async move {
                    let commits =
                        commits::subjects(&status, &folder, since, until, workstation).await;
                    // A repo whose headlines are not shown is not asked for its versions either.
                    let tags = if titles {
                        commits::version_tags(&status, &folder, since, until, workstation).await
                    } else {
                        Ok(Vec::new())
                    };
                    (id, name, titles, commits, tags)
                });
            }
            let mut answered = BTreeMap::new();
            while let Some(one) = read.join_next().await {
                if let Ok((id, name, titles, commits, tags)) = one {
                    answered.insert(id, (name, titles, commits, tags));
                }
            }
            // A clone and a worktree of one repository count once: the first tile in id order.
            let mut seen = HashSet::new();
            for (id, (name, titles, read, tags)) in answered {
                let (home, commits) = match read {
                    Ok(read) => read,
                    Err("work") => continue,
                    Err(_) => {
                        failed += 1;
                        continue;
                    }
                };
                if !seen.insert(home) {
                    continue;
                }
                match tags {
                    Ok(tags) => releases.extend(
                        tags.into_iter()
                            .map(|(at, tag)| (at, name.clone(), tag, id.clone())),
                    ),
                    Err(_) => releases_unread += 1,
                }
                if commits.is_empty() {
                    continue;
                }
                repos.push(repo_entry(&id, &name, titles, &commits));
            }
        }
    }
    releases.sort_by(|a, b| b.cmp(a));
    let releases: Vec<serde_json::Value> = releases
        .into_iter()
        .map(|(at, repo, tag, id)| json!({ "id": id, "repo": repo, "tag": tag, "at": at }))
        .collect();
    let files = tokio::task::spawn_blocking(move || brief::read_files(&vault, since, until))
        .await
        .unwrap_or_default();
    let doc = json!({
        "kind": "hub.brief", "since": since, "until": until,
        "repos": repos, "releases": releases, "releases_unread": releases_unread, "failed": failed, "tasks": tasks, "files": files,
    });
    json_response(StatusCode::OK, doc.to_string(), None)
}

/// One repo of the report: how many commits of each kind and, where allowed, the headlines of the features, fixes and
/// speedups.
fn repo_entry(id: &str, name: &str, titles: bool, commits: &[(i64, String)]) -> serde_json::Value {
    let mut counts = BTreeMap::from([
        ("feat", 0),
        ("fix", 0),
        ("perf", 0),
        ("docs", 0),
        ("other", 0),
    ]);
    let mut headlines = Vec::new();
    for (at, subject) in commits {
        let (kind, text) = brief::kind_of(subject);
        let word = match kind {
            Kind::Feat => "feat",
            Kind::Fix => "fix",
            Kind::Perf => "perf",
            Kind::Docs => "docs",
            Kind::Other => "other",
        };
        *counts.entry(word).or_insert(0) += 1;
        if titles
            && matches!(kind, Kind::Feat | Kind::Fix | Kind::Perf)
            && headlines.len() < brief::MAX_TITLES
        {
            let text: String = text
                .chars()
                .filter(|c| !crate::engine::is_unprintable(*c))
                .take(brief::MAX_TITLE)
                .collect();
            headlines.push(json!({ "at": at, "kind": kind, "text": text }));
        }
    }
    json!({ "id": id, "name": name, "counts": counts, "titles": headlines })
}
