//! How many commits of the person the repos of the tiles have in a span of days: their times only, for the figures of
//! the page. Read with `git log` of all local branches (each commit once), by the addresses git has for the person in
//! that repo (`user.email`, and every `tasks.commitAuthor`). No message, path, name or address leaves the hub.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use super::status::{Silent, Status, Tool};

/// The most commits told for one repo; with more the answer says `truncated`.
pub const MAX_PER_REPO: usize = 2000;
/// The most answers kept; beyond that the memory starts anew.
const MAX_KEPT: usize = 512;
/// The most commit times handed to the engine for its sessions (`tasks.activity`, `commit_times`).
pub const MAX_TIMES: usize = 20_000;
/// How long the answer for all tiles is given again without asking git: the tile Today asks on every opening, and one
/// round over many tiles takes seconds.
const ANSWER_FOR: Duration = Duration::from_secs(60);
/// How long the repository a folder belongs to is remembered (it changes only when a checkout is made anew).
const HOME_FOR: Duration = Duration::from_secs(600);
/// The one question for the addresses of the person and the remotes of a checkout.
const SETTINGS: [&str; 3] = [
    "config",
    "--get-regexp",
    r"^(remote\..*url|user\.email|tasks\.commitauthor)$",
];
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
    /// The repository the folder belongs to: its common git folder here, and in [`Gathered`] the id of the first tile
    /// of that repository, so that a clone and a worktree of it are counted once.
    pub repo: String,
}

/// What a log was read from: the folder, the span, the tips of the branches and the addresses. Another of any of them
/// reads again.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Key {
    folder: PathBuf,
    since: String,
    until: String,
    tips: String,
    authors: Vec<String>,
}

/// What one tile was asked: its folder, the span as read (see [`gather`]) and whether the machine is the one for work.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct Asked {
    folder: PathBuf,
    since: String,
    until: String,
    workstation: bool,
}

/// Commits as `git log` tells them: time and local day, newest first.
type Stamps = Arc<Vec<(i64, String)>>;

/// The commits of one repo as read: time and local day, newest first, at most one more than [`MAX_PER_REPO`].
#[derive(Debug, Clone, PartialEq, Eq)]
struct Log {
    stamps: Stamps,
    /// The common git folder.
    repo: String,
}

impl Log {
    /// The commits from the day `from` on. One more than the bound was read, so a cut is told exactly: were all of
    /// them in the span, there are more than the bound.
    fn span_from(&self, from: &str) -> Times {
        let mut times: Vec<i64> = self
            .stamps
            .iter()
            .filter(|(_, day)| day.as_str() >= from)
            .map(|(time, _)| *time)
            .collect();
        let truncated = times.len() > MAX_PER_REPO;
        times.truncate(MAX_PER_REPO);
        Times {
            times,
            truncated,
            repo: self.repo.clone(),
        }
    }
}

/// The last answer of a tile; whoever holds it reads, the others wait for what was read.
type Cell = Arc<tokio::sync::Mutex<Option<(Instant, Result<Log, &'static str>)>>>;

#[derive(Default)]
pub struct Cache {
    logs: Mutex<HashMap<Key, Stamps>>,
    /// What [`landed`] read, by folder, span and the tips of the branches.
    landed: Mutex<HashMap<(PathBuf, u64, u64, String), Landed>>,
    /// The repository a folder belongs to (its common git folder; empty outside one).
    homes: Mutex<HashMap<PathBuf, (Instant, String)>>,
    answers: Mutex<HashMap<Asked, Cell>>,
}

fn held<T>(map: &Mutex<T>) -> MutexGuard<'_, T> {
    map.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keep `value`; a memory grown past its bound starts anew.
fn keep<K: std::hash::Hash + Eq, V>(map: &Mutex<HashMap<K, V>>, key: K, value: V) {
    let mut kept = held(map);
    if kept.len() >= MAX_KEPT {
        kept.clear();
    }
    kept.insert(key, value);
}

/// What the config of a checkout says: the addresses that are the person, and whether a remote names the work.
struct Settings {
    authors: Vec<String>,
    work_remote: bool,
}

async fn settings(status: &Status, folder: &Path) -> Result<Settings, &'static str> {
    // Exit 1: none of the keys is set.
    let (_, text) = said(status, &SETTINGS, folder).await?;
    let mut found = Settings {
        authors: Vec::new(),
        work_remote: false,
    };
    for line in text.lines() {
        let Some((key, value)) = line.split_once(' ') else {
            continue;
        };
        if key.starts_with("remote.") {
            // The whole line: the name of a remote says it as well as its address.
            found.work_remote |= crate::repo_text::names_the_work(line);
        } else if !value.trim().is_empty() {
            found.authors.push(value.trim().to_owned());
        }
    }
    found.authors.sort_unstable();
    found.authors.dedup();
    Ok(found)
}

/// What the repos of the tiles answered: those read, those that could not be read with a word for why, and how many
/// of the work were left out.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Gathered {
    pub repos: Vec<(String, String, Times)>,
    pub failed: Vec<(String, String, &'static str)>,
    pub work: u32,
}

/// The repository `folder` belongs to (that of a worktree), empty outside one; `None` when git cannot be asked. Asked
/// through [`Status::ask`], so that many tiles share its few places.
async fn home_of(status: &Status, folder: &Path) -> Option<String> {
    if let Some((at, home)) = held(&status.commits.homes).get(folder)
        && at.elapsed() < HOME_FOR
    {
        return Some(home.clone());
    }
    let [_, question] = crate::repo_text::WORK_QUESTIONS;
    let home = status.ask(Tool::Git, question, folder).await.ok()?;
    let home = home.stdout.trim().to_owned();
    keep(
        &status.commits.homes,
        folder.to_owned(),
        (Instant::now(), home.clone()),
    );
    Some(home)
}

/// The tiles without those of the repository `vault` belongs to: the engine reads the commits of the vault itself, so
/// they would be counted twice. `None` when git cannot say which repository that is.
pub async fn without_repository(
    status: &Status,
    tiles: Vec<(String, String, PathBuf)>,
    vault: &Path,
) -> Option<Vec<(String, String, PathBuf)>> {
    let of_vault = home_of(status, vault).await?;
    // Outside a repository the engine reads no commits of the vault: nothing to count twice.
    if of_vault.is_empty() {
        return Some(tiles);
    }
    let mut kept = Vec::with_capacity(tiles.len());
    for tile in tiles {
        let same = tile.2.is_dir() && home_of(status, &tile.2).await.as_deref() == Some(&of_vault);
        if !same {
            kept.push(tile);
        }
    }
    Some(kept)
}

/// The times of what was read, without the repos the person left out, each repository once: the newest [`MAX_TIMES`],
/// oldest first, and whether commits are missing (cut here or in one repo, or a repo that could not be read; one
/// without an address of the person has none to miss).
#[must_use]
pub fn session_times(read: &Gathered, out: &[&str]) -> (Vec<i64>, bool) {
    let mut times = Vec::new();
    let mut cut = read
        .failed
        .iter()
        .any(|(id, _, why)| *why != "no_author" && !out.contains(&id.as_str()));
    let mut seen = HashSet::new();
    for (_, _, repo) in read.repos.iter().filter(|r| !out.contains(&r.0.as_str())) {
        if seen.insert(repo.repo.as_str()) {
            times.extend_from_slice(&repo.times);
            cut |= repo.truncated;
        }
    }
    times.sort_unstable();
    if times.len() > MAX_TIMES {
        times.drain(..times.len() - MAX_TIMES);
        cut = true;
    }
    (times, cut)
}

/// The day before `day` (`YYYY-MM-DD`, see [`is_day`]); what is no day stays as it is.
#[must_use]
pub fn day_before(day: &str) -> String {
    let part = |from: usize, to: usize| day.get(from..to).and_then(|p| p.parse::<u32>().ok());
    let (Some(y), Some(m), Some(d)) = (part(0, 4), part(5, 7), part(8, 10)) else {
        return day.to_owned();
    };
    let (y, m, d) = if d > 1 {
        (y, m, d - 1)
    } else {
        let (y, m) = if m > 1 {
            (y, m - 1)
        } else {
            (y.saturating_sub(1), 12)
        };
        let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
        let last = match m {
            4 | 6 | 9 | 11 => 30,
            2 => 28 + u32::from(leap),
            _ => 31,
        };
        (y, m, last)
    };
    format!("{y:04}-{m:02}-{d:02}")
}

/// One tile: what its repo says, or the word for why not; on a private machine a repo of the work is `work`.
async fn one(
    status: &Status,
    folder: &Path,
    since: &str,
    until: &str,
    workstation: bool,
) -> Result<Log, &'static str> {
    let (authors, home) = readable(status, folder, workstation).await?;
    let stamps = log_of(status, folder, since, until, authors).await?;
    Ok(Log { stamps, repo: home })
}

/// Whether the repo in `folder` may be read on this machine: the addresses of the person there and its common git
/// folder.
async fn readable(
    status: &Status,
    folder: &Path,
    workstation: bool,
) -> Result<(Vec<String>, String), &'static str> {
    if !folder.is_dir() {
        return Err("no_folder");
    }
    if !workstation && crate::repo_text::of_work(folder) {
        return Err("work");
    }
    let settings = settings(status, folder).await;
    // A checkout that cannot be asked whose it is is not read either, and is said as unreadable, not as of the work.
    let settings = settings?;
    if !workstation && settings.work_remote {
        return Err("work");
    }
    let home = home_of(status, folder).await.ok_or("failed")?;
    if !workstation && crate::repo_text::names_the_work(&home) {
        return Err("work");
    }
    Ok((settings.authors, home))
}

/// The remote's main branch as this checkout knows it (`refs/remotes/origin/…`), and the local branch of the same name
/// if there is one; nothing for a checkout without such a remote.
async fn main_refs(status: &Status, folder: &Path) -> Result<(Vec<String>, String), &'static str> {
    let (code, text) = said(
        status,
        &[
            "for-each-ref",
            "--format=%(refname) %(symref) %(objectname)",
            "refs/remotes/origin/HEAD",
            "refs/remotes/origin/main",
            "refs/remotes/origin/master",
            "refs/heads",
        ],
        folder,
    )
    .await?;
    if code != Some(0) {
        return Err("not_a_repo");
    }
    let found: HashMap<&str, &str> = text
        .lines()
        .map(|line| {
            let mut fields = line.split(' ');
            (fields.next().unwrap_or(""), fields.next().unwrap_or(""))
        })
        .collect();
    let remote = found
        .get("refs/remotes/origin/HEAD")
        .copied()
        .filter(|target| found.contains_key(target))
        .or_else(|| {
            ["refs/remotes/origin/main", "refs/remotes/origin/master"]
                .into_iter()
                .find(|name| found.contains_key(name))
        });
    let Some(remote) = remote else {
        return Ok((Vec::new(), text));
    };
    let mut refs = vec![remote.to_owned()];
    let local = remote.replacen("refs/remotes/origin/", "refs/heads/", 1);
    if found.contains_key(local.as_str()) {
        refs.push(local);
    }
    Ok((refs, text))
}

/// The version tags of a span, newest first, as time and name; `None` when they could not be read.
pub type Tags = Option<Vec<(u64, String)>>;

/// What [`subjects`] reads of one repo.
#[derive(Debug)]
pub struct Subjects {
    /// The common git folder: a clone and its worktrees share it.
    pub home: String,
    /// Commit time and subject of the person's commits.
    pub commits: Vec<(i64, String)>,
    /// The other addresses that have commits in the span, with how many.
    pub others: HashMap<String, u32>,
    /// Empty when not asked for.
    pub tags: Tags,
}

/// Commit time, author address in lower case and subject.
type Landed = Arc<Vec<(i64, String, String)>>;

/// Every commit that is landed in the repo in `folder`, between `since` and `until` (seconds since 1970,
/// both included), newest first: time and the first line of the message; with the common git folder of the repo. At
/// most [`MAX_PER_REPO`]. For the short report, which counts them by kind; the same rules as for the times say which
/// repo is read. Landed is what the main branch of the remote or the local branch of its name holds (`HEAD` without a
/// remote): the copies a rebase or cherry-pick leaves on other branches are not counted, and a commit with the same
/// author time and first line counts once.
///
/// # Errors
///
/// The words of [`Times`]' reader: `no_folder`, `work`, `not_a_repo`, `no_author`, `no_git`, `failed`.
pub async fn subjects(
    status: &Status,
    folder: &Path,
    since: u64,
    until: u64,
    workstation: bool,
    mine: &[String],
    tags: bool,
) -> Result<Subjects, &'static str> {
    let (mut authors, home) = readable(status, folder, workstation).await?;
    if authors.is_empty() {
        return Err("no_author");
    }
    authors.extend(mine.iter().cloned());
    for address in &mut authors {
        *address = address.to_lowercase();
    }
    let landed = landed(status, folder, since, until).await?;
    let mut commits = Vec::new();
    let mut others = HashMap::new();
    for (at, address, subject) in landed.iter() {
        if authors.contains(address) {
            commits.push((*at, subject.clone()));
        } else {
            *others.entry(address.clone()).or_insert(0) += 1;
        }
    }
    Ok(Subjects {
        home,
        commits,
        others,
        tags: tags_of(status, folder, since, until, tags).await,
    })
}

/// The commits of the span that the main branch of the remote holds (without a remote: `HEAD`), of everybody. A closed
/// span can still grow (a commit is made before it is pushed), so what was read is kept by the tips of the branches.
async fn landed(
    status: &Status,
    folder: &Path,
    since: u64,
    until: u64,
) -> Result<Landed, &'static str> {
    let (mut refs, tips) = main_refs(status, folder).await?;
    if refs.iter().any(|name| name.starts_with("refs/remotes/")) {
        refs.retain(|name| name.starts_with("refs/remotes/"));
    }
    let head = refs.is_empty();
    if head {
        refs.push("HEAD".to_owned());
    }
    // `HEAD` of a checkout without a remote moves without a line of `tips` saying which branch it is: never kept.
    let key = (!head).then(|| (folder.to_owned(), since, until, tips));
    if let Some(key) = &key
        && let Some(known) = held(&status.commits.landed).get(key)
    {
        return Ok(Arc::clone(known));
    }
    let mut args: Vec<String> = [
        "log",
        "--no-show-signature",
        "--no-merges",
        "--format=%ct %at %ae %s",
    ]
    .map(str::to_owned)
    .into();
    args.push(format!("--max-count={MAX_PER_REPO}"));
    args.push(format!("--since=@{since}"));
    args.push(format!("--until=@{until}"));
    args.extend(refs);
    args.push("--".to_owned());
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    let (code, text) = said(status, &args, folder).await?;
    // A checkout without a commit has nothing to log.
    if code != Some(0) {
        return Ok(Landed::default());
    }
    let mut seen = HashSet::new();
    let found: Landed = Arc::new(
        text.lines()
            .filter_map(|line| {
                let mut fields = line.splitn(4, ' ');
                let time = fields.next()?.parse().ok()?;
                let written = fields.next()?;
                let address = fields.next()?.to_lowercase();
                let subject = fields.next().unwrap_or("");
                seen.insert((written.to_owned(), subject.to_owned()))
                    .then(|| (time, address, subject.to_owned()))
            })
            .collect(),
    );
    if let Some(key) = key {
        keep(&status.commits.landed, key, Arc::clone(&found));
    }
    Ok(found)
}

/// The tags of a rolling build: moved to each new one.
pub const ROLLING: [&str; 3] = ["latest", "nightly", "stable"];
/// The most tags told for one repo.
const MAX_TAGS: usize = 100;

/// Is `tag` the name of a version: `1.2`, `v1.2.3`, `v1.0.0-rc.1`; letters, digits, `.`, `-` and `+` only.
#[must_use]
pub fn is_version_tag(tag: &str) -> bool {
    let core = tag.strip_prefix('v').unwrap_or(tag);
    let core = core.split_once(['-', '+']).map_or(core, |(core, _)| core);
    let number = |part: &str| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit());
    tag.len() <= 80
        && tag
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
        && core.contains('.')
        && core.split('.').all(number)
}

/// The version tags of the repo in `folder` set between `since` and `until` (seconds since 1970, both included), newest
/// first, if `wanted`: the time of an annotated tag, of a plain one that of its commit. Only for a repo that was found
/// readable ([`readable`]). `None`: git could not tell (a tag that points at nothing).
async fn tags_of(status: &Status, folder: &Path, since: u64, until: u64, wanted: bool) -> Tags {
    if !wanted {
        return Some(Vec::new());
    }
    let (code, text) = said(
        status,
        &[
            "for-each-ref",
            "--sort=-creatordate",
            "--format=%(creatordate:unix) %(refname:strip=2)",
            "refs/tags",
        ],
        folder,
    )
    .await
    .ok()?;
    if code != Some(0) {
        return None;
    }
    Some(
        text.lines()
            .filter_map(|line| {
                let (time, tag) = line.split_once(' ')?;
                let time: u64 = time.parse().ok()?;
                ((since..=until).contains(&time) && (is_version_tag(tag) || ROLLING.contains(&tag)))
                    .then(|| (time, tag.to_owned()))
            })
            .take(MAX_TAGS)
            .collect(),
    )
}

/// What `git log` of the vault says of task files added and removed between two times: a commit begins with a `\u{1}`
/// line holding its time, then `A`/`D` and the path per file.
///
/// # Errors
///
/// `not_a_repo`, `no_git`, `failed`.
pub async fn file_changes(
    status: &Status,
    vault: &Path,
    since: u64,
    until: u64,
) -> Result<String, &'static str> {
    let since = format!("--since=@{since}");
    let until = format!("--until=@{until}");
    // A shared checkout is often behind: what the remote holds is read as well.
    let remote = main_refs(status, vault).await?.0.into_iter().next();
    let mut args = vec![
        "-c",
        "core.quotePath=false",
        "log",
        "--no-show-signature",
        "--no-renames",
        "--diff-filter=AD",
        "--name-status",
        "--format=%x01%ct",
        &since,
        &until,
        "HEAD",
    ];
    args.extend(remote.as_deref());
    args.extend([
        "--",
        ":(glob)*/ROADMAP/tasks/**",
        ":(glob)*/Backlog/TASKS/**",
        ":(glob)*/Backlog/FEATURES/**",
    ]);
    let (code, text) = said(status, &args, vault).await?;
    if code != Some(0) {
        return Err("not_a_repo");
    }
    Ok(text)
}

/// [`one`], read once for all who ask within [`ANSWER_FOR`], also while it is being read.
async fn remembered(status: &Status, asked: Asked) -> Result<Log, &'static str> {
    let cell = {
        let mut cells = held(&status.commits.answers);
        if cells.len() >= MAX_KEPT {
            cells.clear();
        }
        Arc::clone(cells.entry(asked.clone()).or_default())
    };
    let mut last = cell.lock().await;
    if let Some((at, known)) = &*last
        && at.elapsed() < ANSWER_FOR
    {
        return known.clone();
    }
    let read = one(
        status,
        &asked.folder,
        &asked.since,
        &asked.until,
        asked.workstation,
    )
    .await;
    *last = Some((Instant::now(), read.clone()));
    read
}

/// The commits of every tile `(id, name, folder)`, by id. On a private machine (`workstation` false) a repo of the
/// work is not read.
///
/// Every log is read from two days before `since`, where the engine begins to read for its sessions: the commit numbers
/// and the sessions of a page then share one read, also when they ask at once. `lead` answers with those two days too.
/// What was read is given again for [`ANSWER_FOR`] without a `git`.
pub async fn gather(
    status: &Arc<Status>,
    tiles: Vec<(String, String, PathBuf)>,
    since: &str,
    until: &str,
    workstation: bool,
    lead: bool,
) -> Gathered {
    let read_from = day_before(&day_before(since));
    let from = if lead { read_from.as_str() } else { since };
    let mut asked = tokio::task::JoinSet::new();
    for (id, name, folder) in tiles {
        let status = Arc::clone(status);
        let question = Asked {
            folder,
            since: read_from.clone(),
            until: until.to_owned(),
            workstation,
        };
        asked.spawn(async move {
            let read = remembered(&status, question).await;
            (id, name, read)
        });
    }
    let mut read = BTreeMap::new();
    while let Some(one) = asked.join_next().await {
        if let Ok((id, name, times)) = one {
            read.insert(id, (name, times));
        }
    }
    let mut all = Gathered::default();
    // The first tile of each repository, in id order.
    let mut first = HashMap::new();
    for (id, (name, times)) in read {
        match times {
            Ok(log) => {
                let mut t = log.span_from(from);
                let of = std::mem::take(&mut t.repo);
                t.repo = first.entry(of).or_insert_with(|| id.clone()).clone();
                all.repos.push((id, name, t));
            }
            Err("work") => all.work += 1,
            Err(why) => all.failed.push((id, name, why)),
        }
    }
    all
}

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
async fn log_of(
    status: &Status,
    folder: &Path,
    since: &str,
    until: &str,
    authors: Vec<String>,
) -> Result<Stamps, &'static str> {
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
    if let Some(known) = held(&status.commits.logs).get(&key) {
        return Ok(known.clone());
    }
    let mut args: Vec<String> = [
        "log",
        "--branches",
        "--no-show-signature",
        "--fixed-strings",
        "--regexp-ignore-case",
        // The day as git compares it with `--since`: local.
        "--date=short-local",
        "--format=%ct %cd",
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
    let stamps: Stamps = Arc::new(
        text.lines()
            .filter_map(|line| {
                let (time, day) = line.trim().split_once(' ')?;
                Some((time.parse().ok()?, day.to_owned()))
            })
            .collect(),
    );
    keep(&status.commits.logs, key, Arc::clone(&stamps));
    Ok(stamps)
}

#[cfg(test)]
mod tests {
    use std::process::Command;
    use std::sync::Arc;

    use super::super::status::{Said, SystemTools, Tools};
    use super::*;

    #[test]
    fn a_version_tag_is_numbers_with_dots() {
        for yes in ["1.2", "v1.2.3", "v1.0.0-rc.1", "0.1.0+build.5"] {
            assert!(is_version_tag(yes), "{yes}");
        }
        for no in [
            "v1", "latest", "nightly", "backup/x", "v1..2", "v1.2.x", "1.2 3", "v.1", "",
        ] {
            assert!(!is_version_tag(no), "{no}");
        }
    }

    fn git(folder: &Path, args: &[&str], date: &str) {
        let out = Command::new("git")
            .args([
                "-c",
                "commit.gpgsign=false",
                "-c",
                "core.hooksPath=no-hooks",
            ])
            .args(args)
            // A machine of the CI has no identity of its own.
            .env("GIT_COMMITTER_NAME", "A Person")
            .env("GIT_COMMITTER_EMAIL", "me@example.org")
            .env("GIT_AUTHOR_NAME", "A Person")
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

    /// One tile read afresh, as `gather` reads it (without its memory of a whole answer).
    async fn read_one(
        status: &Status,
        folder: &Path,
        since: &str,
        until: &str,
    ) -> Result<Times, &'static str> {
        let log = one(status, folder, since, until, false).await?;
        Ok(log.span_from(since))
    }

    #[tokio::test]
    async fn a_remote_that_names_the_work_by_name_or_by_address_leaves_the_repo_out() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        for (name, url) in [
            ("tricentis", "https://example.org/x.git"),
            ("origin", "https://example.org/Tricentis/x.git"),
        ] {
            let dir = hub_testkit::scratch::Scratch::new("commit-remote");
            let date = "2026-03-02T10:00:00";
            git(dir.path(), &["init", "-q", "-b", "main"], date);
            git(dir.path(), &["remote", "add", name, url], date);
            let read = read_one(&status(), dir.path(), "2026-03-01", "2026-03-31").await;
            assert_eq!(read, Err("work"), "{name} {url}");
        }
    }

    #[tokio::test]
    async fn the_same_question_within_a_minute_starts_no_git_and_another_day_does() {
        let dir = hub_testkit::scratch::Scratch::new("commit-again");
        let tools = Arc::new(Counting::default());
        let status = Arc::new(Status::new(Arc::clone(&tools) as Arc<dyn Tools>));
        let tiles = vec![("00000000".to_owned(), "r".to_owned(), dir.path().to_owned())];
        let asked = || tools.asked.load(std::sync::atomic::Ordering::SeqCst);
        let first = gather(
            &status,
            tiles.clone(),
            "2026-03-01",
            "2026-03-02",
            false,
            false,
        )
        .await;
        let after_one = asked();
        assert!(after_one > 0);
        let again = gather(
            &status,
            tiles.clone(),
            "2026-03-01",
            "2026-03-02",
            false,
            false,
        )
        .await;
        assert_eq!((asked(), &again), (after_one, &first));
        // Another span asks again; the repository the folder belongs to is remembered.
        gather(&status, tiles, "2026-03-01", "2026-03-03", false, false).await;
        assert_eq!(asked(), after_one * 2 - 1);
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
        let read = read_one(&status, folder, "2026-03-01", "2026-03-31")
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
        let read = read_one(&status, folder, "2026-03-01", "2026-03-31")
            .await
            .unwrap();
        assert_eq!(read.times.len(), 5, "{read:?}");
    }

    /// The programs of the machine, counted.
    struct Real(SystemTools, std::sync::atomic::AtomicUsize);

    impl Tools for Real {
        fn ask<'a>(
            &'a self,
            tool: Tool,
            args: &'a [&'a str],
            cwd: &'a Path,
        ) -> appkit_hub::BoxFuture<'a, Result<Said, Silent>> {
            self.1.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            self.0.ask(tool, args, cwd)
        }
    }

    #[tokio::test]
    async fn the_numbers_and_the_sessions_read_once_and_cut_at_the_first_second_of_the_day() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = hub_testkit::scratch::Scratch::new("commit-edge");
        let folder = dir.path();
        git(folder, &["init", "-q", "-b", "main"], "2026-03-01T10:00:00");
        let first = "2026-03-01T10:00:00";
        git(folder, &["config", "user.email", "me@example.org"], first);
        for date in [
            "2026-03-07T23:59:59",
            "2026-03-09T23:59:59",
            "2026-03-10T00:00:00",
        ] {
            commit(folder, "me@example.org", date);
        }
        let counted = || {
            let path = std::env::var_os("PATH");
            let real = SystemTools::on_path(path.as_deref());
            let tools = Arc::new(Real(real, 0.into()));
            let status = Arc::new(Status::new(Arc::clone(&tools) as Arc<dyn Tools>));
            (tools, status)
        };
        let tiles = vec![("1".to_owned(), "r".to_owned(), folder.to_owned())];
        let ask = |status: Arc<Status>, lead| {
            let tiles = tiles.clone();
            async move { gather(&status, tiles, "2026-03-10", "2026-03-31", false, lead).await }
        };
        let (alone, status) = counted();
        ask(status, false).await;
        let (both, status) = counted();
        let (numbers, sessions) = tokio::join!(ask(Arc::clone(&status), false), ask(status, true));
        let asked = |tools: &Real| tools.1.load(std::sync::atomic::Ordering::SeqCst);
        assert_eq!(asked(&both), asked(&alone));
        // The second before the day is none of its numbers; the sessions begin two days earlier, not three.
        assert_eq!(numbers.repos[0].2.times.len(), 1, "{numbers:?}");
        assert_eq!(sessions.repos[0].2.times.len(), 2, "{sessions:?}");
    }

    #[test]
    fn a_cut_log_says_so_only_when_the_span_holds_more_than_the_bound() {
        let log = |older: usize| Log {
            stamps: Arc::new(
                (0..=MAX_PER_REPO)
                    .map(|i| {
                        let day = if i > MAX_PER_REPO - older {
                            "2026-03-09"
                        } else {
                            "2026-03-10"
                        };
                        (0, day.to_owned())
                    })
                    .collect(),
            ),
            repo: String::new(),
        };
        let cut = |older: usize| {
            let times = log(older).span_from("2026-03-10");
            (times.times.len(), times.truncated)
        };
        assert_eq!(cut(0), (MAX_PER_REPO, true));
        assert_eq!(cut(1), (MAX_PER_REPO, false));
        assert_eq!(cut(2), (MAX_PER_REPO - 1, false));
    }

    #[tokio::test]
    async fn a_folder_that_is_gone_or_no_checkout_is_a_word() {
        let dir = hub_testkit::scratch::Scratch::new("commit-times-none");
        let status = status();
        let gone = dir.path().join("gone");
        assert_eq!(
            read_one(&status, &gone, "2026-03-01", "2026-03-02").await,
            Err("no_folder")
        );
        let said = read_one(&status, dir.path(), "2026-03-01", "2026-03-02").await;
        assert!(matches!(said, Err("not_a_repo" | "no_git")), "{said:?}");
    }

    /// Answers every question with nothing after a moment, and keeps how many were open at once.
    #[derive(Default)]
    struct Counting {
        open: std::sync::atomic::AtomicUsize,
        most: std::sync::atomic::AtomicUsize,
        asked: std::sync::atomic::AtomicUsize,
    }

    impl Tools for Counting {
        fn ask<'a>(
            &'a self,
            _: Tool,
            _: &'a [&'a str],
            _: &'a Path,
        ) -> appkit_hub::BoxFuture<'a, Result<Said, Silent>> {
            use std::sync::atomic::Ordering::SeqCst;
            self.asked.fetch_add(1, SeqCst);
            Box::pin(async move {
                self.most
                    .fetch_max(self.open.fetch_add(1, SeqCst) + 1, SeqCst);
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
                self.open.fetch_sub(1, SeqCst);
                Ok(Said {
                    code: Some(0),
                    ..Said::default()
                })
            })
        }
    }

    #[tokio::test]
    async fn many_tiles_start_only_a_few_programs_at_a_time_the_work_question_too() {
        let dir = hub_testkit::scratch::Scratch::new("commit-places");
        let tools = Arc::new(Counting::default());
        let status = Arc::new(Status::new(Arc::clone(&tools) as Arc<dyn Tools>));
        let tiles = (0..12)
            .map(|i| {
                // One folder each: tiles of one folder share one read.
                let folder = dir.path().join(format!("r{i}"));
                std::fs::create_dir(&folder).unwrap();
                (format!("{i:08}"), format!("r{i}"), folder)
            })
            .collect();
        let read = gather(&status, tiles, "2026-03-01", "2026-03-02", false, false).await;
        assert_eq!(read.failed.len(), 12, "{read:?}");
        let most = tools.most.load(std::sync::atomic::Ordering::SeqCst);
        assert_eq!(most, super::super::status::MAX_AT_ONCE, "at once: {most}");
    }

    #[test]
    fn the_times_for_the_sessions_are_the_newest_without_the_repos_left_out() {
        let repo = |id: &str, times: Vec<i64>, truncated| {
            let of = Times {
                times,
                truncated,
                repo: id.to_owned(),
            };
            (id.to_owned(), id.to_owned(), of)
        };
        let many = i64::try_from(MAX_TIMES).unwrap();
        let read = Gathered {
            repos: vec![repo("a", vec![5, 3], false), repo("b", vec![4], true)],
            ..Gathered::default()
        };
        assert_eq!(session_times(&read, &[]), (vec![3, 4, 5], true));
        assert_eq!(session_times(&read, &["b"]), (vec![3, 5], false));
        // A repo that could not be read is missing, one without an address or one left out is not.
        let unread = |why| Gathered {
            failed: vec![("c".to_owned(), "c".to_owned(), why)],
            ..Gathered::default()
        };
        assert!(session_times(&unread("failed"), &[]).1);
        assert!(session_times(&unread("no_folder"), &[]).1);
        assert!(!session_times(&unread("failed"), &["c"]).1);
        assert!(!session_times(&unread("no_author"), &[]).1);
        let read = Gathered {
            repos: vec![repo("a", (0..=many).collect(), false)],
            ..Gathered::default()
        };
        let (times, cut) = session_times(&read, &[]);
        assert_eq!(
            (times.len(), times.first(), cut),
            (MAX_TIMES, Some(&1), true)
        );
    }

    #[tokio::test]
    async fn the_repository_of_the_vault_is_not_counted_again_nor_a_worktree_of_it() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = hub_testkit::scratch::Scratch::new("commit-vault");
        let date = "2026-03-02T10:00:00";
        let (vault, other) = (dir.path().join("vault"), dir.path().join("other"));
        for folder in [&vault, &other] {
            std::fs::create_dir(folder).unwrap();
            git(folder, &["init", "-q", "-b", "main"], date);
            commit(folder, "me@example.org", date);
        }
        git(&vault, &["worktree", "add", "-q", "../side"], date);
        let tile = |name: &str| (name.to_owned(), name.to_owned(), dir.path().join(name));
        let left = without_repository(
            &status(),
            vec![tile("vault"), tile("side"), tile("other")],
            &vault,
        )
        .await;
        assert_eq!(left, Some(vec![tile("other")]));
        // git cannot say which repository the vault is: no tile is handed on.
        let silent = Status::new(Arc::new(Silence) as Arc<dyn Tools>);
        assert_eq!(
            without_repository(&silent, vec![tile("other")], &vault).await,
            None
        );
    }

    #[tokio::test]
    async fn a_clone_and_its_worktree_are_one_repository_and_counted_once() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = hub_testkit::scratch::Scratch::new("commit-twice");
        let date = "2026-03-02T10:00:00";
        let clone = dir.path().join("clone");
        std::fs::create_dir(&clone).unwrap();
        git(&clone, &["init", "-q", "-b", "main"], date);
        git(&clone, &["config", "user.email", "me@example.org"], date);
        commit(&clone, "me@example.org", date);
        git(&clone, &["worktree", "add", "-q", "../side"], date);
        let tile = |id: &str, name: &str| (id.to_owned(), name.to_owned(), dir.path().join(name));
        let status = Arc::new(status());
        let tiles = vec![tile("1", "clone"), tile("2", "side")];
        let read = gather(&status, tiles, "2026-03-01", "2026-03-31", false, false).await;
        let groups: Vec<&str> = read.repos.iter().map(|r| r.2.repo.as_str()).collect();
        assert_eq!(groups, ["1", "1"], "{read:?}");
        assert_eq!(session_times(&read, &[]).0.len(), 1);
        // The first left out, the second still counts.
        assert_eq!(session_times(&read, &["1"]).0.len(), 1);
    }

    /// Answers no question in time.
    struct Silence;

    impl Tools for Silence {
        fn ask<'a>(
            &'a self,
            _: Tool,
            _: &'a [&'a str],
            _: &'a Path,
        ) -> appkit_hub::BoxFuture<'a, Result<Said, Silent>> {
            Box::pin(async { Err(Silent::Failed) })
        }
    }

    #[tokio::test]
    async fn a_git_that_does_not_answer_leaves_a_repo_unread_and_says_so() {
        let dir = hub_testkit::scratch::Scratch::new("commit-silent");
        let status = Status::new(Arc::new(Silence) as Arc<dyn Tools>);
        for workstation in [false, true] {
            let read = one(&status, dir.path(), "2026-03-01", "2026-03-02", workstation).await;
            assert_eq!(read, Err("failed"));
        }
    }

    #[test]
    fn the_day_before_crosses_months_and_years() {
        for (day, before) in [
            ("2026-03-02", "2026-03-01"),
            ("2026-03-01", "2026-02-28"),
            ("2028-03-01", "2028-02-29"),
            ("2026-01-01", "2025-12-31"),
            ("2026-05-01", "2026-04-30"),
        ] {
            assert_eq!(day_before(day), before);
        }
    }

    #[test]
    fn a_day_is_ten_digits_and_dashes() {
        assert!(is_day("2026-03-01"));
        assert!(!is_day("2026-3-1"));
        assert!(!is_day("--all     "));
        assert!(!is_day("2026-03-01 "));
    }

    #[tokio::test]
    async fn the_report_counts_what_is_landed_once_and_reads_tasks_the_checkout_is_behind_on() {
        let base =
            std::env::temp_dir().join(format!("tasks-desktop-landed-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let date = "2026-12-27T12:00:00Z";
        let noon = 1_798_372_800_u64;
        git(&base, &["init", "-q", "--initial-branch=main"], date);
        git(&base, &["config", "user.email", "me@example.org"], date);
        commit(&base, "me@example.org", date);
        let say = |subject: &str, when: &str| {
            git(
                &base,
                &["commit", "-q", "--allow-empty", "-m", subject],
                when,
            );
        };
        git(&base, &["checkout", "-q", "-b", "side"], date);
        // The copy a cherry-pick leaves (another time of the commit, so another id), and work that is not landed.
        say("feat: a door", "2026-12-27T12:01:00Z");
        say("fix: not landed", date);
        git(&base, &["checkout", "-q", "main"], date);
        say("feat: a door", "2026-12-27T12:01:00Z");
        // The remote holds a task and a commit the checkout does not have yet.
        git(&base, &["checkout", "-q", "-b", "ahead"], date);
        let task = base.join("alpha/ROADMAP/tasks");
        std::fs::create_dir_all(&task).unwrap();
        std::fs::write(task.join("one.md"), "x").unwrap();
        git(&base, &["add", "."], date);
        say("tasks: one", date);
        git(
            &base,
            &["update-ref", "refs/remotes/origin/main", "HEAD"],
            date,
        );
        git(&base, &["checkout", "-q", "main"], date);

        let status = status();
        let Subjects { commits, .. } =
            subjects(&status, &base, noon - 60, noon + 120, false, &[], false)
                .await
                .unwrap();
        let said: Vec<&str> = commits.iter().map(|(_, s)| s.as_str()).collect();
        assert_eq!(
            said.iter().filter(|s| **s == "feat: a door").count(),
            1,
            "{said:?}"
        );
        assert!(!said.contains(&"fix: not landed"), "{said:?}");
        assert!(said.contains(&"tasks: one"), "{said:?}");
        let log = file_changes(&status, &base, noon - 60, noon + 120)
            .await
            .unwrap();
        assert_eq!(crate::brief::task_counts(&log), (1, 0));
        let _ = std::fs::remove_dir_all(&base);
    }
}
