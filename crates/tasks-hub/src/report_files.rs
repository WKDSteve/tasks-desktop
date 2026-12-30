//! The files a report names, as the page shows them (`GET /api/tasks/report_file`): the files of the folders beside
//! it (`files` of the engine's report, relative to its folder) and the files its links lead to (`refs` of kind `file`,
//! relative to the vault).
//!
//! Which files belong to a report is the engine's to say (the page names a path, the hub asks the engine for the
//! report and takes the path only when the report lists it). The path is a plain relative path (no `..`, no root, no
//! drive, no backslash), and once every link is followed the file still lies in the vault. What is handed on, by the
//! kind of the file: a picture as it is (up to its limit), a PDF as it is (up to its limit), every other file as text:
//! an HTML file whole up to its limit (as `text/plain`: the page decides how it opens it, the hub never serves it as a
//! page), any other one only its first [`MAX_TEXT_BYTES`] (cut at the end of a character), with a mark that there is
//! more.

use std::io::Read as _;
use std::path::{Path, PathBuf};

/// The part of a text file handed on: the page shows the first bytes, with a note that there is more.
pub const MAX_TEXT_BYTES: u64 = 512 * 1024;
/// The largest HTML file handed on (whole: a page cut in the middle would be another page).
pub const MAX_HTML_BYTES: u64 = 5 * 1024 * 1024;
/// The largest PDF handed on.
pub const MAX_PDF_BYTES: u64 = 20 * 1024 * 1024;

/// How a file is handed on, by its kind.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Shape {
    /// A picture with its media type and its limit.
    Image(&'static str, u64),
    Pdf,
    /// Whole, as text, up to [`MAX_HTML_BYTES`].
    Html,
    /// The first [`MAX_TEXT_BYTES`], as text.
    Text,
}

/// The shape of a file by the kind of its name.
#[must_use]
pub fn shape(file: &str) -> Shape {
    let ext = file
        .rsplit('/')
        .next()
        .and_then(|name| name.rsplit_once('.'))
        .map(|(_, ext)| ext.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "png" => Shape::Image("image/png", crate::assets::MAX_RASTER_BYTES),
        "jpg" | "jpeg" => Shape::Image("image/jpeg", crate::assets::MAX_RASTER_BYTES),
        "webp" => Shape::Image("image/webp", crate::assets::MAX_RASTER_BYTES),
        "gif" => Shape::Image("image/gif", crate::assets::MAX_RASTER_BYTES),
        "bmp" => Shape::Image("image/bmp", crate::assets::MAX_RASTER_BYTES),
        "svg" => Shape::Image("image/svg+xml", crate::assets::MAX_SVG_BYTES),
        "pdf" => Shape::Pdf,
        "html" | "htm" => Shape::Html,
        _ => Shape::Text,
    }
}

/// The folder of a file relative to the vault (`a/ROADMAP/reports` of `a/ROADMAP/reports/r.md`), empty at the root.
fn folder_of(file: &str) -> &str {
    file.rsplit_once('/').map_or("", |(dir, _)| dir)
}

/// Whether the report `doc` (the engine's `tasks.report`) names the file `file` (relative to the vault): one of the
/// files of the folders beside it, or the target of one of its links to a file.
#[must_use]
pub fn belongs(doc: &serde_json::Value, file: &str) -> bool {
    let report_file = doc["report"]["file"].as_str().unwrap_or_default();
    let folder = folder_of(report_file);
    let beside = doc["report"]["files"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(serde_json::Value::as_str)
        .any(|f| {
            if folder.is_empty() {
                f == file
            } else {
                file.strip_prefix(folder)
                    .and_then(|rest| rest.strip_prefix('/'))
                    == Some(f)
            }
        });
    beside
        || doc["refs"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|r| r["kind"] == "file" && r["target"].as_str() == Some(file))
}

/// The recording `rel` (`assets/...`, as the text of the report names it) relative to the vault, when the report `doc`
/// links to it. The files of the `assets/` beside the reports are of all of them, so lying there is not enough; what a
/// link leads to is the engine's to say (`refs` of kind `file`, without the place `#t=...`).
#[must_use]
pub fn linked_asset(doc: &serde_json::Value, rel: &str) -> Option<String> {
    let folder = folder_of(doc["report"]["file"].as_str()?);
    let file = if folder.is_empty() {
        rel.to_owned()
    } else {
        format!("{folder}/{rel}")
    };
    doc["refs"]
        .as_array()?
        .iter()
        .any(|r| r["kind"] == "file" && r["target"].as_str() == Some(&file))
        .then_some(file)
}

/// Why a file of a report is not handed on.
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// The address is no plain relative path.
    BadPath,
    /// The file is not there, or not in the vault (a link out of it).
    Missing,
    /// The file is larger than its limit (a picture, a PDF, an HTML file).
    TooLarge,
}

/// What is handed on: the bytes, their media type and whether the text was cut.
#[derive(Debug, PartialEq, Eq)]
pub struct Read {
    pub bytes: Vec<u8>,
    pub content_type: &'static str,
    pub truncated: bool,
}

/// The file `rel` (relative to the vault) of a report, read as its kind says.
///
/// # Errors
///
/// [`Refusal`] when the path is not plain, the file is not in the vault or it is too large.
pub fn read(vault: &Path, rel: &str) -> Result<Read, Refusal> {
    if !crate::meetings::plain_relative(rel) {
        return Err(Refusal::BadPath);
    }
    let path: PathBuf =
        crate::meetings::inside(vault, vault, &vault.join(rel)).ok_or(Refusal::Missing)?;
    // What is decided is what was read: the size of the file before the read may be another one (a file that grows).
    let file = std::fs::File::open(&path).map_err(|_| Refusal::Missing)?;
    let whole = |limit: u64, content_type: &'static str| -> Result<Read, Refusal> {
        let (bytes, more) = bounded(&file, limit).map_err(|_| Refusal::Missing)?;
        if more {
            return Err(Refusal::TooLarge);
        }
        Ok(Read {
            bytes,
            content_type,
            truncated: false,
        })
    };
    match shape(rel) {
        Shape::Image(content_type, limit) => whole(limit, content_type),
        Shape::Pdf => whole(MAX_PDF_BYTES, "application/pdf"),
        Shape::Html => whole(MAX_HTML_BYTES, "text/plain; charset=utf-8"),
        Shape::Text => {
            let (mut bytes, truncated) =
                bounded(&file, MAX_TEXT_BYTES).map_err(|_| Refusal::Missing)?;
            if truncated {
                cut_at_character(&mut bytes);
            }
            Ok(Read {
                bytes,
                content_type: "text/plain; charset=utf-8",
                truncated,
            })
        }
    }
}

/// At most `limit` bytes of `source`, and whether there was more: one byte past the limit is read to know it, never
/// more.
fn bounded(source: impl std::io::Read, limit: u64) -> std::io::Result<(Vec<u8>, bool)> {
    let mut bytes = Vec::new();
    source.take(limit + 1).read_to_end(&mut bytes)?;
    let more = bytes.len() as u64 > limit;
    if more {
        bytes.truncate(usize::try_from(limit).unwrap_or(usize::MAX));
    }
    Ok((bytes, more))
}

/// Drop the bytes of a character that the cut split at the end (at most three); a text that is no UTF-8 stays as it is.
fn cut_at_character(bytes: &mut Vec<u8>) {
    if let Err(e) = std::str::from_utf8(bytes)
        && e.error_len().is_none()
    {
        bytes.truncate(e.valid_up_to());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Dir(PathBuf);
    impl Drop for Dir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_recording_is_a_reports_only_when_its_text_links_to_it() {
        let doc = json!({
            "report": { "file": "a/ROADMAP/reports/r.md", "files": ["assets/beside.webm"] },
            "refs": [
                { "raw": "assets/walk.webm#t=312", "kind": "file", "target": "a/ROADMAP/reports/assets/walk.webm" },
                { "raw": "../../../b/assets/far.webm", "kind": "file", "target": "b/assets/far.webm" },
                { "raw": "assets/task.webm", "kind": "task", "target": "a/ROADMAP/reports/assets/task.webm" }
            ]
        });
        assert_eq!(
            linked_asset(&doc, "assets/walk.webm").as_deref(),
            Some("a/ROADMAP/reports/assets/walk.webm")
        );
        for other in [
            "assets/beside.webm",
            "assets/far.webm",
            "assets/task.webm",
            "assets/none.webm",
        ] {
            assert_eq!(linked_asset(&doc, other), None, "{other}");
        }
        let root = json!({ "report": { "file": "r.md" },
                           "refs": [{ "kind": "file", "target": "assets/a.mp3" }] });
        assert_eq!(
            linked_asset(&root, "assets/a.mp3").as_deref(),
            Some("assets/a.mp3")
        );
        assert_eq!(linked_asset(&json!({}), "assets/a.mp3"), None);
    }

    fn vault(name: &str) -> Dir {
        let dir = std::env::temp_dir().join(format!(
            "tasks-hub-report-files-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        let reports = dir.join("a").join("ROADMAP").join("reports");
        std::fs::create_dir_all(reports.join("2026-01-01_r-data")).unwrap();
        std::fs::write(reports.join("2026-01-01_r.md"), "# r\n").unwrap();
        std::fs::write(reports.join("2026-01-01_r-data").join("a.csv"), "x,y\n").unwrap();
        std::fs::write(reports.join("2026-01-01_r-data").join("p.png"), [137, 80]).unwrap();
        std::fs::write(
            reports.join("2026-01-01_r-data").join("page.html"),
            "<script>x</script>",
        )
        .unwrap();
        std::fs::create_dir_all(dir.join("ALL").join("rohdaten")).unwrap();
        std::fs::write(dir.join("ALL").join("rohdaten").join("m.json"), "{}").unwrap();
        Dir(dir)
    }

    fn doc() -> serde_json::Value {
        json!({
            "report": {
                "file": "a/ROADMAP/reports/2026-01-01_r.md",
                "files": ["2026-01-01_r-data/a.csv", "2026-01-01_r-data/p.png"]
            },
            "refs": [
                { "raw": "m", "kind": "file", "target": "ALL/rohdaten/m.json" },
                { "raw": "t", "kind": "task", "target": "a/t" }
            ]
        })
    }

    #[test]
    fn a_report_owns_the_files_beside_it_and_the_files_its_links_lead_to() {
        let d = doc();
        assert!(belongs(&d, "a/ROADMAP/reports/2026-01-01_r-data/a.csv"));
        assert!(belongs(&d, "ALL/rohdaten/m.json"));
        for other in [
            "2026-01-01_r-data/a.csv",
            "a/ROADMAP/reports/2026-01-01_r-data/page.html",
            "a/ROADMAP/reports/2026-01-01_r.md",
            "a/t",
            "a/ROADMAP/reports2026-01-01_r-data/a.csv",
            "",
        ] {
            assert!(!belongs(&d, other), "{other}");
        }
        // A report at the root of the vault: its files are relative to the root.
        let root = json!({ "report": { "file": "r.md", "files": ["r-x/a.csv"] }, "refs": [] });
        assert!(belongs(&root, "r-x/a.csv"));
        assert!(!belongs(&json!({}), "r-x/a.csv"));
    }

    /// A text that is no UTF-8 before its end keeps every byte; a character cut at the end goes (the web variant's
    /// `cutAtCharacter` does the same, ui/web/hub-report-file.test.mjs).
    #[test]
    fn only_a_character_cut_at_the_end_of_utf8_is_dropped() {
        for (input, want) in [
            (vec![0x61, 0xc3], vec![0x61]),
            (vec![0x61, 0xc3, 0xa4], vec![0x61, 0xc3, 0xa4]),
            (vec![0x61, 0xe2, 0x82], vec![0x61]),
            (vec![0xff, 0x61, 0xc3], vec![0xff, 0x61, 0xc3]),
        ] {
            let mut bytes = input.clone();
            cut_at_character(&mut bytes);
            assert_eq!(bytes, want, "{input:?}");
        }
    }

    /// A file that grows after its size was looked at is still read only up to the limit: the read itself is bounded.
    #[test]
    fn a_read_is_bounded_by_the_limit_whatever_the_size_was() {
        let endless = std::io::repeat(b'x');
        let (bytes, more) = bounded(endless, 10).unwrap();
        assert_eq!(bytes.len(), 10);
        assert!(more);
        let (bytes, more) = bounded(&b"0123456789"[..], 10).unwrap();
        assert_eq!(bytes, b"0123456789");
        assert!(!more);
    }

    #[test]
    fn the_kind_of_a_file_says_how_it_is_handed_on() {
        assert_eq!(
            shape("x/p.PNG"),
            Shape::Image("image/png", crate::assets::MAX_RASTER_BYTES)
        );
        assert_eq!(
            shape("x/d.svg"),
            Shape::Image("image/svg+xml", crate::assets::MAX_SVG_BYTES)
        );
        assert_eq!(shape("x/a.pdf"), Shape::Pdf);
        assert_eq!(shape("x/a.HTM"), Shape::Html);
        for text in ["a.csv", "a.json", "a.log", "Makefile", "x.d/noext", "a.exe"] {
            assert_eq!(shape(text), Shape::Text, "{text}");
        }
    }

    #[test]
    fn a_file_in_the_vault_is_read_by_its_kind_html_as_plain_text() {
        let v = vault("ok");
        let csv = read(&v.0, "a/ROADMAP/reports/2026-01-01_r-data/a.csv").unwrap();
        assert_eq!(csv.bytes, b"x,y\n");
        assert_eq!(csv.content_type, "text/plain; charset=utf-8");
        assert!(!csv.truncated);
        let png = read(&v.0, "a/ROADMAP/reports/2026-01-01_r-data/p.png").unwrap();
        assert_eq!(png.content_type, "image/png");
        let html = read(&v.0, "a/ROADMAP/reports/2026-01-01_r-data/page.html").unwrap();
        assert_eq!(html.content_type, "text/plain; charset=utf-8");
        assert_eq!(html.bytes, b"<script>x</script>");
    }

    #[test]
    fn anything_but_a_plain_path_to_a_file_in_the_vault_is_refused() {
        let v = vault("bad");
        for rel in [
            "",
            "/a/x.csv",
            "a/../ALL/rohdaten/m.json",
            "a/./x.csv",
            "a//x.csv",
            "C:/x.csv",
            "a\\x.csv",
            "https://x.example/a.csv",
        ] {
            assert_eq!(read(&v.0, rel), Err(Refusal::BadPath), "{rel}");
        }
        assert_eq!(read(&v.0, "a/none.csv"), Err(Refusal::Missing));
        assert_eq!(read(&v.0, "a/ROADMAP"), Err(Refusal::Missing));
    }

    #[test]
    fn a_link_out_of_the_vault_leads_nowhere() {
        let v = vault("link");
        let outside = std::env::temp_dir().join(format!(
            "tasks-hub-report-files-outside-{}.csv",
            std::process::id()
        ));
        std::fs::write(&outside, "secret").unwrap();
        let link = v.0.join("a").join("out.csv");
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(&outside, &link);
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&outside, &link);
        if made.is_err() {
            let _ = std::fs::remove_file(&outside);
            println!("n/a  this account may not make links");
            return;
        }
        assert_eq!(read(&v.0, "a/out.csv"), Err(Refusal::Missing));
        let _ = std::fs::remove_file(&outside);
    }

    #[test]
    fn a_long_text_is_cut_at_the_end_of_a_character_a_large_picture_or_page_is_refused() {
        let v = vault("large");
        let dir = v.0.join("a");
        // 'ä' is two bytes: an odd limit would split one; the cut drops the half.
        let long = "ä".repeat(usize::try_from(MAX_TEXT_BYTES).unwrap());
        std::fs::write(dir.join("long.txt"), &long).unwrap();
        let text = read(&v.0, "a/long.txt").unwrap();
        assert!(text.truncated);
        assert_eq!(text.bytes.len() as u64, MAX_TEXT_BYTES);
        assert!(std::str::from_utf8(&text.bytes).is_ok());
        let mut odd = vec![b'x'];
        odd.extend_from_slice(long.as_bytes());
        std::fs::write(dir.join("odd.txt"), &odd).unwrap();
        let text = read(&v.0, "a/odd.txt").unwrap();
        assert_eq!(text.bytes.len() as u64, MAX_TEXT_BYTES - 1);
        assert!(std::str::from_utf8(&text.bytes).is_ok());
        let big = vec![b'<'; usize::try_from(MAX_HTML_BYTES).unwrap() + 1];
        std::fs::write(dir.join("big.html"), &big).unwrap();
        assert_eq!(read(&v.0, "a/big.html"), Err(Refusal::TooLarge));
        let svg = vec![b' '; usize::try_from(crate::assets::MAX_SVG_BYTES).unwrap() + 1];
        std::fs::write(dir.join("big.svg"), &svg).unwrap();
        assert_eq!(read(&v.0, "a/big.svg"), Err(Refusal::TooLarge));
    }
}
