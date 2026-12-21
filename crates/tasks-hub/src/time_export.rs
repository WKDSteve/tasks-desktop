//! The calendar entries of a vault as an `.ics` file on this machine, for another program (Outlook) to subscribe to.
//! The engine writes the text (`time_export_ics`: times and titles only), the hub puts it into the folder the person
//! chose, whole or not at all: a temporary file beside it, then a rename, so a failure leaves the file from before.
//!
//! Where to, which days and whether titles are shown are settings of this device, per vault (`time_export` of
//! `config.json`, keyed by the folder of the vault). **Without a word of the person every title is "busy"**: a title
//! may name a customer, and the folder may be one that is synchronised. The file never lies in the vault.

use std::collections::{BTreeMap, HashMap};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::engine::{Calls, Engine};

/// The days before and after today a new setting starts with.
pub const DEFAULT_BACK: u16 = 30;
pub const DEFAULT_AHEAD: u16 = 90;
/// The longest window, in days (the engine's `MAX_DAYS`), today among them.
const MAX_DAYS: u16 = 400;
/// The longest name of the file, in characters.
const MAX_FILE: usize = 100;
/// How often the hub looks whether the entries changed, and so the most often it writes the file on its own.
pub const LOOK_EVERY: Duration = Duration::from_secs(60);
/// What an iCalendar file begins with.
const HEAD: &[u8] = b"BEGIN:VCALENDAR";
/// The line by which the engine marks the calendar of the entries (`time_export_ics`): only a file with it is replaced.
const OURS: &[u8] = b"PRODID:-//tasks.nvim//time entries//EN";

/// What is said of an entry besides its time.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Titles {
    /// One word for every entry.
    #[default]
    Busy,
    Full,
}

impl Titles {
    /// The word of the engine and of the command line.
    #[must_use]
    pub fn word(self) -> &'static str {
        match self {
            Self::Busy => "busy",
            Self::Full => "full",
        }
    }
}

/// Where the entries of a vault go.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Target {
    pub folder: PathBuf,
    /// The name of the file, ending in `.ics`.
    pub file: String,
    /// Days before today.
    #[serde(default = "default_back")]
    pub back: u16,
    /// Days after today.
    #[serde(default = "default_ahead")]
    pub ahead: u16,
    #[serde(default)]
    pub titles: Titles,
    /// Write again when an entry changed.
    #[serde(default)]
    pub auto: bool,
}

fn default_back() -> u16 {
    DEFAULT_BACK
}

fn default_ahead() -> u16 {
    DEFAULT_AHEAD
}

/// The targets of the settings, by the folder of the vault.
pub type TargetByVault = BTreeMap<String, Target>;

impl Target {
    #[must_use]
    pub fn path(&self) -> PathBuf {
        self.folder.join(&self.file)
    }

    /// Is this a target the hub may keep?
    ///
    /// # Errors
    ///
    /// What is wrong, one line for the person.
    pub fn valid(&self) -> Result<(), &'static str> {
        if !self.folder.is_absolute() {
            return Err("the folder is a whole path (C:\\... or /...)");
        }
        let plain = |c: char| !c.is_control() && !r#"\/:*?"<>|"#.contains(c);
        if self.file.chars().count() > MAX_FILE
            || !self.file.chars().all(plain)
            || self.file.starts_with(['.', ' '])
            || !self.file.to_ascii_lowercase().ends_with(".ics")
        {
            return Err("the file is a plain name that ends in .ics");
        }
        window(self.back, self.ahead)
    }

    /// The folder is there and not in the vault, whose git would take the file along.
    fn usable(&self, vault: &Path) -> Result<(), String> {
        self.valid()?;
        let folder = self
            .folder
            .canonicalize()
            .ok()
            .filter(|f| f.is_dir())
            .ok_or("the folder is not there")?;
        // a vault that cannot be resolved is compared as it is named
        let vault = vault.canonicalize().unwrap_or_else(|_| vault.to_path_buf());
        if folder.starts_with(vault) {
            return Err("the folder is in the vault: choose one outside of it".to_owned());
        }
        Ok(())
    }
}

/// May a window reach `back` days before today and `ahead` days after it?
///
/// # Errors
///
/// What is wrong, one line for the person.
pub fn window(back: u16, ahead: u16) -> Result<(), &'static str> {
    if u32::from(back) + u32::from(ahead) + 1 > u32::from(MAX_DAYS) {
        return Err("the days before and after today are 399 at most, together");
    }
    Ok(())
}

/// The question to the engine, on the day `today`, for the `(back, ahead)` days around it.
fn question(
    today: jiff::civil::Date,
    (back, ahead): (u16, u16),
    titles: Titles,
) -> Result<Value, String> {
    let shift = |days: i64| {
        today
            .checked_add(jiff::Span::new().days(days))
            .map_err(|_| "the days cannot be counted".to_owned())
    };
    Ok(json!({
        "from": shift(-i64::from(back))?.to_string(),
        "to": shift(i64::from(ahead))?.to_string(),
        "titles": titles.word(),
    }))
}

/// The entries of the days around `today` as the text of a calendar, and what the engine says about it.
///
/// # Errors
///
/// One line for the person.
pub(crate) async fn ask(
    engine: &dyn Engine,
    today: jiff::civil::Date,
    days: (u16, u16),
    titles: Titles,
) -> Result<(String, Value), String> {
    let request = question(today, days, titles)?;
    let reply = engine
        .call(Calls::TimeExportIcs, Some(&request))
        .await
        .map_err(|e| e.to_string())?;
    let mut doc: Value =
        serde_json::from_str(&reply.text).map_err(|_| "the engine answered no document")?;
    match doc["text"].take() {
        Value::String(text) => Ok((text, doc)),
        _ => Err("the engine answered no calendar".to_owned()),
    }
}

/// What one writing did.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Written {
    /// The entries in the file.
    pub count: u64,
    /// Entries without an end, left out.
    pub open: u64,
    /// More entries than the engine writes: only the first are in the file.
    pub truncated: bool,
    /// The file had this very text before and was left alone.
    pub unchanged: bool,
}

/// Ask the engine for the entries and put them into the file of `target`.
///
/// # Errors
///
/// One line for the person; the file from before is as it was.
pub async fn write_now(
    engine: &dyn Engine,
    vault: &Path,
    target: &Target,
) -> Result<Written, String> {
    let (checked, of) = (target.clone(), vault.to_path_buf());
    // the folder first: a stick that is not plugged in costs no question to the engine
    off_thread(move || checked.usable(&of)).await?;
    let (text, doc) = ask(
        engine,
        jiff::Zoned::now().date(),
        (target.back, target.ahead),
        target.titles,
    )
    .await?;
    let path = target.path();
    let unchanged = off_thread(move || replace(&path, &text)).await?;
    Ok(Written {
        count: doc["count"].as_u64().unwrap_or(0),
        open: doc["open"].as_u64().unwrap_or(0),
        truncated: doc["truncated"].as_bool().unwrap_or(false),
        unchanged,
    })
}

async fn off_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|_| "the hub stopped unexpectedly".to_owned())?
}

/// Put `text` at `path`, whole or not at all; `true`: it was there already and nothing was written (a synchronised
/// folder has nothing to send then). Only an empty file and a calendar written here are replaced: whatever else has
/// this name, a calendar of another program too, stays.
fn replace(path: &Path, text: &str) -> Result<bool, String> {
    match std::fs::read(path) {
        Ok(before) if before == text.as_bytes() => return Ok(true),
        Ok(before) if !before.is_empty() && !before.starts_with(HEAD) => {
            return Err("a file that is no calendar has this name: choose another".to_owned());
        }
        Ok(before) if !before.is_empty() && !is_ours(&before) => {
            return Err(
                "a calendar that was not exported here has this name: choose another, or remove that file first"
                    .to_owned(),
            );
        }
        Ok(_) => {}
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("the file from before cannot be read: {e}")),
    }
    swap(path, text)
        .map(|()| false)
        .map_err(|e| format!("the file cannot be written: {e}"))
}

/// Is `file` a calendar of the entries? Its mark is one of the lines of the calendar itself, before the first
/// component in it (an entry that only holds the words is none).
fn is_ours(file: &[u8]) -> bool {
    file.split(|b| *b == b'\n')
        .map(|line| line.strip_suffix(b"\r").unwrap_or(line))
        .skip(1)
        .take_while(|line| !line.starts_with(b"BEGIN:"))
        .any(|line| line == OURS)
}

/// Write `text` beside `path` and rename it there; what fails leaves nothing behind.
fn swap(path: &Path, text: &str) -> std::io::Result<()> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let temp = path.with_file_name(format!(
        ".{name}.{}-{}.part",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    put(&temp, text)
        .and_then(|()| rename(&temp, path))
        .inspect_err(|_| {
            let _ = std::fs::remove_file(&temp);
        })
}

fn put(temp: &Path, text: &str) -> std::io::Result<()> {
    use std::io::Write;
    let mut file = std::fs::File::create_new(temp)?;
    file.write_all(text.as_bytes())?;
    file.sync_all()
}

/// Rename, tried again for a moment: a reader, a virus scanner or the program that synchronises the folder holds the
/// old file for a blink on Windows.
fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut tries = 0;
    loop {
        match std::fs::rename(from, to) {
            Err(e) if tries < 5 && e.kind() == std::io::ErrorKind::PermissionDenied => {
                tries += 1;
                std::thread::sleep(Duration::from_millis(100));
            }
            done => return done,
        }
    }
}

/// The last writing of a vault since the hub started.
#[derive(Debug, Clone)]
struct Last {
    at: jiff::Timestamp,
    done: Result<Written, String>,
}

/// The exports of this device: the settings, and what the last writing did.
pub struct TimeExport {
    dir: PathBuf,
    /// The one writer of the settings file.
    gate: Arc<tokio::sync::Mutex<()>>,
    last: Mutex<HashMap<String, Last>>,
    /// One writing at a time.
    writing: tokio::sync::Mutex<()>,
}

impl TimeExport {
    #[must_use]
    pub fn new(dir: PathBuf, gate: Arc<tokio::sync::Mutex<()>>) -> Self {
        Self {
            dir,
            gate,
            last: Mutex::default(),
            writing: tokio::sync::Mutex::default(),
        }
    }

    /// The target of `vault`; none: nothing is set, or what the settings hold is no target.
    ///
    /// # Errors
    ///
    /// The settings file cannot be read.
    pub fn target(&self, vault: &str) -> Result<Option<Target>, String> {
        let file = crate::config::load_file(&self.dir)
            .map_err(|_| "the settings file cannot be read".to_owned())?;
        Ok(file
            .app
            .time_export
            .get(vault)
            .filter(|t| t.valid().is_ok())
            .cloned())
    }

    /// Keep `target` for `vault` (none: take it out; the file stays where it is). Blocks.
    ///
    /// # Errors
    ///
    /// One line for the person; nothing was kept.
    pub fn set(&self, vault: &str, target: Option<Target>) -> Result<(), String> {
        if let Some(target) = &target {
            target.usable(Path::new(vault))?;
        }
        let _gate = self.gate.blocking_lock();
        let mut file = crate::config::load_file(&self.dir)
            .map_err(|_| "the settings file cannot be read".to_owned())?;
        match target {
            Some(target) => file.app.time_export.insert(vault.to_owned(), target),
            None => file.app.time_export.remove(vault),
        };
        crate::config::save_file(&self.dir, &file)?;
        // what was said of another file is no news of this one
        self.lasts().remove(vault);
        Ok(())
    }

    /// Write the file of `vault` and remember what became of it.
    ///
    /// # Errors
    ///
    /// As [`write_now`].
    pub async fn write(
        &self,
        engine: &dyn Engine,
        vault: &str,
        target: &Target,
    ) -> Result<Written, String> {
        let _one = self.writing.lock().await;
        let done = write_now(engine, Path::new(vault), target).await;
        self.lasts().insert(
            vault.to_owned(),
            Last {
                at: jiff::Timestamp::now(),
                done: done.clone(),
            },
        );
        done
    }

    /// The last writing for the page: `at`, and `error` or what was written.
    #[must_use]
    pub fn last(&self, vault: &str) -> Value {
        self.lasts().get(vault).map_or(Value::Null, |last| {
            json!({
                "at": last.at.to_string(),
                "error": last.done.as_ref().err(),
                "written": last.done.as_ref().ok(),
            })
        })
    }

    fn lasts(&self) -> std::sync::MutexGuard<'_, HashMap<String, Last>> {
        self.last
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Write the file of `vault` again whenever its entries changed (`seen` counts the changes of the day files), the
    /// hour turned or the target is another one, while the target says `auto`: looked at every `every`, so never more
    /// often. What failed is tried again at the next look; a text that is the same is not written.
    pub async fn follow(
        self: Arc<Self>,
        engine: Arc<dyn Engine>,
        vault: String,
        seen: Arc<AtomicU64>,
        every: Duration,
    ) {
        let mut done = None;
        loop {
            tokio::time::sleep(every).await;
            let (this, of) = (Arc::clone(&self), vault.clone());
            let target = tokio::task::spawn_blocking(move || this.target(&of)).await;
            let Ok(Ok(Some(target))) = target else {
                continue;
            };
            if !target.auto {
                done = None;
                continue;
            }
            // read before the writing: a change that comes while it runs is seen at the next look
            // and once an hour in any case, for a vault that cannot be watched
            let now = jiff::Zoned::now();
            let state = (
                seen.load(Ordering::Relaxed),
                (now.date(), now.hour()),
                target.clone(),
            );
            if done.as_ref() != Some(&state)
                && self.write(engine.as_ref(), &vault, &target).await.is_ok()
            {
                done = Some(state);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    const ONE: &str =
        "BEGIN:VCALENDAR\r\nPRODID:-//tasks.nvim//time entries//EN\r\nX-ONE:1\r\nEND:VCALENDAR\r\n";
    const TWO: &str =
        "BEGIN:VCALENDAR\r\nPRODID:-//tasks.nvim//time entries//EN\r\nX-TWO:2\r\nEND:VCALENDAR\r\n";

    fn target(folder: &Path) -> Target {
        serde_json::from_value(json!({ "folder": folder, "file": "work.ics" })).unwrap()
    }

    fn names(dir: &Path) -> Vec<String> {
        std::fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn a_target_begins_with_busy_titles_thirty_days_back_and_ninety_ahead() {
        let dir = Scratch::new("texp-default");
        let t = target(dir.path());
        assert_eq!((t.back, t.ahead, t.auto), (30, 90, false));
        let request = question(jiff::civil::date(2026, 3, 1), (t.back, t.ahead), t.titles).unwrap();
        assert_eq!(
            request,
            json!({ "from": "2026-01-30", "to": "2026-05-30", "titles": "busy" })
        );
    }

    #[test]
    fn a_target_is_a_whole_folder_a_plain_ics_name_and_a_window_the_engine_takes() {
        let dir = Scratch::new("texp-valid");
        let good = target(dir.path());
        assert!(good.valid().is_ok());
        for file in [
            "",
            ".ics",
            "work.txt",
            "../work.ics",
            "a/b.ics",
            "a\\b.ics",
            "a:b.ics",
            "a\n.ics",
        ] {
            let bad = Target {
                file: file.to_owned(),
                ..good.clone()
            };
            assert!(bad.valid().is_err(), "{file:?}");
        }
        let near = Target {
            folder: PathBuf::from("exports"),
            ..good.clone()
        };
        assert!(near.valid().is_err());
        let most = Target {
            back: 199,
            ahead: 200,
            ..good.clone()
        };
        assert!(most.valid().is_ok());
        assert!(Target { ahead: 201, ..most }.valid().is_err());
    }

    #[test]
    fn a_folder_in_the_vault_or_one_that_is_gone_is_refused() {
        let dir = Scratch::new("texp-vault");
        let vault = dir.join("vault");
        let (inside, beside) = (vault.join("ALL"), dir.join("vault-export"));
        std::fs::create_dir_all(&inside).unwrap();
        std::fs::create_dir_all(&beside).unwrap();
        for folder in [&vault, &inside, &beside.join("..").join("vault")] {
            let why = target(folder).usable(&vault).unwrap_err();
            assert!(why.contains("in the vault"), "{why}");
        }
        assert!(target(&beside).usable(&vault).is_ok());
        let why = target(&dir.join("gone")).usable(&vault).unwrap_err();
        assert!(why.contains("not there"), "{why}");
    }

    /// Another program's calendar under this name stays, whatever it holds; an empty file is taken.
    #[test]
    fn a_calendar_of_another_program_is_not_replaced() {
        let dir = Scratch::new("texp-foreign");
        let path = dir.join("work.ics");
        let foreign = [
            "BEGIN:VCALENDAR\r\nPRODID:-//Microsoft Corporation//Outlook 16.0 MIMEDIR//EN\r\nEND:VCALENDAR\r\n",
            "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n",
            "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nPRODID:-//tasks.nvim//time entries//EN\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
        ];
        for other in foreign {
            std::fs::write(&path, other).unwrap();
            let why = replace(&path, ONE).unwrap_err();
            assert!(why.contains("not exported here"), "{why}");
            assert_eq!(std::fs::read_to_string(&path).unwrap(), other);
        }
        // the mark with bare line ends, as an editor may save it
        std::fs::write(&path, ONE.replace("\r\n", "\n")).unwrap();
        assert_eq!(replace(&path, TWO), Ok(false));
        std::fs::write(&path, "").unwrap();
        assert_eq!(replace(&path, ONE), Ok(false));
    }

    #[test]
    fn the_file_is_replaced_whole_and_left_alone_when_nothing_changed() {
        let dir = Scratch::new("texp-replace");
        let path = dir.join("work.ics");
        assert_eq!(replace(&path, ONE), Ok(false));
        assert_eq!(replace(&path, ONE), Ok(true));
        assert_eq!(replace(&path, TWO), Ok(false));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), TWO);
        assert_eq!(names(dir.path()), ["work.ics"], "no temporary file is left");
    }

    #[test]
    fn a_file_that_is_no_calendar_is_not_replaced() {
        let dir = Scratch::new("texp-foreign");
        let path = dir.join("work.ics");
        std::fs::write(&path, "my notes").unwrap();
        assert!(replace(&path, ONE).unwrap_err().contains("no calendar"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "my notes");
    }

    /// The name is taken by a folder: the rename fails after the text was written beside it.
    #[test]
    fn a_rename_that_fails_leaves_no_temporary_file() {
        let dir = Scratch::new("texp-fail");
        std::fs::create_dir(dir.join("work.ics")).unwrap();
        std::fs::write(dir.join("work.ics").join("x"), "x").unwrap();
        assert!(swap(&dir.join("work.ics"), ONE).is_err());
        assert_eq!(names(dir.path()), ["work.ics"]);
    }

    #[test]
    fn the_target_is_kept_per_vault_and_taken_out_again() {
        let dir = Scratch::new("texp-keep");
        let out = dir.join("out");
        std::fs::create_dir_all(&out).unwrap();
        let settings = dir.join("settings");
        let export = TimeExport::new(settings, Arc::default());
        let vault = dir.join("vault").display().to_string();
        assert_eq!(export.target(&vault), Ok(None));
        export.set(&vault, Some(target(&out))).unwrap();
        assert_eq!(export.target(&vault), Ok(Some(target(&out))));
        assert_eq!(export.target("another"), Ok(None));
        export.set(&vault, None).unwrap();
        assert_eq!(export.target(&vault), Ok(None));
    }
}
