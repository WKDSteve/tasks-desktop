//! The image files of a container (task, plan, project, learning path, meeting, day of the calendar) below the `assets/` of its folder,
//! as the page draws them in a text, as an icon, a cover or a badge (concept "Lernplan" 11.3, E12).
//!
//! Only a file the container's folder holds is read: the address is a plain relative path below `assets/` (no `..`,
//! no root, no drive, no backslash), its kind is on the allow-list, and once every link is followed the file still
//! lies below `assets/` of that folder, and the folder below the vault. A file larger than its limit is refused. An
//! SVG is handed on as it is: the page draws it only as `<img>` (which runs nothing), and the route seals it
//! (`nosniff`, a CSP with `sandbox`) for the case it is opened on its own.

use std::path::{Path, PathBuf};

/// The largest picture handed on.
pub const MAX_RASTER_BYTES: u64 = 20 * 1024 * 1024;
/// The largest drawing handed on.
pub const MAX_SVG_BYTES: u64 = 2 * 1024 * 1024;

/// What holds the assets: the kind of the file and, with it, its folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Task,
    Plan,
    Project,
    Path,
    Meeting,
    /// An entry of a checklist (`_list-<list>/<slug>`, capability `checklists`).
    Checklist,
    /// A day of the calendar (`<area>/<date>`, the private study time `<area>/STUDY/<date>`): the files of its entries,
    /// `assets/<aid>/<kind>/<name>` beside the day file (capability `time_assets`).
    Time,
}

impl Owner {
    /// The word of the query (`kind=`).
    #[must_use]
    pub fn from_word(word: &str) -> Option<Self> {
        Some(match word {
            "task" => Self::Task,
            "plan" => Self::Plan,
            "project" => Self::Project,
            "path" => Self::Path,
            "meeting" => Self::Meeting,
            "checklist" => Self::Checklist,
            "time" => Self::Time,
            _ => return None,
        })
    }

    /// The file of a plan, a project or an entry of a checklist in its folder form, relative to the vault (the
    /// engine's layout: `<area>/ROADMAP/plans/<slug>/<slug>.md`, `_list-<list>/<slug>/<slug>.md`). Tasks, paths and
    /// meetings are named by the engine.
    #[must_use]
    pub fn folder_file(self, area: &str, slug: &str) -> Option<String> {
        let dir = match self {
            Self::Plan => "plans",
            Self::Project => "projects",
            // the list is a folder of the vault root whose name starts with `_list-` (no area)
            Self::Checklist if area.starts_with("_list-") => {
                return Some(format!("{area}/{slug}/{slug}.md"))
            }
            _ => return None,
        };
        Some(format!("{area}/ROADMAP/{dir}/{slug}/{slug}.md"))
    }
}

/// The media type of an image asset by its kind; `None`: not an image the page may draw.
#[must_use]
pub fn content_type(file: &str) -> Option<&'static str> {
    // The strokes of a board of the page's drawing surface (`board_save`, format `ink`): read back to draw on. Only
    // there, and only as data: the answer is sealed like every asset.
    if file.starts_with("assets/boards/") && file.to_ascii_lowercase().ends_with(".ink.json") {
        return Some("application/json");
    }
    let ext = file.rsplit_once('.')?.1.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => return None,
    })
}

/// The media type of a recording (a video or a sound) by its kind; `None`: not one the page may play. A `.webm` in
/// `assets/audio/` (`assets/<aid>/audio/` of a calendar entry) is a sound (what the page records there), anywhere else
/// a video. Only kinds an upload may have.
#[must_use]
pub fn media_type(file: &str) -> Option<&'static str> {
    let ext = file.rsplit_once('.')?.1.to_ascii_lowercase();
    let parts: Vec<&str> = file.split('/').collect();
    let sounds = matches!(
        parts.as_slice(),
        ["assets", "audio", _, ..] | ["assets", _, "audio", _]
    );
    Some(match ext.as_str() {
        "webm" if sounds => "audio/webm",
        "webm" => "video/webm",
        "mp4" | "m4v" => "video/mp4",
        "mov" => "video/quicktime",
        "mkv" => "video/x-matroska",
        "ogv" => "video/ogg",
        "weba" => "audio/webm",
        "m4a" => "audio/mp4",
        "mp3" => "audio/mpeg",
        "aac" => "audio/aac",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        "flac" => "audio/flac",
        _ => return None,
    })
}

/// Why an asset is not handed on.
#[derive(Debug, PartialEq, Eq)]
pub enum Refusal {
    /// The address is no plain path below `assets/`, or no image kind.
    BadPath,
    /// The container is not in its folder form, or the file is not there (or not its own: a link out of it).
    Missing,
    /// The file is larger than its limit.
    TooLarge,
}

/// A plain path below `assets/`: plain parts only, an image kind.
#[must_use]
pub fn valid_asset_path(file: &str) -> bool {
    file.starts_with("assets/")
        && crate::meetings::plain_relative(file)
        && content_type(file).is_some()
}

/// A plain path below `assets/`: plain parts only, a kind the page may play.
#[must_use]
pub fn valid_media_path(file: &str) -> bool {
    file.starts_with("assets/")
        && crate::meetings::plain_relative(file)
        && media_type(file).is_some()
}

/// The recording `rel` of the container whose file is `container_file`, checked like an image ([`resolve`]): the path
/// of the file on disk and its media type. It has no limit of size: it is read in parts ([`part_of`]).
///
/// # Errors
///
/// [`Refusal`] when the address is not plain or the file is not one of the container's own.
pub fn resolve_media(
    vault: &Path,
    container_file: &str,
    rel: &str,
) -> Result<(PathBuf, &'static str), Refusal> {
    let kind = media_type(rel)
        .filter(|_| valid_media_path(rel))
        .ok_or(Refusal::BadPath)?;
    Ok((own_file(vault, container_file, rel)?, kind))
}

/// The most bytes of a recording one answer carries: they are held in memory while they are sent.
pub const MAX_PART_BYTES: u64 = 4 * 1024 * 1024;

/// Which bytes of a recording an answer carries.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    /// All of it (`200`): it was asked for without a range, and it is small enough.
    Whole,
    /// `len` bytes from `start` (`206`), at most [`MAX_PART_BYTES`]: maybe fewer than were asked for.
    Bytes { start: u64, len: u64 },
    /// The range begins behind the end of the file (`416`).
    Outside,
    /// Asked for without a range, and larger than one answer carries.
    RangeNeeded,
}

/// What a request with this `Range` header gets of a file of `size` bytes (RFC 9110, 14.2). One range of bytes counts;
/// a header that is none (another unit, several ranges, no numbers, an end before its start) is ignored, as the RFC
/// asks, so the request is one for the whole file. A long range is answered with its first part only (15.3.7 allows
/// it; `Content-Range` says which), so an answer never holds more than [`MAX_PART_BYTES`].
#[must_use]
pub fn part_of(range: Option<&str>, size: u64) -> Part {
    let whole = if size <= MAX_PART_BYTES {
        Part::Whole
    } else {
        Part::RangeNeeded
    };
    let Some((first, last)) = range
        .and_then(|r| r.trim().split_once('='))
        .filter(|(unit, _)| unit.eq_ignore_ascii_case("bytes"))
        .and_then(|(_, set)| set.trim().split_once('-'))
    else {
        return whole;
    };
    let digits = |t: &str| t.bytes().all(|b| b.is_ascii_digit());
    if !digits(first) || !digits(last) || (first.is_empty() && last.is_empty()) {
        return whole;
    }
    // A number past u64 is a place behind the end of any file.
    let number = |t: &str| t.parse::<u64>().unwrap_or(u64::MAX);
    let (start, end) = if first.is_empty() {
        // the last n bytes
        let n = number(last).min(size);
        if n == 0 {
            return Part::Outside;
        }
        (size - n, size)
    } else {
        let start = number(first);
        if !last.is_empty() && number(last) < start {
            return whole;
        }
        if start >= size {
            return Part::Outside;
        }
        let end = if last.is_empty() {
            size
        } else {
            number(last).saturating_add(1).min(size)
        };
        (start, end)
    };
    Part::Bytes {
        start,
        len: (end - start).min(MAX_PART_BYTES),
    }
}

/// The file `rel` of the container whose file is `container_file` (relative to the vault), checked: the path of the
/// file on disk and its media type.
///
/// # Errors
///
/// [`Refusal`] when the address is not plain, the file is not one of the container's own or it is too large.
pub fn resolve(
    vault: &Path,
    container_file: &str,
    rel: &str,
) -> Result<(PathBuf, &'static str), Refusal> {
    if !valid_asset_path(rel) {
        return Err(Refusal::BadPath);
    }
    let kind = content_type(rel).ok_or(Refusal::BadPath)?;
    let path = own_file(vault, container_file, rel)?;
    let size = std::fs::metadata(&path)
        .map_err(|_| Refusal::Missing)?
        .len();
    let limit = if kind == "image/svg+xml" {
        MAX_SVG_BYTES
    } else {
        MAX_RASTER_BYTES
    };
    if size > limit {
        return Err(Refusal::TooLarge);
    }
    Ok((path, kind))
}

/// The file `rel` (a plain path below `assets/`) on disk, when it is one of the container's own.
fn own_file(vault: &Path, container_file: &str, rel: &str) -> Result<PathBuf, Refusal> {
    if !crate::meetings::plain_relative(container_file) {
        return Err(Refusal::Missing);
    }
    let folder = vault
        .join(container_file)
        .parent()
        .ok_or(Refusal::Missing)?
        .to_path_buf();
    let assets = std::fs::canonicalize(folder.join("assets")).map_err(|_| Refusal::Missing)?;
    let path =
        crate::meetings::inside(vault, &folder, &folder.join(rel)).ok_or(Refusal::Missing)?;
    // `inside` holds the file to the folder; an asset holds it to `assets/` of that folder as well (a link named
    // `assets/x.png` to the container's own `.md` is no picture of it).
    if !path.starts_with(&assets) {
        return Err(Refusal::Missing);
    }
    Ok(path)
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

    fn vault(name: &str) -> Dir {
        let dir =
            std::env::temp_dir().join(format!("tasks-hub-assets-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let task = dir.join("a").join("ROADMAP").join("tasks").join("t");
        std::fs::create_dir_all(task.join("assets").join("images")).unwrap();
        std::fs::write(task.join("t.md"), "---\ntitle: t\n---\n").unwrap();
        std::fs::write(task.join("assets").join("images").join("x.svg"), "<svg/>").unwrap();
        std::fs::write(task.join("assets").join("p.PNG"), [137, 80, 78, 71]).unwrap();
        std::fs::write(task.join("assets").join("notes.txt"), "x").unwrap();
        std::fs::write(dir.join("a").join("secret.png"), "x").unwrap();
        Dir(dir)
    }

    const FILE: &str = "a/ROADMAP/tasks/t/t.md";

    #[test]
    fn a_file_below_assets_of_the_folder_is_handed_on_with_its_type() {
        let v = vault("ok");
        let (path, kind) = resolve(&v.0, FILE, "assets/images/x.svg").unwrap();
        assert!(path.ends_with("x.svg"));
        assert_eq!(kind, "image/svg+xml");
        assert_eq!(resolve(&v.0, FILE, "assets/p.PNG").unwrap().1, "image/png");
    }

    #[test]
    fn anything_but_a_plain_image_path_below_assets_is_refused() {
        let v = vault("bad");
        for rel in [
            "",
            "t.md",
            "assets/notes.txt",
            "assets/../t.md",
            "assets/../../../secret.png",
            "assets/./images/x.svg",
            "assets//images/x.svg",
            "/assets/p.PNG",
            "C:/x/assets/p.PNG",
            "assets\\p.PNG",
            "https://tracker.example/assets/x.png",
            "data:image/png;base64,AA",
            "assets/a.svgz",
            "assets/a.html",
        ] {
            assert_eq!(resolve(&v.0, FILE, rel), Err(Refusal::BadPath), "{rel}");
        }
    }

    #[test]
    fn a_file_that_is_not_there_or_a_container_outside_the_vault_is_missing() {
        let v = vault("missing");
        assert_eq!(
            resolve(&v.0, FILE, "assets/none.png"),
            Err(Refusal::Missing)
        );
        assert_eq!(
            resolve(&v.0, "../x/t.md", "assets/p.PNG"),
            Err(Refusal::Missing)
        );
        assert_eq!(
            resolve(&v.0, "a/ROADMAP/tasks/none/none.md", "assets/p.PNG"),
            Err(Refusal::Missing)
        );
    }

    #[test]
    fn a_link_out_of_assets_is_no_asset() {
        let v = vault("link");
        let assets =
            v.0.join("a")
                .join("ROADMAP")
                .join("tasks")
                .join("t")
                .join("assets");
        let link = assets.join("out.png");
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(v.0.join("a").join("secret.png"), &link);
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(v.0.join("a").join("secret.png"), &link);
        if made.is_err() {
            println!("n/a  this account may not make links");
            return;
        }
        assert_eq!(resolve(&v.0, FILE, "assets/out.png"), Err(Refusal::Missing));
    }

    #[test]
    fn a_file_over_its_limit_is_refused() {
        let v = vault("large");
        let big =
            v.0.join("a")
                .join("ROADMAP")
                .join("tasks")
                .join("t")
                .join("assets")
                .join("big.svg");
        let file = std::fs::File::create(&big).unwrap();
        file.set_len(MAX_SVG_BYTES + 1).unwrap();
        assert_eq!(
            resolve(&v.0, FILE, "assets/big.svg"),
            Err(Refusal::TooLarge)
        );
    }

    #[test]
    fn a_recording_below_assets_is_handed_on_whatever_its_size_and_nothing_else() {
        let v = vault("media");
        let task = v.0.join("a").join("ROADMAP").join("tasks").join("t");
        std::fs::create_dir_all(task.join("assets").join("videos")).unwrap();
        let film = task.join("assets").join("videos").join("call.mp4");
        std::fs::File::create(&film)
            .unwrap()
            .set_len(MAX_RASTER_BYTES + 1)
            .unwrap();
        std::fs::write(task.join("outside.mp4"), "x").unwrap();
        let (path, kind) = resolve_media(&v.0, FILE, "assets/videos/call.mp4").unwrap();
        assert!(path.ends_with("call.mp4"));
        assert_eq!(kind, "video/mp4");
        for rel in [
            "outside.mp4",
            "assets/../outside.mp4",
            "/assets/videos/call.mp4",
            "assets\\videos\\call.mp4",
            "assets/images/x.svg",
            "assets/notes.txt",
            "assets/videos/call.html",
        ] {
            assert_eq!(
                resolve_media(&v.0, FILE, rel),
                Err(Refusal::BadPath),
                "{rel}"
            );
        }
        assert_eq!(
            resolve_media(&v.0, FILE, "assets/videos/none.mp4"),
            Err(Refusal::Missing)
        );
        assert_eq!(
            resolve(&v.0, FILE, "assets/videos/call.mp4"),
            Err(Refusal::BadPath),
            "a recording is no image"
        );
    }

    #[test]
    fn a_webm_is_a_sound_only_where_the_sounds_lie() {
        for (file, kind) in [
            ("assets/audio/note.webm", Some("audio/webm")),
            ("assets/abc123/audio/note.webm", Some("audio/webm")),
            ("assets/abc123/videos/call.webm", Some("video/webm")),
            ("assets/videos/call.webm", Some("video/webm")),
            ("assets/call.WEBM", Some("video/webm")),
            ("assets/audio/note.m4a", Some("audio/mp4")),
            ("assets/audio/note.mp3", Some("audio/mpeg")),
            ("assets/a.png", None),
            ("assets/a.html", None),
            ("assets/a", None),
        ] {
            assert_eq!(media_type(file), kind, "{file}");
        }
    }

    #[test]
    fn a_range_is_read_as_the_rfc_says_and_never_longer_than_one_part() {
        let bytes = |start, len| Part::Bytes { start, len };
        for (range, part) in [
            (None, Part::Whole),
            (Some("bytes=0-"), bytes(0, 100)),
            (Some("bytes=0-0"), bytes(0, 1)),
            (Some("bytes=10-19"), bytes(10, 10)),
            (Some("Bytes=10-19"), bytes(10, 10)),
            (Some("bytes=90-500"), bytes(90, 10)),
            (Some("bytes=99-"), bytes(99, 1)),
            (Some("bytes=-10"), bytes(90, 10)),
            (Some("bytes=-500"), bytes(0, 100)),
            (Some("bytes=0-99999999999999999999999"), bytes(0, 100)),
            (Some("bytes=100-"), Part::Outside),
            (Some("bytes=99999999999999999999999-"), Part::Outside),
            (Some("bytes=-0"), Part::Outside),
            // none of these is one range of bytes: ignored
            (Some("bytes=20-10"), Part::Whole),
            (Some("bytes=0-1,5-9"), Part::Whole),
            (Some("bytes=-"), Part::Whole),
            (Some("bytes=a-b"), Part::Whole),
            (Some("bytes=+1-5"), Part::Whole),
            (Some("lines=1-5"), Part::Whole),
            (Some("bytes"), Part::Whole),
            (Some(""), Part::Whole),
        ] {
            assert_eq!(part_of(range, 100), part, "{range:?}");
        }
        let large = 3 * MAX_PART_BYTES;
        assert_eq!(part_of(None, large), Part::RangeNeeded);
        assert_eq!(part_of(Some("bytes=0-1,5-9"), large), Part::RangeNeeded);
        assert_eq!(part_of(Some("bytes=5-"), large), bytes(5, MAX_PART_BYTES));
        assert_eq!(part_of(Some("bytes=-1"), large), bytes(large - 1, 1));
        assert_eq!(part_of(None, 0), Part::Whole);
        assert_eq!(part_of(Some("bytes=0-"), 0), Part::Outside);
        assert_eq!(part_of(Some("bytes=-5"), 0), Part::Outside);
    }

    #[test]
    fn the_kinds_and_the_folders_of_the_owners() {
        assert_eq!(Owner::from_word("path"), Some(Owner::Path));
        assert_eq!(Owner::from_word("time"), Some(Owner::Time));
        assert_eq!(
            Owner::Time.folder_file("a", "2026-11-24"),
            None,
            "which files are an entry's is the engine's to say"
        );
        assert_eq!(Owner::from_word("board"), None);
        assert_eq!(
            Owner::Plan.folder_file("a", "p").as_deref(),
            Some("a/ROADMAP/plans/p/p.md")
        );
        assert_eq!(
            Owner::Project.folder_file("a", "p").as_deref(),
            Some("a/ROADMAP/projects/p/p.md")
        );
        assert_eq!(Owner::Task.folder_file("a", "p"), None);
        assert_eq!(Owner::from_word("checklist"), Some(Owner::Checklist));
        assert_eq!(
            Owner::Checklist.folder_file("_list-a", "e").as_deref(),
            Some("_list-a/e/e.md")
        );
        assert_eq!(
            Owner::Checklist.folder_file("area", "e"),
            None,
            "an entry is only in a list"
        );
        for (file, kind) in [
            ("a.png", Some("image/png")),
            ("a.JPG", Some("image/jpeg")),
            ("a.jpeg", Some("image/jpeg")),
            ("a.webp", Some("image/webp")),
            ("a.gif", Some("image/gif")),
            ("a.svg", Some("image/svg+xml")),
            ("assets/boards/b.ink.json", Some("application/json")),
            ("assets/b.ink.json", None),
            ("assets/boards/b.json", None),
            ("a.mp4", None),
            ("a", None),
        ] {
            assert_eq!(content_type(file), kind, "{file}");
        }
    }
}
