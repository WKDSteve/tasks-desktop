//! `GET /api/tasks/code?id=<task>`: the places in code a task names (`code:`), as the engine resolves them
//! (`code_places`: the repo, whether the docmap map of the repo still names the place, the addresses on GitHub). The hub
//! adds `open` to each: whether it can open the generated docmap page of that repo at the place here (a tile of that
//! name, its page is there, not the work machine). `POST /api/tasks/code_open` `{ "id", "place" }` opens it.
//!
//! The page names the task and the place as written, never a path: the hub asks the engine again and opens only a place
//! the engine names for that task and finds in the map (`found`), in the folder of the tile of its repo, through the
//! opener of the family (`appkit_hub::browser::open_index_html`: the page `index.html` of that folder, at the node). A
//! paired phone reads the places of a task of a released area (as `task`), never with `open`, and opens nothing.

use super::*;

/// The engine's document of the places of `id`; `Err`: the answer to send.
#[allow(clippy::result_large_err)]
async fn places_of(st: &Shared, id: &str) -> Result<serde_json::Value, Response> {
    let reply = ask(st, Calls::CodePlaces, Some(&json!({ "id": id }))).await?;
    serde_json::from_str(&reply.text).map_err(|_| {
        error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the engine gave no document of the places",
        )
    })
}

/// The folder of the tile named `repo`: exactly one tile of that name (two: none, as DocMap refuses an ambiguous
/// project).
fn tile_of(folders: &[std::path::PathBuf], repo: &str) -> Option<std::path::PathBuf> {
    let mut named = folders
        .iter()
        .filter(|f| f.file_name().and_then(|n| n.to_str()) == Some(repo));
    let one = named.next()?;
    named.next().is_none().then(|| one.clone())
}

/// `GET /api/tasks/code?id=`: the engine's `tasks.code_places`, each place with `open`.
pub(super) async fn code_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let params = match parse_query(query.as_deref(), &["id"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_task_id(id)).cloned() else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_id",
            "id must be <area>/<slug>",
        );
    };
    let device = is_device(caller.as_deref());
    // Not even asked for a task a phone may not see: the engine's answer would tell whether it is there.
    if device && !device_cut::released_id(&st.rt().classes, &id) {
        return error_body(StatusCode::NOT_FOUND, "not_found", "no such task");
    }
    let mut doc = match places_of(&st, &id).await {
        Ok(doc) => doc,
        Err(response) => return response,
    };
    // A phone gets what it shows and no more (the head without the vault, no `open`), as every route of a device.
    if device {
        return json_response(
            StatusCode::OK,
            device_cut::code_places(&doc).to_string(),
            None,
        );
    }
    let rt = st.rt();
    let family = if device { None } else { rt.family.clone() };
    let folders = rt
        .repos
        .as_ref()
        .map(|store| store.folders())
        .unwrap_or_default();
    let places = doc["places"].as_array().cloned().unwrap_or_default();
    let opened = tokio::task::spawn_blocking(move || {
        places
            .into_iter()
            .map(|mut place| {
                let open = family.as_ref().is_some_and(|family| {
                    place["docmap"] == "found"
                        && place["repo"]
                            .as_str()
                            .and_then(|repo| tile_of(&folders, repo))
                            .is_some_and(|folder| family.docmap_page(&folder).is_some())
                });
                place["open"] = json!(open);
                place
            })
            .collect::<Vec<_>>()
    })
    .await;
    match opened {
        Ok(places) => {
            doc["places"] = json!(places);
            json_response(StatusCode::OK, doc.to_string(), None)
        }
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "code_failed",
            "the check stopped unexpectedly",
        ),
    }
}

/// `POST /api/tasks/code_open` `{ "id", "place" }`: open the generated docmap page of the repo of `place` at its node.
pub(super) async fn code_open(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "a phone opens nothing on the machine of the hub",
        );
    }
    let Some(family) = st.rt().family.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "docmap_unavailable",
            "this hub cannot open DocMap",
        );
    };
    let map = match vault_request(&body, &["id", "place"]) {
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
            );
        }
        Err(r) => return r,
    };
    let wanted = match vault_text(&map, "place", 300) {
        Ok(place) => place,
        Err(r) => return r,
    };
    let doc = match places_of(&st, &id).await {
        Ok(doc) => doc,
        Err(response) => return response,
    };
    let Some(place) = doc["places"]
        .as_array()
        .and_then(|places| places.iter().find(|p| p["place"] == wanted.as_str()))
        .cloned()
    else {
        return error_body(
            StatusCode::NOT_FOUND,
            "not_found",
            "the task names no such place",
        );
    };
    if place["docmap"] != "found" {
        return error_body(
            StatusCode::BAD_REQUEST,
            "docmap_refused",
            "the map of the repo does not name this place",
        );
    }
    let repo = place["repo"].as_str().unwrap_or_default().to_owned();
    let node = place["path"]
        .as_str()
        .filter(|p| !p.is_empty())
        .map(str::to_owned);
    let folders = st
        .rt()
        .repos
        .as_ref()
        .map(|store| store.folders())
        .unwrap_or_default();
    let opened = tokio::task::spawn_blocking(move || {
        let folder = tile_of(&folders, &repo)
            .ok_or_else(|| "the repo is not one of your tiles".to_owned())?;
        let page = family
            .docmap_page(&folder)
            .ok_or_else(|| "the repo has no generated page here".to_owned())?;
        family.open_docmap_page(&folder, &page, node.as_deref())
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_tile_is_found_by_its_name_once() {
        let folders = vec![
            std::path::PathBuf::from("/r/lib.nvim"),
            std::path::PathBuf::from("/s/appkit"),
            std::path::PathBuf::from("/t/appkit"),
        ];
        assert_eq!(
            tile_of(&folders, "lib.nvim"),
            Some(std::path::PathBuf::from("/r/lib.nvim"))
        );
        assert_eq!(tile_of(&folders, "appkit"), None, "two of one name: none");
        assert_eq!(tile_of(&folders, "none"), None);
        assert_eq!(tile_of(&folders, ""), None);
    }
}
