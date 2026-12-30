//! The self test of the shell: `tasks-app --smoke` starts the hub (the one built beside it, with the fixture vault),
//! opens its window, and once the page in it holds a session, which it gets only from the code the shell handed over
//! before the page ran, that page opens a window of its own (`window.open`), which must hold the session too. Needs a
//! display and a webview: on Linux without `DISPLAY` or `WAYLAND_DISPLAY`, and on macOS, it says SKIP (TST-16) and proves
//! nothing; with `TASKS_DESKTOP_REQUIRE_WINDOW` set (the CI job `shell`) that is a failure. The hub must carry the page (`ui/dist`); a hub with the placeholder page
//! never pairs, and the test says so.

use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use hub_testkit::scratch::Scratch;

/// `--smoke` gives up after 20 s; the start of the hub comes before that.
const LIMIT: Duration = Duration::from_secs(60);

/// Why the window cannot be shown here, if it cannot: Windows always can; Linux with a display; macOS is not promised
/// for the shell (concept 13.9) and not tried.
fn no_window() -> Option<&'static str> {
    if cfg!(windows) {
        None
    } else if cfg!(target_os = "macos") {
        Some("macOS: the shell is not built for it yet")
    } else if std::env::var_os("DISPLAY").is_some() || std::env::var_os("WAYLAND_DISPLAY").is_some()
    {
        None
    } else {
        Some("no display (DISPLAY, WAYLAND_DISPLAY): the window of the shell cannot be opened here")
    }
}

fn fixture_vault() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

fn command(program: &Path, config: &Path, port: u16) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("TASKS_DESKTOP_CONFIG_DIR", config)
        .env("TASKS_VAULT", fixture_vault())
        .env("TASKS_EXTRA_AREAS", "ALL")
        .env("TASKS_DESKTOP_NO_LOGIN_SYNC", "1")
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .env_remove("TASKS_DESKTOP_TAILNET")
        // Nothing of this machine's setup (as the sheet shell-window): the marker docs, the links, the vault lint,
        // the nvim config, the family folder of the apps and ai-desktop are the run's own or none.
        .env("TASKS_MARKER_DOCS", "")
        .env("TASKS_LINKS", "")
        .env("TASKS_TRUST_VAULT_LINT", "")
        .env("NVIM_CONFIG_DIR", "")
        .env("TASKS_DESKTOP_NO_GH", "1")
        .env("TASKS_LISTS_FILE", config.join("lists.json"))
        .env("TASKS_FRECENCY_FILE", config.join("frecency.json"))
        .env("APPKIT_FAMILY_DIR", config.join("family"))
        .env("AI_DESKTOP_CONFIG_DIR", config.join("ai-desktop"))
        .stdin(Stdio::null());
    cmd
}

#[test]
fn the_window_and_one_its_page_opens_come_up_paired_and_leave_nothing_with_the_person() {
    if let Some(why) = no_window() {
        assert!(
            std::env::var_os("TASKS_DESKTOP_REQUIRE_WINDOW").is_none(),
            "TASKS_DESKTOP_REQUIRE_WINDOW is set, but {why}"
        );
        println!("SKIP: {why}");
        return;
    }
    let shell = PathBuf::from(env!("CARGO_BIN_EXE_tasks-app"));
    let hub = shell
        .parent()
        .unwrap()
        .join(format!("tasks-hub{}", std::env::consts::EXE_SUFFIX));
    assert!(
        hub.is_file(),
        "{} is not built: run `cargo build -p tasks-hub` first",
        hub.display()
    );
    let scratch = Scratch::new("tasks-app-smoke");
    let config = scratch.path().join("config");
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();

    let persons_state = window_state_of_the_person();
    let before = stamp(persons_state.as_deref());
    let persons_profile = profile_of_the_person();
    let had_profile = persons_profile.as_deref().is_some_and(Path::exists);
    let mut child = command(&shell, &config, port)
        .arg("--smoke")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let start = Instant::now();
    let status = loop {
        if let Some(status) = child.try_wait().unwrap() {
            break Some(status);
        }
        if start.elapsed() > LIMIT {
            let _ = child.kill();
            break None;
        }
        std::thread::sleep(Duration::from_millis(200));
    };
    let out = child.wait_with_output().unwrap();
    let _ = command(&hub, &config, port).arg("stop").output();
    let said = format!(
        "stdout: {}\nstderr: {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    let status = status.unwrap_or_else(|| panic!("--smoke did not end within {LIMIT:?}\n{said}"));
    assert!(
        status.success(),
        "--smoke ended with {status} (a hub without ui/dist shows its placeholder page and never pairs)\n{said}"
    );
    assert!(said.contains("smoke: the window is paired"), "{said}");
    assert!(
        said.contains("smoke: the window the page opened is paired"),
        "{said}"
    );
    // The hidden quick-capture window is there and shows fast (`window::open_capture`, `show_capture`): the smoke run
    // times showing the pre-made window right before it ends. `show()` is an OS call that returns at once (it does not
    // wait for paint), so 300 ms is a loose ceiling even on the runner; going over it means the window was not ready.
    let ms: u64 = said
        .lines()
        .find_map(|line| {
            line.strip_prefix("smoke: capture shown in ")
                .and_then(|rest| rest.strip_suffix(" ms"))
                .and_then(|n| n.trim().parse().ok())
        })
        .unwrap_or_else(|| panic!("no capture-shown measurement in the output\n{said}"));
    assert!(
        ms < 300,
        "showing the capture window took {ms} ms (over 300)\n{said}"
    );
    // A test run keeps nothing in the person's shell (`tasks_app::keep`): its WebView2 profile is in the config folder
    // of the run, and the size and place of the person's window stay as they were.
    assert!(
        config.join("webview").is_dir(),
        "the WebView2 profile of the run is not in {}",
        config.join("webview").display()
    );
    assert_eq!(
        stamp(persons_state.as_deref()),
        before,
        "--smoke wrote the window state of the person's shell ({persons_state:?})"
    );
    // Seen where the person has no shell yet (the hosted CI): the folder of its profile is made by the first window that
    // names no profile of its own.
    assert_eq!(
        persons_profile.as_deref().is_some_and(Path::exists),
        had_profile,
        "--smoke made the profile folder of the person's shell ({persons_profile:?})"
    );
    release_the_profile(&config.join("webview"));
}

/// How long the processes of WebView2 may keep the profile of the run after the shell ended (about 1.3 s on a quiet
/// machine, measured 2026-12-16; longer under load).
const PROFILE_RELEASE: Duration = Duration::from_secs(30);

/// Waits until the WebView2 processes of the run (`msedgewebview2`, which outlive the shell for a moment) let go of its
/// profile, by removing it: the scratch folder gives up after a few seconds, and then the test would fail on a folder it
/// made itself.
fn release_the_profile(profile: &Path) {
    let start = Instant::now();
    loop {
        match std::fs::remove_dir_all(profile) {
            Ok(()) => return,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
            Err(e) => assert!(
                start.elapsed() < PROFILE_RELEASE,
                "the processes of WebView2 still hold the profile {} after {PROFILE_RELEASE:?}: {e}",
                profile.display()
            ),
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// On Windows an open file keeps its folder from being removed, as the processes of WebView2 do with the profile: the
/// wait lasts until they let go, then the profile is gone.
#[cfg(windows)]
#[test]
fn the_wait_for_the_profile_lasts_until_webview2_lets_go() {
    let scratch = Scratch::new("tasks-app-profile");
    let profile = scratch.path().join("webview");
    std::fs::create_dir_all(&profile).unwrap();
    // No sharing at all (Rust's own default lets others delete the file while it is open).
    let held = {
        use std::os::windows::fs::OpenOptionsExt;
        std::fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .share_mode(0)
            .open(profile.join("held"))
            .unwrap()
    };
    let holder = std::thread::spawn(move || {
        std::thread::sleep(Duration::from_secs(1));
        drop(held);
    });
    let start = Instant::now();
    release_the_profile(&profile);
    assert!(
        start.elapsed() >= Duration::from_millis(900),
        "the wait ended while the file was still held"
    );
    assert!(!profile.exists(), "{} is still there", profile.display());
    holder.join().unwrap();
}

/// The window state file of the person's shell (`tauri-plugin-window-state` in the config folder of the identifier),
/// where this system has one.
fn window_state_of_the_person() -> Option<PathBuf> {
    let base = if cfg!(windows) {
        std::env::var_os("APPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")))
    }?;
    Some(
        base.join("dev.stefanbartl.tasks-desktop")
            .join(".window-state.json"),
    )
}

/// The folder Tauri keeps the webview profile of the person's shell in (`app_local_data_dir` of the identifier), where
/// this system has one.
fn profile_of_the_person() -> Option<PathBuf> {
    let base = if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_DATA_HOME")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".local/share"))
            })
    }?;
    Some(base.join("dev.stefanbartl.tasks-desktop"))
}

/// Whether `path` is there and when it was written last.
fn stamp(path: Option<&Path>) -> Option<std::time::SystemTime> {
    std::fs::metadata(path?)
        .and_then(|meta| meta.modified())
        .ok()
}
