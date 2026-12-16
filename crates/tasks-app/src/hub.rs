//! The hub the window shows: the shell is a client of it, as the Start menu entry is.
//!
//! The shell starts no hub of its own and runs none in its process (decided 2026-12-07, "Client des Hubs"). It asks
//! the hub program to start in the background (`<program> start`, `appkit_hub::background::start_from`), which finds a
//! hub that runs already through its `hub.json` and starts one only when none does: a shell and a hub, or two
//! shells, never make two hubs. Then it asks the running hub for a one-time pairing code with the control secret,
//! the way `tasks-hub open` does.

use std::path::{Path, PathBuf};

use tasks_hub::background;
use tasks_hub::config::Env;

/// The names the hub program may have beside the shell: the installed one (`tasks-desktop.exe`) and the one of a
/// build (`tasks-hub.exe`).
#[must_use]
pub fn sibling_names() -> [String; 2] {
    [
        background::program_file(),
        format!(
            "{}{}",
            tasks_hub::IDENTITY.binary,
            std::env::consts::EXE_SUFFIX
        ),
    ]
}

/// The hub program this shell starts: the one beside it (a build, or the installation that lays the shell beside the
/// hub), else the installed one.
///
/// # Errors
///
/// No hub program beside the shell and none installed.
pub fn program(own_dir: &Path, env: &Env) -> Result<PathBuf, String> {
    for name in sibling_names() {
        let candidate = own_dir.join(name);
        if candidate.is_file() {
            return Ok(candidate);
        }
    }
    background::installed_program(env).map_err(|why| {
        format!(
            "no hub beside {} and none installed: {why}",
            own_dir.display()
        )
    })
}

/// The hub that runs, or the one `program` started: its port and a new pairing code for one window.
///
/// # Errors
///
/// A text for the person: the hub did not start, or gave no code.
pub async fn prepare(program: &Path) -> Result<(u16, String), String> {
    let program = program.to_owned();
    // `start_from` blocks while `<program> start` runs; it waits on a thread of its own.
    tokio_blocking(move || background::start_from(&program)).await?;
    tasks_hub::app::window_pairing().await
}

async fn tokio_blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("the start of the hub stopped: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_hub_beside_the_shell_comes_first() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-app-program");
        let built = dir.path().join(&sibling_names()[1]);
        std::fs::write(&built, b"").unwrap();
        assert_eq!(program(dir.path(), &Env::from_process()).unwrap(), built);
        let installed = dir.path().join(&sibling_names()[0]);
        std::fs::write(&installed, b"").unwrap();
        assert_eq!(
            program(dir.path(), &Env::from_process()).unwrap(),
            installed
        );
    }
}
