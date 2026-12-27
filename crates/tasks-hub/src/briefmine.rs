//! The addresses a person said are theirs too, for the short report: `brief_authors.json` in the folder of settings of
//! the hub. For the page of the PC only; no phone and no export is told them.

use std::path::PathBuf;
use std::sync::Mutex;

const FILE: &str = "brief_authors.json";
/// The most addresses kept, and the longest one.
const MOST: usize = 20;
const LONGEST: usize = 200;

pub struct Mine {
    dir: PathBuf,
    writing: Mutex<()>,
}

impl Mine {
    #[must_use]
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            writing: Mutex::new(()),
        }
    }

    /// The addresses, in lower case; none when the file is missing or not such a list.
    #[must_use]
    pub fn list(&self) -> Vec<String> {
        std::fs::read_to_string(self.dir.join(FILE))
            .ok()
            .and_then(|text| serde_json::from_str::<Vec<String>>(&text).ok())
            .unwrap_or_default()
    }

    /// Say that `address` is the person's, or no longer; the list as it is then.
    ///
    /// # Errors
    ///
    /// Not an address, too many of them, or the file cannot be written.
    pub fn set(&self, address: &str, mine: bool) -> Result<Vec<String>, &'static str> {
        let address = address.to_lowercase();
        if address.len() > LONGEST
            || !address.contains('@')
            || address
                .chars()
                .any(|c| c.is_control() || c == '<' || c == '>')
        {
            return Err("not an address");
        }
        let _one = self
            .writing
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let mut list = self.list();
        list.retain(|one| *one != address);
        if mine {
            if list.len() >= MOST {
                return Err("too many addresses");
            }
            list.push(address);
        }
        let text = serde_json::to_string(&list).map_err(|_| "cannot be written")?;
        std::fs::write(self.dir.join(FILE), text).map_err(|_| "cannot be written")?;
        Ok(list)
    }
}
