//! A calendar link end to end: the real `tasks-hub` binary, the real engine and a stub server of the test on this
//! machine (never a real address). The link goes in over the routes of the page, its events come out through the
//! engine, a second read sends the tag back and takes the `304`, a failing server leaves the events read before, and
//! the address is in no answer, no log and no file of the hub.

use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use rustls_pki_types::pem::PemObject;
use rustls_pki_types::{CertificateDer, PrivateKeyDer};
use serde_json::{json, Value};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const SECRET: &str = "s3cretpart";
const SERIES: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\nBEGIN:VEVENT\r\nUID:standup@test\r\nSUMMARY:Standup\r\nDTSTART:20260302T080000Z\r\nDTEND:20260302T083000Z\r\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

fn manifest() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
}

fn copy_dir(from: &Path, to: &Path) {
    std::fs::create_dir_all(to).unwrap();
    for entry in std::fs::read_dir(from).unwrap() {
        let entry = entry.unwrap();
        let target = to.join(entry.file_name());
        if entry.file_type().unwrap().is_dir() {
            copy_dir(&entry.path(), &target);
        } else {
            std::fs::copy(entry.path(), target).unwrap();
        }
    }
}

/// Every file below `root`.
fn files(root: &Path, found: &mut Vec<PathBuf>) {
    for entry in std::fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.is_dir() {
            files(&path, found);
        } else {
            found.push(path);
        }
    }
}

/// An HTTPS server on 127.0.0.1 with the test certificate (for `localhost`): each connection gets the next of
/// `answers`; the head of every request is kept.
async fn stub(answers: Vec<String>) -> (u16, Arc<Mutex<Vec<String>>>) {
    let certs: Vec<CertificateDer<'static>> =
        CertificateDer::pem_slice_iter(include_bytes!("fixtures/smtp-tls/server.pem"))
            .collect::<Result<_, _>>()
            .unwrap();
    let key =
        PrivateKeyDer::from_pem_slice(include_bytes!("fixtures/smtp-tls/server.key")).unwrap();
    let config = tokio_rustls::rustls::ServerConfig::builder_with_provider(Arc::new(
        tokio_rustls::rustls::crypto::ring::default_provider(),
    ))
    .with_safe_default_protocol_versions()
    .unwrap()
    .with_no_client_auth()
    .with_single_cert(certs, key)
    .unwrap();
    let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let seen = Arc::new(Mutex::new(Vec::new()));
    let record = Arc::clone(&seen);
    tokio::spawn(async move {
        for answer in answers {
            let (tcp, _) = listener.accept().await.unwrap();
            let mut tls = acceptor.accept(tcp).await.unwrap();
            let mut asked = Vec::new();
            let mut buf = [0_u8; 4096];
            while !asked.windows(4).any(|w| w == b"\r\n\r\n") {
                match tls.read(&mut buf).await {
                    Ok(n) if n > 0 => asked.extend_from_slice(&buf[..n]),
                    _ => break,
                }
            }
            record
                .lock()
                .unwrap()
                .push(String::from_utf8_lossy(&asked).to_ascii_lowercase());
            let _ = tls.write_all(answer.as_bytes()).await;
            let _ = tls.shutdown().await;
        }
    });
    (port, seen)
}

fn answer(status: &str, headers: &str, body: &str) -> String {
    format!(
        "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )
}

struct Hub(Child);

impl Drop for Hub {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}

fn command(config: &Path, vault: &Path) -> Command {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_tasks-hub"));
    cmd.env("TASKS_DESKTOP_CONFIG_DIR", config)
        .env("TASKS_VAULT", vault)
        .env("TASKS_EXTRA_AREAS", "ALL,nvim-config")
        .env("TASKS_DESKTOP_NO_LOGIN_SYNC", "1")
        // debug builds only: the link stays in memory, never in the keyring of this machine
        .env("TASKS_DESKTOP_TEST_KEYRING", "memory")
        .env(
            "TASKS_DESKTOP_TEST_CALENDAR_ROOT",
            manifest().join("tests/fixtures/smtp-tls/ca.pem"),
        )
        .env_remove("TASKS_DESKTOP_PORT")
        .env_remove("TASKS_DESKTOP_TAILNET");
    cmd
}

#[tokio::test]
async fn a_link_is_fetched_from_a_stub_and_its_events_reach_the_page() {
    let dir = Scratch::new("calendar-link");
    let config = dir.join("config");
    std::fs::create_dir_all(&config).unwrap();
    let vault = dir.join("vault");
    copy_dir(&manifest().join("../../e2e/fixture/vault"), &vault);
    let mut before = Vec::new();
    files(&vault, &mut before);

    let (there, seen) = stub(vec![
        answer("200 OK", "ETag: \"v1\"\r\n", SERIES),
        answer("304 Not Modified", "", ""),
        answer("500 Internal Server Error", "", ""),
    ])
    .await;

    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let log = dir.join("hub.out");
    let out = std::fs::File::create(&log).unwrap();
    let hub = Hub(command(&config, &vault)
        .args(["serve", "--port", &port.to_string()])
        .stdout(Stdio::from(out.try_clone().unwrap()))
        .stderr(Stdio::from(out))
        .spawn()
        .expect("tasks-hub starts"));
    let deadline = Instant::now() + Duration::from_secs(60);
    while !config.join("hub.json").exists() {
        assert!(Instant::now() < deadline, "the hub never wrote hub.json");
        std::thread::sleep(Duration::from_millis(50));
    }

    let hello = patient::request(port, "GET", "/api/tasks/hello", &[], "")
        .await
        .unwrap();
    let hello: Value = serde_json::from_str(&hello.body).unwrap();
    if hello["engine"]["ready"] != true {
        assert!(
            std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
            "the engine is required but not usable: {hello}"
        );
        eprintln!("skipped: no engine");
        return;
    }

    let link = command(&config, &vault).arg("link").output().unwrap();
    assert!(link.status.success(), "{link:?}");
    let link = String::from_utf8(link.stdout).unwrap();
    let code = link.trim().split_once("#pair=").expect("a pairing link").1;
    let origin = format!("http://127.0.0.1:{port}");
    let exchanged = patient::request(
        port,
        "POST",
        "/auth/exchange",
        &[("Content-Type", "application/json"), ("Origin", &origin)],
        &format!(r#"{{"code":"{code}"}}"#),
    )
    .await
    .unwrap();
    let token = serde_json::from_str::<Value>(&exchanged.body).unwrap()["token"]
        .as_str()
        .unwrap()
        .to_owned();
    let auth = format!("Bearer {token}");
    let ask = |method: &'static str, path: String, body: String| {
        let (auth, origin) = (auth.clone(), origin.clone());
        async move {
            let reply = patient::request(
                port,
                method,
                &path,
                &[
                    ("Authorization", &auth),
                    ("Origin", &origin),
                    ("Content-Type", "application/json"),
                ],
                &body,
            )
            .await
            .unwrap();
            assert!(!reply.body.contains(SECRET), "{}", reply.body);
            let doc: Value = serde_json::from_str(&reply.body).unwrap();
            assert_eq!(reply.status, 200, "{doc}");
            doc
        }
    };

    let address = format!("https://localhost:{there}/{SECRET}/calendar.ics");
    let added = json!({ "name": "Work", "link": address }).to_string();
    ask("POST", "/api/tasks/calendars".into(), added).await;

    let events = "/api/tasks/calendar_events?from=2026-03-01&to=2026-03-31&tz=Europe%2FBerlin";
    let days = |doc: &Value| -> Vec<String> {
        doc["sources"][0]["blocks"]["entries"]
            .as_array()
            .unwrap_or_else(|| panic!("no entries: {doc}"))
            .iter()
            .map(|e| e["date"].as_str().unwrap().to_owned())
            .collect()
    };
    let march = ["2026-03-02", "2026-03-09", "2026-03-16"];

    let first = ask("GET", events.into(), String::new()).await;
    assert_eq!(first["sources"][0]["ok"], true, "{first}");
    assert_eq!(days(&first), march);
    assert_eq!(
        first["sources"][0]["blocks"]["entries"][0]["start"],
        "09:00"
    );

    let again = ask("GET", format!("{events}&refresh=1"), String::new()).await;
    assert_eq!(again["sources"][0]["ok"], true, "{again}");
    assert_eq!(days(&again), march);
    assert!(seen.lock().unwrap()[1].contains("if-none-match: \"v1\""));

    let broken = ask("GET", format!("{events}&refresh=1"), String::new()).await;
    let row = &broken["sources"][0];
    assert_eq!(row["ok"], false, "{broken}");
    assert!(row["error"].as_str().unwrap().contains("500"), "{broken}");
    assert!(row["read_at"].is_string(), "{broken}");
    assert_eq!(days(&broken), march);
    assert_eq!(seen.lock().unwrap().len(), 3);

    drop(hub);
    let mut kept = vec![log];
    files(&config, &mut kept);
    files(&vault, &mut kept);
    for file in kept {
        let bytes = std::fs::read(&file).unwrap();
        assert!(
            !String::from_utf8_lossy(&bytes).contains(SECRET),
            "the address is in {}",
            file.display()
        );
    }
    let mut after = Vec::new();
    files(&vault, &mut after);
    before.sort();
    after.sort();
    assert!(
        !after.iter().any(|p| p
            .parent()
            .and_then(Path::file_name)
            .is_some_and(|n| n == "TIME")
            && !before.contains(p)),
        "an overlay writes no day file into the vault"
    );
}
