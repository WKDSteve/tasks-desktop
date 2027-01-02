//! A vault from a repository of GitHub, without GitHub: `gh` is a program of the tests, the repositories are folders of
//! the test and `git` is the one of this machine. No network, no account, no dialog.

use std::path::{Path, PathBuf};

use appkit_hub::github::Github;
use appkit_hub::setup::InstallOffer;
use hub_testkit::scratch::Scratch;
use serde_json::{json, Value};

use crate::first_start::{call, calls, dialogs, post, refuse_the_next_vault, rig_with, Rig};
use crate::vault_sync::{commit_all, git, git_program, settle};

/// What a login could look like; the fake `gh` says it where the real one never should.
const SECRET: &str = "gho_madeUpForThisTest0123456789";

/// The fake `gh` with these answers, in a folder of its own.
fn gh(dir: &Path, answers: &Value) -> PathBuf {
    std::fs::create_dir_all(dir).unwrap();
    let file = dir.join(format!("gh{}", std::env::consts::EXE_SUFFIX));
    std::fs::copy(env!("CARGO_BIN_EXE_fake-gh"), &file).unwrap();
    std::fs::write(dir.join("answers.json"), answers.to_string()).unwrap();
    file
}

/// The repository `me/<name>` below `hub`, with one file.
fn repository(hub: &Path, name: &str, file: &str) {
    let work = hub.join("work").join(name);
    let at = work.join(file);
    std::fs::create_dir_all(at.parent().unwrap()).unwrap();
    std::fs::write(at, "---\ntitle: First\n---\n").unwrap();
    git(&work, &["init", "--quiet", "--initial-branch=main"]);
    settle(&work);
    commit_all(&work, "first");
    std::fs::create_dir_all(hub.join("me")).unwrap();
    let bare = hub.join("me").join(format!("{name}.git"));
    git(
        &work,
        &["clone", "--quiet", "--bare", ".", &bare.to_string_lossy()],
    );
}

/// `me/notes` is a vault, `me/code` is none.
fn hub_of_repositories(base: &Path) -> PathBuf {
    let hub = base.join("github");
    repository(&hub, "notes", "alpha/ROADMAP/tasks/first.md");
    repository(&hub, "code", "docs/ROADMAP/readme.md");
    hub
}

fn github(base: &Path) -> Github {
    Github::with_programs(None, Some(git_program()), &hub_of_repositories(base))
}

async fn route(r: &Rig, name: &str, body: &Value) -> (u16, Value) {
    post(r, &format!("/api/tasks/{name}"), &body.to_string()).await
}

/// Start a choice and ask for its end, as the page does.
async fn choose(r: &Rig, repo: &str, step: &str) -> Value {
    let (status, doc) = route(r, "github_choose", &json!({ "repo": repo, "step": step })).await;
    assert_eq!(status, 200, "{doc}");
    let job = doc["job"].as_str().expect("a name to ask by").to_owned();
    loop {
        let (status, doc) = route(r, "github_job", &json!({ "job": job })).await;
        assert_eq!(status, 200, "{doc}");
        if doc["state"] != "working" {
            return doc;
        }
    }
}

fn names(dir: &Path) -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir(dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

#[tokio::test]
async fn the_account_is_told_and_the_login_of_gh_never_is() {
    let base = Scratch::new("github-account");
    let list = "user/repos?per_page=100&sort=pushed&page=1";
    let good = json!({
        "user": { "stdout": { "login": "me" }, "stderr": SECRET },
        list: { "stderr": SECRET, "stdout": [
            { "name": "me/notes", "private": true, "description": null, "pushed_at": "2026-01-02T03:04:05Z" }
        ] },
    });
    let signed_out = json!({
        "user": { "code": 4, "stderr": format!("run: gh auth login ({SECRET})") }
    });
    let other_shape = json!({ "user": { "stdout": { "token": SECRET } } });
    for (name, answers, expected) in [
        ("good", good, Value::Null),
        ("signed-out", signed_out, json!("signed_out")),
        ("shape", other_shape, json!("failed")),
    ] {
        let at = base.join(name);
        let github = Github::with_programs(Some(gh(&at, &answers)), None, &at);
        let r = rig_with(
            &format!("github-{name}"),
            None,
            None,
            InstallOffer::Installed,
            Some(github),
            None,
        )
        .await;
        let (status, doc) = route(&r, "github_account", &json!({})).await;
        assert_eq!(status, 200, "{doc}");
        assert_eq!(doc["problem"], expected, "{name}: {doc}");
        assert!(!doc.to_string().contains(SECRET), "{name}: {doc}");
        if name == "good" {
            assert_eq!(doc["login"], "me");
            assert_eq!(doc["repos"][0]["name"], "me/notes");
            assert_eq!(doc["repos"][0]["private"], true);
            assert_eq!(doc["more"], false);
        }
        // `gh` is asked for answers of GitHub, never for its login.
        let asked = std::fs::read_to_string(at.join("calls.txt")).unwrap();
        for line in asked.lines() {
            assert!(
                line.starts_with("api --hostname github.com --method GET user"),
                "{name}: {line}"
            );
        }
    }
}

#[tokio::test]
async fn a_hub_without_gh_says_so_and_every_route_wants_the_session_and_a_plain_body() {
    let r = rig_with(
        "github-none",
        None,
        None,
        InstallOffer::Installed,
        None,
        None,
    )
    .await;
    let choice = json!({ "repo": "me/notes", "step": "choose" });
    for (name, body) in [
        ("github_account", json!({})),
        ("github_choose", choice),
        ("github_job", json!({ "job": "0" })),
        ("github_sign_in", json!({ "step": "start" })),
        ("github_sign_in", json!({ "step": "wait", "job": "0" })),
    ] {
        assert_eq!(route(&r, name, &body).await.1["problem"], "no_gh", "{name}");
    }
    assert_eq!(
        route(&r, "github_stop", &json!({ "job": "0" })).await.0,
        200
    );
    for name in [
        "github_account",
        "github_choose",
        "github_job",
        "github_stop",
        "github_sign_in",
    ] {
        let at = format!("/api/tasks/{name}");
        assert_eq!(call(&r, "POST", &at, "{}", false).await.0, 401, "{name}");
        // The page names no folder, and nothing else that is not asked for.
        let (status, _) = post(&r, &at, r#"{"path":"/etc"}"#).await;
        assert_eq!(status, 400, "{name}");
    }
    for body in [
        json!({ "repo": "https://example.com/me/notes", "step": "choose" }),
        json!({ "repo": "--upload-pack=x/y", "step": "choose" }),
        json!({ "repo": "me/notes", "step": "overwrite" }),
        json!({ "repo": "me/notes" }),
    ] {
        assert_eq!(route(&r, "github_choose", &body).await.0, 400, "{body}");
    }
    for body in [
        json!({}),
        json!({ "step": "login" }),
        json!({ "step": "wait" }),
        json!({ "step": "start", "hostname": "example.com" }),
    ] {
        assert_eq!(route(&r, "github_sign_in", &body).await.0, 400, "{body}");
    }
    assert!(dialogs(&r).is_empty());
}

#[tokio::test]
async fn a_sign_in_tells_the_code_and_the_login_of_gh_never_is() {
    let at = Scratch::new("github-sign-in");
    let answers = json!({ "login": {
        "stderr": format!("! First copy your one-time code: 1A2B-3C4D\n{SECRET}"),
        "stdout": { "token": SECRET },
    } });
    let github = Github::with_programs(Some(gh(at.path(), &answers)), None, at.path());
    let r = rig_with(
        "github-sign-in",
        None,
        None,
        InstallOffer::Installed,
        Some(github),
        None,
    )
    .await;
    let (status, doc) = route(&r, "github_sign_in", &json!({ "step": "start" })).await;
    assert_eq!(status, 200, "{doc}");
    let job = doc["job"].as_str().expect("a name to ask by").to_owned();
    assert_eq!(doc, json!({ "job": job, "code": "1A2B-3C4D" }));
    let (_, doc) = route(&r, "github_sign_in", &json!({ "step": "wait", "job": job })).await;
    assert_eq!(doc, json!({ "state": "done" }));
    let asked = std::fs::read_to_string(at.path().join("calls.txt")).unwrap();
    assert_eq!(
        asked.trim_end(),
        "auth login --web --hostname github.com --git-protocol https --skip-ssh-key"
    );
    let (_, doc) = route(&r, "github_sign_in", &json!({ "step": "stop", "job": "0" })).await;
    assert_eq!(doc, json!({ "ok": true }));
}

#[tokio::test]
async fn the_first_start_clones_a_vault_beside_what_is_there_and_keeps_it() {
    let base = Scratch::new("github-first");
    let r = rig_with(
        "github-first",
        Some("no_vault"),
        None,
        InstallOffer::Installed,
        Some(github(base.path())),
        None,
    )
    .await;
    std::fs::write(r.folder.join("mine.txt"), "x").unwrap();
    // A repository that is no vault leaves nothing behind.
    let doc = choose(&r, "me/code", "choose").await;
    assert_eq!(
        doc,
        json!({ "state": "failed", "problem": "refused", "reason": "no_vault" })
    );
    assert_eq!(names(&r.folder), ["mine.txt"]);
    assert!(calls(&r).is_empty());

    // The answer names no path.
    let doc = choose(&r, "me/notes", "choose").await;
    assert_eq!(doc, json!({ "state": "done" }));
    assert_eq!(names(&r.folder), ["mine.txt", "notes"]);
    let clone = r.folder.join("notes");
    assert!(clone.join("alpha/ROADMAP/tasks/first.md").is_file());
    assert_eq!(calls(&r), [format!("vault {}", clone.display())]);
    assert_eq!(dialogs(&r), ["pick", "pick"]);
}

#[tokio::test]
async fn a_vault_the_hub_does_not_open_is_said_and_the_clone_stays() {
    let base = Scratch::new("github-refused");
    let r = rig_with(
        "github-refused",
        Some("no_vault"),
        None,
        InstallOffer::Installed,
        Some(github(base.path())),
        None,
    )
    .await;
    refuse_the_next_vault(&r);
    let doc = choose(&r, "me/notes", "choose").await;
    assert_eq!(doc["reason"], "not_opened", "{doc}");
    assert_eq!(names(&r.folder), ["notes"]);
}

#[tokio::test]
async fn a_hub_with_a_vault_hands_the_folder_to_the_page_and_changes_nothing() {
    let base = Scratch::new("github-add");
    let github = github(base.path());
    // A checkout of the repository among those of this machine.
    let repos = base.join("repos");
    std::fs::create_dir(&repos).unwrap();
    git(&repos, &["init", "--quiet", "mine"]);
    git(
        &repos.join("mine"),
        &["remote", "add", "origin", "https://github.com/me/notes.git"],
    );
    let r = rig_with(
        "github-add",
        None,
        None,
        InstallOffer::Installed,
        Some(github),
        Some(repos.clone()),
    )
    .await;
    // It is proposed, and taken only when it is a vault.
    let doc = choose(&r, "me/notes", "choose").await;
    assert_eq!(doc, json!({ "state": "existing", "where": "repos/mine" }));
    assert!(dialogs(&r).is_empty());
    let doc = choose(&r, "me/notes", "existing").await;
    assert_eq!(doc["reason"], "no_vault", "{doc}");
    std::fs::create_dir_all(repos.join("mine/alpha/ROADMAP/tasks")).unwrap();
    let doc = choose(&r, "me/notes", "existing").await;
    assert_eq!(
        doc["path"],
        repos.join("mine").to_string_lossy().as_ref(),
        "{doc}"
    );
    // Or a new clone beside it.
    let doc = choose(&r, "me/notes", "clone").await;
    assert_eq!(doc["state"], "done", "{doc}");
    assert_eq!(
        doc["path"],
        r.folder.join("notes").to_string_lossy().as_ref()
    );
    assert!(calls(&r).is_empty());
}

#[tokio::test]
async fn a_closed_dialog_ends_the_choice_and_a_stopped_one_is_gone() {
    let base = Scratch::new("github-closed");
    let r = rig_with(
        "github-closed",
        Some("no_vault"),
        Some(""),
        InstallOffer::Installed,
        Some(github(base.path())),
        None,
    )
    .await;
    assert_eq!(
        choose(&r, "me/notes", "choose").await,
        json!({ "state": "cancelled" })
    );
    let started = json!({ "repo": "me/notes", "step": "choose" });
    let (_, doc) = route(&r, "github_choose", &started).await;
    let job = json!({ "job": doc["job"] });
    assert_eq!(route(&r, "github_stop", &job).await.0, 200);
    assert_eq!(
        route(&r, "github_job", &job).await.1["problem"],
        "failed",
        "nobody can ask for it any more"
    );
    assert!(calls(&r).is_empty());
}
