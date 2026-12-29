//! The mirror: a repository of its own that holds what a paired phone is given (`server::device_cut::phone_export`),
//! so that a phone reads the tasks while this PC is off. `tasks-hub phone mirror` writes it.
//!
//! Three folders share the repository: `export/` is the hub's, `inbox/` holds the wishes the phones put there, and
//! `results/` the answers to them. This module writes `export/` and the manifest, and nothing else.
//!
//! # How a commit is made
//!
//! In a bare repository, from the newest commit of the server and with an index of its own: only the two files of the
//! hub are set in it, everything else is taken as the server has it. There is no working copy that could be old, so
//! nothing a phone added is ever touched. When the server refuses the push because a phone was faster, the commit is
//! made again upon its new one.
//!
//! # An area that is not released any more
//!
//! A further commit would leave the area in the history, where whoever has the token reads it. So the branch then
//! starts anew: one commit without a parent, with `inbox/` and `results/` as the server has them at that moment
//! (`--force-with-lease`: a wish that arrives in between is taken along by the next try, never lost). What the server
//! keeps of the old commits is out of reach from here; [`Outcome::Fresh`] says so to the person.
//!
//! # What is refused
//!
//! A repository that holds something else than a mirror (the vault itself, a project), an address with a login in it,
//! and a document that names an area which is not `public` or `internal`: all before anything is sent.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::vault_sync::{run_git, Said};

/// The kind of the manifest, which also marks the repository as a mirror.
pub const KIND: &str = "tasks.mirror";
const MANIFEST: &str = "mirror.json";
const EXPORT: &str = "export/tasks.json";
/// The folders of the phones, taken along when the branch starts anew.
const KEPT: [&str; 2] = ["inbox", "results"];
const BRANCH: &str = "refs/heads/main";
/// The commit of the server as it was fetched last.
const SEEN: &str = "refs/mirror/seen";
/// How often a push is tried that a phone was faster than.
const TRIES: usize = 5;
const LOCAL: Duration = Duration::from_secs(60);
const NETWORK: Duration = Duration::from_secs(120);

/// `mirror` of `config.json`.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MirrorSettings {
    /// The folder on this device the hub keeps its bare copy of the repository in; made when it is not there.
    pub dir: PathBuf,
    /// The address of the repository: `https://`, `ssh://`, `git@host:path`, or a folder. Never with a login in it.
    pub remote: String,
}

/// What a run came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The server has this already.
    Same,
    /// One commit more.
    Written,
    /// The branch began anew, since these areas are not released any more.
    Fresh(Vec<String>),
}

/// Is `remote` an address git may be given: none that starts a program (`ext::`), none that is an option, none with a
/// login, which would be kept in the clear.
fn checked_remote(remote: &str) -> Result<(), String> {
    if remote.is_empty() || remote.starts_with('-') || remote.chars().any(char::is_control) {
        return Err("mirror.remote is no address of a repository".to_owned());
    }
    if let Some(rest) = remote.strip_prefix("https://") {
        let host = rest.split('/').next().unwrap_or("");
        return if host.contains('@') {
            Err(
                "mirror.remote holds a login: leave it out, git asks its credential helper"
                    .to_owned(),
            )
        } else {
            Ok(())
        };
    }
    let known = remote.starts_with("ssh://")
        || (remote.starts_with("git@") && !remote.contains("::"))
        || Path::new(remote).is_absolute();
    if known {
        Ok(())
    } else {
        Err("mirror.remote must be https://, ssh://, git@host:path or a folder".to_owned())
    }
}

/// The areas `document` holds, each of a class that may leave the hub.
fn released_areas(document: &Value) -> Result<BTreeSet<String>, String> {
    let unfit =
        || "the export holds an area that is not public or internal: nothing sent".to_owned();
    if document["classes_asked"] != json!(true) {
        return Err(unfit());
    }
    let named = document["areas"]
        .as_array()
        .ok_or_else(unfit)?
        .iter()
        .map(
            |area| match (area["name"].as_str(), area["data_class"].as_str()) {
                (Some(name), Some("public" | "internal")) => Ok(name.to_owned()),
                _ => Err(unfit()),
            },
        )
        .collect::<Result<BTreeSet<_>, _>>()?;
    let of_tasks = document["snapshot"]["tasks"]
        .as_array()
        .into_iter()
        .flatten();
    if of_tasks
        .filter_map(|task| task["area"].as_str())
        .any(|area| !named.contains(area))
    {
        return Err(unfit());
    }
    Ok(named)
}

/// The document without what changes from run to run although no task did.
fn essence(document: &Value) -> Value {
    let mut out = document.clone();
    let drop = |value: &mut Value, keys: &[&str]| {
        if let Some(map) = value.as_object_mut() {
            for key in keys {
                map.remove(*key);
            }
        }
    };
    drop(&mut out, &["exported_at"]);
    for part in ["snapshot", "next"] {
        drop(&mut out[part], &["generated_at", "digest", "rev"]);
    }
    out
}

/// The repository of the mirror on this device, and the git that works in it.
pub struct Mirror<'a> {
    git: PathBuf,
    settings: &'a MirrorSettings,
}

impl<'a> Mirror<'a> {
    /// # Errors
    ///
    /// The settings name no repository, or a folder that is not absolute.
    pub fn new(git: PathBuf, settings: &'a MirrorSettings) -> Result<Self, String> {
        checked_remote(&settings.remote)?;
        if !settings.dir.is_absolute() {
            return Err("mirror.dir must be an absolute path".to_owned());
        }
        Ok(Self { git, settings })
    }

    async fn ask(
        &self,
        what: &str,
        args: &[&str],
        stdin: Vec<u8>,
        more: &[(&str, &str)],
        time: Duration,
    ) -> Result<Said, String> {
        // Bare, and said so: a git told not to look for bare repositories by itself still finds this one.
        let mut all = vec!["--git-dir=."];
        all.extend(args);
        let dir = &self.settings.dir;
        run_git(
            &self.git,
            "tasks-hub mirror (git)",
            dir,
            &all,
            time,
            stdin,
            more,
        )
        .await
        .map_err(|_| format!("git gave no answer: {what}"))
    }

    /// The first line of a git that must end well.
    async fn line(
        &self,
        what: &str,
        args: &[&str],
        stdin: Vec<u8>,
        more: &[(&str, &str)],
    ) -> Result<String, String> {
        self.ask(what, args, stdin, more, LOCAL)
            .await?
            .line()
            .ok_or_else(|| format!("git failed: {what}"))
    }

    /// The bare repository, made when there is none. A folder with anything else in it is left alone.
    async fn prepare(&self) -> Result<(), String> {
        let dir = &self.settings.dir;
        let mark = dir.join("tasks-hub-mirror");
        if mark.is_file() {
            return Ok(());
        }
        std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
        let empty = std::fs::read_dir(dir)
            .map_err(|e| format!("{}: {e}", dir.display()))?
            .next()
            .is_none();
        if !empty {
            return Err(format!(
                "{} holds something else: nothing done",
                dir.display()
            ));
        }
        let args = ["init", "--bare", "--quiet", "."];
        let made = run_git(
            &self.git,
            "tasks-hub mirror (git)",
            dir,
            &args,
            LOCAL,
            Vec::new(),
            &[],
        )
        .await;
        if !made.is_ok_and(|said| said.ok()) {
            return Err("git failed: making the repository of the mirror".to_owned());
        }
        std::fs::write(
            &mark,
            "The mirror of tasks-hub. Safe to delete: it is fetched again.\n",
        )
        .map_err(|e| format!("{}: {e}", mark.display()))
    }

    /// The newest commit of the server; `None`: the repository is empty.
    async fn tip(&self) -> Result<Option<String>, String> {
        let what = "asking the server of the mirror";
        let remote = self.settings.remote.as_str();
        let heads = self
            .ask(
                what,
                &["ls-remote", "--heads", "--", remote],
                Vec::new(),
                &[],
                NETWORK,
            )
            .await?;
        if !heads.ok() {
            return Err("the server of the mirror was not reached, or it refused".to_owned());
        }
        let heads = String::from_utf8_lossy(&heads.stdout).into_owned();
        if !heads
            .lines()
            .any(|line| line.ends_with(&format!("\t{BRANCH}")))
        {
            return if heads.trim().is_empty() {
                Ok(None)
            } else {
                Err(
                    "the repository has branches but no main: it is no mirror, nothing sent"
                        .to_owned(),
                )
            };
        }
        let spec = format!("+{BRANCH}:{SEEN}");
        let args = [
            "fetch",
            "--quiet",
            "--no-tags",
            "--no-write-fetch-head",
            "--",
            remote,
            &spec,
        ];
        if !self.ask(what, &args, Vec::new(), &[], NETWORK).await?.ok() {
            return Err("the mirror could not be fetched".to_owned());
        }
        self.line(
            "reading the mirror",
            &["rev-parse", "--verify", SEEN],
            Vec::new(),
            &[],
        )
        .await
        .map(Some)
    }

    /// A JSON file of the commit `tip`; `None`: it is not there, or is none.
    async fn json_at(&self, tip: &str, path: &str) -> Result<Option<Value>, String> {
        let name = format!("{tip}:{path}");
        let said = self
            .ask(
                "reading the mirror",
                &["cat-file", "blob", &name],
                Vec::new(),
                &[],
                LOCAL,
            )
            .await?;
        Ok(said
            .ok()
            .then(|| serde_json::from_slice(&said.stdout).ok())
            .flatten())
    }

    /// The commit with `document`: upon `tip`, or (`fresh`) without a parent and with the folders of the phones only.
    async fn commit(
        &self,
        tip: Option<&str>,
        fresh: bool,
        files: &[(&str, String)],
    ) -> Result<String, String> {
        let what = "making the commit of the mirror";
        // One index per process: a second run beside this one has its own.
        let index = format!("mirror-index-{}", std::process::id());
        let own = [("GIT_INDEX_FILE", index.as_str())];
        let step = |args: Vec<String>, stdin: Vec<u8>| async move {
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let said = self.ask(what, &args, stdin, &own, LOCAL).await?;
            if said.ok() {
                Ok(said)
            } else {
                Err(format!("git failed: {what}"))
            }
        };
        let words = |all: &[&str]| all.iter().map(|&w| w.to_owned()).collect::<Vec<_>>();
        step(words(&["read-tree", "--empty"]), Vec::new()).await?;
        match tip {
            Some(tip) if fresh => {
                // Entry by entry: `read-tree --prefix` wants a working copy.
                let mut list = words(&["ls-tree", "-r", "-z", tip, "--"]);
                list.extend(words(&KEPT));
                let kept = step(list, Vec::new()).await?.stdout;
                step(words(&["update-index", "-z", "--index-info"]), kept).await?;
            }
            Some(tip) => {
                step(words(&["read-tree", tip]), Vec::new()).await?;
            }
            None => {}
        }
        for (path, text) in files {
            let blob = step(
                words(&["hash-object", "-w", "--stdin"]),
                text.clone().into_bytes(),
            )
            .await?
            .line()
            .ok_or(what)?;
            let entry = format!("100644,{blob},{path}");
            step(
                words(&["update-index", "--add", "--cacheinfo", &entry]),
                Vec::new(),
            )
            .await?;
        }
        let tree = step(words(&["write-tree"]), Vec::new())
            .await?
            .line()
            .ok_or(what)?;
        let _ = std::fs::remove_file(self.settings.dir.join(&index));
        // The hub is the author, not the person: the repository says nothing about them.
        let who = [
            ("GIT_AUTHOR_NAME", "tasks-hub"),
            ("GIT_AUTHOR_EMAIL", "tasks-hub@localhost"),
            ("GIT_COMMITTER_NAME", "tasks-hub"),
            ("GIT_COMMITTER_EMAIL", "tasks-hub@localhost"),
        ];
        let mut args = vec!["commit-tree", tree.as_str(), "-m", "mirror"];
        if let (Some(tip), false) = (tip, fresh) {
            args.extend(["-p", tip]);
        }
        self.line(what, &args, Vec::new(), &who).await
    }

    /// Send `commit`; false: the server did not take it. Always with the commit that was looked at, so that it never lands
    /// on another one, a new branch included.
    async fn push(&self, tip: Option<&str>, commit: &str) -> Result<bool, String> {
        let lease = format!("--force-with-lease={BRANCH}:{}", tip.unwrap_or(""));
        let spec = format!("{commit}:{BRANCH}");
        let args = [
            "push",
            "--quiet",
            &lease,
            "--",
            &self.settings.remote,
            &spec,
        ];
        self.ask("sending the mirror", &args, Vec::new(), &[], NETWORK)
            .await
            .map(|said| said.ok())
    }

    /// Bring the mirror to `document` (a `tasks.phone_export`).
    ///
    /// # Errors
    ///
    /// Why nothing was sent: the document, the folder, the server, or a repository that is no mirror.
    pub async fn write(&self, document: &Value) -> Result<Outcome, String> {
        let areas = released_areas(document)?;
        self.prepare().await?;
        let text = |value: &Value| {
            serde_json::to_string_pretty(value)
                .map(|t| t + "\n")
                .map_err(|e| e.to_string())
        };
        let manifest = json!({ "kind": KIND, "schema": 1, "areas": areas, "export": EXPORT });
        let files = [(MANIFEST, text(&manifest)?), (EXPORT, text(document)?)];
        for _ in 0..TRIES {
            let tip = self.tip().await?;
            let mut gone = Vec::new();
            if let Some(tip) = &tip {
                let Some(before) = self
                    .json_at(tip, MANIFEST)
                    .await?
                    .filter(|m| m["kind"] == json!(KIND))
                else {
                    return Err("the repository holds something else than a mirror: nothing sent (it has to be an empty one)".to_owned());
                };
                gone = before["areas"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .filter(|area| !areas.contains(*area))
                    .map(str::to_owned)
                    .collect();
                let there = self.json_at(tip, EXPORT).await?;
                if gone.is_empty()
                    && before == manifest
                    && there.is_some_and(|t| essence(&t) == essence(document))
                {
                    return Ok(Outcome::Same);
                }
            }
            let commit = self
                .commit(tip.as_deref(), !gone.is_empty(), &files)
                .await?;
            if self.push(tip.as_deref(), &commit).await? {
                return Ok(if gone.is_empty() {
                    Outcome::Written
                } else {
                    Outcome::Fresh(gone)
                });
            }
        }
        Err(
            "the server did not take the mirror (no right to write, or it changed at every try)"
                .to_owned(),
        )
    }
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    fn git() -> PathBuf {
        let path = std::env::var_os("PATH");
        crate::repos::status::program_on(path.as_deref(), "git").expect("git is on the PATH")
    }

    /// An empty repository as the server, and the settings of a hub beside it.
    async fn server() -> (Scratch, MirrorSettings) {
        let base = Scratch::new("mirror");
        let remote = base.join("server.git");
        std::fs::create_dir(&remote).unwrap();
        said(&remote, &["init", "--bare", "--quiet", "."], &[]).await;
        let settings = MirrorSettings {
            dir: base.join("hub"),
            remote: remote.to_str().unwrap().to_owned(),
        };
        (base, settings)
    }

    async fn said(dir: &Path, args: &[&str], stdin: &[u8]) -> String {
        let who = [
            ("GIT_AUTHOR_NAME", "phone"),
            ("GIT_AUTHOR_EMAIL", "phone@localhost"),
            ("GIT_COMMITTER_NAME", "phone"),
            ("GIT_COMMITTER_EMAIL", "phone@localhost"),
            ("GIT_INDEX_FILE", "test-index"),
        ];
        let said = run_git(&git(), "test", dir, args, LOCAL, stdin.to_vec(), &who)
            .await
            .unwrap();
        assert!(said.ok(), "git {args:?}");
        String::from_utf8(said.stdout).unwrap().trim().to_owned()
    }

    /// A phone puts a file into the repository of the server.
    async fn put(settings: &MirrorSettings, path: &str, text: &str) {
        let dir = Path::new(&settings.remote);
        said(dir, &["read-tree", BRANCH], &[]).await;
        let blob = said(dir, &["hash-object", "-w", "--stdin"], text.as_bytes()).await;
        let entry = format!("100644,{blob},{path}");
        said(dir, &["update-index", "--add", "--cacheinfo", &entry], &[]).await;
        let tree = said(dir, &["write-tree"], &[]).await;
        let commit = said(
            dir,
            &["commit-tree", &tree, "-p", BRANCH, "-m", "wish"],
            &[],
        )
        .await;
        said(dir, &["update-ref", BRANCH, &commit], &[]).await;
    }

    async fn files(settings: &MirrorSettings) -> Vec<String> {
        let all = said(
            Path::new(&settings.remote),
            &["ls-tree", "-r", "--name-only", BRANCH],
            &[],
        )
        .await;
        all.lines().map(str::to_owned).collect()
    }

    async fn commits(settings: &MirrorSettings) -> String {
        said(
            Path::new(&settings.remote),
            &["rev-list", "--count", BRANCH],
            &[],
        )
        .await
    }

    fn export(areas: &[&str], title: &str, at: &str) -> Value {
        let named: Vec<_> = areas
            .iter()
            .map(|a| json!({ "name": a, "data_class": "internal" }))
            .collect();
        let tasks: Vec<_> = areas
            .iter()
            .map(|a| json!({ "area": a, "title": title }))
            .collect();
        json!({ "kind": "tasks.phone_export", "classes_asked": true, "exported_at": at, "areas": named,
            "snapshot": { "generated_at": at, "digest": at, "tasks": tasks }, "next": { "generated_at": at, "rev": at } })
    }

    async fn write(settings: &MirrorSettings, document: &Value) -> Result<Outcome, String> {
        Mirror::new(git(), settings)?.write(document).await
    }

    #[tokio::test]
    async fn a_commit_is_made_only_when_a_task_changed() {
        let (_base, settings) = server().await;
        assert_eq!(
            write(&settings, &export(&["a"], "one", "1")).await,
            Ok(Outcome::Written)
        );
        assert_eq!(
            write(&settings, &export(&["a"], "one", "2")).await,
            Ok(Outcome::Same)
        );
        assert_eq!(commits(&settings).await, "1");
        assert_eq!(
            write(&settings, &export(&["a"], "two", "3")).await,
            Ok(Outcome::Written)
        );
        assert_eq!(commits(&settings).await, "2");
        assert_eq!(files(&settings).await, ["export/tasks.json", "mirror.json"]);
    }

    #[tokio::test]
    async fn the_wishes_of_the_phones_stay_as_they_are() {
        let (_base, settings) = server().await;
        write(&settings, &export(&["a"], "one", "1")).await.unwrap();
        put(&settings, "inbox/phone/1.json", "wish").await;
        assert_eq!(
            write(&settings, &export(&["a"], "two", "2")).await,
            Ok(Outcome::Written)
        );
        assert_eq!(
            files(&settings).await,
            ["export/tasks.json", "inbox/phone/1.json", "mirror.json"]
        );
        assert_eq!(commits(&settings).await, "3");
    }

    #[tokio::test]
    async fn an_area_that_is_closed_leaves_the_history_and_the_wishes_do_not() {
        let (_base, settings) = server().await;
        write(&settings, &export(&["a", "b"], "one", "1"))
            .await
            .unwrap();
        put(&settings, "inbox/phone/1.json", "wish").await;
        put(&settings, "results/1.json", "done").await;
        let gone = Outcome::Fresh(vec!["b".to_owned()]);
        assert_eq!(
            write(&settings, &export(&["a"], "one", "2")).await,
            Ok(gone)
        );
        assert_eq!(commits(&settings).await, "1");
        assert_eq!(
            files(&settings).await,
            [
                "export/tasks.json",
                "inbox/phone/1.json",
                "mirror.json",
                "results/1.json"
            ]
        );
    }

    #[tokio::test]
    async fn with_no_area_released_the_mirror_holds_nothing_of_any() {
        let (_base, settings) = server().await;
        write(&settings, &export(&["a"], "a title", "1"))
            .await
            .unwrap();
        let gone = Outcome::Fresh(vec!["a".to_owned()]);
        assert_eq!(write(&settings, &export(&[], "one", "2")).await, Ok(gone));
        let args = ["show", "refs/heads/main:export/tasks.json"];
        let left = said(Path::new(&settings.remote), &args, &[]).await;
        assert!(!left.contains("a title"), "{left}");
        assert_eq!(commits(&settings).await, "1");
    }

    #[tokio::test]
    async fn a_push_never_lands_on_a_commit_that_was_not_looked_at() {
        let (_base, settings) = server().await;
        write(&settings, &export(&["a", "b"], "one", "1"))
            .await
            .unwrap();
        let mirror = Mirror::new(git(), &settings).unwrap();
        let seen = mirror.tip().await.unwrap().unwrap();
        put(&settings, "inbox/phone/1.json", "wish").await;
        // What the hub would send had it not seen the wish: the server refuses it.
        let commit = mirror.commit(Some(&seen), true, &[]).await.unwrap();
        assert_eq!(mirror.push(Some(&seen), &commit).await, Ok(false));
        assert_eq!(mirror.push(None, &commit).await, Ok(false));
        assert!(files(&settings)
            .await
            .contains(&"inbox/phone/1.json".to_owned()));
    }

    #[tokio::test]
    async fn a_repository_that_is_no_mirror_and_a_folder_with_something_in_it_are_left_alone() {
        let (base, settings) = server().await;
        let dir = Path::new(&settings.remote);
        let tree = said(dir, &["write-tree"], &[]).await;
        let commit = said(dir, &["commit-tree", &tree, "-m", "a project"], &[]).await;
        said(dir, &["update-ref", BRANCH, &commit], &[]).await;
        let why = write(&settings, &export(&["a"], "one", "1"))
            .await
            .unwrap_err();
        assert!(why.contains("something else than a mirror"), "{why}");
        assert_eq!(said(dir, &["rev-parse", BRANCH], &[]).await, commit);

        let full = base.join("full");
        std::fs::create_dir(&full).unwrap();
        std::fs::write(full.join("mine.txt"), "x").unwrap();
        let other = MirrorSettings {
            dir: full.clone(),
            ..settings
        };
        let why = write(&other, &export(&["a"], "one", "1"))
            .await
            .unwrap_err();
        assert!(why.contains("holds something else"), "{why}");
        assert_eq!(std::fs::read_dir(full).unwrap().count(), 1);
    }

    #[tokio::test]
    async fn nothing_is_sent_of_an_area_that_is_not_released() {
        let (_base, settings) = server().await;
        let mut private = export(&["a"], "one", "1");
        private["areas"][0]["data_class"] = json!("private");
        let mut unnamed = export(&["a"], "one", "1");
        unnamed["snapshot"]["tasks"][0]["area"] = json!("secret");
        let mut uncut = export(&["a"], "one", "1");
        uncut["classes_asked"] = json!(false);
        for document in [private, unnamed, uncut] {
            assert!(write(&settings, &document).await.is_err());
        }
        assert!(!settings.dir.exists());
    }

    #[test]
    fn an_address_starts_no_program_and_holds_no_login() {
        for good in [
            "https://github.com/me/mirror",
            "ssh://git@host/me/mirror",
            "git@github.com:me/mirror.git",
        ] {
            assert_eq!(checked_remote(good), Ok(()), "{good}");
        }
        for bad in [
            "",
            "--upload-pack=x",
            "ext::sh -c x",
            "git@x::y",
            "https://me:token@github.com/me/mirror",
            "http://host/x",
            "mirror",
        ] {
            assert!(checked_remote(bad).is_err(), "{bad}");
        }
    }
}
