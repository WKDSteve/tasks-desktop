//! The calendar entries under an address of this PC, against the real engine over a copy of the fixture vault: off at
//! first, then a program that subscribes reads the entries (no title unasked), hears that nothing changed, and gets
//! what changed; a wrong address, a renewed one, one switched off and another address of this machine get nothing.

use std::net::{IpAddr, UdpSocket};
use std::sync::Arc;
use std::time::{Duration, Instant};

use appkit_core::authn::{ManualClock, Secret, CODE_BYTES, TOKEN_BYTES};
use hub_testkit::engine_home::settle;
use hub_testkit::patient;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::engine::Engine;
use tasks_hub::server::{start_with, Extras, HubStatus, Limits, ServerConfig, WatchConfig};
use tasks_hub::store::RefreshOptions;
use tasks_hub::time_feed::TimeFeed;

use crate::real_calendars::{copy_dir, engine, fixture, session};
use crate::real_time_export::{day_file, read_back, TITLE};

/// The port and the path of an address.
fn parts(address: &str) -> (u16, String) {
    let rest = address.strip_prefix("http://127.0.0.1:").expect(address);
    let (port, path) = rest.split_once('/').unwrap();
    (port.parse().unwrap(), format!("/{path}"))
}

/// Ask the address like a calendar program, again until something listens there (the listener starts beside the answer
/// that told the address).
async fn fetch(address: &str, method: &str, headers: &[(&str, &str)]) -> patient::Reply {
    let (port, path) = parts(address);
    let deadline = Instant::now() + Duration::from_secs(30);
    loop {
        match patient::request(port, method, &path, headers, "").await {
            Ok(reply) => return reply,
            Err(e) => assert!(Instant::now() < deadline, "nothing answers: {e}"),
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// An address of this machine that is not the loopback, as its routes name it (nothing is sent); none: no network.
fn other_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

#[tokio::test]
async fn a_program_reads_the_entries_at_the_address_and_nobody_without_it() {
    let dir = Scratch::new("real-time-feed");
    let vault = dir.join("vault");
    copy_dir(&fixture(), &vault);
    day_file(&vault, "10:15");
    let home = Scratch::new("real-time-feed-home");
    let Some(engine) = engine(&vault, &home, "time_export_ics").await else {
        return;
    };
    let control = Secret::generate(TOKEN_BYTES).unwrap();
    let feed = TimeFeed::new(
        dir.join("settings"),
        Arc::default(),
        Some(Arc::new(appkit_keyring::MemoryStore::new())),
    );
    let server = start_with(
        ServerConfig {
            devices: None,
            addr: "127.0.0.1:0".parse().unwrap(),
            limits: Limits {
                snapshot_max_age: None,
                ..Limits::default()
            },
            clock: Arc::new(ManualClock::new()),
            pairing_ttl: Duration::from_secs(60),
            control_secret: control.clone(),
            instance: Secret::generate(CODE_BYTES).unwrap(),
            status: HubStatus {
                engine_ready: true,
                problem: None,
                capabilities: vec!["time_export_ics".to_owned()],
            },
            engine: Some(Arc::clone(&engine) as Arc<dyn Engine>),
            policy: Arc::new(AreaPolicy::default()),
            usage: None,
            ui: tasks_hub::ui::UiFiles::none(),
            watch: Some(WatchConfig {
                vault: vault.clone(),
                refresh: RefreshOptions::default(),
            }),
        },
        Extras {
            time_feed: Some(Arc::new(feed)),
            ..Extras::default()
        },
    )
    .await
    .unwrap();
    let port = server.addr().port();
    let origin = format!("http://127.0.0.1:{port}");
    let auth = session(port, &control).await;
    let ask = |method: &'static str, body: Value| {
        let (auth, origin) = (auth.clone(), origin.clone());
        async move {
            let body = if method == "GET" {
                String::new()
            } else {
                body.to_string()
            };
            let reply = patient::request(
                port,
                method,
                "/api/tasks/time_feed",
                &[
                    ("Authorization", &auth),
                    ("Origin", &origin),
                    ("Content-Type", "application/json"),
                ],
                &body,
            )
            .await
            .unwrap();
            let doc: Value = serde_json::from_str(&reply.body).unwrap();
            (reply.status, doc)
        }
    };

    // off until the person says so
    let (status, doc) = ask("GET", Value::Null).await;
    assert_eq!((status, &doc["feed"]), (200, &Value::Null), "{doc}");
    let (status, doc) = ask("POST", json!({ "address": true })).await;
    assert_eq!(status, 409, "{doc}");

    let (status, doc) = ask("POST", json!({ "on": {} })).await;
    assert_eq!(status, 200, "{doc}");
    assert_eq!(doc["feed"]["titles"], "busy", "{doc}");
    let address = doc["address"].as_str().unwrap().to_owned();
    let (_, doc) = ask("GET", Value::Null).await;
    assert_eq!(doc["address"], Value::Null, "{doc}");

    // the calendar, read by the reader of the engine
    let reply = fetch(&address, "GET", &[]).await;
    assert_eq!(reply.status, 200);
    let text = reply.body.clone();
    assert!(!text.contains("Quartalsabschluss"), "{text}");
    let back = read_back(engine.as_ref(), &text).await;
    assert_eq!(back.len(), 1, "{back:?}");
    assert_eq!(
        (&back[0]["start"], &back[0]["end"]),
        (&json!("09:00"), &json!("10:15"))
    );
    let header = |name: &str| reply.header(name).unwrap_or_default().to_owned();
    assert_eq!(header("content-type"), "text/calendar; charset=utf-8");
    let (etag, modified) = (header("etag"), header("last-modified"));

    // nothing changed: by the tag and by the time; and only the head
    let same = fetch(&address, "GET", &[("If-None-Match", &etag)]).await;
    assert_eq!((same.status, same.body.as_str()), (304, ""));
    let same = fetch(&address, "GET", &[("If-Modified-Since", &modified)]).await;
    assert_eq!(same.status, 304);
    let head = fetch(&address, "HEAD", &[]).await;
    assert_eq!((head.status, head.body.as_str()), (200, ""));
    assert_eq!(fetch(&address, "POST", &[]).await.status, 405);
    let (_, doc) = ask("GET", Value::Null).await;
    assert!(doc["asked"].is_string(), "{doc}");
    assert_eq!(doc["error"], Value::Null, "{doc}");

    // an entry changed: the watcher counts it, the next look gets it
    day_file(&vault, "11:45");
    let deadline = Instant::now() + Duration::from_secs(30);
    let text = loop {
        let reply = fetch(&address, "GET", &[("If-None-Match", &etag)]).await;
        if reply.status == 200 {
            break reply.body;
        }
        assert!(Instant::now() < deadline, "the change did not arrive");
        // under the 60 answers a minute
        tokio::time::sleep(Duration::from_millis(700)).await;
    };
    let back = read_back(engine.as_ref(), &text).await;
    assert_eq!(back[0]["end"], "11:45");

    // without the address: the same 404 for a wrong token, another path and a page of another site
    let (_, path) = parts(&address);
    let base = address.strip_suffix(&path).unwrap();
    let wrong = format!("{base}/feed/{}.ics", "0".repeat(64));
    for (other, headers) in [
        (wrong.as_str(), vec![]),
        (&format!("{base}/"), vec![]),
        (&address, vec![("Origin", "http://example.org")]),
        (&address, vec![("Sec-Fetch-Site", "cross-site")]),
    ] {
        let reply = fetch(other, "GET", &headers).await;
        assert_eq!((reply.status, reply.body.as_str()), (404, ""), "{other}");
    }
    // and not from the network: only the loopback listens
    if let Some(ip) = other_address() {
        let (feed_port, _) = parts(&address);
        let came = tokio::time::timeout(
            Duration::from_secs(3),
            tokio::net::TcpStream::connect((ip, feed_port)),
        )
        .await;
        assert!(!matches!(came, Ok(Ok(_))), "{ip} answers");
    }

    // a new address, with the titles: the old one is dead
    let (_, doc) = ask("POST", json!({ "on": { "titles": "full" } })).await;
    assert_eq!(
        doc["address"],
        address.as_str(),
        "a setting keeps the address"
    );
    let (_, doc) = ask("POST", json!({ "renew": true })).await;
    let new = doc["address"].as_str().unwrap().to_owned();
    assert_ne!(new, address);
    let reply = fetch(&new, "GET", &[]).await;
    assert_eq!(reply.status, 200);
    assert!(reply.body.contains(TITLE), "{}", reply.body);
    assert_eq!(fetch(&address, "GET", &[]).await.status, 404);

    // guessing is slowed down, and does not use up the answers of the program that subscribed
    let mut slowed = false;
    for _ in 0..70 {
        let status = fetch(&address, "GET", &[]).await.status;
        slowed |= status == 429;
        assert!(slowed || status == 404, "{status}");
    }
    assert!(slowed, "wrong addresses are answered without end");
    assert_eq!(fetch(&new, "GET", &[]).await.status, 200);

    // off: nothing listens there any more
    let (status, doc) = ask("POST", json!({ "off": true })).await;
    assert_eq!((status, &doc["feed"]), (200, &Value::Null), "{doc}");
    let (feed_port, path) = parts(&new);
    let deadline = Instant::now() + Duration::from_secs(10);
    while patient::request(feed_port, "GET", &path, &[], "")
        .await
        .is_ok()
    {
        assert!(Instant::now() < deadline, "it still answers");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    drop(server);
    settle(&engine).await;
}
