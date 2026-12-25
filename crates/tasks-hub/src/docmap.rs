//! "Open in DocMap" for a task: the places in code a task names, read and checked by the hub.
//!
//! A task names code in one of two ways: a fenced block of the language `code-ref` in its body (the schema `code-ref/1`
//! of appkit: repo, file, lines) or, older, a ref `<file>:<first>[-<last>]` that tasks.nvim writes. Both are untrusted
//! input: the blocks are found and checked by the shared port of the schema (`appkit_core::code_ref`, the same rules in
//! every app: one spelling of a path, nothing that leaves the repository), and the file of a ref goes through the same
//! check. The hub finds the repo among the tiles of this device, and docmap-desktop is started with the folder and
//! `<file>:<lines>` as separate arguments (`docmap-desktop --open-at <project> <file>:<first>[-<last>]`). The page
//! sees the repo's name and the label of the place, never a path of this machine.

use std::path::{Path, PathBuf};

use appkit_core::code_ref;
use serde_json::Value;

/// The most places of one task that are looked at.
pub const MAX_REFS: usize = 8;
/// The longest node name the page of a repo is opened at (the limit of `appkit_hub::browser::open_index_html`; a longer
/// name opens the page without a fragment).
const MAX_NODE: usize = 128;
/// The file that tells DocMap where its page is written, and the folder when it says nothing.
const DOCMAP_CONFIG: &str = ".docmap.json";
const DEFAULT_OUT_DIR: &str = "docs/map";
/// The largest `.docmap.json` that is read.
const MAX_CONFIG_BYTES: u64 = 256 * 1024;

/// A place in code, as the task names it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeRef {
    /// The name of the repository; none for a ref of tasks.nvim, which names the file only.
    pub repo: Option<String>,
    /// Repository-relative, forward slashes.
    pub file: String,
    pub first: u32,
    pub last: u32,
    /// The DocMap node the block names (`docmap.node`), if it is one the page can be opened at; never from a ref.
    pub node: Option<String>,
}

impl CodeRef {
    /// `<file>:<first>[-<last>]`, the argument of `docmap-desktop --open-at` and the label the page shows.
    #[must_use]
    pub fn at(&self) -> String {
        if self.first == self.last {
            format!("{}:{}", self.file, self.first)
        } else {
            format!("{}:{}-{}", self.file, self.first, self.last)
        }
    }
}

/// Why `file` is refused as the path of a place, in the words of `code-ref/1`; none when it may be used. The path is
/// checked by the port of the schema itself (a minimal document around it), so a ref of tasks.nvim and a block follow
/// one rule.
pub(crate) fn path_problem(file: &str) -> Option<String> {
    // The schema lets a tab, a line feed and a carriage return through (they are no NUL); no file of a repo the hub
    // opens is named with one, and a name with a line break would only make a strange label on the page.
    if file.chars().any(char::is_control) {
        return Some("file holds a control character".to_owned());
    }
    let doc = serde_json::json!({ "schema": code_ref::SCHEMA, "repo": "x", "file": file, "lines": [1, 1] });
    code_ref::problems(doc.to_string().as_bytes())
        .into_iter()
        .next()
}

fn line_of(value: &Value) -> Option<u32> {
    value
        .as_u64()
        .filter(|&n| n >= 1 && i128::from(n) <= code_ref::MAX_LINE)
        .and_then(|n| u32::try_from(n).ok())
}

/// One `code-ref/1` block, or why it is refused (a block that fails is used for nothing). The check is the one of
/// `appkit_core::code_ref::problems`; only a block without a problem is read.
///
/// # Errors
///
/// The first problem, in the words of the schema.
pub fn from_block(text: &str) -> Result<CodeRef, String> {
    if let Some(first) = code_ref::problems(text.as_bytes()).into_iter().next() {
        return Err(first);
    }
    let doc: Value = serde_json::from_str(text).map_err(|_| "not JSON in UTF-8".to_owned())?;
    let text_of = |key: &str| doc.get(key).and_then(Value::as_str).map(str::to_owned);
    let (Some(repo), Some(file)) = (text_of("repo"), text_of("file")) else {
        return Err("repo or file is missing".to_owned());
    };
    if let Some(problem) = path_problem(&file) {
        return Err(problem);
    }
    let lines = doc.get("lines").and_then(Value::as_array);
    let (Some(first), Some(last)) = (
        lines.and_then(|l| l.first()).and_then(line_of),
        lines.and_then(|l| l.get(1)).and_then(line_of),
    ) else {
        return Err("lines are not two line numbers".to_owned());
    };
    let node = doc
        .get("docmap")
        .and_then(|d| d.get("node"))
        .and_then(Value::as_str)
        .filter(|n| !n.is_empty() && n.len() <= MAX_NODE)
        .map(str::to_owned);
    Ok(CodeRef {
        repo: Some(repo),
        file,
        first,
        last,
        node,
    })
}

/// The ref `<file>:<first>[-<last>]` of tasks.nvim; none when `text` is not one (a task id, a url, a path with a
/// drive).
#[must_use]
pub fn from_ref(text: &str) -> Option<CodeRef> {
    let (file, lines) = text.rsplit_once(':')?;
    if path_problem(file).is_some() {
        return None;
    }
    let (first, last) = match lines.split_once('-') {
        Some((a, b)) => (a, b),
        None => (lines, lines),
    };
    let number = |s: &str| {
        (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .then(|| s.parse::<Value>().ok())
            .flatten()
            .and_then(|v| line_of(&v))
    };
    let (first, last) = (number(first)?, number(last)?);
    (first <= last).then(|| CodeRef {
        repo: None,
        file: file.to_owned(),
        first,
        last,
        node: None,
    })
}

/// The places a task names: its `code-ref` blocks first (a block that fails is left out), then its refs of the form
/// `<file>:<lines>` that no block already names; at most [`MAX_REFS`].
#[must_use]
pub fn collect(body: &str, refs: &[String]) -> Vec<CodeRef> {
    let mut found: Vec<CodeRef> = code_ref::blocks(body)
        .iter()
        .filter_map(|text| from_block(text).ok())
        .collect();
    for text in refs {
        if let Some(place) = from_ref(text)
            && !found
                .iter()
                .any(|p| p.file == place.file && p.first == place.first && p.last == place.last)
        {
            found.push(place);
        }
    }
    found.truncate(MAX_REFS);
    found
}

/// The path of the generated page of the repo in `folder`, relative to it: `<out_dir>/index.html`, where `out_dir` is the
/// one of the `.docmap.json` of the repo (default `docs/map`, as docmap-desktop reads it). The file is read as untrusted
/// input: a missing, too large or unreadable file or an `out_dir` that is no plain relative path gives the default or
/// nothing, never a path outside the repo (the opener checks the path once more).
#[must_use]
pub fn page_relative(folder: &Path) -> Option<String> {
    let out_dir = match std::fs::symlink_metadata(folder.join(DOCMAP_CONFIG)) {
        Ok(meta) if meta.is_file() && meta.len() <= MAX_CONFIG_BYTES => {
            let text = std::fs::read_to_string(folder.join(DOCMAP_CONFIG)).ok()?;
            let doc: Value = serde_json::from_str(&text).ok()?;
            match doc.get("out_dir") {
                None | Some(Value::Null) => DEFAULT_OUT_DIR.to_owned(),
                Some(Value::String(dir)) => dir.trim_end_matches('/').to_owned(),
                Some(_) => return None,
            }
        }
        Ok(_) => return None,
        Err(_) => DEFAULT_OUT_DIR.to_owned(),
    };
    let out_dir = out_dir.strip_prefix("./").unwrap_or(&out_dir);
    if out_dir.is_empty() || path_problem(out_dir).is_some() {
        return None;
    }
    Some(format!("{out_dir}/index.html"))
}

/// Where a place is on this machine, or why it cannot be opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Resolved {
    /// The folder of the repo (a tile of this device) in which the file is a plain file.
    Found { repo: String, folder: PathBuf },
    /// A short reason, no path.
    Refused(&'static str),
}

fn name_of(folder: &Path) -> Option<String> {
    folder.file_name().map(|n| n.to_string_lossy().into_owned())
}

/// Find the repo of `place` among the folders of the tiles. A place with a repo name needs the one folder of that name
/// (two of one name: refused, as DocMap refuses an ambiguous project); a place without one needs exactly one folder in
/// which its file is. The file must be a plain file inside the folder (a link out of it is refused).
#[must_use]
pub fn resolve(place: &CodeRef, folders: &[PathBuf]) -> Resolved {
    if path_problem(&place.file).is_some() {
        return Resolved::Refused("the path is not a plain path inside the repo");
    }
    let holds = |folder: &PathBuf| crate::editor::file_in_vault(folder, &place.file).is_ok();
    let candidates: Vec<&PathBuf> = match &place.repo {
        Some(repo) => folders
            .iter()
            .filter(|f| name_of(f).as_deref() == Some(repo.as_str()))
            .collect(),
        None => folders.iter().filter(|f| holds(f)).collect(),
    };
    match candidates.as_slice() {
        [] => Resolved::Refused(if place.repo.is_some() {
            "the repo is not one of your tiles"
        } else {
            "no repo of your tiles holds this file"
        }),
        [one] if holds(one) => Resolved::Found {
            repo: name_of(one).unwrap_or_default(),
            folder: (*one).clone(),
        },
        [_] => Resolved::Refused("the file is not in the repo"),
        _ => Resolved::Refused("more than one repo of your tiles fits"),
    }
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    const GOOD: &str = r#"{ "schema": "code-ref/1", "repo": "docmap.nvim", "file": "lua/a.lua", "lines": [22, 41] }"#;

    #[test]
    fn a_block_is_read_with_the_rules_of_the_schema() {
        let place = from_block(GOOD).unwrap();
        assert_eq!(place.at(), "lua/a.lua:22-41");
        assert_eq!(place.repo.as_deref(), Some("docmap.nvim"));
        for bad in [
            r#"{ "schema": "code-ref/2", "repo": "x", "file": "a", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "/etc/passwd", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "../a", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "C:/a", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a\\b", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "~/a", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a", "lines": [3, 2] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a", "lines": [true, 2] }"#,
            r#"{ "schema": "code-ref/1", "repo": "../x", "file": "a", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a", "lines": [1, 1], "sha": "abc" }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a\u0000", "lines": [1, 1] }"#,
            "[1]",
            "nope",
        ] {
            assert!(from_block(bad).is_err(), "{bad} was accepted");
        }
        let huge = format!(
            r#"{{ "schema": "code-ref/1", "repo": "x", "file": "a", "lines": [1, 1], "excerpt": "{}" }}"#,
            "x".repeat(code_ref::MAX_BYTES)
        );
        assert!(from_block(&huge).is_err());
    }

    #[test]
    fn a_block_may_name_the_docmap_node_a_ref_never() {
        let with = GOOD.replace(r#""lines""#, r#""docmap": { "node": "a.b" }, "lines""#);
        assert_eq!(from_block(&with).unwrap().node.as_deref(), Some("a.b"));
        assert_eq!(from_block(GOOD).unwrap().node, None);
        // A node the kit would refuse (too long) opens the page without a fragment.
        let long = GOOD.replace(
            r#""lines""#,
            &format!(r#""docmap": {{ "node": "{}" }}, "lines""#, "n".repeat(129)),
        );
        assert_eq!(from_block(&long).unwrap().node, None);
        assert_eq!(from_ref("lua/a.lua:3").unwrap().node, None);
    }

    #[test]
    fn the_page_is_where_the_docmap_json_says() {
        let root = Scratch::new("docmap-page-relative");
        let repo = |name: &str, config: Option<&str>| {
            let dir = root.join(name);
            std::fs::create_dir_all(&dir).unwrap();
            if let Some(text) = config {
                std::fs::write(dir.join(".docmap.json"), text).unwrap();
            }
            dir
        };
        assert_eq!(
            page_relative(&repo("none", None)).as_deref(),
            Some("docs/map/index.html")
        );
        assert_eq!(
            page_relative(&repo("empty", Some("{}"))).as_deref(),
            Some("docs/map/index.html")
        );
        assert_eq!(
            page_relative(&repo("own", Some(r#"{ "out_dir": "./site/map/" }"#))).as_deref(),
            Some("site/map/index.html")
        );
        for bad in [
            r#"{ "out_dir": "../x" }"#,
            r#"{ "out_dir": "/abs" }"#,
            r#"{ "out_dir": "C:/x" }"#,
            r#"{ "out_dir": "" }"#,
            r#"{ "out_dir": 3 }"#,
            "not json",
        ] {
            let dir = repo(&format!("bad{}", bad.len()), Some(bad));
            assert_eq!(page_relative(&dir), None, "{bad}");
        }
    }

    #[test]
    fn only_fenced_blocks_of_the_language_are_read() {
        let body = format!(
            "## Kontext\n\n```code-ref\n{GOOD}\n```\n\n```json\n{GOOD}\n```\n\n````md\n```code-ref\n{GOOD}\n```\n````\n\n```code-ref\n{GOOD}\n"
        );
        // One block: the json block and the one inside the longer fence are text, the unclosed one is dropped.
        assert_eq!(collect(&body, &[]).len(), 1);
    }

    /// `schemas/code-ref/1/examples/task-body.md` of appkit (the same from v0.109.0 to the pinned v0.113.4), the golden
    /// of a task body.
    const GOLDEN_BODY: &str = r#"---
title: "Example task with two code references"
status: open
---

Why `find.node` misses a namespace.

## Kontext

```code-ref
{
  "schema": "code-ref/1",
  "repo": "docmap.nvim",
  "sha": "0123456789abcdef0123456789abcdef01234567",
  "file": "lua/docmap/core/find.lua",
  "lines": [22, 41],
  "symbol": "docmap.core.find.node",
  "docmap": { "node": "docmap.core.find", "fn": "node" }
}
```

A block of another language is not a reference, whatever it holds:

```json
{ "schema": "code-ref/1", "repo": "x", "file": "/etc/passwd", "lines": [1, 1] }
```

```code-ref
{ "schema": "code-ref/1", "repo": "appkit", "file": "tools/check-wkd-intent.py", "lines": [90, 90] }
```
"#;

    #[test]
    fn the_golden_task_body_gives_its_two_places() {
        let places = collect(GOLDEN_BODY, &[]);
        assert_eq!(
            places
                .iter()
                .map(|p| (p.repo.as_deref(), p.at(), p.node.as_deref()))
                .collect::<Vec<_>>(),
            [
                (
                    Some("docmap.nvim"),
                    "lua/docmap/core/find.lua:22-41".to_owned(),
                    Some("docmap.core.find")
                ),
                (
                    Some("appkit"),
                    "tools/check-wkd-intent.py:90".to_owned(),
                    None
                ),
            ]
        );
    }

    #[test]
    fn a_block_the_schema_refuses_is_used_for_nothing_and_the_others_stay() {
        // Each of these breaks a rule of code-ref/1 that only the shared port knows (a .. path, a class, a docmap node
        // that leaves the repo, a flag that is no boolean, a language that is no plain name).
        let refused = [
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "lua/../a.lua", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a.lua", "lines": [1, 1], "class": "secret" }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a.lua", "lines": [1, 1], "docmap": { "node": "/etc" } }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a.lua", "lines": [1, 1], "dirty": "yes" }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "a.lua", "lines": [1, 1], "lang": "Lua Script" }"#,
            // the schema lets these control characters through; the hub does not
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "lua/a\tb.lua", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "lua/a\nb.lua", "lines": [1, 1] }"#,
            r#"{ "schema": "code-ref/1", "repo": "x", "file": "lua/a\rb.lua", "lines": [1, 1] }"#,
        ];
        for bad in refused {
            assert!(from_block(bad).is_err(), "{bad} was accepted");
            let body = format!("```code-ref\n{GOOD}\n```\n\n```code-ref\n{bad}\n```\n");
            assert_eq!(
                collect(&body, &[])
                    .iter()
                    .map(CodeRef::at)
                    .collect::<Vec<_>>(),
                ["lua/a.lua:22-41"],
                "{bad}"
            );
        }
    }

    #[test]
    fn a_ref_of_tasks_nvim_is_a_place_without_a_repo() {
        let place = from_ref("lua/a.lua:22-41").unwrap();
        assert_eq!((place.repo, place.first, place.last), (None, 22, 41));
        assert_eq!(from_ref("lua/a.lua:7").unwrap().at(), "lua/a.lua:7");
        for bad in [
            "lua/a.lua",
            "lua/a.lua:x",
            "lua/a.lua:5-3",
            "C:/a.lua:3",
            "/a.lua:3",
            "../a.lua:3",
            "a:b:3",
            "lib.nvim/some-task",
            "https://example.com:80",
            "lua/a\tb.lua:3",
            "lua/a\nb.lua:3",
        ] {
            assert!(from_ref(bad).is_none(), "{bad} was accepted");
        }
    }

    #[test]
    fn a_ref_a_block_already_names_is_not_listed_twice() {
        let body = format!("```code-ref\n{GOOD}\n```");
        let refs = ["lua/a.lua:22-41".to_owned(), "lua/b.lua:1".to_owned()];
        let places = collect(&body, &refs);
        assert_eq!(
            places.iter().map(CodeRef::at).collect::<Vec<_>>(),
            ["lua/a.lua:22-41", "lua/b.lua:1"]
        );
    }

    #[test]
    fn the_front_matter_is_not_body() {
        let body = format!("---\ntitle: x\n---\n```code-ref\n{GOOD}\n```\n");
        assert_eq!(collect(&body, &[]).len(), 1);
        let hidden = format!("---\nnote: |\n  ```code-ref\n  {GOOD}\n  ```\n---\ntext\n");
        assert!(collect(&hidden, &[]).is_empty());
    }

    #[test]
    fn a_repo_is_found_by_its_folder_name_and_the_file_must_be_in_it() {
        let root = Scratch::new("docmap-resolve");
        let one = root.join("one");
        let two = root.join("two");
        std::fs::create_dir_all(one.join("lua")).unwrap();
        std::fs::create_dir_all(&two).unwrap();
        std::fs::write(one.join("lua").join("a.lua"), "x").unwrap();
        let folders = vec![one.clone(), two.clone()];
        let place = |repo: Option<&str>, file: &str| CodeRef {
            repo: repo.map(str::to_owned),
            file: file.to_owned(),
            first: 1,
            last: 1,
            node: None,
        };
        assert_eq!(
            resolve(&place(Some("one"), "lua/a.lua"), &folders),
            Resolved::Found {
                repo: "one".to_owned(),
                folder: one.clone()
            }
        );
        assert_eq!(
            resolve(&place(None, "lua/a.lua"), &folders),
            Resolved::Found {
                repo: "one".to_owned(),
                folder: one
            }
        );
        for (p, why) in [
            (
                place(Some("three"), "lua/a.lua"),
                "the repo is not one of your tiles",
            ),
            (
                place(Some("two"), "lua/a.lua"),
                "the file is not in the repo",
            ),
            (
                place(None, "lua/zz.lua"),
                "no repo of your tiles holds this file",
            ),
            (
                place(Some("one"), "../x"),
                "the path is not a plain path inside the repo",
            ),
        ] {
            assert_eq!(resolve(&p, &folders), Resolved::Refused(why));
        }
        // The same file in two repos: a place without a repo does not guess.
        std::fs::create_dir_all(two.join("lua")).unwrap();
        std::fs::write(two.join("lua").join("a.lua"), "x").unwrap();
        assert_eq!(
            resolve(&place(None, "lua/a.lua"), &folders),
            Resolved::Refused("more than one repo of your tiles fits")
        );
    }
}
