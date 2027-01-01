//! The files the text of a task or a learning path links to (`[Book](../../../../Literatur/x.pdf#page=68)`,
//! `![Circuit](assets/circuit.png)`), for a paired phone: it reaches no folder of this machine.
//!
//! A link is relative to the file it stands in, as the PC opens it. Which files may be handed on:
//!
//! - only the target of a link of the text the asker reads ([`targets`]), never a path somebody names;
//! - only below the folder of the checkouts (`REPOS_DIR`) or in the vault, by its words and once every link of the file
//!   system is followed;
//! - of the vault only files of a released area, and no document of it (`.md`) nor anything of its meetings, contacts and
//!   work time: those have routes of their own that cut them;
//! - nothing of another vault, nothing of a repo of the work, no name of the deny list (`repo_text::denied`) and nothing
//!   in or called by a name that starts with a dot.
//!
//! What is refused is not listed, so the page shows its words as it did before. A file that is not on the disk is listed
//! without a size: GitHub may have it, and the page can say that the PC does not.

use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use crate::repo_text;

/// The most links of one text that are looked up.
pub const MAX_LINKS: usize = 300;
/// The longest link taken, as it is written.
const MAX_LINK: usize = 500;
/// The largest `.git/config` read.
const MAX_CONFIG: u64 = 256 * 1024;
/// Folders of an area whose files reach a phone only through the routes that cut them.
const CUT_ELSEWHERE: [&str; 5] = ["meetings", "contacts", "time", "study", "decisions"];

/// Where the links of a text lead.
pub struct Base<'a> {
    pub vault: &'a Path,
    /// The folder of the checkouts; none: only files of the vault.
    pub repos: Option<&'a Path>,
    /// The file the text stands in, relative to the vault.
    pub container: &'a str,
}

/// A file a link leads to, by the words of the link; whether it is there is looked up later.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    path: PathBuf,
    place: Place,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Place {
    /// In the vault, in this area.
    Vault { area: String },
    /// Below the folder of the checkouts.
    Repos,
}

/// The targets of the links and images of a Markdown text, without the place in them (`#page=68`), in their order and each
/// once. Only what may be a relative path of a file: no address, no path from a root.
#[must_use]
pub fn targets(text: &str) -> Vec<String> {
    let mut found: Vec<String> = Vec::new();
    for (at, _) in text.match_indices("](") {
        let rest = text[at + 2..].trim_start_matches([' ', '\t']);
        let written = if let Some(inner) = rest.strip_prefix('<') {
            inner.split(['>', '\n']).next().unwrap_or_default()
        } else {
            bare(rest)
        };
        if let Some(link) = without_place(written)
            && found.len() < MAX_LINKS
            && !found.iter().any(|f| f == link)
        {
            found.push(link.to_owned());
        }
    }
    found
}

/// A target without angle brackets: up to white space or the bracket that closes the link (brackets in pairs are its own).
fn bare(rest: &str) -> &str {
    let mut open = 0_usize;
    for (at, c) in rest.char_indices() {
        match c {
            '(' => open += 1,
            ')' if open == 0 => return &rest[..at],
            ')' => open -= 1,
            c if c.is_whitespace() => return &rest[..at],
            _ => {}
        }
    }
    ""
}

/// The link without its place, when it may be the relative path of a file.
#[must_use]
pub fn without_place(link: &str) -> Option<&str> {
    let file = link.split('#').next().unwrap_or_default();
    let plain = !file.is_empty()
        && file.len() <= MAX_LINK
        && !file.starts_with('/')
        && !file.contains(['\\', ':', '?'])
        && !file.chars().any(char::is_control);
    plain.then_some(file)
}

/// The links of a document of the engine (`tasks.task`, `tasks.path`): of its text, and of the label and note of each
/// point. `link` of a point is the first link of its label, as the engine read it.
#[must_use]
pub fn targets_of(doc: &Value) -> Vec<String> {
    let mut found = targets(doc["body"].as_str().unwrap_or_default());
    for node in doc["nodes"].as_array().into_iter().flatten() {
        let label = node["link"].as_str().and_then(without_place);
        let note = targets(node["note"].as_str().unwrap_or_default());
        for link in label.map(str::to_owned).into_iter().chain(note) {
            if found.len() < MAX_LINKS && !found.contains(&link) {
                found.push(link);
            }
        }
    }
    found
}

/// A part of a path as the link writes it: `%20` read, and nothing that is no plain name of a file or a folder. `None`:
/// refused.
fn part(written: &str) -> Option<String> {
    let bytes = written.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let escaped = (bytes[i] == b'%')
            .then(|| written.get(i + 1..i + 3))
            .flatten()
            .filter(|hex| hex.bytes().all(|c| c.is_ascii_hexdigit()))
            .and_then(|hex| u8::from_str_radix(hex, 16).ok());
        out.push(escaped.unwrap_or(bytes[i]));
        i += if escaped.is_some() { 3 } else { 1 };
    }
    let name = String::from_utf8(out).ok()?;
    // Windows drops a dot or a space at the end of a name: `x.pem.` would be `x.pem`.
    let plain = !name.starts_with('.')
        && !name.ends_with(['.', ' '])
        && !name.contains(['/', '\\', ':'])
        && !name.chars().any(char::is_control);
    plain.then_some(name)
}

impl Base<'_> {
    /// The file `link` (as [`targets`] gives it) leads to; `None`: none that may be handed on. `released`: whether the
    /// asker sees an area of the vault.
    #[must_use]
    pub fn target(&self, link: &str, released: impl Fn(&str) -> bool) -> Option<Target> {
        let link = without_place(link)?;
        let vault = self.vault.canonicalize().ok()?;
        let repos = self.repos.and_then(|r| r.canonicalize().ok());
        // Part by part: a canonical path of Windows (`\\?\`) knows no `/`.
        let mut path = vault.clone();
        path.extend(self.container.split('/'));
        path.pop();
        for written in link.split('/') {
            match written {
                "" | "." => {}
                ".." => {
                    path.pop();
                }
                _ => path.push(part(written)?),
            }
        }
        let place = place_of(&path, &vault, repos.as_deref())?;
        if let Place::Vault { area } = &place
            && !released(area)
        {
            return None;
        }
        Some(Target { path, place })
    }

    /// The file itself, once every link of the file system is followed, and its size. `None`: it is not there, or it is
    /// really a file the words of the link did not say and that may not be handed on.
    #[must_use]
    pub fn open(&self, target: &Target) -> Option<(PathBuf, u64)> {
        let real = target.path.canonicalize().ok()?;
        let meta = std::fs::metadata(&real)
            .ok()
            .filter(std::fs::Metadata::is_file)?;
        let vault = self.vault.canonicalize().ok()?;
        let repos = self.repos.and_then(|r| r.canonicalize().ok());
        // A link of the file system in an area leads to no other area, and one in a repo not into the vault.
        (place_of(&real, &vault, repos.as_deref())? == target.place).then_some((real, meta.len()))
    }

    /// The files the links lead to, as a phone is told of them (`linked_files`): the link, the size (none: not on this
    /// machine) and the address on GitHub (none: the repo has none).
    #[must_use]
    pub fn listed(&self, links: &[String], released: impl Fn(&str) -> bool) -> Vec<Value> {
        let mut out = Vec::new();
        for link in links {
            let Some(target) = self.target(link, &released) else {
                continue;
            };
            let real = self.open(&target);
            // There, but really a file that may not be handed on: as if it was not linked.
            if real.is_none() && target.path.exists() {
                continue;
            }
            let mut entry = json!({ "link": link });
            if let Some((_, size)) = &real {
                entry["size"] = json!(size);
            }
            if let Some(address) = self.github(&target) {
                entry["github"] = json!(address);
            }
            out.push(entry);
        }
        out
    }

    /// The address of the file on GitHub, from the remote `origin` of the repo it lies in.
    fn github(&self, target: &Target) -> Option<String> {
        let repo = repo_of(&target.path)?;
        let origin = origin_of(&config_of(repo)?)?;
        let (owner, name) = on_github(&origin)?;
        let inside = target.path.strip_prefix(repo).ok()?;
        let mut address = format!("https://github.com/{owner}/{name}/blob/HEAD");
        for part in inside.components() {
            address.push('/');
            address.push_str(&escaped(part.as_os_str().to_str()?));
        }
        Some(address)
    }
}

/// Where the file `path` lies, when it may be handed on from there. Both folders are canonical.
fn place_of(path: &Path, vault: &Path, repos: Option<&Path>) -> Option<Place> {
    let (inside, in_vault) = match path.strip_prefix(vault) {
        Ok(inside) => (inside, true),
        Err(_) => (path.strip_prefix(repos?).ok()?, false),
    };
    let parts: Option<Vec<&str>> = inside
        .components()
        .map(|c| c.as_os_str().to_str())
        .collect();
    let parts = parts?;
    // A file beside the areas or the repos belongs to none of them.
    let (first, last) = (parts.first()?, parts.last()?);
    if parts.len() < 2
        || parts.iter().any(|p| p.starts_with('.'))
        || repo_text::denied(&parts.join("/"))
    {
        return None;
    }
    if in_vault {
        let document = last.to_lowercase().ends_with(".md");
        let cut = parts[1..]
            .iter()
            .any(|p| CUT_ELSEWHERE.contains(&p.to_lowercase().as_str()));
        return (!document && !cut).then(|| Place::Vault {
            area: (*first).to_owned(),
        });
    }
    let root = repos?;
    let of_another = path
        .ancestors()
        .skip(1)
        .take_while(|folder| *folder != root)
        .any(|folder| folder.join("tasks-vault.json").exists() || repo_text::of_work(folder));
    let work = repo_of(path)
        .and_then(config_of)
        .is_some_and(|config| repo_text::names_the_work(&config));
    (!of_another && !work).then_some(Place::Repos)
}

/// The repo the file lies in: the nearest folder above it with a `.git`.
fn repo_of(path: &Path) -> Option<&Path> {
    path.ancestors()
        .skip(1)
        .find(|folder| folder.join(".git").exists())
}

/// The configuration of the repo in `folder`; of a worktree (`.git` is a file) that of the repository it belongs to.
fn config_of(folder: &Path) -> Option<String> {
    let git = folder.join(".git");
    if git.is_dir() {
        return small(&git.join("config"));
    }
    let text = small(&git)?;
    let own = folder.join(text.trim().strip_prefix("gitdir:")?.trim());
    let common =
        small(&own.join("commondir")).map_or_else(|| own.clone(), |common| own.join(common.trim()));
    small(&common.join("config"))
}

fn small(file: &Path) -> Option<String> {
    use std::io::Read as _;
    let mut text = String::new();
    std::fs::File::open(file)
        .ok()?
        .take(MAX_CONFIG)
        .read_to_string(&mut text)
        .ok()?;
    Some(text)
}

/// The address of the remote `origin` in a configuration of git.
fn origin_of(config: &str) -> Option<String> {
    let mut here = false;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            here = line == r#"[remote "origin"]"#;
        } else if here
            && let Some((key, value)) = line.split_once('=')
            && key.trim().eq_ignore_ascii_case("url")
        {
            return Some(value.trim().trim_matches('"').to_owned());
        }
    }
    None
}

/// The owner and the name of a repository of github.com from the address of a remote; only plain names.
fn on_github(remote: &str) -> Option<(&str, &str)> {
    let rest = [
        "https://github.com/",
        "git@github.com:",
        "ssh://git@github.com/",
    ]
    .iter()
    .find_map(|start| remote.strip_prefix(start))?;
    let (owner, name) = rest.trim_end_matches('/').split_once('/')?;
    let name = name.strip_suffix(".git").unwrap_or(name);
    let plain = |text: &str, more: &[char]| {
        !text.is_empty()
            && text.len() <= 100
            && text
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || more.contains(&c))
    };
    (plain(owner, &[]) && plain(name, &['.', '_']) && !name.starts_with('.'))
        .then_some((owner, name))
}

/// A part of an address: every byte but the unreserved ones escaped.
fn escaped(part: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::new();
    for b in part.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.' | b'_' | b'~') {
            out.push(char::from(b));
        } else {
            let _ = write!(out, "%{b:02X}");
        }
    }
    out
}

/// The media type a file is handed on with. An HTML file and everything that is read as text is plain text: nothing of it
/// is ever a page. What is none of these is only bytes.
#[must_use]
pub fn content_type(path: &Path) -> &'static str {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_lowercase();
    if let Some(kind) =
        crate::assets::content_type(&name).or_else(|| crate::assets::media_type(&name))
    {
        return kind;
    }
    match name.rsplit_once('.').map_or("", |(_, ending)| ending) {
        "pdf" => "application/pdf",
        "epub" => "application/epub+zip",
        "md" | "txt" | "html" | "htm" | "css" | "js" | "mjs" | "ts" | "svelte" | "json"
        | "jsonl" | "toml" | "yaml" | "yml" | "csv" | "tsv" | "xml" | "lua" | "rs" | "py" | "c"
        | "h" | "cpp" | "hpp" | "cs" | "java" | "go" | "rb" | "php" | "sql" | "vim" | "sh"
        | "bash" | "zsh" | "ps1" | "bat" | "cmd" | "patch" | "diff" | "tex" | "ini" | "cfg"
        | "conf" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Dir(PathBuf);

    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn write(file: &Path, text: &str) {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, text).unwrap();
    }

    /// A folder of checkouts: a vault with a released and a private area, a repo of books, one of the work.
    fn repos(name: &str) -> Dir {
        let root =
            std::env::temp_dir().join(format!("tasks-hub-linked-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for (file, text) in [
            ("vault/tasks-vault.json", "{}"),
            ("vault/a/ROADMAP/paths/p/p.md", "x"),
            ("vault/a/ROADMAP/paths/p/assets/circuit one.png", "png"),
            ("vault/a/ROADMAP/tasks/t.md", "x"),
            ("vault/a/ROADMAP/meetings/m/assets/who.png", "x"),
            ("vault/private/assets/x.png", "x"),
            ("vault/top.png", "x"),
            ("Books/one/Book (2nd).pdf", "pdf"),
            ("Books/.env", "x"),
            ("Books/keys/id.pem", "x"),
            ("Books/.git/config", "[core]\n\tbare = false\n[remote \"other\"]\n\turl = https://github.com/no/no\n[remote \"origin\"]\n\turl = https://github.com/Me/Books.git\n"),
            ("Loose/x.pdf", "x"),
            ("Tricentis-Notes/x.pdf", "x"),
            ("hidden-work/.git/config", "[remote \"origin\"]\n\turl = https://example.org/Tricentis/x.git\n"),
            ("hidden-work/x.pdf", "x"),
            ("other-vault/tasks-vault.json", "{}"),
            ("other-vault/b/x.pdf", "x"),
            ("beside.pdf", "x"),
        ] {
            write(&root.join(file), text);
        }
        Dir(root)
    }

    fn base<'a>(vault: &'a Path, repos: &'a Path) -> Base<'a> {
        Base {
            vault,
            repos: Some(repos),
            container: "a/ROADMAP/paths/p/p.md",
        }
    }

    #[test]
    fn the_targets_of_a_text_are_its_relative_links_each_once_without_their_place() {
        let text = "[a](../x.pdf#page=3) [b](../x.pdf) ![c](assets/c.png \"title\") [d](<my file.pdf#page=1>) \
                    [e](y(1).pdf) [web](https://example.org/z.pdf) [here](#point) [root](/etc/passwd) \
                    [drive](C:/x) [back](..\\x) [open](never";
        assert_eq!(
            targets(text),
            ["../x.pdf", "assets/c.png", "my file.pdf", "y(1).pdf"]
        );
        assert_eq!(targets(&"[x](a.pdf) ".repeat(MAX_LINKS + 5)), ["a.pdf"]);
    }

    #[test]
    fn the_links_of_a_path_are_those_of_its_text_its_labels_and_its_notes() {
        let doc = json!({
            "body": "[a](a.pdf)",
            "nodes": [
                { "link": "../b.pdf#page=2", "note": "[c](c.pdf) [a](a.pdf)" },
                { "link": "https://example.org", "label": "[d](d.pdf)" },
                { "label": "none" }
            ]
        });
        assert_eq!(targets_of(&doc), ["a.pdf", "../b.pdf", "c.pdf"]);
        assert!(targets_of(&json!({})).is_empty());
    }

    #[test]
    fn a_link_leads_to_a_file_of_a_released_area_or_of_a_repo_and_nowhere_else() {
        let dir = repos("where");
        let vault = dir.0.join("vault");
        let base = base(&vault, &dir.0);
        let released = |area: &str| area == "a";
        let size = |link: &str| {
            base.target(link, released)
                .and_then(|t| base.open(&t))
                .map(|(_, size)| size)
        };
        for link in [
            "assets/circuit%20one.png",
            "assets/circuit one.png",
            "./assets/circuit one.png",
            "../../../../../Books/one/Book (2nd).pdf",
            "../../../../../Books/one/Book%20%282nd%29.pdf",
        ] {
            assert_eq!(size(link), Some(3), "{link}");
        }
        assert_eq!(size("../../../../../Loose/x.pdf"), Some(1));
        for link in [
            // the vault: a document, a meeting, an area not released, a file of no area
            "../../tasks/t.md",
            "../../meetings/m/assets/who.png",
            "../../../../private/assets/x.png",
            "../../../../top.png",
            // the repos: a login, a hidden file, another vault, the work by its name and by its remote, no repo
            "../../../../../Books/keys/id.pem",
            "../../../../../Books/.env",
            "../../../../../Books/.git/config",
            "../../../../../other-vault/b/x.pdf",
            "../../../../../Tricentis-Notes/x.pdf",
            "../../../../../hidden-work/x.pdf",
            "../../../../../beside.pdf",
            // out of both, and escapes that hide a way
            "../../../../../../../x.pdf",
            "%2e%2e/%2e%2e/tasks/t.png",
            "assets%2Fcircuit one.png",
            "assets/x%00.png",
            "/etc/passwd",
            "",
        ] {
            assert_eq!(base.target(link, released), None, "{link}");
        }
        // Without the folder of the checkouts there is only the vault.
        let alone = Base {
            repos: None,
            ..base
        };
        assert!(alone.target("assets/circuit one.png", released).is_some());
        assert_eq!(
            alone.target("../../../../../Books/one/Book (2nd).pdf", released),
            None
        );
    }

    /// A link of the file system is followed before the file is judged: what it really is counts.
    #[test]
    fn a_link_of_the_file_system_does_not_lead_to_a_file_the_words_did_not_name() {
        let dir = repos("symlink");
        let vault = dir.0.join("vault");
        let outside = Dir(dir.0.with_extension("outside"));
        write(&outside.0.join("secret.pdf"), "x");
        // No word of the link starts with a dot, the folder it leads to does.
        write(&dir.0.join("Books/.kept/notes.pdf"), "x");
        for (to, at) in [
            (outside.0.clone(), dir.0.join("Books/out")),
            (
                vault.join("private/assets"),
                vault.join("a/ROADMAP/paths/p/assets/in"),
            ),
            (dir.0.join("Books/keys"), dir.0.join("Books/pages")),
            (dir.0.join("Books/.kept"), dir.0.join("Books/kept")),
        ] {
            if !linked_folder(&to, &at) {
                eprintln!("SKIP: no link of a folder can be made here");
                return;
            }
        }
        let base = base(&vault, &dir.0);
        let links = [
            "../../../../../Books/out/secret.pdf".to_owned(),
            "assets/in/x.png".to_owned(),
            "../../../../../Books/pages/id.pem".to_owned(),
            "../../../../../Books/kept/notes.pdf".to_owned(),
        ];
        for link in &links {
            let open = base.target(link, |_| true).and_then(|t| base.open(&t));
            assert_eq!(open, None, "{link}");
        }
        assert!(
            base.listed(&links, |_| true).is_empty(),
            "nor is it told of"
        );
    }

    #[cfg(unix)]
    fn linked_folder(to: &Path, at: &Path) -> bool {
        std::os::unix::fs::symlink(to, at).is_ok()
    }

    /// A junction needs no right of its own.
    #[cfg(windows)]
    fn linked_folder(to: &Path, at: &Path) -> bool {
        std::os::windows::fs::symlink_dir(to, at).is_ok()
            || std::process::Command::new("cmd")
                .args(["/c", "mklink", "/J"])
                .arg(at)
                .arg(to)
                .output()
                .is_ok_and(|o| o.status.success())
    }

    #[test]
    fn the_list_says_the_size_and_the_address_and_leaves_out_what_may_not_be_handed_on() {
        let dir = repos("list");
        let vault = dir.0.join("vault");
        let base = base(&vault, &dir.0);
        let links: Vec<String> = [
            "../../../../../Books/one/Book (2nd).pdf",
            "../../../../../Books/gone.pdf",
            "../../../../../Loose/x.pdf",
            "../../../../private/assets/x.png",
        ]
        .map(str::to_owned)
        .into();
        assert_eq!(
            Value::Array(base.listed(&links, |area| area == "a")),
            json!([
                { "link": links[0], "size": 3, "github": "https://github.com/Me/Books/blob/HEAD/one/Book%20%282nd%29.pdf" },
                { "link": links[1], "github": "https://github.com/Me/Books/blob/HEAD/gone.pdf" },
                { "link": links[2], "size": 1 }
            ])
        );
    }

    /// A worktree of a repo has the address of the repository it belongs to.
    #[test]
    fn a_worktree_is_read_through_the_repository_it_belongs_to() {
        let dir = repos("worktree");
        write(
            &dir.0.join("Tree/.git"),
            &format!(
                "gitdir: {}\n",
                dir.0.join("Books/.git/worktrees/Tree").display()
            ),
        );
        write(
            &dir.0.join("Books/.git/worktrees/Tree/commondir"),
            "../..\n",
        );
        let config = config_of(&dir.0.join("Tree")).unwrap();
        assert_eq!(
            origin_of(&config).as_deref(),
            Some("https://github.com/Me/Books.git")
        );
    }

    #[test]
    fn only_a_plain_repository_of_github_is_an_address() {
        for remote in [
            "https://github.com/Me/Books.git",
            "https://github.com/Me/Books/",
            "git@github.com:Me/Books.git",
            "ssh://git@github.com/Me/Books.git",
        ] {
            assert_eq!(on_github(remote), Some(("Me", "Books")), "{remote}");
        }
        for remote in [
            "https://github.com.evil.example/Me/Books",
            "https://user:pw@github.com/Me/Books",
            "https://github.com/Me",
            "https://github.com/Me/Books/more",
            "https://github.com/Me/..",
            "https://github.com/M e/Books",
            "http://github.com/Me/Books",
        ] {
            assert_eq!(on_github(remote), None, "{remote}");
        }
    }

    #[test]
    fn a_page_is_handed_on_as_text_and_what_nobody_knows_as_bytes() {
        for (name, kind) in [
            ("x.PDF", "application/pdf"),
            ("x.svg", "image/svg+xml"),
            ("x.html", "text/plain; charset=utf-8"),
            ("x.lua", "text/plain; charset=utf-8"),
            ("x.mp4", "video/mp4"),
            ("x.exe", "application/octet-stream"),
            ("x", "application/octet-stream"),
        ] {
            assert_eq!(content_type(Path::new(name)), kind, "{name}");
        }
    }
}
