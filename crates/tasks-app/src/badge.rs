//! The number the tray shows, fetched from the hub (`GET /api/tasks/badge`, `tasks_hub::badge`): the hub counts, the
//! shell asks and shows (WEB-13). The shell has no window needed for it: it pairs once (a one-time code of the control
//! secret, as `hub::prepare` does for the window), keeps the session token in memory and pairs again when the hub
//! says the session is gone (a restarted hub).

use appkit_hub::client;
use serde_json::Value;

/// What the hub counted: the parts and their sum.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Counted {
    pub decisions: u32,
    pub reminders: u32,
    pub total: u32,
}

/// Read the answer of the route; anything else than the document of the hub is an error, never a number.
///
/// # Errors
///
/// The text is no `hub.badge` document or a figure is missing.
pub fn parse(body: &str) -> Result<Counted, String> {
    let doc: Value = serde_json::from_str(body).map_err(|_| "the hub sent no JSON".to_owned())?;
    if doc["kind"] != "hub.badge" {
        return Err("the hub sent no badge".to_owned());
    }
    let figure = |key: &str| {
        doc[key]
            .as_u64()
            .and_then(|n| u32::try_from(n).ok())
            .ok_or_else(|| format!("the badge has no {key}"))
    };
    Ok(Counted {
        decisions: figure("decisions")?,
        reminders: figure("reminders")?,
        total: figure("total")?,
    })
}

/// A session of the hub for the shell's own reads: the port it is on and the token it holds.
#[derive(Default)]
pub struct Session {
    open: Option<(u16, String)>,
}

impl Session {
    /// The badge now. A refused session (401: a hub that restarted) is made again once.
    ///
    /// # Errors
    ///
    /// A text: no hub answers, it refuses, or its answer is no badge.
    pub async fn badge(&mut self) -> Result<Counted, String> {
        for attempt in 0..2 {
            let (port, token) = match self.open.clone() {
                Some(open) => open,
                None => {
                    let open = pair().await?;
                    self.open = Some(open.clone());
                    open
                }
            };
            let auth = format!("Bearer {token}");
            let reply = client::request(
                port,
                "GET",
                &tasks_hub::IDENTITY.route("badge"),
                &[("Authorization", &auth)],
                "",
            )
            .await;
            let reply = match reply {
                Ok(reply) => reply,
                Err(e) => {
                    self.open = None;
                    return Err(format!("the hub does not answer: {e}"));
                }
            };
            match reply.status {
                200 => return parse(&reply.body),
                401 if attempt == 0 => self.open = None,
                status => return Err(format!("the hub refused the badge (HTTP {status})")),
            }
        }
        Err("the hub kept refusing the session".to_owned())
    }
}

/// The port of the running hub and a session token: a one-time pairing code, exchanged the way the page does it.
async fn pair() -> Result<(u16, String), String> {
    let (port, code) = tasks_hub::app::window_pairing().await?;
    let origin = format!("http://127.0.0.1:{port}");
    let body = serde_json::json!({ "code": code }).to_string();
    let reply = client::request(
        port,
        "POST",
        "/auth/exchange",
        &[("Content-Type", "application/json"), ("Origin", &origin)],
        &body,
    )
    .await
    .map_err(|e| format!("the hub does not answer: {e}"))?;
    if reply.status != 200 {
        return Err(format!("the hub refused the code (HTTP {})", reply.status));
    }
    let doc: Value =
        serde_json::from_str(&reply.body).map_err(|_| "the hub sent no JSON".to_owned())?;
    let token = doc["token"].as_str().ok_or("the hub sent no token")?;
    Ok((port, token.to_owned()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_of_the_hub_is_read_and_nothing_else_is_a_number() {
        let ok = r#"{"kind":"hub.badge","decisions":2,"reminders":1,"total":3,"day":"2026-12-23"}"#;
        assert_eq!(
            parse(ok),
            Ok(Counted {
                decisions: 2,
                reminders: 1,
                total: 3
            })
        );
        for bad in [
            "",
            "{}",
            r#"{"kind":"hub.areas"}"#,
            // Another document with the same figures is no badge.
            r#"{"kind":"hub.areas","decisions":1,"reminders":1,"total":2}"#,
            r#"{"kind":"hub.badge","decisions":1,"reminders":1}"#,
            r#"{"kind":"hub.badge","decisions":-1,"reminders":1,"total":0}"#,
        ] {
            assert!(parse(bad).is_err(), "{bad}");
        }
    }
}
