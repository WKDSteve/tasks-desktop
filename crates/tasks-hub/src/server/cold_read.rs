//! Opening the task files of a vault ahead of the first list, when that list is slow to come.
//!
//! The first open of a file the machine has not read before can take milliseconds (a virus scanner looks at it),
//! and the engine reads one file after the other: a freshly cloned vault of some thousand files then takes minutes
//! until there is a list. Several readers side by side get the same files opened many times faster, and the engine
//! finds them read. Nothing is kept of what is read here, and nothing waits for it.

use std::fs;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use appkit_hub::store::SnapshotStore;

/// A list that is there within this time needs no help: a vault read before takes seconds.
pub(super) const WAIT: Duration = Duration::from_secs(5);

/// Files open at the same time.
const READERS: usize = 16;

/// Bytes read of one file: a task file is a few kilobytes.
const FILE_LIMIT: u64 = 1024 * 1024;

/// How often the reads look whether the list has come.
const LOOK: Duration = Duration::from_millis(100);

/// Read the task files of `vault` if the first snapshot of `store` is not there after [`WAIT`]; ends as soon as it is,
/// or when the task is aborted.
pub(super) fn spawn(vault: PathBuf, store: Arc<SnapshotStore>) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let read = ahead_of(&vault, WAIT, || store.latest().is_some(), read_vault).await;
        if let Some(Done { read, failed }) = read {
            eprintln!(
                "read {read} task files of the vault ahead of the first list ({failed} could not be read)"
            );
        }
    })
}

/// What a run of the readers did.
#[derive(Debug, Default, PartialEq, Eq)]
pub(super) struct Done {
    read: usize,
    failed: usize,
}

/// Sets the flag when dropped: the readers stop when the list has come and when the waiting task is aborted.
struct StopOnDrop(Arc<AtomicBool>);

impl Drop for StopOnDrop {
    fn drop(&mut self) {
        self.0.store(true, Ordering::Relaxed);
    }
}

/// Wait `wait` for `listed`, then run `readers` over `vault` until they are through or `listed` says so.
/// `None`: the list came in time (nothing was read), or before the readers were through.
async fn ahead_of<F>(
    vault: &Path,
    wait: Duration,
    listed: impl Fn() -> bool,
    readers: F,
) -> Option<Done>
where
    F: FnOnce(&Path, &AtomicBool) -> Done + Send + 'static,
{
    if tokio::time::timeout(wait, until(&listed)).await.is_ok() {
        return None;
    }
    let stop = Arc::new(AtomicBool::new(false));
    let _end = StopOnDrop(Arc::clone(&stop));
    let vault = vault.to_path_buf();
    let reading = tokio::task::spawn_blocking(move || readers(&vault, &stop));
    tokio::select! {
        done = reading => done.ok(),
        () = until(&listed) => None,
    }
}

async fn until(listed: &impl Fn() -> bool) {
    while !listed() {
        tokio::time::sleep(LOOK).await;
    }
}

/// Open and read every task file, [`READERS`] at a time, until `stop`.
fn read_vault(vault: &Path, stop: &AtomicBool) -> Done {
    let files = task_files(vault, stop);
    let next = AtomicUsize::new(0);
    let failed = AtomicUsize::new(0);
    let read = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        for _ in 0..READERS.min(files.len()) {
            scope.spawn(|| {
                while !stop.load(Ordering::Relaxed) {
                    let Some(path) = files.get(next.fetch_add(1, Ordering::Relaxed)) else {
                        break;
                    };
                    let done = fs::File::open(path)
                        .and_then(|f| io::copy(&mut f.take(FILE_LIMIT), &mut io::sink()));
                    let count = if done.is_ok() { &read } else { &failed };
                    count.fetch_add(1, Ordering::Relaxed);
                }
            });
        }
    });
    Done {
        read: read.into_inner(),
        failed: failed.into_inner(),
    }
}

/// The regular `.md` files under `ROADMAP` and `Backlog` of every area folder. A link (a junction too) is not
/// followed, wherever it sits below the vault: nothing outside it is opened. A folder that cannot be listed is
/// left out.
fn task_files(vault: &Path, stop: &AtomicBool) -> Vec<PathBuf> {
    let mut folders: Vec<PathBuf> = subfolders(vault)
        .into_iter()
        .flat_map(|area| [area.join("ROADMAP"), area.join("Backlog")])
        .filter(|path| fs::symlink_metadata(path).is_ok_and(|m| m.is_dir()))
        .collect();
    let mut files = Vec::new();
    while let Some(folder) = folders.pop() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let Ok(entries) = fs::read_dir(folder) else {
            continue;
        };
        for entry in entries.flatten() {
            // Of the entry itself: what a link points at is not looked at.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            let path = entry.path();
            if kind.is_dir() {
                folders.push(path);
            } else if kind.is_file()
                && path
                    .extension()
                    .is_some_and(|e| e.eq_ignore_ascii_case("md"))
            {
                files.push(path);
            }
        }
    }
    files
}

fn subfolders(folder: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|kind| kind.is_dir()))
        .map(|e| e.path())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use hub_testkit::scratch::Scratch;

    fn put(root: &Path, path: &str) {
        let path = root.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "---\ntitle: x\n---\n").unwrap();
    }

    fn link_dir(target: &Path, at: &Path) -> bool {
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(target, at).is_ok()
        }
        #[cfg(windows)]
        {
            // Needs developer mode or an elevated process.
            std::os::windows::fs::symlink_dir(target, at).is_ok()
        }
    }

    #[test]
    fn only_the_markdown_files_of_roadmap_and_backlog_are_taken() {
        let vault = Scratch::new("cold-read");
        put(&vault, "alpha/ROADMAP/tasks/a.md");
        put(&vault, "alpha/Backlog/TASKS/b.MD");
        put(&vault, "alpha/ROADMAP/tasks/c/shot.png");
        put(&vault, "alpha/docs/d.md");
        put(&vault, "alpha/e.md");
        put(&vault, "README.md");
        let mut found: Vec<String> = task_files(&vault, &AtomicBool::new(false))
            .iter()
            .map(|p| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        found.sort();
        assert_eq!(found, ["a.md", "b.MD"]);
        assert_eq!(
            read_vault(&vault, &AtomicBool::new(false)),
            Done { read: 2, failed: 0 }
        );
    }

    #[test]
    fn a_link_out_of_the_vault_is_not_followed() {
        let vault = Scratch::new("cold-read-link");
        let outside = Scratch::new("cold-read-outside");
        put(&outside, "ROADMAP/secret.md");
        put(&vault, "alpha/ROADMAP/own.md");
        fs::create_dir_all(vault.join("beta")).unwrap();
        // A linked area, a linked ROADMAP and a linked folder below one.
        let linked = link_dir(&outside, &vault.join("gamma"))
            && link_dir(&outside.join("ROADMAP"), &vault.join("beta/ROADMAP"))
            && link_dir(&outside, &vault.join("alpha/ROADMAP/more"));
        if !linked {
            println!("n/a  this account may not make links");
            return;
        }
        let found = task_files(&vault, &AtomicBool::new(false));
        assert_eq!(found.len(), 1, "{found:?}");
    }

    #[test]
    fn nothing_is_read_after_the_stop() {
        let vault = Scratch::new("cold-read-stop");
        put(&vault, "alpha/ROADMAP/a.md");
        assert_eq!(read_vault(&vault, &AtomicBool::new(true)), Done::default());
    }

    #[tokio::test]
    async fn a_list_that_comes_in_time_starts_no_reader() {
        let started = Arc::new(AtomicBool::new(false));
        let seen = Arc::clone(&started);
        let read = ahead_of(
            Path::new("nowhere"),
            WAIT,
            || true,
            move |_, _| {
                seen.store(true, Ordering::SeqCst);
                Done::default()
            },
        )
        .await;
        assert_eq!(read, None);
        // A reader that was started runs on a thread of its own: give it the time to say so.
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert!(!started.load(Ordering::SeqCst), "no reader was started");
    }

    #[tokio::test]
    async fn the_readers_start_when_the_list_is_late_and_stop_when_it_comes() {
        let started = Arc::new(AtomicBool::new(false));
        let stopped = Arc::new(AtomicBool::new(false));
        let (seen_start, seen_stop) = (Arc::clone(&started), Arc::clone(&stopped));
        let listed = Arc::clone(&started);
        // The list "comes" once the readers run; they go on until they are told to stop.
        let read = ahead_of(
            Path::new("nowhere"),
            Duration::from_millis(10),
            move || listed.load(Ordering::SeqCst),
            move |_, stop| {
                seen_start.store(true, Ordering::SeqCst);
                for _ in 0..500 {
                    if stop.load(Ordering::Relaxed) {
                        seen_stop.store(true, Ordering::SeqCst);
                        break;
                    }
                    std::thread::sleep(Duration::from_millis(10));
                }
                Done::default()
            },
        )
        .await;
        assert_eq!(read, None);
        for _ in 0..500 {
            if stopped.load(Ordering::SeqCst) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert!(
            stopped.load(Ordering::SeqCst),
            "the readers were told to stop"
        );
    }
}
