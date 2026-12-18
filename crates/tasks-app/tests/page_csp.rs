//! The CSP of the windows is the one the hub sends with its page, not the one in `tauri.conf.json`: the shell loads
//! the page as `WebviewUrl::External`, and Tauri applies its configured CSP only to pages it serves itself. So this
//! test starts the hub the way the shell does (`--hub-only`), reads the header of `/` and checks what the windows
//! really run under: scripts of the origin only, no frames in or out, nothing the page does not name.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use hub_testkit::scratch::Scratch;

fn shell() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_tasks-app"))
}

fn hub_beside(shell: &Path) -> PathBuf {
    let hub = shell
        .parent()
        .unwrap()
        .join(format!("tasks-hub{}", std::env::consts::EXE_SUFFIX));
    assert!(
        hub.is_file(),
        "{} is not built: run `cargo build -p tasks-hub` (or the tests with --workspace) first",
        hub.display()
    );
    hub
}

fn command(program: &Path, config: &Path, port: u16) -> Command {
    let vault = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault");
    let mut cmd = Command::new(program);
    cmd.env("TASKS_DESKTOP_CONFIG_DIR", config)
        .env("TASKS_VAULT", vault)
        .env("TASKS_EXTRA_AREAS", "ALL")
        .env("TASKS_DESKTOP_NO_LOGIN_SYNC", "1")
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .env_remove("TASKS_DESKTOP_TAILNET")
        .env("TASKS_MARKER_DOCS", "")
        .env("TASKS_LINKS", "")
        .env("TASKS_TRUST_VAULT_LINT", "")
        .env("NVIM_CONFIG_DIR", "")
        .env("TASKS_DESKTOP_NO_GH", "1")
        .env("TASKS_LISTS_FILE", config.join("lists.json"))
        .env("TASKS_FRECENCY_FILE", config.join("frecency.json"))
        .env("APPKIT_FAMILY_DIR", config.join("family"))
        .env("AI_DESKTOP_CONFIG_DIR", config.join("ai-desktop"))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

/// Stops the hub of the test when the test is over, also after a failed assertion.
struct StopHub {
    hub: PathBuf,
    config: PathBuf,
    port: u16,
}

impl Drop for StopHub {
    fn drop(&mut self) {
        let _ = command(&self.hub, &self.config, self.port)
            .arg("stop")
            .output();
    }
}

/// The directives of a CSP header as (name, value) pairs.
fn directives(csp: &str) -> Vec<(String, String)> {
    csp.split(';')
        .filter_map(|d| {
            let d = d.trim();
            let (name, value) = d.split_once(' ').unwrap_or((d, ""));
            (!name.is_empty()).then(|| (name.to_owned(), value.trim().to_owned()))
        })
        .collect()
}

/// The effective source list for a fetch directive: its own, else `default-src` (CSP fallback).
fn effective<'a>(dirs: &'a [(String, String)], name: &str) -> Option<&'a str> {
    dirs.iter()
        .find(|(n, _)| n == name)
        .or_else(|| dirs.iter().find(|(n, _)| n == "default-src"))
        .map(|(_, v)| v.as_str())
}

fn get_page_csp(port: u16) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    write!(
        stream,
        "GET / HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )
    .unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).unwrap();
    let text = String::from_utf8_lossy(&raw);
    let head = text.split("\r\n\r\n").next().unwrap();
    assert!(head.starts_with("HTTP/1.1 200"), "{head}");
    head.lines()
        .find_map(|l| {
            let (k, v) = l.split_once(':')?;
            k.eq_ignore_ascii_case("content-security-policy")
                .then(|| v.trim().to_owned())
        })
        .unwrap_or_else(|| panic!("the page has no CSP header:\n{head}"))
}

#[test]
fn the_page_the_windows_load_carries_the_csp_that_holds_them() {
    let shell = shell();
    let hub = hub_beside(&shell);
    let scratch = Scratch::new("tasks-app-page-csp");
    let config = scratch.path().join("config");
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let _stop = StopHub {
        hub,
        config: config.clone(),
        port,
    };
    let out = command(&shell, &config, port)
        .arg("--hub-only")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    let csp = get_page_csp(port);
    let dirs = directives(&csp);
    // Scripts of the origin only: no inline, no eval, no other host.
    assert_eq!(effective(&dirs, "script-src"), Some("'self'"), "{csp}");
    // No frame in the page (frame-src falls back to `default-src 'none'`), none around it.
    assert_eq!(effective(&dirs, "frame-src"), Some("'none'"), "{csp}");
    assert_eq!(effective(&dirs, "frame-ancestors"), Some("'none'"), "{csp}");
    assert_eq!(effective(&dirs, "object-src"), Some("'none'"), "{csp}");
    assert!(
        !csp.contains("unsafe-inline") && !csp.contains("unsafe-eval"),
        "{csp}"
    );
}

#[test]
fn the_directive_reader_follows_the_fallback_to_default_src() {
    let dirs = directives("default-src 'none'; script-src 'self'; frame-src https://x");
    assert_eq!(effective(&dirs, "script-src"), Some("'self'"));
    assert_eq!(effective(&dirs, "frame-src"), Some("https://x"));
    assert_eq!(effective(&dirs, "img-src"), Some("'none'"));
}
