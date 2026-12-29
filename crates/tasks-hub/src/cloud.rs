//! The folders sync services keep on this device (OneDrive, Dropbox, Google Drive, ...), and the files in them a task
//! names (`cloud_refs`: `<service>:<path>`, written and checked by the engine).
//!
//! No service is asked and no token exists: a service is a folder its own program keeps here. Where that folder is
//! differs from device to device, so it is found here ([`Cloud::roots`]) or entered by the person (`cloud` of
//! `config.json`), and never written into the vault. A reference to a service this device has not is `no_service`, a
//! state like any other.
//!
//! A file a service holds only online is told by its attributes and never read: reading it would download it. No
//! symbolic link below a root is followed, so a reference does not lead out of the folder of its service.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::{Deserialize, Serialize};

use crate::config::{self, Env};

/// The most services the settings name.
pub const MAX_ROOTS: usize = 16;
/// The largest file taken as a copy when the settings name no limit, in MiB, and the largest limit they may name.
pub const DEFAULT_COPY_MB: u64 = 5;
pub const MAX_COPY_MB: u64 = 200;
/// The most entries of one folder that are listed.
pub const MAX_ENTRIES: usize = 1000;
/// The longest reference, in bytes (the engine's limit).
const MAX_REF: usize = 500;

/// `cloud` of `config.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CloudSettings {
    /// The folder of a service on this device, by its name; before the one found.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub roots: BTreeMap<String, PathBuf>,
    /// The largest file taken as a copy, in MiB; none: [`DEFAULT_COPY_MB`].
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub copy_max_mb: Option<u64>,
}

/// The folder of a service on this device.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Root {
    pub service: String,
    pub path: PathBuf,
    /// Entered by the person, not found.
    pub own: bool,
}

/// What a reference leads to on this device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    File,
    Folder,
    /// A file whose content is only online: its name is here, reading it would download it.
    OnlineOnly,
    /// The folder of the service is here, the file is not (moved, deleted, or not synced to this device).
    Missing,
    /// This device has no folder of the service.
    NoService,
}

/// An entry of a folder.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Entry {
    pub name: String,
    pub state: State,
    /// The size of a file, in bytes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
}

/// Is `name` the name of a service: a lower-case letter, then letters, digits and `-`, 2 to 32 in all (the engine's
/// rule; one letter would be a drive).
#[must_use]
pub fn valid_service(name: &str) -> bool {
    (2..=32).contains(&name.len())
        && name.starts_with(|c: char| c.is_ascii_lowercase())
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// Is `name` one name of a path every system can hold (the engine's rule).
fn valid_name(name: &str) -> bool {
    let device = name.split('.').next().unwrap_or("").trim_end();
    let device = device.to_ascii_lowercase();
    let numbered = ["com", "lpt"].iter().any(|d| {
        device
            .strip_prefix(d)
            .is_some_and(|n| n.len() == 1 && matches!(n.as_bytes()[0], b'1'..=b'9'))
    });
    !name.is_empty()
        && name != "."
        && name != ".."
        && !name.ends_with(['.', ' '])
        && !numbered
        && !matches!(device.as_str(), "con" | "prn" | "aux" | "nul")
        && !name
            .chars()
            .any(|c| c.is_control() || "/\\:<>\"|?*".contains(c))
}

/// Is `path` a path below the folder of a service: names with `/` between them; the empty one is the folder itself.
#[must_use]
pub fn valid_path(path: &str) -> bool {
    path.len() <= MAX_REF && (path.is_empty() || path.split('/').all(valid_name))
}

/// The service and the path of a reference; `None`: not one.
#[must_use]
pub fn parts_of(reference: &str) -> Option<(&str, &str)> {
    let (service, path) = reference.split_once(':')?;
    (reference.len() <= MAX_REF && valid_service(service) && !path.is_empty() && valid_path(path))
        .then_some((service, path))
}

/// Is the content of this file only online? Its attributes say so; the file is not opened.
#[must_use]
fn online_only(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt as _;
        recalls(meta.file_attributes())
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt as _;
        // SF_DATALESS
        meta.st_flags() & 0x4000_0000 != 0
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = meta;
        false
    }
}

/// `OFFLINE`, `RECALL_ON_OPEN` or `RECALL_ON_DATA_ACCESS`: reading the file fetches it.
#[cfg(any(windows, test))]
fn recalls(attributes: u32) -> bool {
    attributes & (0x1000 | 0x4_0000 | 0x40_0000) != 0
}

fn state_of(meta: &std::fs::Metadata) -> State {
    if meta.is_dir() {
        State::Folder
    } else if online_only(meta) {
        State::OnlineOnly
    } else {
        State::File
    }
}

/// The file or folder `path` names below `root`, and what it is. No symbolic link (nor junction) on the way is followed:
/// what lies behind one is as good as missing.
fn find(root: &Path, path: &str) -> Option<(PathBuf, std::fs::Metadata)> {
    let mut at = root.to_path_buf();
    // The root itself may be a link: the person or the service put it there.
    let mut meta = std::fs::metadata(&at)
        .ok()
        .filter(std::fs::Metadata::is_dir)?;
    for name in path.split('/').filter(|n| !n.is_empty()) {
        at.push(name);
        meta = std::fs::symlink_metadata(&at).ok()?;
        if meta.file_type().is_symlink() || !(meta.is_dir() || meta.is_file()) {
            return None;
        }
    }
    Some((at, meta))
}

/// Where the services put their folders: the variables OneDrive sets, the usual names in the home folder, the folder
/// macOS keeps for them, and the drive of Google Drive.
fn candidates(env: &Env, drives: &[PathBuf]) -> Vec<(&'static str, PathBuf)> {
    let mut out = Vec::new();
    for var in ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"] {
        if let Some(dir) = env.get(var) {
            out.push(("onedrive", PathBuf::from(dir)));
        }
    }
    if let Some(home) = env.get("USERPROFILE").or_else(|| env.get("HOME")) {
        let home = Path::new(home);
        for (service, name) in [
            ("onedrive", "OneDrive"),
            ("dropbox", "Dropbox"),
            ("google-drive", "Google Drive"),
            ("nextcloud", "Nextcloud"),
            ("icloud", "iCloudDrive"),
        ] {
            out.push((service, home.join(name)));
        }
        let mut kept: Vec<_> = std::fs::read_dir(home.join("Library/CloudStorage"))
            .map(|entries| entries.flatten().map(|e| e.path()).collect())
            .unwrap_or_default();
        kept.sort();
        for dir in kept {
            let name = dir.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if name.starts_with("OneDrive") {
                out.push(("onedrive", dir));
            } else if name.starts_with("Dropbox") {
                out.push(("dropbox", dir));
            } else if name.starts_with("GoogleDrive") {
                out.push(("google-drive", dir.join("My Drive")));
                out.push(("google-drive", dir.join("Meine Ablage")));
            }
        }
    }
    for drive in drives {
        out.push(("google-drive", drive.join("My Drive")));
        out.push(("google-drive", drive.join("Meine Ablage")));
    }
    out
}

/// Why a file is not given as a copy.
#[derive(Debug, PartialEq, Eq)]
pub enum CopyError {
    NotThere,
    OnlineOnly,
    TooLarge,
    Failed,
}

/// One change of the settings.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Change {
    /// The folder of a service is this one.
    Root(String, PathBuf),
    /// No folder is entered for this service any more (one that is found counts again).
    Remove(String),
    CopyMax(u64),
}

/// The folders of the services on this device: the settings and what is found.
pub struct Cloud {
    dir: PathBuf,
    env: Env,
    drives: Vec<PathBuf>,
    gate: Option<Arc<tokio::sync::Mutex<()>>>,
}

impl Cloud {
    /// `dir`: the folder of `config.json`.
    #[must_use]
    pub fn new(dir: PathBuf, env: Env) -> Self {
        // The letter Google Drive takes when the person chose none.
        let drives = if cfg!(windows) {
            vec![PathBuf::from("G:/")]
        } else {
            Vec::new()
        };
        Self {
            dir,
            env,
            drives,
            gate: None,
        }
    }

    /// The folders of this machine; in a browser test those below `TASKS_DESKTOP_CLOUD_HOME`, so that no test reads what
    /// the person of the machine keeps in theirs.
    #[must_use]
    pub fn of_machine(dir: PathBuf, env: &Env) -> Self {
        match env.get("TASKS_DESKTOP_CLOUD_HOME") {
            Some(home) => {
                let home = home.to_string_lossy().into_owned();
                Self::new(dir, Env::from_pairs([("USERPROFILE", home)])).with_drives(Vec::new())
            }
            None => Self::new(dir, env.clone()),
        }
    }

    /// The drives Google Drive is looked for on, instead of its usual one.
    #[must_use]
    pub fn with_drives(mut self, drives: Vec<PathBuf>) -> Self {
        self.drives = drives;
        self
    }

    /// Change the settings only through `gate`, as every writer of the file.
    #[must_use]
    pub fn with_gate(mut self, gate: Arc<tokio::sync::Mutex<()>>) -> Self {
        self.gate = Some(gate);
        self
    }

    /// # Errors
    ///
    /// The settings cannot be read.
    pub fn settings(&self) -> Result<CloudSettings, String> {
        config::load_file(&self.dir)
            .map(|file| file.app.cloud.unwrap_or_default())
            .map_err(|_| "the settings file cannot be read".to_owned())
    }

    /// Make one change. A folder must be there and local ([`crate::app::checked_folder`]).
    ///
    /// # Errors
    ///
    /// Why nothing was changed.
    pub fn change(&self, change: Change) -> Result<(), String> {
        let _one = self.gate.as_ref().map(|gate| gate.blocking_lock());
        let mut file = config::load_file(&self.dir)
            .map_err(|_| "the settings file cannot be read".to_owned())?;
        let mut now = file.app.cloud.take().unwrap_or_default();
        match change {
            Change::Root(service, folder) => {
                let folder = crate::app::checked_folder(folder.to_str().unwrap_or_default())?;
                now.roots.insert(service, folder);
                if now.roots.len() > MAX_ROOTS {
                    return Err("too many services".to_owned());
                }
            }
            Change::Remove(service) => {
                now.roots.remove(&service);
            }
            Change::CopyMax(mb) => now.copy_max_mb = (mb != DEFAULT_COPY_MB).then_some(mb),
        }
        // The default is no key at all: the file says only what the person asked for.
        file.app.cloud = (now != CloudSettings::default()).then_some(now);
        config::save_file(&self.dir, &file)
    }

    /// The folder of each service on this device, by name: the one entered, else the first one found. Looks at the disk.
    #[must_use]
    pub fn roots(&self, settings: &CloudSettings) -> Vec<Root> {
        let mut out: BTreeMap<String, Root> = settings
            .roots
            .iter()
            .map(|(service, path)| {
                let root = Root {
                    service: service.clone(),
                    path: path.clone(),
                    own: true,
                };
                (service.clone(), root)
            })
            .collect();
        for (service, path) in candidates(&self.env, &self.drives) {
            if out.contains_key(service) {
                continue;
            }
            // A variable may name a share: it is not looked at, as no folder of the page is.
            let text = path.to_str().unwrap_or_default();
            if let Ok(path) = crate::app::checked_folder(text) {
                let service = service.to_owned();
                out.insert(
                    service.clone(),
                    Root {
                        service,
                        path,
                        own: false,
                    },
                );
            }
        }
        out.into_values().collect()
    }

    fn root_of(&self, service: &str) -> Result<Option<PathBuf>, String> {
        let settings = self.settings()?;
        Ok(self
            .roots(&settings)
            .into_iter()
            .find(|root| root.service == service)
            .map(|root| root.path))
    }

    /// What `references` lead to here, in their order; one that is no reference is `Missing`.
    ///
    /// # Errors
    ///
    /// The settings cannot be read.
    pub fn resolve(&self, references: &[String]) -> Result<Vec<Entry>, String> {
        let roots = self.roots(&self.settings()?);
        Ok(references
            .iter()
            .map(|reference| {
                let found = parts_of(reference).map(|(service, path)| {
                    roots
                        .iter()
                        // An entered folder whose drive is away is a service this device does not reach now.
                        .find(|root| root.service == service && root.path.is_dir())
                        .map(|root| find(&root.path, path))
                });
                let (state, size) = match found {
                    None | Some(Some(None)) => (State::Missing, None),
                    Some(None) => (State::NoService, None),
                    Some(Some(Some((_, meta)))) => {
                        (state_of(&meta), meta.is_file().then_some(meta.len()))
                    }
                };
                Entry {
                    name: reference.clone(),
                    state,
                    size,
                }
            })
            .collect())
    }

    /// The entries of the folder `path` of `service`, folders first, each by name; true: there are more. `Ok(None)`: no
    /// such folder. Left out: links, and names a reference cannot hold.
    ///
    /// # Errors
    ///
    /// The settings or the folder cannot be read.
    pub fn list(&self, service: &str, path: &str) -> Result<Option<(Vec<Entry>, bool)>, String> {
        let Some(root) = self.root_of(service)? else {
            return Ok(None);
        };
        let Some((dir, meta)) = find(&root, path) else {
            return Ok(None);
        };
        if !meta.is_dir() {
            return Ok(None);
        }
        let read = std::fs::read_dir(dir).map_err(|_| "the folder cannot be read".to_owned())?;
        let mut entries: Vec<Entry> = read
            .flatten()
            .filter_map(|entry| {
                let name = entry
                    .file_name()
                    .to_str()
                    .filter(|n| valid_name(n))?
                    .to_owned();
                // The metadata of the entry itself, never of what a link leads to.
                let meta = entry.metadata().ok()?;
                (meta.is_dir() || meta.is_file()).then(|| Entry {
                    name,
                    state: state_of(&meta),
                    size: meta.is_file().then_some(meta.len()),
                })
            })
            .collect();
        entries.sort_by_cached_key(|e| (e.state != State::Folder, e.name.to_lowercase()));
        let more = entries.len() > MAX_ENTRIES;
        entries.truncate(MAX_ENTRIES);
        Ok(Some((entries, more)))
    }

    /// The folder to show for `reference`: the folder it names, or the one its file lies in. `None`: not here.
    ///
    /// # Errors
    ///
    /// The settings cannot be read.
    pub fn folder_of(&self, reference: &str) -> Result<Option<PathBuf>, String> {
        let Some((service, path)) = parts_of(reference) else {
            return Ok(None);
        };
        let Some(root) = self.root_of(service)? else {
            return Ok(None);
        };
        Ok(find(&root, path).and_then(|(at, meta)| {
            if meta.is_dir() {
                Some(at)
            } else {
                at.parent().map(Path::to_path_buf)
            }
        }))
    }

    /// The bytes of the file `reference` names, for a copy: at most the limit of the settings, and never one whose
    /// content is only online.
    ///
    /// # Errors
    ///
    /// Why it is not given.
    pub fn read(&self, reference: &str) -> Result<Vec<u8>, CopyError> {
        use std::io::Read as _;
        let settings = self.settings().map_err(|_| CopyError::Failed)?;
        let (service, path) = parts_of(reference).ok_or(CopyError::NotThere)?;
        let root = self
            .root_of(service)
            .map_err(|_| CopyError::Failed)?
            .ok_or(CopyError::NotThere)?;
        let (at, meta) = find(&root, path).ok_or(CopyError::NotThere)?;
        match state_of(&meta) {
            State::File => {}
            State::OnlineOnly => return Err(CopyError::OnlineOnly),
            _ => return Err(CopyError::NotThere),
        }
        let max = copy_max(&settings) * 1024 * 1024;
        if meta.len() > max {
            return Err(CopyError::TooLarge);
        }
        let file = std::fs::File::open(at).map_err(|_| CopyError::Failed)?;
        let mut bytes = Vec::new();
        // One that grows meanwhile stops at the limit too.
        file.take(max + 1)
            .read_to_end(&mut bytes)
            .map_err(|_| CopyError::Failed)?;
        if bytes.len() as u64 > max {
            return Err(CopyError::TooLarge);
        }
        Ok(bytes)
    }
}

/// The largest file taken as a copy, in MiB.
#[must_use]
pub fn copy_max(settings: &CloudSettings) -> u64 {
    settings
        .copy_max_mb
        .unwrap_or(DEFAULT_COPY_MB)
        .clamp(1, MAX_COPY_MB)
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    /// A home folder with a Dropbox, and the cloud of a device that has it.
    fn device(name: &str) -> (Scratch, Cloud) {
        let dir = Scratch::new(name);
        std::fs::create_dir_all(dir.join("home/Dropbox/Pläne")).unwrap();
        std::fs::create_dir_all(dir.join("config")).unwrap();
        std::fs::write(dir.join("home/Dropbox/Pläne/a.pdf"), "abc").unwrap();
        let cloud = Cloud::new(dir.join("config"), env_of(&dir.join("home"))).with_drives(vec![]);
        (dir, cloud)
    }

    fn env_of(home: &Path) -> Env {
        Env::from_pairs([("USERPROFILE", home.to_string_lossy().into_owned())])
    }

    fn states(cloud: &Cloud, refs: &[&str]) -> Vec<State> {
        let refs: Vec<String> = refs.iter().map(|r| (*r).to_owned()).collect();
        let found = cloud.resolve(&refs).unwrap();
        found.into_iter().map(|e| e.state).collect()
    }

    #[test]
    fn a_reference_names_a_service_and_a_path_every_system_can_hold() {
        assert_eq!(
            parts_of("google-drive:Pläne/a b.pdf"),
            Some(("google-drive", "Pläne/a b.pdf"))
        );
        for bad in [
            "dropbox",
            "dropbox:",
            "d:x",
            "Dropbox:x",
            "dropbox:/x",
            "dropbox:../x",
            "dropbox:a/../b",
            "dropbox:a//b",
            "dropbox:a\\b",
            "dropbox:a:b",
            "dropbox:nul.txt",
            "dropbox:x/COM1",
            "dropbox:a. ",
            "dropbox:a\n",
        ] {
            assert_eq!(parts_of(bad), None, "{bad:?}");
        }
        assert_eq!(parts_of(&format!("dropbox:{}", "x".repeat(500))), None);
    }

    #[test]
    fn the_folder_of_a_service_is_found_and_an_entered_one_goes_before_it() {
        let (dir, cloud) = device("cloud-roots");
        std::fs::create_dir_all(dir.join("g/Meine Ablage")).unwrap();
        std::fs::create_dir_all(dir.join("one")).unwrap();
        std::fs::create_dir_all(dir.join("own")).unwrap();
        let env = Env::from_pairs([
            (
                "USERPROFILE",
                dir.join("home").to_string_lossy().into_owned(),
            ),
            ("OneDrive", dir.join("one").to_string_lossy().into_owned()),
        ]);
        let found = Cloud::new(dir.join("config"), env).with_drives(vec![dir.join("g")]);
        let names = |cloud: &Cloud| -> Vec<(String, bool)> {
            let roots = cloud.roots(&cloud.settings().unwrap());
            roots.into_iter().map(|r| (r.service, r.own)).collect()
        };
        assert_eq!(
            names(&found),
            [
                ("dropbox".to_owned(), false),
                ("google-drive".to_owned(), false),
                ("onedrive".to_owned(), false)
            ]
        );
        assert_eq!(names(&cloud), [("dropbox".to_owned(), false)]);

        let own = dir.join("own");
        let entered =
            |service: &str, folder: PathBuf| cloud.change(Change::Root(service.to_owned(), folder));
        entered("dropbox", own.clone()).unwrap();
        assert_eq!(names(&cloud), [("dropbox".to_owned(), true)]);
        assert_eq!(states(&cloud, &["dropbox:Pläne/a.pdf"]), [State::Missing]);
        // Its drive is away: another change keeps it, and the service is not reached.
        std::fs::remove_dir(&own).unwrap();
        cloud.change(Change::CopyMax(7)).unwrap();
        assert_eq!(states(&cloud, &["dropbox:Pläne/a.pdf"]), [State::NoService]);
        // A folder that is not there is refused, and nothing changes.
        assert!(entered("nextcloud", dir.join("no")).is_err());
        assert_eq!(names(&cloud), [("dropbox".to_owned(), true)]);
        assert_eq!(copy_max(&cloud.settings().unwrap()), 7);
        // Taken away, the one that is found counts again; the defaults are no key at all.
        cloud.change(Change::Remove("dropbox".to_owned())).unwrap();
        cloud.change(Change::CopyMax(DEFAULT_COPY_MB)).unwrap();
        assert_eq!(states(&cloud, &["dropbox:Pläne/a.pdf"]), [State::File]);
        let text = std::fs::read_to_string(dir.join("config/config.json")).unwrap();
        assert!(!text.contains("cloud"), "{text}");
    }

    #[test]
    fn a_reference_is_a_file_a_folder_missing_or_of_no_service() {
        let (_dir, cloud) = device("cloud-states");
        assert_eq!(
            states(
                &cloud,
                &[
                    "dropbox:Pläne/a.pdf",
                    "dropbox:Pläne",
                    "dropbox:b.pdf",
                    "onedrive:a.pdf",
                    "dropbox:../x",
                    "dropbox:Pläne/a.pdf/b"
                ]
            ),
            [
                State::File,
                State::Folder,
                State::Missing,
                State::NoService,
                State::Missing,
                State::Missing
            ]
        );
    }

    #[test]
    fn a_folder_is_listed_folders_first() {
        let (dir, cloud) = device("cloud-list");
        for name in ["B.txt", "a.txt"] {
            std::fs::write(dir.join("home/Dropbox").join(name), "x").unwrap();
        }
        std::fs::create_dir(dir.join("home/Dropbox/z")).unwrap();
        let (entries, more) = cloud.list("dropbox", "").unwrap().unwrap();
        let names: Vec<_> = entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["Pläne", "z", "a.txt", "B.txt"]);
        assert_eq!((entries[0].size, entries[2].size), (None, Some(1)));
        assert!(!more);
        assert_eq!(cloud.list("dropbox", "a.txt").unwrap(), None, "a file");
        assert_eq!(cloud.list("onedrive", "").unwrap(), None);
    }

    #[test]
    fn a_copy_is_a_file_that_is_here_up_to_the_limit() {
        let (dir, cloud) = device("cloud-copy");
        assert_eq!(cloud.read("dropbox:Pläne/a.pdf").unwrap(), b"abc");
        assert_eq!(cloud.read("dropbox:Pläne"), Err(CopyError::NotThere));
        assert_eq!(cloud.read("dropbox:no"), Err(CopyError::NotThere));
        let max = usize::try_from(DEFAULT_COPY_MB).unwrap() * 1024 * 1024;
        let big = dir.join("home/Dropbox/big.zip");
        std::fs::write(&big, vec![0u8; max]).unwrap();
        assert_eq!(cloud.read("dropbox:big.zip").unwrap().len(), max);
        std::fs::write(&big, vec![0u8; max + 1]).unwrap();
        assert_eq!(cloud.read("dropbox:big.zip"), Err(CopyError::TooLarge));
        cloud.change(Change::CopyMax(6)).unwrap();
        assert_eq!(cloud.read("dropbox:big.zip").unwrap().len(), max + 1);
    }

    #[test]
    fn the_attributes_of_a_placeholder_say_that_reading_it_downloads_it() {
        for attributes in [0x1000, 0x4_0000, 0x40_0000, 0x40_0020] {
            assert!(recalls(attributes), "{attributes:#x}");
        }
        // Plain, archive, a reparse point, pinned: the content is here.
        for attributes in [0x80, 0x20, 0x420, 0x8_0020] {
            assert!(!recalls(attributes), "{attributes:#x}");
        }
    }

    /// A file with the attribute a service gives a placeholder: named and listed, and never read.
    #[cfg(windows)]
    #[test]
    fn a_file_that_is_only_online_is_not_read() {
        let (dir, cloud) = device("cloud-online");
        use std::os::windows::fs::OpenOptionsExt as _;
        let file = dir.join("home/Dropbox/Pläne/b.pdf");
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .attributes(0x1000)
            .open(file)
            .unwrap();
        assert_eq!(
            states(&cloud, &["dropbox:Pläne/b.pdf"]),
            [State::OnlineOnly]
        );
        let (entries, _) = cloud.list("dropbox", "Pläne").unwrap().unwrap();
        assert_eq!(entries[1].state, State::OnlineOnly);
        assert_eq!(
            cloud.read("dropbox:Pläne/b.pdf"),
            Err(CopyError::OnlineOnly)
        );
        let shown = cloud.folder_of("dropbox:Pläne/b.pdf").unwrap();
        assert_eq!(shown, Some(dir.join("home/Dropbox").join("Pläne")));
    }

    #[cfg(unix)]
    #[test]
    fn no_link_below_the_folder_is_followed() {
        let (dir, cloud) = device("cloud-link");
        std::fs::create_dir(dir.join("secret")).unwrap();
        std::fs::write(dir.join("secret/x"), "x").unwrap();
        std::os::unix::fs::symlink(dir.join("secret"), dir.join("home/Dropbox/out")).unwrap();
        assert_eq!(
            states(&cloud, &["dropbox:out", "dropbox:out/x"]),
            [State::Missing, State::Missing]
        );
        assert_eq!(cloud.read("dropbox:out/x"), Err(CopyError::NotThere));
        let (entries, _) = cloud.list("dropbox", "").unwrap().unwrap();
        assert!(entries.iter().all(|e| e.name != "out"));
    }
}
