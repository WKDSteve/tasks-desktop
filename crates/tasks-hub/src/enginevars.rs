//! The variables of the hub's environment the engine gets besides the fixed ones (appkit `Env::pass`), as the page
//! sees and changes them: `engine_vars` of `config.json`, by default the rules-vault (`DEFAULT_ENGINE_VARS`). The page
//! learns the names and whether each is set on this machine, never a value (a variable may hold a secret). A change is
//! written and the engine is started anew with it, the way choosing a vault does; the old engine answers until the new
//! one is there.

use serde_json::{json, Value};

use crate::server::{BoxFuture, VaultTarget};

/// The largest body of `POST /api/tasks/engine_vars`: the longest list (32 names of 64 bytes, about 2.2 KiB) with room,
/// far below what a request may be elsewhere (the small bodies of the guard are 1 KiB, too little for it).
pub const MAX_BODY_BYTES: usize = 4096;

/// The list of the settings and the engine started with a new one.
pub trait EngineVarsAdmin: Send + Sync {
    /// The names the engine gets now, each with whether it is set in the hub's environment.
    fn list(&self) -> Vec<(String, bool)>;
    /// Keep `names` (checked: `config::valid_engine_vars`) and start the engine of the vault that is read with them.
    /// Nothing is written when the engine of the new list does not start.
    fn set(&self, names: Vec<String>) -> BoxFuture<'_, Result<VaultTarget, String>>;
    /// Start the engine of the vault that is read anew, with the settings as the hub holds them; nothing is written.
    /// The engine before answers until the new one is there, and stays when the new one does not start.
    fn restart(&self) -> BoxFuture<'_, Result<VaultTarget, String>> {
        Box::pin(async { Err("this hub starts no engine anew".to_owned()) })
    }
}

/// The answer of `GET /api/tasks/engine_vars`: the names in their order with `set`, and the list the hub starts from.
#[must_use]
pub fn document(list: &[(String, bool)]) -> Value {
    json!({
        "vars": list
            .iter()
            .map(|(name, set)| json!({ "name": name, "set": set }))
            .collect::<Vec<_>>(),
        "defaults": crate::config::DEFAULT_ENGINE_VARS,
        "max": appkit_hub::env::MAX_PASS,
    })
}

/// The names of a `POST` body `{ "vars": ["NAME", ...] }`, checked; `Err` says why for the page.
pub fn names_of(body: &[u8]) -> Result<Vec<String>, String> {
    let value: Value =
        serde_json::from_slice(body).map_err(|_| "the body is not JSON".to_owned())?;
    let obj = value
        .as_object()
        .ok_or_else(|| "the body is not an object".to_owned())?;
    if obj.keys().any(|k| k != "vars") {
        return Err("only vars is taken".to_owned());
    }
    let list = obj
        .get("vars")
        .and_then(Value::as_array)
        .ok_or_else(|| "vars must be a list of names".to_owned())?;
    let mut names = Vec::with_capacity(list.len());
    for item in list {
        names.push(
            item.as_str()
                .ok_or_else(|| "vars must be a list of names".to_owned())?
                .to_owned(),
        );
    }
    crate::config::valid_engine_vars(&names)?;
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_body_names_valid_variables_once_and_nothing_else() {
        assert_eq!(
            names_of(br#"{"vars":["RULES_VAULT","X_1"]}"#).unwrap(),
            ["RULES_VAULT", "X_1"]
        );
        assert_eq!(names_of(br#"{"vars":[]}"#).unwrap(), Vec::<String>::new());
        for bad in [
            &br#"{"vars":["A=B"]}"#[..],
            br#"{"vars":["A","a"]}"#,
            br#"{"vars":[1]}"#,
            br#"{"vars":"A"}"#,
            br#"{"vars":["A"],"values":{"A":"x"}}"#,
            br#"[]"#,
            b"not json",
        ] {
            assert!(names_of(bad).is_err(), "{}", String::from_utf8_lossy(bad));
        }
        let many: Vec<String> = (0..=appkit_hub::env::MAX_PASS)
            .map(|i| format!("V{i}"))
            .collect();
        let body = serde_json::to_vec(&json!({ "vars": many })).unwrap();
        assert!(names_of(&body).is_err());
    }

    #[test]
    fn the_document_says_whether_a_name_is_set_and_never_a_value() {
        let doc = document(&[("RULES_VAULT".to_owned(), true), ("GONE".to_owned(), false)]);
        assert_eq!(
            doc["vars"][0],
            json!({ "name": "RULES_VAULT", "set": true })
        );
        assert_eq!(doc["vars"][1], json!({ "name": "GONE", "set": false }));
        assert_eq!(doc["defaults"], json!(["RULES_VAULT"]));
    }
}
