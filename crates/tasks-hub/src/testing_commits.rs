//! "Show CI state in testing-desktop": the commits of a task, shown there with the state of their CI runs. The hub asks
//! GitHub nothing and knows no run: it starts `testing-desktop open --commits <repo>@<sha>,...`, whose page reads them.
//! Nothing is written; the field `ci:` of a task stays the engine's.

use std::path::Path;
use std::time::Duration;

use appkit_core::child::{self, Leftovers, Run, Start};
use appkit_core::launch::{self, LaunchOpts, Window};

/// The most commits one link of testing-desktop names (`commits::MAX_COMMITS` there).
pub const MAX_COMMITS: usize = 20;

/// The word of `open` a testing-desktop needs to know.
const WORD: &str = "--commits";

/// How long `help` of testing-desktop may take, and how much of it is read.
const HELP_LIMIT: Duration = Duration::from_secs(10);
const HELP_BYTES: usize = 64 * 1024;

/// Why nothing was opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ShowError {
    /// testing-desktop is not on this machine.
    Absent,
    /// It is, and does not know `open --commits` yet.
    Old,
    /// It did not start. For the log, without a path.
    Failed(String),
}

/// `<repo>@<sha>` as a task names a commit and testing-desktop takes it: a plain name, 7 to 40 hex digits.
#[must_use]
pub fn is_commit(text: &str) -> bool {
    text.split_once('@').is_some_and(|(repo, sha)| {
        (1..=100).contains(&repo.len())
            && repo != "."
            && repo != ".."
            && !repo.starts_with('-')
            && repo
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
            && (7..=40).contains(&sha.len())
            && sha.bytes().all(|b| b.is_ascii_hexdigit())
    })
}

/// Does this help name the word?
fn knows(help: &str) -> bool {
    help.split_whitespace().any(|w| w == WORD)
}

/// Start `program` (testing-desktop) at the commits `list` (checked: [`is_commit`], joined with a comma): two words and
/// the list as arguments of their own, no shell. Its help is read first: an older one would open its page without a word
/// about the commits.
///
/// # Errors
///
/// It does not know the word, or did not start.
pub async fn show(program: &Path, list: &str) -> Result<(), ShowError> {
    let cwd = program
        .parent()
        .ok_or_else(|| ShowError::Failed("the program has no folder".to_owned()))?;
    let help = child::run(Run {
        start: Start::new("tasks-hub testing commits (help)", program).args(["help"]),
        stdin: Vec::new(),
        timeout: HELP_LIMIT,
        max_stdout: HELP_BYTES,
        max_stderr: HELP_BYTES,
        leftovers: Leftovers::End,
    })
    .await
    .map_err(|_| ShowError::Failed("testing-desktop did not answer".to_owned()))?;
    if !knows(&String::from_utf8_lossy(&help.stdout)) {
        return Err(ShowError::Old);
    }
    let opts = LaunchOpts {
        cwd,
        window: Window::Default,
    };
    launch::spawn(program, &["open", WORD, list], &opts)
        .map(|_| ())
        .map_err(ShowError::Failed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_commit_is_a_plain_repo_name_and_a_hex_id() {
        assert!(is_commit("lib.nvim@abc1234"));
        assert!(is_commit(&format!("my_app@{}", "A".repeat(40))));
        for bad in [
            "",
            "abc1234",
            "lib.nvim@",
            "@abc1234",
            "lib.nvim@abc123",
            "lib.nvim@abc12345z",
            "--json@abc1234",
            "..@abc1234",
            "a/b@abc1234",
            "a b@abc1234",
            "a@abc1234,b@abc1234",
        ] {
            assert!(!is_commit(bad), "{bad:?}");
        }
    }

    #[test]
    fn the_word_counts_only_as_a_word_of_the_help() {
        assert!(knows(
            "  testing-desktop open --commits <repo>@<sha>[,...]\n"
        ));
        assert!(!knows("  testing-desktop open --run <key>\n"));
        assert!(!knows("  x --commits-only\n"));
    }
}
