//! Opening a recording in takt, the player of the family: the brick of appkit (`appkit_hub::takt`) behind a seam of the
//! hub, so that a test never starts the player.
//!
//! `TASKS_DESKTOP_TAKT_LOG` (a file) is that seam: takt counts as installed only while the file is there, and what
//! would have been opened is written to it, one line each (`<file>`, a tab, the position in milliseconds).

use std::path::{Path, PathBuf};

pub use appkit_hub::takt::MAX_AT_MS;

/// The takt of this machine, or what stands in for it.
pub trait Takt: Send + Sync {
    /// Whether a recording can be opened here, so that the page offers it.
    fn available(&self) -> bool;

    /// Open `file`, which must lie below `root`, at `at_ms` milliseconds.
    ///
    /// # Errors
    ///
    /// A short reason without a path.
    fn open(&self, file: &Path, root: &Path, at_ms: u64) -> Result<(), String>;
}

/// The installed takt.
pub struct Installed {
    env: crate::config::Env,
}

impl Installed {
    #[must_use]
    pub fn new(env: crate::config::Env) -> Self {
        Self { env }
    }

    fn log(&self) -> Option<PathBuf> {
        self.env.path(&crate::IDENTITY.var("TAKT_LOG"))
    }
}

impl Takt for Installed {
    fn available(&self) -> bool {
        match self.log() {
            Some(log) => log.is_file(),
            None => appkit_hub::takt::available(&self.env),
        }
    }

    fn open(&self, file: &Path, root: &Path, at_ms: u64) -> Result<(), String> {
        if let Some(log) = self.log() {
            use std::io::Write as _;
            let mut out = std::fs::OpenOptions::new()
                .append(true)
                .open(log)
                .map_err(|_| "takt is not installed".to_owned())?;
            return writeln!(out, "{}\t{at_ms}", file.display())
                .map_err(|_| "takt could not be started".to_owned());
        }
        appkit_hub::takt::open(file, &[root.to_path_buf()], at_ms, &self.env)
    }
}
