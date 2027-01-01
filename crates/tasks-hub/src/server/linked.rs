//! The files the text of a task or a learning path links to, for a paired phone (`crate::linked`): `linked_files` in the
//! documents `task` and `path`, and `GET /api/tasks/linked_file?kind=task|path&id=<area>/<slug>&link=...`, the bytes of
//! one of them in parts (`Range`, as `media`).
//!
//! `link` is the link as the text has it, without its place (`#page=68`) and percent-encoded. The hub reads the document
//! anew for every part and hands on only what that text still links to, so an area taken back, a link removed or a file
//! swapped for a link to another place ends the reading. A phone is given what its cut text names, no more.

use axum::http::HeaderName;

use super::*;
use crate::linked::{self, Base};

fn missing() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "no_file",
        "the text links to no such file, or it is not on this machine",
    )
}

/// What a text of the vault links from; owned, since the disk is asked on a thread of its own.
struct From {
    vault: std::path::PathBuf,
    repos: Option<Arc<std::path::PathBuf>>,
    container: String,
    /// The areas of the vault the asker sees, of those the links could lead to.
    released: Vec<String>,
}

impl From {
    fn base(&self) -> Base<'_> {
        Base {
            vault: &self.vault,
            repos: self.repos.as_deref().map(std::path::PathBuf::as_path),
            container: &self.container,
        }
    }

    fn sees(&self, area: &str) -> bool {
        self.released.iter().any(|a| a == area)
    }
}

/// Where the document `doc` (as the engine wrote it, `key` is `task` or `path`) links from. `None`: nothing is handed on
/// (no vault; a hub that runs as a server, which has no folder of checkouts and releases only its areas).
///
/// Which areas the asker sees is asked here, in the request: a thread started in it does not know what the phone sees
/// (`crate::classes::for_a_phone_that_sees_all`).
fn from(
    st: &Shared,
    device: bool,
    doc: &serde_json::Value,
    key: &str,
    links: &[String],
) -> Option<From> {
    let rt = st.rt();
    if rt.released.is_some() {
        return None;
    }
    let container = doc[key]["file"].as_str()?.to_owned();
    if !crate::meetings::plain_relative(&container) {
        return None;
    }
    let mut from = From {
        vault: rt.vault.clone()?,
        repos: rt.snapshot_root.clone(),
        container,
        released: Vec::new(),
    };
    let asked = std::cell::RefCell::new(Vec::new());
    for link in links {
        // asked for the area alone: nothing is released yet, so there is no target
        let _ = from.base().target(link, |area| {
            asked.borrow_mut().push(area.to_owned());
            false
        });
    }
    from.released = asked.into_inner();
    from.released.sort();
    from.released.dedup();
    from.released
        .retain(|area| !device || device_cut::released(&rt.classes, area));
    Some(from)
}

/// The text a phone reads in the cut document `cut`, and the links of the labels, which the cut leaves out.
fn links_of(doc: &serde_json::Value, cut: &serde_json::Value) -> Vec<String> {
    linked::targets_of(&json!({ "body": cut["body"], "nodes": doc["nodes"] }))
}

/// Put `linked_files` into the cut document of a phone, and into a point whose label links to one of them its `link`
/// (`device_cut::path` gives only web addresses). `doc`: the document as the engine wrote it.
pub(super) async fn add(
    st: &Shared,
    key: &str,
    doc: &serde_json::Value,
    cut: &mut serde_json::Value,
) {
    let links = links_of(doc, cut);
    if links.is_empty() {
        return;
    }
    let Some(from) = from(st, true, doc, key, &links) else {
        return;
    };
    let files = tokio::task::spawn_blocking(move || from.base().listed(&links, |a| from.sees(a)))
        .await
        .unwrap_or_default();
    if files.is_empty() {
        return;
    }
    let listed = |link: &str| {
        linked::without_place(link).is_some_and(|file| files.iter().any(|f| f["link"] == file))
    };
    if let Some(nodes) = cut["nodes"].as_array_mut() {
        for (node, whole) in nodes
            .iter_mut()
            .zip(doc["nodes"].as_array().into_iter().flatten())
        {
            if let Some(link) = whole["link"].as_str().filter(|l| listed(l)) {
                node["link"] = json!(link);
            }
        }
    }
    cut["linked_files"] = json!(files);
}

/// The query of `linked_file`: whether the text is one of a path, its id and the link; `Err`: why it is refused.
fn request(query: Option<&str>) -> Result<(bool, String, String), &'static str> {
    let mut written = None;
    let mut rest = Vec::new();
    for pair in query.unwrap_or("").split('&').filter(|p| !p.is_empty()) {
        match pair.strip_prefix("link=") {
            Some(value) => {
                if written.replace(value).is_some() {
                    return Err("a query parameter is given twice");
                }
            }
            None => rest.push(pair),
        }
    }
    let rest = rest.join("&");
    let params = parse_query(Some(&rest), &["kind", "id"])?;
    let path = match params.get("kind").map(String::as_str) {
        Some("task") => false,
        Some("path") => true,
        _ => return Err("kind is task or path"),
    };
    let id = params
        .get("id")
        .filter(|id| valid_task_id(id))
        .cloned()
        .ok_or("id must be <area>/<slug>")?;
    let link = written
        .and_then(super::assets::decoded_file)
        .filter(|link| linked::without_place(link) == Some(link))
        .ok_or("link is a relative link of the text, without its place")?;
    Ok((path, id, link))
}

/// The document `id` as the engine wrote it and as the asker reads it; `Ok(None)`: none the asker may see (for a phone
/// the engine is not asked for one of an area not released); `Err`: the answer to send.
#[allow(clippy::result_large_err)]
async fn document(
    st: &Shared,
    device: bool,
    path: bool,
    id: &str,
) -> Result<Option<(serde_json::Value, serde_json::Value)>, Response> {
    let rt = st.rt();
    if device && !device_cut::released_id(&rt.classes, id) {
        return Ok(None);
    }
    let text = if path {
        ask_as(st, device, Calls::Path, Some(&json!({ "id": id })))
            .await
            .map(|reply| reply.text)
    } else {
        task_document(st, Some(&format!("id={id}"))).await
    };
    let doc: serde_json::Value = match text {
        Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
        Err(response) if response.status() == StatusCode::NOT_FOUND => return Ok(None),
        Err(response) => return Err(response),
    };
    let cut = match (device, path) {
        (false, _) => Some(doc.clone()),
        (true, true) => device_cut::path(&rt.classes, &doc),
        (true, false) => device_cut::task(&rt.classes, &doc, &[]),
    };
    Ok(cut.map(|cut| (doc, cut)))
}

/// `GET /api/tasks/linked_file`: the part of the file the `Range` header names (`206`), all of it without one while it
/// fits one answer (`200`), `304` when `If-None-Match` names its version; `400 bad_query`, `404 no_file`,
/// `413 range_needed`, `416 bad_range`.
pub(super) async fn linked_file(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    headers: HeaderMap,
    RawQuery(query): RawQuery,
) -> Response {
    let device = is_device(caller.as_deref());
    let (path, id, link) = match request(query.as_deref()) {
        Ok(q) => q,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let (doc, cut) = match document(&st, device, path, &id).await {
        Ok(Some(found)) => found,
        Ok(None) => return missing(),
        Err(response) => return response,
    };
    if !links_of(&doc, &cut).contains(&link) {
        return missing();
    }
    let key = if path { "path" } else { "task" };
    let Some(from) = from(&st, device, &doc, key, std::slice::from_ref(&link)) else {
        return missing();
    };
    let one = |name: &HeaderName| single(&headers, name).ok().flatten();
    let range = one(&header::RANGE);
    let if_range = one(&header::IF_RANGE);
    let seen = one(&header::IF_NONE_MATCH);
    let read = tokio::task::spawn_blocking(move || {
        let base = from.base();
        let target = base.target(&link, |a| from.sees(a))?;
        let (real, _) = base.open(&target)?;
        let name = real.file_name()?.to_str()?.to_owned();
        let kind = linked::content_type(&real);
        super::media::read_part(
            &real,
            kind,
            range.as_deref(),
            if_range.as_deref(),
            seen.as_deref(),
        )
        .ok()
        .map(|found| (found, name))
    })
    .await;
    match read {
        Ok(Some((super::media::Found::Part(read), name))) => super::media::answer(read, &name),
        Ok(Some((super::media::Found::Seen(tag), _))) => not_modified(&tag),
        Ok(None) | Err(_) => missing(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_query_names_a_text_and_one_of_its_links_as_it_is_written() {
        assert_eq!(
            request(Some("kind=path&id=a/p&link=../../../../Books/a%2520b.pdf")),
            Ok((
                true,
                "a/p".to_owned(),
                "../../../../Books/a%20b.pdf".to_owned()
            ))
        );
        assert_eq!(
            request(Some("kind=task&id=a/t&link=assets/x.png")),
            Ok((false, "a/t".to_owned(), "assets/x.png".to_owned()))
        );
        for bad in [
            "",
            "kind=task&id=a/t",
            "kind=report&id=a/t&link=x.pdf",
            "id=a/t&link=x.pdf",
            "kind=task&id=../x&link=x.pdf",
            "kind=task&id=a/t&link=x.pdf&link=y.pdf",
            "kind=task&id=a/t&link=x.pdf%23page=2",
            "kind=task&id=a/t&link=/x.pdf",
            "kind=task&id=a/t&link=C%3A/x.pdf",
            "kind=task&id=a/t&link=..%2Fx.pdf",
            "kind=task&id=a/t&link=x.pdf&file=y",
        ] {
            assert!(request(Some(bad)).is_err(), "{bad}");
        }
    }
}
