//! The self test of the shell: `tasks-app --smoke` starts the hub (the one built beside it, with the fixture vault),
//! opens its window and ends with 0 once the page in it holds a session, which it gets only from the code the shell
//! handed over before the page ran. Needs a display and a webview: on Linux without `DISPLAY` or `WAYLAND_DISPLAY`, and
//! on macOS, it says SKIP (TST-16) and proves nothing. The hub must carry the page (`ui/dist`); a hub with the placeholder page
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
        .stdin(Stdio::null());
    cmd
}

#[test]
fn the_window_comes_up_paired() {
    if let Some(why) = no_window() {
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
}
