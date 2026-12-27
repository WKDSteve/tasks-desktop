//! What changed in the vault, as a hint: the watcher is the kit's, the rule of which paths matter
//! is the tasks hub's own and stays here, so that the kit cannot be made to watch less.
//!
//! The folders are those the Neovim dashboard watches (`<area>/ROADMAP/tasks` with folder tasks,
//! `plans`, `Backlog/FEATURES` and `Backlog/TASKS`) plus the vault root, which the dashboard does
//! not see: a new area appears there; and `ROADMAP/views`, the saved views, which the engine counts
//! in the `rev` of the vault (a view changed by a pull reaches the page by the next event); and
//! `ROADMAP/projects` and `ROADMAP/paths`, the projects of the snapshot and the learning paths their figures come from,
//! which it counts too; and
//! the claims, which the engine counts in the `rev` too (a claim set by Neovim or the CLI reaches the
//! page by the next event, not by the periodic scan). The claims live in the git folder all
//! worktrees of a clone share (tasks.nvim `claims.dir`): `<vault>/.git/.claims/<area>/<slug>.json`
//! when the vault is the main checkout, inside the folder watched anyway; `<common>/.claims/...`
//! when it is a linked worktree, watched by a second watcher of its own ([`common_git_dir`]); and
//! `<vault>/.claims/...`, where an older engine kept them and a vault without git keeps them.
//!
//! A folder task is moved or renamed as a whole (`done`, `move_area`). The system then reports
//! the folder and not the files in it, so an entry that sits directly in one of those folders
//! counts when it is a folder, too.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use std::time::{Duration, SystemTime};

use notify::Event;
use tokio::sync::broadcast;
use tokio::sync::mpsc::{UnboundedReceiver, UnboundedSender};
use tokio::task::JoinHandle;

pub use appkit_hub::fs_watch::{Entry, Hint};

/// Names that are tools' leftovers, not tasks: temp files of the engine
/// (`*.tasks-tmp.*`, `*.frontmatter.*`), lock files, editor backups and
/// swap files, Vim's probe file (`4913`). The conflict copy of a sync service is not among them: it is a change the
/// person has to hear of.
fn ignored_name(name: &str) -> bool {
    name.contains(".tasks-tmp.")
        || name.contains(".frontmatter.")
        || name.ends_with('~')
        || name.ends_with(".swp")
        || name.ends_with(".swo")
        || name.ends_with(".swn")
        || name.ends_with(".swx")
        || name.starts_with(".#")
        || (name.starts_with('.') && name.ends_with(".lock"))
        || (!name.is_empty() && name.bytes().all(|b| b.is_ascii_digit()))
}

fn is_markdown(name: &str) -> bool {
    Path::new(name)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("md"))
}

/// The file of the vault root that holds the engine's area groups (tasks.nvim `area_groups.FILE`).
pub const AREA_GROUPS_FILE: &str = "area-groups.json";

/// The file of the vault root that names the repositories on GitHub whose commits a report links
/// (tasks.nvim `commit_links.FILE`): a change changes the links of an open report.
pub const COMMIT_LINKS_FILE: &str = "commit-links.json";

/// The file of the vault root with the types and categories of the calendar entries that are the vault's own
/// (tasks.nvim `time_types.FILE`): a change changes the names and the figures of entries nobody touched.
pub const TIME_TYPES_FILE: &str = "time-types.json";

/// The folder that holds the engine's claims (tasks.nvim `claims.DIR`): in the shared git folder, or in the vault root.
pub const CLAIMS_DIR: &str = ".claims";

/// The parts of a relative path, or None for a name that is not text.
fn parts_of(relative: &Path) -> Option<Vec<&str>> {
    relative
        .components()
        .map(|c| c.as_os_str().to_str())
        .collect::<Option<Vec<&str>>>()
}

/// Is a change in a folder of claims worth a rescan? `rest` is the path below `.claims`: the folder itself, the folder of
/// an area, or a claim (`<area>/<slug>.json`). The folders are made with the first claim and may be removed as a whole.
fn claims_relevant(rest: &[&str], entry: impl FnOnce() -> Entry) -> bool {
    match rest {
        [] => entry() != Entry::File,
        [area] => !area.starts_with('.') && !ignored_name(area) && entry() != Entry::File,
        [_, name] => {
            Path::new(name)
                .extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("json"))
                && !name.starts_with('.')
                && !ignored_name(name)
        }
        _ => false,
    }
}

/// Is a change at this path, given relative to the shared git folder of a linked worktree, one of the claims? Nothing
/// else of that folder matters (its objects, refs and index change with every git command).
#[must_use]
pub fn shared_claims_relevant(relative: &Path, entry: impl FnOnce() -> Entry) -> bool {
    match parts_of(relative).as_deref() {
        Some([CLAIMS_DIR, rest @ ..]) => claims_relevant(rest, entry),
        _ => false,
    }
}

/// The git folder all worktrees of the vault's clone share, read as the engine reads it (tasks.nvim `claims`,
/// `common_git_dir`), without a git process: `<vault>/.git` when it is a folder; for a linked worktree (`.git` is a file
/// `gitdir: <its folder>`) the folder its `commondir` names, or that folder itself when there is none (a submodule).
/// None for a vault that is not the root of a checkout.
#[must_use]
pub fn common_git_dir(vault: &Path) -> Option<PathBuf> {
    let dotgit = vault.join(".git");
    let meta = std::fs::metadata(&dotgit).ok()?;
    if meta.is_dir() {
        return Some(dotgit);
    }
    let text = std::fs::read_to_string(&dotgit).ok()?;
    let gitdir = text.trim().strip_prefix("gitdir:")?.trim();
    if gitdir.is_empty() {
        return None;
    }
    let gitdir = vault.join(gitdir);
    let Ok(common) = std::fs::read_to_string(gitdir.join("commondir")) else {
        return Some(gitdir);
    };
    let common = gitdir.join(common.trim());
    Some(common.canonicalize().unwrap_or(common))
}

/// Is a change at this path, given relative to the vault, worth a rescan?
///
/// `entry` says what is at the path; it is asked only when the place of the
/// path could matter at all (it costs a system call, and a vault that is a
/// git repository makes hundreds of events under `.git`).
#[must_use]
pub fn relevant(relative: &Path, entry: impl FnOnce() -> Entry) -> bool {
    let Some(parts) = parts_of(relative) else {
        // A name that is not text: the periodic scan will see what it is.
        return false;
    };
    match parts.as_slice() {
        [] => false,
        // A new or removed area (or any entry of the vault root). A hidden
        // name (`.git`, `.obsidian`, a tool's state file) is not an area, and
        // a scan that is woken by its own tools would never rest. An area is
        // a folder: a file in the root is not one.
        // The area groups of the engine (`area-groups.json`): a file of
        // the root that is read; a change changes the groups of the snapshot.
        [AREA_GROUPS_FILE] => true,
        // The repositories on GitHub (`commit-links.json`): the addresses of the commits of a report.
        [COMMIT_LINKS_FILE] => true,
        // The marker file of the vault (`tasks-vault.json`): the engine refuses every question while it is broken, so
        // the snapshot held is no longer what the vault says.
        [crate::marker::FILE] => true,
        // The claims of the engine (tasks.nvim `claims`): in the git folder of the vault when it is the main checkout
        // (`.git/.claims/<area>/<slug>.json`), or in the vault root as an older engine and a vault without git keep
        // them (`.claims/...`). The only hidden folders that are read; a claim set or taken by Neovim or the CLI
        // changes the `rev` of the snapshot. Nothing else of `.git` matters.
        [CLAIMS_DIR, rest @ ..] | [".git", CLAIMS_DIR, rest @ ..] => claims_relevant(rest, entry),
        [name] => !name.starts_with('.') && !ignored_name(name) && entry() != Entry::File,
        // The structure of an area: its two folders and the folders of the
        // tasks and plans. A folder only.
        [_, "ROADMAP" | "Backlog" | "MEETINGS"]
        | [_, "ROADMAP", "tasks" | "plans" | "projects" | "paths" | "views"]
        | [_, "Backlog", "FEATURES" | "TASKS"] => entry() != Entry::File,
        // The meetings of an area (`<area>/MEETINGS/<slug>.md`, or the folder form `<slug>/<slug>.md`): they are part
        // of the `rev` of the snapshot, and the meetings of a window are held for that `rev` (`ask_held`). A meeting
        // made, moved or removed outside the hub (Neovim, the CLI, a sync) must change it, or the calendar keeps the
        // old window.
        [_, "MEETINGS", name] => {
            !ignored_name(name) && (is_markdown(name) || entry() != Entry::File)
        }
        [_, "MEETINGS", .., last] => is_markdown(last) && !ignored_name(last),
        // A saved view is one file, directly in its folder; nothing deeper is read.
        [_, "ROADMAP", "views", name] => is_markdown(name) && !ignored_name(name),
        // What sits directly in them: a task file, or the folder of a folder
        // task (which is moved, renamed and removed as a whole). A learning path has the folder form too.
        [_, "ROADMAP", "tasks" | "plans" | "projects" | "paths", name]
        | [_, "Backlog", "FEATURES" | "TASKS", name] => {
            !ignored_name(name) && (is_markdown(name) || entry() != Entry::File)
        }
        // Deeper: the files of a folder task.
        [_, "ROADMAP", "tasks" | "plans" | "projects" | "paths", .., last]
        | [_, "Backlog", "FEATURES" | "TASKS", .., last] => {
            is_markdown(last) && !ignored_name(last)
        }
        _ => false,
    }
}

/// [`relevant`] as the kit's filter.
fn filter(relative: &Path, entry: &dyn Fn() -> Entry) -> bool {
    relevant(relative, entry)
}

/// What an event of the watcher asks of the refresher, if anything.
#[must_use]
pub fn hint_for(event: &Event, bases: &[PathBuf]) -> Option<Hint> {
    appkit_hub::fs_watch::hint_for(event, bases, filter)
}

/// Is a change at this path one of the finished tasks (`<area>/Backlog/FEATURES|TASKS/...`)? Those are not in the
/// snapshot: a change only there (`set ci=green` or `remind=` on a finished task) leaves the snapshot as it was, and the
/// store tells nobody. The hub tells it as an event of its own.
#[must_use]
pub fn backlog(relative: &Path, entry: impl FnOnce() -> Entry) -> bool {
    // What sits in `Backlog/FEATURES|TASKS`, and those folders themselves when they come or go; `relevant` decides the
    // rest.
    let Some(inside) = relative.components().nth(1) else {
        return new_area(relative, entry);
    };
    inside.as_os_str() == "Backlog" && relevant(relative, entry)
}

/// Is this a new area (or list), as a folder of the vault root? Under Linux a folder is watched only once its making was
/// reported: what was written into it before that (a `git pull`, the first finished task of an area with its folders)
/// has no event of its own, so the folder stands for it.
fn new_area(relative: &Path, entry: impl FnOnce() -> Entry) -> bool {
    match parts_of(relative).as_deref() {
        Some([name]) => !name.starts_with('.') && !ignored_name(name) && entry() == Entry::Folder,
        _ => false,
    }
}

/// Is a change at this path one of the checklists (`_list-<slug>/...`, a Markdown file of a list or of an entry in
/// its folder form)? The snapshot does not hold them either: the hub tells it with the finished tasks, and the tab
/// Lists reads its list again.
#[must_use]
pub fn checklist(relative: &Path) -> bool {
    let Some(parts) = relative
        .components()
        .map(|c| c.as_os_str().to_str())
        .collect::<Option<Vec<&str>>>()
    else {
        return false;
    };
    match parts.as_slice() {
        [list, .., last] if parts.len() >= 2 => {
            list.starts_with("_list-")
                && is_markdown(last)
                && !ignored_name(last)
                && !last.starts_with('.')
        }
        _ => false,
    }
}

/// [`backlog`] and [`checklist`] as the kit's filter: the changes the snapshot does not hold.
fn backlog_filter(relative: &Path, entry: &dyn Fn() -> Entry) -> bool {
    backlog(relative, entry) || checklist(relative)
}

/// Does an event of the watcher touch the finished tasks? A lost event may have, so it counts.
#[must_use]
pub fn touches_backlog(event: &Event, bases: &[PathBuf]) -> bool {
    appkit_hub::fs_watch::hint_for(event, bases, backlog_filter).is_some()
}

/// Is a change at this path one of the calendar entries (`<area>/TIME/<YYYY-MM-DD>.md`, one file per day, those of the
/// private study time in `<area>/STUDY/`, or either folder of an area as a whole), or the file of their types
/// ([`TIME_TYPES_FILE`])? They are in no `rev` of the engine:
/// a day file written or removed outside the hub (Neovim, the CLI, a sync, a test) leaves the state of the vault as it
/// was, while the hub holds the figures and the entries of a window for that state (`time_stats`, `time_entries`,
/// `time_by_path`, `time_type_list`). The hub counts such changes and holds those answers for one count ([`start`], `times`).
#[must_use]
pub fn time_file(relative: &Path, entry: impl FnOnce() -> Entry) -> bool {
    let Some(parts) = parts_of(relative) else {
        return false;
    };
    match parts.as_slice() {
        [TIME_TYPES_FILE] => true,
        [_] => new_area(relative, entry),
        [area, "TIME" | "STUDY"] => !area.starts_with('.') && entry() != Entry::File,
        [area, "TIME" | "STUDY", name] => {
            !area.starts_with('.') && is_markdown(name) && !ignored_name(name)
        }
        _ => false,
    }
}

/// [`time_file`] as the kit's filter.
fn time_filter(relative: &Path, entry: &dyn Fn() -> Entry) -> bool {
    time_file(relative, entry)
}

/// Does an event of the watcher touch the calendar entries? A lost event may have, so it counts.
#[must_use]
pub fn touches_time(event: &Event, bases: &[PathBuf]) -> bool {
    appkit_hub::fs_watch::hint_for(event, bases, time_filter).is_some()
}

/// When the entry at `path` last changed, as far as its times say: the later of its content (`mtime`) and, on Unix, its
/// status (`ctime`: a write, a rename, a change of rights; no program can set it back, as `cp -p` or a sync tool sets
/// the `mtime`). `None`: nothing is there.
fn changed_at(path: &Path) -> Option<SystemTime> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    let modified = meta.modified().ok();
    #[cfg(unix)]
    let status = {
        use std::os::unix::fs::MetadataExt as _;
        u64::try_from(meta.ctime())
            .ok()
            .zip(u32::try_from(meta.ctime_nsec()).ok())
            .map(|(secs, nanos)| SystemTime::UNIX_EPOCH + Duration::new(secs, nanos))
    };
    #[cfg(not(unix))]
    let status: Option<SystemTime> = None;
    modified.max(status)
}

/// When the entry at `path` was made (its birth time, `st_birthtime` on macOS), or when it last changed where the system
/// does not keep that. `None`: nothing is there.
fn made_at(path: &Path) -> Option<SystemTime> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    meta.created().ok().or_else(|| changed_at(path))
}

/// Did everything an event names change before `start` (the moment the watcher began)? Then the first snapshot, which is
/// read after it, holds that change already. An event without a path (a lost one) or with a path where nothing is
/// (removed: no time to look at) did not.
///
/// The creation of a file or folder is judged by when it was made, not by when it last changed: a folder made before the start
/// changes its times with every file that comes into it later, and those files are events of their own (macOS run
/// 49229621539: the late event of a folder's creation came after the files of the test and woke the scan).
#[must_use]
pub fn predates(event: &Event, start: SystemTime) -> bool {
    use notify::event::CreateKind;
    use notify::EventKind;
    // A file or folder made, nothing else: a hard link (`CreateKind::Other`) is a new name of an entry made earlier.
    let when = if matches!(
        event.kind,
        EventKind::Create(CreateKind::File | CreateKind::Folder)
    ) {
        made_at
    } else {
        changed_at
    };
    !event.paths.is_empty()
        && event
            .paths
            .iter()
            .all(|path| when(path).is_some_and(|at| at < start))
}

/// FSEvents (macOS) also reports what changed just before its stream began: a vault made a moment before the hub
/// starts its watcher comes in as changes after the start, and woke a scan the first snapshot did not need (macOS run
/// of tasks-desktop: a scan of cause `fs` where only the timer or a rescan request was to scan). Windows and inotify
/// report from the start on only; there the times are not looked at.
const DROP_EVENTS_BEFORE_START: bool = cfg!(target_os = "macos");

/// A running watcher; dropping it stops it.
pub struct Watcher {
    _inner: notify::RecommendedWatcher,
    /// The watcher of the shared git folder of a linked worktree (its claims), when the vault is one.
    _claims: Option<notify::RecommendedWatcher>,
}

/// Where the watcher tells the changes of the calendar entries (see [`time_file`]).
pub struct Times {
    /// Every change, counted at once: the key of what the hub holds of the entries.
    pub seen: Arc<AtomicU64>,
    /// A signal per change, after it was counted: the event of the streams ([`spawn_told`]).
    pub told: UnboundedSender<()>,
}

/// Watch the vault and send a hint for every change that matters, a signal on `finished` for every change of the
/// finished tasks (see [`backlog`]), and count every change of the calendar entries in `times` (see [`time_file`]),
/// at once, in the watcher's own thread, with a signal on `told` after it. The watcher of the kit with more questions
/// per event: the kit's filter is a plain function and cannot send.
///
/// # Errors
///
/// The watcher could not be created or could not watch the folder.
pub fn start(
    vault: &Path,
    hints: UnboundedSender<Hint>,
    finished: Option<UnboundedSender<()>>,
    times: Option<Times>,
) -> notify::Result<Watcher> {
    use notify::Watcher as _;
    let root: PathBuf = vault.to_path_buf();
    // The root as it was written, and as the system may report it (see the kit's `start`).
    let mut bases = vec![root.clone()];
    if let Some(real) = root.canonicalize().ok().filter(|real| *real != root) {
        bases.push(real);
    }
    let shared = common_git_dir(&root).filter(|common| !inside(common, &bases));
    let hints_of_claims = hints.clone();
    // Taken before the watcher begins: what changed before it is in the first snapshot (`build_runtime` reads that
    // only after this returns).
    let begun = SystemTime::now();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        let (hint, backlog, time) = match result {
            Ok(event) => {
                let seen = (
                    hint_for(&event, &bases),
                    touches_backlog(&event, &bases),
                    touches_time(&event, &bases),
                );
                // Only what would wake something is looked at: one `lstat` per path, not for the events of `.git`.
                let wakes = seen.0.is_some() || seen.1 || seen.2;
                if wakes && DROP_EVENTS_BEFORE_START && predates(&event, begun) {
                    (None, false, false)
                } else {
                    seen
                }
            }
            Err(_) => (Some(Hint::Lost), true, true),
        };
        if let Some(hint) = hint {
            let _ = hints.send(hint);
        }
        if let (true, Some(finished)) = (backlog, &finished) {
            let _ = finished.send(());
        }
        // Counted before anything else can ask: a question after this event is held under the new count.
        if let (true, Some(times)) = (time, &times) {
            times.seen.fetch_add(1, Ordering::Relaxed);
            let _ = times.told.send(());
        }
    })?;
    watcher.watch(&root, notify::RecursiveMode::Recursive)?;
    // The claims of the shared git folder are an addition: a folder that cannot be watched (a worktree whose folder in
    // the main checkout is gone) leaves them to the periodic scan, never the vault unwatched.
    let claims = shared.and_then(|common| watch_shared_claims(&common, hints_of_claims).ok());
    Ok(Watcher {
        _inner: watcher,
        _claims: claims,
    })
}

/// Does this folder sit under one of the spellings of the vault root (then the watcher of the vault sees it)?
fn inside(folder: &Path, bases: &[PathBuf]) -> bool {
    let real = folder.canonicalize().ok();
    bases
        .iter()
        .any(|base| folder.starts_with(base) || real.as_ref().is_some_and(|r| r.starts_with(base)))
}

/// Watch the shared git folder of a linked worktree for its claims (`<common>/.claims/...`). The folder of the claims
/// itself may not be there yet (it is made with the first claim), so the git folder is watched, and only the claims
/// pass the filter.
fn watch_shared_claims(
    common: &Path,
    hints: UnboundedSender<Hint>,
) -> notify::Result<notify::RecommendedWatcher> {
    use notify::Watcher as _;
    let mut bases = vec![common.to_path_buf()];
    if let Some(real) = common.canonicalize().ok().filter(|real| real != common) {
        bases.push(real);
    }
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
        let hint = match result {
            Ok(event) => appkit_hub::fs_watch::hint_for(&event, &bases, shared_filter),
            Err(_) => Some(Hint::Lost),
        };
        if let Some(hint) = hint {
            let _ = hints.send(hint);
        }
    })?;
    watcher.watch(common, notify::RecursiveMode::Recursive)?;
    Ok(watcher)
}

/// [`shared_claims_relevant`] as the kit's filter.
fn shared_filter(relative: &Path, entry: &dyn Fn() -> Entry) -> bool {
    shared_claims_relevant(relative, entry)
}

/// Tell the streams that something the snapshot does not hold changed (the finished tasks, the calendar entries): once
/// per burst of signals (a `git pull` of many files is one event), after the same quiet time as the scan. Each event
/// carries a count that grows by one. `seen` counts every signal, for those the watcher does not count itself.
pub fn spawn_told(
    mut signals: UnboundedReceiver<()>,
    events: broadcast::Sender<u64>,
    seen: Option<Arc<AtomicU64>>,
    debounce: Duration,
    max_wait: Duration,
) -> JoinHandle<()> {
    tokio::spawn(async move {
        let mut count = 0_u64;
        // Every signal at once, not after the quiet time: what is held of the finished tasks is not believed past it.
        let saw = || {
            if let Some(seen) = &seen {
                seen.fetch_add(1, Ordering::Relaxed);
            }
        };
        while signals.recv().await.is_some() {
            saw();
            let started = tokio::time::Instant::now();
            loop {
                let wake = (tokio::time::Instant::now() + debounce).min(started + max_wait);
                tokio::select! {
                    more = signals.recv() => {
                        if more.is_none() {
                            break;
                        }
                        saw();
                    }
                    () = tokio::time::sleep_until(wake) => break,
                }
            }
            count += 1;
            // Nobody listening is no error: the next stream reads what it shows when it needs it.
            let _ = events.send(count);
        }
    })
}

#[cfg(test)]
mod tests {
    use notify::event::{CreateKind, Flag, ModifyKind, RemoveKind, RenameMode};
    use notify::EventKind;

    use super::*;

    /// A path that holds a file.
    fn file(p: &str) -> bool {
        relevant(Path::new(p), || Entry::File)
    }

    fn folder(p: &str) -> bool {
        relevant(Path::new(p), || Entry::Folder)
    }

    fn gone(p: &str) -> bool {
        relevant(Path::new(p), || Entry::Gone)
    }

    #[test]
    fn tasks_plans_and_backlogs_matter() {
        for yes in [
            "lib.nvim/ROADMAP/tasks/alpha.md",
            "lib.nvim/ROADMAP/tasks/folder-task/folder-task.md",
            "lib.nvim/ROADMAP/tasks/folder-task/deep/er/note.md",
            "lib.nvim/ROADMAP/plans/the-plan.md",
            "lib.nvim/Backlog/FEATURES/2026-10-12_x.md",
            "lib.nvim/Backlog/TASKS/2026-10-12_y.md",
            "lib.nvim/Backlog/TASKS/a-folder-task/a-folder-task.md",
            "lib.nvim/ROADMAP/tasks/UPPER.MD",
        ] {
            assert!(file(yes), "{yes}");
        }
    }

    #[test]
    fn the_meetings_of_an_area_matter() {
        for yes in [
            "lib.nvim/MEETINGS/sync-2026-11-24.md",
            "lib.nvim/MEETINGS/sync-2026-11-24/sync-2026-11-24.md",
            "lib.nvim/MEETINGS/UPPER.MD",
        ] {
            assert!(file(yes), "{yes}");
            assert!(gone(yes), "{yes}");
        }
        // The folder of the meetings, and the folder of a meeting in the folder form, made or removed as a whole.
        assert!(folder("lib.nvim/MEETINGS"));
        assert!(gone("lib.nvim/MEETINGS"));
        assert!(folder("lib.nvim/MEETINGS/sync-2026-11-24"));
        for no in [
            "lib.nvim/MEETINGS/notes.txt",
            "lib.nvim/MEETINGS/sync.tasks-tmp.1.md",
            "lib.nvim/MEETINGS/sync-2026-11-24/assets/boards/b1.png",
            "lib.nvim/ROADMAP/MEETINGS/x.md",
        ] {
            assert!(!file(no), "{no}");
        }
        assert!(
            !file("lib.nvim/MEETINGS"),
            "a file named like the folder is none"
        );
    }

    #[test]
    fn the_area_groups_file_matters() {
        assert!(file("area-groups.json"));
        assert!(gone("area-groups.json"));
        // Any other file of the root is still no area.
        assert!(!file("vault.json"));
        assert!(!file("lib.nvim/area-groups.json"));
        // It costs no system call either.
        let _ = relevant(Path::new("area-groups.json"), || {
            panic!("asked for the area groups file")
        });
    }

    #[test]
    fn the_commit_links_file_matters() {
        assert!(file("commit-links.json"));
        assert!(gone("commit-links.json"));
        assert!(!file("lib.nvim/commit-links.json"));
        let _ = relevant(Path::new("commit-links.json"), || {
            panic!("asked for the commit links file")
        });
    }

    #[test]
    fn the_marker_file_matters() {
        assert!(file("tasks-vault.json"));
        assert!(gone("tasks-vault.json"));
        assert!(!file("lib.nvim/tasks-vault.json"));
        let _ = relevant(Path::new("tasks-vault.json"), || {
            panic!("asked for the marker file")
        });
    }

    #[test]
    fn the_projects_and_the_learning_paths_matter() {
        // Both are in the `rev` of the snapshot: a project made or changed by Neovim, the CLI or a pull, and a point
        // ticked there (the figures of its project).
        for yes in [
            "lib.nvim/ROADMAP/projects/course.md",
            "lib.nvim/ROADMAP/paths/lua.md",
            "lib.nvim/ROADMAP/paths/rust/rust.md",
        ] {
            assert!(file(yes), "{yes}");
            assert!(gone(yes), "{yes}");
        }
        // The folders themselves (the first project of an area), and a path in its folder form, moved as a whole.
        for path in [
            "lib.nvim/ROADMAP/projects",
            "lib.nvim/ROADMAP/paths",
            "lib.nvim/ROADMAP/paths/rust",
        ] {
            assert!(folder(path), "{path}");
            assert!(gone(path), "{path}");
        }
        for no in [
            "lib.nvim/ROADMAP/projects/notes.txt",
            "lib.nvim/ROADMAP/projects/course.tasks-tmp.1.md",
            "lib.nvim/ROADMAP/paths/lua.md~",
            "lib.nvim/ROADMAP/paths/rust/assets/map.svg",
            "lib.nvim/Backlog/projects/x.md",
        ] {
            assert!(!file(no), "{no}");
        }
    }

    #[test]
    fn the_saved_views_matter() {
        for yes in [
            "lib.nvim/ROADMAP/views/by-status.md",
            "lib.nvim/ROADMAP/views/UPPER.MD",
        ] {
            assert!(file(yes), "{yes}");
            assert!(gone(yes), "{yes}");
        }
        // The folder itself, made or removed (the first view of an area, a pull that brings it).
        assert!(folder("lib.nvim/ROADMAP/views"));
        assert!(gone("lib.nvim/ROADMAP/views"));
        for no in [
            "lib.nvim/ROADMAP/views/notes.txt",
            "lib.nvim/ROADMAP/views/by-status.tasks-tmp.1.md",
            "lib.nvim/ROADMAP/views/by-status.md~",
            "lib.nvim/ROADMAP/views/deeper/x.md",
            "lib.nvim/Backlog/views/x.md",
        ] {
            assert!(!file(no), "{no}");
            assert!(!folder(no), "{no}");
            assert!(!gone(no), "{no}");
        }
        assert!(!file("lib.nvim/ROADMAP/views"));
        // A view file costs no system call either.
        let _ = relevant(Path::new("lib.nvim/ROADMAP/views/by-status.md"), || {
            panic!("asked for a view file")
        });
    }

    #[test]
    fn a_new_area_or_its_folders_matter() {
        for yes in [
            "brand-new.nvim",
            "brand-new.nvim/ROADMAP",
            "brand-new.nvim/Backlog",
            "brand-new.nvim/ROADMAP/tasks",
            "brand-new.nvim/Backlog/FEATURES",
        ] {
            assert!(folder(yes), "{yes}");
            assert!(gone(yes), "{yes}");
        }
    }

    #[test]
    fn a_folder_task_moved_as_a_whole_matters() {
        // `done` and `move_area` rename the folder; the system reports the
        // folder, not the files in it. The new name is a folder, the old
        // name is gone.
        for path in [
            "lib.nvim/ROADMAP/tasks/folder-task",
            "lib.nvim/ROADMAP/tasks/v1.2-release",
            "lib.nvim/Backlog/TASKS/folder-task",
            "lib.nvim/Backlog/FEATURES/folder-task",
        ] {
            assert!(folder(path), "{path}");
            assert!(gone(path), "{path}");
        }
        // A file that is not markdown in the folder of the tasks is not a
        // task; one that was removed might have been a folder.
        assert!(!file("lib.nvim/ROADMAP/tasks/notes.txt"));
        assert!(gone("lib.nvim/ROADMAP/tasks/notes.txt"));
    }

    #[test]
    fn a_claim_set_or_taken_by_another_program_matters() {
        // `<vault>/.claims/<area>/<slug>.json` (tasks.nvim `claims`): the engine counts the claims in the `rev`
        // of the vault, so a claim of Neovim or the CLI must reach the snapshot by the next event.
        for yes in [
            ".claims/lib.nvim/alpha.json",
            ".claims/lib.nvim/folder-task.json",
        ] {
            assert!(file(yes), "{yes}");
            assert!(gone(yes), "{yes}");
        }
        // The folder of the claims and of an area's claims, made with the first claim, removed as a whole.
        for yes in [".claims", ".claims/lib.nvim"] {
            assert!(folder(yes), "{yes}");
            assert!(gone(yes), "{yes}");
        }
        for no in [
            ".claims/.gitignore",
            ".claims/lib.nvim/alpha.json.tasks-tmp.123",
            ".claims/lib.nvim/alpha.tasks-tmp.123.json",
            ".claims/lib.nvim/notes.txt",
            ".claims/lib.nvim/deeper/alpha.json",
        ] {
            assert!(!file(no), "{no}");
            assert!(!gone(no), "{no}");
        }
        assert!(!file(".claims"));
        assert!(!file(".claims/lib.nvim"));
    }

    #[test]
    fn a_claim_in_the_git_folder_of_the_main_checkout_matters_and_nothing_else_of_it() {
        // tasks.nvim keeps the claims in the git folder all worktrees share; for the main checkout that is
        // `<vault>/.git`, inside the folder the hub watches.
        assert!(file(".git/.claims/lib.nvim/alpha.json"));
        assert!(gone(".git/.claims/lib.nvim/alpha.json"));
        assert!(folder(".git/.claims"));
        assert!(folder(".git/.claims/lib.nvim"));
        for no in [
            ".git/.claims/lib.nvim/alpha.json.tasks-tmp.123",
            ".git/.claims/lib.nvim/deeper/alpha.json",
            ".git/index.lock",
            ".git/refs/heads/main",
            "lib.nvim/.git/.claims/lib.nvim/alpha.json",
        ] {
            assert!(!file(no), "{no}");
        }
    }

    #[test]
    fn of_the_shared_git_folder_of_a_linked_worktree_only_the_claims_matter() {
        let yes = |p: &str| shared_claims_relevant(Path::new(p), || Entry::File);
        let dir = |p: &str| shared_claims_relevant(Path::new(p), || Entry::Folder);
        assert!(yes(".claims/lib.nvim/alpha.json"));
        assert!(dir(".claims"));
        assert!(dir(".claims/lib.nvim"));
        for no in [
            ".claims/lib.nvim/alpha.json.tasks-tmp.123",
            "index.lock",
            "objects/ab/cdef",
            "worktrees/vault/HEAD",
            "lib.nvim",
        ] {
            assert!(!yes(no) && !dir(no), "{no}");
        }
    }

    #[tokio::test]
    async fn a_vault_whose_git_folder_is_gone_is_still_watched() {
        use hub_testkit::scratch::Scratch;
        // A linked worktree whose folder in the main checkout was removed (`git worktree prune` elsewhere): its claims
        // cannot be watched, the vault still is.
        let dir = Scratch::new("watch-gone-git-dir");
        let vault = dir.join("vault");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::write(
            vault.join(".git"),
            format!(
                "gitdir: {}\n",
                dir.join("gone").join("worktrees").join("vault").display()
            ),
        )
        .unwrap();
        let (hints, _rx) = tokio::sync::mpsc::unbounded_channel();
        assert!(start(&vault, hints, None, None).is_ok());
    }

    #[test]
    fn only_what_changed_before_the_start_predates_it() {
        use hub_testkit::scratch::Scratch;
        let dir = Scratch::new("watch-predates");
        let old = dir.join("old.md");
        std::fs::write(&old, "x").unwrap();
        // The clock of the file system may run in steps (NTFS); a margin either side of the start.
        std::thread::sleep(Duration::from_millis(50));
        let start = SystemTime::now();
        std::thread::sleep(Duration::from_millis(50));
        let new = dir.join("new.md");
        std::fs::write(&new, "x").unwrap();
        let at = |paths: &[&Path]| {
            paths.iter().fold(Event::new(EventKind::Any), |e, p| {
                e.add_path(p.to_path_buf())
            })
        };
        assert!(predates(&at(&[&old]), start));
        assert!(!predates(&at(&[&new]), start));
        // All of it, or it is a change after the start.
        assert!(!predates(&at(&[&old, &new]), start));
        // Removed: there is no time to look at. A lost event names no path.
        assert!(!predates(&at(&[&dir.join("gone.md")]), start));
        assert!(!predates(&at(&[]), start));
        // An old file written again is a change after the start.
        std::fs::write(&old, "y").unwrap();
        assert!(!predates(&at(&[&old]), start));
    }

    #[test]
    fn a_folder_made_before_the_start_predates_it_though_files_came_into_it_after() {
        use hub_testkit::scratch::Scratch;
        use notify::event::{CreateKind, ModifyKind};
        let dir = Scratch::new("watch-predates-folder");
        let tasks = dir.join("tasks");
        std::fs::create_dir(&tasks).unwrap();
        std::thread::sleep(Duration::from_millis(50));
        let start = SystemTime::now();
        std::thread::sleep(Duration::from_millis(50));
        // A file written into the folder after the start changes the times of the folder (macOS run 49229621539: the
        // late event of the folder's creation came after the test's files and woke the scan).
        let new = tasks.join("x.md~");
        std::fs::write(&new, "x").unwrap();
        let event = |kind: EventKind, path: &Path| Event::new(kind).add_path(path.to_path_buf());
        // Its creation is in the first snapshot: what came into it is an event of its own.
        assert!(predates(
            &event(EventKind::Create(CreateKind::Folder), &tasks),
            start
        ));
        // A change of the folder itself is judged by when it changed.
        assert!(!predates(
            &event(EventKind::Modify(ModifyKind::Any), &tasks),
            start
        ));
        // A new name of an old entry (a hard link) is judged by when it changed.
        assert!(!predates(
            &event(EventKind::Create(CreateKind::Other), &tasks),
            start
        ));
        // A file made after the start was not there before it.
        assert!(!predates(
            &event(EventKind::Create(CreateKind::File), &new),
            start
        ));
    }

    #[test]
    fn the_shared_git_folder_is_found_as_the_engine_finds_it() {
        use hub_testkit::scratch::Scratch;
        let dir = Scratch::new("watch-common-git-dir");
        let main = dir.join("main");
        let vault = dir.join("vault");
        std::fs::create_dir_all(main.join(".git").join("worktrees").join("vault")).unwrap();
        std::fs::create_dir_all(&vault).unwrap();
        // No git at all: the vault keeps its claims in its root.
        assert_eq!(common_git_dir(&vault), None);
        // The main checkout: its `.git` folder.
        assert_eq!(common_git_dir(&main), Some(main.join(".git")));
        // A linked worktree: `.git` names its folder, whose `commondir` leads back to the shared one.
        let own = main.join(".git").join("worktrees").join("vault");
        std::fs::write(vault.join(".git"), format!("gitdir: {}\n", own.display())).unwrap();
        std::fs::write(own.join("commondir"), "../..\n").unwrap();
        let shared = common_git_dir(&vault).expect("a shared git folder");
        assert_eq!(
            shared.canonicalize().unwrap(),
            main.join(".git").canonicalize().unwrap()
        );
        // Without `commondir` (a submodule): its own git folder.
        std::fs::remove_file(own.join("commondir")).unwrap();
        assert_eq!(common_git_dir(&vault), Some(own));
    }

    #[test]
    fn a_file_in_the_root_is_not_an_area() {
        assert!(!file("README.md"));
        assert!(!file("INDEX"));
        assert!(folder("brand-new.nvim"));
    }

    #[test]
    fn the_conflict_copy_of_a_sync_service_matters() {
        for yes in [
            "lib.nvim/ROADMAP/tasks/alpha.sync-conflict-20261012-101500-ABC.md",
            "lib.nvim/ROADMAP/tasks/alpha (conflicted copy).md",
        ] {
            assert!(file(yes), "{yes}");
        }
    }

    #[test]
    fn what_the_engine_or_an_editor_leaves_does_not_matter() {
        for no in [
            "lib.nvim/ROADMAP/tasks/alpha.tasks-tmp.123.md",
            "lib.nvim/ROADMAP/tasks/alpha.frontmatter.md",
            "lib.nvim/ROADMAP/tasks/.alpha.md.lock",
            "lib.nvim/ROADMAP/tasks/alpha.md~",
            "lib.nvim/ROADMAP/tasks/alpha.md.swp",
            "lib.nvim/ROADMAP/tasks/.alpha.md.swo",
            "lib.nvim/ROADMAP/tasks/.#alpha.md",
            "lib.nvim/ROADMAP/tasks/4913",
            "lib.nvim/ROADMAP/tasks/notes.txt",
            "lib.nvim/ROADMAP/tasks/folder/image.png",
        ] {
            assert!(!file(no), "{no}");
        }
        // Even when they are gone again (an editor's temp file is made and
        // removed within a moment): the name says what they are.
        for no in [
            "lib.nvim/ROADMAP/tasks/alpha.tasks-tmp.123.md",
            "lib.nvim/ROADMAP/tasks/alpha.md~",
            "lib.nvim/ROADMAP/tasks/.alpha.md.swp",
            "lib.nvim/ROADMAP/tasks/4913",
        ] {
            assert!(!gone(no), "{no}");
        }
    }

    #[test]
    fn the_generated_overviews_and_everything_else_do_not_matter() {
        for no in [
            "lib.nvim/ROADMAP/TASKS.md",
            "lib.nvim/Backlog/README.md",
            "lib.nvim/README.md",
            "lib.nvim/docs/notes.md",
            "lib.nvim/ROADMAP/other/x.md",
            "lib.nvim/.git/HEAD",
            "lib.nvim/Backlog/OTHER/x.md",
            ".DS_Store~",
            ".git",
            ".obsidian",
            ".hidden-state-file",
            "",
        ] {
            assert!(!file(no), "{no}");
            assert!(!folder(no), "{no}");
            assert!(!gone(no), "{no}");
        }
    }

    #[test]
    fn the_file_system_is_asked_only_where_it_can_matter() {
        // Hundreds of events come from `.git` when the vault is a repository:
        // none of them may cost a system call.
        for path in [
            ".git",
            ".git/index.lock",
            "lib.nvim/.git/objects/ab/cdef",
            "lib.nvim/docs/notes.md",
            "lib.nvim/ROADMAP/tasks/alpha.md",
            "lib.nvim/ROADMAP/tasks/folder/note.md",
            "lib.nvim/ROADMAP/tasks/alpha.md~",
        ] {
            let _ = relevant(Path::new(path), || panic!("asked for {path}"));
        }
    }

    fn event(kind: EventKind, path: &str) -> Event {
        Event::new(kind).add_path(PathBuf::from("vault").join(path))
    }

    #[test]
    fn a_dropped_event_is_a_lost_one() {
        // inotify and FSEvents say it as an event of its own, with no path.
        let overflow = Event::new(EventKind::Other).set_flag(Flag::Rescan);
        assert_eq!(hint_for(&overflow, &bases()), Some(Hint::Lost));
    }

    fn bases() -> Vec<PathBuf> {
        vec![PathBuf::from("vault")]
    }

    #[test]
    fn the_real_path_of_the_root_is_known_too() {
        // FSEvents reports `/private/var/...` for a vault given as `/var/...`.
        let both = vec![PathBuf::from("vault"), PathBuf::from("real").join("vault")];
        let under_git = Event::new(EventKind::Create(CreateKind::Any)).add_path(
            PathBuf::from("real")
                .join("vault")
                .join("lib.nvim")
                .join(".git")
                .join("HEAD"),
        );
        assert_eq!(hint_for(&under_git, &both), None);
        // A spelling nobody told us of is not told apart: it rescans.
        assert_eq!(hint_for(&under_git, &bases()), Some(Hint::Changed));
    }

    #[test]
    fn events_are_told_apart_by_kind_and_path() {
        let base = &bases();
        let task = "lib.nvim/ROADMAP/tasks/alpha.md";
        assert_eq!(
            hint_for(&event(EventKind::Create(CreateKind::File), task), base),
            Some(Hint::Changed)
        );
        assert_eq!(
            hint_for(&event(EventKind::Remove(RemoveKind::File), task), base),
            Some(Hint::Changed)
        );
        // A read is not a change.
        assert_eq!(
            hint_for(
                &event(EventKind::Access(notify::event::AccessKind::Any), task),
                base
            ),
            None
        );
        // A leftover of a tool, or something else in the vault.
        assert_eq!(
            hint_for(
                &event(
                    EventKind::Remove(RemoveKind::Any),
                    "lib.nvim/ROADMAP/tasks/x.md~"
                ),
                base
            ),
            None
        );
        assert_eq!(
            hint_for(
                &event(EventKind::Create(CreateKind::Any), "lib.nvim/.git/HEAD"),
                base
            ),
            None
        );
        // The old name of a rename is gone, and a folder task that was
        // renamed as a whole is told by that name alone.
        let old = event(
            EventKind::Modify(ModifyKind::Name(RenameMode::From)),
            "lib.nvim/ROADMAP/tasks/folder-task",
        );
        assert_eq!(hint_for(&old, base), Some(Hint::Changed));
    }

    #[test]
    fn the_files_of_a_checklist_are_told_as_changes_outside_the_snapshot() {
        for yes in [
            "_list-support/list.md",
            "_list-support/20261125-090000-a.md",
            "_list-support/20261125-090000-a/20261125-090000-a.md",
        ] {
            assert!(checklist(Path::new(yes)), "{yes}");
        }
        for no in [
            "_list-support",
            "_list-support/e/assets/images/a.png",
            "_list-support/.e.md.lock",
            "lib.nvim/ROADMAP/tasks/a.md",
            "list-x/a.md",
        ] {
            assert!(!checklist(Path::new(no)), "{no}");
        }
    }

    #[test]
    fn only_the_finished_tasks_touch_the_backlog() {
        for yes in [
            "lib.nvim/Backlog/TASKS/2026-11-21_x.md",
            "lib.nvim/Backlog/FEATURES/2026-11-21_y.md",
            "lib.nvim/Backlog/TASKS/2026-11-21_folder/2026-11-21_folder.md",
        ] {
            assert!(backlog(Path::new(yes), || Entry::File), "{yes}");
        }
        // A finished folder task, moved or removed as a whole.
        assert!(backlog(
            Path::new("lib.nvim/Backlog/TASKS/2026-11-21_folder"),
            || Entry::Gone
        ));
        for no in [
            "lib.nvim/ROADMAP/tasks/alpha.md",
            "lib.nvim/Backlog/README.md",
            "lib.nvim/Backlog/TASKS/x.md~",
            "lib.nvim/Backlog/TASKS/notes.txt",
            "lib.nvim/Backlog/OTHER/x.md",
            ".claims/lib.nvim/alpha.json",
        ] {
            assert!(!backlog(Path::new(no), || Entry::File), "{no}");
        }
        // A folder that came or went stands for its files: Linux watches a new folder only once it was reported, and
        // says nothing of what was written into it before.
        for yes in [
            "new.nvim",
            "lib.nvim/Backlog",
            "lib.nvim/Backlog/TASKS",
            "lib.nvim/Backlog/FEATURES",
        ] {
            assert!(backlog(Path::new(yes), || Entry::Folder), "{yes}");
            // Only its content changed (Windows says so for the folder too): its files tell it.
            assert!(!backlog(Path::new(yes), || Entry::File), "{yes}");
        }
        for no in [
            ".git",
            ".claims",
            "lib.nvim/ROADMAP",
            "lib.nvim/Backlog/OTHER",
        ] {
            assert!(!backlog(Path::new(no), || Entry::Folder), "{no}");
        }
    }

    #[test]
    fn only_the_day_files_of_an_area_and_its_folder_touch_the_calendar_entries() {
        for yes in [
            "lib.nvim/TIME/2026-12-15.md",
            "ALL/TIME/2026-01-01.md",
            "lib.nvim/TIME/UPPER.MD",
            "lib.nvim/STUDY/2026-12-15.md",
            // The types of the entries: what a day counts depends on it.
            "time-types.json",
        ] {
            assert!(time_file(Path::new(yes), || Entry::File), "{yes}");
        }
        assert!(time_file(Path::new("time-types.json"), || Entry::Gone));
        // The folder of an area removed or moved as a whole; a file of that name is no folder of entries.
        assert!(time_file(Path::new("lib.nvim/TIME"), || Entry::Gone));
        assert!(time_file(Path::new("lib.nvim/TIME"), || Entry::Folder));
        assert!(!time_file(Path::new("lib.nvim/TIME"), || Entry::File));
        assert!(time_file(Path::new("lib.nvim/STUDY"), || Entry::Gone));
        assert!(!time_file(Path::new("lib.nvim/STUDY"), || Entry::File));
        // A new area may bring day files that have no event of their own (Linux).
        assert!(time_file(Path::new("new.nvim"), || Entry::Folder));
        assert!(!time_file(Path::new(".git"), || Entry::Folder));
        for no in [
            "TIME",
            "TIME/2026-12-15.md",
            "lib.nvim/time-types.json",
            "time-types.json.tmp",
            "lib.nvim/TIME/2026-12-15.md~",
            "lib.nvim/TIME/notes.txt",
            "lib.nvim/TIME/2026/2026-12-15.md",
            "lib.nvim/ROADMAP/TIME/2026-12-15.md",
            "lib.nvim/STUDY/notes.txt",
            "STUDY/2026-12-15.md",
            ".git/TIME/2026-12-15.md",
            "lib.nvim/ROADMAP/tasks/alpha.md",
        ] {
            assert!(!time_file(Path::new(no), || Entry::File), "{no}");
        }
    }

    #[test]
    fn an_event_in_a_time_folder_or_a_lost_one_touches_the_calendar_entries() {
        let base = &bases();
        let day = event(
            EventKind::Remove(RemoveKind::File),
            "lib.nvim/TIME/2026-12-15.md",
        );
        assert!(touches_time(&day, base));
        let task = event(
            EventKind::Modify(ModifyKind::Data(notify::event::DataChange::Any)),
            "lib.nvim/ROADMAP/tasks/alpha.md",
        );
        assert!(!touches_time(&task, base));
        let overflow = Event::new(EventKind::Other).set_flag(Flag::Rescan);
        assert!(touches_time(&overflow, base));
    }

    #[test]
    fn an_event_in_the_backlog_or_a_lost_one_touches_the_finished_tasks() {
        let base = &bases();
        let done = event(
            EventKind::Modify(ModifyKind::Data(notify::event::DataChange::Any)),
            "lib.nvim/Backlog/TASKS/2026-11-21_x.md",
        );
        assert!(touches_backlog(&done, base));
        let open = event(
            EventKind::Modify(ModifyKind::Data(notify::event::DataChange::Any)),
            "lib.nvim/ROADMAP/tasks/alpha.md",
        );
        assert!(!touches_backlog(&open, base));
        // a checklist changed on disk (Neovim, another device): told like the finished tasks
        let list = event(
            EventKind::Modify(ModifyKind::Data(notify::event::DataChange::Any)),
            "_list-support/20261125-090000-a.md",
        );
        assert!(touches_backlog(&list, base));
        let read = event(
            EventKind::Access(notify::event::AccessKind::Any),
            "lib.nvim/Backlog/TASKS/2026-11-21_x.md",
        );
        assert!(!touches_backlog(&read, base));
        let overflow = Event::new(EventKind::Other).set_flag(Flag::Rescan);
        assert!(touches_backlog(&overflow, base));
    }

    #[tokio::test(start_paused = true)]
    async fn a_burst_of_signals_is_one_event_with_a_growing_count() {
        let (tx, rx) = tokio::sync::mpsc::unbounded_channel();
        let (events, mut heard) = broadcast::channel(8);
        let seen = Arc::new(AtomicU64::new(0));
        let job = spawn_told(
            rx,
            events,
            Some(Arc::clone(&seen)),
            Duration::from_millis(300),
            Duration::from_secs(2),
        );
        for _ in 0..5 {
            tx.send(()).unwrap();
        }
        assert_eq!(heard.recv().await.unwrap(), 1);
        // Each signal is seen, not only each event.
        assert_eq!(seen.load(Ordering::Relaxed), 5);
        tx.send(()).unwrap();
        assert_eq!(heard.recv().await.unwrap(), 2);
        // Nothing more than one event per burst.
        tokio::time::sleep(Duration::from_secs(5)).await;
        assert!(heard.try_recv().is_err());
        drop(tx);
        job.await.unwrap();
    }
}
