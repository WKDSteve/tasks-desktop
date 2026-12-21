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

/// The wanted port went to a program outside this run between `free_port` and the bind of the hub: the hub says the
/// port is in use and takes another one, and no hub of this run ever served the wanted one. A hub of this run on the
/// wanted port together with that note would be two hubs, which stays a failure.
fn taken_by_another(log: &str, port: u16) -> bool {
    log.contains(&format!("note: port {port} is in use"))
        && !log.contains(&format!("on http://127.0.0.1:{port}/"))
}

/// Starts `starts` shells at the same moment against one config folder, then one more: all name the same port, the
/// wanted one, and `hub.json` names it. A port a stranger took says nothing about sharing: the next one is tried.
fn share_one_hub(tag: &str, starts: usize, mut next_port: impl FnMut() -> u16) {
    let shell = shell();
    for _ in 0..3 {
        let hub = hub_beside(&shell);
        let scratch = Scratch::new(tag);
        let config = scratch.path().join("config");
        let port = next_port();
        let _stop = StopHub {
            hub,
            config: config.clone(),
            port,
        };

        let running: Vec<_> = (0..starts)
            .map(|_| {
                command(&shell, &config, port)
                    .arg("--hub-only")
                    .spawn()
                    .unwrap()
            })
            .collect();
        let outs: Vec<Output> = running
            .into_iter()
            .map(|child| child.wait_with_output().unwrap())
            .collect();
        for out in &outs {
            assert!(out.status.success(), "{}", said(out));
        }
        let log = std::fs::read_to_string(config.join("hub.log")).unwrap_or_default();
        if taken_by_another(&log, port) {
            eprintln!("port {port} was taken by another program, trying the next one");
            continue;
        }
        let port_of = |out: &Output| String::from_utf8_lossy(&out.stdout).trim().to_owned();
        for out in &outs {
            assert_eq!(port_of(out), port.to_string(), "{}\n{log}", said(out));
        }

        // A later start finds the same hub again: the record names it.
        let later = command(&shell, &config, port)
            .arg("--hub-only")
            .output()
            .unwrap();
        assert!(later.status.success(), "{}", said(&later));
        assert_eq!(port_of(&later), port.to_string(), "{}", said(&later));
        let record: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap())
                .unwrap();
        assert_eq!(record["port"], serde_json::json!(port), "{record}");
        assert_eq!(
            record["app"],
            serde_json::json!("tasks-desktop"),
            "{record}"
        );
        return;
    }
    panic!("another program took the wanted port three times in a row");
}

#[test]
fn two_shells_started_at_once_share_one_hub() {
    share_one_hub("tasks-app-one-hub", 2, free_port);
}

/// The failure of CI run 50718592250: the wanted port is held by a stranger when the hub binds. One shell only, so
/// that the run leaves no second hub behind.
#[test]
fn a_port_taken_before_the_hub_binds_is_not_a_failure() {
    let held = TcpListener::bind("127.0.0.1:0").unwrap();
    let taken = held.local_addr().unwrap().port();
    let accepting = held.try_clone().unwrap();
    // Answers nothing: the hub's question "are you one of mine" ends at once.
    std::thread::spawn(move || accepting.incoming().for_each(drop));
    let mut first = Some(taken);
    share_one_hub("tasks-app-taken-port", 1, move || {
        first.take().unwrap_or_else(free_port)
    });
}

/// Two shells at the same moment while a stranger holds the wanted port: the bind stops neither, so without the lock
/// of the start both hubs came up, each on a free port of its own.
#[test]
fn two_shells_started_at_once_with_a_taken_port_share_one_hub() {
    let held = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = held.local_addr().unwrap().port();
    let accepting = held.try_clone().unwrap();
    std::thread::spawn(move || accepting.incoming().for_each(drop));

    let shell = shell();
    let scratch = Scratch::new("tasks-app-taken-port-two");
    let config = scratch.path().join("config");
    let _stop = StopHub {
        hub: hub_beside(&shell),
        config: config.clone(),
        port,
    };
    let running: Vec<_> = (0..2)
        .map(|_| {
            command(&shell, &config, port)
                .arg("--hub-only")
                .spawn()
                .unwrap()
        })
        .collect();
    let outs: Vec<Output> = running
        .into_iter()
        .map(|child| child.wait_with_output().unwrap())
        .collect();
    for out in &outs {
        assert!(out.status.success(), "{}", said(out));
    }
    // A second hub may still be on its way up when the first shell has its answer.
    std::thread::sleep(std::time::Duration::from_secs(3));
    let log = std::fs::read_to_string(config.join("hub.log")).unwrap_or_default();
    assert_eq!(log.matches("on http://127.0.0.1:").count(), 1, "{log}");
    let ports: Vec<_> = outs
        .iter()
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_owned())
        .collect();
    assert_eq!(ports[0], ports[1], "{log}");
}

#[test]
fn only_a_port_nobody_of_this_run_served_counts_as_taken() {
    let note = "note: port 4000 is in use, using a free port; the origin changes\n";
    let served = "tasks-desktop hub 0.0.0 on http://127.0.0.1:4000/\n";
    assert!(taken_by_another(note, 4000));
    assert!(!taken_by_another(&format!("{served}{note}"), 4000));
    assert!(!taken_by_another(served, 4000));
    assert!(!taken_by_another(note, 400));
}
