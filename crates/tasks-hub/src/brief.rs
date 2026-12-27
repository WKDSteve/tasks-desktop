//! The short report ("Kurzbericht", experimental): what a span of time held. Figures from `git log` of the repos of the
//! tiles and of the vault, and the texts somebody wrote into `ALL/ROADMAP/kurzberichte/` of the vault. The page reads
//! the texts; the hub hands them on as they are.

use std::collections::BTreeSet;
use std::path::Path;

use serde::Serialize;

use crate::classes::{AreaPolicy, Class};

/// The longest span one question covers, in seconds: a month and a day.
pub const MAX_SPAN: u64 = 32 * 86_400;
/// The most headlines told for one repo.
pub const MAX_TITLES: usize = 100;
/// The longest headline, in characters.
pub const MAX_TITLE: usize = 200;
/// The largest report file read, in bytes; a larger one is left out.
pub const MAX_FILE: u64 = 256 * 1024;
/// The most report files and bytes of one answer.
const MAX_FILES: usize = 64;
const MAX_BYTES: u64 = 4 * 1024 * 1024;
/// Below the root of the vault.
pub const DIR: [&str; 3] = ["ALL", "ROADMAP", "kurzberichte"];

/// The kind of a commit, by the prefix of its first line (conventional commits).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Feat,
    Fix,
    Perf,
    Docs,
    Other,
}

/// The kind of `subject` and, for a conventional one, the text behind its prefix.
#[must_use]
pub fn kind_of(subject: &str) -> (Kind, &str) {
    let Some((head, rest)) = subject.split_once(':') else {
        return (Kind::Other, subject);
    };
    let head = head.strip_suffix('!').unwrap_or(head);
    let word = head.split_once('(').map_or(head, |(word, _)| word);
    let kind = match word {
        "feat" => Kind::Feat,
        "fix" => Kind::Fix,
        "perf" => Kind::Perf,
        "docs" => Kind::Docs,
        _ => return (Kind::Other, subject),
    };
    (kind, rest.trim_start())
}

/// Words of a repo name, folder or area whose commit headlines are never shown: they can hold case numbers or what
/// belongs to the work. This is the one place that says so.
const NEVER: [&str; 2] = ["casedesk", "tricentis"];
/// Prefixes of the same kind.
const NEVER_PREFIX: [&str; 1] = ["wkdbook"];

fn never(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    NEVER.iter().any(|word| name.contains(word))
        || NEVER_PREFIX.iter().any(|word| name.starts_with(word))
}

/// May the headlines of the repo of a tile be shown: not of a private area, and not of a repo [`never`] names by the
/// name of the tile, a folder on its way or its area.
#[must_use]
pub fn headlines_allowed(
    name: &str,
    folder: &Path,
    area: Option<&str>,
    policy: &AreaPolicy,
) -> bool {
    !never(name)
        && !folder
            .components()
            .any(|part| never(&part.as_os_str().to_string_lossy()))
        && area.is_none_or(|area| {
            !never(area) && policy.entry(area).is_none_or(|e| e.class != Class::Private)
        })
}

/// How many task files the vault's log added as new and as finished: a move to another folder of the same area
/// (folderizing) is not a new task.
#[must_use]
pub fn task_counts(log: &str) -> (usize, usize) {
    let mut new = BTreeSet::new();
    let mut done = BTreeSet::new();
    for commit in log.split('\u{1}') {
        let mut added = BTreeSet::new();
        let mut removed = BTreeSet::new();
        for line in commit.lines().skip(1) {
            let Some((status, path)) = line.split_once('\t') else {
                continue;
            };
            let parts: Vec<&str> = path.split('/').collect();
            match parts.as_slice() {
                [area, "ROADMAP", "tasks", rest @ ..] => {
                    let Some(slug) = task_slug(rest) else {
                        continue;
                    };
                    let id = format!("{area}/{slug}");
                    if status == "A" {
                        added.insert(id);
                    } else {
                        removed.insert(id);
                    }
                }
                [area, "Backlog", "TASKS" | "FEATURES", rest @ ..] if status == "A" => {
                    // `<day>_<slug>.md`, or a folder of that name with the file inside.
                    let first = rest.first().copied().unwrap_or_default();
                    let name = first.strip_suffix(".md").unwrap_or(first);
                    if name.len() > 11 && name.as_bytes()[10] == b'_' {
                        done.insert(format!("{area}/{name}"));
                    }
                }
                _ => {}
            }
        }
        new.extend(added.difference(&removed).cloned());
    }
    (new.len(), done.len())
}

/// The slug of a task file below `ROADMAP/tasks`: `<slug>.md`, or `<slug>/<slug>.md`; its other files are no task.
fn task_slug<'a>(rest: &[&'a str]) -> Option<&'a str> {
    match rest {
        [file] => file.strip_suffix(".md"),
        [folder, file] if file.strip_suffix(".md") == Some(folder) => Some(folder),
        _ => None,
    }
}

/// Days since 1970 of the day `year-month-day` (Howard Hinnant's algorithm).
fn days_of(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let mp = (month + 9) % 12;
    let doy = (153 * mp + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// The first and last day (days since 1970) a report file of this name speaks of; `None` for any other name. The three
/// names: `2026-12-27.md`, `Woche-2026-W52.md`, `Monat-2026-12.md`.
#[must_use]
pub fn days_of_name(name: &str) -> Option<(i64, i64)> {
    let stem = name.strip_suffix(".md")?;
    let number = |text: &str, len: usize, from: i64, to: i64| {
        (text.len() == len && text.bytes().all(|b| b.is_ascii_digit()))
            .then(|| text.parse::<i64>().ok())
            .flatten()
            .filter(|n| (from..=to).contains(n))
    };
    let year = |text: &str| number(text, 4, 1970, 9999);
    if let Some(rest) = stem.strip_prefix("Woche-") {
        let (y, week) = rest.split_once("-W")?;
        let (y, week) = (year(y)?, number(week, 2, 1, 53)?);
        // The Monday of ISO week 1 is the one of the week that holds the 4th of January.
        let fourth = days_of(y, 1, 4);
        let monday = fourth - (fourth + 3).rem_euclid(7) + (week - 1) * 7;
        return Some((monday, monday + 6));
    }
    if let Some(rest) = stem.strip_prefix("Monat-") {
        let (y, m) = rest.split_once('-')?;
        let (y, m) = (year(y)?, number(m, 2, 1, 12)?);
        let next = if m == 12 {
            days_of(y + 1, 1, 1)
        } else {
            days_of(y, m + 1, 1)
        };
        return Some((days_of(y, m, 1), next - 1));
    }
    let mut parts = stem.split('-');
    let day = days_of(
        year(parts.next()?)?,
        number(parts.next()?, 2, 1, 12)?,
        number(parts.next()?, 2, 1, 31)?,
    );
    parts.next().is_none().then_some((day, day))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ReportFile {
    pub name: String,
    pub text: String,
}

/// The report files of the vault that touch the span (a day more on each side: the page knows the clock of the person,
/// the hub only the one of the world), newest name first. Only plain files of the three names in the one folder, none
/// larger than [`MAX_FILE`].
#[must_use]
pub fn read_files(vault: &Path, since: u64, until: u64) -> Vec<ReportFile> {
    let day = |seconds: u64| i64::try_from(seconds / 86_400).unwrap_or(i64::MAX / 2);
    let (from, to) = (day(since) - 1, day(until) + 1);
    let dir = DIR
        .iter()
        .fold(vault.to_path_buf(), |dir, part| dir.join(part));
    // A folder that is a link out of the vault is not the vault's.
    let inside = dir
        .canonicalize()
        .ok()
        .zip(vault.canonicalize().ok())
        .is_some_and(|(dir, vault)| dir.starts_with(vault));
    if !inside {
        return Vec::new();
    }
    let Ok(entries) = std::fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(Result::ok)
        .filter_map(|e| e.file_name().into_string().ok())
        .filter(|name| days_of_name(name).is_some_and(|(a, b)| b >= from && a <= to))
        .collect();
    names.sort_unstable_by(|a, b| b.cmp(a));
    let mut total = 0;
    let mut files = Vec::new();
    for name in names.into_iter().take(MAX_FILES) {
        let path = dir.join(&name);
        let Ok(meta) = std::fs::symlink_metadata(&path) else {
            continue;
        };
        if !meta.is_file() || meta.len() > MAX_FILE || total + meta.len() > MAX_BYTES {
            continue;
        }
        total += meta.len();
        if let Ok(text) = std::fs::read_to_string(&path) {
            files.push(ReportFile { name, text });
        }
    }
    files
}

#[cfg(test)]
mod tests {
    use std::collections::BTreeMap;

    use super::*;
    use crate::classes::Entry;

    #[test]
    fn the_kind_comes_from_the_prefix() {
        assert_eq!(kind_of("feat: a"), (Kind::Feat, "a"));
        assert_eq!(kind_of("fix(ui)!: b"), (Kind::Fix, "b"));
        assert_eq!(kind_of("perf(hub): c"), (Kind::Perf, "c"));
        assert_eq!(kind_of("docs: d"), (Kind::Docs, "d"));
        assert_eq!(kind_of("tasks(x): e"), (Kind::Other, "tasks(x): e"));
        assert_eq!(kind_of("feature: f"), (Kind::Other, "feature: f"));
        assert_eq!(kind_of("no prefix"), (Kind::Other, "no prefix"));
    }

    fn policy() -> AreaPolicy {
        let mut areas = BTreeMap::new();
        for (area, class) in [("open", Class::Public), ("secret", Class::Private)] {
            areas.insert(area.to_owned(), Entry { class, repo: None });
        }
        AreaPolicy::new(areas).unwrap()
    }

    #[test]
    fn no_headlines_of_a_private_area() {
        let at = Path::new("/r/lib");
        assert!(headlines_allowed("lib", at, Some("open"), &policy()));
        assert!(headlines_allowed("lib", at, None, &policy()));
        assert!(!headlines_allowed("lib", at, Some("secret"), &policy()));
    }

    #[test]
    fn no_headlines_of_casedesk() {
        for name in ["casedesk.nvim", "CaseDesk-web"] {
            assert!(!headlines_allowed(name, Path::new("/r/x"), None, &policy()));
            let folder = Path::new("/r").join(name);
            assert!(!headlines_allowed("x", &folder, None, &policy()));
        }
        assert!(!headlines_allowed(
            "x",
            Path::new("/r/x"),
            Some("casedesk.nvim"),
            &policy()
        ));
    }

    #[test]
    fn no_headlines_of_tricentis() {
        for name in ["tricentis-vault", "My-Tricentis-Notes"] {
            assert!(!headlines_allowed(name, Path::new("/r/x"), None, &policy()));
            assert!(!headlines_allowed(
                "x",
                &Path::new("/r").join(name),
                None,
                &policy()
            ));
        }
    }

    #[test]
    fn no_headlines_of_wkdbook() {
        for name in ["WKDBook-Tricentis", "wkdbook-other"] {
            assert!(!headlines_allowed(name, Path::new("/r/x"), None, &policy()));
            assert!(!headlines_allowed(
                "x",
                &Path::new("/r").join(name),
                None,
                &policy()
            ));
        }
    }

    #[test]
    fn new_and_finished_tasks_of_the_log() {
        let log = "\u{1}100\n\nA\talpha/ROADMAP/tasks/one.md\n\
                   A\talpha/ROADMAP/tasks/two/two.md\nA\talpha/ROADMAP/tasks/two/note.md\n\
                   \u{1}90\n\nD\talpha/ROADMAP/tasks/old.md\nA\talpha/ROADMAP/tasks/old/old.md\n\
                   \u{1}80\n\nD\tbeta/ROADMAP/tasks/gone.md\nA\tbeta/Backlog/TASKS/2026-12-27_gone.md\n\
                   A\tbeta/Backlog/TASKS/README.md\nA\tbeta/Backlog/FEATURES/2026-12-27_big/2026-12-27_big.md\n";
        assert_eq!(task_counts(log), (2, 2));
    }

    #[test]
    fn only_the_three_names_and_their_days() {
        assert_eq!(days_of_name("1970-01-01.md"), Some((0, 0)));
        // 2026-12-27 is a Sunday: the last day of week 52.
        let sunday = days_of_name("2026-12-27.md").unwrap().0;
        assert_eq!(
            days_of_name("Woche-2026-W52.md"),
            Some((sunday - 6, sunday))
        );
        let (a, b) = days_of_name("Monat-2026-12.md").unwrap();
        assert_eq!((a, b - a), (sunday - 26, 30));
        for no in [
            "2026-12-27.txt",
            "2026-13-01.md",
            "2026-12-27-x.md",
            "Woche-2026-W54.md",
            "Monat-2026-12-01.md",
            "README.md",
            "../2026-12-27.md",
        ] {
            assert_eq!(days_of_name(no), None, "{no}");
        }
    }

    #[test]
    fn only_the_report_files_of_the_span_are_read() {
        let base = std::env::temp_dir().join(format!("tasks-desktop-brief-{}", std::process::id()));
        let dir = base.join("ALL/ROADMAP/kurzberichte");
        std::fs::create_dir_all(dir.join("2026-12-26.md")).unwrap();
        for (name, text) in [
            ("2026-12-27.md", "day"),
            ("2026-11-01.md", "old"),
            ("notes.md", "no"),
            ("Monat-2026-12.md", "month"),
        ] {
            std::fs::write(dir.join(name), text).unwrap();
        }
        std::fs::write(dir.join("2026-12-28.md"), vec![b'x'; 300 * 1024]).unwrap();
        let noon =
            u64::try_from(days_of_name("2026-12-27.md").unwrap().0).unwrap() * 86_400 + 43_200;
        let names: Vec<String> = read_files(&base, noon - 3600, noon)
            .into_iter()
            .map(|f| f.name)
            .collect();
        assert_eq!(names, ["Monat-2026-12.md", "2026-12-27.md"]);
        std::fs::remove_dir_all(&base).unwrap();
    }
}
