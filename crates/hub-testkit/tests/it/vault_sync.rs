//! The vault follows its server (`tasks_hub::vault_sync`), with the real `git` of the machine and three folders of the
//! test's own: a bare repository (the server), a clone that pushes to it (another machine) and the vault. No other
//! repository is touched, and the settings of the person do not reach the git of the tests.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use hub_testkit::scratch::Scratch;
use serde_json::json;
use tasks_hub::config::Env;
use tasks_hub::vault_sync::{Held, Look, Standing, Timing, VaultSync};
use tokio::sync::{watch, RwLock};

const ROWS: &str = "_Telemetry/history/2026-12.jsonl";
const NEXT_ROWS: &str = "_Telemetry/history/2027-01.jsonl";
const TASK: &str = "a.nvim/ROADMAP/tasks/x.md";
const MONTHS: [&str; 2] = [ROWS, NEXT_ROWS];

pub(crate) fn git_program() -> PathBuf {
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    std::env::split_paths(&std::env::var_os("PATH").expect("a PATH"))
        .map(|dir| dir.join(name))
        .find(|file| file.is_file())
        .expect("git is on the PATH: these tests need it")
}

/// Run git in `dir` and give its output; a failure fails the test.
pub(crate) fn git(dir: &Path, args: &[&str]) -> String {
    let out = std::process::Command::new(git_program())
        .args(args)
        .current_dir(dir)
        .env("GIT_CONFIG_NOSYSTEM", "1")
        .env("GIT_CONFIG_GLOBAL", dir.join("no-such-file"))
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8(out.stdout).unwrap()
}

/// What a repository of the tests is set to, whatever the machine says: plain bytes, unsigned, hooks of its own.
pub(crate) fn settle(dir: &Path) {
    let hooks = dir.join(".git").join("hooks");
    for (name, value) in [
        ("user.name", "Test"),
        ("user.email", "test@example.invalid"),
        ("commit.gpgsign", "false"),
        ("core.autocrlf", "false"),
        ("core.hooksPath", &*hooks.to_string_lossy()),
    ] {
        git(dir, &["config", name, value]);
    }
    // The git of the hub reads the settings of the person: a test signs nothing with their key.
    git(dir, &["config", "commit.gpgsign", "false"]);
    git(dir, &["config", "gpg.format", "openpgp"]);
}

pub(crate) fn write(dir: &Path, name: &str, text: &str) {
    let file = dir.join(name);
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(file, text).unwrap();
}

fn read(dir: &Path, name: &str) -> String {
    std::fs::read_to_string(dir.join(name)).unwrap()
}

/// Whether the file holds `text` by now, for a loop that waits while the job works. Git replaces a file by removing it
/// and writing it anew: in between there is none (Windows may refuse to open one that is going), and that is "not yet".
/// The loop has its own end.
fn holds(dir: &Path, name: &str, text: &str) -> bool {
    std::fs::read(dir.join(name)).is_ok_and(|bytes| bytes == text.as_bytes())
}

pub(crate) fn commit_all(dir: &Path, message: &str) {
    git(dir, &["add", "--all", "--force"]);
    git(dir, &["commit", "--quiet", "-m", message]);
}

/// A server and another machine beside `vault`, which holds files already: they become the first commit of all three.
/// Answers the clone of the other machine.
pub(crate) fn with_server(dir: &Path, vault: &Path) -> PathBuf {
    let (server, other) = (dir.join("server.git"), dir.join("other"));
    git(vault, &["init", "--quiet", "--initial-branch=main"]);
    settle(vault);
    commit_all(vault, "first");
    git(
        dir,
        &[
            "clone",
            "--quiet",
            "--bare",
            &vault.to_string_lossy(),
            "server.git",
        ],
    );
    git(
        vault,
        &["remote", "add", "origin", &server.to_string_lossy()],
    );
    git(vault, &["fetch", "--quiet"]);
    git(
        dir,
        &["clone", "--quiet", &server.to_string_lossy(), "other"],
    );
    settle(&other);
    other
}

struct Rig {
    dir: Scratch,
    vault: PathBuf,
    other: PathBuf,
    sync: VaultSync,
    gate: RwLock<()>,
}

fn sync(moves: bool) -> VaultSync {
    VaultSync::new(Some(git_program()), moves, Timing::default())
}

fn rig(name: &str) -> Rig {
    rig_in(name, "vault")
}

fn rig_in(name: &str, folder: &str) -> Rig {
    let dir = Scratch::new(&format!("vault-sync-{name}"));
    let vault = dir.join(folder);
    write(&vault, TASK, "one\n");
    write(&vault, ROWS, "{\"a\":1}\n{\"b\":1}\n");
    write(&vault, ".gitignore", "*.private\n");
    let other = with_server(&dir, &vault);
    Rig {
        dir,
        vault,
        other,
        sync: sync(true),
        gate: RwLock::new(()),
    }
}

impl Rig {
    async fn round(&self) -> Look {
        self.sync.round(&self.vault, &self.gate).await
    }

    /// A commit of the other machine, on the server.
    fn served(&self, files: &[(&str, &str)]) {
        for (name, text) in files {
            write(&self.other, name, text);
        }
        commit_all(&self.other, "of the other machine");
        git(&self.other, &["push", "--quiet", "origin", "main"]);
    }

    fn head(&self) -> String {
        git(&self.vault, &["rev-parse", "HEAD"])
    }

    fn status(&self) -> String {
        git(
            &self.vault,
            &["status", "--porcelain=v1", "--untracked-files=all"],
        )
    }

    /// Every file of the vault with its bytes, and what the index and the head say: what may not change.
    fn everything(&self) -> (BTreeMap<PathBuf, Vec<u8>>, String, String) {
        fn walk(dir: &Path, into: &mut BTreeMap<PathBuf, Vec<u8>>) {
            for entry in std::fs::read_dir(dir).unwrap().map(Result::unwrap) {
                let path = entry.path();
                if entry.file_name() == ".git" {
                    continue;
                }
                if path.is_dir() {
                    walk(&path, into);
                } else {
                    into.insert(path.clone(), std::fs::read(&path).unwrap());
                }
            }
        }
        let mut files = BTreeMap::new();
        walk(&self.vault, &mut files);
        (
            files,
            git(&self.vault, &["ls-files", "--stage"]),
            self.head(),
        )
    }

    /// A round that is held up by `held` with the server `behind` commits ahead, and changes nothing.
    async fn stays(&self, behind: u32, held: Held) {
        let before = self.everything();
        assert_eq!(
            self.round().await,
            Look::Known {
                behind,
                held: Some(held)
            }
        );
        assert!(self.everything() == before, "{held:?}: the vault changed");
    }
}

const CURRENT: Look = Look::Known {
    behind: 0,
    held: None,
};

fn sorted(text: &str) -> Vec<&str> {
    let mut lines: Vec<&str> = text.lines().collect();
    lines.sort_unstable();
    lines
}

#[tokio::test]
async fn commits_of_the_server_arrive_in_a_clean_vault() {
    let r = rig("clean");
    assert_eq!(r.round().await, CURRENT);
    r.served(&[(TASK, "two\n")]);
    r.served(&[("a.nvim/ROADMAP/tasks/new.md", "new\n")]);
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(read(&r.vault, TASK), "two\n");
    assert_eq!(read(&r.vault, "a.nvim/ROADMAP/tasks/new.md"), "new\n");
    assert_eq!(r.head(), git(&r.other, &["rev-parse", "HEAD"]));
    assert_eq!(r.status(), "");
}

/// Any other change of the folder holds the move up, also one the server's commits would never touch.
#[tokio::test]
async fn a_changed_an_untracked_or_a_deleted_file_holds_it_up_and_stays_as_it_is() {
    let r = rig("dirty");
    r.served(&[("a.nvim/ROADMAP/tasks/new.md", "new\n")]);

    write(&r.vault, TASK, "mine\n");
    r.stays(1, Held::Changed(1)).await;
    git(&r.vault, &["add", TASK]);
    r.stays(1, Held::Changed(1)).await;
    write(&r.vault, "a.nvim/notes/one.md", "mine\n");
    write(&r.vault, "a.nvim/notes/two.md", "mine\n");
    r.stays(1, Held::Changed(3)).await;
    git(&r.vault, &["reset", "--quiet", "--hard"]);
    std::fs::remove_dir_all(r.vault.join("a.nvim/notes")).unwrap();
    // Deleted rows are not rows that were written.
    std::fs::remove_file(r.vault.join(ROWS)).unwrap();
    r.stays(1, Held::Changed(1)).await;

    git(&r.vault, &["checkout", "--quiet", "--", ROWS]);
    assert_eq!(r.round().await, CURRENT);
}

const INDEX: &str = "a.nvim/ROADMAP/TASKS.md";

#[tokio::test]
async fn commits_of_this_machine_go_upon_those_of_the_server() {
    let r = rig("ahead");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    git(&r.vault, &["add", "--all"]);
    let by = "--author=Somebody Else <else@example.invalid>";
    let when = "--date=2026-12-01T10:00:00+0100";
    let words = "mine: \"one\"\n\n\nmore\n";
    git(
        &r.vault,
        &[
            "commit",
            "--quiet",
            "--cleanup=verbatim",
            by,
            when,
            "-m",
            words,
        ],
    );
    write(&r.vault, "a.nvim/second.md", "second\n");
    commit_all(&r.vault, "second");
    let before = r.head();
    // Nothing on the server: nothing to say, and nothing is made anew.
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(r.head(), before);

    r.served(&[(TASK, "two\n"), (ROWS, "{\"server\":1}\n")]);
    write(&r.vault, ROWS, "{\"a\":1}\n{\"b\":1}\n{\"here\":1}\n");
    assert_eq!(r.round().await, CURRENT);

    assert_eq!(read(&r.vault, TASK), "two\n");
    assert_eq!(read(&r.vault, "a.nvim/mine.md"), "mine\n");
    assert_eq!(read(&r.vault, "a.nvim/second.md"), "second\n");
    assert_eq!(
        sorted(&read(&r.vault, ROWS)),
        ["{\"here\":1}", "{\"server\":1}"]
    );
    assert_eq!(r.status(), format!(" M {ROWS}\n"));
    assert_eq!(
        git(&r.vault, &["symbolic-ref", "HEAD"]),
        "refs/heads/main\n"
    );
    assert_eq!(
        git(&r.vault, &["rev-parse", "HEAD~2"]),
        git(&r.other, &["rev-parse", "HEAD"])
    );
    assert_eq!(
        git(
            &r.vault,
            &[
                "log",
                "-1",
                "--format=%an|%ae|%ad|%B",
                "--date=iso-strict",
                "HEAD~1"
            ]
        )
        .trim_end(),
        "Somebody Else|else@example.invalid|2026-12-01T10:00:00+01:00|mine: \"one\"\n\n\nmore"
    );
    // The old commits can be found again.
    assert_eq!(git(&r.vault, &["rev-parse", "main@{1}"]), before);
}

#[tokio::test]
async fn a_commit_of_this_machine_that_conflicts_stays_and_nothing_changes() {
    let r = rig("conflict");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "goes there");
    write(&r.vault, TASK, "mine\n");
    commit_all(&r.vault, "conflicts");
    r.served(&[(TASK, "two\n")]);
    r.stays(1, Held::OwnCommits(2)).await;
    // A changed file beside it is the first thing to see to.
    write(&r.vault, "a.nvim/new.md", "new\n");
    r.stays(1, Held::Changed(1)).await;
}

/// A push from this machine renders the generated files anew: the commit on the server is not the patch of the one
/// here. It counts as landed, also when the server went on from it, and a row that is only here stays.
#[tokio::test]
async fn a_commit_that_landed_with_other_generated_files_is_left_out() {
    let r = rig("landed");
    r.served(&[
        (INDEX, "# index\none\n"),
        (".gitattributes", "_Telemetry/history/*.jsonl merge=union\n"),
    ]);
    assert_eq!(r.round().await, CURRENT);

    write(&r.vault, TASK, "landed\n");
    write(&r.vault, INDEX, "# index\nas it was here\n");
    write(&r.vault, ROWS, "{\"a\":1}\n{\"b\":1}\n{\"here\":1}\n");
    commit_all(&r.vault, "landed");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "not landed");

    r.served(&[(TASK, "landed\n"), (INDEX, "# index\nrendered anew\n")]);
    r.served(&[(TASK, "landed, and changed since\n")]);
    assert_eq!(r.round().await, CURRENT);

    assert_eq!(read(&r.vault, TASK), "landed, and changed since\n");
    assert_eq!(read(&r.vault, INDEX), "# index\nrendered anew\n");
    assert_eq!(read(&r.vault, "a.nvim/mine.md"), "mine\n");
    assert!(read(&r.vault, ROWS).contains("{\"here\":1}\n"));
    assert_eq!(
        git(&r.vault, &["rev-parse", "HEAD~1"]),
        git(&r.other, &["rev-parse", "HEAD"])
    );
    assert_eq!(r.status(), format!(" M {ROWS}\n"));
}

#[tokio::test]
async fn a_vault_whose_commits_have_all_landed_is_at_the_commit_of_the_server() {
    let r = rig("all-landed");
    write(&r.vault, TASK, "landed\n");
    write(&r.vault, INDEX, "as it was here\n");
    commit_all(&r.vault, "landed");
    r.served(&[(TASK, "landed\n"), (INDEX, "rendered anew\n")]);
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(r.head(), git(&r.other, &["rev-parse", "HEAD"]));
    assert_eq!(read(&r.vault, INDEX), "rendered anew\n");
    assert_eq!(r.status(), "");
}

/// A file of rows that only a landed commit of this machine holds would go with that commit.
#[tokio::test]
async fn a_file_of_rows_that_is_only_here_is_not_taken_away() {
    let r = rig("landed-rows");
    write(&r.vault, TASK, "landed\n");
    write(&r.vault, NEXT_ROWS, "{\"here\":2}\n");
    commit_all(&r.vault, "landed");
    r.served(&[(TASK, "landed\n")]);
    r.stays(1, Held::OwnCommits(1)).await;
}

#[tokio::test]
async fn a_merge_or_a_commit_that_cannot_be_signed_is_not_made_anew() {
    let r = rig("merge");
    git(&r.vault, &["checkout", "--quiet", "-b", "side"]);
    write(&r.vault, "a.nvim/side.md", "side\n");
    commit_all(&r.vault, "side");
    git(&r.vault, &["checkout", "--quiet", "main"]);
    git(
        &r.vault,
        &["merge", "--quiet", "--no-ff", "-m", "merge", "side"],
    );
    r.served(&[(TASK, "two\n")]);
    r.stays(1, Held::OwnCommits(2)).await;

    let r = rig("unsigned");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[(TASK, "two\n")]);
    let key = r.dir.join("no-such-key");
    for (name, value) in [
        ("commit.gpgsign", "true"),
        ("gpg.format", "ssh"),
        ("user.signingkey", &*key.to_string_lossy()),
    ] {
        git(&r.vault, &["config", name, value]);
    }
    r.stays(1, Held::OwnCommits(1)).await;
    git(&r.vault, &["config", "commit.gpgsign", "false"]);
    assert_eq!(r.round().await, CURRENT);
}

/// `read-tree` replaces an ignored file without a word, unlike `merge --no-overwrite-ignore`.
#[tokio::test]
async fn an_ignored_file_is_not_replaced_when_commits_of_this_machine_move() {
    let r = rig("ahead-ignored");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[("a.nvim/x.private", "of the server\n")]);
    write(&r.vault, "a.nvim/x.private", "mine\n");
    r.stays(1, Held::Refused).await;
    // The same with an ignored file where a folder would come.
    let r = rig("ahead-ignored-folder");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[("a.nvim/y.private/in.md", "of the server\n")]);
    write(&r.vault, "a.nvim/y.private", "mine\n");
    r.stays(1, Held::Refused).await;
    std::fs::remove_file(r.vault.join("a.nvim/y.private")).unwrap();
    assert_eq!(r.round().await, CURRENT);
    // And with a folder of ignored files where a file would come.
    let r = rig("ahead-ignored-inside");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[("a.nvim/z", "of the server\n")]);
    write(&r.vault, "a.nvim/z/x.private", "mine\n");
    r.stays(1, Held::Refused).await;
}

/// A signing program that asks for a passphrase waits for ever: nobody is there to type it.
#[tokio::test]
async fn a_signature_that_does_not_come_ends_and_nothing_changes() {
    let mut r = rig("passphrase");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[(TASK, "two\n")]);
    let asks = r.dir.join("asks.sh");
    std::fs::write(&asks, "#!/bin/sh\necho asked > \"$0.ran\"\nsleep 300\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&asks, std::fs::Permissions::from_mode(0o755)).unwrap();
    }
    git(&r.vault, &["config", "commit.gpgsign", "true"]);
    let program = asks.to_string_lossy().replace('\\', "/");
    git(&r.vault, &["config", "gpg.program", &program]);
    r.sync = sync(true).with_timing(Timing {
        sign: Duration::from_secs(20),
        ..Timing::default()
    });
    let begun = std::time::Instant::now();
    r.stays(1, Held::OwnCommits(1)).await;
    assert!(begun.elapsed() < Duration::from_secs(200), "it waited");
    assert!(r.dir.join("asks.sh.ran").exists(), "nothing was asked");
}

/// Somebody commits after the files have moved and before the branch does. Their commit stays, the files stay, and the
/// vault counts as changed from then on: nothing more is moved until a person has looked.
#[tokio::test]
async fn a_commit_made_while_the_files_move_is_not_dropped() {
    let r = rig("meanwhile");
    write(&r.vault, ".gitattributes", "*.slow filter=meanwhile\n");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[("a.nvim/x.slow", "of the server\n"), (TASK, "two\n")]);
    let theirs = git(
        &r.vault,
        &["commit-tree", "-p", "HEAD", "-m", "theirs", "HEAD^{tree}"],
    );
    // Git runs this for the new file, while it replaces the files.
    let smudge = format!("git update-ref refs/heads/main {} && cat", theirs.trim());
    git(&r.vault, &["config", "filter.meanwhile.smudge", &smudge]);
    let held = |held| Look::Known {
        behind: 1,
        held: Some(held),
    };
    assert_eq!(r.round().await, held(Held::Refused));
    assert_eq!(r.head(), theirs);
    assert_eq!(read(&r.vault, TASK), "two\n");
    assert_eq!(read(&r.vault, "a.nvim/mine.md"), "mine\n");
    r.stays(1, Held::Changed(2)).await;
    // What the person does then: the files are those of the server, so nothing is left to bring together.
    commit_all(&r.vault, "looked at");
    git(&r.vault, &["config", "--unset", "filter.meanwhile.smudge"]);
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(read(&r.vault, TASK), "two\n");
    assert_eq!(read(&r.vault, "a.nvim/mine.md"), "mine\n");
}

/// The files have moved when the branch cannot be set: they go back, and so do the rows.
#[tokio::test]
async fn a_branch_that_cannot_be_set_puts_everything_back() {
    let r = rig("ahead-ref-lock");
    write(&r.vault, "a.nvim/mine.md", "mine\n");
    commit_all(&r.vault, "mine");
    r.served(&[(TASK, "two\n"), (ROWS, "{\"b\":1}\n{\"server\":1}\n")]);
    write(&r.vault, ROWS, "{\"a\":1}\n{\"b\":1}\n{\"here\":1}\n");
    let lock = r.vault.join(".git/refs/heads/main.lock");
    std::fs::write(&lock, "").unwrap();
    r.stays(1, Held::Refused).await;
    assert_eq!(r.status(), format!(" M {ROWS}\n"));
    std::fs::remove_file(&lock).unwrap();
    assert_eq!(r.round().await, CURRENT);
}

#[tokio::test]
async fn another_branch_a_step_under_way_and_a_locked_index_hold_it_up() {
    let r = rig("busy");
    r.served(&[(TASK, "two\n")]);
    git(&r.vault, &["checkout", "--quiet", "-b", "side"]);
    r.stays(1, Held::Branch).await;
    git(&r.vault, &["checkout", "--quiet", "--detach"]);
    r.stays(1, Held::Branch).await;
    git(&r.vault, &["checkout", "--quiet", "main"]);

    let git_dir = r.vault.join(".git");
    for name in [
        "MERGE_HEAD",
        "CHERRY_PICK_HEAD",
        "REVERT_HEAD",
        "BISECT_LOG",
    ] {
        let head = r.head();
        std::fs::write(git_dir.join(name), head).unwrap();
        r.stays(1, Held::Busy).await;
        std::fs::remove_file(git_dir.join(name)).unwrap();
    }
    for name in ["rebase-merge", "rebase-apply", "sequencer"] {
        std::fs::create_dir(git_dir.join(name)).unwrap();
        r.stays(1, Held::Busy).await;
        std::fs::remove_dir(git_dir.join(name)).unwrap();
    }
    std::fs::write(git_dir.join("index.lock"), "").unwrap();
    r.stays(1, Held::Locked).await;
    std::fs::remove_file(git_dir.join("index.lock")).unwrap();
    assert_eq!(r.round().await, CURRENT);
}

/// The trap of the real vault: the hub writes rows of figures into the folder itself. They do not hold the move up,
/// and none of them is lost, of whatever state: written, staged, or in a file git does not know yet.
#[tokio::test]
async fn generated_rows_do_not_hold_it_up_and_none_is_lost() {
    let r = rig("rows");
    r.served(&[
        (TASK, "two\n"),
        // `a` was taken out by the server (a later row of the same day stands for it).
        (ROWS, "{\"b\":1}\n{\"server\":1}\n"),
        (NEXT_ROWS, "{\"server\":2}\n"),
    ]);
    write(&r.vault, ROWS, "{\"a\":1}\n{\"b\":1}\n{\"staged\":1}\n");
    git(&r.vault, &["add", ROWS]);
    write(&r.vault, ROWS, "{\"a\":1}\n{\"b\":1}\n{\"here\":1}\n");
    write(&r.vault, NEXT_ROWS, "{\"here\":2}\n");
    // The lock of a writer is no file of the person either.
    write(&r.vault, "_Telemetry/history/.other.jsonl.lock", "1\nx");

    assert_eq!(r.round().await, CURRENT);

    assert_eq!(read(&r.vault, TASK), "two\n");
    assert_eq!(r.head(), git(&r.other, &["rev-parse", "HEAD"]));
    assert_eq!(
        sorted(&read(&r.vault, ROWS)),
        [
            "{\"b\":1}",
            "{\"here\":1}",
            "{\"server\":1}",
            "{\"staged\":1}"
        ]
    );
    assert_eq!(
        sorted(&read(&r.vault, NEXT_ROWS)),
        ["{\"here\":2}", "{\"server\":2}"]
    );
    // They are changed files as before, and nothing is staged.
    std::fs::remove_file(r.vault.join("_Telemetry/history/.other.jsonl.lock")).unwrap();
    assert_eq!(r.status(), format!(" M {ROWS}\n M {NEXT_ROWS}\n"));
    // Rows the server did not touch stay byte for byte, and hold nothing up either.
    let rows = read(&r.vault, ROWS);
    r.served(&[(TASK, "three\n")]);
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(read(&r.vault, ROWS), rows);
    assert_eq!(read(&r.vault, TASK), "three\n");
}

#[tokio::test]
async fn rows_beside_another_change_stay_as_they_are() {
    let r = rig("rows-dirty");
    r.served(&[(ROWS, "{\"server\":1}\n")]);
    write(&r.vault, ROWS, "{\"here\":1}\n");
    write(&r.vault, TASK, "mine\n");
    r.stays(1, Held::Changed(1)).await;
}

/// Git refuses the last step (it would replace a file it ignores): the rows and the index, which were changed before
/// it, are what they were. Without `--no-overwrite-ignore` git replaces the file and says nothing.
#[tokio::test]
async fn a_step_that_fails_half_way_puts_everything_back() {
    let r = rig("refused");
    r.served(&[
        ("a.nvim/x.private", "of the server\n"),
        (ROWS, "{\"b\":1}\n{\"server\":1}\n"),
        (NEXT_ROWS, "{\"server\":2}\n"),
    ]);
    write(&r.vault, "a.nvim/x.private", "mine\n");
    write(&r.vault, ROWS, "{\"a\":1}\n{\"staged\":1}\n");
    git(&r.vault, &["add", ROWS]);
    write(&r.vault, ROWS, "{\"a\":1}\n{\"here\":1}\n");
    r.stays(1, Held::Refused).await;
    // Also a file of rows only this machine has.
    write(&r.vault, NEXT_ROWS, "{\"here\":2}\n");
    r.stays(1, Held::Refused).await;
    assert_eq!(read(&r.vault, "a.nvim/x.private"), "mine\n");
}

/// Another writer holds the lock of the second file of rows: nothing moves, and the first is what it was.
#[tokio::test]
async fn rows_that_are_being_written_are_left_for_the_next_time() {
    let r = rig("locked-rows");
    r.served(&[(ROWS, "{\"server\":1}\n"), (NEXT_ROWS, "{\"server\":2}\n")]);
    write(&r.vault, ROWS, "{\"here\":1}\n");
    let lock = "_Telemetry/history/.2027-01.jsonl.lock";
    write(&r.vault, lock, "1\nof somebody else");
    r.stays(1, Held::Writing).await;
    std::fs::remove_file(r.vault.join(lock)).unwrap();
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(
        sorted(&read(&r.vault, ROWS)),
        ["{\"here\":1}", "{\"server\":1}"]
    );
}

/// A writer that adds rows all the time, as the engine does it (the lock, the whole file, one rename), while the server
/// moves on and the vault follows: every row of both sides is there at the end.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_writer_at_work_loses_no_row() {
    let r = rig("writer");
    let vault = r.vault.clone();
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let stop = Arc::clone(&done);
    let writer = std::thread::spawn(move || {
        let mut n = 0;
        while !stop.load(std::sync::atomic::Ordering::SeqCst) {
            for month in MONTHS {
                let file = vault.join(month);
                let name = file.file_name().unwrap().to_string_lossy().into_owned();
                let lock = file.with_file_name(format!(".{name}.lock"));
                while std::fs::File::create_new(&lock).is_err() {
                    std::thread::sleep(Duration::from_millis(1));
                }
                let mut text = std::fs::read_to_string(&file).unwrap_or_default();
                text.push_str(&format!("{{\"here\":{n}}}\n"));
                // Outside the vault: the waiting file of this writer is not what the test is about.
                let waiting = vault.join(".git").join("writer.tmp");
                std::fs::write(&waiting, text).unwrap();
                std::fs::rename(&waiting, &file).unwrap();
                std::fs::remove_file(&lock).unwrap();
            }
            n += 1;
            std::thread::sleep(Duration::from_millis(3));
        }
        n
    });
    let mut served = String::from("{\"a\":1}\n{\"b\":1}\n");
    let mut looks = Vec::new();
    for n in 0..6 {
        served.push_str(&format!("{{\"server\":{n}}}\n"));
        r.served(&[(ROWS, &served), (NEXT_ROWS, &served)]);
        looks.push(r.round().await);
    }
    done.store(true, std::sync::atomic::Ordering::SeqCst);
    let written = writer.join().unwrap();
    looks.push(r.round().await);
    assert_eq!(looks.last(), Some(&CURRENT), "{looks:?}");
    assert_eq!(r.head(), git(&r.other, &["rev-parse", "HEAD"]));
    let mut expected: Vec<String> = (0..written).map(|n| format!("{{\"here\":{n}}}")).collect();
    expected.extend(served.lines().map(str::to_owned));
    expected.sort_unstable();
    for month in MONTHS {
        assert_eq!(sorted(&read(&r.vault, month)), expected, "{month}");
    }
}

/// A write of the hub that is under way ends first, and what it changed counts.
#[tokio::test]
async fn a_write_of_the_hub_ends_before_the_vault_is_looked_at() {
    let r = rig("gate");
    r.served(&[(TASK, "two\n")]);
    let writing = r.gate.read().await;
    let mut round = std::pin::pin!(r.round());
    assert!(
        tokio::time::timeout(Duration::from_secs(3), &mut round)
            .await
            .is_err(),
        "the round did not wait for the write"
    );
    write(&r.vault, TASK, "mine\n");
    drop(writing);
    assert_eq!(
        round.await,
        Look::Known {
            behind: 1,
            held: Some(Held::Changed(1))
        }
    );
    assert_eq!(read(&r.vault, TASK), "mine\n");
}

#[tokio::test]
async fn a_server_that_is_not_reached_is_not_a_vault_that_is_current() {
    let r = rig("offline");
    r.served(&[(TASK, "two\n")]);
    let away = r.dir.join("away.git");
    std::fs::rename(r.dir.join("server.git"), &away).unwrap();
    assert_eq!(
        r.round().await,
        Look::Unknown {
            reason: "unreachable",
            behind: 0
        }
    );
    std::fs::rename(&away, r.dir.join("server.git")).unwrap();
    write(&r.vault, TASK, "mine\n");
    r.stays(1, Held::Changed(1)).await;
    // What the last look found still holds: at least so many.
    std::fs::rename(r.dir.join("server.git"), &away).unwrap();
    assert_eq!(
        r.round().await,
        Look::Unknown {
            reason: "unreachable",
            behind: 1
        }
    );
}

#[tokio::test]
async fn only_a_vault_with_git_and_an_origin_has_something_to_follow() {
    let dir = Scratch::new("vault-sync-none");
    let gate = RwLock::new(());
    let plain = dir.join("plain");
    write(&plain, TASK, "one\n");
    assert_eq!(sync(true).round(&plain, &gate).await, Look::None);
    // Below a repository, but none itself.
    git(&dir, &["init", "--quiet"]);
    assert_eq!(sync(true).round(&plain, &gate).await, Look::None);
    git(&plain, &["init", "--quiet"]);
    assert_eq!(sync(true).round(&plain, &gate).await, Look::None);
    let without = VaultSync::new(None, true, Timing::default());
    assert_eq!(
        without.round(&plain, &gate).await,
        Look::Unknown {
            reason: "no_git",
            behind: 0
        }
    );
}

#[tokio::test]
async fn a_server_whose_branch_is_not_main_is_followed_too() {
    let r = rig("master");
    for dir in [&r.vault, &r.other] {
        git(dir, &["branch", "--quiet", "-m", "main", "master"]);
    }
    git(
        &r.dir.join("server.git"),
        &["branch", "-m", "main", "master"],
    );
    git(&r.vault, &["fetch", "--quiet", "--prune"]);
    // Newer versions of git set it with a fetch.
    git(&r.vault, &["remote", "set-head", "origin", "--delete"]);
    write(&r.other, TASK, "two\n");
    commit_all(&r.other, "of the other machine");
    git(&r.other, &["push", "--quiet", "origin", "master"]);
    assert_eq!(
        r.round().await,
        Look::Known {
            behind: 0,
            held: None
        }
    );
    assert_eq!(read(&r.vault, TASK), "two\n");
}

#[tokio::test]
async fn a_workstation_and_a_vault_of_tricentis_are_only_told() {
    let r = rig("told");
    r.served(&[(TASK, "two\n")]);
    let before = r.everything();
    assert_eq!(
        sync(false).round(&r.vault, &r.gate).await,
        Look::Known {
            behind: 1,
            held: Some(Held::Machine)
        }
    );
    assert!(r.everything() == before);

    let t = rig_in("told-t", "tricentis-vault");
    t.served(&[(TASK, "two\n")]);
    t.stays(1, Held::Vault).await;
    // Under another name, by the name of its repository.
    let renamed = r.dir.join("Tricentis-Vault.git");
    std::fs::rename(r.dir.join("server.git"), &renamed).unwrap();
    git(
        &r.vault,
        &["remote", "set-url", "origin", &renamed.to_string_lossy()],
    );
    r.stays(1, Held::Vault).await;
}

/// The hooks of the vault do not run, and the `FETCH_HEAD` of whoever works in the folder stays theirs.
#[tokio::test]
async fn no_hook_runs_and_the_fetch_of_another_stays() {
    let r = rig("hooks");
    r.served(&[(TASK, "two\n")]);
    let hooks = r.vault.join(".git").join("hooks");
    std::fs::create_dir_all(&hooks).unwrap();
    for name in ["post-merge", "reference-transaction", "post-checkout"] {
        let file = hooks.join(name);
        std::fs::write(&file, "#!/bin/sh\necho ran >> \"$(dirname \"$0\")/ran\"\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    let theirs = r.vault.join(".git").join("FETCH_HEAD");
    std::fs::write(&theirs, "theirs\n").unwrap();
    assert_eq!(r.round().await, CURRENT);
    assert_eq!(read(&r.vault, TASK), "two\n");
    assert!(!hooks.join("ran").exists(), "a hook of the vault ran");
    assert_eq!(std::fs::read_to_string(&theirs).unwrap(), "theirs\n");
}

/// The moment in which git replaces a file is "not yet" for a loop that waits, not the end of its test.
#[test]
fn a_file_git_is_replacing_does_not_hold_the_text_yet() {
    let dir = Scratch::new("replaced");
    assert!(!holds(&dir, TASK, "two\n"), "no file yet");
    for (text, there) in [("", false), ("one\n", false), ("two\n", true)] {
        write(&dir, TASK, text);
        assert_eq!(holds(&dir, TASK, "two\n"), there, "{text:?}");
    }
}

/// The job looks again and again, says what is new, and keeps the time of the last answer when the server is away.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_job_follows_and_keeps_the_time_of_the_last_answer() {
    let r = rig("job");
    let quick = Timing {
        every: Duration::from_millis(100),
        retry: Duration::from_millis(100),
        ..Timing::default()
    };
    let sync = Arc::new(VaultSync::new(Some(git_program()), true, quick));
    let (out, mut state) = watch::channel(Standing::default());
    let job = sync.follow(r.vault.clone(), Arc::default(), out);
    let wait = Duration::from_secs(30);
    let first = *tokio::time::timeout(wait, state.wait_for(|s| s.look == CURRENT))
        .await
        .unwrap()
        .unwrap();
    assert!(first.looked_at.is_some());

    r.served(&[(TASK, "two\n")]);
    let until = std::time::Instant::now() + wait;
    while !holds(&r.vault, TASK, "two\n") {
        assert!(std::time::Instant::now() < until, "the job did not follow");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    std::fs::rename(r.dir.join("server.git"), r.dir.join("away.git")).unwrap();
    let away = *tokio::time::timeout(
        wait,
        state.wait_for(|s| matches!(s.look, Look::Unknown { .. })),
    )
    .await
    .unwrap()
    .unwrap();
    assert!(away.looked_at >= first.looked_at);
    job.abort();
    let _ = job.await;
    // The round of the end is a task of its own: let it go before the folder is removed.
    tokio::time::sleep(Duration::from_millis(500)).await;
}

#[test]
fn the_document_says_it_in_words_of_a_fixed_set() {
    let said = |look| {
        Standing {
            look,
            looked_at: Some(7),
        }
        .document()
    };
    assert_eq!(
        said(Look::Known {
            behind: 101,
            held: Some(Held::Changed(2))
        }),
        json!({
            "schema": 1, "kind": "hub.vault_sync", "state": "known", "behind": 101,
            "held": { "reason": "changed", "count": 2 }, "reason": null, "looked_at": 7,
        })
    );
    assert_eq!(
        said(Look::Unknown {
            reason: "unreachable",
            behind: 3
        }),
        json!({
            "schema": 1, "kind": "hub.vault_sync", "state": "unknown", "behind": 3,
            "held": null, "reason": "unreachable", "looked_at": 7,
        })
    );
    assert_eq!(said(Look::None)["state"], "none");
    assert_eq!(Standing::default().document()["state"], "looking");
}

/// Which machine moves its vault forward (`MASCHINE-01`): one that says nothing or `default`, and does not look like
/// one of the work.
#[tokio::test]
async fn only_a_private_machine_moves_its_vault() {
    let r = rig("machine");
    r.served(&[(TASK, "two\n")]);
    let path = std::env::var("PATH").unwrap();
    for (vars, moves) in [
        (vec![("NVIM_MACHINE_ROLE", " Workstation ")], false),
        (vec![("NVIM_MACHINE_ROLE", "pool")], false),
        (vec![("USERDOMAIN", "AzureAD")], false),
        (vec![("COMPUTERNAME", "TRI-1234")], false),
        (
            vec![("NVIM_MACHINE_ROLE", "default"), ("COMPUTERNAME", "HOME")],
            true,
        ),
    ] {
        let env = Env::from_pairs(
            vars.iter()
                .copied()
                .chain([("PATH", &*path)])
                .collect::<Vec<_>>(),
        );
        let look = VaultSync::from_env(&env).round(&r.vault, &r.gate).await;
        let expected = if moves {
            CURRENT
        } else {
            Look::Known {
                behind: 1,
                held: Some(Held::Machine),
            }
        };
        assert_eq!(look, expected, "{vars:?}");
    }
}
