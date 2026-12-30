//! The settings of the hub: the keys every app has come from `appkit-hub`, the two keys of the tasks
//! engine are [`TasksSettings`].

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub use appkit_hub::config::{
    valid_vault_name, AppSettings, ConfigError, Resolved, Source, VaultEntry, MAIN_VAULT,
    MAX_VAULTS,
};
pub use appkit_hub::env::Env;

/// The keys of `config.json` that only the tasks engine has.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct TasksSettings {
    /// A checkout of lib.nvim.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lib_dir: Option<PathBuf>,
    /// `true`: the page opens in the browser even when the shell (`tasks-app`) is installed beside the hub (the way back,
    /// `crate::shell`); the login then starts no tray either. Without it (the default) an installed shell opens the page in its
    /// window.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub page_in_browser: bool,
    /// The global hotkey of the shell (`tasks-app`) that opens the quick-capture window, written as the
    /// `global-shortcut` plugin spells an accelerator (`Ctrl+Alt+T`, `CmdOrCtrl+Shift+N`). None: the shell's own
    /// default (`tasks-app` `hotkey::DEFAULT_SHORTCUT`). The hub only carries the string; the shell parses it and falls
    /// back to the default when it cannot. Read when the shell starts; set by hand in the file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcut: Option<String>,
    /// Folders that are areas although they have no `ROADMAP/` or `Backlog/`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub extra_areas: Vec<String>,
    /// The folders `attach` takes the newest screenshot from (`from: latest`); none: only the clipboard is read. The
    /// engine of the hub runs without the person's configuration, so it gets these instead of the folders of the
    /// system.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub attach_dirs: Vec<PathBuf>,
    /// The largest file one upload takes, in MiB; none: 2048 (2 GiB, `server::DEFAULT_UPLOAD_MAX_BYTES`). Read when the
    /// hub starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub upload_max_mb: Option<u64>,
    /// The Web Push reminders of a day for the paired phones.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reminders: Option<RemindersSettings>,
    /// The notices of meetings and of reminders at a time of day (`crate::schedule`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub meetings: Option<MeetingsSettings>,
    /// The variables of the hub's environment the engine gets besides the fixed ones (appkit `Env::pass`): names only,
    /// the values stay the environment's. None: [`DEFAULT_ENGINE_VARS`]; an empty list: none at all. Changed in the
    /// page (Options, "Engine variables").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine_vars: Option<Vec<String>>,
    /// The mail account of the hub (`crate::smtp`): host, port, TLS, user and sender. Never a password: that is in the
    /// keyring of the system, and a `password` key here is refused like any unknown one. Changed in the page (Options,
    /// "Mail account").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mail: Option<crate::smtp::AccountSettings>,
    /// The folders whose PDFs a link of a learning point may open, and the viewer (`crate::reading`). None: no folder,
    /// so nothing opens. Changed in the page (Options, "Reading places").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reading: Option<crate::reading::ReadingSettings>,
    /// The folders of sync services on this device and the largest file taken from one as a copy (`crate::cloud`). None:
    /// the folders that are found. Changed in the page (Options, "Cloud folders").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cloud: Option<crate::cloud::CloudSettings>,
    /// The repository `tasks-hub phone mirror` writes for the phones (`crate::mirror`). None: it writes nothing. Set by
    /// hand in the file.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mirror: Option<crate::mirror::MirrorSettings>,
    /// Other calendars the views lay over the own entries (`crate::calendars`), per vault (its folder). Never a link:
    /// that is in the keyring of the system. Changed in the page.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub calendars: crate::calendars::SourcesByVault,
    /// Where the calendar entries go as an `.ics` file (`crate::time_export`), per vault (its folder). Changed in the
    /// page (Worktime, "Calendar file").
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub time_export: crate::time_export::TargetByVault,
    /// The same for the calendars beside the work time (study time, meetings, tasks), per vault and calendar.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub time_export_calendars: crate::time_export::OthersByVault<crate::time_export::Target>,
    /// The calendar entries under an address of this PC (`crate::time_feed`), per vault (its folder). Never the token of
    /// the address: that is in the keyring of the system. Changed in the page (Worktime, "Calendar file").
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub time_feed: crate::time_feed::FeedByVault,
    /// The same for the calendars beside the work time, per vault and calendar: each an address and a token of its own.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub time_feed_calendars: crate::time_export::OthersByVault<crate::time_feed::Feed>,
}

/// The variables the engine gets when the settings name none: the rules-vault whose rule ids a report links
/// (tasks.nvim `reports.rules_vault`, else `$RULES_VAULT`).
pub const DEFAULT_ENGINE_VARS: [&str; 1] = ["RULES_VAULT"];

impl TasksSettings {
    /// The names of the variables the engine gets besides the fixed ones, in their order.
    #[must_use]
    pub fn engine_vars(&self) -> Vec<String> {
        self.engine_vars.clone().unwrap_or_else(|| {
            DEFAULT_ENGINE_VARS
                .iter()
                .map(|n| (*n).to_owned())
                .collect()
        })
    }
}

/// Is `names` a list the engine may get: each a name of letters, digits and `_` (appkit `valid_pass_name`), each once
/// (case folded: a variable of Windows is one whatever its case), at most `appkit_hub::env::MAX_PASS`.
pub fn valid_engine_vars(names: &[String]) -> Result<(), String> {
    if names.len() > appkit_hub::env::MAX_PASS {
        return Err(format!(
            "engine_vars: at most {} names",
            appkit_hub::env::MAX_PASS
        ));
    }
    let mut seen = std::collections::HashSet::new();
    for name in names {
        if !appkit_hub::env::valid_pass_name(name) {
            return Err(format!(
                "engine_vars: {name:.40?} is not a name the engine may get (letters, digits and _, at most {} bytes; \
                 nothing that changes how Neovim, Lua or git start)",
                appkit_hub::env::MAX_PASS_NAME
            ));
        }
        // the switches of the engine come from the settings alone (TASKS_VAULT, TASKS_EXTRA_AREAS), or are kept out on
        // purpose (TASKS_MARKER_DOCS, TASKS_TRUST_VAULT_LINT): appkit leaves out the prefix of the vault switch anyway,
        // the page is told here
        if name.to_ascii_uppercase().starts_with("TASKS_") {
            return Err(format!(
                "engine_vars: {name:.40?} is a switch of the engine, which the hub sets from its settings"
            ));
        }
        if !seen.insert(name.to_ascii_uppercase()) {
            return Err(format!("engine_vars: {name:.40?} is named twice"));
        }
    }
    Ok(())
}

/// `meetings` of `config.json`: how the scheduler of the hub tells meetings and reminders at a time of day.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct MeetingsSettings {
    /// The notices of a meeting with a time that names none of its own (`-15m`, `-2h`, `-1d@18:00`, at most 5); unset:
    /// `["-15m"]`, `[]`: none. An all-day meeting gets none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notify: Option<Vec<String>>,
    /// The same per vault, by the name of the vault (`main` for the main one): before `notify`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub notify_by_vault: BTreeMap<String, Vec<String>>,
    /// Ask after the end of a planned meeting whether to enter the result or finish it; unset: yes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub after_end: Option<bool>,
    /// The address to join of a meeting of an `internal` area may go into a mail; unset: no (only `public` ones).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub internal_links: Option<bool>,
    /// The participants of a meeting of an `internal` area (their names, never an address) may reach a paired phone, and
    /// a phone may tick them present (`meeting_attend`); unset: no (only `public` ones).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub internal_people: Option<bool>,
    /// `en` (unset) or `de`: the language of the mails of the scheduler.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
}

impl MeetingsSettings {
    /// The rules of a vault of that name.
    #[must_use]
    pub fn rules_for(&self, vault: &str) -> crate::schedule::Rules {
        let base = crate::schedule::Rules::default();
        let specs = self.notify_by_vault.get(vault).or(self.notify.as_ref());
        crate::schedule::Rules {
            notify: specs
                .and_then(|s| crate::schedule::parse_notify_list(s))
                .unwrap_or(base.notify),
            after_end: self.after_end.unwrap_or(base.after_end),
            // Not a setting of the meetings: the hub sets it from `reminders.send_at` (`app::scheduler_of`).
            remind_mail_at: base.remind_mail_at,
        }
    }

    /// The language of the mails.
    #[must_use]
    pub fn lang(&self) -> crate::mail::Lang {
        if self.lang.as_deref() == Some("de") {
            crate::mail::Lang::De
        } else {
            crate::mail::Lang::En
        }
    }

    fn validate(&self) -> Result<(), String> {
        if let Some(specs) = &self.notify
            && crate::schedule::parse_notify_list(specs).is_none()
        {
            return Err(format!(
                "meetings.notify: {specs:.60?} is not a list of at most 5 of -15m, -2h, -1d@18:00"
            ));
        }
        for (name, specs) in &self.notify_by_vault {
            if name != MAIN_VAULT && valid_vault_name(name).is_err() {
                return Err(format!(
                    "meetings.notify_by_vault: {name:.40?} is no name of a vault"
                ));
            }
            if crate::schedule::parse_notify_list(specs).is_none() {
                return Err(format!(
                    "meetings.notify_by_vault.{name}: {specs:.60?} is not a list of at most 5 of -15m, -2h, -1d@18:00"
                ));
            }
        }
        if let Some(lang) = &self.lang
            && lang != "en"
            && lang != "de"
        {
            return Err(format!("meetings.lang: {lang:.10?} is en or de"));
        }
        Ok(())
    }
}

/// `reminders` of `config.json`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct RemindersSettings {
    /// The time of day (`HH:MM`, the engine's, which is the person's) the one notice of the day's reminders goes out
    /// from; unset: `08:00`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub send_at: Option<String>,
}

impl TasksSettings {
    /// The time of day the reminders of a day go out from.
    #[must_use]
    pub fn send_at(&self) -> &str {
        self.reminders
            .as_ref()
            .and_then(|r| r.send_at.as_deref())
            .unwrap_or(crate::notices::DEFAULT_SEND_AT)
    }
}

/// The largest `upload_max_mb`: 1 TiB.
pub const MAX_UPLOAD_MB: u64 = 1024 * 1024;

impl TasksSettings {
    /// The largest file one upload takes, in bytes.
    #[must_use]
    pub fn upload_max_bytes(&self) -> u64 {
        self.upload_max_mb
            .map_or(crate::server::DEFAULT_UPLOAD_MAX_BYTES, |mb| {
                mb * 1024 * 1024
            })
    }
}

/// The most folders `attach_dirs` may name (the engine's limit too).
pub const MAX_ATTACH_DIRS: usize = 8;

impl AppSettings for TasksSettings {
    /// An area name is one plain folder name, nothing that could climb out of the vault or break
    /// the comma separated list the engine splits itself.
    fn validate(&self) -> Result<(), String> {
        for name in &self.extra_areas {
            valid_area_name(name).map_err(|why| format!("extra_areas: {name:?} {why}"))?;
        }
        if self.attach_dirs.len() > MAX_ATTACH_DIRS {
            return Err(format!("attach_dirs: at most {MAX_ATTACH_DIRS} folders"));
        }
        for dir in &self.attach_dirs {
            if !dir.is_absolute() {
                return Err(format!(
                    "attach_dirs: {} is not an absolute path",
                    dir.display()
                ));
            }
        }
        if let Some(mb) = self.upload_max_mb
            && !(1..=MAX_UPLOAD_MB).contains(&mb)
        {
            return Err(format!(
                "upload_max_mb: {mb} is not between 1 and {MAX_UPLOAD_MB}"
            ));
        }
        if let Some(at) = self.reminders.as_ref().and_then(|r| r.send_at.as_deref())
            && !crate::notices::valid_time(at)
        {
            return Err(format!(
                "reminders.send_at: {at:.20?} is not a time of day HH:MM (00:00 to 23:59)"
            ));
        }
        if let Some(meetings) = &self.meetings {
            meetings.validate()?;
        }
        if let Some(names) = &self.engine_vars {
            valid_engine_vars(names)?;
        }
        Ok(())
    }
}

/// The settings file of the tasks hub.
pub type FileConfig = appkit_hub::config::FileConfig<TasksSettings>;

/// The variable that names this machine in the tailnet (`pc.example.ts.net`), for a phone through Tailscale Serve.
pub const TAILNET_VAR: &str = "TASKS_DESKTOP_TAILNET";

/// Is this a name the guard takes as the tailnet name (appkit `with_tailnet_name`, the same rule): a plain host name
/// (lower-case labels of letters, digits and `-`, none at an end of a label, at least two, the last not all digits; no
/// scheme), with an optional `:<port>` other than 443 when Tailscale Serve forwards another HTTPS port to this hub
/// (`tailscale serve --https=8443 ...`, so that a second hub of the PC has 443).
#[must_use]
pub fn valid_tailnet_name(name: &str) -> bool {
    appkit_core::authn::tailnet_name_ok(name)
}

/// The longest name of an area the hub accepts.
const MAX_AREA_NAME: usize = 128;

/// Is this one plain folder name, fit to be an area (or a repository)?
/// Nothing that could climb out of a folder, name a drive, hide itself or
/// break a comma separated list.
///
/// # Errors
///
/// What is wrong with the name.
pub fn valid_area_name(name: &str) -> Result<(), &'static str> {
    if name.is_empty() || name.chars().count() > MAX_AREA_NAME {
        return Err("must have 1 to 128 characters");
    }
    if name.starts_with('.') || name.ends_with([' ', '.']) {
        return Err("must not start with a dot or end with a dot or a space");
    }
    if name
        .chars()
        .any(|c| c.is_control() || "/\\,:*?\"<>|".contains(c))
    {
        return Err("holds a character that is not allowed in a folder name");
    }
    Ok(())
}

/// The config folder of this app on this device (see [`appkit_hub::config::config_dir`]).
#[must_use]
pub fn config_dir(env: &Env) -> Option<PathBuf> {
    appkit_hub::config::config_dir(env, &crate::IDENTITY)
}

/// Load `config.json` from `dir`. A missing file is an empty config.
///
/// # Errors
///
/// [`ConfigError`] when the file exists and cannot be read or is not valid.
pub fn load_file(dir: &Path) -> Result<FileConfig, ConfigError> {
    appkit_hub::config::load_file(dir)
}

/// Write `config.json` into `dir` in one step.
///
/// # Errors
///
/// The reason, as text.
pub fn save_file(dir: &Path, cfg: &FileConfig) -> Result<(), String> {
    appkit_hub::config::save_file(dir, cfg)
}

#[cfg(test)]
mod tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    #[test]
    fn the_page_opens_in_the_shell_unless_the_settings_say_the_browser() {
        let dir = Scratch::new("tasks-hub-page-in-browser");
        // Not there: the default, and a file that is saved does not grow the key.
        assert!(!load_file(dir.path()).unwrap().app.page_in_browser);
        std::fs::write(
            dir.path().join("config.json"),
            r#"{"page_in_browser": true}"#,
        )
        .unwrap();
        let cfg = load_file(dir.path()).unwrap();
        assert!(cfg.app.page_in_browser);
        save_file(dir.path(), &cfg).unwrap();
        let text = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
        assert!(text.contains("page_in_browser"), "{text}");
        let off = FileConfig::default();
        save_file(dir.path(), &off).unwrap();
        let text = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
        assert!(!text.contains("page_in_browser"), "{text}");
    }

    #[test]
    fn the_shortcut_of_the_shell_is_carried_as_a_string_and_left_out_when_none() {
        let dir = Scratch::new("tasks-hub-shortcut");
        // Not there: none, and a saved default file does not grow the key.
        assert_eq!(load_file(dir.path()).unwrap().app.shortcut, None);
        std::fs::write(
            dir.path().join("config.json"),
            r#"{"shortcut": "Ctrl+Alt+N"}"#,
        )
        .unwrap();
        let cfg = load_file(dir.path()).unwrap();
        assert_eq!(cfg.app.shortcut.as_deref(), Some("Ctrl+Alt+N"));
        save_file(dir.path(), &cfg).unwrap();
        let text = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
        assert!(text.contains("Ctrl+Alt+N"), "{text}");
        let off = FileConfig::default();
        save_file(dir.path(), &off).unwrap();
        let text = std::fs::read_to_string(dir.path().join("config.json")).unwrap();
        assert!(!text.contains("shortcut"), "{text}");
    }

    #[test]
    fn the_engine_gets_the_rules_vault_unless_the_settings_name_another_list() {
        assert_eq!(TasksSettings::default().engine_vars(), ["RULES_VAULT"]);
        let none = TasksSettings {
            engine_vars: Some(Vec::new()),
            ..TasksSettings::default()
        };
        assert!(
            none.engine_vars().is_empty(),
            "an empty list is none at all"
        );
        let file: TasksSettings =
            serde_json::from_str(r#"{"engine_vars":["OTHER","RULES_VAULT"]}"#).unwrap();
        assert_eq!(file.engine_vars(), ["OTHER", "RULES_VAULT"]);
        assert!(file.validate().is_ok());
        // never a switch of the engine (TASKS_*: the hub sets them from its settings, or on purpose never) nor a name that
        // changes how Neovim, Lua or git start (appkit valid_pass_name)
        for kept_out in [
            "TASKS_MARKER_DOCS",
            "tasks_trust_vault_lint",
            "GIT_DIR",
            "NVIM_APPNAME",
            "LUA_PATH",
            "XDG_CONFIG_HOME",
            "LIB_NVIM_PATH",
        ] {
            assert!(
                valid_engine_vars(&[kept_out.to_owned()]).is_err(),
                "{kept_out}"
            );
        }
        for bad in [r#"{"engine_vars":["A=B"]}"#, r#"{"engine_vars":["X","x"]}"#] {
            let s: TasksSettings = serde_json::from_str(bad).unwrap();
            assert!(s.validate().is_err(), "{bad}");
        }
    }

    #[test]
    fn env_override_wins_for_the_config_dir() {
        let env = Env::from_pairs([
            ("TASKS_DESKTOP_CONFIG_DIR", "C:/x/cfg"),
            ("APPDATA", "C:/a"),
        ]);
        assert_eq!(config_dir(&env), Some(PathBuf::from("C:/x/cfg")));
    }

    #[test]
    fn an_empty_variable_is_not_set() {
        let env = Env::from_pairs([("TASKS_VAULT", "")]);
        assert!(env.get("TASKS_VAULT").is_none());
    }

    #[test]
    fn a_tailnet_name_is_a_plain_host_name() {
        for good in [
            "pc.example.ts.net",
            "my-pc.tail1a2b.ts.net",
            "a.b",
            "pc.example.ts.net:8443",
        ] {
            assert!(valid_tailnet_name(good), "{good}");
        }
        for bad in [
            "",
            "pc",
            "PC.example.ts.net",
            "pc.example.ts.net:443",
            "pc.example.ts.net:0",
            "pc.example.ts.net:",
            "https://pc.example.ts.net",
            "pc..ts.net",
            "-pc.ts.net",
            "pc-.ts.net",
            "pc.ts.net.",
            "10.0.0.1",
            "pc_1.ts.net",
            "pc.ts.net/m",
        ] {
            assert!(!valid_tailnet_name(bad), "{bad}");
        }
    }

    #[test]
    fn unknown_keys_in_the_file_are_refused() {
        assert!(serde_json::from_str::<FileConfig>(r#"{"vault":"x","vualt":"y"}"#).is_err());
        assert!(serde_json::from_str::<FileConfig>(r#"{"extra_areas":[],"lib_dir":"x"}"#).is_ok());
    }

    /// The file on disk keeps its keys: the two of the tasks engine are read from, and written
    /// to, the same level as the others.
    #[test]
    fn the_keys_of_the_tasks_engine_stay_in_the_one_flat_file() {
        let text =
            r#"{"vault":"V","engine_dir":"E","lib_dir":"L","extra_areas":["ALL"],"port":20000}"#;
        let cfg: FileConfig = serde_json::from_str(text).unwrap();
        assert_eq!(cfg.app.lib_dir, Some(PathBuf::from("L")));
        assert_eq!(cfg.app.extra_areas, ["ALL"]);
        // The text, not the values: a file that is saved keeps the order it always had, so a
        // person who keeps it in git sees no move of `port`.
        assert_eq!(serde_json::to_string(&cfg).unwrap(), text);
    }

    #[test]
    fn a_missing_file_is_an_empty_config() {
        let parent = Scratch::new("no-such-config-dir");
        let dir = parent.join("absent");
        let cfg = load_file(&dir).expect("missing file is fine");
        assert!(cfg.vault.is_none() && cfg.app.extra_areas.is_empty());
    }

    fn areas(names: &[&str]) -> FileConfig {
        FileConfig {
            app: TasksSettings {
                extra_areas: names.iter().map(|s| (*s).to_owned()).collect(),
                ..TasksSettings::default()
            },
            ..FileConfig::default()
        }
    }

    #[test]
    fn plain_area_names_are_accepted() {
        assert!(
            areas(&["ALL", "nvim-config", "docmap-desktop", "migrate.nvim"])
                .validate()
                .is_ok()
        );
    }

    #[test]
    fn area_names_that_could_leave_the_vault_or_split_the_list_are_refused() {
        for bad in [
            "", "..", ".", "a/b", "a\\b", "a,b", "../x", ".hidden", "a:b", "a\nb", "trail.",
            "C:\\x",
        ] {
            assert!(areas(&[bad]).validate().is_err(), "{bad:?} was accepted");
        }
    }

    #[test]
    fn the_upload_limit_is_two_gib_unless_set_and_is_a_sane_number_of_mib() {
        let with = |mb| TasksSettings {
            upload_max_mb: mb,
            ..TasksSettings::default()
        };
        assert_eq!(with(None).upload_max_bytes(), 2 * 1024 * 1024 * 1024);
        assert_eq!(with(Some(512)).upload_max_bytes(), 512 * 1024 * 1024);
        assert!(with(Some(512)).validate().is_ok());
        for bad in [0, MAX_UPLOAD_MB + 1, u64::MAX] {
            assert!(with(Some(bad)).validate().is_err(), "{bad}");
        }
    }

    fn shots(dirs: &[PathBuf]) -> FileConfig {
        FileConfig {
            app: TasksSettings {
                attach_dirs: dirs.to_vec(),
                ..TasksSettings::default()
            },
            ..FileConfig::default()
        }
    }

    #[test]
    fn the_screenshot_folders_are_absolute_and_few() {
        let here = std::env::temp_dir();
        assert!(shots(&[]).validate().is_ok());
        assert!(shots(std::slice::from_ref(&here)).validate().is_ok());
        assert!(
            shots(&[PathBuf::from("Pictures")]).validate().is_err(),
            "a relative folder"
        );
        assert!(
            shots(&vec![here; MAX_ATTACH_DIRS + 1]).validate().is_err(),
            "more folders than the engine takes"
        );
    }

    #[test]
    fn the_hour_of_the_reminders_is_a_time_of_day_and_eight_without_one() {
        let at = |send_at: Option<&str>| FileConfig {
            app: TasksSettings {
                reminders: Some(RemindersSettings {
                    send_at: send_at.map(str::to_owned),
                }),
                ..TasksSettings::default()
            },
            ..FileConfig::default()
        };
        assert_eq!(TasksSettings::default().send_at(), "08:00");
        assert_eq!(at(None).app.send_at(), "08:00");
        assert_eq!(at(Some("06:45")).app.send_at(), "06:45");
        assert!(at(Some("06:45")).validate().is_ok());
        for bad in ["6:45", "25:00", "08:00:00", "morning"] {
            assert!(at(Some(bad)).validate().is_err(), "{bad}");
        }
        let dir = temp_config("send-at", br#"{"reminders":{"send_at":"19:15"}}"#);
        assert_eq!(load_file(&dir).unwrap().app.send_at(), "19:15");
        let dir = temp_config("send-at-bad", br#"{"reminders":{"send_at":"7"}}"#);
        assert!(matches!(load_file(&dir), Err(ConfigError::Invalid(..))));
    }

    /// A config folder holding `config.json` with `bytes`; it is removed when the value drops.
    fn temp_config(name: &str, bytes: &[u8]) -> Scratch {
        let dir = Scratch::new(name);
        std::fs::write(dir.join("config.json"), bytes).unwrap();
        dir
    }

    #[test]
    fn a_settings_file_with_a_bad_area_is_refused_on_load() {
        let dir = temp_config("bad-area", br#"{"extra_areas":["../outside"]}"#);
        assert!(matches!(load_file(&dir), Err(ConfigError::Invalid(..))));
    }

    #[test]
    fn the_notices_of_meetings_are_set_per_vault_and_checked_on_load() {
        use crate::schedule::{Notify, Rules};
        let dir = temp_config(
            "meetings",
            br#"{"meetings":{"notify":["-10m","-1d@18:00"],"notify_by_vault":{"main":[],"work":["-2h"]},"after_end":false,"lang":"de"}}"#,
        );
        let m = load_file(&dir).unwrap().app.meetings.unwrap();
        assert_eq!(
            m.rules_for("work").notify,
            [Notify::Before { minutes: 120 }]
        );
        assert!(m.rules_for("main").notify.is_empty(), "[] is none");
        assert_eq!(m.rules_for("other").notify.len(), 2);
        assert!(!m.rules_for("other").after_end);
        assert_eq!(m.lang(), crate::mail::Lang::De);
        assert_eq!(MeetingsSettings::default().rules_for("x"), Rules::default());
        for bad in [
            &br#"{"meetings":{"notify":["15m"]}}"#[..],
            br#"{"meetings":{"notify":["-1m","-2m","-3m","-4m","-5m","-6m"]}}"#,
            br#"{"meetings":{"notify_by_vault":{"../x":["-5m"]}}}"#,
            br#"{"meetings":{"notify_by_vault":{"work":["soon"]}}}"#,
            br#"{"meetings":{"lang":"fr"}}"#,
            br#"{"meetings":{"notfy":[]}}"#,
        ] {
            let dir = temp_config("meetings-bad", bad);
            assert!(
                matches!(load_file(&dir), Err(ConfigError::Invalid(..))),
                "{}",
                String::from_utf8_lossy(bad)
            );
        }
    }
}
