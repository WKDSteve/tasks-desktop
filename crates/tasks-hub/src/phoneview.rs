//! What a paired phone sees: every area of the vault, unless the person hid the private ones for that device.
//! `phone_view.json` in the folder of settings. A hub without this (a server) cuts by class as before.
//!
//! A vault of the work (by its folder, its real path or a remote; or one git cannot say that of) is cut by class for
//! every phone until the person opens it, per vault (`tasks-hub phone work-vault on <folder>`).

use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::repo_text;
use crate::repos::status::{Tool, Tools};

const FILE: &str = "phone_view.json";
/// The most devices named.
const MOST: usize = 100;
/// How long what git said about a vault is believed.
const ASKED_FOR: Duration = Duration::from_secs(60);

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct View {
    /// Ids of the devices the private areas and those without a class are hidden from.
    #[serde(default)]
    pub hidden: BTreeSet<String>,
    /// The vaults of the work the person opened for phones, by their real path.
    #[serde(default)]
    pub work_vaults: BTreeSet<String>,
    /// The short report is switched on at the PC: then a phone that sees every area may read it.
    #[serde(default)]
    pub brief: bool,
    /// The person was told once that phones now see every area.
    #[serde(default)]
    pub told: bool,
}

pub struct PhoneView {
    dir: PathBuf,
    writing: Mutex<()>,
    tools: Arc<dyn Tools>,
    asked: Mutex<HashMap<PathBuf, (Instant, bool)>>,
}

/// The one spelling a vault is kept by.
fn key(vault: &Path) -> Option<String> {
    vault
        .canonicalize()
        .ok()
        .map(|real| real.display().to_string())
}

impl PhoneView {
    #[must_use]
    pub fn new(dir: PathBuf, tools: Arc<dyn Tools>) -> Self {
        Self {
            dir,
            writing: Mutex::new(()),
            tools,
            asked: Mutex::new(HashMap::new()),
        }
    }

    /// Whether a phone was ever paired with this hub.
    #[must_use]
    pub fn paired(&self) -> bool {
        self.dir.join("devices.json").is_file()
    }

    /// What is kept; `None` for a file that is there and cannot be read: then every phone is cut by class.
    #[must_use]
    pub fn read(&self) -> Option<View> {
        match std::fs::read_to_string(self.dir.join(FILE)) {
            Ok(text) => serde_json::from_str(&text).ok(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(View::default()),
            Err(_) => None,
        }
    }

    /// Whether the device `id` sees every area of `vault`.
    pub async fn sees_all(&self, id: &str, vault: Option<&Path>) -> bool {
        self.read().is_some_and(|view| !view.hidden.contains(id)) && self.vault_open(vault).await
    }

    /// Whether phones may see every area of `vault`: not one of the work the person has not opened, and not when there
    /// is no vault to say that of.
    pub async fn vault_open(&self, vault: Option<&Path>) -> bool {
        let (Some(vault), Some(view)) = (vault, self.read()) else {
            return false;
        };
        key(vault).is_some_and(|key| view.work_vaults.contains(&key))
            || !self.of_the_work(vault).await
    }

    async fn of_the_work(&self, vault: &Path) -> bool {
        // The folder and where it really lies are looked at every time; git is asked once a while.
        if repo_text::of_work(vault) {
            return true;
        }
        let held = self
            .asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(vault)
            .copied();
        if let Some((at, work)) = held
            && at.elapsed() < ASKED_FOR
        {
            return work;
        }
        for (n, args) in repo_text::WORK_QUESTIONS.into_iter().enumerate() {
            // Ok says that git ran, not that it could answer: only an answer counts, and no other is kept.
            let Ok(said) = self.tools.ask(Tool::Git, args, vault).await else {
                return true;
            };
            match said.code {
                Some(0) if repo_text::names_the_work(&said.stdout) => {
                    self.keep(vault, true);
                    return true;
                }
                Some(0) => {}
                // `config --get-regexp`: there is no remote.
                Some(1) if n == 0 => {}
                _ => return true,
            }
        }
        self.keep(vault, false);
        false
    }

    fn keep(&self, vault: &Path, work: bool) {
        self.asked
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .insert(vault.to_owned(), (Instant::now(), work));
    }

    /// Open a vault of the work for phones, or close it again.
    ///
    /// # Errors
    ///
    /// No such folder, too many vaults, or the file cannot be read or written; then nothing changed.
    pub fn work_vault(&self, vault: &Path, open: bool) -> Result<(), &'static str> {
        let key = key(vault).ok_or("no such folder")?;
        let _one = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        let mut view = self.read().ok_or("the file cannot be read")?;
        if open {
            if view.work_vaults.len() >= MOST {
                return Err("too many vaults");
            }
            view.work_vaults.insert(key);
        } else {
            view.work_vaults.remove(&key);
        }
        self.write(&view)
    }

    fn write(&self, view: &View) -> Result<(), &'static str> {
        let text = serde_json::to_string(view).map_err(|_| "cannot be written")?;
        appkit_core::fs::replace(&self.dir.join(FILE), text).map_err(|_| "cannot be written")
    }

    /// Hide the private areas from a device or show them again (`hide`), or note that the person was told.
    ///
    /// # Errors
    ///
    /// Too many devices, or the file cannot be read or written; then nothing changed.
    pub fn change(
        &self,
        hide: Option<(&str, bool)>,
        told: bool,
        brief: Option<bool>,
    ) -> Result<View, &'static str> {
        let _one = self.writing.lock().unwrap_or_else(PoisonError::into_inner);
        let mut view = self.read().ok_or("the file cannot be read")?;
        match hide {
            Some((id, true)) => {
                if id.len() > 100 || view.hidden.len() >= MOST {
                    return Err("too many devices");
                }
                view.hidden.insert(id.to_owned());
            }
            Some((id, false)) => {
                view.hidden.remove(id);
            }
            None => {}
        }
        view.told |= told;
        view.brief = brief.unwrap_or(view.brief);
        self.write(&view)?;
        Ok(view)
    }
}

#[cfg(test)]
mod tests {
    use appkit_hub::BoxFuture;

    use super::*;
    use crate::repos::status::{Said, Silent};

    /// Git by the folder asked about: `remote-*` has a remote of the work, `mute-*` cannot be run, `noremote-*` has no
    /// remote, `broken<n>-*` and `killed<n>-*` fail at question `n`.
    struct Git;

    impl Tools for Git {
        fn ask<'a>(
            &'a self,
            _tool: Tool,
            args: &'a [&'a str],
            cwd: &'a Path,
        ) -> BoxFuture<'a, Result<Said, Silent>> {
            let name = cwd.file_name().unwrap().to_string_lossy().into_owned();
            let question = if args[0] == "config" { '1' } else { '2' };
            let fails = |how: &str| name.starts_with(&format!("{how}{question}"));
            let code = if fails("broken") {
                Some(128)
            } else if fails("killed") {
                None
            } else if name.starts_with("noremote") && question == '1' {
                Some(1)
            } else {
                Some(0)
            };
            Box::pin(async move {
                if name.starts_with("mute") {
                    return Err(Silent::Failed);
                }
                let stdout = if name.starts_with("remote") {
                    "remote.origin.url https://example.invalid/me/Tricentis-vault.git"
                } else {
                    ""
                };
                Ok(Said {
                    code,
                    stdout: stdout.to_owned(),
                    stderr: String::new(),
                })
            })
        }
    }

    #[tokio::test]
    async fn a_vault_of_the_work_stays_cut_until_it_is_opened_also_after_the_vault_changes() {
        let dir = std::env::temp_dir().join(format!("phoneview-{}", std::process::id()));
        let at = |name: &str| dir.join(name);
        let unanswered = ["broken1", "broken2", "killed1", "killed2", "mute"];
        for name in [
            "notes",
            "noremote",
            "tricentis-vault",
            "WKDBook-Tricentis",
            "remote-renamed",
        ]
        .into_iter()
        .chain(unanswered)
        {
            std::fs::create_dir_all(at(name)).unwrap();
        }
        let view = PhoneView::new(dir.clone(), Arc::new(Git));
        // The same phone, one vault after the other, as the PC changes its vault.
        let sees = async |name: &str| view.sees_all("phone", Some(&at(name))).await;
        assert!(sees("notes").await);
        assert!(sees("noremote").await);
        for name in ["tricentis-vault", "WKDBook-Tricentis", "remote-renamed"]
            .into_iter()
            .chain(unanswered)
        {
            assert!(!sees(name).await, "{name}");
        }
        // What git could not answer is asked again next time.
        for name in unanswered {
            assert!(
                !view.asked.lock().unwrap().contains_key(&at(name)),
                "{name}"
            );
        }
        assert!(sees("notes").await);
        assert!(!view.sees_all("phone", None).await);

        view.work_vault(&at("tricentis-vault"), true).unwrap();
        assert!(sees("tricentis-vault").await);
        assert!(!sees("WKDBook-Tricentis").await, "one vault at a time");
        view.change(Some(("phone", true)), false, None).unwrap();
        assert!(!sees("tricentis-vault").await, "hidden from this phone");
        view.change(Some(("phone", false)), false, None).unwrap();
        view.work_vault(&at("tricentis-vault"), false).unwrap();
        assert!(!sees("tricentis-vault").await);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
