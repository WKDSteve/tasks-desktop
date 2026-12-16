//! The shell of the tasks hub (Tauri): its page in a window of its own instead of a browser tab.
//!
//! Small cut (decided 2026-12-07): a window, one instance, no IPC, around the hub that is there already; the tray, the
//! capture hotkey and the installation beside the hub are tasks of their own. The shell is a client of the hub
//! (`hub.rs`), hands the page its pairing code before the page runs (`script.rs`), keeps every window on the hub
//! (`nav.rs`) and opens the windows the page asks for (`window.rs`). Concept and answers of the spike: `docs/SHELL.md`.

pub mod hub;
pub mod nav;
pub mod script;
pub mod window;

/// How long `--smoke` waits for the window to hold a session.
pub const SMOKE_LIMIT: std::time::Duration = std::time::Duration::from_secs(20);

/// What the arguments of the program ask for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// The window on the hub.
    Window,
    /// The window, then end with 0 once it is paired, or with 1 after [`SMOKE_LIMIT`].
    Smoke,
    /// No window: start or find the hub, ask it for a code, print its port and end (`--hub-only`; the test of two
    /// shells against one `hub.json`).
    HubOnly,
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
        _ => Err("usage: tasks-app [--smoke | --hub-only]".to_owned()),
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
        assert!(mode(&args(&["--pair", "0123"])).is_err());
        assert!(mode(&args(&["--smoke", "--hub-only"])).is_err());
    }
}
