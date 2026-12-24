//! Commits of this machine the server does not have, while the server is ahead: they are put upon its newest commit, as
//! a `git rebase` does it, but beside the checkout. Git merges in its object store (`merge-tree --write-tree`), and each
//! commit is made anew from the result (`commit-tree`). Until the last of them is there no file, no index and no branch
//! has changed, so a conflict in the middle leaves nothing to clean up.
//!
//! A commit that has landed already is left out. A push from this machine picks the commits onto the server and renders
//! the generated files anew, so the copy there often differs from the original here in those files only
//! ([`GENERATED`]): what counts is the patch without them, as in `tasks push` (`landed_content` of tasks.nvim).

use std::collections::{HashMap, HashSet};
use std::path::Path;

use super::{is_sha, NoAnswer, Place, Said, VaultSync, READ_TIME};

/// The generated files, as a pathspec that leaves them out.
const WITHOUT_GENERATED: [&str; 5] = [
    "--",
    ".",
    ":(top,exclude,glob)*/ROADMAP/TASKS.md",
    ":(top,exclude,glob)*/Backlog/README.md",
    ":(top,exclude,glob)_Telemetry/history/*.jsonl",
];

/// More commits than this are not a push that is under way: a person looks at them.
const MAX_OWN: usize = 100;

/// A commit as it has to be made anew: who wrote it and when, what it says, and whether it was signed.
#[derive(Debug, PartialEq, Eq)]
struct Letter {
    name: String,
    mail: String,
    /// As git takes it from `GIT_AUTHOR_DATE`: `@<seconds> <zone>`.
    date: String,
    signed: bool,
    message: Vec<u8>,
}

impl VaultSync {
    /// The commit that holds the newest one of the server and, upon it, each commit of this machine the server lacks.
    /// None when they do not go there cleanly: a conflict, a merge among them, a commit that cannot be signed.
    pub(super) async fn upon_the_server(&self, vault: &Path, place: &Place) -> Option<String> {
        let range = format!("{}..{}", place.there, place.here);
        let said = self
            .read(
                vault,
                &["rev-list", "--reverse", "--topo-order", "--parents", &range],
            )
            .await
            .ok()?;
        let own = chain_of(&said)?;
        let signs = self
            .read(vault, &["config", "--type=bool", "--get", "commit.gpgsign"])
            .await
            .ok()?
            .line()
            .as_deref()
            == Some("true");
        let landed = self.landed(vault, place, &own).await.ok()?;
        let mut tip = place.there.clone();
        for (commit, parent) in &own {
            if landed.contains(commit) {
                continue;
            }
            tip = self.pick(vault, &tip, commit, parent, signs).await?;
        }
        Some(tip)
    }

    /// `commit` upon `tip`; `tip` itself when it changes nothing there.
    async fn pick(
        &self,
        vault: &Path,
        tip: &str,
        commit: &str,
        parent: &str,
        signs: bool,
    ) -> Option<String> {
        let base = format!("--merge-base={parent}");
        // Exit 1 is a conflict.
        let tree = self
            .read(
                vault,
                &[
                    "merge-tree",
                    "--write-tree",
                    "--no-messages",
                    &base,
                    tip,
                    commit,
                ],
            )
            .await
            .ok()?
            .line()
            .filter(|sha| is_sha(sha))?;
        if self.tree(vault, tip).await? == tree {
            return Some(tip.to_owned());
        }
        let raw = self
            .read(vault, &["cat-file", "commit", commit])
            .await
            .ok()?;
        let letter = raw.ok().then(|| letter_of(&raw.stdout)).flatten()?;
        let mut args = vec!["commit-tree", "-p", tip, "-F", "-"];
        if signs || letter.signed {
            args.push("-S");
        }
        args.push(&tree);
        self.git_with(
            vault,
            &args,
            self.timing.sign,
            letter.message,
            &[
                ("GIT_AUTHOR_NAME", &letter.name),
                ("GIT_AUTHOR_EMAIL", &letter.mail),
                ("GIT_AUTHOR_DATE", &letter.date),
            ],
        )
        .await
        .ok()?
        .line()
        .filter(|sha| is_sha(sha))
    }

    async fn tree(&self, vault: &Path, commit: &str) -> Option<String> {
        let name = format!("{commit}^{{tree}}");
        self.read(vault, &["rev-parse", "--verify", "--quiet", &name])
            .await
            .ok()?
            .line()
    }

    /// Which of `own` the server has already, apart from the generated files.
    async fn landed(
        &self,
        vault: &Path,
        place: &Place,
        own: &[(String, String)],
    ) -> Result<HashSet<String>, NoAnswer> {
        let mine: Vec<&str> = own.iter().map(|(commit, _)| &**commit).collect();
        let mine = self.patch_ids(vault, &mine).await?;
        if mine.is_empty() {
            return Ok(HashSet::new());
        }
        let range = format!("{}..{}", place.here, place.there);
        let said = self
            .read(vault, &["rev-list", "--no-merges", &range])
            .await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        let theirs = String::from_utf8_lossy(&said.stdout).into_owned();
        let theirs: Vec<&str> = theirs.lines().collect();
        let there: HashSet<String> = self
            .patch_ids(vault, &theirs)
            .await?
            .into_values()
            .collect();
        Ok(mine
            .into_iter()
            .filter(|(_, id)| there.contains(id))
            .map(|(commit, _)| commit)
            .collect())
    }

    /// The id of the patch of each commit without the generated files. One that changes nothing else has none, nor has
    /// one with a binary file: its patch does not say what changed.
    async fn patch_ids(
        &self,
        vault: &Path,
        commits: &[&str],
    ) -> Result<HashMap<String, String>, NoAnswer> {
        if commits.is_empty() {
            return Ok(HashMap::new());
        }
        let numbers = self.trees(vault, commits, "--numstat").await?;
        let binary = binary_in(&String::from_utf8_lossy(&numbers));
        let patches = self.trees(vault, commits, "-p").await?;
        let said = self
            .git_with(vault, &["patch-id", "--stable"], READ_TIME, patches, &[])
            .await?;
        if !said.ok() {
            return Err(NoAnswer);
        }
        Ok(String::from_utf8_lossy(&said.stdout)
            .lines()
            .filter_map(|line| line.split_once(' '))
            .filter(|(_, commit)| !binary.contains(*commit))
            .map(|(id, commit)| (commit.to_owned(), id.to_owned()))
            .collect())
    }

    async fn trees(&self, vault: &Path, commits: &[&str], how: &str) -> Result<Vec<u8>, NoAnswer> {
        let mut args = vec![
            "diff-tree",
            "--stdin",
            "-r",
            "--no-renames",
            "--no-ext-diff",
            "--no-textconv",
            how,
        ];
        args.extend(WITHOUT_GENERATED);
        let asked = format!("{}\n", commits.join("\n")).into_bytes();
        // The one call whose pathspec has magic in it.
        let said = self
            .git_with(
                vault,
                &args,
                READ_TIME,
                asked,
                &[("GIT_LITERAL_PATHSPECS", "0")],
            )
            .await?;
        if said.ok() {
            Ok(said.stdout)
        } else {
            Err(NoAnswer)
        }
    }
}

/// The commits of a `rev-list --parents`, each with its one parent; none when one is a merge or a root, or when there
/// are too many.
fn chain_of(said: &Said) -> Option<Vec<(String, String)>> {
    if !said.ok() {
        return None;
    }
    let text = std::str::from_utf8(&said.stdout).ok()?;
    let own = text
        .lines()
        .map(|line| match line.split(' ').collect::<Vec<_>>()[..] {
            [commit, parent] => Some((commit.to_owned(), parent.to_owned())),
            _ => None,
        })
        .collect::<Option<Vec<_>>>()?;
    (own.len() <= MAX_OWN).then_some(own)
}

/// The commits of a `diff-tree --stdin --numstat` with a binary file (`-<tab>-<tab>path`).
fn binary_in(numbers: &str) -> HashSet<String> {
    let mut binary = HashSet::new();
    let mut commit = "";
    for line in numbers.lines() {
        if is_sha(line) {
            commit = line;
        } else if line.starts_with("-\t-\t") {
            binary.insert(commit.to_owned());
        }
    }
    binary
}

/// What `git cat-file commit` says of a commit. None for one in another encoding than UTF-8, which would not be the
/// same when it is made anew.
fn letter_of(raw: &[u8]) -> Option<Letter> {
    let end = raw.windows(2).position(|two| two == b"\n\n")?;
    let head = std::str::from_utf8(&raw[..end]).ok()?;
    let mut author = None;
    let mut signed = false;
    for line in head.lines() {
        match line.split_once(' ') {
            Some(("author", who)) => author = Some(who),
            Some(("gpgsig" | "gpgsig-sha256", _)) => signed = true,
            Some(("encoding", _)) => return None,
            _ => {}
        }
    }
    let (name, rest) = author?.split_once('<')?;
    let (mail, date) = rest.split_once("> ")?;
    Some(Letter {
        name: name.trim().to_owned(),
        mail: mail.to_owned(),
        date: format!("@{date}"),
        signed,
        message: raw[end + 2..].to_vec(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    #[test]
    fn a_commit_is_read_with_its_author_its_words_and_whether_it_was_signed() {
        let raw = "tree x\nparent y\nauthor A B <a@example.invalid> 12 +0100\ncommitter C <c@example.invalid> 13 +0000\n\
                   gpgsig -----BEGIN\n author X <x> 1 +0000\n -----END\n\none\n\n\ntwo\n";
        let letter = letter_of(raw.as_bytes()).unwrap();
        assert_eq!(letter.name, "A B");
        assert_eq!(letter.mail, "a@example.invalid");
        assert_eq!(letter.date, "@12 +0100");
        assert!(letter.signed);
        assert_eq!(letter.message, b"one\n\n\ntwo\n");

        let plain = b"tree x\nauthor A <> 1 +0000\ncommitter C <c> 1 +0000\n\nsay gpgsig x\n";
        assert!(!letter_of(plain).unwrap().signed);
        let other = b"tree x\nauthor A <a> 1 +0000\nencoding ISO-8859-1\n\nx\n";
        assert_eq!(letter_of(other), None);
    }

    #[test]
    fn a_merge_a_root_or_too_many_commits_are_no_chain() {
        let said = |text: String| Said {
            code: Some(0),
            stdout: text.into_bytes(),
        };
        let one = format!("{A} {B}\n");
        assert_eq!(
            chain_of(&said(one.clone())),
            Some(vec![(A.to_owned(), B.to_owned())])
        );
        assert_eq!(chain_of(&said(format!("{one}{A} {B} {B}\n"))), None);
        assert_eq!(chain_of(&said(format!("{A}\n"))), None);
        assert!(chain_of(&said(one.repeat(MAX_OWN))).is_some());
        assert_eq!(chain_of(&said(one.repeat(MAX_OWN + 1))), None);
    }

    #[test]
    fn a_commit_with_a_binary_file_is_known() {
        let numbers = format!("{A}\n1\t2\ta.md\n{B}\n1\t0\tb.md\n-\t-\tb.png\n");
        assert_eq!(binary_in(&numbers), HashSet::from([B.to_owned()]));
    }
}
