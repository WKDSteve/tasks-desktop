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

/// The file the shell that runs writes its process id to, in the config folder: a second start of the shell hands over to
/// the first and ends at once, which is no failure when a first one runs.
pub const PID_FILE: &str = "shell.pid";

/// How long a shell has to stay alive after its start to count as started.
const SETTLE: Duration = Duration::from_secs(3);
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
}

/// Whether a shell runs: the process id in `shell.pid` of `dir` is alive (and began before the file was written).
#[must_use]
pub fn running(dir: &Path, with: &dyn Starter) -> bool {
    let path = dir.join(PID_FILE);
    let written = std::fs::metadata(&path).and_then(|m| m.modified()).ok();
    std::fs::read_to_string(&path)
        .ok()
        .and_then(|text| text.trim().parse::<u32>().ok())
        .is_some_and(|pid| with.alive(pid, written))
}

/// The shell that runs notes its process id in `dir` (the config folder): a second start of it then ends at once on
/// purpose, and the hub does not take that for a failure.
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

/// Start the shell `shell` for `want`, unless the person wants the browser (`in_browser`). It counts as started when it is
/// still there after [`SETTLE`], or when it ended at once while another shell runs in `dir` (`shell.pid`): that is a second
/// start handing over to the first, which comes to the front.
///
/// # Errors
///
/// [`Skipped`]: nothing to say, or the line about why it did not come up.
pub fn start(
    shell: Option<&Path>,
    dir: Option<&Path>,
    in_browser: bool,
    want: Want,
    with: &dyn Starter,
) -> Result<(), Skipped> {
    let Some(shell) = shell.filter(|_| !in_browser) else {
        return Err(Skipped::Quiet);
    };
    let one_runs = dir.is_some_and(|dir| running(dir, with));
    let pid = with
        .spawn(shell, want.args())
        .map_err(|why| Skipped::Failed(format!("{} did not start: {why}", shell.display())))?;
    let mut waited = Duration::ZERO;
    while waited < SETTLE {
        with.pause(POLL);
        waited += POLL;
        if !with.alive(pid, None) {
            if one_runs {
                return Ok(());
            }
            return Err(Skipped::Failed(format!(
                "{} ended within {} ms of its start",
                shell.display(),
                waited.as_millis()
            )));
        }
    }
    Ok(())
}

/// The file the new shell is copied to before it replaces the installed one, and the one the installed one is moved to
/// when it is held.
fn sidecar(target: &Path, ending: &str) -> PathBuf {
    let mut name = target.as_os_str().to_owned();
    name.push(ending);
    PathBuf::from(name)
}

/// `install`: put the shell that lies beside the program that runs (`from_dir`, the folder of the download or of the
/// Rolling archive) next to the installed hub (`to_dir`). What it says is for the person at the terminal; it is never an
/// error, the hub is installed whatever comes of this:
///
/// - no shell in `from_dir`: nothing is touched, an installed shell stays as it is, and the installation stays one of
///   the hub (the page opens in the browser, as before);
/// - the same folder: nothing to copy;
/// - else the copy goes to `tasks-app.exe.new` and is moved over the installed file in one step, so a copy that is cut
///   short, or a file that is held, leaves the installed shell as it was. A running shell holds its file; Windows lets
///   the held file be renamed, so it is moved aside (`.old`, removed by the next install) and the new one takes its place;
///   when that does not work either, the installed one stays and the text says it.
#[must_use]
pub fn install_beside(from_dir: &Path, to_dir: &Path) -> String {
    let name = shell_file();
    let from = [name.as_str(), RELEASE_FILE]
        .into_iter()
        .map(|file| from_dir.join(file))
        .find(|path| path.is_file())
        .unwrap_or_else(|| from_dir.join(&name));
    let target = to_dir.join(&name);
    if !from.is_file() {
        return "no shell beside this program: the page opens in the browser\n".to_owned();
    }
    if let (Ok(a), Ok(b)) = (std::fs::canonicalize(&from), std::fs::canonicalize(&target))
        && a == b
    {
        return String::new();
    }
    let part = sidecar(&target, ".new");
    let old = sidecar(&target, ".old");
    let _ = std::fs::remove_file(&old);
    if let Err(why) =
        std::fs::create_dir_all(to_dir).and_then(|()| std::fs::copy(&from, &part).map(|_| ()))
    {
        let _ = std::fs::remove_file(&part);
        return format!(
            "the shell was not installed (it could not be copied: {why}); the hub is\n"
        );
    }
    if std::fs::rename(&part, &target).is_ok() {
        return format!("installed the shell: {}\n", target.display());
    }
    // Held by a running shell, or no file to replace: move the old one aside and try again.
    let aside = target.is_file() && std::fs::rename(&target, &old).is_ok();
    match std::fs::rename(&part, &target) {
        Ok(()) => format!("installed the shell: {}\n", target.display()),
        Err(why) => {
            if aside {
                let _ = std::fs::rename(&old, &target);
            }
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

    /// A starter that records what it was asked and ends the process after `lives` looks.
    struct Fake {
        spawned: RefCell<Vec<(PathBuf, Vec<String>)>>,
        refuse: bool,
        lives: Cell<u32>,
    }

    impl Fake {
        fn new(lives: u32) -> Self {
            Self {
                spawned: RefCell::default(),
                refuse: false,
                lives: Cell::new(lives),
            }
        }
    }

    impl Starter for Fake {
        fn spawn(&self, program: &Path, args: &[&str]) -> Result<u32, String> {
            if self.refuse {
                return Err("the file is broken".to_owned());
            }
            self.spawned.borrow_mut().push((
                program.to_owned(),
                args.iter().map(|a| (*a).to_owned()).collect(),
            ));
            Ok(7)
        }
        fn alive(&self, _pid: u32, _written: Option<std::time::SystemTime>) -> bool {
            let left = self.lives.get();
            self.lives.set(left.saturating_sub(1));
            left > 0
        }
        fn pause(&self, _how_long: Duration) {}
    }

    #[test]
    fn a_shell_that_stays_is_started_for_the_window_or_for_the_login() {
        let shell = Path::new("C:/apps/tasks-app.exe");
        let window = Fake::new(u32::MAX);
        assert_eq!(
            start(Some(shell), None, false, Want::Window, &window),
            Ok(())
        );
        let login = Fake::new(u32::MAX);
        assert_eq!(
            start(Some(shell), None, false, Want::Background, &login),
            Ok(())
        );
        assert_eq!(window.spawned.borrow()[0].1, Vec::<String>::new());
        assert_eq!(login.spawned.borrow()[0].1, [BACKGROUND]);
    }

    #[test]
    fn no_shell_or_the_browser_wanted_starts_nothing_and_says_nothing() {
        let shell = Path::new("C:/apps/tasks-app.exe");
        let fake = Fake::new(u32::MAX);
        assert_eq!(
            start(None, None, false, Want::Window, &fake),
            Err(Skipped::Quiet)
        );
        assert_eq!(
            start(Some(shell), None, true, Want::Window, &fake),
            Err(Skipped::Quiet)
        );
        assert!(fake.spawned.borrow().is_empty());
    }

    #[test]
    fn a_second_start_that_hands_over_to_a_running_shell_is_no_failure() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-second");
        let shell = Path::new("C:/apps/tasks-app.exe");
        // No note of a running shell: ending at once is a failure.
        let dies = Fake::new(2);
        assert!(start(Some(shell), Some(dir.path()), false, Want::Window, &dies).is_err());
        // A note of a shell that is alive (the fake says a process lives as long as it is asked about it once more than
        // the second start): the same quick end is the hand-over.
        std::fs::write(dir.path().join(PID_FILE), "4242").unwrap();
        struct Both(Fake);
        impl Starter for Both {
            fn spawn(&self, program: &Path, args: &[&str]) -> Result<u32, String> {
                self.0.spawn(program, args)
            }
            fn alive(&self, pid: u32, written: Option<std::time::SystemTime>) -> bool {
                // The running shell (4242) is alive; the second start (7) ends at once.
                match pid {
                    4242 => written.is_some(),
                    7 => self.0.alive(pid, written),
                    _ => false,
                }
            }
            fn pause(&self, how_long: Duration) {
                self.0.pause(how_long);
            }
        }
        let second = Both(Fake::new(1));
        assert_eq!(
            start(Some(shell), Some(dir.path()), false, Want::Window, &second),
            Ok(())
        );
        // A note of a process that is gone does not excuse a quick end.
        std::fs::write(dir.path().join(PID_FILE), "4243").unwrap();
        let dies = Fake::new(1);
        assert!(start(
            Some(shell),
            Some(dir.path()),
            false,
            Want::Window,
            &Both(dies)
        )
        .is_err());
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
    fn a_shell_that_ends_at_once_or_does_not_start_is_a_line_for_the_log() {
        let shell = Path::new("C:/apps/tasks-app.exe");
        let dies = Fake::new(2);
        let Err(Skipped::Failed(line)) = start(Some(shell), None, false, Want::Window, &dies)
        else {
            panic!("a shell that ends at once is a failure");
        };
        assert!(line.contains("ended within"), "{line}");
        let broken = Fake {
            refuse: true,
            ..Fake::new(0)
        };
        let Err(Skipped::Failed(line)) = start(Some(shell), None, false, Want::Background, &broken)
        else {
            panic!("a file that does not start is a failure");
        };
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

    #[test]
    fn install_puts_the_new_shell_over_the_old_one_and_leaves_nothing_beside_it() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-install");
        let (from, to) = (dir.path().join("download"), dir.path().join("installed"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        let name = shell_file();
        std::fs::write(from.join(&name), b"new").unwrap();
        std::fs::write(to.join(&name), b"old").unwrap();
        let said = install_beside(&from, &to);
        assert!(said.starts_with("installed the shell"), "{said}");
        assert_eq!(std::fs::read(to.join(&name)).unwrap(), b"new");
        let mut left: Vec<_> = std::fs::read_dir(&to)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        left.sort();
        assert_eq!(left, [std::ffi::OsString::from(&name)]);
    }

    #[test]
    fn the_shell_of_the_release_page_is_installed_under_the_fixed_name() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-install-release");
        let (from, to) = (dir.path().join("download"), dir.path().join("installed"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::write(from.join(RELEASE_FILE), b"release").unwrap();
        let said = install_beside(&from, &to);
        assert!(said.starts_with("installed the shell"), "{said}");
        assert_eq!(std::fs::read(to.join(shell_file())).unwrap(), b"release");
    }

    #[test]
    fn install_without_a_shell_beside_touches_nothing_and_an_installed_one_stays() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-install-none");
        let (from, to) = (dir.path().join("download"), dir.path().join("installed"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        let name = shell_file();
        std::fs::write(to.join(&name), b"old").unwrap();
        let said = install_beside(&from, &to);
        assert!(said.contains("the page opens in the browser"), "{said}");
        assert_eq!(std::fs::read(to.join(&name)).unwrap(), b"old");
        // From the installed folder itself there is nothing to copy either.
        assert_eq!(install_beside(&to, &to), "");
    }

    #[test]
    fn a_folder_named_like_the_shell_is_no_shell_and_the_installed_one_stays() {
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-install-cut");
        let (from, to) = (dir.path().join("download"), dir.path().join("installed"));
        let name = shell_file();
        // A folder with the name of the file: it cannot be copied as a file.
        std::fs::create_dir_all(from.join(&name)).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        std::fs::write(to.join(&name), b"old").unwrap();
        let said = install_beside(&from, &to);
        // `is_file` is false for a folder: nothing is touched.
        assert!(said.contains("no shell beside"), "{said}");
        assert_eq!(std::fs::read(to.join(&name)).unwrap(), b"old");
    }

    #[cfg(windows)]
    #[test]
    fn a_held_shell_that_cannot_be_moved_stays_and_nothing_half_is_left() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = hub_testkit::scratch::Scratch::new("tasks-hub-shell-install-held");
        let (from, to) = (dir.path().join("download"), dir.path().join("installed"));
        std::fs::create_dir_all(&from).unwrap();
        std::fs::create_dir_all(&to).unwrap();
        let name = shell_file();
        std::fs::write(from.join(&name), b"new").unwrap();
        std::fs::write(to.join(&name), b"old").unwrap();
        // Shared for reading and writing, not for deleting or renaming: what a file in use looks like to a rename.
        let held = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0x1 | 0x2)
            .open(to.join(&name))
            .unwrap();
        let said = install_beside(&from, &to);
        drop(held);
        assert!(said.contains("the installed one stays"), "{said}");
        assert_eq!(std::fs::read(to.join(&name)).unwrap(), b"old");
        let mut left: Vec<_> = std::fs::read_dir(&to)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        left.sort();
        assert_eq!(left, [std::ffi::OsString::from(&name)]);
    }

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
}
