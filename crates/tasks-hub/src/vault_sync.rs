//! The vault follows its server: how far the checkout of the vault lies behind `origin`, and the step that moves it
//! forward when nothing can be lost by it.
//!
//! Everything a vault shows comes from its files, and other machines push their commits to `origin`: a checkout nobody
//! moves forward shows old figures without a word. So the hub looks from time to time (`git fetch` of the one branch),
//! counts, and either follows or says why it does not: with `git merge --ff-only`, or, when there are commits of this
//! machine the server lacks, by putting those upon the newest one of the server ([`own`]). It never stashes or forces
//! anything, and a conflict changes nothing.
//!
//! # When it follows
//!
//! Only when the branch of the server is checked out, no rebase, merge or the like is under way, the index is not
//! locked, the commits of this machine go upon those of the server without a conflict, and no file is changed or
//! untracked. The one exception are the generated rows of figures (`_Telemetry/history/*.jsonl`): the hub writes them
//! itself, so they are changed nearly always. Not on a workstation, and not in a vault of Tricentis
//! ([`VaultSync::from_env`]).
//!
//! With commits of its own the branch cannot go forward by `merge --ff-only`. The files and the index go from the old
//! commit to the new one with the same step git takes for that (`read-tree -m -u`, which refuses to touch a file that
//! was changed), then the branch is set from the old commit to the new one, by its old value: a commit somebody makes in
//! between is never dropped.
//!
//! # The generated rows
//!
//! A file of rows that the server changed too is brought together line by line before git moves ([`merged_rows`]): the
//! lines of the server and every line only this machine has. That is written under the lock its other writers take
//! ([`RowLock`]), as one rename. Then the entry of the file in the index is set to the version of the server. Git keeps
//! an entry that is already what it wants to put there and leaves the file alone, so the move cannot touch a row, not
//! even one that is written at that moment. A step that fails puts back what it changed; where that cannot be done the
//! file simply has the lines of the server early.
//!
//! # How git is started
//!
//! As a child of the hub (`appkit_core::child`): the program found on the `PATH` of the start, fixed arguments, no
//! shell, no window, a time limit, no question for a password. The hooks of the vault and `core.fsmonitor` do not run.
//! `--no-overwrite-ignore`: git would otherwise replace an ignored file without a word.

use std::collections::{BTreeMap, HashSet};
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use appkit_core::child::{self, Environment, Leftovers, Run, Start};
use appkit_hub::BoxFuture;
use serde_json::{json, Value};
use tokio::sync::{watch, RwLock};
use tokio::task::JoinHandle;

use crate::config::Env;
use crate::engine::{CallFuture, Engine, Method};

mod own;

/// The folder of the generated rows of figures, below the vault.
const ROWS: &str = "_Telemetry/history";

/// What every git of this module is asked with. Nothing the configuration names is started for the sake of a look
/// (hooks, the file monitor, the housekeeping), and no setting of the person turns the step into another one.
const FIXED: [&str; 18] = [
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.askPass=",
    "-c",
    "core.quotePath=false",
    "-c",
    "gc.auto=0",
    "-c",
    "maintenance.auto=false",
    "-c",
    "submodule.recurse=false",
    "-c",
    "merge.autoStash=false",
    "-c",
    "fetch.writeCommitGraph=false",
];

/// What a git of this module does not inherit: what would point it at another repository or index, and what would ask
/// the person.
const NOT_INHERITED: [&str; 12] = [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_NAMESPACE",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
    "GIT_EXTERNAL_DIFF",
    "GIT_ASKPASS",
    "SSH_ASKPASS",
];

/// How long a question to the checkout may take.
const READ_TIME: Duration = Duration::from_secs(30);
/// How long the look at the server may take.
const FETCH_TIME: Duration = Duration::from_secs(60);
/// How long the move may take: long, because ending it half way leaves files of both versions.
const MOVE_TIME: Duration = Duration::from_secs(10 * 60);
/// The most output of one git that is read (a file of rows is some hundred kilobytes).
const MAX_OUTPUT: usize = 64 * 1024 * 1024;
/// How long the move waits for a write of the hub that is under way.
const WRITE_WAIT: Duration = Duration::from_secs(10);

/// How often the server is asked, and how long a signature is waited for.
#[derive(Debug, Clone, Copy)]
pub struct Timing {
    /// Between two looks.
    pub every: Duration,
    /// After a look that did not come to an end, or that found the vault busy.
    pub retry: Duration,
    /// How long one commit may take to be signed: a program that waits for a passphrase nobody types ends then.
    pub sign: Duration,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            every: Duration::from_secs(3 * 60),
            retry: Duration::from_secs(60),
            sign: READ_TIME,
        }
    }
}

/// Why the hub does not move the vault forward although the server is ahead.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Held {
    /// On this machine the hub only says it (a workstation).
    Machine,
    /// In this vault the hub only says it (a vault of Tricentis).
    Vault,
    /// Another branch than the one of the server is checked out, or none.
    Branch,
    /// A rebase, a merge or the like is under way.
    Busy,
    /// Another git holds the index.
    Locked,
    /// So many commits of this machine are not on the server, and they do not go upon its newest one cleanly.
    OwnCommits(u32),
    /// So many files are changed or untracked.
    Changed(u32),
    /// The vault is being written right now.
    Writing,
    /// Git refused the step or did not finish it.
    Refused,
}

impl Held {
    fn json(self) -> Value {
        let (reason, count) = match self {
            Self::Machine => ("machine", None),
            Self::Vault => ("vault", None),
            Self::Branch => ("branch", None),
            Self::Busy => ("busy", None),
            Self::Locked => ("locked", None),
            Self::OwnCommits(n) => ("own_commits", Some(n)),
            Self::Changed(n) => ("changed", Some(n)),
            Self::Writing => ("writing", None),
            Self::Refused => ("refused", None),
        };
        json!({ "reason": reason, "count": count })
    }

    /// Whether it may be over in a moment.
    fn passes(self) -> bool {
        matches!(self, Self::Locked | Self::Writing)
    }
}

/// What a look at the server came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// The vault is no git repository with an `origin`: there is nothing to follow.
    None,
    /// The first look is not over yet.
    Looking,
    /// The server answered: the vault lies `behind` commits behind it, and `held` says why it stays there.
    Known { behind: u32, held: Option<Held> },
    /// The server was not reached (or git not at all): how far the vault lies behind is not known. `behind` is what the
    /// last look that worked had found and still holds.
    Unknown { reason: &'static str, behind: u32 },
}

/// The last look, and when the server answered last.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Standing {
    pub look: Look,
    /// Milliseconds since 1970 of the last look the server answered.
    pub looked_at: Option<u64>,
}

impl Default for Standing {
    fn default() -> Self {
        Self {
            look: Look::Looking,
            looked_at: None,
        }
    }
}

impl Standing {
    /// `hub.vault_sync`: words of a fixed set, numbers and a time; no folder, no address of the server.
    #[must_use]
    pub fn document(&self) -> Value {
        let (state, behind, held, reason) = match self.look {
            Look::None => ("none", 0, None, None),
            Look::Looking => ("looking", 0, None, None),
            Look::Known { behind, held } => ("known", behind, held, None),
            Look::Unknown { reason, behind } => ("unknown", behind, None, Some(reason)),
        };
        json!({
            "schema": 1,
            "kind": "hub.vault_sync",
            "state": state,
            "behind": behind,
            "held": held.map(Held::json),
            "reason": reason,
            "looked_at": self.looked_at,
        })
    }

    /// Whether the page has something to show: it then shows the time of the look as well, so every look is news.
    fn speaks(&self) -> bool {
        matches!(
            self.look,
            Look::Unknown { .. } | Look::Known { behind: 1.., .. }
        )
    }
}

/// What a git said.
pub(crate) struct Said {
    pub(crate) code: Option<i32>,
    pub(crate) stdout: Vec<u8>,
}

impl Said {
    pub(crate) fn ok(&self) -> bool {
        self.code == Some(0)
    }

    /// The first line, when git ended well and it is not empty.
    pub(crate) fn line(&self) -> Option<String> {
        let text = std::str::from_utf8(&self.stdout).ok()?;
        let line = text.lines().next()?.trim();
        (self.ok() && !line.is_empty()).then(|| line.to_owned())
    }
}

/// Git did not start, took too long or said too much.
#[derive(Debug)]
pub(crate) struct NoAnswer;

/// How a hub follows the server of its vault: the git of this machine, and whether it may move a vault forward.
#[derive(Debug, Clone)]
pub struct VaultSync {
    git: Option<PathBuf>,
    moves: bool,
    timing: Timing,
}

impl VaultSync {
    #[must_use]
    pub fn new(git: Option<PathBuf>, moves: bool, timing: Timing) -> Self {
        Self { git, moves, timing }
    }

    /// The same with another time between the looks.
    #[must_use]
    pub fn with_timing(self, timing: Timing) -> Self {
        Self { timing, ..self }
    }

    /// The git on the `PATH` of the start. A vault is moved forward on a private machine only: `NVIM_MACHINE_ROLE` is
    /// empty or `default`. Any other role, or a machine that looks like one of the work without saying so, is only
    /// told how far its vault lies behind.
    #[must_use]
    pub fn from_env(env: &Env) -> Self {
        let text = |name: &str| {
            env.get(name)
                .map(|v| v.to_string_lossy().trim().to_ascii_lowercase())
                .unwrap_or_default()
        };
        let role = text("NVIM_MACHINE_ROLE");
        let of_the_work =
            text("USERDOMAIN") == "azuread" || text("COMPUTERNAME").starts_with("tri-");
        let moves = role == "default" || (role.is_empty() && !of_the_work);
        let git = crate::repos::status::program_on(env.get("PATH").map(|p| p.as_os_str()), "git");
        Self::new(git, moves, Timing::default())
    }

    /// Follow the server of `vault` until the job is aborted. `gate` is held while files of the vault are replaced
    /// ([`Gated`]); the state goes to `out`.
    pub fn follow(
        self: Arc<Self>,
        vault: PathBuf,
        gate: Arc<RwLock<()>>,
        out: watch::Sender<Standing>,
    ) -> JoinHandle<()> {
        tokio::spawn(async move {
            let mut looked_at = None;
            loop {
                let round = {
                    let (sync, vault, gate) = (Arc::clone(&self), vault.clone(), Arc::clone(&gate));
                    // A task of its own: another vault that is chosen ends this job, never a move half way.
                    tokio::spawn(async move { sync.round(&vault, &gate).await })
                };
                let look = round.await.unwrap_or(Look::Unknown {
                    reason: "failed",
                    behind: 0,
                });
                if matches!(look, Look::Known { .. }) {
                    looked_at = Some(now_ms());
                }
                let now = Standing { look, looked_at };
                out.send_if_modified(|held| {
                    let news = held.look != now.look || now.speaks();
                    *held = now;
                    news
                });
                let again = match look {
                    Look::Unknown { .. } => self.timing.retry,
                    Look::Known { held: Some(h), .. } if h.passes() => self.timing.retry,
                    _ => self.timing.every,
                };
                tokio::time::sleep(again).await;
            }
        })
    }

    /// One look at the server, and the move forward when it may be made.
    pub async fn round(&self, vault: &Path, gate: &RwLock<()>) -> Look {
        if !vault.join(".git").exists() {
            return Look::None;
        }
        if self.git.is_none() {
            return Look::Unknown {
                reason: "no_git",
                behind: 0,
            };
        }
        const FAILED: Look = Look::Unknown {
            reason: "failed",
            behind: 0,
        };
        let origin = match self.read(vault, &["remote", "get-url", "origin"]).await {
            // Exit 2: there is no such remote.
            Ok(said) if said.code == Some(2) => return Look::None,
            Ok(said) => said.line(),
            Err(NoAnswer) => None,
        };
        let Some(origin) = origin else {
            return FAILED;
        };
        let Some(branch) = self.server_branch(vault).await else {
            return FAILED;
        };
        let tracking = format!("refs/remotes/origin/{branch}");
        let refspec = format!("+refs/heads/{branch}:{tracking}");
        let fetched = self
            .git(
                vault,
                &[
                    "fetch",
                    "--quiet",
                    "--no-tags",
                    "--no-prune",
                    "--no-recurse-submodules",
                    "--no-auto-maintenance",
                    // The FETCH_HEAD of the folder belongs to whoever works in it.
                    "--no-write-fetch-head",
                    "origin",
                    &refspec,
                ],
                FETCH_TIME,
            )
            .await;
        let reached = fetched.is_ok_and(|said| said.ok());
        let place = self.place(vault, &tracking).await;
        if !reached {
            return Look::Unknown {
                reason: "unreachable",
                behind: place.map_or(0, |p| p.behind),
            };
        }
        let Some(place) = place else {
            return FAILED;
        };
        if place.behind == 0 {
            return Look::Known {
                behind: 0,
                held: None,
            };
        }
        match self
            .move_forward(vault, gate, &origin, &branch, &place)
            .await
        {
            Ok(()) => {
                eprintln!(
                    "note: the vault followed its server by {} commit(s)",
                    place.behind
                );
                Look::Known {
                    behind: 0,
                    held: None,
                }
            }
            Err(held) => Look::Known {
                behind: place.behind,
                held: Some(held),
            },
        }
    }

    /// The branch of the server: what its `HEAD` names in this clone. A clone made by `remote add` does not know that:
    /// then `main`, or the branch checked out here when the server is known to have that one and no `main`.
    async fn server_branch(&self, vault: &Path) -> Option<String> {
        let served = "refs/remotes/origin/";
        let head = format!("{served}HEAD");
        if let Some(named) = self.names(vault, &head, served).await? {
            return Some(named);
        }
        if self.commit(vault, &format!("{served}main")).await.is_none()
            && let Some(here) = self.names(vault, "HEAD", "refs/heads/").await?
            && self
                .commit(vault, &format!("{served}{here}"))
                .await
                .is_some()
        {
            return Some(here);
        }
        Some("main".to_owned())
    }

    /// The branch below `prefix` a symbolic ref names, when it has a plain name.
    async fn names(&self, vault: &Path, symbolic: &str, prefix: &str) -> Option<Option<String>> {
        let said = self
            .read(vault, &["symbolic-ref", "--quiet", symbolic])
            .await
            .ok()?;
        Some(
            said.line()
                .and_then(|line| line.strip_prefix(prefix).map(str::to_owned))
                .filter(|b| crate::repos::status::plain_branch(b) && !b.starts_with('-')),
        )
    }

    async fn commit(&self, vault: &Path, name: &str) -> Option<String> {
        let name = format!("{name}^{{commit}}");
        self.read(vault, &["rev-parse", "--verify", "--quiet", &name])
            .await
            .ok()?
            .line()
            .filter(|sha| is_sha(sha))
    }

    async fn place(&self, vault: &Path, tracking: &str) -> Option<Place> {
        let here = self.commit(vault, "HEAD").await?;
        let there = self.commit(vault, tracking).await?;
        let range = format!("{here}...{there}");
        let line = self
            .read(vault, &["rev-list", "--left-right", "--count", &range])
            .await
            .ok()?
            .line()?;
        let mut counts = line.split_whitespace().map(str::parse::<u32>);
        Some(Place {
            here,
            there,
            ahead: counts.next()?.ok()?,
            behind: counts.next()?.ok()?,
        })
    }

    async fn move_forward(
        &self,
        vault: &Path,
        gate: &RwLock<()>,
        origin: &str,
        branch: &str,
        place: &Place,
    ) -> Result<(), Held> {
        if !self.moves {
            return Err(Held::Machine);
        }
        if of_tricentis(vault, origin) {
            return Err(Held::Vault);
        }
        let refused = |_: NoAnswer| Held::Refused;
        let head = self
            .read(vault, &["symbolic-ref", "--quiet", "HEAD"])
            .await
            .map_err(refused)?;
        let git_dir = self
            .read(vault, &["rev-parse", "--absolute-git-dir"])
            .await
            .map_err(refused)?
            .line()
            .map(PathBuf::from)
            .ok_or(Held::Refused)?;
        // Before the branch: a rebase detaches the head, and is the better word for it.
        if under_way(&git_dir) {
            return Err(Held::Busy);
        }
        if head.line().as_deref() != Some(&*format!("refs/heads/{branch}")) {
            return Err(Held::Branch);
        }
        let mut target = place.there.clone();
        if place.ahead > 0 {
            // Not for a vault that stays where it is anyway: the commits would be made for nothing.
            let changed = self.changed(vault).await.map_err(refused)?;
            if changed > 0 {
                return Err(Held::Changed(changed));
            }
            target = self
                .upon_the_server(vault, place)
                .await
                .ok_or(Held::OwnCommits(place.ahead))?;
        }
        // From here to the end no write of the hub: git looks at the files first and replaces them after.
        let Ok(_quiet) = tokio::time::timeout(WRITE_WAIT, gate.write()).await else {
            return Err(Held::Writing);
        };
        if git_dir.join("index.lock").exists() {
            return Err(Held::Locked);
        }
        let changed = self.changed(vault).await.map_err(refused)?;
        if changed > 0 {
            return Err(Held::Changed(changed));
        }
        if place.ahead > 0 {
            // Somebody committed while the commits were made anew: the next look counts that one too.
            if self.commit(vault, "HEAD").await.as_deref() != Some(&*place.here) {
                return Err(Held::Writing);
            }
            if self
                .in_the_way(vault, place, &target)
                .await
                .map_err(refused)?
            {
                return Err(Held::Refused);
            }
        }
        let rows = self
            .rows(vault, place, &target)
            .await
            .map_err(refused)?
            .ok_or(Held::OwnCommits(place.ahead))?;
        self.apply(vault, &git_dir, place, &target, rows).await
    }

    /// How many files hold the move up: every changed or untracked one but the generated rows.
    async fn changed(&self, vault: &Path) -> Result<u32, NoAnswer> {
        let said = self
            .read(
                vault,
                &[
                    "status",
                    "--porcelain=v1",
                    "-z",
                    "--no-renames",
                    "--untracked-files=all",
                    "--ignore-submodules=none",
                ],
            )
            .await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        let holding = said
            .stdout
            .split(|b| *b == 0)
            .filter(|entry| !entry.is_empty())
            .filter(|entry| !is_generated_change(entry))
            .count();
        Ok(u32::try_from(holding).unwrap_or(u32::MAX))
    }

    /// Whether a file the move adds would replace one that is there. Only an ignored one can be (`changed` counts every
    /// other); `merge --ff-only` looks after that itself, `read-tree` does not.
    async fn in_the_way(
        &self,
        vault: &Path,
        place: &Place,
        target: &str,
    ) -> Result<bool, NoAnswer> {
        let said = self
            .read(
                vault,
                &[
                    "diff-tree",
                    "-r",
                    "-z",
                    "--no-renames",
                    "--name-only",
                    "--diff-filter=A",
                    &place.here,
                    target,
                ],
            )
            .await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        let (vault, tracked) = (vault.to_owned(), self.tracked(vault).await?);
        tokio::task::spawn_blocking(move || {
            said.stdout
                .split(|b| *b == 0)
                .filter(|path| !path.is_empty())
                .map(|path| String::from_utf8_lossy(path).into_owned())
                .filter(|path| !is_rows(path))
                .any(|path| is_occupied(&vault, &path, &tracked))
        })
        .await
        .map_err(|_| NoAnswer)
    }

    /// Every path of the index.
    async fn tracked(&self, vault: &Path) -> Result<HashSet<String>, NoAnswer> {
        let said = self.read(vault, &["ls-files", "-z"]).await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        Ok(said
            .stdout
            .split(|b| *b == 0)
            .map(|path| String::from_utf8_lossy(path).into_owned())
            .collect())
    }

    /// The files of rows the move changes or adds, with every version that has a say in them. None when it would take
    /// one away that commits of this machine made: rows that are only here would go with it.
    async fn rows(
        &self,
        vault: &Path,
        place: &Place,
        target: &str,
    ) -> Result<Option<Vec<Rows>>, NoAnswer> {
        let said = self
            .read(
                vault,
                &[
                    "diff-tree",
                    "-r",
                    "-z",
                    "--no-renames",
                    &place.here,
                    target,
                    "--",
                    ROWS,
                ],
            )
            .await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        if place.ahead > 0 && takes_rows_away(&said.stdout) {
            return Ok(None);
        }
        let incoming = changes_of(&said.stdout);
        if incoming.is_empty() {
            return Ok(Some(Vec::new()));
        }
        // What both sides come from: a row that is in no commit of the server, but in one of this machine that is left
        // out as landed, is a row only this machine has.
        let both = if place.ahead == 0 {
            place.here.clone()
        } else {
            self.read(vault, &["merge-base", &place.here, &place.there])
                .await?
                .line()
                .ok_or(NoAnswer)?
        };
        let staged = self.staged(vault).await?;
        let mut rows = Vec::new();
        for (path, server) in incoming {
            let old = self.blob(vault, &format!("{both}:{path}")).await?;
            let new = self.blob(vault, &server.sha).await?.ok_or(NoAnswer)?;
            let before = staged.get(&path).cloned();
            let index = match &before {
                Some(entry) => self.blob(vault, &entry.sha).await?,
                None => None,
            };
            rows.push(Rows {
                path,
                server,
                before,
                old: old.unwrap_or_default(),
                new,
                index: index.unwrap_or_default(),
            });
        }
        Ok(Some(rows))
    }

    /// The entries of the index below the folder of the rows.
    async fn staged(&self, vault: &Path) -> Result<BTreeMap<String, Entry>, NoAnswer> {
        let said = self
            .read(vault, &["ls-files", "--stage", "-z", "--", ROWS])
            .await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        Ok(entries_of(&said.stdout))
    }

    /// The bytes of a blob; none when there is no such one.
    async fn blob(&self, vault: &Path, name: &str) -> Result<Option<Vec<u8>>, NoAnswer> {
        let said = self.read(vault, &["cat-file", "blob", name]).await?;
        Ok(said.ok().then_some(said.stdout))
    }

    /// Bring the rows together, tell the index, move. What a failed step changed is put back.
    async fn apply(
        &self,
        vault: &Path,
        git_dir: &Path,
        place: &Place,
        target: &str,
        rows: Vec<Rows>,
    ) -> Result<(), Held> {
        let rows = Arc::new(rows);
        let written = {
            let (vault, git_dir, rows) = (vault.to_owned(), git_dir.to_owned(), Arc::clone(&rows));
            tokio::task::spawn_blocking(move || write_rows(&vault, &git_dir, &rows)).await
        };
        let (written, whole) = written.map_err(|_| Held::Refused)?;
        let mut moved = false;
        if whole {
            moved =
                self.set_index(vault, &rows).await && self.step(vault, place, target, &rows).await;
            // What git says of itself counts less than where the head is.
            if !moved {
                moved = self.commit(vault, "HEAD").await.as_deref() == Some(target);
            }
        }
        if moved {
            return Ok(());
        }
        if !whole || self.put_index_back(vault, place, &rows).await {
            let (vault, git_dir) = (vault.to_owned(), git_dir.to_owned());
            let _ = tokio::task::spawn_blocking(move || put_rows_back(&vault, &git_dir, &written))
                .await;
        }
        Err(if whole { Held::Refused } else { Held::Writing })
    }

    /// The files, the index and the branch go to `target`.
    async fn step(&self, vault: &Path, place: &Place, target: &str, rows: &[Rows]) -> bool {
        let done = |said: Result<Said, NoAnswer>| said.is_ok_and(|said| said.ok());
        if place.ahead == 0 {
            let merge = [
                "merge",
                "--ff-only",
                "--no-overwrite-ignore",
                "--no-autostash",
                "--no-stat",
                "--quiet",
                target,
            ];
            return done(self.git(vault, &merge, MOVE_TIME).await);
        }
        // `merge` does this itself: a file that was only touched counts as changed otherwise. It ends with 1 while rows
        // are changed.
        let _ = self.read(vault, &["update-index", "-q", "--refresh"]).await;
        let files = ["read-tree", "-m", "-u", &*place.here, target];
        if !done(self.git(vault, &files, MOVE_TIME).await) {
            return false;
        }
        let branch = [
            "update-ref",
            "-m",
            "tasks-hub: the commits of this machine upon those of the server",
            "HEAD",
            target,
            &*place.here,
        ];
        if done(self.read(vault, &branch).await) {
            return true;
        }
        // Another git set the branch: its commit holds the index as it was then, and the files stay with it. Else they
        // go back to the commit that is still checked out, the entries of the rows first: git goes back over a changed
        // file only when its entry is there already.
        if self.commit(vault, "HEAD").await.as_deref() == Some(&*place.here)
            && self.put_index_back(vault, place, rows).await
        {
            let back = ["read-tree", "-m", "-u", target, &*place.here];
            let _ = self.git(vault, &back, MOVE_TIME).await;
        }
        false
    }

    /// Set the entry of every file of rows to the version of the server.
    async fn set_index(&self, vault: &Path, rows: &[Rows]) -> bool {
        self.update_index(vault, rows.iter().map(|r| (&*r.path, Some(&r.server))))
            .await
    }

    /// Put the entries back that are still the ones this module set. Another git may have committed in between: then
    /// what its commit holds is right, not what the index held before.
    async fn put_index_back(&self, vault: &Path, place: &Place, rows: &[Rows]) -> bool {
        if rows.is_empty() {
            return true;
        }
        let (Some(head), Ok(now)) = (self.commit(vault, "HEAD").await, self.staged(vault).await)
        else {
            return false;
        };
        let committed = if head == place.here {
            None
        } else {
            match self
                .read(vault, &["ls-tree", "-r", "-z", &head, "--", ROWS])
                .await
            {
                Ok(said) if said.ok() => Some(entries_of(&said.stdout)),
                _ => return false,
            }
        };
        let mine = rows
            .iter()
            .filter(|r| now.get(&r.path) == Some(&r.server))
            .map(|r| {
                let before = match &committed {
                    Some(tree) => tree.get(&r.path),
                    None => r.before.as_ref(),
                };
                (&*r.path, before)
            });
        self.update_index(vault, mine).await
    }

    async fn update_index<'a>(
        &self,
        vault: &Path,
        entries: impl Iterator<Item = (&'a str, Option<&'a Entry>)>,
    ) -> bool {
        let (mut set, mut gone) = (Vec::new(), Vec::new());
        for (path, entry) in entries {
            match entry {
                Some(e) => set.push(format!("{},{},{path}", e.mode, e.sha)),
                None => gone.push(path),
            }
        }
        if !set.is_empty() {
            let mut args = vec!["update-index", "--add"];
            for entry in &set {
                args.extend(["--cacheinfo", entry]);
            }
            if !self.read(vault, &args).await.is_ok_and(|s| s.ok()) {
                return false;
            }
        }
        if !gone.is_empty() {
            let mut args = vec!["update-index", "--force-remove", "--"];
            args.extend(gone);
            if !self.read(vault, &args).await.is_ok_and(|s| s.ok()) {
                return false;
            }
        }
        true
    }

    async fn read(&self, vault: &Path, args: &[&str]) -> Result<Said, NoAnswer> {
        self.git(vault, args, READ_TIME).await
    }

    fn git<'a>(
        &'a self,
        vault: &'a Path,
        args: &'a [&'a str],
        timeout: Duration,
    ) -> BoxFuture<'a, Result<Said, NoAnswer>> {
        self.git_with(vault, args, timeout, Vec::new(), &[])
    }

    /// The same with bytes for its stdin and variables of its own.
    fn git_with<'a>(
        &'a self,
        vault: &'a Path,
        args: &'a [&'a str],
        timeout: Duration,
        stdin: Vec<u8>,
        more: &'a [(&'a str, &'a str)],
    ) -> BoxFuture<'a, Result<Said, NoAnswer>> {
        Box::pin(async move {
            let program = self.git.as_ref().ok_or(NoAnswer)?;
            let label = "tasks-hub vault sync (git)";
            run_git(program, label, vault, args, timeout, stdin, more).await
        })
    }
}

/// Run `program` (a git) in `dir`, the way the head of this module says. `more`: variables of this call.
pub(crate) async fn run_git(
    program: &Path,
    label: &'static str,
    dir: &Path,
    args: &[&str],
    timeout: Duration,
    stdin: Vec<u8>,
    more: &[(&str, &str)],
) -> Result<Said, NoAnswer> {
    let start = Start::new(label, program)
        .args(FIXED)
        .args(args.iter().copied())
        .cwd(dir)
        // The environment of the person: git finds its settings and the login of `gh` there.
        .env(Environment::Inherited {
            set: [
                ("GIT_TERMINAL_PROMPT", "0"),
                ("GCM_INTERACTIVE", "never"),
                ("GH_PROMPT_DISABLED", "1"),
                ("SSH_ASKPASS_REQUIRE", "never"),
                ("GIT_OPTIONAL_LOCKS", "0"),
                ("GIT_LITERAL_PATHSPECS", "1"),
            ]
            .iter()
            // The later of two of one name counts.
            .chain(more)
            .map(|(name, value)| (name.into(), value.into()))
            .collect(),
            remove: NOT_INHERITED.iter().map(Into::into).collect(),
        });
    let said = child::run(Run {
        start,
        stdin,
        timeout,
        max_stdout: MAX_OUTPUT,
        max_stderr: 1024 * 1024,
        leftovers: Leftovers::End,
    })
    .await
    .map_err(|_| NoAnswer)?;
    Ok(Said {
        code: said.code,
        stdout: said.stdout,
    })
}

/// Where the checkout and the server stand.
struct Place {
    here: String,
    there: String,
    ahead: u32,
    behind: u32,
}

/// An entry of the index or of a tree.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Entry {
    mode: String,
    sha: String,
}

/// One file of rows the server changed.
struct Rows {
    path: String,
    /// The entry of the server.
    server: Entry,
    /// The entry the index held before; none: it is new to this machine.
    before: Option<Entry>,
    /// The version of the commit that is checked out (empty when there is none), of the server and of the index.
    old: Vec<u8>,
    new: Vec<u8>,
    index: Vec<u8>,
}

/// A file [`write_rows`] wrote: what was there (none: nothing) and what is there now.
struct Written {
    file: PathBuf,
    before: Option<Vec<u8>>,
    after: Vec<u8>,
}

fn is_sha(text: &str) -> bool {
    text.len() >= 40 && text.bytes().all(|b| b.is_ascii_hexdigit())
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
}

/// A vault (or any repository) of the work, by the name of its folder or of its repository.
pub(crate) fn of_tricentis(vault: &Path, origin: &str) -> bool {
    let named = |text: &str| text.to_ascii_lowercase().contains("tricentis");
    let last = origin
        .trim_end_matches(['/', '\\'])
        .rsplit(['/', '\\', ':'])
        .next()
        .unwrap_or_default();
    vault
        .file_name()
        .is_some_and(|name| named(&name.to_string_lossy()))
        || named(last)
}

/// Whether a rebase, a merge or the like is under way in the checkout of `git_dir`.
fn under_way(git_dir: &Path) -> bool {
    [
        "rebase-merge",
        "rebase-apply",
        "sequencer",
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_LOG",
    ]
    .iter()
    .any(|name| git_dir.join(name).exists())
}

/// Whether `path` (from the root of the vault, with `/`) is a file of generated rows.
fn is_rows(path: &str) -> bool {
    path.strip_prefix(ROWS)
        .and_then(|rest| rest.strip_prefix('/'))
        .is_some_and(|name| {
            !name.contains('/') && !name.starts_with('.') && name.ends_with(".jsonl")
        })
}

/// Whether an entry of `git status --porcelain=v1 -z` (`XY path`) does not hold the move up: a file of rows that was
/// written or added (one that was deleted or is in conflict does), or the lock such a file is written under.
fn is_generated_change(entry: &[u8]) -> bool {
    let Some((state, path)) = std::str::from_utf8(entry)
        .ok()
        .and_then(|text| text.split_at_checked(3))
    else {
        return false;
    };
    let lock = path
        .strip_prefix(ROWS)
        .and_then(|rest| rest.strip_prefix("/."))
        .is_some_and(|name| name.ends_with(".jsonl.lock") && !name.contains('/'));
    match state {
        "?? " => lock || is_rows(path),
        " M " | "M  " | "MM " | "A  " | "AM " => is_rows(path),
        _ => false,
    }
}

/// Whether a file or a link stands where `path` would come: there, or in the place of one of its folders. One the index
/// holds is none in the way (git knows it and takes it away itself).
fn is_occupied(vault: &Path, path: &str, tracked: &HashSet<String>) -> bool {
    let ends = path
        .match_indices('/')
        .map(|(at, _)| at)
        .chain([path.len()]);
    for end in ends {
        let part = &path[..end];
        match std::fs::symlink_metadata(vault.join(part)) {
            // Nothing there: nothing below it either.
            Err(_) => return false,
            Ok(meta) if meta.is_dir() && end < path.len() => {}
            // A folder in the place of the file: git would take it away with every ignored file in it.
            Ok(meta) if meta.is_dir() => {
                return std::fs::read_dir(vault.join(part))
                    .map_or(true, |mut all| all.next().is_some())
            }
            Ok(_) => return !tracked.contains(part),
        }
    }
    false
}

/// Whether a `git diff-tree -r -z` takes a file of rows away.
fn takes_rows_away(raw: &[u8]) -> bool {
    let mut parts = raw.split(|b| *b == 0);
    while let (Some(head), Some(path)) = (parts.next(), parts.next()) {
        if head.ends_with(b" D") && is_rows(&String::from_utf8_lossy(path)) {
            return true;
        }
    }
    false
}

/// The files of rows a `git diff-tree -r -z` says were added or modified, with their new entry. One that was deleted
/// (or is no plain file) is left to git, which refuses to touch a changed file.
fn changes_of(raw: &[u8]) -> Vec<(String, Entry)> {
    let mut parts = raw
        .split(|b| *b == 0)
        .map(|part| String::from_utf8_lossy(part));
    let mut out = Vec::new();
    while let (Some(head), Some(path)) = (parts.next(), parts.next()) {
        let words: Vec<&str> = head.trim_start_matches(':').split(' ').collect();
        if let [_, mode, _, sha, "A" | "M"] = words.as_slice()
            && mode.starts_with("100")
            && is_rows(&path)
        {
            out.push((
                path.into_owned(),
                Entry {
                    mode: (*mode).to_owned(),
                    sha: (*sha).to_owned(),
                },
            ));
        }
    }
    out
}

/// The entries of `git ls-files --stage -z` (`mode sha stage<tab>path`) or `git ls-tree -r -z` (`mode blob sha<tab>path`).
fn entries_of(raw: &[u8]) -> BTreeMap<String, Entry> {
    raw.split(|b| *b == 0)
        .filter_map(|part| {
            let text = std::str::from_utf8(part).ok()?;
            let (head, path) = text.split_once('\t')?;
            let mut words = head.split(' ');
            let mode = words.next()?.to_owned();
            let sha = words.find(|word| is_sha(word))?.to_owned();
            Some((path.to_owned(), Entry { mode, sha }))
        })
        .collect()
}

fn lines(bytes: &[u8]) -> impl Iterator<Item = &[u8]> {
    bytes
        .split(|b| *b == b'\n')
        .map(|line| line.strip_suffix(b"\r").unwrap_or(line))
        .filter(|line| !line.is_empty())
}

/// The rows of the server and below them every row only this machine has (in the file or in the index): a row that is
/// neither in the version both come from (`old`) nor in the one of the server (`new`). A row the server took out is out.
/// The order of the rows says nothing: the reader takes the later of two rows of a day and area.
fn merged_rows(old: &[u8], new: &[u8], here: &[&[u8]]) -> Vec<u8> {
    let mut known: HashSet<&[u8]> = lines(old).chain(lines(new)).collect();
    let mut out = new.to_vec();
    for line in here.iter().flat_map(|bytes| lines(bytes)) {
        if known.insert(line) {
            if !out.is_empty() && !out.ends_with(b"\n") {
                out.push(b'\n');
            }
            out.extend_from_slice(line);
            out.push(b'\n');
        }
    }
    out
}

/// The lock the writers of a file of rows take (`lib.nvim.fs.with_lock`): `.<name>.lock` beside the file, made
/// exclusively, with the process id and a token of this one acquisition. One that is held is never taken over here.
struct RowLock {
    path: PathBuf,
    token: String,
}

impl RowLock {
    fn take(file: &Path) -> std::io::Result<Self> {
        static COUNT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        // Keyed by the file the path resolves to, as the other writers do it.
        let real = match file.canonicalize() {
            Ok(real) => real,
            Err(_) => {
                let folder = file.parent().ok_or(std::io::ErrorKind::InvalidInput)?;
                folder
                    .canonicalize()?
                    .join(file.file_name().ok_or(std::io::ErrorKind::InvalidInput)?)
            }
        };
        let name = real
            .file_name()
            .ok_or(std::io::ErrorKind::InvalidInput)?
            .to_string_lossy();
        let path = real.with_file_name(format!(".{name}.lock"));
        let token = format!(
            "{}\n{}-{}",
            std::process::id(),
            now_ms(),
            COUNT.fetch_add(1, std::sync::atomic::Ordering::Relaxed)
        );
        let until = std::time::Instant::now() + Duration::from_secs(2);
        loop {
            match std::fs::File::create_new(&path) {
                Ok(mut made) => {
                    let lock = Self { path, token };
                    made.write_all(lock.token.as_bytes())?;
                    return Ok(lock);
                }
                Err(e) if std::time::Instant::now() > until => return Err(e),
                Err(_) => std::thread::sleep(Duration::from_millis(20)),
            }
        }
    }
}

impl Drop for RowLock {
    fn drop(&mut self) {
        // Only while it is ours: one that was taken over belongs to its successor.
        if std::fs::read(&self.path).is_ok_and(|held| held == self.token.as_bytes()) {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

/// The bytes of a file, none when it is not there. A link or a folder in its place is an error.
fn bytes_of(file: &Path) -> std::io::Result<Option<Vec<u8>>> {
    match std::fs::symlink_metadata(file) {
        Ok(meta) if meta.is_file() => std::fs::read(file).map(Some),
        Ok(_) => Err(std::io::ErrorKind::InvalidData.into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

/// Replace a file as a whole. The new bytes wait in the folder of git, so that nothing is left in the vault when the
/// hub ends in between.
fn replace(git_dir: &Path, file: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let waiting = git_dir.join("tasks-hub-rows.tmp");
    {
        let mut out = std::fs::File::create(&waiting)?;
        out.write_all(bytes)?;
        out.sync_all()?;
    }
    std::fs::rename(&waiting, file).inspect_err(|_| {
        let _ = std::fs::remove_file(&waiting);
    })
}

/// Write every file of rows brought together, each under its lock. What was written, and whether all of them were.
fn write_rows(vault: &Path, git_dir: &Path, rows: &[Rows]) -> (Vec<Written>, bool) {
    let mut written = Vec::new();
    for row in rows {
        let file = vault.join(&row.path);
        let step = || -> std::io::Result<Option<Written>> {
            if let Some(folder) = file.parent() {
                std::fs::create_dir_all(folder)?;
            }
            let _lock = RowLock::take(&file)?;
            let before = bytes_of(&file)?;
            let after = merged_rows(
                &row.old,
                &row.new,
                &[before.as_deref().unwrap_or_default(), &row.index],
            );
            if before.as_deref() == Some(&*after) {
                return Ok(None);
            }
            replace(git_dir, &file, &after)?;
            Ok(Some(Written {
                file: file.clone(),
                before,
                after,
            }))
        };
        match step() {
            Ok(done) => written.extend(done),
            Err(_) => return (written, false),
        }
    }
    (written, true)
}

/// Put back what [`write_rows`] wrote, where nobody wrote after it. A file that cannot be put back keeps the rows of
/// both sides.
fn put_rows_back(vault: &Path, git_dir: &Path, written: &[Written]) {
    debug_assert!(written.iter().all(|w| w.file.starts_with(vault)));
    for one in written {
        let step = || -> std::io::Result<()> {
            let _lock = RowLock::take(&one.file)?;
            if bytes_of(&one.file)?.as_deref() != Some(&*one.after) {
                return Ok(());
            }
            match &one.before {
                Some(bytes) => replace(git_dir, &one.file, bytes),
                None => std::fs::remove_file(&one.file),
            }
        };
        let _ = step();
    }
}

/// The engine of a vault that is moved forward: a write waits while files of the vault are replaced, and the move waits
/// for a write that is under way.
pub struct Gated {
    inner: Arc<dyn Engine>,
    gate: Arc<RwLock<()>>,
}

impl Gated {
    #[must_use]
    pub fn new(inner: Arc<dyn Engine>, gate: Arc<RwLock<()>>) -> Self {
        Self { inner, gate }
    }
}

impl Engine for Gated {
    fn call<'a>(&'a self, method: Method, params: Option<&'a Value>) -> CallFuture<'a> {
        if !method.writes() {
            return self.inner.call(method, params);
        }
        Box::pin(async move {
            let _writing = self.gate.read().await;
            self.inner.call(method, params).await
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(bytes: &[u8]) -> &str {
        std::str::from_utf8(bytes).unwrap()
    }

    #[test]
    fn rows_of_both_sides_come_together_and_what_the_server_took_out_is_out() {
        let merged = merged_rows(
            b"a\nb\n",
            b"b\nserver",
            &[b"a\r\nb\r\nhere\r\n", b"staged\nhere\n"],
        );
        assert_eq!(text(&merged), "b\nserver\nhere\nstaged\n");
        // Nothing of its own: the bytes of the server, as they are.
        assert_eq!(
            text(&merged_rows(b"a\n", b"a\r\nb", &[b"a\n", b""])),
            "a\r\nb"
        );
        assert_eq!(text(&merged_rows(b"", b"", &[b"here\n"])), "here\n");
    }

    #[test]
    fn only_written_rows_and_their_locks_do_not_hold_the_move_up() {
        for entry in [
            " M _Telemetry/history/2026-12.jsonl",
            "MM _Telemetry/history/learn-2026-12.jsonl",
            "?? _Telemetry/history/2027-01.jsonl",
            "?? _Telemetry/history/.2027-01.jsonl.lock",
        ] {
            assert!(is_generated_change(entry.as_bytes()), "{entry}");
        }
        for entry in [
            " D _Telemetry/history/2026-12.jsonl",
            "UU _Telemetry/history/2026-12.jsonl",
            " M _Telemetry/history/notes.md",
            " M _Telemetry/history/old/2026-12.jsonl",
            " M _Telemetry/other/2026-12.jsonl",
            " M x/_Telemetry/history/2026-12.jsonl",
            " M _Telemetry/history/.2027-01.jsonl.lock",
            "?? a",
            "?",
        ] {
            assert!(!is_generated_change(entry.as_bytes()), "{entry}");
        }
        assert!(!is_generated_change(b"?? \xff.jsonl"));
    }

    struct Answers;

    impl Engine for Answers {
        fn call<'a>(&'a self, _: Method, _: Option<&'a Value>) -> CallFuture<'a> {
            Box::pin(async {
                Ok(crate::engine::Reply {
                    kind: "x".to_owned(),
                    text: "{}".to_owned(),
                })
            })
        }
    }

    #[tokio::test]
    async fn a_write_waits_while_files_are_replaced_and_a_read_does_not() {
        use crate::engine::Calls;
        let gate = Arc::new(RwLock::new(()));
        let engine = Gated::new(Arc::new(Answers), Arc::clone(&gate));
        let replacing = gate.write().await;
        assert!(engine.call(Calls::List, None).await.is_ok());
        let mut write = std::pin::pin!(engine.call(Calls::Ops, None));
        let waited = tokio::time::timeout(Duration::from_millis(100), &mut write).await;
        assert!(waited.is_err(), "the write did not wait");
        drop(replacing);
        assert!(write.await.is_ok());
    }

    #[test]
    fn a_vault_of_the_work_is_known_by_its_folder_or_its_repository() {
        for (vault, origin) in [
            ("/r/tricentis-vault", "https://example.invalid/me/x.git"),
            ("/r/work", "https://example.invalid/me/Tricentis-vault.git"),
            ("/r/work", "git@example.invalid:tricentis-vault"),
        ] {
            assert!(of_tricentis(Path::new(vault), origin), "{vault} {origin}");
        }
        assert!(!of_tricentis(
            Path::new("/r/tasks-vault"),
            "https://example.invalid/me/tasks-vault.git"
        ));
    }
}
