//! The shell of the tasks hub (Tauri): its page in a window of its own instead of a browser tab.
//!
//! Small cut (decided 2026-12-07): a window, one instance, no IPC, around the hub that is there already; the capture
//! hotkey and the installation beside the hub are tasks of their own (the tray with its badge is `tray.rs`). The shell is a client of the hub
//! (`hub.rs`), hands the page its pairing code before the page runs (`script.rs`), keeps every window on the hub
//! (`nav.rs`) and opens the windows the page asks for (`window.rs`). Concept and answers of the spike: `docs/SHELL.md`.

pub mod badge;
pub mod hotkey;
pub mod hub;
pub mod nav;
pub mod script;
pub mod tray;
pub mod window;

/// How long `--smoke` waits for its windows to hold a session.
pub const SMOKE_LIMIT: std::time::Duration = std::time::Duration::from_secs(20);

/// What the arguments of the program ask for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// The window on the hub.
    Window,
    /// The window, then end with 0 once it is paired, or with 1 after [`SMOKE_LIMIT`]. In a run with a config folder of
    /// its own the page opens one more window, which has to be paired too.
    Smoke,
    /// No window: start or find the hub, ask it for a code, print its port and end (`--hub-only`; the test of two
    /// shells against one `hub.json`).
    HubOnly,
    /// The tray only, no window (`--background`: what the login of the hub starts; `Open` in its menu opens the window).
    Background,
}

/// What a run of the shell keeps on the device, besides what the hub keeps.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Keep {
    /// One shell at a time (`tauri-plugin-single-instance`): a second start focuses the window of the first. Only the
    /// person's shell: a run of its own would otherwise focus the person's window and end, or the other way round.
    pub single_instance: bool,
    /// Size and place of `main` from the last time (`tauri-plugin-window-state`, in the config folder of the shell).
    pub window_state: bool,
    /// The symbol in the tray with the number of what waits (`tray.rs`). Only the person's shell: a run of its own
    /// would put a second symbol beside theirs.
    pub tray: bool,
    /// The folder of the WebView2 profile, if not the shell's own one in the person's local app data.
    pub webview: Option<std::path::PathBuf>,
}

/// What a run keeps: a run with a config folder of its own (`TASKS_DESKTOP_CONFIG_DIR`: a test, a sheet, a second hub
/// beside the person's) keeps its WebView2 profile in it (`<config>/webview`), no window state and is no single
/// instance, so it changes nothing the person's shell has and does not meet it; `--smoke` neither.
#[must_use]
pub fn keep(env: &tasks_hub::config::Env, smoke: bool) -> Keep {
    let own = env.path(&format!("{}_CONFIG_DIR", tasks_hub::IDENTITY.env_prefix));
    let persons = !smoke && own.is_none();
    Keep {
        single_instance: persons,
        window_state: persons,
        tray: persons,
        webview: own.map(|dir| dir.join("webview")),
    }
}

/// The mode the arguments name.
///
/// # Errors
///
/// An argument the program does not know (the usage text).
pub fn mode(args: &[String]) -> Result<Mode, String> {
    match args {
        [] => Ok(Mode::Window),
        [one] if one == "--smoke" => Ok(Mode::Smoke),
        [one] if one == "--hub-only" => Ok(Mode::HubOnly),
        [one] if one == tasks_hub::shell::BACKGROUND => Ok(Mode::Background),
        _ => Err("usage: tasks-app [--smoke | --hub-only | --background]".to_owned()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_arguments_name_one_mode() {
        let args = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        assert_eq!(mode(&args(&[])), Ok(Mode::Window));
        assert_eq!(mode(&args(&["--smoke"])), Ok(Mode::Smoke));
        assert_eq!(mode(&args(&["--hub-only"])), Ok(Mode::HubOnly));
        assert_eq!(mode(&args(&["--background"])), Ok(Mode::Background));
        assert!(mode(&args(&["--background", "--smoke"])).is_err());
        assert!(mode(&args(&["--pair", "0123"])).is_err());
        assert!(mode(&args(&["--smoke", "--hub-only"])).is_err());
    }

    #[test]
    fn a_run_with_its_own_config_keeps_nothing_of_the_persons_shell() {
        use tasks_hub::config::Env;
        let person = Env::from_pairs([("APPDATA", "C:/a")]);
        assert_eq!(
            keep(&person, false),
            Keep {
                single_instance: true,
                window_state: true,
                tray: true,
                webview: None
            }
        );
        let smoke = keep(&person, true);
        assert!(!smoke.window_state && !smoke.single_instance && !smoke.tray);
        let own = Env::from_pairs([
            ("TASKS_DESKTOP_CONFIG_DIR", "C:/run/cfg"),
            ("APPDATA", "C:/a"),
        ]);
        for smoke in [false, true] {
            assert_eq!(
                keep(&own, smoke),
                Keep {
                    single_instance: false,
                    window_state: false,
                    tray: false,
                    webview: Some(std::path::PathBuf::from("C:/run/cfg").join("webview"))
                }
            );
        }
    }
}
