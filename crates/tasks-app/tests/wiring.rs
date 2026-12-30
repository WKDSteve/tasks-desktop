//! The strings that hold the shell together, read from the files (TAU-07): what the window may do is set by
//! `tauri.conf.json`, `capabilities/` and the features in `Cargo.toml`, and none of it is a build error when it is
//! wrong. Zero IPC: no command, no permission, no remote origin, no global `__TAURI__`, no asset protocol (TAU-01,
//! TAU-03). And the two names the page and the shell share for the pairing code.

use std::path::{Path, PathBuf};

use serde_json::Value;
use tasks_app::{script, window};

fn crate_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn read(path: &Path) -> String {
    std::fs::read_to_string(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn json(path: &Path) -> Value {
    serde_json::from_str(&read(path)).unwrap_or_else(|e| panic!("{}: {e}", path.display()))
}

fn conf() -> Value {
    json(&crate_dir().join("tauri.conf.json"))
}

// The CSP of the config is a second line only: Tauri applies it to pages it serves itself, and the windows load the
// page of the hub as `WebviewUrl::External`, where only the header of the hub counts (tests/page_csp.rs).
#[test]
fn the_config_has_a_csp_and_no_asset_protocol_and_no_global() {
    let conf = conf();
    let security = &conf["app"]["security"];
    let csp = security["csp"].as_str().expect("a CSP, not null (TAU-03)");
    assert!(csp.contains("default-src 'none'"), "{csp}");
    assert!(csp.contains("object-src 'none'"), "{csp}");
    assert!(!csp.contains("unsafe-eval"), "{csp}");
    assert_eq!(security["assetProtocol"]["enable"], Value::Bool(false));
    assert_eq!(security["assetProtocol"]["scope"], Value::Array(Vec::new()));
    assert_eq!(conf["app"]["withGlobalTauri"], Value::Bool(false));
    // No script of the shell in the page: it runs in the window as it runs in a browser (`freezePrototype` would
    // freeze `Object.prototype` in it).
    assert!(security["freezePrototype"].is_null(), "{security}");
    // No page of the shell's own: the windows show the hub.
    assert!(conf["build"]["frontendDist"].is_null(), "{conf}");
    assert!(conf["build"]["devUrl"].is_null(), "{conf}");
    // No setup before there is a way to sign it (tasks-desktop/entscheidung-signierweg-vor-dem-ersten-setup).
    assert_eq!(conf["bundle"]["active"], Value::Bool(false));
    assert_eq!(conf["bundle"]["targets"], Value::Array(Vec::new()));
}

#[test]
fn the_windows_are_made_in_code_and_named_in_the_one_capability() {
    let conf = conf();
    // `main` needs the port of the hub, which is known only at run time.
    assert_eq!(conf["app"]["windows"], Value::Array(Vec::new()));
    let dir = crate_dir().join("capabilities");
    let files: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(files, ["main.json"]);
    let capability = json(&dir.join("main.json"));
    let windows: Vec<&str> = capability["windows"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w.as_str().unwrap())
        .collect();
    assert_eq!(
        windows,
        [window::MAIN, &format!("{}*", window::DETACHED_PREFIX)]
    );
    assert_eq!(capability["permissions"], Value::Array(Vec::new()));
    assert!(capability["remote"].is_null(), "{capability}");
    assert!(capability["webviews"].is_null(), "{capability}");
}

#[test]
fn no_command_is_handed_to_the_page() {
    let src = crate_dir().join("src");
    for entry in std::fs::read_dir(&src).unwrap() {
        let path = entry.unwrap().path();
        let text = read(&path);
        for word in [
            "invoke_handler",
            "generate_handler",
            "tauri::command",
            "tauri_plugin_opener::init",
            "withGlobalTauri",
        ] {
            assert!(!text.contains(word), "{} names {word}", path.display());
        }
    }
}

/// The features of tauri are the window's and, with the reason in `Cargo.toml` (TAU-04), the two of the tray
/// (`huelle-tray-mit-badge`): `tray-icon` and `image-png` for its pre-drawn files. Nothing else: no asset protocol, no
/// global `__TAURI__`.
#[test]
fn tauri_has_no_feature_beyond_the_window_and_the_tray() {
    let manifest: Vec<String> = read(&crate_dir().join("Cargo.toml"))
        .lines()
        .filter(|line| line.starts_with("tauri ") || line.starts_with("tauri="))
        .map(str::to_owned)
        .collect();
    assert_eq!(manifest.len(), 1, "{manifest:?}");
    assert!(
        manifest[0]
            .contains(r#"features = ["wry", "common-controls-v6", "tray-icon", "image-png"]"#),
        "{manifest:?}"
    );
    assert!(
        manifest[0].contains("default-features = false"),
        "{manifest:?}"
    );
}

#[test]
fn the_page_reads_the_code_and_the_session_where_the_shell_puts_them() {
    let ui = crate_dir().join("..").join("..").join("ui").join("src");
    let main = read(&ui.join("main.ts"));
    assert!(
        main.contains(&format!("takeInjected(window, '{}')", script::PAIR_GLOBAL)),
        "ui/src/main.ts no longer reads {}",
        script::PAIR_GLOBAL
    );
    let app = read(&ui.join("lib").join("app.svelte.ts"));
    assert!(
        app.contains(&format!("TOKEN_KEY = '{}'", script::SESSION_KEY)),
        "the page keeps its session under another key than {}",
        script::SESSION_KEY
    );
}

/// The capture window: the page and the shell must name the same mode (`?window=capture`) and the same title the shell
/// hides the window by (`script::CAPTURE_HIDE`). The window flow itself is the shell's (`src/window.rs`); here only the
/// two strings they share are held together (TAU-07).
#[test]
fn the_page_and_the_shell_agree_on_the_capture_window() {
    let ui = crate_dir().join("..").join("..").join("ui").join("src");
    let cw = read(&ui.join("lib").join("captureWindow.ts"));
    assert!(
        cw.contains(&format!("CAPTURE_WINDOW = '{}'", window::CAPTURE)),
        "captureWindow.ts names another capture window than {}",
        window::CAPTURE
    );
    assert!(
        cw.contains(&format!("CAPTURE_HIDE_TITLE = '{}'", script::CAPTURE_HIDE)),
        "captureWindow.ts sets another hide title than {}",
        script::CAPTURE_HIDE
    );
    let app = read(&ui.join("App.svelte"));
    assert!(
        app.contains("isCaptureWindow("),
        "App.svelte no longer reads the capture mode of the address"
    );
}

/// The hub that starts the shell waits for `note_running` and opens the browser without it (`tasks_hub::shell::start`):
/// the word comes after the window and the tray, never before something that can still fail.
#[test]
fn the_shell_says_that_it_stands_only_after_its_window_and_its_tray() {
    let main = read(&crate_dir().join("src").join("main.rs"));
    let at = |what: &str| {
        assert_eq!(main.matches(what).count(), 1, "{what}");
        main.find(what).unwrap()
    };
    let word = at("tasks_hub::shell::note_running(");
    assert!(at("hub::prepare(&program))?") < word);
    assert!(at("window::open_main(app") < word);
    assert!(at("tasks_app::tray::install(&handle") < word);
}
