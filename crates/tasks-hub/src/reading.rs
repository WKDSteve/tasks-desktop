//! The reading places of a learning point: the links inside its label, and the file and page one of them names.
//!
//! The page names a point and the number of a link, never a file; the hub reads the label out of the engine's document
//! and counts the links itself. So both sides must count alike: this is the grammar of `pointLinks` in
//! `ui/src/lib/paths.ts` (which is the engine's rule for the link of a point), and both are held by the same cases,
//! `ui/src/lib/point-links.cases.json`.
//!
//! A PDF opens only below a folder the person entered (`reading` of `config.json`, none by default) in the viewer they
//! chose; the checks and the start are appkit's (`appkit_hub::document`).

use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config;
use crate::editor::Viewer;

/// The most folders the settings hold.
pub const MAX_FOLDERS: usize = 16;
/// The longest path of a folder, in bytes.
const MAX_PATH: usize = 1024;
/// The largest body of `POST /api/tasks/reading`: the longest list, each path with every byte escaped, and room.
pub const MAX_BODY_BYTES: usize = 64 * 1024;

/// `reading` of `config.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReadingSettings {
    /// The folders whose PDFs may be opened, with everything below them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub folders: Vec<PathBuf>,
    #[serde(default)]
    pub viewer: ViewerName,
}

/// The viewer as the settings and the page name it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ViewerName {
    /// The program the system opens a PDF with; it gets no page.
    #[default]
    System,
    /// SumatraPDF, which begins at the page.
    Sumatra,
}

impl From<ViewerName> for Viewer {
    fn from(name: ViewerName) -> Self {
        match name {
            ViewerName::System => Self::System,
            ViewerName::Sumatra => Self::Sumatra,
        }
    }
}

impl From<Viewer> for ViewerName {
    fn from(viewer: Viewer) -> Self {
        match viewer {
            Viewer::System => Self::System,
            Viewer::Sumatra => Self::Sumatra,
        }
    }
}

/// The settings of the reading places. The program has [`SettingsFile`].
pub trait ReadingAdmin: Send + Sync {
    /// # Errors
    ///
    /// The settings cannot be read.
    fn get(&self) -> Result<ReadingSettings, String>;

    /// Keep `wanted`. A folder that is new must be there ([`crate::app::checked_folder`]); one the settings have already
    /// stays also while its drive is not connected.
    ///
    /// # Errors
    ///
    /// Why nothing was changed.
    fn set(&self, wanted: ReadingSettings) -> Result<(), SetError>;
}

/// Why the settings were not changed.
#[derive(Debug, PartialEq, Eq)]
pub enum SetError {
    /// The folder with this number (from 0) is not one to open files from.
    Folder(usize, String),
    /// The file of the settings cannot be read or written.
    File(String),
}

/// The settings as the key `reading` of `config.json`.
pub struct SettingsFile {
    dir: PathBuf,
    gate: Option<Arc<tokio::sync::Mutex<()>>>,
}

impl SettingsFile {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, gate: None }
    }

    /// Change the file only through `gate`, as every writer of the settings (`keeprunning::SettingsFile::with_gate`).
    #[must_use]
    pub fn with_gate(mut self, gate: Arc<tokio::sync::Mutex<()>>) -> Self {
        self.gate = Some(gate);
        self
    }
}

impl ReadingAdmin for SettingsFile {
    fn get(&self) -> Result<ReadingSettings, String> {
        config::load_file(&self.dir)
            .map(|file| file.app.reading.unwrap_or_default())
            .map_err(|_| "the settings file cannot be read".to_owned())
    }

    fn set(&self, wanted: ReadingSettings) -> Result<(), SetError> {
        let _one = self.gate.as_ref().map(|gate| gate.blocking_lock());
        let mut file = config::load_file(&self.dir)
            .map_err(|_| SetError::File("the settings file cannot be read".to_owned()))?;
        let kept = file.app.reading.take().unwrap_or_default().folders;
        for (i, folder) in wanted.folders.iter().enumerate() {
            if !kept.contains(folder) {
                let text = folder.to_str().unwrap_or_default();
                crate::app::checked_folder(text).map_err(|why| SetError::Folder(i, why))?;
            }
        }
        // The default is no key at all: the file says only what the person asked for.
        file.app.reading = (wanted != ReadingSettings::default()).then_some(wanted);
        config::save_file(&self.dir, &file).map_err(SetError::File)
    }
}

/// The settings of a `POST` body `{ "folders": ["E:/books"], "viewer": "system" | "sumatra" }`, both given.
///
/// # Errors
///
/// Why, for the page.
pub fn settings_of(body: &[u8]) -> Result<ReadingSettings, &'static str> {
    #[derive(Deserialize)]
    #[serde(deny_unknown_fields)]
    struct Body {
        folders: Vec<String>,
        viewer: ViewerName,
    }
    let body: Body = serde_json::from_slice(body).map_err(|_| {
        "the body is { \"folders\": [path], \"viewer\": \"system\" or \"sumatra\" }"
    })?;
    if body.folders.len() > MAX_FOLDERS {
        return Err("too many folders");
    }
    let mut folders: Vec<PathBuf> = Vec::with_capacity(body.folders.len());
    for folder in &body.folders {
        let folder = folder.trim();
        if folder.is_empty() || folder.len() > MAX_PATH || folder.chars().any(char::is_control) {
            return Err("a folder is a path of at most 1024 bytes");
        }
        let folder = PathBuf::from(folder);
        if !folders.contains(&folder) {
            folders.push(folder);
        }
    }
    Ok(ReadingSettings {
        folders,
        viewer: body.viewer,
    })
}

/// The PDF a link names, and its page.
#[derive(Debug, PartialEq, Eq)]
pub struct Place {
    pub file: PathBuf,
    pub page: Option<std::num::NonZeroU32>,
}

/// The place that link `link` (from 0) of the point with `index` in `nodes` names, seen from the Markdown file `from`.
/// Whether the file may be opened is not asked here. `None`: no such point or link, or a link that names no file.
#[must_use]
pub fn place_of(nodes: &Value, index: u64, link: usize, from: &Path) -> Option<Place> {
    let label = nodes
        .as_array()?
        .iter()
        .find(|node| node["index"].as_u64() == Some(index))?["label"]
        .as_str()?;
    let (name, page) = file_of(link_targets(label).get(link)?)?;
    Some(Place {
        file: from.parent()?.join(name),
        page: page.and_then(std::num::NonZeroU32::new),
    })
}

/// A blank as the engine reads one (Lua's `%s`): a no-break space is part of a target.
fn blank(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\u{b}' | '\u{c}' | '\r')
}

/// The end of a target that begins at `at`: no blanks, parentheses balanced one level deep. `None`: there is none.
fn target_end(s: &[char], at: usize) -> Option<usize> {
    let mut i = at;
    while let Some(&c) = s.get(i) {
        if c == '(' {
            let inner = s[i + 1..]
                .iter()
                .position(|&c| c == '(' || c == ')' || blank(c));
            match inner {
                Some(n) if s[i + 1 + n] == ')' => i += n + 2,
                _ => break,
            }
        } else if c == ')' || blank(c) {
            break;
        } else {
            i += 1;
        }
    }
    (i > at).then_some(i)
}

/// What closes a link after its target: `)`, or blanks, a title in quotes and `)`. The index behind it.
fn close_end(s: &[char], at: usize) -> Option<usize> {
    let skip = |mut i: usize| {
        while s.get(i).copied().is_some_and(blank) {
            i += 1;
        }
        i
    };
    let mut i = skip(at);
    if let (true, Some(&quote @ ('"' | '\''))) = (i > at, s.get(i)) {
        let end = s[i + 1..].iter().position(|&c| c == quote)?;
        i = skip(i + end + 2);
    }
    (s.get(i) == Some(&')')).then_some(i + 1)
}

/// A link or image found in a label: `[text](target …)`.
struct Found {
    text: (usize, usize),
    target: (usize, usize),
    end: usize,
}

/// The link whose `[` is at `open`; an image may have an empty text.
fn link_at(s: &[char], open: usize, empty_text: bool) -> Option<Found> {
    if s.get(open) != Some(&'[') {
        return None;
    }
    let text = open + 1;
    let text_end = text + s[text..].iter().position(|&c| c == '[' || c == ']')?;
    if s[text_end] != ']' || (text_end == text && !empty_text) || s.get(text_end + 1) != Some(&'(')
    {
        return None;
    }
    let target = text_end + 2;
    let target_end = target_end(s, target)?;
    Some(Found {
        text: (text, text_end),
        target: (target, target_end),
        end: close_end(s, target_end)?,
    })
}

/// The label with its images taken out, each left as its alternative text, or the name of its file.
fn without_images(s: &[char]) -> Vec<char> {
    let mut out = Vec::with_capacity(s.len());
    let mut i = 0;
    while i < s.len() {
        let image = (s[i] == '!').then(|| link_at(s, i + 1, true)).flatten();
        let Some(image) = image else {
            out.push(s[i]);
            i += 1;
            continue;
        };
        if image.text.0 < image.text.1 {
            out.extend(&s[image.text.0..image.text.1]);
        } else {
            let target = &s[image.target.0..image.target.1];
            let name = target.iter().rposition(|&c| c == '/').map_or(0, |n| n + 1);
            out.extend(&target[name..]);
        }
        i = image.end;
    }
    out
}

/// The targets of the links inside `label`, in the order written: what the page numbers from 0.
#[must_use]
pub fn link_targets(label: &str) -> Vec<String> {
    let whole: Vec<char> = label.trim().chars().collect();
    // A label that is one image as a whole has no link.
    if whole.first() == Some(&'!') && link_at(&whole, 1, true).is_some_and(|i| i.end == whole.len())
    {
        return Vec::new();
    }
    let s = without_images(&whole);
    let mut out = Vec::new();
    let mut i = 0;
    while i < s.len() {
        let link = (i == 0 || s[i - 1] != '!')
            .then(|| link_at(&s, i, false))
            .flatten();
        if let Some(link) = link {
            out.push(s[link.target.0..link.target.1].iter().collect());
            i = link.end;
        } else {
            i += 1;
        }
    }
    out
}

/// The file a target names, as written but percent-decoded, and the page of `#page=N`. `None`: an address (anything
/// with a scheme), or a target that names no file.
#[must_use]
pub fn file_of(target: &str) -> Option<(String, Option<u32>)> {
    if has_scheme(target) {
        return None;
    }
    let (path, hash) = target.split_once('#').unwrap_or((target, ""));
    let path = path.split_once('?').map_or(path, |(path, _)| path);
    if path.is_empty() {
        return None;
    }
    let page = hash
        .split('&')
        .find_map(|part| part.strip_prefix("page="))
        .filter(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|n| n.parse().ok());
    Some((decoded(path).unwrap_or_else(|| path.to_owned()), page))
}

/// `mailto:`, `https:`; a drive letter (`C:\`) is no scheme.
fn has_scheme(target: &str) -> bool {
    target.split_once(':').is_some_and(|(scheme, _)| {
        scheme.len() > 1
            && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
    })
}

/// `%20` and its like taken back; `None` for a stray `%` or bytes that are no text (the name then stays as written).
fn decoded(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let digit = |at: usize| bytes.get(at).and_then(|&b| char::from(b).to_digit(16));
            let value = digit(i + 1)? * 16 + digit(i + 2)?;
            out.push(u8::try_from(value).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    fn cases() -> serde_json::Value {
        serde_json::from_str(include_str!("../../../ui/src/lib/point-links.cases.json")).unwrap()
    }

    #[test]
    fn the_links_of_a_label_are_the_ones_the_page_numbers() {
        let cases = cases();
        let labels = cases["labels"].as_array().unwrap();
        assert!(labels.len() > 10);
        for case in labels {
            let label = case["label"].as_str().unwrap();
            assert_eq!(
                serde_json::json!(link_targets(label)),
                case["targets"],
                "{label}"
            );
        }
    }

    #[test]
    fn a_target_names_a_file_and_a_page_or_nothing() {
        let cases = cases();
        for case in cases["files"].as_array().unwrap() {
            let target = case["target"].as_str().unwrap();
            let read = file_of(target);
            assert_eq!(
                serde_json::json!(read.as_ref().map(|(file, _)| file)),
                case["file"],
                "{target}"
            );
            let page = read.and_then(|(_, page)| page);
            assert_eq!(page.map(u64::from), case["page"].as_u64(), "{target}");
        }
    }

    #[test]
    fn a_page_no_book_has_is_no_page() {
        assert_eq!(
            file_of("a.pdf#page=99999999999"),
            Some(("a.pdf".to_owned(), None))
        );
    }

    #[test]
    fn a_link_of_a_point_is_a_place_seen_from_the_file_of_the_tree() {
        let nodes = serde_json::json!([
            { "index": 1, "label": "none" },
            { "index": 4, "label": "Read [a](../b/a.pdf#page=7), [web](https://x.org) and [c](c.pdf#page=0)" },
        ]);
        let from = Path::new("v/area/x.md");
        let place = |index, link| place_of(&nodes, index, link, from);
        assert_eq!(
            place(4, 0),
            Some(Place {
                file: PathBuf::from("v/area/../b/a.pdf"),
                page: std::num::NonZeroU32::new(7),
            })
        );
        assert_eq!(place(4, 2).unwrap().page, None, "no book has a page 0");
        assert_eq!(place(4, 1), None, "an address");
        assert_eq!(place(4, 3), None);
        assert_eq!(place(1, 0), None);
        assert_eq!(place(2, 0), None);
    }

    #[test]
    fn a_body_names_folders_and_a_viewer_and_nothing_else() {
        let read =
            settings_of(br#"{"folders":[" E:/books ","E:/books","D:/x"],"viewer":"sumatra"}"#)
                .unwrap();
        assert_eq!(
            read.folders,
            [PathBuf::from("E:/books"), PathBuf::from("D:/x")]
        );
        assert_eq!(read.viewer, ViewerName::Sumatra);
        for bad in [
            &br#"{"folders":[]}"#[..],
            br#"{"viewer":"system"}"#,
            br#"{"folders":[""],"viewer":"system"}"#,
            br#"{"folders":[1],"viewer":"system"}"#,
            br#"{"folders":[],"viewer":"calc.exe"}"#,
            br#"{"folders":[],"viewer":"system","program":"x"}"#,
            b"x",
        ] {
            assert!(
                settings_of(bad).is_err(),
                "{}",
                String::from_utf8_lossy(bad)
            );
        }
        let many =
            serde_json::json!({ "folders": vec!["E:/a"; MAX_FOLDERS + 1], "viewer": "system" });
        assert!(settings_of(many.to_string().as_bytes()).is_err());
    }

    #[test]
    fn a_new_folder_must_be_there_and_a_kept_one_may_be_gone() {
        let dir = Scratch::new("reading-settings");
        let file = SettingsFile::new(dir.to_path_buf());
        std::fs::write(dir.join("config.json"), r#"{"port":17615}"#).unwrap();
        assert_eq!(file.get(), Ok(ReadingSettings::default()));
        let books = dir.join("books");
        std::fs::create_dir(&books).unwrap();
        let mut wanted = ReadingSettings {
            folders: vec![books.clone()],
            viewer: ViewerName::Sumatra,
        };
        file.set(wanted.clone()).unwrap();
        assert_eq!(file.get(), Ok(wanted.clone()));
        std::fs::remove_dir(&books).unwrap();
        wanted.viewer = ViewerName::System;
        file.set(wanted.clone()).unwrap();
        wanted.folders.push(dir.join("not-there"));
        assert!(matches!(file.set(wanted), Err(SetError::Folder(1, _))));
        let share = ReadingSettings {
            folders: vec![PathBuf::from("//server/share")],
            viewer: ViewerName::System,
        };
        assert!(matches!(file.set(share), Err(SetError::Folder(0, _))));
        assert_eq!(file.get().unwrap().folders, [books]);
        file.set(ReadingSettings::default()).unwrap();
        let text = std::fs::read_to_string(dir.join("config.json")).unwrap();
        assert!(
            text.contains("17615") && !text.contains("reading"),
            "{text}"
        );
        std::fs::write(dir.join("config.json"), "{ not json").unwrap();
        assert!(file.get().is_err());
        assert!(matches!(
            file.set(ReadingSettings::default()),
            Err(SetError::File(_))
        ));
    }
}
