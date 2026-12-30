//! The global hotkey that opens the quick-capture window of the shell (`window.rs`, the window with the capture page).
//!
//! The hub carries the accelerator as a string in its config (`tasks-hub` `TasksSettings::shortcut`); the shell reads
//! it when it starts, parses it the way the `global-shortcut` plugin spells an accelerator, and falls back to
//! [`DEFAULT_SHORTCUT`] when there is none or it cannot be parsed. The German names of the modifier keys (`Strg`,
//! `Umschalt`) are read too, so a person who writes the key the way Windows names it still gets what they meant.

use std::str::FromStr;

use tauri_plugin_global_shortcut::Shortcut;

/// The hotkey the shell takes when the config names none, or names one it cannot parse.
pub const DEFAULT_SHORTCUT: &str = "Ctrl+Alt+T";

/// Parse an accelerator like `Ctrl+Alt+T` into a [`Shortcut`]. The German names of the modifier keys are accepted too.
///
/// # Errors
///
/// A string the `global-shortcut` plugin does not understand (after the German names are mapped).
pub fn parse_shortcut(text: &str) -> Result<Shortcut, String> {
    let mapped = map_modifiers(text);
    Shortcut::from_str(&mapped).map_err(|e| format!("{text:?} is no hotkey ({e})"))
}

/// Replace the German names of the modifier keys with the ones the plugin knows, token by token (a `+` splits the
/// accelerator). The key itself is left as it is.
fn map_modifiers(text: &str) -> String {
    text.split('+')
        .map(|part| {
            let trimmed = part.trim();
            match trimmed.to_ascii_lowercase().as_str() {
                "strg" => "Control".to_owned(),
                "umschalt" => "Shift".to_owned(),
                _ => trimmed.to_owned(),
            }
        })
        .collect::<Vec<_>>()
        .join("+")
}

/// The default hotkey as a [`Shortcut`]; it parses, so the shell always has one.
#[must_use]
pub fn default_shortcut() -> Shortcut {
    parse_shortcut(DEFAULT_SHORTCUT).expect("the default hotkey parses")
}

/// The hotkey the shell uses, and a warning when the config named one that could not be parsed (for the caller to
/// print). Reads the config folder of this device; a missing file or key is the default, without a warning.
#[must_use]
pub fn configured(env: &tasks_hub::config::Env) -> (Shortcut, Option<String>) {
    let named = tasks_hub::config::config_dir(env)
        .and_then(|dir| tasks_hub::config::load_file(&dir).ok())
        .and_then(|cfg| cfg.app.shortcut);
    match named {
        Some(text) => match parse_shortcut(&text) {
            Ok(shortcut) => (shortcut, None),
            Err(why) => (
                default_shortcut(),
                Some(format!(
                    "{why}; the default {DEFAULT_SHORTCUT} is used instead"
                )),
            ),
        },
        None => (default_shortcut(), None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_default_parses() {
        assert!(parse_shortcut(DEFAULT_SHORTCUT).is_ok());
        // `default_shortcut` must never panic.
        let _ = default_shortcut();
    }

    #[test]
    fn the_german_names_of_the_modifier_keys_are_read() {
        assert_eq!(
            parse_shortcut("Strg+Alt+T").unwrap(),
            parse_shortcut("Control+Alt+T").unwrap()
        );
        assert_eq!(
            parse_shortcut("Strg+Umschalt+N").unwrap(),
            parse_shortcut("Control+Shift+N").unwrap()
        );
        // The case of a token does not matter, and spaces around a `+` are allowed.
        assert_eq!(
            parse_shortcut("strg + alt + t").unwrap(),
            parse_shortcut("Control+Alt+T").unwrap()
        );
    }

    #[test]
    fn a_string_that_is_no_hotkey_is_an_error() {
        for bad in ["", "Strg", "Ctrl+", "++", "Ctrl+Alt+NotAKey"] {
            assert!(parse_shortcut(bad).is_err(), "{bad} parsed");
        }
    }
}
