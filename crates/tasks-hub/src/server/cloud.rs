//! The folders sync services keep on this device (`crate::cloud`), and the files in them a task names (`cloud_refs`).
//!
//! * `GET`/`POST /api/tasks/cloud`: the folder of each service here and the largest copy; the page changes them, a
//!   folder only through the folder dialog of the system.
//! * `GET /api/tasks/cloud_refs?id=<task>`: what each reference of the task leads to on this device.
//! * `POST /api/tasks/cloud_list` `{ "service", "path" }`: the entries of a folder, to choose from.
//! * `POST /api/tasks/cloud_open` `{ "id", "ref" }`: show the folder of a reference in the file manager.
//! * `POST /api/tasks/cloud_copy` `{ "ref" }`: the bytes of a file, which the page then uploads as any other (so the
//!   rules of an upload judge its name and content).
//!
//! The page names a service and a path below its folder, never a path of this machine; no link below the folder is
//! followed, and a file whose content is only online is never read. The page of the PC only: a paired phone gets
//! `403 not_for_devices` from each of them.

use super::*;
use crate::cloud::{Change, Cloud, CloudSettings, CopyError};

/// The longest reference, in characters (the bytes are checked with its form).
const MAX_REF: usize = 500;

#[allow(clippy::result_large_err)]
fn cloud_of(st: &Shared, caller: Option<&Caller>) -> Result<Arc<Cloud>, Response> {
    if is_device(caller) {
        return Err(error_body(
            StatusCode::FORBIDDEN,
            "not_for_devices",
            "the folders of this machine are not released for devices",
        ));
    }
    st.rt().cloud.clone().ok_or_else(|| {
        error_body(
            StatusCode::NOT_FOUND,
            "cloud_unavailable",
            "this hub knows no folders of sync services",
        )
    })
}

fn failed(why: &str) -> Response {
    error_body(StatusCode::BAD_GATEWAY, "cloud_failed", why)
}

/// Run `work` where the disk may be slow; a panic is an answer too.
#[allow(clippy::result_large_err)]
async fn on_disk<T: Send + 'static>(
    work: impl FnOnce() -> T + Send + 'static,
) -> Result<T, Response> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| failed("the work stopped unexpectedly"))
}

/// What the page is told of the settings. Looks at the disk.
fn document(cloud: &Cloud, settings: &CloudSettings) -> serde_json::Value {
    let roots: Vec<_> = cloud
        .roots(settings)
        .into_iter()
        .map(|root| {
            json!({ "service": root.service, "path": root.path.to_string_lossy(), "own": root.own,
                "there": root.path.is_dir() })
        })
        .collect();
    json!({
        "roots": roots,
        "copy_max_mb": crate::cloud::copy_max(settings),
        "max": crate::cloud::MAX_ROOTS,
    })
}

pub(super) async fn cloud_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
) -> Response {
    let cloud = match cloud_of(&st, caller.as_deref()) {
        Ok(cloud) => cloud,
        Err(response) => return response,
    };
    match on_disk(move || cloud.settings().map(|now| document(&cloud, &now))).await {
        Ok(Ok(doc)) => axum::Json(doc).into_response(),
        Ok(Err(why)) => failed(&why),
        Err(response) => response,
    }
}

/// `{ "pick": service }`, `{ "remove": service }` or `{ "copy_max_mb": number }`: exactly one of them.
///
/// The folder of a service comes from the folder dialog of the system, which the person answers: a request that could
/// name one could make any folder of this machine a "service" and read the files in it as copies.
pub(super) async fn cloud_set(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let cloud = match cloud_of(&st, caller.as_deref()) {
        Ok(cloud) => cloud,
        Err(response) => return response,
    };
    let map = match vault_request(&body, &["pick", "remove", "copy_max_mb"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let bad = |why: &str| error_body(StatusCode::BAD_REQUEST, "bad_cloud", why);
    if map.len() != 1 {
        return bad("one of pick, remove and copy_max_mb");
    }
    let mut pick = None;
    let mut change = None;
    if let Some(mb) = map.get("copy_max_mb") {
        let Some(mb) = mb
            .as_u64()
            .filter(|mb| (1..=crate::cloud::MAX_COPY_MB).contains(mb))
        else {
            return bad("copy_max_mb is a number from 1 to 200");
        };
        change = Some(Change::CopyMax(mb));
    } else {
        let service = map.values().next().and_then(serde_json::Value::as_str);
        let Some(service) = service.filter(|s| crate::cloud::valid_service(s)) else {
            return bad("a service is 2 to 32 of a-z, 0-9 and -, a letter first");
        };
        if map.contains_key("remove") {
            change = Some(Change::Remove(service.to_owned()));
        } else {
            let Some(opener) = st.rt().opener.clone() else {
                return error_body(
                    StatusCode::NOT_FOUND,
                    "open_unavailable",
                    "this hub cannot show a folder dialog",
                );
            };
            pick = Some((opener, service.to_owned()));
        }
    }
    let done = on_disk(move || {
        if let Some((opener, service)) = pick {
            // A dialog that was closed changes nothing.
            change = opener
                .pick_folder()?
                .map(|folder| Change::Root(service, folder));
        }
        if let Some(change) = change {
            cloud.change(change)?;
        }
        cloud.settings().map(|now| document(&cloud, &now))
    });
    match done.await {
        Ok(Ok(doc)) => axum::Json(doc).into_response(),
        Ok(Err(why)) => failed(&why),
        Err(response) => response,
    }
}

/// The references of the task `id`, as the engine reads them out of its file.
#[allow(clippy::result_large_err)]
async fn refs_of(st: &Shared, id: &str) -> Result<Vec<String>, Response> {
    let reply = ask(st, Calls::Task, Some(&json!({ "id": id }))).await?;
    let doc: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    Ok(doc["task"]["cloud_refs"]
        .as_array()
        .map(|refs| {
            refs.iter()
                .filter_map(|r| r.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default())
}

fn bad_id() -> Response {
    error_body(
        StatusCode::BAD_REQUEST,
        "bad_id",
        "id must be <area>/<slug>",
    )
}

pub(super) async fn refs_get(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    let cloud = match cloud_of(&st, caller.as_deref()) {
        Ok(cloud) => cloud,
        Err(response) => return response,
    };
    let params = match parse_query(query.as_deref(), &["id"]) {
        Ok(p) => p,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(id) = params.get("id").filter(|id| valid_task_id(id)) else {
        return bad_id();
    };
    let refs = match refs_of(&st, id).await {
        Ok(refs) => refs,
        Err(response) => return response,
    };
    match on_disk(move || cloud.resolve(&refs)).await {
        Ok(Ok(found)) => axum::Json(json!({ "id": id, "refs": found })).into_response(),
        Ok(Err(why)) => failed(&why),
        Err(response) => response,
    }
}

pub(super) async fn list(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let cloud = match cloud_of(&st, caller.as_deref()) {
        Ok(cloud) => cloud,
        Err(response) => return response,
    };
    let map = match vault_request(&body, &["service", "path"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let text = |key: &str| {
        map.get(key)
            .and_then(serde_json::Value::as_str)
            .map(str::to_owned)
    };
    let service = text("service").filter(|s| crate::cloud::valid_service(s));
    let path = text("path").filter(|p| crate::cloud::valid_path(p));
    let (Some(service), Some(path)) = (service, path) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_path",
            "a service and the path of a folder below its folder",
        );
    };
    match on_disk(move || cloud.list(&service, &path)).await {
        Ok(Ok(Some((entries, more)))) => {
            axum::Json(json!({ "entries": entries, "more": more })).into_response()
        }
        Ok(Ok(None)) => error_body(StatusCode::NOT_FOUND, "no_folder", "no such folder here"),
        Ok(Err(why)) => failed(&why),
        Err(response) => response,
    }
}

pub(super) async fn open(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let cloud = match cloud_of(&st, caller.as_deref()) {
        Ok(cloud) => cloud,
        Err(response) => return response,
    };
    let Some(opener) = st.rt().opener.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "open_unavailable",
            "this hub cannot open a folder",
        );
    };
    let map = match vault_request(&body, &["id", "ref"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match vault_text(&map, "id", 200) {
        Ok(id) if valid_task_id(&id) => id,
        Ok(_) => return bad_id(),
        Err(r) => return r,
    };
    let wanted = match vault_text(&map, "ref", MAX_REF) {
        Ok(wanted) => wanted,
        Err(r) => return r,
    };
    match refs_of(&st, &id).await {
        Ok(refs) if refs.contains(&wanted) => {}
        Ok(_) => {
            return error_body(
                StatusCode::NOT_FOUND,
                "not_found",
                "the task names no such file",
            )
        }
        Err(response) => return response,
    }
    let shown = on_disk(move || match cloud.folder_of(&wanted) {
        Ok(Some(folder)) => opener
            .reveal(&folder)
            .map_err(|why| (StatusCode::BAD_GATEWAY, "open_failed", why)),
        Ok(None) => Err((
            StatusCode::NOT_FOUND,
            "not_here",
            "the file is not on this device".to_owned(),
        )),
        Err(why) => Err((StatusCode::BAD_GATEWAY, "cloud_failed", why)),
    });
    match shown.await {
        Ok(Ok(())) => axum::Json(json!({ "ok": true })).into_response(),
        Ok(Err((status, code, why))) => error_body(status, code, &why),
        Err(response) => response,
    }
}

pub(super) async fn copy(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    let cloud = match cloud_of(&st, caller.as_deref()) {
        Ok(cloud) => cloud,
        Err(response) => return response,
    };
    let map = match vault_request(&body, &["ref"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let wanted = match vault_text(&map, "ref", MAX_REF) {
        Ok(wanted) => wanted,
        Err(r) => return r,
    };
    match on_disk(move || cloud.read(&wanted)).await {
        Ok(Ok(bytes)) => {
            let mut response = Response::new(Body::from(bytes));
            let headers = response.headers_mut();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static("application/octet-stream"),
            );
            headers.insert(
                header::CONTENT_DISPOSITION,
                HeaderValue::from_static("attachment"),
            );
            self::meetings::sealed(headers);
            response
        }
        Ok(Err(CopyError::NotThere)) => error_body(
            StatusCode::NOT_FOUND,
            "not_here",
            "the file is not on this device",
        ),
        Ok(Err(CopyError::OnlineOnly)) => error_body(
            StatusCode::CONFLICT,
            "online_only",
            "the content of the file is only online: a copy would download it",
        ),
        Ok(Err(CopyError::TooLarge)) => error_body(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the file is larger than a copy may be",
        ),
        Ok(Err(CopyError::Failed)) => failed("the file cannot be read"),
        Err(response) => response,
    }
}
