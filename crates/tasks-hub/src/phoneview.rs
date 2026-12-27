//! What a paired phone sees: every area of the vault, unless the person hid the private ones for that device.
//! `phone_view.json` in the folder of settings. A hub without this (a server) cuts by class as before.

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

const FILE: &str = "phone_view.json";
/// The most devices named.
const MOST: usize = 100;

#[derive(Debug, Default, Deserialize, Serialize)]
pub struct View {
    /// Ids of the devices the private areas and those without a class are hidden from.
    #[serde(default)]
    pub hidden: BTreeSet<String>,
    /// The person was told once that phones now see every area.
    #[serde(default)]
    pub told: bool,
}

pub struct PhoneView {
    dir: PathBuf,
    writing: Mutex<()>,
}

impl PhoneView {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            writing: Mutex::new(()),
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

    /// Whether the device `id` sees every area.
    #[must_use]
    pub fn sees_all(&self, id: &str) -> bool {
        self.read().is_some_and(|view| !view.hidden.contains(id))
    }

    /// Hide the private areas from a device or show them again (`hide`), or note that the person was told.
    ///
    /// # Errors
    ///
    /// Too many devices, or the file cannot be read or written; then nothing changed.
    pub fn change(&self, hide: Option<(&str, bool)>, told: bool) -> Result<View, &'static str> {
        let _one = self
            .writing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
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
        let text = serde_json::to_string(&view).map_err(|_| "cannot be written")?;
        std::fs::write(self.dir.join(FILE), text).map_err(|_| "cannot be written")?;
        Ok(view)
    }
}
