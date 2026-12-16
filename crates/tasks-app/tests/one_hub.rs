//! Two shells and a hub are one hub: two `tasks-app --hub-only` started at the same moment against one config folder
//! (one `hub.json`) find or start the same hub, on the same port. The program of the hub is the one this workspace
//! built beside the shell (`target/<profile>/tasks-hub`), with the fixture vault of the browser tests.

use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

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

fn fixture_vault() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port()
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
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    cmd
}

fn said(out: &Output) -> String {
    format!(
        "exit {:?}\nstdout: {}\nstderr: {}",
        out.status.code(),
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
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

#[test]
fn two_shells_started_at_once_share_one_hub() {
    let shell = shell();
    let hub = hub_beside(&shell);
    let scratch = Scratch::new("tasks-app-one-hub");
    let config = scratch.path().join("config");
    let port = free_port();
    let _stop = StopHub {
        hub,
        config: config.clone(),
        port,
    };

    let first = command(&shell, &config, port)
        .arg("--hub-only")
        .spawn()
        .unwrap();
    let second = command(&shell, &config, port)
        .arg("--hub-only")
        .spawn()
        .unwrap();
    let first = first.wait_with_output().unwrap();
    let second = second.wait_with_output().unwrap();
    assert!(first.status.success(), "{}", said(&first));
    assert!(second.status.success(), "{}", said(&second));
    let port_of = |out: &Output| String::from_utf8_lossy(&out.stdout).trim().to_owned();
    assert_eq!(port_of(&first), port.to_string(), "{}", said(&first));
    assert_eq!(port_of(&second), port.to_string(), "{}", said(&second));

    // A third start finds the same hub again: the record names it.
    let third = command(&shell, &config, port)
        .arg("--hub-only")
        .output()
        .unwrap();
    assert!(third.status.success(), "{}", said(&third));
    assert_eq!(port_of(&third), port.to_string(), "{}", said(&third));
    let record: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    assert_eq!(record["port"], serde_json::json!(port), "{record}");
    assert_eq!(
        record["app"],
        serde_json::json!("tasks-desktop"),
        "{record}"
    );
}
