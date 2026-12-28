//! The other apps of the family this hub tells its page about: for now only ai-desktop, whose presence decides whether
//! the page offers its AI functions at all (the switch "Show AI functions" of the Options menu).
//!
//! The answer is cheap and local: no request to another hub, no secret. [`Discovered`] asks the discovery of appkit
//! (`appkit_core::family`: the manifest its installer writes, the `hub.json` of a running ai-desktop, see `FAMILY.md` of
//! appkit); [`NotWired`] finds nothing (a hub of the tests).

use appkit_core::family::{self, Member};
use serde::Serialize;

use appkit_hub::BoxFuture;

use crate::config::Env;
use crate::testing_commits::ShowError;

/// ai-desktop as the family knows it: its name and the prefix of its variables (`AI_DESKTOP_CONFIG_DIR`).
const AI_DESKTOP: Member<'static> = Member {
    app: "ai-desktop",
    env_prefix: "AI_DESKTOP",
};

/// docmap-desktop: the program an "Open in DocMap" starts, found by its manifest (`DOCMAP_DESKTOP_CONFIG_DIR` moves its
/// config folder, and with it `hub.json`).
const DOCMAP_DESKTOP: Member<'static> = Member {
    app: "docmap-desktop",
    env_prefix: "DOCMAP_DESKTOP",
};

/// A file the tests give the hub (`TASKS_DESKTOP_DOCMAP_LOG`): the hub then writes the arguments it would start
/// docmap-desktop with, one line each, instead of starting anything.
pub const DOCMAP_LOG_VAR: &str = "TASKS_DESKTOP_DOCMAP_LOG";

/// A file the tests give the hub (`TASKS_DESKTOP_DOCMAP_PAGE_LOG`): the hub then writes `<folder>, <page>, <node>`, tab separated, of the
/// page it would open in the browser, instead of opening it. The page must still be there: only the start is replaced.
pub const DOCMAP_PAGE_LOG_VAR: &str = "TASKS_DESKTOP_DOCMAP_PAGE_LOG";

/// testing-desktop: shows the CI state of the commits of a task and what ran on a machine
/// (`crate::testing_commits`).
const TESTING_DESKTOP: Member<'static> = Member {
    app: "testing-desktop",
    env_prefix: "TESTING_DESKTOP",
};

/// A file the tests give the hub (`TASKS_DESKTOP_TESTING_LOG`): the hub then writes the word of `open` and what
/// it would start testing-desktop with, one line each time, instead of starting anything.
pub const TESTING_LOG_VAR: &str = "TASKS_DESKTOP_TESTING_LOG";

/// The machine role that never opens the generated page of a repo (`MASCHINE-04`; the kit checks it as well).
const WORKSTATION: &str = "workstation";

/// Whether an app of the family is on this machine, and whether its hub is running now.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
pub struct Presence {
    /// Installed on this machine (it may not be running).
    pub installed: bool,
    /// Its hub runs now.
    pub running: bool,
    /// The loopback port while it runs (its `hub.json` says it to any program): the page opens the dashboard of a job of
    /// ai-desktop there (`/#job=<id>`). No path, no secret.
    pub port: Option<u16>,
}

/// Where the hub learns which apps of the family are there.
pub trait FamilyApps: Send + Sync {
    /// ai-desktop on this machine: read anew on each call (the page asks when its window gets the focus).
    fn ai_desktop(&self) -> Presence;

    /// docmap-desktop on this machine (`installed`: its program is there and can be started).
    fn docmap_desktop(&self) -> Presence {
        Presence::default()
    }

    /// Start docmap-desktop at a place: `docmap-desktop --open-at <folder> <at>`, the folder of a repo the person
    /// added as a tile and `at` as [`crate::docmap::CodeRef::at`] spells it. Each is one argument; nothing goes
    /// through a shell.
    ///
    /// # Errors
    ///
    /// A short reason, no path.
    fn open_docmap(&self, _folder: &std::path::Path, _at: &str) -> Result<(), String> {
        Err("docmap-desktop is not found".to_owned())
    }

    /// The generated DocMap page of the repo in `folder` (a tile), relative to it (`<out_dir>/index.html`), when it is
    /// there and this machine opens it; none otherwise (no page, the workstation, a hub without discovery). The way an
    /// "Open in DocMap" takes when docmap-desktop is not on this machine.
    fn docmap_page(&self, _folder: &std::path::Path) -> Option<String> {
        None
    }

    /// Open the page `relative` (as [`FamilyApps::docmap_page`] gave it) of the repo in `folder` in the browser, at the
    /// DocMap node `node` if there is one. The link is built by `appkit_hub::browser::open_index_html` from the checked
    /// file; nothing of the page reaches it.
    ///
    /// # Errors
    ///
    /// A short reason, no path.
    fn open_docmap_page(
        &self,
        _folder: &std::path::Path,
        _relative: &str,
        _node: Option<&str>,
    ) -> Result<(), String> {
        Err("the page of the repo is not opened here".to_owned())
    }

    /// Open testing-desktop with `open <word> <what>` (`crate::testing_commits`): the CI state of commits (checked, joined
    /// with a comma) or one machine (checked).
    fn show_in_testing<'a>(
        &'a self,
        _word: &'static str,
        _what: &'a str,
    ) -> BoxFuture<'a, Result<(), ShowError>> {
        Box::pin(async { Err(ShowError::Absent) })
    }
}

/// The apps of the family as the discovery of appkit finds them in the environment `env` (a few file reads per call).
pub struct Discovered {
    env: Env,
}

impl Discovered {
    #[must_use]
    pub fn new(env: Env) -> Self {
        Self { env }
    }
}

impl FamilyApps for Discovered {
    fn ai_desktop(&self) -> Presence {
        let vars = |name: &str| self.env.path(name);
        // Named here as well, so a build that runs from its checkout (a hub.json, no manifest) counts as running.
        let app = family::family_app(&vars, AI_DESKTOP);
        Presence {
            installed: app.installed,
            running: app.running,
            port: app.running.then_some(app.port).flatten(),
        }
    }

    fn docmap_desktop(&self) -> Presence {
        let app = self.docmap_app();
        Presence {
            // A hub of the tests that logs its starts counts as having a program.
            installed: app.program.is_some() || self.env.path(DOCMAP_LOG_VAR).is_some(),
            running: app.running,
            port: None,
        }
    }

    fn open_docmap(&self, folder: &std::path::Path, at: &str) -> Result<(), String> {
        if let Some(log) = self.env.path(DOCMAP_LOG_VAR) {
            use std::io::Write as _;
            let mut file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(log)
                .map_err(|e| e.to_string())?;
            return writeln!(file, "--open-at\t{}\t{at}", folder.display())
                .map_err(|e| e.to_string());
        }
        let program = self
            .docmap_app()
            .program
            .ok_or_else(|| "docmap-desktop is not installed".to_owned())?;
        let folder_text = folder.to_string_lossy();
        appkit_core::launch::spawn(
            &program,
            &["--open-at", &folder_text, at],
            &appkit_core::launch::LaunchOpts {
                cwd: folder,
                window: appkit_core::launch::Window::Default,
            },
        )
        .map(|_| ())
    }

    fn docmap_page(&self, folder: &std::path::Path) -> Option<String> {
        if self.on_workstation() {
            return None;
        }
        let relative = crate::docmap::page_relative(folder)?;
        appkit_hub::browser::index_html_available(folder, &relative).then_some(relative)
    }

    fn open_docmap_page(
        &self,
        folder: &std::path::Path,
        relative: &str,
        node: Option<&str>,
    ) -> Result<(), String> {
        if self.on_workstation() {
            return Err("the page of a repo is not opened on this machine".to_owned());
        }
        if let Some(log) = self.env.path(DOCMAP_PAGE_LOG_VAR) {
            if !appkit_hub::browser::index_html_available(folder, relative) {
                return Err("there is no such page".to_owned());
            }
            use std::io::Write as _;
            let mut file = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(log)
                .map_err(|e| e.to_string())?;
            return writeln!(
                file,
                "{}\t{relative}\t{}",
                folder.display(),
                node.unwrap_or("")
            )
            .map_err(|e| e.to_string());
        }
        appkit_hub::browser::open_index_html(folder, relative, node)
    }

    fn show_in_testing<'a>(
        &'a self,
        word: &'static str,
        what: &'a str,
    ) -> BoxFuture<'a, Result<(), ShowError>> {
        Box::pin(async move {
            if let Some(log) = self.env.path(TESTING_LOG_VAR) {
                use std::io::Write as _;
                return std::fs::OpenOptions::new()
                    .create(true)
                    .append(true)
                    .open(log)
                    .and_then(|mut file| writeln!(file, "{word} {what}"))
                    .map_err(|e| ShowError::Failed(e.to_string()));
            }
            let vars = |name: &str| self.env.path(name);
            let app = family::family_app(&vars, TESTING_DESKTOP);
            let program = app
                .program
                .filter(|_| app.installed)
                .ok_or(ShowError::Absent)?;
            crate::testing_commits::show(&program, word, what).await
        })
    }
}

impl Discovered {
    fn on_workstation(&self) -> bool {
        self.env.get("NVIM_MACHINE_ROLE").is_some_and(|role| {
            role.to_string_lossy()
                .trim()
                .eq_ignore_ascii_case(WORKSTATION)
        })
    }

    fn docmap_app(&self) -> family::FamilyApp {
        let vars = |name: &str| self.env.path(name);
        family::family_app(&vars, DOCMAP_DESKTOP)
    }
}

/// No app of the family is found (a hub without the discovery, the tests).
#[derive(Debug, Default)]
pub struct NotWired;

impl FamilyApps for NotWired {
    fn ai_desktop(&self) -> Presence {
        Presence::default()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use appkit_core::family::{write_manifest, Manifest, FAMILY_DIR_VAR, MANIFEST_SCHEMA};
    use appkit_core::registry::{write_record, HubRecord};
    use hub_testkit::scratch::Scratch;

    fn env_of(root: &std::path::Path) -> Env {
        Env::from_pairs([
            (FAMILY_DIR_VAR, root.join("family")),
            ("AI_DESKTOP_CONFIG_DIR", root.join("ai")),
        ])
    }

    #[test]
    fn discovered_finds_nothing_on_an_empty_machine() {
        let root = Scratch::new("family-empty");
        assert_eq!(
            Discovered::new(env_of(&root)).ai_desktop(),
            Presence::default()
        );
    }

    #[test]
    fn discovered_reads_the_manifest_and_the_hub_json_of_ai_desktop() {
        let root = Scratch::new("family-ai");
        let program = root.join("ai-desktop.exe");
        std::fs::write(&program, b"x").unwrap();
        write_manifest(
            &root.join("family"),
            &Manifest {
                schema: MANIFEST_SCHEMA.to_owned(),
                app: "ai-desktop".to_owned(),
                version: None,
                program: program.clone(),
                env_prefix: "AI_DESKTOP".to_owned(),
            },
        )
        .unwrap();
        let found = Discovered::new(env_of(&root));
        assert_eq!(
            found.ai_desktop(),
            Presence {
                installed: true,
                running: false,
                port: None
            }
        );
        // Running: a hub.json whose process is alive (this test stands in for it).
        write_record(
            &root.join("ai"),
            &HubRecord {
                app: "ai-desktop".to_owned(),
                port: 8080,
                pid: std::process::id(),
                version: "0.1.0".to_owned(),
                instance: "ab".repeat(16),
            },
        )
        .unwrap();
        assert_eq!(
            found.ai_desktop(),
            Presence {
                installed: true,
                running: true,
                port: Some(8080)
            }
        );
        // A program that is gone leaves a leftover manifest: not installed, but still running.
        std::fs::remove_file(&program).unwrap();
        assert_eq!(
            found.ai_desktop(),
            Presence {
                installed: false,
                running: true,
                port: Some(8080)
            }
        );
    }

    #[test]
    fn not_wired_finds_nothing() {
        assert_eq!(NotWired.ai_desktop(), Presence::default());
    }

    #[test]
    fn presence_is_sent_with_both_fields() {
        let text = serde_json::to_string(&Presence {
            installed: true,
            running: true,
            port: Some(8080),
        })
        .unwrap();
        assert_eq!(text, r#"{"installed":true,"running":true,"port":8080}"#);
        let text = serde_json::to_string(&Presence::default()).unwrap();
        assert_eq!(text, r#"{"installed":false,"running":false,"port":null}"#);
    }
}
