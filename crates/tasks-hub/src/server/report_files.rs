//! `GET /api/tasks/report_file?id=<report>&file=<path>`: a file a report names (one of the files of the folders beside
//! it, or the target of one of its links to a file), for the page's file view (`crate::report_files`).
//! `POST /api/tasks/report_file_reveal` `{ "id", "file" }`: show the folder of such a file in the file manager.
//!
//! The page names the report and the path (relative to the vault); the hub asks the engine for the report and takes the
//! path only when the report lists it, then checks it before and after every link is followed. The answer is sealed
//! like an asset (`nosniff`, a CSP with `sandbox`, `no-store`); a text cut after its first part says so in
//! `X-Truncated: 1`. An HTML file comes as plain text: the hub never serves a page of the vault. Like the reports
//! themselves, the page of the PC only: a paired phone gets `403 not_for_devices`.

use super::*;
use crate::report_files::{self, Refusal};

fn not_for_devices() -> Response {
    error_body(
        StatusCode::FORBIDDEN,
        "not_for_devices",
        "the files of a report are not released for devices",
    )
}

fn missing() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "no_file",
        "the report names no such file",
    )
}

/// The query of `report_file`: the id of the report and the path of the file (percent-decoded strictly like the file of
/// an asset, then a plain relative path); `Err`: why it is refused.
pub(super) fn file_request(query: Option<&str>) -> Result<(String, String), &'static str> {
    let mut file_raw = None;
    let mut rest = Vec::new();
    for pair in query.unwrap_or("").split('&').filter(|p| !p.is_empty()) {
        match pair.split_once('=') {
            Some(("file", value)) => {
                if file_raw.replace(value).is_some() {
                    return Err("a query parameter is given twice");
                }
            }
            _ => rest.push(pair),
        }
    }
    let rest = rest.join("&");
    let params = parse_query(Some(&rest), &["id"])?;
    let id = params
        .get("id")
        .filter(|id| valid_report_id(id))
        .cloned()
        .ok_or("id must be <area>/<name>")?;
    let file = file_raw
        .and_then(super::assets::decoded_file)
        .filter(|f| crate::meetings::plain_relative(f))
        .ok_or("file is a plain path relative to the vault")?;
    Ok((id, file))
}

/// Whether the report `id` names `file`; `Err`: the answer to send (no such report, the engine failed).
#[allow(clippy::result_large_err)]
async fn named_by_report(st: &Shared, id: &str, file: &str) -> Result<bool, Response> {
    let reply = ask(st, Calls::Report, Some(&json!({ "id": id }))).await?;
    let doc: serde_json::Value = serde_json::from_str(&reply.text).unwrap_or_default();
    // A link may lead to any file of the vault; on a server only the files of its areas are released.
    if let Some(watch) = st.rt().released.clone()
        && !watch.in_an_area(file).await
    {
        return Ok(false);
    }
    Ok(report_files::belongs(&doc, file))
}

/// `GET /api/tasks/report_file`: the file, sealed; `400 bad_query`, `404 no_file`, `413 too_large`.
pub(super) async fn report_file(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    RawQuery(query): RawQuery,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let (id, file) = match file_request(query.as_deref()) {
        Ok(q) => q,
        Err(why) => return error_body(StatusCode::BAD_REQUEST, "bad_query", why),
    };
    let Some(vault) = st.rt().vault.clone() else {
        return engine_unavailable(&st);
    };
    match named_by_report(&st, &id, &file).await {
        Ok(true) => {}
        Ok(false) => return missing(),
        Err(response) if response.status() == StatusCode::NOT_FOUND => return missing(),
        Err(response) => return response,
    }
    let shown_as = file.rsplit('/').next().unwrap_or("file").to_owned();
    let read = tokio::task::spawn_blocking(move || report_files::read(&vault, &file)).await;
    match read {
        Ok(Ok(read)) => {
            let mut response = Response::new(Body::from(read.bytes));
            let headers = response.headers_mut();
            headers.insert(
                header::CONTENT_TYPE,
                HeaderValue::from_static(read.content_type),
            );
            if read.truncated {
                headers.insert("x-truncated", HeaderValue::from_static("1"));
            }
            self::meetings::inline_named(headers, &shown_as);
            self::meetings::sealed(headers);
            response
        }
        Ok(Err(Refusal::TooLarge)) => error_body(
            StatusCode::PAYLOAD_TOO_LARGE,
            "too_large",
            "the file is larger than the page is given",
        ),
        Ok(Err(Refusal::BadPath)) => error_body(
            StatusCode::BAD_REQUEST,
            "bad_query",
            "file is a plain path relative to the vault",
        ),
        Ok(Err(Refusal::Missing)) | Err(_) => missing(),
    }
}

/// `POST /api/tasks/report_file_reveal` `{ "id", "file" }`: the folder of a file the report names, in the file manager.
pub(super) async fn report_file_reveal(
    State(st): State<Arc<Shared>>,
    caller: Option<axum::Extension<Caller>>,
    body: Bytes,
) -> Response {
    if is_device(caller.as_deref()) {
        return not_for_devices();
    }
    let map = match vault_request(&body, &["id", "file"]) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let id = match vault_text(&map, "id", 300) {
        Ok(id) if valid_report_id(&id) => id,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_id",
                "id must be <area>/<name>",
            );
        }
        Err(r) => return r,
    };
    let file = match vault_text(&map, "file", 512) {
        Ok(file) if crate::meetings::plain_relative(&file) => file,
        Ok(_) => {
            return error_body(
                StatusCode::BAD_REQUEST,
                "bad_file",
                "file is a plain path relative to the vault",
            );
        }
        Err(r) => return r,
    };
    let rt = st.rt();
    let Some(opener) = rt.opener.clone() else {
        return error_body(
            StatusCode::NOT_FOUND,
            "open_unavailable",
            "this hub cannot open a folder",
        );
    };
    let Some(vault) = rt.vault.clone() else {
        return engine_unavailable(&st);
    };
    match named_by_report(&st, &id, &file).await {
        Ok(true) => {}
        Ok(false) => return missing(),
        Err(response) if response.status() == StatusCode::NOT_FOUND => return missing(),
        Err(response) => return response,
    }
    let folder = tokio::task::spawn_blocking(move || {
        crate::meetings::inside(&vault, &vault, &vault.join(&file))
            .and_then(|path| path.parent().map(std::path::Path::to_path_buf))
    })
    .await
    .ok()
    .flatten();
    let Some(folder) = folder else {
        return missing();
    };
    match opener.reveal(&crate::editor::strip_verbatim(folder)) {
        Ok(()) => axum::Json(json!({ "ok": true })).into_response(),
        Err(why) => error_body(StatusCode::BAD_GATEWAY, "open_failed", &why),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_query_of_report_file_names_a_report_and_a_plain_path() {
        assert_eq!(
            file_request(Some(
                "id=a/2026-01-01_r&file=a/ROADMAP/reports/2026-01-01_r-data/a.csv"
            )),
            Ok((
                "a/2026-01-01_r".to_owned(),
                "a/ROADMAP/reports/2026-01-01_r-data/a.csv".to_owned()
            ))
        );
        assert_eq!(
            file_request(Some(
                "id=ALL/ref/x&file=ALL/rohdaten/mein%20bild%281%29.png"
            ))
            .map(|(_, f)| f),
            Ok("ALL/rohdaten/mein bild(1).png".to_owned())
        );
        for bad in [
            "",
            "id=a/r",
            "file=a/x.csv",
            "id=../r&file=a/x.csv",
            "id=a/r&file=/a/x.csv",
            "id=a/r&file=a/../b/x.csv",
            "id=a/r&file=a%2f..%2fx.csv",
            "id=a/r&file=a/x%0a.csv",
            "id=a/r&file=C%3a/x.csv",
            "id=a/r&file=a\\x.csv",
            "id=a/r&file=a/x.csv&file=a/y.csv",
            "id=a/r&file=a/x.csv&url=https://x",
        ] {
            assert!(file_request(Some(bad)).is_err(), "{bad}");
        }
    }
}
