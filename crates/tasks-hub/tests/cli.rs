//! The real `tasks-hub` binary: `serve`, `open`, pairing, a second start.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, Instant};

use hub_testkit::scratch::Scratch;
use serde_json::Value;
use tasks_hub::client;

fn binary() -> PathBuf {
    PathBuf::from(env!("CARGO_BIN_EXE_tasks-hub"))
}

fn fixture_vault() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("e2e")
        .join("fixture")
        .join("vault")
}

/// A folder of its own, removed when the value drops (see `Scratch`). Declare it before the `Hub` that works in it.
fn temp_dir(name: &str) -> Scratch {
    Scratch::new(&format!("cli-{name}"))
}

/// A port nothing listens on, given to one test only: the port is let go again, and the system names it a second time
/// to a test that asks at the same moment. The later of the two hubs then says that one is already running.
fn free_port() -> u16 {
    static GIVEN: Mutex<BTreeSet<u16>> = Mutex::new(BTreeSet::new());
    loop {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let new = GIVEN
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(port);
        if new {
            return port;
        }
    }
}

#[test]
fn a_free_port_is_given_once() {
    // Asked from several threads, as the tests run: one after the other the system names no port twice so soon.
    let askers: Vec<_> = (0..16)
        .map(|_| std::thread::spawn(|| (0..200).map(|_| free_port()).collect::<Vec<u16>>()))
        .collect();
    let ports: Vec<u16> = askers.into_iter().flat_map(|a| a.join().unwrap()).collect();
    let once: BTreeSet<u16> = ports.iter().copied().collect();
    assert_eq!(once.len(), ports.len(), "a port was given twice");
}

/// When a wait for a hub is given up. Not a measure of how fast a hub starts: what is waited for is its record or its
/// end, whichever comes first, and a busy machine may take as long as it needs. This only ends a hub that hangs.
const STUCK: Duration = Duration::from_secs(300);

fn command(config: &Path) -> Command {
    command_of(&binary(), config)
}

/// A run of `program` (a hub, built or installed by a test) that touches nothing of the machine: every run of a hub in
/// these tests goes through here.
fn command_of(program: &Path, config: &Path) -> Command {
    let mut cmd = Command::new(program);
    cmd.env("TASKS_DESKTOP_CONFIG_DIR", config)
        // Never the install folder of the machine (`uninstall` takes a shell out of it); a test that installs names its own.
        .env("TASKS_DESKTOP_INSTALL_DIR", config.join("not-installed"))
        .env("TASKS_VAULT", fixture_vault())
        .env("TASKS_EXTRA_AREAS", "ALL")
        // `install` must not re-point the login entry of the machine the tests run on.
        .env("TASKS_DESKTOP_NO_LOGIN_SYNC", "1")
        // An installed hub of a test starts no shell that stays (`try_shell`): the tests of the shell take this off.
        .env("TASKS_DESKTOP_NO_SHELL", "1")
        // `start` waits for the hub's answer and tells an end of the hub at once; its limit only ends a hang.
        .env("TASKS_DESKTOP_START_SECS", STUCK.as_secs().to_string())
        .env_remove("TASKS_DESKTOP_PORT")
        .env_remove("TASKS_DESKTOP_SERVER")
        // With the tailnet name of the machine `open` prints a second link (the phone's), and the tests that read
        // the link took both lines for one: red on every machine that has the variable set.
        .env_remove("TASKS_DESKTOP_TAILNET");
    cmd
}

struct Hub {
    child: Child,
    port: u16,
}

impl Drop for Hub {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn start_hub(config: &Path, port: u16) -> Hub {
    serve(&mut command(config), config, port)
}

/// `serve` on `port` with the environment of `cmd`, until `hub.json` names that port (a record of a hub that died may
/// lie there before). A hub that ends instead is told at once.
fn serve(cmd: &mut Command, config: &Path, port: u16) -> Hub {
    let child = cmd
        .args(["serve", "--port", &port.to_string()])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("tasks-hub starts");
    let mut hub = Hub { child, port };
    let deadline = Instant::now() + STUCK;
    loop {
        let text = std::fs::read_to_string(config.join("hub.json")).unwrap_or_default();
        if serde_json::from_str::<Value>(&text).is_ok_and(|v| v["port"] == port) {
            return hub;
        }
        if let Some(status) = hub.child.try_wait().unwrap() {
            panic!("the hub ended before it wrote hub.json: {status}");
        }
        assert!(Instant::now() < deadline, "the hub never wrote hub.json");
        std::thread::sleep(Duration::from_millis(50));
    }
}

async fn get_hello(port: u16) -> Value {
    let r = client::request(port, "GET", "/api/tasks/hello", &[], "")
        .await
        .expect("hello");
    assert_eq!(r.status, 200);
    serde_json::from_str(&r.body).unwrap()
}

/// The variable of a server reaches the list of what happens on the machine (`server/local.rs`).
#[tokio::test]
async fn a_hub_of_a_server_offers_nothing_on_its_machine() {
    let every = ["programs", "sheets", "folders", "install", "ai_desktop"];
    for (value, offered) in [("1", &[][..]), ("", &every[..])] {
        let config = temp_dir("server");
        let port = free_port();
        let hub = serve(
            command(&config).env("TASKS_DESKTOP_SERVER", value),
            &config,
            port,
        );
        let hello = get_hello(hub.port).await;
        assert_eq!(
            hello["local_actions"],
            serde_json::json!(offered),
            "{hello}"
        );
    }
}

#[tokio::test]
async fn serve_open_and_pair() {
    let config = temp_dir("pair");
    let port = free_port();
    let hub = start_hub(&config, port);

    // hub.json says who runs where and holds no secret.
    let record: Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    assert_eq!(record["port"], port);
    assert_eq!(record["app"], "tasks-desktop");
    let secret = std::fs::read_to_string(config.join("control.secret")).unwrap();
    let secret = secret.trim();
    assert_eq!(secret.len(), 64);
    assert!(!std::fs::read_to_string(config.join("hub.json"))
        .unwrap()
        .contains(secret));

    // The hub knows its engine (when the machine has one).
    let hello = get_hello(hub.port).await;
    assert_eq!(hello["instance"], record["instance"]);
    if std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_some() {
        assert_eq!(hello["engine"]["ready"], true, "{hello}");
    }

    // `open` prints a link with the pairing code in the fragment.
    let out = command(&config).arg("link").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let url = String::from_utf8(out.stdout).unwrap();
    let url = url.trim();
    let prefix = format!("http://127.0.0.1:{port}/#pair=");
    let code = url.strip_prefix(&prefix).expect("a pairing link");
    assert_eq!(code.len(), 32);

    // The browser's side: exchange the code, with the page's Origin.
    let origin = format!("http://127.0.0.1:{port}");
    let body = format!(r#"{{"code":"{code}"}}"#);
    let headers = [("Content-Type", "application/json"), ("Origin", &origin)];
    let first = client::request(port, "POST", "/auth/exchange", &headers, &body)
        .await
        .unwrap();
    assert_eq!(first.status, 200, "{first:?}");
    let token = serde_json::from_str::<Value>(&first.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();
    let second = client::request(port, "POST", "/auth/exchange", &headers, &body)
        .await
        .unwrap();
    assert_eq!(second.status, 401);

    // With the session the data routes answer, through the real engine.
    let auth = format!("Bearer {token}");
    let get = |path: &'static str, extra: Vec<(&'static str, String)>| {
        let auth = auth.clone();
        async move {
            let mut headers = vec![("Authorization", auth)];
            headers.extend(extra);
            let headers: Vec<(&str, &str)> =
                headers.iter().map(|(k, v)| (*k, v.as_str())).collect();
            client::request(port, "GET", path, &headers, "")
                .await
                .unwrap()
        }
    };
    if hello["engine"]["ready"] != true {
        // No engine on this machine: the routes say so and do not crash.
        let r = get("/api/tasks/snapshot", vec![]).await;
        assert_eq!(r.status, 503, "{r:?}");
        return;
    }

    let snap = get("/api/tasks/snapshot", vec![]).await;
    assert_eq!(snap.status, 200, "{snap:?}");
    let etag = snap.header("etag").expect("an ETag").to_owned();
    let doc: Value = serde_json::from_str(&snap.body).unwrap();
    assert_eq!(doc["kind"], "tasks.snapshot");
    assert!(doc["tasks"].as_array().is_some_and(|t| !t.is_empty()));
    // No path of this machine in the document.
    let vault = fixture_vault().canonicalize().unwrap();
    let vault = vault.display().to_string().replace('\\', "/");
    assert!(!snap.body.replace("\\\\", "/").contains(&vault));

    let again = get("/api/tasks/snapshot", vec![("If-None-Match", etag.clone())]).await;
    assert_eq!(again.status, 304, "{again:?}");
    assert!(again.body.is_empty());
    let other = get(
        "/api/tasks/snapshot",
        vec![("If-None-Match", "\"nope\"".to_owned())],
    )
    .await;
    assert_eq!(other.status, 200);

    let areas = get("/api/tasks/areas", vec![]).await;
    assert_eq!(areas.status, 200, "{areas:?}");
    let areas: Value = serde_json::from_str(&areas.body).unwrap();
    assert_eq!(areas["kind"], "hub.areas");
    // There is no areas.json in this config folder: nothing is classified.
    for area in areas["areas"].as_array().unwrap() {
        assert_eq!(area["data_class"], "unclassified", "{area}");
    }
    assert_eq!(
        areas["unclassified"].as_array().unwrap().len(),
        areas["areas"].as_array().unwrap().len()
    );

    let one = get("/api/tasks/task?id=lib.nvim/alpha", vec![]).await;
    assert_eq!(one.status, 200, "{one:?}");
    let one: Value = serde_json::from_str(&one.body).unwrap();
    assert_eq!(one["task"]["id"], "lib.nvim/alpha");

    let missing = get("/api/tasks/task?id=lib.nvim/no-such-task", vec![]).await;
    assert_eq!(missing.status, 404, "{missing:?}");
    for bad in [
        "/api/tasks/task",
        "/api/tasks/task?id=..%2Fx",
        "/api/tasks/task?id=../x/y",
        "/api/tasks/task?id=a/b/c",
        "/api/tasks/task?id=alpha",
        "/api/tasks/task?id=a/b&id=c/d",
        "/api/tasks/task?id=a/b&x=1",
    ] {
        let r = get(bad, vec![]).await;
        assert_eq!(r.status, 400, "{bad}: {r:?}");
    }

    let next = get("/api/tasks/next?n=2", vec![]).await;
    assert_eq!(next.status, 200, "{next:?}");
    assert_eq!(
        serde_json::from_str::<Value>(&next.body).unwrap()["kind"],
        "tasks.next"
    );
    assert_eq!(get("/api/tasks/next?n=99", vec![]).await.status, 400);
}

#[tokio::test]
async fn a_second_hub_does_not_start_and_a_stale_record_is_replaced() {
    let config = temp_dir("second");
    let port = free_port();
    let mut hub = start_hub(&config, port);

    // A second `serve` against the same config refuses.
    let again = command(&config)
        .args(["serve", "--port", &free_port().to_string()])
        .output()
        .unwrap();
    assert!(!again.status.success(), "{again:?}");
    assert!(String::from_utf8_lossy(&again.stderr).contains("already running"));

    // The hub dies without cleaning up: hub.json is stale now.
    hub.child.kill().unwrap();
    hub.child.wait().unwrap();
    assert!(config.join("hub.json").exists());
    let stale_open = command(&config).arg("link").output().unwrap();
    assert!(!stale_open.status.success(), "open talked to a dead hub");

    // A new hub starts over the stale record.
    let next_port = free_port();
    let _next = start_hub(&config, next_port);
    let hello = get_hello(next_port).await;
    assert_eq!(hello["app"], "tasks-desktop");
}

#[test]
fn bad_arguments_are_told() {
    let config = temp_dir("args");
    for args in [
        vec!["serve", "--port"],
        vec!["serve", "--port", "80"],
        vec!["serve", "--port", "abc"],
        vec!["serve", "--bind", "0.0.0.0"],
        vec!["open", "extra"],
        vec!["frobnicate"],
        vec!["close"],
        vec!["logs", "-n", "0"],
        vec!["usage", "--days=0"],
        vec!["install", "--bogus"],
        vec!["help", "frobnicate"],
    ] {
        let out = command(&config).args(&args).output().unwrap();
        assert_eq!(out.status.code(), Some(2), "{args:?}: {out:?}");
        assert!(!out.stderr.is_empty(), "{args:?} said nothing");
    }
    let out = command(&config).arg("--version").output().unwrap();
    assert!(out.status.success());
}

/// `help <command>` and `<command> --help`, for a common command, an own one and `open`, which is both.
#[test]
fn help_of_one_command_is_its_own_text() {
    let config = temp_dir("help-one");
    let text = |args: &[&str]| {
        let out = command(&config).args(args).output().unwrap();
        assert!(out.status.success(), "{args:?}: {out:?}");
        String::from_utf8_lossy(&out.stdout).into_owned()
    };
    assert!(text(&["help", "status"]).starts_with("tasks-desktop status [--json]"));
    assert!(text(&["link", "--help"]).starts_with("tasks-desktop link"));
    assert!(text(&["help", "devices"]).contains("tasks-desktop devices revoke <id>"));
    assert!(text(&["help", "areas"]).contains("tasks-desktop areas check"));
    let open = text(&["help", "open"]);
    assert!(
        open.starts_with("tasks-desktop open") && open.contains("open --phone"),
        "{open}"
    );
    // The places another app of the family asks for: testing-desktop reads this help to know whether the installed
    // program knows the word, before it starts it with one.
    for word in ["--intent", "--task"] {
        assert!(open.split_whitespace().any(|w| w == word), "{word}: {open}");
    }
    let all = text(&["--help"]);
    for word in [
        "tasks-desktop restart",
        "tasks-desktop setup",
        "tasks-desktop testing unlink",
        "Exit codes",
    ] {
        assert!(all.contains(word), "{word}: {all}");
    }
}

#[test]
fn help_prints_the_usage_and_succeeds() {
    let config = temp_dir("help");
    for flag in ["help", "--help", "-h"] {
        let out = command(&config).arg(flag).output().unwrap();
        assert!(out.status.success(), "{flag}");
        assert!(
            String::from_utf8_lossy(&out.stdout).contains("usage:"),
            "{flag}"
        );
    }
}

#[test]
fn a_rolling_build_says_its_commit_and_a_release_does_not() {
    let v = tasks_hub::VERSION;
    // The release workflow compares this exact line with the tag; the rolling workflow looks for the build.
    assert_eq!(tasks_hub::version_line_for(None), format!("tasks-hub {v}"));
    assert_eq!(
        tasks_hub::version_line_for(Some("")),
        format!("tasks-hub {v}")
    );
    assert_eq!(
        tasks_hub::version_line_for(Some("abc1234")),
        format!("tasks-hub {v} (build abc1234)")
    );
    let config = temp_dir("version");
    let out = command(&config).arg("--version").output().unwrap();
    assert_eq!(
        String::from_utf8_lossy(&out.stdout).trim(),
        tasks_hub::version_line()
    );
}

#[test]
fn a_double_click_starts_the_hub_in_the_background_and_a_second_one_finds_it() {
    let config = temp_dir("click");
    let port = free_port();
    let _guard = Background(config.to_path_buf());

    let first = command(&config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&first.stdout).into_owned();
    assert!(
        first.status.success(),
        "{}",
        String::from_utf8_lossy(&first.stderr)
    );
    assert!(text.contains("runs in the background"), "{text}");
    assert!(
        text.contains(&format!("http://127.0.0.1:{port}/#pair=")),
        "{text}"
    );

    let second = command(&config)
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .output()
        .unwrap();
    let again = String::from_utf8_lossy(&second.stdout).into_owned();
    assert!(second.status.success());
    assert!(again.contains("already running"), "{again}");
    assert!(again.contains("#pair="), "{again}");
    // The link of the second click is a new one: a code is good once.
    assert_ne!(text.lines().last(), again.lines().last());
}

#[test]
fn a_double_click_that_cannot_start_says_why() {
    // A file where the config folder should be: the hub cannot even keep its record.
    let base = temp_dir("click-fail");
    let config = base.join("config-is-a-file");
    std::fs::write(&config, "x").unwrap();
    let out = command(&config)
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_PORT", free_port().to_string())
        .output()
        .unwrap();
    assert!(
        !out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
    // The cause of the click, not the usage that no argument used to print.
    assert!(
        String::from_utf8_lossy(&out.stderr).contains("config folder")
            && !String::from_utf8_lossy(&out.stderr).contains("usage:"),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
}

/// A double click with a person at the console: the answers are piped in, `TASKS_DESKTOP_ASSUME_TERMINAL`
/// makes the program ask although stdin is no terminal, and there is no vault set.
fn click_with_answers(config: &Path, bin: &Path, port: u16, answers: &str) -> std::process::Output {
    use std::io::Write;
    let mut child = command(config)
        .env_remove("TASKS_VAULT")
        .env("TASKS_DESKTOP_ASSUME_TERMINAL", "1")
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_INSTALL_DIR", bin)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(answers.as_bytes())
        .unwrap();
    child.wait_with_output().unwrap()
}

fn program_name() -> &'static str {
    if cfg!(windows) {
        "tasks-hub.exe"
    } else {
        "tasks-hub"
    }
}

#[test]
fn a_first_double_click_asks_for_the_vault_and_the_install_and_a_second_asks_nothing() {
    let config = temp_dir("first-click");
    let bin = temp_dir("first-click-bin");
    let _guard = Background(config.to_path_buf());
    let port = free_port();
    let vault = fixture_vault();

    // The vault, yes to the install, no to the login entry, no to the desktop link.
    let answers = format!(
        "{}
y
n
n
",
        vault.display()
    );
    let first = click_with_answers(&config, &bin, port, &answers);
    let text = String::from_utf8_lossy(&first.stdout).into_owned();
    assert!(
        first.status.success(),
        "{text}
{}",
        String::from_utf8_lossy(&first.stderr)
    );
    assert!(text.contains("Path of your vault"), "{text}");
    assert!(text.contains("installed:"), "{text}");
    assert!(text.contains("runs in the background"), "{text}");
    assert!(text.contains("#pair="), "{text}");
    assert!(
        bin.join(program_name()).is_file(),
        "the program is installed"
    );
    let settings = std::fs::read_to_string(config.join("config.json")).unwrap();
    assert!(settings.contains("vault"), "{settings}");
    assert!(config.join("setup.json").is_file());

    // The second click: the same program is installed, the vault is known, nothing is asked.
    let second = click_with_answers(&config, &bin, port, "");
    let again = String::from_utf8_lossy(&second.stdout).into_owned();
    assert!(
        second.status.success(),
        "{again}
{}",
        String::from_utf8_lossy(&second.stderr)
    );
    assert!(
        !again.contains("[Y/n]") && !again.contains("Path of your vault"),
        "{again}"
    );
    assert!(again.contains("already running"), "{again}");
    assert!(again.contains("#pair="), "{again}");
}

#[test]
fn a_declined_install_and_a_skipped_vault_are_not_asked_again() {
    let config = temp_dir("declined-click");
    let bin = temp_dir("declined-click-bin");
    let _guard = Background(config.to_path_buf());
    let port = free_port();

    // An empty line skips the vault, `n` declines the install.
    let first = click_with_answers(
        &config, &bin, port, "
n
",
    );
    assert!(
        first.status.success(),
        "{}",
        String::from_utf8_lossy(&first.stderr)
    );
    assert!(!bin.join(program_name()).exists(), "nothing was installed");
    let noted = std::fs::read_to_string(config.join("setup.json")).unwrap();
    assert!(noted.contains("\"install_declined\": true"), "{noted}");

    let second = click_with_answers(&config, &bin, port, "");
    let again = String::from_utf8_lossy(&second.stdout).into_owned();
    assert!(second.status.success());
    assert!(
        !again.contains("[Y/n]") && !again.contains("Path of your vault"),
        "{again}"
    );
    assert!(!bin.join(program_name()).exists());
}

/// `tasks-hub setup` asks the questions of the first start in the console although they were answered (declined)
/// before, and without `ASSUME_TERMINAL`: it was asked for.
#[test]
fn setup_asks_again_what_was_declined() {
    use std::io::Write;
    let config = temp_dir("setup-again");
    let bin = temp_dir("setup-again-bin");
    let _guard = Background(config.to_path_buf());
    let port = free_port();
    let first = click_with_answers(
        &config, &bin, port, "
n
",
    );
    assert!(first.status.success());
    assert!(!bin.join(program_name()).exists());

    let mut child = command(&config)
        .env_remove("TASKS_VAULT")
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("setup")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(
            b"
n
",
        )
        .unwrap();
    let out = child.wait_with_output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        out.status.success(),
        "{text}
{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(text.contains("Path of your vault"), "{text}");
    assert!(text.contains("Install the program"), "{text}");
    assert!(!bin.join(program_name()).exists(), "declined again");
}

/// The installation of the page: `install --open` installs, starts the hub from the installed copy and opens its page
/// with a pairing link (the page's sessions ended with the hub that was stopped for the copy).
#[test]
fn install_open_starts_the_installed_hub_and_opens_its_page() {
    let config = temp_dir("install-open");
    let bin = temp_dir("install-open-bin");
    let _guard = Background(config.to_path_buf());
    let out = command(&config)
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("TASKS_DESKTOP_PORT", free_port().to_string())
        .args(["install", "--open"])
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        out.status.success(),
        "{text}\n{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(bin.join(program_name()).is_file(), "{text}");
    assert!(text.contains("installed:"), "{text}");
    assert!(text.contains("#pair="), "{text}");
    let record = std::fs::read_to_string(config.join("hub.json")).unwrap_or_default();
    assert!(!record.is_empty(), "the hub runs");
}

/// `open --intent` and `open --task <id>` (another app of the family asks for a place of the page): the hub runs, and
/// the link is the pairing link with the place after the code. What is no id of a task is a wrong use: nothing is
/// started for it and no link is printed.
#[test]
fn open_at_a_place_prints_the_pairing_link_with_the_place() {
    let config = temp_dir("open-place");
    let _guard = Background(config.to_path_buf());
    let port = free_port().to_string();
    let run = |args: &[&str]| {
        command(&config)
            .env("TASKS_DESKTOP_NO_LAUNCH", "1")
            .env("TASKS_DESKTOP_PORT", &port)
            .args(args)
            .output()
            .unwrap()
    };
    for (args, place) in [
        (&["open", "--intent"][..], "&intent=1"),
        (
            &["open", "--task", "lib.nvim/fix-it"][..],
            "&task=lib.nvim/fix-it",
        ),
    ] {
        let out = run(args);
        let text = String::from_utf8_lossy(&out.stdout).into_owned();
        assert!(
            out.status.success(),
            "{args:?}: {text}\n{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let link = text
            .lines()
            .find(|line| line.contains("#pair="))
            .unwrap_or_else(|| panic!("{args:?} printed no link: {text}"));
        assert!(link.ends_with(place), "{args:?}: {link}");
        assert!(tasks_hub::app::is_own_link(link), "{link}");
    }
    for args in [
        &["open", "--task", "../x"][..],
        &["open", "--task", "a/b c"],
        &["open", "--task", "--intent"],
        &["open", "--task"],
        &["open", "--intent", "x"],
        &["open", "--task", "a/b", "c/d"],
    ] {
        let out = run(args);
        assert_eq!(out.status.code(), Some(2), "{args:?}: {out:?}");
        assert!(
            !String::from_utf8_lossy(&out.stdout).contains("#pair="),
            "{args:?}: {out:?}"
        );
    }
}

#[test]
fn nothing_is_asked_when_no_one_is_at_the_console() {
    let config = temp_dir("pipe-click");
    let bin = temp_dir("pipe-click-bin");
    let _guard = Background(config.to_path_buf());
    // No ASSUME_TERMINAL: stdin is a pipe, so the program only starts the hub.
    let out = command(&config)
        .env("TASKS_DESKTOP_NO_LAUNCH", "1")
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("TASKS_DESKTOP_PORT", free_port().to_string())
        .output()
        .unwrap();
    assert!(out.status.success());
    let text = String::from_utf8_lossy(&out.stdout);
    assert!(!text.contains("[Y/n]"), "{text}");
    assert!(!bin.join(program_name()).exists());
    assert!(!config.join("setup.json").exists());
}

#[test]
fn the_program_is_installed_under_one_name_whatever_the_download_was_called() {
    // The rolling build is `tasks-hub-windows-x86_64.exe`; the scripts, the link and `uninstall` look for `tasks-hub.exe`.
    let config = temp_dir("install-name");
    let bin = temp_dir("install-name-bin");
    let download = temp_dir("install-name-download");
    let downloaded = download.join(if cfg!(windows) {
        "tasks-hub-windows-x86_64.exe"
    } else {
        "tasks-hub-linux-x86_64"
    });
    std::fs::copy(binary(), &downloaded).unwrap();
    let out = Command::new(&downloaded)
        .env("TASKS_DESKTOP_CONFIG_DIR", &config)
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("TASKS_DESKTOP_NO_LOGIN_SYNC", "1")
        .arg("install")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(
        bin.join(program_name()).is_file(),
        "installed as {}",
        program_name()
    );
    let names: Vec<_> = std::fs::read_dir(&bin)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(names, vec![program_name().to_owned()], "{names:?}");
}

#[test]
fn open_without_a_hub_says_so() {
    let config = temp_dir("nohub");
    let out = command(&config).arg("link").output().unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("no hub"));
}

#[tokio::test]
async fn a_hub_on_a_taken_port_that_is_this_app_is_already_running() {
    // Two config folders: the record check passes for the second hub, so only
    // the bind can tell it that the port belongs to a hub of this app.
    let first_config = temp_dir("taken-a");
    let port = free_port();
    let _first = start_hub(&first_config, port);

    let second_config = temp_dir("taken-b");
    let second = command(&second_config)
        .args(["serve", "--port", &port.to_string()])
        .output()
        .unwrap();
    assert!(!second.status.success(), "{second:?}");
    assert!(
        String::from_utf8_lossy(&second.stderr).contains("already running"),
        "{}",
        String::from_utf8_lossy(&second.stderr)
    );
    // It did not take over the record of the first.
    assert!(!second_config.join("hub.json").exists());
    let hello = get_hello(port).await;
    assert_eq!(hello["app"], "tasks-desktop");
}

#[test]
fn areas_propose_check_and_the_active_file() {
    let config = temp_dir("areas");
    let out = command(&config)
        .args(["areas", "propose", "--private=lib.nvim", "--write"])
        .output()
        .unwrap();
    if !out.status.success()
        && String::from_utf8_lossy(&out.stderr).contains("not ready")
        && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
    {
        eprintln!("skipped: no engine on this machine");
        return;
    }
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );

    // The proposal is a file for a person; the hub does not read it.
    let doc: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(doc["schema"], 1);
    assert_eq!(doc["areas"]["lib.nvim"]["class"], "private");
    assert_eq!(doc["areas"]["cascade.nvim"]["class"], "internal");
    assert!(config.join("areas.proposed.json").is_file());
    assert!(!config.join("areas.json").exists());

    // Nothing is classified yet, so the check says so and fails.
    let check = command(&config).args(["areas", "check"]).output().unwrap();
    assert!(!check.status.success());
    assert!(String::from_utf8_lossy(&check.stderr).contains("no data class"));

    // Once a person has renamed it, the check passes.
    std::fs::rename(
        config.join("areas.proposed.json"),
        config.join("areas.json"),
    )
    .unwrap();
    let check = command(&config).args(["areas", "check"]).output().unwrap();
    assert!(check.status.success(), "{check:?}");

    // A new proposal must not undo what the active file decided: lib.nvim was
    // private and stays private, with no --private on the command line.
    let again = command(&config)
        .args(["areas", "propose"])
        .output()
        .unwrap();
    assert!(again.status.success(), "{again:?}");
    let doc: Value = serde_json::from_slice(&again.stdout).unwrap();
    assert_eq!(doc["areas"]["lib.nvim"]["class"], "private");

    // A name that is not an area of the vault, and a name that is no name.
    for bad in ["--private=no-such-area", "--private=../x"] {
        let out = command(&config)
            .args(["areas", "propose", bad])
            .output()
            .unwrap();
        assert!(!out.status.success(), "{bad} was accepted");
    }
}

/// A folder without one area is nearly always the wrong vault: `areas check` says so and fails, before it judges any
/// classes (the start of the hub does not wait for the areas, the commands of the console still do).
#[test]
fn areas_check_on_a_folder_without_areas_fails_and_says_why() {
    let config = temp_dir("areas-empty");
    let empty = temp_dir("areas-empty-vault");
    let out = command(&config)
        .env("TASKS_VAULT", &*empty)
        .env_remove("TASKS_EXTRA_AREAS")
        .args(["areas", "check"])
        .output()
        .unwrap();
    let err = String::from_utf8_lossy(&out.stderr);
    if err.contains("not ready")
        && !err.contains("right vault")
        && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
    {
        eprintln!("skipped: no engine on this machine");
        return;
    }
    assert!(!out.status.success(), "{out:?}");
    assert!(err.contains("right vault"), "{err}");
}

/// `areas` as a program for a vault that is not `main`: the proposal is of schema 2, keyed by the vault that is read,
/// and what the file says about the other vaults stays.
#[test]
fn areas_propose_and_check_for_another_active_vault() {
    let config = temp_dir("areas-second");
    let vault = fixture_vault();
    let settings = serde_json::json!({
        "vaults": [{ "name": "second", "path": vault }],
        "active": "second",
    });
    std::fs::write(config.join("config.json"), settings.to_string()).unwrap();
    std::fs::write(
        config.join("areas.json"),
        r#"{"schema":1,"areas":{"from-main":{"class":"private"}}}"#,
    )
    .unwrap();

    let out = command(&config)
        .args(["areas", "propose", "--private=lib.nvim", "--write"])
        .output()
        .unwrap();
    if !out.status.success()
        && String::from_utf8_lossy(&out.stderr).contains("not ready")
        && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
    {
        eprintln!("skipped: no engine on this machine");
        return;
    }
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let doc: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(doc["schema"], 2, "{doc}");
    assert_eq!(doc["areas"]["second:lib.nvim"]["class"], "private", "{doc}");
    assert_eq!(doc["areas"]["main:from-main"]["class"], "private", "{doc}");
    assert!(doc["areas"].get("lib.nvim").is_none(), "{doc}");
    assert!(config.join("areas.proposed.json").is_file());

    // The file of schema 1 knows only `main`: for this vault nothing has a class yet.
    let check = command(&config).args(["areas", "check"]).output().unwrap();
    assert!(!check.status.success(), "{check:?}");
    assert!(String::from_utf8_lossy(&check.stderr).contains("no data class"));

    // Taken over, the vault that is read has its classes, and the check passes.
    std::fs::rename(
        config.join("areas.proposed.json"),
        config.join("areas.json"),
    )
    .unwrap();
    let check = command(&config).args(["areas", "check"]).output().unwrap();
    assert!(check.status.success(), "{check:?}");
}

#[test]
fn a_broken_areas_file_stops_the_hub_instead_of_classifying_nothing() {
    let config = temp_dir("badareas");
    std::fs::write(
        config.join("areas.json"),
        r#"{"schema":1,"areas":{"a":{"clas":"private"}}}"#,
    )
    .unwrap();
    let out = command(&config)
        .args(["serve", "--port", &free_port().to_string()])
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(String::from_utf8_lossy(&out.stderr).contains("areas.json"));
    assert!(!config.join("hub.json").exists());
}

/// Stops a hub that `start` left behind, also when the test fails.
struct Background(PathBuf);

impl Drop for Background {
    fn drop(&mut self) {
        let _ = command(&self.0).arg("stop").output();
    }
}

#[test]
fn start_runs_the_hub_in_the_background_and_stop_ends_it() {
    let config = temp_dir("background");
    let port = free_port();
    let _guard = Background(config.to_path_buf());

    let started = command(&config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(
        started.status.success(),
        "{}",
        String::from_utf8_lossy(&started.stderr)
    );
    let text = String::from_utf8_lossy(&started.stdout).into_owned();
    assert!(text.contains("runs in the background"), "{text}");

    // A second start finds the first one and starts nothing.
    let again = command(&config).arg("start").output().unwrap();
    assert!(again.status.success());
    assert!(
        String::from_utf8_lossy(&again.stdout).contains("already running"),
        "{}",
        String::from_utf8_lossy(&again.stdout)
    );

    // The log of the hub is in the config folder, and `logs` shows its end.
    assert!(config.join("hub.log").is_file());
    let logs = command(&config).args(["logs", "-n", "5"]).output().unwrap();
    assert!(logs.status.success(), "{logs:?}");

    // `status` names the hub that runs: exit code 0, its port, in text and in JSON.
    let status = command(&config).arg("status").output().unwrap();
    assert_eq!(status.status.code(), Some(0), "{status:?}");
    let said = String::from_utf8_lossy(&status.stdout).into_owned();
    assert!(
        said.starts_with("tasks-desktop: running (process ")
            && said.contains(&format!("port {port},")),
        "{said}"
    );
    let json = command(&config)
        .args(["status", "--json"])
        .output()
        .unwrap();
    let doc: Value = serde_json::from_slice(&json.stdout).unwrap();
    assert_eq!(doc["running"], true);
    assert_eq!(doc["port"], port);

    // `restart` ends the hub and starts another one.
    let before = doc["pid"].clone();
    let restarted = command(&config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("restart")
        .output()
        .unwrap();
    assert!(restarted.status.success(), "{restarted:?}");
    let after: Value = serde_json::from_slice(
        &command(&config)
            .args(["status", "--json"])
            .output()
            .unwrap()
            .stdout,
    )
    .unwrap();
    assert_eq!(after["running"], true, "{restarted:?}");
    assert_ne!(
        after["pid"], before,
        "the hub after restart is a new process"
    );

    let stopped = command(&config).arg("stop").output().unwrap();
    assert!(
        stopped.status.success(),
        "{}",
        String::from_utf8_lossy(&stopped.stderr)
    );
    assert!(String::from_utf8_lossy(&stopped.stdout).contains("is stopped"));
    // `quit` is `stop`; with nothing running it says so and succeeds, and `status` ends with 1.
    let none = command(&config).arg("quit").output().unwrap();
    assert!(none.status.success(), "{none:?}");
    assert!(String::from_utf8_lossy(&none.stdout).contains("no hub is running"));
    let off = command(&config).arg("status").output().unwrap();
    assert_eq!(off.status.code(), Some(1), "{off:?}");
    assert!(String::from_utf8_lossy(&off.stdout).starts_with("tasks-desktop: not running\n"));
}

/// `start` with a short time alone (`TASKS_DESKTOP_ALONE_SECS`), on a port of its own.
fn start_in_background(config: &Path, port: u16, alone_secs: u32) {
    let started = command(config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .env("TASKS_DESKTOP_ALONE_SECS", alone_secs.to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(
        started.status.success(),
        "{}",
        String::from_utf8_lossy(&started.stderr)
    );
    assert!(
        String::from_utf8_lossy(&started.stdout).contains("runs in the background"),
        "{started:?}"
    );
}

/// Whether a hub answers on the port.
fn answers(port: u16) -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], port));
    std::net::TcpStream::connect_timeout(&addr, Duration::from_secs(2)).is_ok()
}

/// Wait until the hub of this config folder is gone: no record, nothing on the port.
fn gone_within(config: &Path, port: u16, limit: Duration) -> bool {
    let deadline = Instant::now() + limit;
    while Instant::now() < deadline {
        if !config.join("hub.json").exists() && !answers(port) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    false
}

/// A hub that was started for a window nobody opened (an install that was cancelled, a browser that never came)
/// does not stay behind: it has no window, so nobody would ever see or stop it.
#[test]
fn a_hub_in_the_background_that_nobody_opens_ends_itself() {
    let config = temp_dir("alone");
    let port = free_port();
    let _guard = Background(config.to_path_buf());
    // Ten seconds, not two: `start` has to see the hub answer while it lives, also on a machine under load.
    start_in_background(&config, port, 10);

    assert!(
        gone_within(&config, port, Duration::from_secs(40)),
        "the hub still runs: {}",
        std::fs::read_to_string(config.join("hub.log")).unwrap_or_default()
    );
    // It left on its own terms: its record and its secret are gone, and it said why in its log.
    assert!(!config.join("control.secret").exists());
    let log = std::fs::read_to_string(config.join("hub.log")).unwrap();
    assert!(log.contains("no page is connected"), "{log}");
    let none = command(&config).arg("stop").output().unwrap();
    assert!(String::from_utf8_lossy(&none.stdout).contains("no hub is running"));
}

/// The hub stays as long as a page holds a connection with its session, and goes once that page is closed.
#[tokio::test]
async fn a_hub_in_the_background_stays_while_a_page_is_connected_and_ends_after_it_closed() {
    use std::io::{Read, Write};

    let config = temp_dir("page");
    let port = free_port();
    let _guard = Background(config.to_path_buf());
    let alone: u32 = 8;
    start_in_background(&config, port, alone);

    // The page: a pairing link, its session, and a connection that stays open (as the event stream does).
    let out = command(&config).arg("link").output().unwrap();
    assert!(out.status.success(), "{out:?}");
    let url = String::from_utf8(out.stdout).unwrap();
    let code = url
        .trim()
        .strip_prefix(&format!("http://127.0.0.1:{port}/#pair="))
        .expect("a pairing link")
        .to_owned();
    let origin = format!("http://127.0.0.1:{port}");
    let body = format!(r#"{{"code":"{code}"}}"#);
    let headers = [("Content-Type", "application/json"), ("Origin", &origin)];
    let paired = client::request(port, "POST", "/auth/exchange", &headers, &body)
        .await
        .unwrap();
    assert_eq!(paired.status, 200, "{paired:?}");
    let token = serde_json::from_str::<Value>(&paired.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();
    let mut page = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
    page.set_read_timeout(Some(Duration::from_secs(10)))
        .unwrap();
    // The event stream, not a request that is over: the hub closes a connection that idles between two requests
    // after ten seconds by itself, and the test would then not hang on this page at all.
    write!(
        page,
        "GET /api/tasks/events HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {token}\r\n\r\n"
    )
    .unwrap();
    let mut head = [0u8; 12];
    page.read_exact(&mut head).unwrap();
    assert_eq!(&head, b"HTTP/1.1 200", "the stream is open");

    // More than twice the time alone, and past the ten seconds an idle connection gets: the stream is still open,
    // so the hub is too.
    tokio::time::sleep(Duration::from_secs(u64::from(alone) * 2 + 6)).await;
    assert_eq!(get_hello(port).await["app"], "tasks-desktop");
    assert!(config.join("hub.json").exists());

    drop(page);
    assert!(
        gone_within(&config, port, Duration::from_secs(u64::from(alone) + 40)),
        "the page is closed and the hub still runs"
    );
}

/// An order to stay is the person's: `keep_running` in the settings keeps a hub in the background without a page.
/// A hub in a terminal is never left alone either: the person there ends it.
#[tokio::test]
async fn a_hub_with_an_order_to_stay_and_a_hub_in_a_terminal_do_not_end_themselves() {
    let config = temp_dir("keep");
    let port = free_port();
    let _guard = Background(config.to_path_buf());
    std::fs::write(config.join("config.json"), r#"{"keep_running":true}"#).unwrap();
    start_in_background(&config, port, 1);

    let terminal = temp_dir("terminal");
    let terminal_port = free_port();
    let _hub = serve(
        command(&terminal).env("TASKS_DESKTOP_ALONE_SECS", "1"),
        &terminal,
        terminal_port,
    );

    tokio::time::sleep(Duration::from_secs(6)).await;
    assert_eq!(get_hello(port).await["app"], "tasks-desktop");
    assert_eq!(get_hello(terminal_port).await["app"], "tasks-desktop");
}

#[test]
fn install_copies_the_program_and_brings_a_running_hub_back_from_there() {
    let config = temp_dir("install");
    let bin = temp_dir("install-bin");
    let port = free_port();
    let _guard = Background(config.to_path_buf());
    let with_dir = |cmd: &mut Command| {
        cmd.env("TASKS_DESKTOP_INSTALL_DIR", &bin);
    };

    // Without a hub: the program is copied, and it runs from there.
    let mut first = command(&config);
    with_dir(&mut first);
    let out = first.arg("install").output().unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let name = binary().file_name().unwrap().to_owned();
    let installed = bin.join(&name);
    assert!(
        installed.is_file(),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
    let version = Command::new(&installed).arg("--version").output().unwrap();
    assert!(String::from_utf8_lossy(&version.stdout).contains("tasks-hub"));
    assert!(!bin.join(format!("{}.new", name.to_string_lossy())).exists());

    // With a hub: it is stopped, the program is replaced, the hub is back.
    let started = command(&config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(started.status.success());
    let before = std::fs::read_to_string(config.join("hub.json")).unwrap();
    let mut second = command(&config);
    with_dir(&mut second);
    second.env("TASKS_DESKTOP_PORT", port.to_string());
    let out = second.arg("install").output().unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        out.status.success(),
        "{text}{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(text.contains("is stopped"), "{text}");
    assert!(text.contains("runs in the background"), "{text}");
    let after = std::fs::read_to_string(config.join("hub.json")).unwrap();
    assert_ne!(before, after, "a new hub: another instance");

    // A flag that is none is a usage error.
    let bad = command(&config)
        .args(["install", "--nope"])
        .output()
        .unwrap();
    assert!(!bad.status.success());
}

/// `install --no-path` is a word of the kit's `InstallOptions`: the loop of the app takes it (it ended with exit 2
/// before) and the help names it. The run keeps to a family folder of its own, so the `PATH` of the machine the tests
/// run on is not touched, either way.
#[test]
fn install_takes_no_path_and_help_names_it() {
    let config = temp_dir("install-no-path");
    let bin = temp_dir("install-no-path-bin");
    let family = temp_dir("install-no-path-family");
    let out = command(&config)
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("APPKIT_FAMILY_DIR", &family)
        .args(["install", "--no-path"])
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(bin.join(program_name()).is_file());
    let help = command(&config).arg("help").output().unwrap();
    assert!(String::from_utf8_lossy(&help.stdout).contains("--no-path"));
}

#[test]
fn uninstall_stops_the_hub_keeps_the_settings_unless_asked_and_leaves_the_program() {
    let config = temp_dir("uninstall");
    // `uninstall` also takes the shell out of the install folder: not the one of the machine the tests run on.
    let bin = temp_dir("uninstall-bin");
    let port = free_port();
    let _guard = Background(config.to_path_buf());
    std::fs::write(config.join("config.json"), "{}").unwrap();
    std::fs::write(config.join("usage.json"), "{}").unwrap();
    std::fs::write(config.join("notes.txt"), "mine").unwrap();
    let started = command(&config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(started.status.success());
    assert!(config.join("hub.json").is_file());

    // Without a flag: the hub is stopped, the settings stay, the program is named.
    let out = command(&config)
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .arg("uninstall")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        out.status.success(),
        "{text}{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(text.contains("is stopped"), "{text}");
    assert!(text.contains("your settings stay"), "{text}");
    assert!(text.contains("the program file is left"), "{text}");
    assert!(config.join("config.json").is_file());
    assert!(!config.join("hub.json").exists());
    assert!(binary().is_file(), "the program that ran is not deleted");

    // With the flag: the files of the app go, a file that is not ours and the folder stay.
    let out = command(&config)
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .args(["uninstall", "--purge-settings"])
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(out.status.success(), "{text}");
    assert!(text.contains("settings removed"), "{text}");
    assert!(!config.join("config.json").exists() && !config.join("usage.json").exists());
    assert_eq!(
        std::fs::read_to_string(config.join("notes.txt")).unwrap(),
        "mine"
    );

    // A flag that is none is a usage error.
    let bad = command(&config)
        .args(["uninstall", "--nope"])
        .output()
        .unwrap();
    assert!(!bad.status.success());
}

#[test]
fn install_fails_and_says_what_it_did_when_the_hub_does_not_come_back() {
    let config = temp_dir("install-down");
    let bin = temp_dir("install-down-bin");
    let _guard = Background(config.to_path_buf());
    let _hub = start_hub(&config, free_port());
    // The installed program cannot start a hub: its log is not a file.
    std::fs::create_dir(config.join("hub.log")).unwrap();

    let out = command(&config)
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .arg("install")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let err = String::from_utf8_lossy(&out.stderr).into_owned();
    assert!(!out.status.success(), "{text}{err}");
    // What was done is told although it ends in an error ...
    assert!(text.contains("is stopped"), "{text}{err}");
    assert!(text.contains("installed:"), "{text}{err}");
    // ... and so is what the installed program complained of.
    assert!(err.contains("cannot write"), "{err}");
    assert!(err.contains("did not come back"), "{err}");
}

#[test]
fn install_starts_a_hub_again_that_it_stopped_when_the_program_cannot_be_replaced() {
    let config = temp_dir("install-keep");
    let bin = temp_dir("install-keep-bin");
    let port = free_port();
    let _guard = Background(config.to_path_buf());
    let _hub = start_hub(&config, free_port());
    // A folder where the program goes: the move over it fails.
    let name = binary().file_name().unwrap().to_owned();
    std::fs::create_dir(bin.join(&name)).unwrap();

    let out = command(&config)
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("install")
        .output()
        .unwrap();
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    let err = String::from_utf8_lossy(&out.stderr).into_owned();
    assert!(!out.status.success(), "{text}{err}");
    assert!(err.contains("cannot replace"), "{err}");
    // The hub was stopped by this very call: no hint to stop it.
    assert!(!err.contains("is a hub running from it"), "{err}");
    assert!(text.contains("is stopped"), "{text}{err}");
    // It runs again, and no half copy is left beside the program.
    assert!(text.contains("runs in the background"), "{text}{err}");
    assert!(!bin.join(format!("{}.new", name.to_string_lossy())).exists());
    let again = command(&config).arg("start").output().unwrap();
    assert!(
        String::from_utf8_lossy(&again.stdout).contains("already running"),
        "{again:?}"
    );
}

#[test]
fn start_works_in_a_config_folder_with_a_non_ascii_name() {
    // The path of the config folder goes to the hub that `start` runs (its
    // log is there): a name with an umlaut must not turn into something else.
    let base = temp_dir("umlaut-base");
    let config = base.join("Müller äöü");
    std::fs::create_dir_all(&config).unwrap();
    let _guard = Background(config.to_path_buf());
    let port = free_port();
    let started = command(&config)
        .env("TASKS_DESKTOP_PORT", port.to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(
        started.status.success(),
        "{}{}",
        String::from_utf8_lossy(&started.stdout),
        String::from_utf8_lossy(&started.stderr)
    );
    assert!(config.join("hub.log").is_file());
    let _ = command(&config).arg("stop").output();
}

/// `phone export --without-private` as a program (the debug build too: its engine calls once overflowed the main thread's
/// stack): the file holds the released areas only; a private area and one without a class are not in it, not even by name.
#[test]
fn phone_export_writes_the_released_areas_only() {
    let config = temp_dir("phone-export");
    std::fs::write(
        config.join("areas.json"),
        r#"{"schema":1,"areas":{"cascade.nvim":{"class":"internal"},"lib.nvim":{"class":"private"}}}"#,
    )
    .unwrap();
    let target = config.join("export.json");
    let out = command(&config)
        .args(["phone", "export"])
        .arg(&target)
        .arg("--without-private")
        .output()
        .unwrap();
    if !out.status.success()
        && String::from_utf8_lossy(&out.stderr).contains("not ready")
        && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
    {
        eprintln!("skipped: no engine on this machine");
        return;
    }
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let text = std::fs::read_to_string(&target).unwrap();
    let doc: Value = serde_json::from_str(&text).unwrap();
    assert_eq!(doc["kind"], "tasks.phone_export");
    assert_eq!(doc["classes_asked"], true);
    assert_eq!(
        doc["areas"],
        serde_json::json!([{ "name": "cascade.nvim", "data_class": "internal" }])
    );
    assert!(!doc["snapshot"]["tasks"].as_array().unwrap().is_empty());
    for hidden in ["lib.nvim", "nvim-config", "\"ALL"] {
        assert!(!text.contains(hidden), "{hidden} in the export");
    }
    assert!(!config.join("export.json.part").exists());

    // Nothing released: nothing written.
    std::fs::write(config.join("areas.json"), r#"{"schema":1,"areas":{}}"#).unwrap();
    let empty = config.join("empty.json");
    let out = command(&config)
        .args(["phone", "export"])
        .arg(&empty)
        .arg("--without-private")
        .output()
        .unwrap();
    assert!(!out.status.success());
    assert!(!empty.exists());
}

/// `phone mirror` as a program: nothing without its setting; with it the released areas only, although a paired phone
/// would see every one.
#[test]
fn phone_mirror_writes_the_released_areas_only() {
    let config = temp_dir("phone-mirror");
    let run = || command(&config).args(["phone", "mirror"]).output().unwrap();
    let said = |out: &std::process::Output| {
        format!(
            "{}{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        )
    };
    let out = run();
    assert!(out.status.success(), "{}", said(&out));
    assert!(said(&out).contains("no mirror is set"), "{}", said(&out));

    let server = config.join("server.git");
    let git = |args: &[&str]| {
        let out = std::process::Command::new("git")
            .arg("--git-dir")
            .arg(&server)
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", said(&out));
        String::from_utf8(out.stdout).unwrap()
    };
    git(&["init", "--bare", "--quiet"]);
    let file = config.join("config.json");
    let mut settings: Value = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    settings["mirror"] =
        serde_json::json!({ "dir": config.join("mirror"), "remote": server.to_str().unwrap() });
    std::fs::write(&file, settings.to_string()).unwrap();
    std::fs::write(
        config.join("areas.json"),
        r#"{"schema":1,"areas":{"cascade.nvim":{"class":"internal"},"lib.nvim":{"class":"private"}}}"#,
    )
    .unwrap();
    let out = run();
    if !out.status.success()
        && said(&out).contains("not ready")
        && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
    {
        eprintln!("skipped: no engine on this machine");
        return;
    }
    assert!(out.status.success(), "{}", said(&out));
    let text = git(&["show", "refs/heads/main:export/tasks.json"]);
    assert!(text.contains("cascade.nvim"));
    for hidden in ["lib.nvim", "nvim-config", "\"ALL"] {
        assert!(!text.contains(hidden), "{hidden} in the mirror");
    }
    let out = run();
    assert!(said(&out).contains("up to date"), "{}", said(&out));
    assert_eq!(git(&["rev-list", "--count", "refs/heads/main"]).trim(), "1");
}

/// A vault of the work (invented, by its folder) is exported as before until the person opens it.
#[test]
fn phone_export_of_a_vault_of_the_work_holds_the_released_areas_until_it_is_opened() {
    fn copy(from: &Path, to: &Path) {
        std::fs::create_dir_all(to).unwrap();
        for entry in std::fs::read_dir(from).unwrap().map(Result::unwrap) {
            let target = to.join(entry.file_name());
            if entry.file_type().unwrap().is_dir() {
                copy(&entry.path(), &target);
            } else {
                std::fs::copy(entry.path(), target).unwrap();
            }
        }
    }
    let config = temp_dir("phone-export-work");
    let vault = config.join("tricentis-vault");
    copy(&fixture_vault(), &vault);
    std::fs::write(
        config.join("areas.json"),
        r#"{"schema":1,"areas":{"cascade.nvim":{"class":"internal"},"lib.nvim":{"class":"private"}}}"#,
    )
    .unwrap();
    let run = |args: &[&str]| {
        command(&config)
            .env("TASKS_VAULT", &vault)
            .args(args)
            .output()
            .unwrap()
    };
    let target = config.join("export.json");
    let target_text = target.to_str().unwrap().to_owned();
    let export = || {
        let out = run(&["phone", "export", &target_text]);
        let err = String::from_utf8_lossy(&out.stderr).into_owned();
        if !out.status.success()
            && err.contains("not ready")
            && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
        {
            return None;
        }
        assert!(out.status.success(), "{err}");
        Some(std::fs::read_to_string(&target).unwrap())
    };
    let Some(closed) = export() else {
        eprintln!("skipped: no engine on this machine");
        return;
    };
    assert!(
        closed.contains("cascade.nvim") && !closed.contains("lib.nvim"),
        "{closed}"
    );

    let vault_text = vault.to_str().unwrap().to_owned();
    // Not without saying what such a vault holds.
    assert!(!run(&["phone", "work-vault", "on", &vault_text])
        .status
        .success());
    let on = run(&[
        "phone",
        "work-vault",
        "on",
        &vault_text,
        "--company-and-customer-data",
    ]);
    assert!(on.status.success(), "{on:?}");
    let opened = export().unwrap();
    assert!(opened.contains("lib.nvim"), "{opened}");
}

/// On Linux and macOS the program is also the watcher of the process group of each child it starts (appkit's
/// `child::watcher_main`, the first call of `main`): started with `--appkit-child-watcher` it only waits on descriptor
/// 3, here a pipe with one byte in it (the group released), and ends without a word. Without that call the argument
/// would be a usage error. In a process group of its own, so nothing of the test run is ever its group.
#[cfg(unix)]
#[test]
fn the_program_is_the_watcher_of_its_childrens_groups() {
    use std::io::Write;
    use std::os::unix::process::CommandExt;

    let mut watcher = Command::new("/bin/sh")
        .args(["-c", "exec \"$0\" --appkit-child-watcher 3<&0"])
        .arg(binary())
        .env_clear()
        .process_group(0)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("the program starts");
    let mut pipe = watcher.stdin.take().unwrap();
    pipe.write_all(&[1]).unwrap();
    drop(pipe);
    let out = watcher.wait_with_output().unwrap();
    assert!(out.status.success(), "{out:?}");
    assert!(out.stdout.is_empty() && out.stderr.is_empty(), "{out:?}");
}

#[test]
fn completions_print_a_script_for_each_shell_and_refuse_another() {
    let config = temp_dir("completions");
    for (shell, needle) in [
        ("bash", "complete -F"),
        ("powershell", "Register-ArgumentCompleter"),
    ] {
        let out = command(&config)
            .args(["completions", shell])
            .output()
            .unwrap();
        assert!(out.status.success(), "{shell}: {out:?}");
        let script = String::from_utf8_lossy(&out.stdout).into_owned();
        assert!(script.contains(needle), "{shell}: {script}");
        for word in ["status", "stop", "serve", "install", "tasks-desktop"] {
            assert!(script.contains(word), "{shell} lacks {word}: {script}");
        }
    }
    let out = command(&config)
        .args(["completions", "zsh"])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2), "{out:?}");
}

/// A hub that ends takes away only its own `hub.json` and `control.secret`. A next hub that came up while it ended (a
/// `start` right after a `stop`) has written its own by then; before, the ending hub removed them and the next one ran
/// on without them (`status`: not running).
#[tokio::test]
async fn a_hub_that_ends_leaves_the_files_of_a_next_hub() {
    let config = temp_dir("handover");
    let port = free_port();
    let mut hub = start_hub(&config, port);
    let secret = std::fs::read_to_string(config.join("control.secret"))
        .unwrap()
        .trim()
        .to_owned();
    // The next hub's files, written over those of the running one.
    let mut record: Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    let next_instance = "5ucce55or0".repeat(3);
    assert_ne!(record["instance"], next_instance.as_str());
    record["instance"] = next_instance.clone().into();
    std::fs::write(config.join("hub.json"), record.to_string()).unwrap();
    std::fs::write(config.join("control.secret"), "5ecre7").unwrap();

    // The running hub is asked to end through its control route, with the secret it knows.
    let auth = format!("Bearer {secret}");
    let reply = client::request(
        port,
        "POST",
        appkit_hub::guard::CONTROL_STOP_PATH,
        &[
            ("Authorization", auth.as_str()),
            ("Content-Type", "application/json"),
        ],
        "{}",
    )
    .await
    .unwrap();
    assert_eq!(reply.status, 200, "{}", reply.body);
    let deadline = Instant::now() + Duration::from_secs(30);
    while hub.child.try_wait().unwrap().is_none() {
        assert!(Instant::now() < deadline, "the hub did not end");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    let left: Value =
        serde_json::from_str(&std::fs::read_to_string(config.join("hub.json")).unwrap()).unwrap();
    assert_eq!(left["instance"], next_instance.as_str());
    assert_eq!(
        std::fs::read_to_string(config.join("control.secret")).unwrap(),
        "5ecre7"
    );
}

/// `time export <file>`: a calendar another program reads, busy titles unless the person says full; without a file and
/// without one in the settings nothing is written, and a file in the vault is refused.
#[test]
fn time_export_writes_the_entries_as_a_calendar_file() {
    let dir = temp_dir("time-export");
    let config = dir.join("config");
    std::fs::create_dir_all(&config).unwrap();
    let vault = dir.join("vault");
    std::fs::create_dir_all(vault.join("lib.nvim").join("ROADMAP").join("tasks")).unwrap();
    let days = vault.join("lib.nvim").join("TIME");
    std::fs::create_dir_all(&days).unwrap();
    let today = jiff::Zoned::now().date();
    std::fs::write(
        days.join(format!("{today}.md")),
        format!("---\ndate: {today}\n---\n\n- 09:00-10:15 work: Muster AG\n"),
    )
    .unwrap();
    let export = |args: &[&str]| {
        command(&config)
            .env("TASKS_VAULT", &vault)
            .args(["time", "export"])
            .args(args)
            .output()
            .unwrap()
    };
    let said = |out: &std::process::Output| String::from_utf8_lossy(&out.stderr).into_owned();
    let file = dir.join("work.ics");
    let name = file.to_str().unwrap();

    let out = export(&[name]);
    if said(&out).contains("not ready")
        && std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none()
    {
        eprintln!("skipped: no engine on this machine");
        return;
    }
    assert!(out.status.success(), "{}", said(&out));
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.starts_with("BEGIN:VCALENDAR\r\n"), "{text}");
    assert!(!text.contains("Muster"), "{text}");

    let out = export(&[name, "--titles=full"]);
    assert!(out.status.success(), "{}", said(&out));
    let text = std::fs::read_to_string(&file).unwrap();
    assert!(text.contains("SUMMARY:Muster AG"), "{text}");

    let out = export(&[]);
    assert_eq!(out.status.code(), Some(1));
    assert!(
        said(&out).contains("no file is set"),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    // another calendar by its word, never into the file of the first
    std::fs::write(
        vault.join("lib.nvim/ROADMAP/tasks/muster.md"),
        format!("---\ntitle: Muster GmbH\nstatus: open\ndue: {today}\n---\n"),
    )
    .unwrap();
    let out = export(&[name, "--calendar=tasks", "--titles=full"]);
    assert_eq!(out.status.code(), Some(1));
    assert!(said(&out).contains("another calendar"), "{}", said(&out));
    let tasks = dir.join("tasks.ics");
    let out = export(&["--calendar=tasks", tasks.to_str().unwrap()]);
    assert!(out.status.success(), "{}", said(&out));
    let text = std::fs::read_to_string(&tasks).unwrap();
    assert!(text.contains("BEGIN:VEVENT"), "{text}");
    assert!(!text.contains("Muster"), "{text}");
    let inside = vault.join("work.ics");
    let out = export(&[inside.to_str().unwrap()]);
    assert_eq!(out.status.code(), Some(1));
    assert!(!inside.exists());
    for bad in [
        &["--titles=all"][..],
        &[name, name],
        &["--force"],
        &[name, "--calendar=all"],
        &[name, "--calendar=work", "--calendar=tasks"],
    ] {
        assert_eq!(export(bad).status.code(), Some(2), "{bad:?}");
    }
}

/// The file name of the shell beside the hub program (`shell::shell_file`).
fn shell_name() -> String {
    tasks_hub::shell::shell_file()
}

/// Lay a program that ends at once into `bin` under the name of the shell, for a shell that is broken: `cmd.exe` with
/// nothing to read, or a script of our own (`true` lies elsewhere on macOS, and a copied system program may fail there at
/// its signature).
fn lay_a_shell_that_ends_at_once(bin: &Path) {
    let shell = bin.join(shell_name());
    #[cfg(windows)]
    {
        let cmd = PathBuf::from(std::env::var("SystemRoot").unwrap()).join("System32\\cmd.exe");
        std::fs::copy(cmd, shell).unwrap();
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::write(&shell, "#!/bin/sh\nexit 0\n").unwrap();
        std::fs::set_permissions(&shell, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
}

/// The hub installed into `bin` with a shell beside it that ends at once, and the program it installed.
fn installed_with_a_shell(config: &Path, bin: &Path) -> PathBuf {
    let out = command(config)
        .env("TASKS_DESKTOP_INSTALL_DIR", bin)
        .arg("install")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    let installed = bin.join(binary().file_name().unwrap());
    assert!(installed.is_file());
    lay_a_shell_that_ends_at_once(bin);
    installed
}

/// The hub installed beside a shell that ends at once starts anyway, opens no shell and says why in `shell.log`; the
/// settings key `page_in_browser` and the word `--no-shell` keep the shell from being asked at all.
#[test]
fn a_shell_that_ends_at_once_does_not_keep_the_hub_from_starting_and_is_one_line_in_the_log() {
    let config = temp_dir("shell-dies");
    let bin = temp_dir("shell-dies-bin");
    let _guard = Background(config.to_path_buf());
    let installed = installed_with_a_shell(&config, &bin);
    let run = |extra: &[&str]| {
        // The shell of this test is `lay_a_shell_that_ends_at_once`: nothing stays.
        let mut cmd = command_of(&installed, &config);
        cmd.env("TASKS_DESKTOP_INSTALL_DIR", &*bin)
            .env_remove("TASKS_DESKTOP_NO_SHELL")
            .env("TASKS_DESKTOP_PORT", free_port().to_string())
            .args(extra);
        cmd.output().unwrap()
    };
    let log = config.join(tasks_hub::shell::LOG_FILE);

    // `--no-shell`: the shell is not asked, nothing is logged.
    let out = run(&["start", "--no-shell"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!log.exists(), "{:?}", std::fs::read_to_string(&log));
    assert!(config.join("hub.json").is_file(), "the hub runs");
    let _ = command(&config).arg("stop").output();

    // The way back in `config.json`: the same.
    std::fs::write(config.join("config.json"), r#"{"page_in_browser": true}"#).unwrap();
    let out = run(&["start"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!log.exists(), "{:?}", std::fs::read_to_string(&log));
    let _ = command(&config).arg("stop").output();
    std::fs::remove_file(config.join("config.json")).unwrap();

    // The login's start asks the shell, which ends at once: the hub is up, one line says why.
    let out = run(&["start"]);
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(config.join("hub.json").is_file(), "the hub runs");
    let said = std::fs::read_to_string(&log).expect("a line in shell.log");
    assert!(said.contains("the page opens in the browser"), "{said}");
    assert!(said.contains("before its window stood"), "{said}");
    assert_eq!(said.lines().count(), 1, "{said}");
}

/// A hub that does not run from the installed place (a build in the repository) starts no shell, even when a file of
/// that name lies beside it.
#[test]
fn a_hub_that_is_not_the_installed_one_starts_no_shell() {
    let config = temp_dir("shell-build");
    let bin = temp_dir("shell-build-bin");
    let _guard = Background(config.to_path_buf());
    // Nothing is installed: the installed program of this run is `bin/<name>`, which does not exist.
    lay_a_shell_that_ends_at_once(&bin);
    let out = command(&config)
        .env_remove("TASKS_DESKTOP_NO_SHELL")
        .env("TASKS_DESKTOP_INSTALL_DIR", &bin)
        .env("TASKS_DESKTOP_PORT", free_port().to_string())
        .arg("start")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(!config.join(tasks_hub::shell::LOG_FILE).exists());
}

/// The SHA-256 of `shell one`, the shell of the test below.
const SHELL_ONE: &str = "d51989ee53b2c0af0437aaa08bcc13cfc4b708e1b0037abf84718dc271faa7c5";

/// `install` takes the shell beside the program only when it is the one the hub was built with; `uninstall` takes the
/// installed one away and the settings stay unless asked. The tests are built without a shell, so the file beside is a
/// foreign one here; a build with `TASKS_DESKTOP_SHELL_SHA256` set to `SHELL_ONE` runs the other half of the first step.
#[test]
fn install_takes_only_the_shell_of_its_build_and_uninstall_takes_it_away() {
    let config = temp_dir("shell-install");
    let bin = temp_dir("shell-install-bin");
    let download = temp_dir("shell-install-download");
    let _guard = Background(config.to_path_buf());
    // The program that installs is a copy in a folder of its own, with the shell beside it.
    let hub = download.join(binary().file_name().unwrap());
    std::fs::copy(binary(), &hub).unwrap();
    std::fs::write(download.join(shell_name()), b"shell one").unwrap();
    let with_env = |program: &Path, verb: &[&str]| {
        let mut cmd = command_of(program, &config);
        cmd.env("TASKS_DESKTOP_INSTALL_DIR", &*bin).args(verb);
        cmd.output().unwrap()
    };
    let out = with_env(&hub, &["install"]);
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        out.status.success(),
        "{text}{}",
        String::from_utf8_lossy(&out.stderr)
    );
    if option_env!("TASKS_DESKTOP_SHELL_SHA256") == Some(SHELL_ONE) {
        assert!(text.contains("installed the shell"), "{text}");
        assert_eq!(std::fs::read(bin.join(shell_name())).unwrap(), b"shell one");
    } else {
        assert!(text.contains("was not installed"), "{text}");
        assert!(!bin.join(shell_name()).exists());
    }

    // No shell beside the program: an installed one is left alone.
    std::fs::remove_file(download.join(shell_name())).unwrap();
    std::fs::write(bin.join(shell_name()), b"installed").unwrap();
    let out = with_env(&hub, &["install"]);
    assert!(out.status.success());
    assert_eq!(std::fs::read(bin.join(shell_name())).unwrap(), b"installed");

    // `uninstall`: the shell goes, the settings stay, the program is left as it always was.
    std::fs::write(config.join("config.json"), "{}").unwrap();
    let out = with_env(&hub, &["uninstall"]);
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    assert!(
        out.status.success(),
        "{text}{}",
        String::from_utf8_lossy(&out.stderr)
    );
    assert!(text.contains("removed the shell"), "{text}");
    assert!(!bin.join(shell_name()).exists());
    assert!(config.join("config.json").is_file());
    assert!(bin.join(binary().file_name().unwrap()).is_file());
}
