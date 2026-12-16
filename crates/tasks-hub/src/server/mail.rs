//! The route of the reminders by e-mail (`crate::mail`): the page names reminders and one address, the hub writes the
//! mail from the snapshot it holds and answers with it (the preview), or sends it. What may be in a mail is decided
//! here, by the classes of this device, never by the page.

use serde::Deserialize;

use super::*;
use crate::mail::{self, Lang};

/// `POST /api/tasks/reminders/mail`.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    /// The one address the mail goes to.
    to: String,
    /// The tasks whose reminders are chosen.
    ids: Vec<String>,
    /// `en` (also when left out) or `de`: the language of the mail.
    #[serde(default)]
    lang: Option<String>,
    /// Send it; left out or false: only say what would be sent.
    #[serde(default)]
    send: bool,
    /// With `send`: the `digest` of the mail the page showed (from the answer without `send`). The hub sends only
    /// when the mail it would write now is that one.
    #[serde(default)]
    digest: Option<String>,
}

/// `POST /api/tasks/reminders/mail` `{ "to", "ids", "lang"?, "send"? }`: the mail with the chosen reminders.
///
/// The answer is `hub.reminders_mail`: `subject` and `text` as they are sent, `included` (the ids in the mail),
/// `left_out` (`{ id, reason }` with `private`, `unclassified` or `unknown`: only tasks of `public` and `internal`
/// areas are ever in a mail), `account` (whether this hub can send at all), `sent` and `digest` (what stands for
/// exactly this mail). With `send` the request names the `digest` of the mail the page showed: the hub writes the mail
/// again from the list as it is now and sends it only when it is that mail, else 409 `mail_changed` (a task was
/// renamed, finished or moved to another day meanwhile, or the page asks for another choice than it showed). Also
/// with `send`: 400 `nothing_to_send` when no chosen reminder may go, 409 `mail_not_set_up` on a hub without a mail
/// account, 502 `mail_failed` with the reason of the transport. Nothing of a left out task but its id is in the answer.
pub(super) async fn reminders_mail(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let Ok(request) = serde_json::from_slice::<Request>(&body) else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "the body is { to, ids, lang?, send?, digest? }",
        );
    };
    if !mail::valid_address(&request.to) {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_address",
            "to is one e-mail address",
        );
    }
    if request.ids.is_empty() || request.ids.len() > mail::MAX_ITEMS {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_request",
            "ids names 1 to 100 tasks",
        );
    }
    if request.ids.iter().any(|id| !valid_task_id(id)) {
        return error_body(StatusCode::BAD_REQUEST, "bad_id", "an id is <area>/<slug>");
    }
    let lang = match request.lang.as_deref() {
        None | Some("en") => Lang::En,
        Some("de") => Lang::De,
        Some(_) => {
            return error_body(StatusCode::BAD_REQUEST, "bad_request", "lang is en or de");
        }
    };
    let rt = st.rt();
    if !rt.store.has_engine() {
        return engine_unavailable(&st);
    }
    let cached = match rt.store.current().await {
        Ok(c) => c,
        Err(error) => return engine_failure(error),
    };
    let policy = Arc::clone(&rt.classes);
    let (to, ids) = (request.to, request.ids);
    let composed = tokio::task::spawn_blocking(move || {
        let doc = serde_json::from_slice::<serde_json::Value>(&cached.text).ok()?;
        Some(mail::compose(&doc, &ids, &to, lang, &|area| {
            policy.shown(area)
        }))
    })
    .await
    .ok()
    .flatten();
    let Some(composed) = composed else {
        return error_body(
            StatusCode::BAD_GATEWAY,
            "engine_failed",
            "the list of the engine cannot be read",
        );
    };
    // A transport that cannot send now (no account, no password) is none: the page is told to set one up.
    let transport = rt.mail.clone().filter(|t| t.ready());
    let digest = composed.message.digest();
    let mut sent = false;
    if request.send {
        // Only the mail that was shown is sent: before anything else, so that no answer of a send tells more than a
        // preview does.
        match request.digest.as_deref() {
            None => {
                return error_body(
                    StatusCode::BAD_REQUEST,
                    "bad_request",
                    "send names the digest of the mail that was shown",
                );
            }
            Some(shown) if shown != digest => {
                return error_body(
                    StatusCode::CONFLICT,
                    "mail_changed",
                    "the mail would not be the one that was shown: look at it again",
                );
            }
            Some(_) => {}
        }
        if composed.included.is_empty() {
            return error_body(
                StatusCode::BAD_REQUEST,
                "nothing_to_send",
                "none of the chosen reminders may go into a mail",
            );
        }
        let Some(transport) = &transport else {
            return error_body(
                StatusCode::CONFLICT,
                "mail_not_set_up",
                "this hub has no mail account yet",
            );
        };
        if let Err(why) = transport.send(&composed.message).await {
            // The reason is the transport's, made for the person; it is cut so that an answer of a server cannot
            // flood the page.
            let why: String = why.chars().filter(|c| !c.is_control()).take(200).collect();
            return error_body(StatusCode::BAD_GATEWAY, "mail_failed", &why);
        }
        sent = true;
    }
    let left_out: Vec<serde_json::Value> = composed
        .left_out
        .iter()
        .map(|(id, why)| json!({ "id": id, "reason": why.code() }))
        .collect();
    let answer = json!({
        "kind": "hub.reminders_mail",
        "account": transport.is_some(),
        "sent": sent,
        "digest": digest,
        "to": composed.message.to,
        "subject": composed.message.subject,
        "text": composed.message.text,
        "included": composed.included,
        "left_out": left_out,
    });
    json_response(StatusCode::OK, answer.to_string(), None)
}

/// What a change of the mail account answers: the account as `GET` gives it, or the reason it did not happen.
fn account_answer(
    account: &crate::smtp::SmtpAccount,
    done: Result<Result<(), crate::smtp::Refused>, tokio::task::JoinError>,
) -> Response {
    use crate::smtp::Refused;
    match done {
        Ok(Ok(())) => axum::Json(account.view()).into_response(),
        Ok(Err(Refused::Bad(why))) => error_body(StatusCode::BAD_REQUEST, "bad_mail_account", why),
        Ok(Err(Refused::NoKeyring)) => error_body(
            StatusCode::CONFLICT,
            "keyring_unavailable",
            "this system has no keyring the hub can keep a password in",
        ),
        Ok(Err(Refused::Failed(why))) => {
            error_body(StatusCode::BAD_GATEWAY, "mail_account_failed", &why)
        }
        Err(_) => error_body(
            StatusCode::INTERNAL_SERVER_ERROR,
            "mail_account_failed",
            "the change stopped unexpectedly",
        ),
    }
}

/// The one value of a body `{ "<key>": ... }` that names exactly that key: `{}` is not `{ "<key>": null }` (that
/// would take the account or the password away by a body that says nothing).
fn only_key<T: serde::de::DeserializeOwned>(body: &[u8], key: &str) -> Option<T> {
    let serde_json::Value::Object(mut map) = serde_json::from_slice(body).ok()? else {
        return None;
    };
    if map.len() != 1 {
        return None;
    }
    serde_json::from_value(map.remove(key)?).ok()
}

fn no_account() -> Response {
    error_body(
        StatusCode::NOT_FOUND,
        "mail_account_unavailable",
        "this hub has no settings to keep a mail account in",
    )
}

/// `GET /api/tasks/mail_account`: the mail account of the hub (`hub.mail_account`): `account` (host, port, security,
/// user, from; `null` when none is set), `password_set` (never the password), `keyring` (`ok`, `no_access`,
/// `not_supported`), `ready` (the hub can send) and `max_per_hour`. The page of the PC only.
pub(super) async fn mail_account_get(State(st): State<Arc<Shared>>) -> Response {
    match st.rt().mail_account.clone() {
        Some(account) => axum::Json(account.view()).into_response(),
        None => no_account(),
    }
}

/// `POST /api/tasks/mail_account` `{ "account": { host, port, security, user, from } }` keeps the account in the
/// settings (`mail` of `config.json`; the password is not part of it), `{ "account": null }` takes the account and its
/// password away. The answer is the account as `GET` gives it afterwards; 400 `bad_mail_account` names the field that
/// is wrong (never its value).
pub(super) async fn mail_account_set(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let Some(wanted) = only_key::<Option<crate::smtp::AccountSettings>>(&body, "account") else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_mail_account",
            "the body is { account: { host, port, security: tls|starttls, user, from } | null }",
        );
    };
    let Some(account) = st.rt().mail_account.clone() else {
        return no_account();
    };
    let worker = Arc::clone(&account);
    let done = tokio::task::spawn_blocking(move || match wanted {
        Some(settings) => worker.set_account(settings),
        None => worker.remove(),
    })
    .await;
    account_answer(&account, done)
}

/// `POST /api/tasks/mail_password` `{ "password": "..." }` stores the password of the mail account in the keyring of
/// the system (one that is there is replaced), `{ "password": null }` deletes it. It is never given back: the answer is
/// the account as `GET` gives it (`password_set`). 409 `keyring_unavailable` on a system without a keyring.
pub(super) async fn mail_password_set(State(st): State<Arc<Shared>>, body: Bytes) -> Response {
    let Some(wanted) = only_key::<Option<String>>(&body, "password") else {
        return error_body(
            StatusCode::BAD_REQUEST,
            "bad_mail_account",
            "the body is { password: \"...\" | null }",
        );
    };
    let Some(account) = st.rt().mail_account.clone() else {
        return no_account();
    };
    let worker = Arc::clone(&account);
    let done = tokio::task::spawn_blocking(move || match wanted {
        Some(password) => worker.set_password(password),
        None => worker.delete_password(),
    })
    .await;
    account_answer(&account, done)
}
