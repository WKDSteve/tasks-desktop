//! How many commits of the person the repos of the tiles have in a span of days: their times only, for the figures of
//! the page. Read with `git log` of all local branches (each commit once), by the addresses git has for the person in
//! that repo (`user.email`, and every `tasks.commitAuthor`). No message, path, name or address leaves the hub.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::status::{Silent, Status, Tool};

/// The most commits told for one repo; with more the answer says `truncated`.
pub const MAX_PER_REPO: usize = 2000;
/// The most answers kept; beyond that the memory starts anew.
const MAX_KEPT: usize = 512;
/// What every `git` of this module starts with: the config of a checkout must not make git start a program
/// (`core.fsmonitor`, a signature check), and a clone may be somebody else's.
const QUIET: [&str; 4] = [
    "-c",
    "core.fsmonitor=false",
    "-c",
    "log.showSignature=false",
];

/// The times of the commits of one repo, seconds since 1970, newest first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Times {
    pub times: Vec<i64>,
    pub truncated: bool,
}

/// What an answer was read from: the folder, the span, the tips of the branches and the addresses. Another of any of
/// them reads again.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    folder: PathBuf,
    since: String,
    until: String,
    tips: String,
    authors: Vec<String>,
}

#[derive(Default)]
pub struct Cache(std::sync::Mutex<HashMap<Key, Times>>);

/// A day `YYYY-MM-DD`: digits and dashes only, so it can stand in an argument.
#[must_use]
pub fn is_day(text: &str) -> bool {
    text.len() == 10
        && text.bytes().enumerate().all(|(i, b)| {
            if i == 4 || i == 7 {
                b == b'-'
            } else {
                b.is_ascii_digit()
            }
        })
}

async fn said(
    status: &Status,
    args: &[&str],
    folder: &Path,
) -> Result<(Option<i32>, String), &'static str> {
    let all: Vec<&str> = QUIET.iter().chain(args).copied().collect();
    match status.ask(Tool::Git, &all, folder).await {
        Ok(said) => Ok((said.code, said.stdout)),
        Err(Silent::Missing) => Err("no_git"),
        Err(Silent::Failed) => Err("failed"),
    }
}

/// The commits of the person in the repo in `folder` from the day `since` to the day `until`, both included, as git
/// reads them on this machine.
///
/// # Errors
///
/// A word of a fixed set: `no_folder`, `not_a_repo`, `no_author` (git has no address for the person there), `no_git`,
/// `failed` (too slow or too much).
pub async fn times_of(
    status: &Status,
    folder: &Path,
    since: &str,
    until: &str,
) -> Result<Times, &'static str> {
    if !folder.is_dir() {
        return Err("no_folder");
    }
    let (code, tips) = said(
        status,
        &["for-each-ref", "--format=%(objectname)", "refs/heads"],
        folder,
    )
    .await?;
    if code != Some(0) {
        return Err("not_a_repo");
    }
    let mut authors = Vec::new();
    for key in ["user.email", "tasks.commitAuthor"] {
        // Exit 1: the key is not set.
        let (_, text) = said(status, &["config", "--get-all", key], folder).await?;
        authors.extend(
            text.lines()
                .map(str::trim)
                .filter(|l| !l.is_empty())
                .map(str::to_owned),
        );
    }
    authors.sort_unstable();
    authors.dedup();
    if authors.is_empty() {
        return Err("no_author");
    }
    let key = Key {
        folder: folder.to_owned(),
        since: since.to_owned(),
        until: until.to_owned(),
        tips,
        authors,
    };
    if let Some(known) = status
        .commits
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .get(&key)
    {
        return Ok(known.clone());
    }
    let mut args: Vec<String> = [
        "log",
        "--branches",
        "--no-show-signature",
        "--fixed-strings",
        "--regexp-ignore-case",
        "--format=%ct",
    ]
    .map(str::to_owned)
    .into();
    args.push(format!("--max-count={}", MAX_PER_REPO + 1));
    args.push(format!("--since={since} 00:00:00"));
    args.push(format!("--until={until} 23:59:59"));
    args.extend(key.authors.iter().map(|a| format!("--author=<{a}>")));
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, text) = said(status, &args, folder).await?;
    // A repo without a commit has no branch and nothing to log.
    if code != Some(0) && !key.tips.is_empty() {
        return Err("failed");
    }
    let mut times: Vec<i64> = text.lines().filter_map(|l| l.trim().parse().ok()).collect();
    let truncated = times.len() > MAX_PER_REPO;
    times.truncate(MAX_PER_REPO);
    let times = Times { times, truncated };
    let mut kept = status
        .commits
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if kept.len() >= MAX_KEPT {
        kept.clear();
    }
    kept.insert(key, times.clone());
    Ok(times)
}

#[cfg(test)]
mod tests {
    use std::process::Command;
    use std::sync::Arc;

    use super::super::status::SystemTools;
    use super::*;

    fn git(folder: &Path, args: &[&str], date: &str) {
        let out = Command::new("git")
            .args([
                "-c",
                "commit.gpgsign=false",
                "-c",
                "core.hooksPath=no-hooks",
            ])
            .args(args)
            .env("GIT_AUTHOR_DATE", date)
            .env("GIT_COMMITTER_DATE", date)
            .current_dir(folder)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}: {out:?}");
    }

    fn commit(folder: &Path, email: &str, date: &str) {
        let author = format!("--author=A Person <{email}>");
        git(
            folder,
            &[
                "commit",
                "-q",
                "--allow-empty",
                "-m",
                "secret words",
                &author,
            ],
            date,
        );
    }

    fn status() -> Status {
        let path = std::env::var_os("PATH");
        Status::new(Arc::new(SystemTools::on_path(path.as_deref())))
    }

    #[tokio::test]
    async fn the_commits_of_the_person_of_every_local_branch_are_counted_once_and_read_again_on_a_new_tip(
    ) {
        if Command::new("git").arg("--version").output().is_err() {
            println!("n/a  git is not installed");
            return;
        }
        let dir = hub_testkit::scratch::Scratch::new("commit-times");
        let folder = dir.path();
        git(folder, &["init", "-q", "-b", "main"], "2026-03-01T10:00:00");
        git(
            folder,
            &["config", "user.email", "me@example.org"],
            "2026-03-01T10:00:00",
        );
        git(
            folder,
            &["config", "user.name", "Me"],
            "2026-03-01T10:00:00",
        );
        // Before the span, then one in it that both branches hold.
        commit(folder, "me@example.org", "2026-02-27T10:00:00");
        commit(folder, "me@example.org", "2026-03-02T10:00:00");
        git(folder, &["branch", "side"], "2026-03-02T10:00:00");
        commit(folder, "ME@example.org", "2026-03-03T10:00:00");
        commit(folder, "other@example.org", "2026-03-03T11:00:00");
        // An address that only contains the person's is somebody else.
        commit(folder, "not-me@example.org", "2026-03-03T12:00:00");
        git(folder, &["switch", "-q", "side"], "2026-03-04T10:00:00");
        commit(folder, "me@example.org", "2026-03-04T10:00:00");

        let status = status();
        let read = times_of(&status, folder, "2026-03-01", "2026-03-31")
            .await
            .unwrap();
        assert_eq!(read.times.len(), 3, "{read:?}");
        assert!(!read.truncated);
        // A second address of the same person, and a new tip: read anew.
        git(
            folder,
            &["config", "--add", "tasks.commitAuthor", "other@example.org"],
            "2026-03-05T10:00:00",
        );
        commit(folder, "me@example.org", "2026-03-05T10:00:00");
        let read = times_of(&status, folder, "2026-03-01", "2026-03-31")
            .await
            .unwrap();
        assert_eq!(read.times.len(), 5, "{read:?}");
    }

    #[tokio::test]
    async fn a_folder_that_is_gone_or_no_checkout_is_a_word() {
        let dir = hub_testkit::scratch::Scratch::new("commit-times-none");
        let status = status();
        let gone = dir.path().join("gone");
        assert_eq!(
            times_of(&status, &gone, "2026-03-01", "2026-03-02").await,
            Err("no_folder")
        );
        let said = times_of(&status, dir.path(), "2026-03-01", "2026-03-02").await;
        assert!(matches!(said, Err("not_a_repo" | "no_git")), "{said:?}");
    }

    #[test]
    fn a_day_is_ten_digits_and_dashes() {
        assert!(is_day("2026-03-01"));
        assert!(!is_day("2026-3-1"));
        assert!(!is_day("--all     "));
        assert!(!is_day("2026-03-01 "));
    }
}
