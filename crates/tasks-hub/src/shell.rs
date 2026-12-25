//! The shell beside the installed hub program: when it is installed, the page opens in its window instead of the browser
//! and the login starts its tray (decided 2026-12-23, "Weg C": nothing of the links or the login entry changes, the hub
//! program they name starts the shell).
//!
//! The shell is `tasks-app` (`crates/tasks-app`), a file next to the installed hub program, found by its fixed name in the
//! folder of the program that runs, never by `PATH` or the working folder. A hub that does not run from the installed
//! place (a build in the repository) starts none, and neither does a hub when `config.json` says `page_in_browser`. A
//! shell that cannot be started, or ends at once (a broken file, no WebView2), is not an error: the page opens in the
//! browser as it always did, and one line says why (`shell.log` in the config folder). Starting the shell never stops the
//! hub from starting.
//!
//! The shell starts the hub itself (`<hub> start --no-shell`): the word is an argument and not a variable of the
//! environment, since a variable is inherited by the hub in the background and by everything it starts, which would then
//! never open the shell again.

use std::path::{Path, PathBuf};
use std::time::Duration;

/// The argument of `start` (and `open`, `restart`) that keeps the hub from starting the shell: the shell starts the hub
/// with it.
pub const NO_SHELL: &str = "--no-shell";
/// The argument of the shell for the login: the tray only, no window.
pub const BACKGROUND: &str = "--background";
/// The file the lines about the shell go to, in the config folder (`BACKGROUND_FILES` of `background`).
pub const LOG_FILE: &str = "shell.log";

/// The file the shell writes its process id to, in the config folder, once its window or its tray stands: what [`start`]
/// waits for. A second start of the shell hands over to the first and ends at once, which is no failure when a first one
/// runs.
pub const PID_FILE: &str = "shell.pid";

/// How long the shell has to say that its window stands: it waits up to a minute for the hub itself
/// (`START_LIMIT` in `tasks-app`), and opens the window after that.
const READY_LIMIT: Duration = Duration::from_secs(75);
/// After this long a person who waits for the window is told what is waited for.
const SAY_AFTER: Duration = Duration::from_secs(3);
/// How often that is looked at.
const POLL: Duration = Duration::from_millis(100);
/// The log is cut when it grows past this.
const LOG_MAX: u64 = 64 * 1024;

/// The name the shell has on the release page of the Windows build (`rolling.yml`), beside the hub program's
/// `tasks-hub-windows-x86_64.exe`: `install` takes it as the shell too, and installs it as [`shell_file`].
pub const RELEASE_FILE: &str = "tasks-app-windows-x86_64.exe";

/// The file name of the shell on this system.
#[must_use]
pub fn shell_file() -> String {
    format!("tasks-app{}", std::env::consts::EXE_SUFFIX)
}

/// The shell that belongs to the hub program `own`, when `own` is the installed one (`installed`): the file of the shell
/// in the same folder. `None`: not installed, or this is not the installed hub (a build).
#[must_use]
pub fn beside(own: &Path, installed: &Path) -> Option<PathBuf> {
    let same = |a: &Path, b: &Path| match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if !same(own, installed) {
        return None;
    }
    let shell = installed.parent()?.join(shell_file());
    shell.is_file().then_some(shell)
}

/// What the shell is started for.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Want {
    /// The person asked for the page: the window opens.
    Window,
    /// The login: the tray, no window.
    Background,
}

impl Want {
    fn args(self) -> &'static [&'static str] {
        match self {
            Want::Window => &[],
            Want::Background => &[BACKGROUND],
        }
    }
}

/// Why no shell was started.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Skipped {
    /// `page_in_browser` in `config.json`, or no installed shell: nothing to say.
    Quiet,
    /// There is one and it did not come up: the line for the log.
    Failed(String),
}

/// What starting a program and looking at it comes to; the system's, or a double in a test.
pub trait Starter {
    /// Start `program` with `args` and return its process id.
    ///
    /// # Errors
    ///
    /// Why it did not start.
    fn spawn(&self, program: &Path, args: &[&str]) -> Result<u32, String>;
    /// Whether the process still runs, and (when `written` is given) did not start after that time: a process id that
    /// another program took over is not the one.
    fn alive(&self, pid: u32, written: Option<std::time::SystemTime>) -> bool;
    /// Wait.
    fn pause(&self, how_long: Duration);
    /// Tell the person at the terminal something.
    fn say(&self, line: &str);
}

/// The system: `appkit_core::launch` and the process table.
pub struct System;

impl Starter for System {
    fn spawn(&self, program: &Path, args: &[&str]) -> Result<u32, String> {
        let cwd = program
            .parent()
            .ok_or("the shell has no folder")?
            .to_owned();
        appkit_core::launch::spawn(
            program,
            args,
            &appkit_core::launch::LaunchOpts {
                cwd: &cwd,
                window: appkit_core::launch::Window::Default,
            },
        )
    }

    fn alive(&self, pid: u32, written: Option<std::time::SystemTime>) -> bool {
        appkit_core::family::process_alive(pid, written)
    }

    fn pause(&self, how_long: Duration) {
        std::thread::sleep(how_long);
    }

    fn say(&self, line: &str) {
        use std::io::Write as _;
        // Without a terminal (a link, a double click) nobody reads it, and a write that fails is no reason to end.
        let _ = writeln!(std::io::stdout(), "{line}");
    }
}

/// The process id in `shell.pid` of `dir`.
fn noted(dir: &Path) -> Option<u32> {
    std::fs::read_to_string(dir.join(PID_FILE))
        .ok()?
        .trim()
        .parse()
        .ok()
}

/// Whether a shell runs: the process id in `shell.pid` of `dir` is alive (and began before the file was written).
#[must_use]
pub fn running(dir: &Path, with: &dyn Starter) -> bool {
    let path = dir.join(PID_FILE);
    let written = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    noted(dir).is_some_and(|pid| with.alive(pid, written))
}

/// The shell says that it stands: its process id in `dir` (the config folder). Called once the window or the tray is there.
pub fn note_running(dir: &Path) {
    let _ = std::fs::create_dir_all(dir)
        .and_then(|()| std::fs::write(dir.join(PID_FILE), std::process::id().to_string()));
}

/// The shell that ends takes its note away, when it is its own.
pub fn forget_running(dir: &Path) {
    let path = dir.join(PID_FILE);
    if std::fs::read_to_string(&path).is_ok_and(|t| t.trim() == std::process::id().to_string()) {
        let _ = std::fs::remove_file(path);
    }
}

/// Start the shell `shell` for `want`, unless the person wants the browser (`in_browser`), and wait for its word that it
/// stands: the shell writes its process id to `shell.pid` of `dir` (the config folder) once its window (or, for the login,
/// its tray) is there. A process that is alive says nothing: a shell can fail seconds after its start (it waits for the
/// hub, WebView2 comes up cold), and then neither a window nor the browser would open. A shell that ended while another
/// one runs is a second start that handed over to the first, which comes to the front. Whoever waits for the window is told
/// so once, after [`SAY_AFTER`]; the login has nobody to tell.
///
/// # Errors
///
/// [`Skipped`]: nothing to say, or the line about why it did not come up.
pub fn start(
    shell: Option<&Path>,
    dir: &Path,
    in_browser: bool,
    want: Want,
    with: &dyn Starter,
) -> Result<(), Skipped> {
    let Some(shell) = shell.filter(|_| !in_browser) else {
        return Err(Skipped::Quiet);
    };
    if !running(dir, with) {
        // The note of a shell that was ended hard: its process id may be the one the system gives out next.
        let _ = std::fs::remove_file(dir.join(PID_FILE));
    }
    let pid = with
        .spawn(shell, want.args())
        .map_err(|why| Skipped::Failed(format!("{} did not start: {why}", shell.display())))?;
    let mut waited = Duration::ZERO;
    while waited < READY_LIMIT {
        with.pause(POLL);
        waited += POLL;
        if noted(dir) == Some(pid) {
            return Ok(());
        }
        if !with.alive(pid, None) {
            if running(dir, with) {
                return Ok(());
            }
            return Err(Skipped::Failed(format!(
                "{} ended after {} ms, before its window stood",
                shell.display(),
                waited.as_millis()
            )));
        }
        if waited == SAY_AFTER && want == Want::Window {
            with.say(&format!(
                "waiting for the window (at most {} s, then the page opens in the browser)",
                READY_LIMIT.as_secs()
            ));
        }
    }
    Err(Skipped::Failed(format!(
        "{} did not say within {} s that its window stands",
        shell.display(),
        READY_LIMIT.as_secs()
    )))
}

/// The file the new shell is copied to before it replaces the installed one, and the one the installed one is moved to
/// when it is held.
fn sidecar(target: &Path, ending: &str) -> PathBuf {
    let mut name = target.as_os_str().to_owned();
    name.push(ending);
    PathBuf::from(name)
}

/// The SHA-256 of a file, in lower-case hex.
fn sha256(path: &Path) -> std::io::Result<String> {
    use sha2::{Digest as _, Sha256};
    use std::fmt::Write as _;
    let mut hash = Sha256::new();
    let mut file = std::fs::File::open(path)?;
    let mut buffer = vec![0; 64 * 1024];
    loop {
        let read = std::io::Read::read(&mut file, &mut buffer)?;
        if read == 0 {
            break;
        }
        hash.update(&buffer[..read]);
    }
    let mut hex = String::new();
    for byte in hash.finalize() {
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(hex)
}

/// `install`: put the shell that lies beside the program that runs (`from_dir`) next to the installed hub (`to_dir`), if it
/// is the one this hub was built with (`expected`, its SHA-256, built into the hub program). `from_dir` can be the folder
/// of downloads, where any program may have left a file of that name, and the login would start it from then on. A word in
/// the file that names the build would not do: another file can hold it as well. A hub that was built without a shell
/// (`None`) installs none.
///
/// What it says is for the person at the terminal; it is never an error, the hub is installed whatever comes of this:
///
/// - no shell in `from_dir`: nothing is touched, an installed shell stays as it is;
/// - the same folder: nothing to copy;
/// - else the copy goes to `tasks-app.exe.new`, that copy is checked (not the file it came from, which can change in
///   between) and moved over the installed file in one step, so a copy that is cut short, or a file that is held, leaves
///   the installed shell as it was. A running shell holds its file; Windows lets the held file be renamed, so it is moved
///   aside (`.old`, removed by the next install) and the new one takes its place, and the text says that the old one runs
///   until it is ended; when that does not work either, the installed one stays and the text says it.
#[must_use]
pub fn install_beside(from_dir: &Path, to_dir: &Path, expected: Option<&str>) -> String {
    let name = shell_file();
    let target = to_dir.join(&name);
    if let (Ok(a), Ok(b)) = (
        std::fs::canonicalize(from_dir),
        std::fs::canonicalize(to_dir),
    ) && a == b
    {
        return String::new();
    }
    let found: Vec<PathBuf> = [name.as_str(), RELEASE_FILE]
        .into_iter()
        .map(|file| from_dir.join(file))
        .filter(|path| path.is_file())
        .collect();
    let Some(first) = found.first() else {
        return match expected {
            None => String::new(),
            Some(_) if target.is_file() => {
                "no shell beside this program: the installed one stays as it is\n".to_owned()
            }
            Some(_) => "no shell beside this program: the page opens in the browser\n".to_owned(),
        };
    };
    let Some(expected) = expected else {
        return format!(
            "{} was not installed: this hub was built without a shell\n",
            first.display()
        );
    };
    let part = sidecar(&target, ".new");
    let old = sidecar(&target, ".old");
    let copied = std::fs::create_dir_all(to_dir).and_then(|()| {
        for from in &found {
            std::fs::copy(from, &part)?;
            if sha256(&part)?.eq_ignore_ascii_case(expected) {
                return Ok(true);
            }
        }
        Ok(false)
    });
    match copied {
        Ok(true) => {}
        Ok(false) => {
            let _ = std::fs::remove_file(&part);
            return format!(
                "{} was not installed: it is not the shell this hub was built with\n",
                first.display()
            );
        }
        Err(why) => {
            let _ = std::fs::remove_file(&part);
            return format!(
                "the shell was not installed (it could not be copied: {why}); the hub is\n"
            );
        }
    }
    // What the install before this one moved aside; a shell that still runs from it holds it.
    let _ = std::fs::remove_file(&old);
    let mut old_runs = old.exists();
    let mut moved = std::fs::rename(&part, &target);
    if moved.is_err() {
        // Held by a running shell: move the old one aside and try again.
        let aside = target.is_file() && std::fs::rename(&target, &old).is_ok();
        moved = std::fs::rename(&part, &target);
        if aside && moved.is_err() {
            let _ = std::fs::rename(&old, &target);
        }
        old_runs |= aside;
    }
    match moved {
        Ok(()) if old_runs => format!(
            "installed the shell: {}\nthe shell that runs is still the old one: end it with Quit in its tray menu, the next start is the new one\n",
            target.display()
        ),
        Ok(()) => format!("installed the shell: {}\n", target.display()),
        Err(why) => {
            let _ = std::fs::remove_file(&part);
            format!(
                "the shell was not installed ({why}); the installed one stays (is it running? end it from the tray, then install again)\n"
            )
        }
    }
}

/// `uninstall`: remove the installed shell and what `install` left beside it. A shell that runs holds its file and stays:
/// the text says so. Nothing is said when there was none.
#[must_use]
pub fn remove_installed(to_dir: &Path) -> String {
    let target = to_dir.join(shell_file());
    let mut said = String::new();
    for file in [
        sidecar(&target, ".new"),
        sidecar(&target, ".old"),
        target.clone(),
    ] {
        match std::fs::remove_file(&file) {
            Ok(()) if file == target => {
                said.push_str(&format!("removed the shell: {}\n", file.display()))
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => said.push_str(&format!(
                "the shell {} stays ({e}); end it from the tray, then delete the file\n",
                file.display()
            )),
            _ => {}
        }
    }
    said
}

/// One line for `shell.log` in `dir`, after the log was cut when it grew past [`LOG_MAX`]. A line that cannot be written
/// goes to stderr: it is no reason to fail.
pub fn log_line(dir: &Path, line: &str) {
    use std::io::Write as _;
    let path = dir.join(LOG_FILE);
    if std::fs::metadata(&path).is_ok_and(|m| m.len() > LOG_MAX) {
        let _ = std::fs::remove_file(&path);
    }
    let said = std::fs::create_dir_all(dir)
        .and_then(|()| {
            std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
        })
        .and_then(|mut file| writeln!(file, "{line}"));
    if said.is_err() {
        eprintln!("{line}");
    }
}

#[cfg(test)]
mod tests {
    use std::cell::{Cell, RefCell};

    use super::*;

    /// A starter that records what it was asked. The process it starts has the id 7.
    #[derive(Default)]
    struct Fake {
        spawned: RefCell<Vec<Vec<String>>>,
        refuse: bool,
        /// The looks (one each [`POLL`]) so far.
        looks: Cell<u32>,
        /// The look at which the process ends; none: it stays.
        ends_at: Option<u32>,
        /// The look at which it says that it stands, and the folder it says it in.
        stands_at: Option<(u32, PathBuf)>,
        /// Another shell that runs.
        other: Option<u32>,
        /// What the person was told.
        said: RefCell<Vec<String>>,
    }

    impl Starter for Fake {
        fn spawn(&self, _program: &Path, args: &[&str]) -> Result<u32, String> {
            if self.refuse {
                return Err("the file is broken".to_owned());
            }
            self.spawned
                .borrow_mut()
                .push(args.iter().map(|a| (*a).to_owned()).collect());
            Ok(7)
        }
        fn alive(&self, pid: u32, _written: Option<std::time::SystemTime>) -> bool {
            if pid == 7 && !self.spawned.borrow().is_empty() {
                return self.ends_at.is_none_or(|end| self.looks.get() < end);
            }
            self.other == Some(pid)
        }
        fn pause(&self, how_long: Duration) {
            assert_eq!(how_long, POLL);
            self.looks.set(self.looks.get() + 1);
            if let Some((at, dir)) = &self.stands_at
                && self.looks.get() == *at
            {
                std::fs::write(dir.join(PID_FILE), "7").unwrap();
            }
        }
        fn say(&self, line: &str) {
            self.said.borrow_mut().push(line.to_owned());
        }
    }

    const SHELL: &str = "C:/apps/tasks-app.exe";

    fn ask(dir: &Path, want: Want, with: &Fake) -> Result<(), Skipped> {
        start(Some(Path::new(SHELL)), dir, false, want, with)
    }

    fn why(got: Result<(), Skipped>) -> String {
        match got {
            Err(Skipped::Failed(line)) => line,
            other => panic!("a failure with a line was expected: {other:?}"),
        }
    }

    #[test]
    fn a_shell_that_says_it_stands_is_started_for_the_window_or_for_the_login() {
        for (want, args) in [(Want::Window, vec![]), (Want::Background, vec![BACKGROUND])] {
            let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-stands");
            let fake = Fake {
                stands_at: Some((5, dir.path().to_path_buf())),
                ..Fake::default()
            };
            assert_eq!(ask(dir.path(), want, &fake), Ok(()));
            assert_eq!(*fake.spawned.borrow(), [args]);
            assert_eq!(fake.looks.get(), 5, "no longer than it takes");
        }
    }

    #[test]
    fn no_shell_or_the_browser_wanted_starts_nothing_and_says_nothing() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-quiet");
        let fake = Fake::default();
        assert_eq!(
            start(None, dir.path(), false, Want::Window, &fake),
            Err(Skipped::Quiet)
        );
        assert_eq!(
            start(
                Some(Path::new(SHELL)),
                dir.path(),
                true,
                Want::Window,
                &fake
            ),
            Err(Skipped::Quiet)
        );
        assert!(fake.spawned.borrow().is_empty());
    }

    /// A cold WebView2, a virus scanner, a hub that takes long: the shell is alive for a while and fails then.
    #[test]
    fn a_shell_that_fails_late_or_never_stands_is_a_failure_and_a_slow_one_is_not() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-late");
        // Ten seconds alive, then gone, and it never said that it stands.
        let late = Fake {
            ends_at: Some(100),
            ..Fake::default()
        };
        let line = why(ask(dir.path(), Want::Window, &late));
        assert!(line.contains("ended after 10000 ms"), "{line}");
        // Alive for good and never a window.
        let hangs = Fake::default();
        let line = why(ask(dir.path(), Want::Window, &hangs));
        assert!(line.contains("did not say within 75 s"), "{line}");
        // Forty seconds until the window stands.
        let slow = Fake {
            stands_at: Some((400, dir.path().to_path_buf())),
            ..Fake::default()
        };
        assert_eq!(ask(dir.path(), Want::Window, &slow), Ok(()));
    }

    #[test]
    fn whoever_waits_long_for_the_window_is_told_once_and_the_login_is_not() {
        for (want, stands_at, lines) in [
            (Want::Window, 29, 0),
            (Want::Window, 400, 1),
            (Want::Background, 400, 0),
        ] {
            let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-told");
            let fake = Fake {
                stands_at: Some((stands_at, dir.path().to_path_buf())),
                ..Fake::default()
            };
            assert_eq!(ask(dir.path(), want, &fake), Ok(()));
            let said = fake.said.borrow();
            assert_eq!(said.len(), lines, "{want:?} {stands_at}: {said:?}");
            assert!(
                said.iter().all(|line| line.contains("at most 75 s")),
                "{said:?}"
            );
        }
    }

    #[test]
    fn a_second_start_that_hands_over_to_a_running_shell_is_no_failure() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-second");
        let second = |other| Fake {
            ends_at: Some(2),
            other,
            ..Fake::default()
        };
        // No other shell: ending at once is a failure.
        why(ask(dir.path(), Want::Window, &second(None)));
        // One that runs (in the tray): one start, no second shell stays, its note is left alone.
        std::fs::write(dir.path().join(PID_FILE), "4242").unwrap();
        let fake = second(Some(4242));
        assert_eq!(ask(dir.path(), Want::Window, &fake), Ok(()));
        assert_eq!(fake.spawned.borrow().len(), 1);
        assert_eq!(noted(dir.path()), Some(4242));
        // The note of a process that is gone does not excuse a quick end.
        why(ask(dir.path(), Want::Window, &second(None)));
    }

    #[test]
    fn an_old_note_with_the_id_of_the_new_process_is_not_its_word() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-stale");
        std::fs::write(dir.path().join(PID_FILE), "7").unwrap();
        let dies = Fake {
            ends_at: Some(2),
            ..Fake::default()
        };
        why(ask(dir.path(), Want::Window, &dies));
    }

    #[test]
    fn the_shell_notes_its_process_id_and_takes_the_note_away_only_when_it_is_its_own() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-pid");
        note_running(dir.path());
        let own = std::process::id().to_string();
        assert_eq!(
            std::fs::read_to_string(dir.path().join(PID_FILE)).unwrap(),
            own
        );
        std::fs::write(dir.path().join(PID_FILE), "1").unwrap();
        forget_running(dir.path());
        assert!(
            dir.path().join(PID_FILE).exists(),
            "another shell's note stays"
        );
        note_running(dir.path());
        forget_running(dir.path());
        assert!(!dir.path().join(PID_FILE).exists());
    }

    #[test]
    fn a_file_that_does_not_start_is_a_line_for_the_log() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-broken");
        let broken = Fake {
            refuse: true,
            ..Fake::default()
        };
        let line = why(ask(dir.path(), Want::Background, &broken));
        assert!(line.contains("the file is broken"), "{line}");
    }

    #[test]
    fn only_the_installed_hub_has_a_shell_and_only_by_its_fixed_name_beside_it() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-beside");
        let hub = dir.path().join("tasks-desktop.exe");
        let build = dir.path().join("tasks-hub.exe");
        std::fs::write(&hub, b"").unwrap();
        std::fs::write(&build, b"").unwrap();
        assert_eq!(beside(&hub, &hub), None, "no file of the shell yet");
        let shell = dir.path().join(shell_file());
        std::fs::write(&shell, b"").unwrap();
        assert_eq!(beside(&hub, &hub), Some(shell));
        assert_eq!(
            beside(&build, &hub),
            None,
            "a build is not the installed hub"
        );
        assert_eq!(beside(&hub, &dir.path().join("none.exe")), None);
    }

    #[test]
    fn the_log_is_cut_when_it_grows_and_keeps_the_lines_it_has_otherwise() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-log");
        log_line(dir.path(), "one");
        log_line(dir.path(), "two");
        let path = dir.path().join(LOG_FILE);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "one\ntwo\n");
        std::fs::write(&path, vec![b'x'; usize::try_from(LOG_MAX).unwrap() + 1]).unwrap();
        log_line(dir.path(), "three");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "three\n");
    }

    /// A folder to install from with `files` in it, one to install to with the installed shell `old`, if any.
    struct Folders {
        _dir: hub_testkit::scratch::Scratch,
        from: PathBuf,
        to: PathBuf,
    }

    impl Folders {
        fn new(name: &str, files: &[(&str, &[u8])], old: Option<&[u8]>) -> Self {
            let dir = hub_testkit::scratch::Scratch::new(name);
            let (from, to) = (dir.path().join("download"), dir.path().join("installed"));
            std::fs::create_dir_all(&from).unwrap();
            std::fs::create_dir_all(&to).unwrap();
            for (file, bytes) in files {
                std::fs::write(from.join(file), bytes).unwrap();
            }
            if let Some(old) = old {
                std::fs::write(to.join(shell_file()), old).unwrap();
            }
            Self {
                _dir: dir,
                from,
                to,
            }
        }
        /// `install` of a hub that was built with the shell `built`.
        fn install(&self, built: Option<&[u8]>) -> String {
            let known = self.from.join("known");
            let expected = built.map(|bytes| {
                std::fs::write(&known, bytes).unwrap();
                sha256(&known).unwrap()
            });
            install_beside(&self.from, &self.to, expected.as_deref())
        }
        fn installed(&self) -> Option<Vec<u8>> {
            std::fs::read(self.to.join(shell_file())).ok()
        }
        fn names(&self) -> Vec<String> {
            let mut names: Vec<_> = std::fs::read_dir(&self.to)
                .unwrap()
                .map(|e| e.unwrap().file_name().into_string().unwrap())
                .collect();
            names.sort();
            names
        }
    }

    #[test]
    fn the_checksum_is_the_sha256_of_the_file() {
        let folders = Folders::new("tasks-hub-shell-sha", &[("abc", b"abc")], None);
        assert_eq!(
            sha256(&folders.from.join("abc")).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn install_puts_the_new_shell_over_the_old_one_and_leaves_nothing_beside_it() {
        let name = shell_file();
        let folders = Folders::new("tasks-hub-shell-install", &[(&name, b"new")], Some(b"old"));
        // What an install before this one moved aside goes too.
        std::fs::write(folders.to.join(format!("{name}.old")), b"older").unwrap();
        let said = folders.install(Some(b"new"));
        assert!(said.starts_with("installed the shell"), "{said}");
        assert!(!said.contains("still the old one"), "{said}");
        assert_eq!(folders.installed().unwrap(), b"new");
        assert_eq!(folders.names(), [name]);
    }

    #[test]
    fn a_file_that_is_not_the_shell_of_this_build_is_never_installed() {
        let name = shell_file();
        for old in [None, Some(b"old".as_slice())] {
            let folders = Folders::new("tasks-hub-shell-foreign", &[(&name, b"foreign")], old);
            let said = folders.install(Some(b"built"));
            assert!(
                said.contains("not the shell this hub was built with"),
                "{said}"
            );
            assert_eq!(folders.installed().as_deref(), old);
            assert_eq!(folders.names().len(), usize::from(old.is_some()));
            // A hub that was built without a shell takes none at all.
            let said = folders.install(None);
            assert!(said.contains("built without a shell"), "{said}");
            assert_eq!(folders.installed().as_deref(), old);
        }
    }

    #[test]
    fn the_shell_of_the_release_page_is_installed_under_the_fixed_name_past_a_foreign_file() {
        let name = shell_file();
        let folders = Folders::new(
            "tasks-hub-shell-install-release",
            &[(&name, b"foreign"), (RELEASE_FILE, b"release")],
            None,
        );
        let said = folders.install(Some(b"release"));
        assert!(said.starts_with("installed the shell"), "{said}");
        assert_eq!(folders.installed().unwrap(), b"release");
    }

    #[test]
    fn install_without_a_shell_beside_touches_nothing_and_says_what_opens() {
        let folders = Folders::new("tasks-hub-shell-install-none", &[], None);
        let said = folders.install(Some(b"built"));
        assert!(said.contains("the page opens in the browser"), "{said}");
        // A hub that was built without a shell has nothing to say about one.
        assert_eq!(folders.install(None), "");

        let folders = Folders::new("tasks-hub-shell-install-stays", &[], Some(b"old"));
        let said = folders.install(Some(b"built"));
        assert!(said.contains("the installed one stays"), "{said}");
        assert_eq!(folders.installed().unwrap(), b"old");
        // From the installed folder itself there is nothing to copy.
        assert_eq!(install_beside(&folders.to, &folders.to, None), "");
    }

    #[test]
    fn a_folder_named_like_the_shell_is_no_shell() {
        let folders = Folders::new("tasks-hub-shell-install-folder", &[], Some(b"old"));
        std::fs::create_dir_all(folders.from.join(shell_file())).unwrap();
        let said = folders.install(Some(b"built"));
        assert!(said.contains("no shell beside"), "{said}");
        assert_eq!(folders.installed().unwrap(), b"old");
    }

    /// Open `path` as a program in use holds its file: with `share` for what others may do meanwhile.
    #[cfg(windows)]
    fn hold(path: &Path, share: u32) -> std::fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .read(true)
            .share_mode(share)
            .open(path)
            .unwrap()
    }

    #[cfg(windows)]
    #[test]
    fn a_held_shell_that_cannot_be_moved_stays_and_nothing_half_is_left() {
        let name = shell_file();
        let folders = Folders::new("tasks-hub-shell-held", &[(&name, b"new")], Some(b"old"));
        // Shared for reading and writing, not for deleting or renaming.
        let held = hold(&folders.to.join(&name), 0x1 | 0x2);
        let said = folders.install(Some(b"new"));
        drop(held);
        assert!(said.contains("the installed one stays"), "{said}");
        assert_eq!(folders.installed().unwrap(), b"old");
        assert_eq!(folders.names(), [name]);
    }

    /// Shown as ignored elsewhere, with the reason, instead of missing from the list.
    #[cfg(not(windows))]
    #[test]
    #[ignore = "n/a: only Windows keeps the file of a running program from being replaced"]
    fn a_held_shell_that_cannot_be_moved_stays_and_nothing_half_is_left() {}

    /// The real thing: a program that runs from the installed file (a copy of `ping`, not a shell).
    #[cfg(windows)]
    #[test]
    fn a_shell_that_runs_is_replaced_and_the_text_says_that_the_old_one_runs_on() {
        let system = PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32");
        let ping = std::fs::read(system.join("PING.EXE")).unwrap();
        let name = shell_file();
        let folders = Folders::new("tasks-hub-shell-runs", &[(&name, b"new")], Some(&ping));
        struct Ended(std::process::Child);
        impl Drop for Ended {
            fn drop(&mut self) {
                let _ = self.0.kill();
                let _ = self.0.wait();
            }
        }
        let runs = Ended(
            std::process::Command::new(folders.to.join(&name))
                .args(["-n", "60", "127.0.0.1"])
                .stdout(std::process::Stdio::null())
                .spawn()
                .unwrap(),
        );
        // Twice: the second install finds the new file in place and the old one still running from `.old`.
        for _ in 0..2 {
            let said = folders.install(Some(b"new"));
            assert!(said.starts_with("installed the shell"), "{said}");
            assert!(said.contains("still the old one"), "{said}");
            assert_eq!(folders.installed().unwrap(), b"new");
        }
        drop(runs);
        // It ended: the next install takes the leftover away and says nothing of an old one.
        let said = folders.install(Some(b"new"));
        assert!(!said.contains("still the old one"), "{said}");
        assert_eq!(folders.names(), [name]);
    }

    /// Shown as ignored elsewhere, with the reason, instead of missing from the list.
    #[cfg(not(windows))]
    #[test]
    #[ignore = "n/a: only Windows keeps the file of a running program from being replaced"]
    fn a_shell_that_runs_is_replaced_and_the_text_says_that_the_old_one_runs_on() {}

    #[test]
    fn uninstall_takes_the_shell_and_its_leftovers_and_says_nothing_when_there_is_none() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-uninstall");
        assert_eq!(remove_installed(dir.path()), "");
        let target = dir.path().join(shell_file());
        std::fs::write(&target, b"x").unwrap();
        std::fs::write(sidecar(&target, ".old"), b"x").unwrap();
        std::fs::write(dir.path().join("tasks-desktop.exe"), b"hub").unwrap();
        let said = remove_installed(dir.path());
        assert!(said.starts_with("removed the shell"), "{said}");
        let left: Vec<_> = std::fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(left, [std::ffi::OsString::from("tasks-desktop.exe")]);
    }

    #[cfg(windows)]
    #[test]
    fn the_system_sees_a_program_that_ends_at_once() {
        // `cmd /c exit 3` ends within a blink: the real process table says so, not only a double.
        let cmd = std::path::PathBuf::from(std::env::var("SystemRoot").unwrap())
            .join("System32")
            .join("cmd.exe");
        let pid = System.spawn(&cmd, &["/c", "exit", "3"]).unwrap();
        let mut gone = false;
        for _ in 0..300 {
            if !System.alive(pid, None) {
                gone = true;
                break;
            }
            System.pause(Duration::from_millis(100));
        }
        assert!(gone, "the process table still lists the ended program");
    }

    /// Shown as ignored elsewhere, with the reason, instead of missing from the list.
    #[cfg(not(windows))]
    #[test]
    #[ignore = "n/a: the test starts cmd.exe"]
    fn the_system_sees_a_program_that_ends_at_once() {}
}
