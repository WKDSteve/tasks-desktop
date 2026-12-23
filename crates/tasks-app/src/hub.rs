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
    tokio_blocking(move || start_hub(&program)).await?;
    tasks_hub::app::window_pairing().await
}

/// How long `<program> start --no-shell` may take; it waits twenty seconds for its hub itself.
const START_LIMIT: std::time::Duration = std::time::Duration::from_secs(60);
/// The most it may print, per stream.
const START_OUTPUT: usize = 64 * 1024;

/// What `<program> start` came to, from `run` below.
#[derive(Debug, PartialEq, Eq)]
enum Started {
    /// Exit 0.
    Up,
    /// Exit 2: a hub that does not know the word it was given.
    Usage,
    /// Anything else.
    Failed,
}

/// Start the hub, or find the one that runs: `<program> start --no-shell`, so that the hub does not start a shell in
/// turn (the word is an argument, not a variable: a variable would stay with the hub in the background and everything it
/// starts). A hub older than the shell does not know the word (exit 2) and is asked without it; it knows no shell either.
fn start_hub(program: &Path) -> Result<String, String> {
    start_hub_with(&mut |args| run(program, args))
}

/// What one run of `<program> start ...` gave.
type Ran = Result<(Started, String), String>;

fn start_hub_with(run: &mut dyn FnMut(&[&str]) -> Ran) -> Result<String, String> {
    let (how, printed) = run(&["start", tasks_hub::shell::NO_SHELL])?;
    let (how, printed) = if how == Started::Usage {
        run(&["start"])?
    } else {
        (how, printed)
    };
    match how {
        Started::Up => Ok(printed),
        _ => Err("the hub did not start (see above)".to_owned()),
    }
}

/// Run `<program> <args>`: what it printed, and how it ended. Its complaint goes to stderr line by line; what it left
/// running (the hub in the background) is kept.
fn run(program: &Path, args: &[&str]) -> Ran {
    use appkit_core::child::{self, Environment, Leftovers, Run, Start, Stream};
    // The hub inherits every inheritable handle of this process, not only its stdio: the pipes of this call stay out.
    #[cfg(windows)]
    appkit_core::handles::keep_standard_handles();
    let spec = Run {
        start: Start::new("tasks-app start of the hub", program)
            .args(args.iter().copied())
            .env(Environment::Inherited {
                set: Vec::new(),
                remove: Vec::new(),
            }),
        stdin: Vec::new(),
        timeout: START_LIMIT,
        max_stdout: START_OUTPUT,
        max_stderr: START_OUTPUT,
        leftovers: Leftovers::Keep,
    };
    let mut printed = String::new();
    let code =
        tauri::async_runtime::block_on(child::run_lines(spec, |stream, line| match stream {
            Stream::Stdout => {
                printed.push_str(line);
                printed.push('\n');
            }
            Stream::Stderr => eprintln!("{line}"),
        }))
        .map_err(|e| format!("the hub program did not start: {e}"))?;
    let how = match code {
        Some(0) => Started::Up,
        Some(2) => Started::Usage,
        _ => Started::Failed,
    };
    Ok((how, printed))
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
    fn the_hub_is_asked_not_to_start_a_shell_and_an_old_hub_is_asked_without_the_word() {
        let mut calls: Vec<Vec<String>> = Vec::new();
        let mut answers = vec![Started::Up].into_iter();
        let said = start_hub_with(&mut |args| {
            calls.push(args.iter().map(|a| (*a).to_owned()).collect());
            Ok((answers.next().unwrap(), "up\n".to_owned()))
        });
        assert_eq!(said.as_deref(), Ok("up\n"));
        assert_eq!(calls, [["start", "--no-shell"]]);

        // A hub that does not know the word: once more without it.
        let mut calls: Vec<Vec<String>> = Vec::new();
        let mut answers = vec![Started::Usage, Started::Up].into_iter();
        let said = start_hub_with(&mut |args| {
            calls.push(args.iter().map(|a| (*a).to_owned()).collect());
            Ok((answers.next().unwrap(), "up\n".to_owned()))
        });
        assert!(said.is_ok());
        assert_eq!(calls, [vec!["start", "--no-shell"], vec!["start"]]);

        // A hub that fails is an error, and is not asked again.
        let mut asked = 0;
        let said = start_hub_with(&mut |_| {
            asked += 1;
            Ok((Started::Failed, String::new()))
        });
        assert!(said.is_err());
        assert_eq!(asked, 1);
    }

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
