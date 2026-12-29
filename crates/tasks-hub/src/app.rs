//! The commands of the program: `serve`, `open` and `areas`.
//!
//! They live in the library so that their parts can be tested; `main.rs`
//! only reads the arguments.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use appkit_core::authn::{Secret, SystemClock, CODE_BYTES, TOKEN_BYTES};
use appkit_core::registry::{self, HubRecord};
use serde_json::Value;

use crate::background;
use crate::classes::{self, AreaPolicy, Classes};
use crate::client;
use crate::config::{self, Env, FileConfig};
use crate::discovery::discover;
use crate::engine::{cli_config_from_setup, probe, tasks_engine, Calls, CliEngine, Engine, Method};
use crate::server::{
    self, BoxFuture, Extras, HubStatus, Limits, ServerConfig, VaultAdmin, VaultInfo, VaultList,
    VaultTarget, WatchConfig, APP_NAME, DEFAULT_PORT,
};
use crate::store::RefreshOptions;

/// What to do when the hub is started.
#[derive(Debug, Clone, Default)]
pub struct ServeOptions {
    /// Overrides the settings file and the environment.
    pub port: Option<u16>,
}

/// The folder for `hub.json` and `control.secret`.
fn app_dir(env: &Env) -> Result<PathBuf, String> {
    appkit_hub::instance::config_folder(env, &crate::IDENTITY)
}

/// The port to try first: the option, the environment, the settings file,
/// then the default.
fn wanted_port(opts: &ServeOptions, file: &FileConfig, env: &Env) -> Result<u16, String> {
    if let Some(p) = opts.port {
        return Ok(p);
    }
    let port_var = crate::IDENTITY.var("PORT");
    if let Some(v) = env.get(&port_var) {
        let text = v.to_string_lossy();
        return text
            .parse::<u16>()
            .ok()
            .filter(|p| *p >= 1024)
            .ok_or_else(|| format!("{port_var} is not a port from 1024 to 65535: {text:?}"));
    }
    Ok(file.port.unwrap_or(DEFAULT_PORT))
}

/// Is a hub of this app running according to `hub.json`? It is only
/// believed when the process on that port says the same instance.
pub(crate) async fn running_hub(dir: &std::path::Path) -> Option<HubRecord> {
    appkit_hub::instance::running_hub(dir, &crate::IDENTITY).await
}

/// Wait for Ctrl-C, or for SIGTERM where there is one.
async fn wait_for_stop() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        if let Ok(mut term) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = term.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}

/// Wait until the hub is to end: Ctrl-C (or SIGTERM), or, for a hub in the background, being left alone. Such a hub
/// has no window to close: it ends itself once no page has been connected for a while, unless the person gave it an
/// order to stay. The settings are read then, not at the start: the order may be new.
async fn wait_until_over(running: &appkit_hub::RunningServer, dir: &Path, env: &Env) {
    let presence = running.presence();
    let stay = || {
        let keep_running = match config::load_file(dir) {
            Ok(file) => file.keep_running.unwrap_or(false),
            // Settings that cannot be read are no reason to go: the order may stand in them (a typo while it was
            // written, a file held for a moment). The hub stays and says why.
            Err(e) => {
                println!("the settings cannot be read, so the hub stays: {e}");
                true
            }
        };
        background::has_order(
            &background::APP,
            env,
            keep_running,
            running.paired_devices(),
        )
    };
    tokio::select! {
        () = wait_for_stop() => {}
        () = background::left_alone(&background::APP, env, &presence, stay) => {
            println!("no page is connected and nothing asks the hub to stay: it ends");
        }
    }
}

/// What the start found out about the engine.
struct EngineState {
    status: HubStatus,
    /// Only when the engine answered `hello` as this app needs.
    engine: Option<Arc<dyn Engine>>,
    /// The engine of a vault whose marker file it refuses (`vault_invalid`, `engine` is none then): it answers `hello`,
    /// which says why, and nothing else, also after the file was repaired (`marker::HelloOnly`).
    refusing: Option<Arc<dyn Engine>>,
    /// A longer text for the terminal of whoever started the hub (it may
    /// hold paths; `hello` gets only the short code of `status`).
    note: Option<String>,
    /// The vault to watch, once the engine is known to be there.
    vault: Option<PathBuf>,
    /// The Neovim that was found, for opening a file in it.
    nvim: Option<PathBuf>,
    /// The engine's command line, for a run of test sheets.
    script: Option<PathBuf>,
    /// What the engine process is told besides, for a run of test sheets.
    lib_dir: Option<PathBuf>,
    extra_areas: Vec<String>,
}

impl EngineState {
    /// The engine the hub serves with: also one that can only say why it refuses the vault, so that the page can show it.
    fn serving(&self) -> Option<Arc<dyn Engine>> {
        self.engine.clone().or_else(|| self.refusing.clone())
    }
}

/// Whether `engine_state` asks the engine for the areas before it calls the engine ready.
#[derive(Clone, Copy, PartialEq, Eq)]
enum AreaCheck {
    /// Asked now: a vault without one area is refused (a vault that is chosen, a command of the console).
    Now,
    /// Not asked: the start of the hub, which must name its port first; its runtime looks at the areas once it serves.
    Later,
}

/// Find the engine and ask it `hello`.
async fn engine_state(file: &FileConfig, env: &Env, areas: AreaCheck) -> EngineState {
    let failed = |code: &'static str, note: String| EngineState {
        status: HubStatus {
            engine_ready: false,
            problem: Some(code),
            capabilities: Vec::new(),
        },
        engine: None,
        refusing: None,
        note: Some(note),
        vault: None,
        nvim: None,
        script: None,
        lib_dir: None,
        extra_areas: Vec::new(),
    };
    let setup = match discover(file, env).await {
        Ok(setup) => setup,
        Err(problem) => return failed(problem.code(), problem.to_string()),
    };
    // the variables of the environment the settings pass on (`engine_vars`, by default the rules-vault)
    let cfg = cli_config_from_setup(&setup, env.clone().pass(file.app.engine_vars()));
    // A persistent engine process answers in milliseconds where a process per
    // question needs a second; `TASKS_HUB_ENGINE=process` asks for the
    // one-process-per-question way (a bug hunt, an old engine).
    let one_process = env
        .get("TASKS_HUB_ENGINE")
        .is_some_and(|v| v.to_string_lossy() == "process");
    let engine = tasks_engine(cfg, one_process);
    // `areas` reads every file of the vault, a minute and more for a large one read for the first time: the start of
    // the hub does not wait for it (`AreaCheck::Later`), its runtime looks once it serves
    // (`server::runtime::spawn_area_look`) and says `vault_empty` then.
    let probed = probe(&engine).await;
    // `hello` answers for a vault whose marker file is refused too, and nothing else does: that is no engine to work with.
    if let Ok(info) = &probed
        && info.capabilities.iter().any(|c| c == "vault_marker")
        && let Some(why) = crate::marker::ask(&engine).await.and_then(|m| m.problem)
    {
        return EngineState {
            refusing: Some(Arc::new(crate::marker::HelloOnly::new(Arc::new(engine)))),
            ..failed(
                crate::marker::PROBLEM,
                format!("{why} (in {})", setup.vault.value.display()),
            )
        };
    }
    match probed {
        // A vault without one area is nearly always the wrong folder: say it
        // instead of showing an empty list that looks like a working app.
        Ok(_)
            if areas == AreaCheck::Now
                && matches!(area_names(&engine).await, Ok(names) if names.is_empty()) =>
        {
            failed(
                "vault_empty",
                format!(
                    "no area with ROADMAP/tasks or Backlog was found in {} (is this the right vault?)",
                    setup.vault.value.display()
                ),
            )
        }
        Ok(info) => EngineState {
            status: HubStatus {
                engine_ready: true,
                problem: None,
                capabilities: told(info.capabilities),
            },
            engine: Some(Arc::new(engine)),
            refusing: None,
            vault: Some(setup.vault.value.clone()),
            nvim: Some(setup.nvim.value.clone()),
            script: Some(crate::discovery::engine_script(&setup.engine_dir.value)),
            lib_dir: setup.lib_dir.as_ref().map(|l| l.value.clone()),
            extra_areas: setup.extra_areas.clone(),
            note: setup
                .lib_problem
                .as_ref()
                .map(|p| format!("note: {p} (the engine may still find it)")),
        },
        Err(problem) => failed(problem.code(), problem.to_string()),
    }
}

/// The hub takes an answer to a decision in a phone's own words (`server::routes::device_choice`); a phone offers the
/// field only where `hello` says so, since a hub of before refuses it.
pub(crate) const DECISION_OTHER: &str = "decision_other";

/// What `hello` tells the pages: what the engine can, and what this hub allows a phone with it.
fn told(mut capabilities: Vec<String>) -> Vec<String> {
    if capabilities.iter().any(|c| c == "decisions") {
        capabilities.push(DECISION_OTHER.to_owned());
    }
    capabilities
}

/// `state`, or on a server the refusal of its vault when an area of it is not released (`crate::released`).
async fn only_released(state: EngineState, policy: &Arc<AreaPolicy>) -> EngineState {
    if !policy.wants_all_released() {
        return state;
    }
    let Some(engine) = state.engine.clone() else {
        return state;
    };
    let judged = match state.vault.clone() {
        Some(vault) => {
            crate::released::Released::new(engine, Arc::clone(policy), vault)
                .check()
                .await
        }
        None => Err(crate::released::Closed::Unknown(
            "the folder of the vault is not known".to_owned(),
        )),
    };
    match judged {
        Ok(()) => state,
        Err(why) => EngineState {
            status: crate::released::closed_status(),
            engine: None,
            note: Some(why.to_string()),
            vault: None,
            ..state
        },
    }
}

/// The vaults of the settings file, as the routes under `/api/vaults` use
/// them: the file is the only place the list lives, and every change of it is
/// one atomic write.
/// What the copy of one upload into the vault may take: a large file onto a slow disk.
const UPLOAD_COPY_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60 * 60);

pub(crate) struct ConfigVaults {
    dir: PathBuf,
    env: Env,
    file: StdMutex<FileConfig>,
    /// One change at a time: choosing a vault starts an engine, which takes a while. Shared with the switch of
    /// `keep_running` (`keeprunning::SettingsFile`): both write the whole settings file, and one must not write back
    /// what it read before the other changed it.
    gate: Arc<tokio::sync::Mutex<()>>,
}

impl ConfigVaults {
    /// The data classes of the vault `name`, from `areas.json` as it is now. A file that cannot be used stops the
    /// change (nothing is changed), and the reason is for the terminal: it names a path.
    fn policy_for(&self, name: &str) -> Result<Arc<AreaPolicy>, String> {
        match Classes::load(&self.dir) {
            Ok(classes) => Ok(Arc::new(
                classes
                    .for_vault(name)
                    .all_released(crate::released::is_server(&self.env)),
            )),
            Err(e) => {
                eprintln!("note: vault {name:?} cannot be read: {e}");
                Err("this vault cannot be read (areas_unreadable)".to_owned())
            }
        }
    }

    /// `state` of the vault `name`, or on a server its refusal when an area is not released.
    async fn admitted(&self, state: EngineState, name: &str) -> Result<EngineState, String> {
        if !crate::released::is_server(&self.env) {
            return Ok(state);
        }
        Ok(only_released(state, &self.policy_for(name)?).await)
    }

    fn new(dir: PathBuf, env: Env, file: FileConfig) -> Self {
        Self {
            dir,
            env,
            file: StdMutex::new(file),
            gate: Arc::new(tokio::sync::Mutex::new(())),
        }
    }

    /// The gate every write of the settings file goes through.
    pub(crate) fn gate(&self) -> Arc<tokio::sync::Mutex<()>> {
        Arc::clone(&self.gate)
    }

    fn current(&self) -> FileConfig {
        self.file
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// The settings as they are on disk now: a person may have edited the file since the hub started, and a change of
    /// the list must not write the old text back over that. A file that cannot be read stops the change.
    fn fresh(&self) -> Result<FileConfig, String> {
        config::load_file(&self.dir).map_err(|_| "the settings file cannot be read".to_owned())
    }

    /// Write `next` and keep it, or leave both as they are. The vault the hub reads is the one it holds in memory:
    /// only a choice (`adopt_active`) moves it, an add or a remove keeps it even when the file on disk, edited by hand
    /// meanwhile, names another (the file keeps what the person wrote).
    fn keep(&self, next: FileConfig, adopt_active: bool) -> Result<(), String> {
        config::save_file(&self.dir, &next)?;
        let mut held = next;
        if !adopt_active {
            let reading = self.current();
            held.active = reading.active.clone();
            // The vault that is read is the one the hub holds, whatever the file says of it now (gone, or with
            // another folder): the list the page sees keeps its entry.
            if let Some(entry) = reading
                .active
                .as_deref()
                .and_then(|name| reading.vaults.iter().find(|v| v.name == name))
            {
                match held.vaults.iter_mut().find(|v| v.name == entry.name) {
                    Some(slot) => *slot = entry.clone(),
                    None => held.vaults.push(entry.clone()),
                }
            }
        }
        *self
            .file
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = held;
        Ok(())
    }
}

use appkit_hub::config::is_remote_path;

/// The last part of a folder: what the page may show of it.
fn label_of(path: &Path, fallback: &str) -> String {
    path.file_name()
        .map_or_else(|| fallback.to_owned(), |n| n.to_string_lossy().into_owned())
}

/// The folder a person gave for a vault: whole path, not a network share, and there.
pub(crate) fn checked_folder(path: &str) -> Result<PathBuf, String> {
    // A network share is not looked at: opening `\\host\share` makes Windows sign in to that host, and a
    // page that asks for it could point the machine at one it does not own. A drive or a mount is fine.
    if is_remote_path(path) {
        return Err("a network folder is not accepted: use a drive or a mounted folder".to_owned());
    }
    let folder = PathBuf::from(path);
    if !folder.is_absolute() {
        return Err("the folder must be given with its whole path".to_owned());
    }
    if !folder.is_dir() {
        return Err("there is no such folder".to_owned());
    }
    Ok(folder)
}

/// How two folders lie to each other.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Overlap {
    /// One folder (the same place after symlinks and case, where the system can say; the words themselves where it
    /// cannot).
    Same,
    /// One of them lies inside the other: the engine reads the inner one as an area of the outer one.
    Nested,
}

fn overlap(a: &Path, b: &Path) -> Option<Overlap> {
    let (x, y) = match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => (x, y),
        _ => (a.to_path_buf(), b.to_path_buf()),
    };
    if x == y {
        Some(Overlap::Same)
    } else if x.starts_with(&y) || y.starts_with(&x) {
        Some(Overlap::Nested)
    } else {
        None
    }
}

impl ConfigVaults {
    /// The name of another vault whose folder is `folder` or lies inside or around it, if there is one: two names
    /// for one folder would count its tasks twice and let a move or a write of one be seen by the other, and a vault
    /// inside another is read by it as an area, so its tasks are counted twice as well. `except` is the vault that is
    /// changed.
    fn vault_at(&self, next: &FileConfig, folder: &Path, except: &str) -> Option<Overlap> {
        let main = next.vault.clone().or_else(|| self.env.path("TASKS_VAULT"));
        let mut found = None;
        if except != config::MAIN_VAULT {
            found = main.as_deref().and_then(|m| overlap(m, folder));
        }
        for v in next.vaults.iter().filter(|v| v.name != except) {
            match overlap(&v.path, folder) {
                Some(Overlap::Same) => return Some(Overlap::Same),
                Some(o) => found = Some(o),
                None => {}
            }
        }
        found
    }
}

const FOLDER_TAKEN: &str = "another vault reads this folder already";
const FOLDER_NESTED: &str = "another vault reads a folder inside or around this one";

fn refusal(o: Overlap) -> String {
    match o {
        Overlap::Same => FOLDER_TAKEN,
        Overlap::Nested => FOLDER_NESTED,
    }
    .to_owned()
}

impl ConfigVaults {
    /// An engine process for one upload, in the vault that is read now: a copy may take long, which the engine that
    /// answers the page must not.
    async fn upload_engine(&self) -> Result<Arc<dyn Engine>, String> {
        let settings = self.fresh()?;
        let policy = self.policy_for(settings.active_name())?;
        let file = settings.effective();
        let setup = discover(&file, &self.env)
            .await
            .map_err(|e| e.to_string())?;
        let mut cfg = cli_config_from_setup(&setup, self.env.clone().pass(file.app.engine_vars()));
        cfg.timeout = UPLOAD_COPY_TIMEOUT;
        let engine: Arc<dyn Engine> = Arc::new(CliEngine::new(cfg));
        Ok(crate::released::guarded(engine, &policy, &setup.vault.value).0)
    }

    /// The command line for a run of test sheets, in the vault that is read now.
    async fn sheet_command(&self) -> Result<crate::sheetrun::SheetCommand, String> {
        let file = self.fresh()?;
        let state = engine_state(&file.effective(), &self.env, AreaCheck::Now).await;
        let state = self.admitted(state, file.active_name()).await?;
        match (state.nvim, state.script, state.vault) {
            (Some(nvim), Some(script), Some(vault)) => Ok(crate::sheetrun::SheetCommand {
                // A sheet is real editing (file types, syntax, plugins): the Neovim of the bundle cannot do that.
                nvim: crate::bundle::editor_nvim(nvim, &self.env)
                    .ok_or_else(|| "a run of test sheets needs a full Neovim on PATH".to_owned())?,
                script,
                vault,
                lib_dir: state.lib_dir,
                extra_areas: state.extra_areas,
            }),
            _ => {
                if let Some(note) = &state.note {
                    eprintln!("note: no run of test sheets: {note}");
                }
                Err(format!(
                    "the engine is not ready ({})",
                    state.status.problem.unwrap_or("engine_unavailable")
                ))
            }
        }
    }
}

impl crate::allvaults::VaultEngines for ConfigVaults {
    fn names(&self) -> Vec<String> {
        self.list().vaults.into_iter().map(|v| v.name).collect()
    }

    fn engine<'a>(
        &'a self,
        name: &'a str,
    ) -> BoxFuture<'a, Result<Arc<dyn crate::engine::Engine>, String>> {
        Box::pin(async move {
            let mut next = self.fresh()?;
            next.active = (name != config::MAIN_VAULT).then(|| name.to_owned());
            // Only for this question: nothing is written, the vault that is read stays.
            let state = engine_state(&next.effective(), &self.env, AreaCheck::Now).await;
            let state = self.admitted(state, name).await?;
            if let (Some(engine), Some(vault)) = (&state.engine, &state.vault) {
                let policy = self.policy_for(name)?;
                return Ok(crate::released::guarded(Arc::clone(engine), &policy, vault).0);
            }
            state.engine.ok_or_else(|| {
                if let Some(note) = &state.note {
                    eprintln!("note: vault {name:?} cannot be read: {note}");
                }
                format!(
                    "this vault cannot be read ({})",
                    state.status.problem.unwrap_or("engine_unavailable")
                )
            })
        })
    }
}

impl crate::crossvault::OtherVaults for ConfigVaults {
    fn others(&self) -> Vec<(String, String)> {
        let list = self.list();
        list.vaults
            .into_iter()
            .filter(|v| v.name != list.active)
            .map(|v| (v.name, v.label))
            .collect()
    }

    fn engine<'a>(
        &'a self,
        name: &'a str,
    ) -> BoxFuture<'a, Result<Arc<dyn crate::engine::Engine>, String>> {
        crate::allvaults::VaultEngines::engine(self, name)
    }
}

/// The settings the engine of a new list of variables starts with: those the hub reads now (`reading`, as it holds
/// them), with the new list. Not the file as it is on disk: a change made there by hand meanwhile (another folder of the
/// active vault, another main vault or lib.nvim) is taken when a vault is chosen, not by the way of a list of variables.
fn started_with(reading: &FileConfig, names: Vec<String>) -> FileConfig {
    let mut started = reading.clone();
    started.app.engine_vars = Some(names);
    started
}

impl crate::enginevars::EngineVarsAdmin for ConfigVaults {
    fn list(&self) -> Vec<(String, bool)> {
        self.current()
            .app
            .engine_vars()
            .into_iter()
            .map(|name| {
                let set = self.env.is_set(&name);
                (name, set)
            })
            .collect()
    }

    fn set(&self, names: Vec<String>) -> BoxFuture<'_, Result<VaultTarget, String>> {
        Box::pin(async move {
            let _one = self.gate.lock().await;
            config::valid_engine_vars(&names)?;
            let reading = self.current();
            let mut next = self.fresh()?;
            next.app.engine_vars = Some(names.clone());
            let started = started_with(&reading, names);
            let state = engine_state(&started.effective(), &self.env, AreaCheck::Later).await;
            let state = self.admitted(state, reading.active_name()).await?;
            let Some(engine) = state.engine else {
                if let Some(note) = &state.note {
                    eprintln!("note: the engine with the new variables does not start: {note}");
                }
                return Err(format!(
                    "the engine does not start with these variables ({}); nothing was changed",
                    state.status.problem.unwrap_or("engine_unavailable")
                ));
            };
            let policy = self.policy_for(reading.active_name())?;
            self.keep(next, false)?;
            Ok(VaultTarget {
                engine: Some(engine),
                status: state.status,
                vault: state.vault,
                policy: Some(policy),
            })
        })
    }

    fn restart(&self) -> BoxFuture<'_, Result<VaultTarget, String>> {
        Box::pin(async move {
            let _one = self.gate.lock().await;
            let reading = self.current();
            let state = engine_state(&reading.effective(), &self.env, AreaCheck::Later).await;
            let state = self.admitted(state, reading.active_name()).await?;
            // An engine that refuses the vault for its marker file is taken: the one before refuses it as well.
            let Some(engine) = state.serving() else {
                if let Some(note) = &state.note {
                    eprintln!("note: the engine does not start anew: {note}");
                }
                return Err(format!(
                    "the engine does not start anew ({}); the one before still answers",
                    state.status.problem.unwrap_or("engine_unavailable")
                ));
            };
            let policy = self.policy_for(reading.active_name())?;
            Ok(VaultTarget {
                engine: Some(engine),
                status: state.status,
                vault: state.vault,
                policy: Some(policy),
            })
        })
    }
}

impl VaultAdmin<VaultTarget> for ConfigVaults {
    fn list(&self) -> VaultList {
        let file = self.current();
        let mut vaults = Vec::new();
        let main = file.vault.clone().or_else(|| self.env.path("TASKS_VAULT"));
        if let Some(path) = main {
            vaults.push(VaultInfo {
                name: config::MAIN_VAULT.to_owned(),
                label: label_of(&path, config::MAIN_VAULT),
                main: true,
            });
        }
        vaults.extend(file.vaults.iter().map(|v| VaultInfo {
            name: v.name.clone(),
            label: label_of(&v.path, &v.name),
            main: false,
        }));
        VaultList {
            active: file.active_name().to_owned(),
            vaults,
        }
    }

    fn add<'a>(&'a self, name: &'a str, path: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let _one = self.gate.lock().await;
            config::valid_vault_name(name).map_err(|why| format!("the name {why}"))?;
            let folder = checked_folder(path)?;
            let mut next = self.fresh()?;
            // The vault the hub reads keeps its entry in memory whatever the file says: its name is taken too, and it
            // counts against the limit.
            let reading = self.current();
            let held = reading
                .active
                .as_deref()
                .and_then(|active| reading.vaults.iter().find(|v| v.name == active))
                .filter(|v| !next.vaults.iter().any(|n| n.name == v.name));
            if next.vaults.iter().any(|v| v.name == name) || held.is_some_and(|v| v.name == name) {
                return Err("a vault of this name is there already".to_owned());
            }
            if next.vaults.len() + usize::from(held.is_some()) >= config::MAX_VAULTS {
                return Err(format!("at most {} vaults", config::MAX_VAULTS));
            }
            if next.vaults.len() >= config::MAX_VAULTS {
                return Err(format!("at most {} vaults", config::MAX_VAULTS));
            }
            if let Some(o) = self.vault_at(&next, &folder, name) {
                return Err(refusal(o));
            }
            next.vaults.push(config::VaultEntry {
                name: name.to_owned(),
                path: folder,
            });
            self.keep(next, false)
        })
    }

    fn remove<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            let _one = self.gate.lock().await;
            let mut next = self.fresh()?;
            // The vault the hub reads now, not only the one the file names: a hand edit may have moved `active`.
            if next.active_name() == name || self.current().active_name() == name {
                return Err("the vault that is read cannot be removed".to_owned());
            }
            let before = next.vaults.len();
            next.vaults.retain(|v| v.name != name);
            if next.vaults.len() == before {
                return Err("there is no vault of this name".to_owned());
            }
            self.keep(next, false)
        })
    }

    fn update<'a>(
        &'a self,
        name: &'a str,
        path: &'a str,
    ) -> BoxFuture<'a, Result<Option<VaultTarget>, String>> {
        Box::pin(async move {
            let _one = self.gate.lock().await;
            let folder = checked_folder(path)?;
            let mut next = self.fresh()?;
            let reading = self.current();
            let is_read = reading.active_name() == name;
            if let Some(o) = self.vault_at(&next, &folder, name) {
                return Err(refusal(o));
            }
            if name == config::MAIN_VAULT {
                next.vault = Some(folder);
            } else {
                match next.vaults.iter_mut().find(|v| v.name == name) {
                    Some(entry) => entry.path = folder,
                    // The vault that is read keeps its entry in memory whatever the file says of it now.
                    None if is_read => {
                        let Some(held) = reading.vaults.iter().find(|v| v.name == name) else {
                            return Err("there is no vault of this name".to_owned());
                        };
                        next.vaults.push(config::VaultEntry {
                            name: held.name.clone(),
                            path: folder,
                        });
                    }
                    None => return Err("there is no vault of this name".to_owned()),
                }
            }
            if !is_read {
                self.keep(next, false)?;
                return Ok(None);
            }
            // The vault the hub reads moved: the engine is set up for the new folder first, and nothing changes
            // when that does not work.
            next.active = reading.active.clone();
            let state = engine_state(&next.effective(), &self.env, AreaCheck::Now).await;
            let state = self.admitted(state, name).await?;
            let Some(engine) = state.engine else {
                if let Some(note) = &state.note {
                    eprintln!("note: vault {name:?} cannot be read from its new folder: {note}");
                }
                return Err(format!(
                    "this vault cannot be read there ({})",
                    state.status.problem.unwrap_or("engine_unavailable")
                ));
            };
            let policy = self.policy_for(name)?;
            self.keep(next, true)?;
            Ok(Some(VaultTarget {
                engine: Some(engine),
                status: state.status,
                vault: state.vault,
                policy: Some(policy),
            }))
        })
    }

    fn select<'a>(&'a self, name: &'a str) -> BoxFuture<'a, Result<VaultTarget, String>> {
        Box::pin(async move {
            let _one = self.gate.lock().await;
            let mut next = self.fresh()?;
            if name == config::MAIN_VAULT {
                next.active = None;
            } else if next.vaults.iter().any(|v| v.name == name) {
                next.active = Some(name.to_owned());
            } else {
                return Err("there is no vault of this name".to_owned());
            }
            let state = engine_state(&next.effective(), &self.env, AreaCheck::Now).await;
            let state = self.admitted(state, name).await?;
            let Some(engine) = state.engine else {
                // The terminal of whoever runs the hub gets the whole reason (it may hold paths).
                if let Some(note) = &state.note {
                    eprintln!("note: vault {name:?} cannot be read: {note}");
                }
                return Err(format!(
                    "this vault cannot be read ({})",
                    state.status.problem.unwrap_or("engine_unavailable")
                ));
            };
            let policy = self.policy_for(name)?;
            self.keep(next, true)?;
            Ok(VaultTarget {
                engine: Some(engine),
                status: state.status,
                vault: state.vault,
                policy: Some(policy),
            })
        })
    }
}

impl ConfigVaults {
    /// The folder of the engine the settings name by hand (`engine_dir`), if they do.
    pub(crate) fn engine_dir(&self) -> Option<PathBuf> {
        self.current().engine_dir
    }

    /// The vault of the first start (the page chose it in the folder dialog, the hub checked it): it becomes the main
    /// vault and the one that is read. Kept even when the engine cannot read it yet (Neovim is missing, say): the page
    /// then shows the next step. Only the first start asks this (the route checks that the hub is not set up).
    pub(crate) async fn set_first_vault(
        &self,
        folder: PathBuf,
    ) -> Result<(VaultTarget, Option<PathBuf>), String> {
        let _one = self.gate.lock().await;
        let mut next = self.fresh()?;
        if let Some(o) = self.vault_at(&next, &folder, config::MAIN_VAULT) {
            return Err(refusal(o));
        }
        next.vault = Some(folder);
        next.active = None;
        let policy = self.policy_for(config::MAIN_VAULT)?;
        let state = engine_state(&next.effective(), &self.env, AreaCheck::Now).await;
        let state = self.admitted(state, config::MAIN_VAULT).await?;
        if let Some(note) = &state.note {
            eprintln!("note: the vault of the first start cannot be read yet: {note}");
        }
        self.keep(next, true)?;
        Ok((first_target(&state, policy), state.nvim.clone()))
    }

    /// The Neovim of the first start (the page chose it in the file dialog, the hub probed it): kept in the settings,
    /// and the engine of the vault that is read is set up again with it.
    pub(crate) async fn set_first_nvim(
        &self,
        nvim: PathBuf,
    ) -> Result<(VaultTarget, Option<PathBuf>), String> {
        let _one = self.gate.lock().await;
        let mut next = self.fresh()?;
        let reading = self.current();
        next.nvim = Some(nvim);
        next.active = reading.active.clone();
        let policy = self.policy_for(next.active_name())?;
        let state = engine_state(&next.effective(), &self.env, AreaCheck::Now).await;
        let state = self.admitted(state, next.active_name()).await?;
        if let Some(note) = &state.note {
            eprintln!("note: the vault cannot be read with the Neovim of the first start: {note}");
        }
        self.keep(next, false)?;
        Ok((first_target(&state, policy), state.nvim.clone()))
    }
}

/// What the hub reads after a step of the first start: the engine when it works, else the problem that is left.
fn first_target(state: &EngineState, policy: Arc<AreaPolicy>) -> VaultTarget {
    VaultTarget {
        engine: state.serving(),
        status: state.status.clone(),
        vault: state.engine.as_ref().and(state.vault.clone()),
        policy: Some(policy),
    }
}

/// The data classes the hub starts with: those of the vault the settings name as the one that is read.
fn start_policy(dir: &Path, env: &Env, file: &FileConfig) -> Result<Arc<AreaPolicy>, String> {
    let server = crate::released::is_server(env);
    Classes::load(dir)
        .map(|classes| Arc::new(classes.for_vault(file.active_name()).all_released(server)))
        .map_err(|e| e.to_string())
}

/// The names of the areas the engine knows.
pub(crate) async fn area_names(engine: &dyn Engine) -> Result<Vec<String>, String> {
    let reply = engine
        .call(Calls::Areas, None)
        .await
        .map_err(|e| e.to_string())?;
    let doc: Value = serde_json::from_str(&reply.text).map_err(|e| e.to_string())?;
    Ok(doc["areas"]
        .as_array()
        .map_or(&[][..], Vec::as_slice)
        .iter()
        .filter_map(|a| a["name"].as_str().map(str::to_owned))
        .collect())
}

/// The browser tests pair a phone in nearly every test of `ui/e2e/mobile.spec.ts`, and pairing, challenge and device
/// session share one guard of appkit (`exchange_max`, 10 per minute): a file of them run on its own went past it, and
/// the last phone got 429 instead of the 401 of its revoked key. A debug build, which is never shipped (the browser
/// tests run one), takes a larger number from `TASKS_DESKTOP_TEST_EXCHANGE_MAX`; a release build ignores it, and the
/// guard of an installed hub stays as it is.
fn test_exchange_max(env: &Env) -> Option<usize> {
    if !cfg!(debug_assertions) {
        return None;
    }
    let value = env.get("TASKS_DESKTOP_TEST_EXCHANGE_MAX")?.to_str()?;
    value.parse().ok().filter(|n| (1..=10_000).contains(n))
}

/// The keyring the password of the mail account is kept in: the system's (none on a system the kit has none for). A
/// debug build, which is never shipped, keeps it in memory instead when `TASKS_DESKTOP_TEST_KEYRING` is `memory`: the
/// browser tests set an account up through the page, and their hub must never write into the keyring of the machine
/// it runs on (the entry of the real hub has the same name). A release build ignores the variable.
fn mail_keyring(env: &Env) -> Option<Arc<dyn appkit_keyring::SecretStore>> {
    let memory = cfg!(debug_assertions)
        && env
            .get("TASKS_DESKTOP_TEST_KEYRING")
            .is_some_and(|v| v == "memory");
    if memory {
        return Some(Arc::new(appkit_keyring::MemoryStore::new()));
    }
    appkit_keyring::SystemStore::new()
        .ok()
        .map(|store| Arc::new(store) as Arc<dyn appkit_keyring::SecretStore>)
}

/// The client of the calendar links. A debug build may be told (`TASKS_DESKTOP_TEST_CALENDAR_ROOT`, the PEM file of a
/// test certificate) to trust a server of the tests on this machine; a release build never is.
fn calendar_fetch(env: &Env) -> Result<crate::calendars::NetFetch, String> {
    let test_root = cfg!(debug_assertions)
        .then(|| env.path("TASKS_DESKTOP_TEST_CALENDAR_ROOT"))
        .flatten();
    let roots = match &test_root {
        Some(path) => vec![std::fs::read(path)
            .map_err(|_| "the test certificate of the calendar links cannot be read".to_owned())?],
        None => Vec::new(),
    };
    crate::calendars::NetFetch::new(&roots, test_root.is_some())
}

/// Run the server until Ctrl-C.
///
/// # Errors
///
/// A text for the person at the terminal: what is missing or in the way.
pub async fn serve(opts: ServeOptions) -> Result<(), String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    let file = config::load_file(&dir).map_err(|e| e.to_string())?;
    let want = wanted_port(&opts, &file, &env)?;

    // Held from this question until the record is written: two starts at once with the wanted port taken by a stranger
    // would each bring up a hub on a port of its own.
    let starting = appkit_hub::instance::start_lock(&dir).await?;
    if let Some(other) = running_hub(&dir).await {
        return Err(format!(
            "a hub is already running (port {}, process {})",
            other.port, other.pid
        ));
    }

    // A file that cannot be read stops the start: a typo must not turn
    // into "everything unclassified" without anyone seeing it.
    let policy = start_policy(&dir, &env, &file)?;

    // No other hub runs here: what earlier programs unpacked can go.
    crate::bundle::sweep_earlier(&env);

    let state = engine_state(&file.effective(), &env, AreaCheck::Later).await;
    // A server waits for the areas before it serves: a vault with one that is not released is never read.
    let state = only_released(state, &policy).await;
    if let Some(note) = &state.note {
        eprintln!("{note}");
    }
    // The areas without a data class are named by the runtime, once it has read them (`spawn_area_look`).
    let status = state.status.clone();

    // Counts per day of how the interface is used (see `tasks-hub usage`).
    let usage = Arc::new(crate::usage::UsageLog::open(Some(dir.join("usage.json"))));

    // The interface is part of the binary. `TASKS_HUB_UI_DIR` names a built
    // folder to use instead (development: no rebuild of the binary).
    let ui = match env.path("TASKS_HUB_UI_DIR") {
        Some(dir) => match crate::ui::UiFiles::load(&dir) {
            Ok(files) => files,
            Err(e) => {
                eprintln!(
                    "note: the interface in {} cannot be used: {e}",
                    dir.display()
                );
                crate::ui::UiFiles::embedded()
            }
        },
        None => crate::ui::UiFiles::embedded(),
    };

    let control = Secret::generate(TOKEN_BYTES).map_err(|e| e.to_string())?;
    let instance = Secret::generate(CODE_BYTES).map_err(|e| e.to_string())?;
    let make_cfg = |port: u16| ServerConfig {
        addr: std::net::SocketAddr::from(([127, 0, 0, 1], port)),
        // A watcher replaces the one-second life of a snapshot; the age that
        // is left is a net, not the way a change is seen.
        limits: Limits {
            snapshot_max_age: state.vault.as_ref().map(|_| Duration::from_secs(120)),
            exchange_max: test_exchange_max(&env).unwrap_or(Limits::default().exchange_max),
            ..Limits::default()
        },
        clock: Arc::new(SystemClock::new()),
        pairing_ttl: Duration::from_secs(60),
        control_secret: control.clone(),
        instance: instance.clone(),
        status: status.clone(),
        engine: state.serving(),
        policy: Arc::clone(&policy),
        watch: state.vault.clone().map(|vault| WatchConfig {
            vault,
            refresh: RefreshOptions::default(),
        }),
        ui: ui.clone(),
        usage: Some(Arc::clone(&usage)),
        // The phones paired with a key of their own (tasks-mobile): kept beside the settings, outlives a restart.
        devices: Some(dir.join("devices.json")),
    };
    // The port is part of the origin, so the wanted one is tried first. When
    // it is taken the server still starts, on another port, and says so:
    // the page then has another origin and its stored state does not carry over.
    // For a file the person reads: the Neovim of the bundle has no runtime to edit with.
    let nvim = state
        .nvim
        .clone()
        .and_then(|nvim| crate::bundle::editor_nvim(nvim, &env));
    let attach_dirs = file.app.attach_dirs.clone();
    let upload_max_bytes = file.app.upload_max_bytes();
    let send_at = file.app.send_at().to_owned();
    let scheduler = scheduler_of(&file, &env, dir.join("schedule.json"));
    // The people of an `internal` meeting reach a paired phone only when the settings release them.
    let internal_people = file
        .app
        .meetings
        .as_ref()
        .and_then(|m| m.internal_people)
        .unwrap_or(false);
    // The previews of meetings and the sequences of their invitations, beside the settings (never in a vault); the
    // address to join of an `internal` meeting leaves the hub in an invitation under the same switch as in a mail.
    let meeting_files = Arc::new(
        crate::meetings::MeetingFiles::in_dir(&dir, scheduler.internal_links)
            .with_internal_people(internal_people),
    );
    let config_vaults = Arc::new(ConfigVaults::new(dir.clone(), env.clone(), file));
    let all_vaults = Arc::new(crate::allvaults::AllVaultsCheck::new(
        Arc::clone(&config_vaults) as Arc<dyn crate::allvaults::VaultEngines>,
    ));
    let for_sheets = Arc::clone(&config_vaults);
    let testing = Arc::new(crate::testing_link::TestingLink::new(dir.clone()));
    let sheet_run = Arc::new(crate::sheetrun::SheetRunJob::new(Arc::new(
        crate::sheetrun::SystemSheetRunner {
            command: Arc::new(move || {
                let vaults = Arc::clone(&for_sheets);
                Box::pin(async move { vaults.sheet_command().await })
            }),
            limits: crate::sheetrun::SheetLimits::default(),
        },
    )));
    let for_uploads = Arc::clone(&config_vaults);
    let upload_engine: server::UploadEngine = Arc::new(move || {
        let vaults = Arc::clone(&for_uploads);
        Box::pin(async move { vaults.upload_engine().await })
    });
    // There without Neovim too: the first start asks for the vault in the folder dialog before Neovim is looked for.
    let opener = Arc::new(crate::editor::HubOpener::new(nvim.clone(), env.clone()));
    let first_start: Arc<dyn crate::firststart::FirstStart> =
        Arc::new(crate::firststart::HubFirstStart {
            vaults: Arc::clone(&config_vaults),
            opener: Arc::clone(&opener),
            env: env.clone(),
        });
    let settings_gate = config_vaults.gate();
    let engine_vars_admin: Arc<dyn crate::enginevars::EngineVarsAdmin> =
        Arc::clone(&config_vaults) as Arc<dyn crate::enginevars::EngineVarsAdmin>;
    let other_vaults = Arc::clone(&config_vaults) as Arc<dyn crate::crossvault::OtherVaults>;
    let vaults: Arc<dyn VaultAdmin<VaultTarget>> = config_vaults;
    let snapshot_root = env.path("REPOS_DIR");
    let upload_dir = dir.join("uploads");
    // The repo tiles of this device, beside config.json: read once, then held and written by the hub alone.
    let repos = Arc::new(crate::repos::Store::open(&dir));
    // The state of those repos (their checkout, the CI of their newest push): `git` and `gh` as found on the `PATH`
    // of this start; one that is missing is said by the view, it stops nothing.
    let repo_tools = crate::repos::status::SystemTools::on_path(
        env.get("PATH").map(std::ffi::OsString::as_os_str),
    );
    // `TASKS_DESKTOP_NO_GH` (any value): GitHub is never asked, the view shows the checkouts only.
    let repo_tools = if env.get("TASKS_DESKTOP_NO_GH").is_some() {
        repo_tools.without_gh()
    } else {
        repo_tools
    };
    let repo_tools = Arc::new(repo_tools);
    let phone_tools: Arc<dyn crate::repos::status::Tools> = repo_tools.clone();
    let repo_status = Arc::new(crate::repos::status::Status::new(repo_tools));
    // The vault follows its server, with the same `git`.
    let vault_sync = Arc::new(crate::vault_sync::VaultSync::from_env(&env));
    // A phone through Tailscale Serve (`tailscale serve` forwards https://<name> to this loopback port): only when the
    // person named the machine; a name that is not one stops the start here, said plainly.
    let tailnet = tailnet_name(&env)?;
    // Web Push to the paired phones: the key and the subscriptions beside the settings (push-key.json, push.json), and
    // what was told (notices.json). A file that cannot be read stops the start, rather than a new key no phone knows.
    let push = server::HubPush {
        push: Arc::new(
            appkit_hub::push::Push::open(&dir, Arc::new(appkit_hub::push_net::NetPush::new()?))
                .map_err(|e| format!("push: {e}"))?,
        ),
        notices: Arc::new(
            crate::notices::Notices::open(Some(dir.join("notices.json"))).with_send_at(&send_at),
        ),
        scheduler: Some(Arc::new(scheduler)),
    };
    // The mail account: `mail` of the settings, its password in the keyring of the system (none on a system the kit
    // has no keyring for: the page says so). Read once here; the page changes it through the routes.
    let mail_account = {
        let file =
            crate::smtp::SettingsFile::new(dir.clone()).with_gate(Arc::clone(&settings_gate));
        let secrets = mail_keyring(&env);
        tokio::task::spawn_blocking(move || {
            Arc::new(crate::smtp::SmtpAccount::open(Arc::new(file), secrets))
        })
        .await
        .map_err(|_| "mail account: the start stopped unexpectedly".to_owned())?
    };
    let time_export = Arc::new(crate::time_export::TimeExport::new(
        dir.clone(),
        Arc::clone(&settings_gate),
    ));
    let time_feed = Arc::new(crate::time_feed::TimeFeed::new(
        dir.clone(),
        Arc::clone(&settings_gate),
        mail_keyring(&env),
    ));
    let calendars = Arc::new(crate::calendars::Calendars::new(
        Arc::new(crate::calendars::SettingsFile::new(
            dir.clone(),
            Arc::clone(&settings_gate),
        )),
        mail_keyring(&env),
        Arc::new(calendar_fetch(&env)?),
    ));
    let extras = || Extras {
        calendars: Some(Arc::clone(&calendars)),
        time_export: Some(Arc::clone(&time_export)),
        time_feed: Some(Arc::clone(&time_feed)),
        look_at_areas: true,
        tailnet: tailnet.clone(),
        push: Some(push.clone()),
        past_the_guard: Vec::new(),
        attach_dirs: attach_dirs.clone(),
        upload_dir: Some(upload_dir.clone()),
        upload_max_bytes: Some(upload_max_bytes),
        upload_engine: Some(Arc::clone(&upload_engine)),
        snapshot_root: snapshot_root.clone(),
        vaults: Some(Arc::clone(&vaults)),
        opener: Some(Arc::clone(&opener) as Arc<dyn crate::editor::FileOpener>),
        first_start: Some(Arc::clone(&first_start)),
        login: Some(Arc::new(crate::loginentry::SystemLoginEntry)),
        keep_running: Some(Arc::new(
            crate::keeprunning::SettingsFile::new(dir.clone())
                .with_gate(Arc::clone(&settings_gate)),
        )),
        // A hub on a server keeps cutting by class: its phones are not of this machine alone.
        phone_view: (!crate::released::is_server(&env)).then(|| {
            Arc::new(crate::phoneview::PhoneView::new(
                dir.clone(),
                phone_tools.clone(),
            ))
        }),
        brief_mine: Some(Arc::new(crate::briefmine::Mine::new(dir.clone()))),
        reading: Some(Arc::new(
            crate::reading::SettingsFile::new(dir.clone()).with_gate(Arc::clone(&settings_gate)),
        )),
        cloud: Some(Arc::new(
            crate::cloud::Cloud::of_machine(dir.clone(), &env)
                .with_gate(Arc::clone(&settings_gate)),
        )),
        engine_vars: Some(Arc::clone(&engine_vars_admin)),
        takt: Some(Arc::new(crate::takt::Installed::new(env.clone()))),
        // ai-desktop as the discovery of appkit finds it (its manifest, its hub.json), read anew on each request.
        family: Some(Arc::new(crate::family::Discovered::new(env.clone()))),
        // A task handed to an agent goes to the job intake of the running ai-desktop.
        agent: Some(Arc::new(crate::agent::AiDesktop::new(env.clone()))),
        all_vaults: Some(Arc::clone(&all_vaults)),
        other_vaults: Some(Arc::clone(&other_vaults)),
        sheet_run: Some(Arc::clone(&sheet_run)),
        testing: Some(Arc::clone(&testing)),
        repos: Some(Arc::clone(&repos)),
        repo_status: Some(Arc::clone(&repo_status)),
        vault_sync: Some(Arc::clone(&vault_sync)),
        // The mail account of the settings; until it is set up (`ready`) the route of the reminders by e-mail shows the
        // mail and says that it cannot be sent, and the scheduler sends no mail.
        mail: Some(Arc::clone(&mail_account) as Arc<dyn crate::mail::Transport>),
        mail_account: Some(Arc::clone(&mail_account)),
        meetings: Some(Arc::clone(&meeting_files)),
    };
    let running = match server::start_with(make_cfg(want), extras()).await {
        Ok(r) => r,
        Err(e) if e.kind() == std::io::ErrorKind::AddrInUse => {
            // Another hub of this app on the port is "already running", not a
            // reason for a second one: one the check above does not know of
            // (it was started against another config folder).
            if appkit_hub::instance::hello_of(want, &crate::IDENTITY)
                .await
                .is_some()
            {
                return Err(format!("a hub is already running on port {want}"));
            }
            eprintln!("note: port {want} is in use, using a free port; the origin changes");
            server::start_with(make_cfg(0), extras())
                .await
                .map_err(|e| e.to_string())?
        }
        Err(e) => return Err(e.to_string()),
    };
    let port = running.addr().port();

    let record = HubRecord {
        app: APP_NAME.to_owned(),
        port,
        pid: std::process::id(),
        version: crate::VERSION.to_owned(),
        instance: running.instance().to_owned(),
    };
    let written = registry::write_secret(&dir, &control.to_hex())
        .and_then(|()| registry::write_record(&dir, &record));
    if let Err(e) = written {
        // Leave nothing half written behind, and do not serve unannounced.
        registry::remove_secret(&dir);
        registry::remove_record(&dir);
        running.shutdown().await;
        return Err(e.to_string());
    }
    // A later start now finds this hub through its record.
    drop(starting);

    println!(
        "{} hub {} on http://127.0.0.1:{port}/",
        crate::IDENTITY.app,
        crate::VERSION
    );
    println!(
        "run `{} open` for a pairing link; Ctrl-C stops the hub",
        crate::IDENTITY.binary
    );

    // On the heap: the future of `serve` is polled on the main thread, whose stack (1 MB on Windows) a debug build
    // already fills; what waits here must not add to it.
    Box::pin(wait_until_over(&running, &dir, &env)).await;
    forget_own(&dir, &record.instance, &control.to_hex());
    running.shutdown().await;
    Ok(())
}

/// Take away the files of the hub that ends: its record and its control secret, nothing of a next hub. A next hub that
/// a `start` brought up while this one ends writes its secret before its record; while `hub.json` still names this
/// hub, only a secret that is still this hub's own goes.
fn forget_own(dir: &Path, instance: &str, secret_hex: &str) {
    registry::remove_own_with_secret(dir, instance, Some(secret_hex));
}

/// Ask the running hub for a pairing code and return the link for it.
///
/// # Errors
///
/// A request of this program to the running hub with the control secret: only after the hub on the port of
/// `hub.json` said it is this hub (same app, same instance id), so the secret goes nowhere else.
async fn control_post(path: &str, body: &str) -> Result<(u16, Value), String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    let record = registry::read_record(&dir)
        .map_err(|e| e.to_string())?
        .ok_or("no hub is running (no hub.json)")?;
    if record.app != APP_NAME {
        return Err("hub.json is not from this app".to_owned());
    }
    let secret = registry::read_secret(&dir)
        .map_err(|e| e.to_string())?
        .ok_or("no control secret: the hub is not running")?;

    // The secret goes only to the process that says it is this hub.
    let hello = client::request(record.port, "GET", &crate::IDENTITY.route("hello"), &[], "")
        .await
        .map_err(|e| format!("the hub does not answer on port {}: {e}", record.port))?;
    let doc: Value = serde_json::from_str(&hello.body).map_err(|_| "not a hub on that port")?;
    if doc["app"] != APP_NAME || doc["instance"].as_str() != Some(record.instance.as_str()) {
        return Err(format!(
            "port {} is not the hub of hub.json (a stale file, or another program)",
            record.port
        ));
    }

    let auth = format!("Bearer {secret}");
    let reply = client::request(
        record.port,
        "POST",
        path,
        &[
            ("Content-Type", "application/json"),
            ("Authorization", &auth),
        ],
        body,
    )
    .await
    .map_err(|e| e.to_string())?;
    let doc: Value = serde_json::from_str(&reply.body).unwrap_or(Value::Null);
    Ok((reply.status, doc))
}

/// The port of the running hub, from `hub.json`.
fn running_port() -> Result<u16, String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    Ok(registry::read_record(&dir)
        .map_err(|e| e.to_string())?
        .ok_or("no hub is running (no hub.json)")?
        .port)
}

/// The name of this machine in the tailnet (`TASKS_DESKTOP_TAILNET`), if the person set one.
///
/// # Errors
///
/// A name that is not a plain host name.
pub fn tailnet_name(env: &Env) -> Result<Option<String>, String> {
    let Some(value) = env.get(crate::config::TAILNET_VAR) else {
        return Ok(None);
    };
    let name = value.to_string_lossy().trim().to_owned();
    if name.is_empty() {
        return Ok(None);
    }
    if crate::config::valid_tailnet_name(&name) {
        Ok(Some(name))
    } else {
        Err(format!(
            "{} must be the plain name of this machine in the tailnet, like pc.example.ts.net, not {name:?}",
            crate::config::TAILNET_VAR
        ))
    }
}

/// A pairing link for the running hub; with a tailnet name (`TASKS_DESKTOP_TAILNET`) also the link of the phone page
/// through Tailscale Serve (the same code: it is good once, for whichever link is opened first).
///
/// # Errors
///
/// A text for the person at the terminal.
pub async fn open() -> Result<String, String> {
    let code = pair_code().await?;
    let local = format!("http://127.0.0.1:{}/#pair={code}", running_port()?);
    Ok(match tailnet_name(&Env::from_process())? {
        Some(name) => format!(
            "{local}
phone through Tailscale: {}",
            tailnet_link(&name, &code)
        ),
        None => local,
    })
}

/// The port of the running hub and a new one-time pairing code for it: what the window of the shell (`tasks-app`)
/// needs to show the page paired, without a link that carries the code.
///
/// # Errors
///
/// As [`open`].
pub async fn window_pairing() -> Result<(u16, String), String> {
    let code = pair_code().await?;
    Ok((running_port()?, code))
}

/// A new one-time pairing code of the running hub.
async fn pair_code() -> Result<String, String> {
    let (status, doc) = control_post("/api/control/pair", "{}").await?;
    if status != 200 {
        return Err(format!("the hub refused the request (HTTP {status})"));
    }
    Ok(doc["code"]
        .as_str()
        .ok_or("the hub sent no code")?
        .to_owned())
}

/// `tasks-hub open --phone`: a pairing code for a phone through Tailscale Serve, as a QR code to scan with the
/// phone's camera (in the terminal, and with `window` in a terminal also as a picture in a window) and as a link.
///
/// # Errors
///
/// No tailnet name is set, or as [`open`].
pub async fn open_phone(window: bool) -> Result<(), String> {
    let env = Env::from_process();
    let Some(name) = tailnet_name(&env)? else {
        return Err(format!(
            "no tailnet name: set {}=<pc>.<tailnet>.ts.net, start the hub again, and let `tailscale serve` forward to it",
            crate::config::TAILNET_VAR
        ));
    };
    let link = tailnet_link(&name, &pair_code().await?);
    appkit_hub::phone::present_pairing(
        &app_dir(&env)?,
        &link,
        "Pair a phone with tasks",
        "Scan the code with the camera of the phone (or open the link there) within 60 seconds.",
        window,
    )
    .await
}

/// The link of the phone page through Tailscale Serve.
fn tailnet_link(name: &str, code: &str) -> String {
    format!("https://{name}/m/#pair={code}")
}

/// What `tasks-hub devices ...` is asked to do.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DevicesCommand {
    /// List the paired devices.
    List,
    /// Revoke one by its id.
    Revoke(String),
    /// Hide the private areas and those without a class from one, or show them again (`phoneview`).
    HidePrivate(String, bool),
    /// Set the level of one (`read`, `create`, `change`, `trigger`).
    Level(String, String),
}

/// The paired devices (phones) as lines for the terminal, or what revoking one did.
///
/// # Errors
///
/// A text for the person at the terminal.
pub async fn devices(command: DevicesCommand) -> Result<String, String> {
    match command {
        DevicesCommand::List => {
            let (status, doc) = control_post("/api/control/devices", "{}").await?;
            if status != 200 {
                return Err(format!("the hub refused the request (HTTP {status})"));
            }
            Ok(device_lines(&doc))
        }
        DevicesCommand::HidePrivate(id, hide) => {
            check_device_id(&id)?;
            let dir = app_dir(&Env::from_process())?;
            phone_view_of(&Env::from_process(), dir)
                .change(Some((&id, hide)), false, None)
                .map_err(|why| format!("not saved: {why}"))?;
            Ok(format!(
                "{id} {} the private areas and those without a class, from its next request on",
                if hide { "no longer sees" } else { "sees" }
            ))
        }
        DevicesCommand::Level(id, level) => {
            check_device_id(&id)?;
            if appkit_hub::devices::Level::parse(&level).is_none() {
                return Err(format!(
                    "not a level: {level} (read, create, change or trigger)"
                ));
            }
            let body = serde_json::json!({ "device": id, "level": level }).to_string();
            let (status, doc) = control_post("/api/control/devices/level", &body).await?;
            match (status, doc["set"].as_bool()) {
                (200, Some(true)) => Ok(format!(
                    "{id} is at {level} now, also in the sessions it has open"
                )),
                (200, _) => Err(format!("no device {id}")),
                _ => Err(format!("the hub refused the request (HTTP {status})")),
            }
        }
        DevicesCommand::Revoke(id) => {
            check_device_id(&id)?;
            let body = serde_json::json!({ "device": id }).to_string();
            let (status, doc) = control_post("/api/control/devices/revoke", &body).await?;
            match (status, doc["revoked"].as_bool()) {
                (200, Some(true)) => Ok(format!(
                    "revoked {id}: its sessions are closed; the device has to pair again"
                )),
                (200, _) => Err(format!("no device {id}")),
                _ => Err(format!("the hub refused the request (HTTP {status})")),
            }
        }
    }
}

/// A device id as the hub makes them (32 hex digits), before anything is sent.
fn check_device_id(id: &str) -> Result<(), String> {
    if id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f')) {
        Ok(())
    } else {
        Err(format!(
            "not a device id: {id} (tasks-hub devices lists them)"
        ))
    }
}

/// One line per device: id, name, level, when it was paired and last used (UTC days).
fn device_lines(doc: &Value) -> String {
    let day = |v: &Value| {
        v.as_u64().map_or_else(
            || "never".to_owned(),
            |secs| {
                let days = secs / 86_400;
                let (y, m, d) = civil_from_days(i64::try_from(days).unwrap_or(0));
                format!("{y:04}-{m:02}-{d:02}")
            },
        )
    };
    let list = doc["devices"].as_array().cloned().unwrap_or_default();
    if list.is_empty() {
        return "no paired devices".to_owned();
    }
    list.iter()
        .map(|d| {
            format!(
                "{}  {}  {}  paired {}  last used {}",
                d["id"].as_str().unwrap_or("?"),
                d["name"].as_str().unwrap_or("?"),
                d["level"].as_str().unwrap_or("?"),
                day(&d["paired"]),
                day(&d["last_used"]),
            )
        })
        .collect::<Vec<_>>()
        .join(
            "
",
        )
}

/// Year, month, day of a count of days since 1970-01-01 (Howard Hinnant's algorithm).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = u32::try_from(doy - (153 * mp + 2) / 5 + 1).unwrap_or(1);
    let m = u32::try_from(if mp < 10 { mp + 3 } else { mp - 9 }).unwrap_or(1);
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// What `tasks-hub areas ...` is asked to do.
#[derive(Debug, Clone)]
pub enum AreasCommand {
    /// Print a proposal; with `write` also keep it next to the real file.
    Propose { private: Vec<String>, write: bool },
    /// List the areas that have no data class.
    Check,
}

/// Run an `areas` command and return what to print.
///
/// # Errors
///
/// How often the interface was opened on each of the last `days` days: the
/// answer to "is it used every day".
///
/// # Errors
///
/// No config folder.
pub fn usage(days: u32) -> Result<String, String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    let path = dir.join("usage.json");
    if !path.is_file() {
        return Ok("no usage yet (nothing was opened while a hub ran)\n".to_owned());
    }
    let counted = crate::usage::read_days(&path);
    Ok(crate::usage::report(
        &counted,
        &crate::usage::today(),
        days.clamp(1, 366),
    ))
}

/// The link of `open --intent` and `open --task <id>`: a pairing link of the running hub that names the place the
/// page opens at (`crate::place`).
///
/// # Errors
///
/// A text for the person at the terminal.
pub async fn open_at(place: &crate::place::Place) -> Result<String, String> {
    let code = pair_code().await?;
    Ok(format!(
        "http://127.0.0.1:{}/#pair={code}{}",
        running_port()?,
        place.fragment()
    ))
}

/// Is this the link `open` prints: the loopback address, a port, `/#pair=` and
/// hex, after it at most the place of the page (`crate::place`), and nothing else a program could take as an
/// option or a path?
#[must_use]
pub fn is_own_link(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("http://127.0.0.1:") else {
        return false;
    };
    let Some((port, code)) = rest.split_once("/#pair=") else {
        return false;
    };
    let code = match code.split_once('&') {
        Some((code, place)) if crate::place::Place::read(place).is_some() => code,
        Some(_) => return false,
        None => code,
    };
    !port.is_empty()
        && port.len() <= 5
        && port.bytes().all(|b| b.is_ascii_digit())
        && !code.is_empty()
        && code.len() <= 128
        && code.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Open a link of `open` in the default browser. The link is the hub's own
/// (`http://127.0.0.1:<port>/#pair=<hex>`), and nothing else is passed.
///
/// # Errors
///
/// The link is not the hub's own, or the program that opens links could not
/// be started.
pub fn launch(url: &str) -> Result<(), String> {
    if !is_own_link(url) {
        return Err("the link is not the hub's own: not opened".to_owned());
    }
    // The port of the link is the only one the browser helper is allowed to open.
    let port = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|rest| rest.split_once('/'))
        .and_then(|(port, _)| port.parse::<u16>().ok())
        .ok_or("the link has no port: not opened")?;
    appkit_hub::browser::open(url, &[port])
}

/// `tasks-hub testing link <link>`: pair this hub with the testing hub (`crate::testing_link::pair`).
///
/// # Errors
///
/// No config folder, not a pairing link, or the testing hub refused.
pub async fn testing_link(text: &str) -> Result<String, String> {
    let dir = app_dir(&Env::from_process())?;
    crate::testing_link::pair(&dir, text).await
}

/// `tasks-hub testing unlink`: forget the pairing with the testing hub here.
///
/// # Errors
///
/// No config folder, or a file of the pairing cannot be removed.
pub fn testing_unlink() -> Result<String, String> {
    let dir = app_dir(&Env::from_process())?;
    crate::testing_link::unlink(&dir)
}

/// One document of the engine.
async fn engine_doc(
    engine: &dyn Engine,
    call: Method,
    params: Option<&Value>,
) -> Result<Value, String> {
    let reply = engine.call(call, params).await.map_err(|e| e.to_string())?;
    serde_json::from_str(&reply.text).map_err(|e| e.to_string())
}

/// Now in UTC as `YYYY-MM-DDTHH:MM:SSZ`.
fn utc_now() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let (y, m, d) = crate::usage::civil_from_days(i64::try_from(secs / 86_400).unwrap_or(0));
    let rest = secs % 86_400;
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        rest / 3600,
        rest % 3600 / 60,
        rest % 60
    )
}

/// What phones see, for a command: with the `git` of this machine.
fn phone_view_of(env: &Env, dir: PathBuf) -> crate::phoneview::PhoneView {
    let tools =
        crate::repos::status::SystemTools::on_path(env.get("PATH").map(std::ffi::OsStr::new));
    crate::phoneview::PhoneView::new(dir, Arc::new(tools))
}

/// Open a vault of the work for phones, or close it again (`tasks-hub phone work-vault`).
///
/// # Errors
///
/// No such folder, or the setting cannot be written.
pub fn phone_work_vault(vault: &Path, open: bool) -> Result<String, String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    phone_view_of(&env, dir)
        .work_vault(vault, open)
        .map_err(|why| format!("not saved: {why}"))?;
    Ok(if open {
        "paired phones see every area of this vault from their next request on; 'off' closes it again".to_owned()
    } else {
        "paired phones see the released areas of this vault only".to_owned()
    })
}

/// `tasks-hub phone export <file>`: write what a paired phone would be given (every area, or the released ones only:
/// `--without-private`, a server, a vault of the work not opened) as a
/// `tasks.phone_export` the phone opens as a file, read only. Asks the engine directly, as `areas` does; a running hub
/// is not needed. The file is written whole or not at all (a temporary file next to it, then renamed).
///
/// # Errors
///
/// No engine, an engine that fails, no data class at all, or a file that cannot be written.
pub async fn phone_export(target: &Path, without_private: bool) -> Result<String, String> {
    let env = Env::from_process();
    let (doc, _) = phone_document(&env, without_private).await?;
    let areas = doc["areas"].as_array().map_or(0, Vec::len);
    if areas == 0 {
        return Err(
            "no area is released for a phone (public or internal): nothing written; see tasks-hub areas propose"
                .to_owned(),
        );
    }
    let text = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
    let name = target
        .file_name()
        .ok_or_else(|| format!("not a file name: {}", target.display()))?;
    let mut temp_name = name.to_os_string();
    temp_name.push(".part");
    let temp = target.with_file_name(temp_name);
    std::fs::write(&temp, text).map_err(|e| format!("{}: {e}", temp.display()))?;
    std::fs::rename(&temp, target).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        format!("{}: {e}", target.display())
    })?;
    let tasks = doc["snapshot"]["tasks"].as_array().map_or(0, Vec::len);
    Ok(format!(
        "written: {} ({tasks} tasks in {areas} released areas; private and unclassified areas are left out)",
        target.display()
    ))
}

/// `tasks-hub phone mirror`: bring the repository of `mirror` in `config.json` to what a phone is given
/// ([`crate::mirror`]), the released areas only, whatever a paired phone sees.
///
/// # Errors
///
/// No engine, a vault of the work, or a repository that did not take it.
pub async fn phone_mirror() -> Result<String, String> {
    use crate::mirror::{Mirror, Outcome};
    let env = Env::from_process();
    let file = config::load_file(&app_dir(&env)?).map_err(|e| e.to_string())?;
    let Some(settings) = file.app.mirror else {
        return Ok(
            "no mirror is set (mirror in config.json: dir and remote): nothing done".to_owned(),
        );
    };
    let git = crate::repos::status::program_on(env.get("PATH").map(std::ffi::OsStr::new), "git")
        .ok_or("git was not found on the PATH")?;
    let mirror = Mirror::new(git, &settings)?;
    let (doc, vault) = phone_document(&env, true).await?;
    if vault.is_none_or(|vault| crate::vault_sync::of_tricentis(&vault, "")) {
        return Err("a vault of the work gets no mirror: nothing sent".to_owned());
    }
    Ok(match mirror.write(&doc).await? {
        Outcome::Same => "the mirror is up to date".to_owned(),
        Outcome::Written => "the mirror is written".to_owned(),
        Outcome::Fresh(gone) => format!(
            "the mirror began anew without {}: these areas are not released any more. The wishes of the phones were taken \
             along. The server may keep the old commits for a while; to be sure, delete the repository there and make a new one",
            gone.join(", ")
        ),
    })
}

/// What a paired phone would be given, as one document, and the vault it is of: every area, or the released ones only
/// (`without_private`, a server, a vault of the work not opened).
async fn phone_document(
    env: &Env,
    without_private: bool,
) -> Result<(Value, Option<PathBuf>), String> {
    let dir = app_dir(env)?;
    let file = config::load_file(&dir).map_err(|e| e.to_string())?;
    let state = engine_state(&file.effective(), env, AreaCheck::Now).await;
    let state = only_released(state, &start_policy(&dir, env, &file)?).await;
    let Some(engine) = state.engine else {
        return Err(format!(
            "the engine is not ready: {}",
            state.note.unwrap_or_default()
        ));
    };
    let policy = Classes::load(&dir)
        .map_err(|e| e.to_string())?
        .for_vault(file.active_name());
    let snapshot = engine_doc(engine.as_ref(), Calls::Snapshot, None).await?;
    let next = engine_doc(
        engine.as_ref(),
        Calls::Next,
        Some(&serde_json::json!({ "n": 10 })),
    )
    .await?;
    // The file is a way onto the phone: it holds what a paired phone sees.
    let exported_at = utc_now();
    let cut = async { server::device_cut::phone_export(&policy, &snapshot, &next, &exported_at) };
    // The vault the engine was found for: also one named by `TASKS_VAULT`.
    let vault = state.vault.clone();
    let open = phone_view_of(env, dir.clone())
        .vault_open(vault.as_deref())
        .await;
    let doc = if without_private || crate::released::is_server(env) || !open {
        cut.await
    } else {
        crate::classes::for_a_phone_that_sees_all(cut).await
    };
    Ok((doc, vault))
}

/// `tasks-hub time export [<file.ics>] [--calendar=work|study|meetings|tasks] [--titles=busy|full]`: write a calendar of
/// the active vault (the work time unless another one is named) as an `.ics` file: into its target of the settings, or
/// into `file` with the days of the settings (none: the defaults) and busy titles unless `titles` says otherwise. Asks
/// the engine directly; a running hub is not needed.
///
/// # Errors
///
/// No engine, one that writes no calendar, no target, or a file that cannot be written.
pub async fn time_export(
    calendar: crate::time_export::Calendar,
    file: Option<&Path>,
    titles: Option<crate::time_export::Titles>,
) -> Result<String, String> {
    use crate::time_export::{
        write_now, Of, Target, TimeExport, Titles, DEFAULT_AHEAD, DEFAULT_BACK,
    };
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    let settings = config::load_file(&dir).map_err(|e| e.to_string())?;
    let state = engine_state(&settings.effective(), &env, AreaCheck::Later).await;
    let state = only_released(state, &start_policy(&dir, &env, &settings)?).await;
    let (Some(engine), Some(vault)) = (state.engine, state.vault) else {
        return Err(format!(
            "the engine is not ready: {}",
            state.note.unwrap_or_default()
        ));
    };
    if !calendar.offered(&state.status.capabilities) {
        return Err("the engine does not write this calendar: update tasks.nvim".to_owned());
    }
    let of = Of::new(vault.display().to_string(), calendar);
    let kept = TimeExport::new(dir, Arc::default()).target(&of)?;
    let mut target = match (file, kept) {
        (None, Some(kept)) => kept,
        (None, None) => {
            return Err(
                "no file is set for this calendar of the vault: name one, or set it in the page (Worktime, Calendar file)"
                    .to_owned(),
            );
        }
        (Some(file), kept) => {
            let whole = std::path::absolute(file).map_err(|e| e.to_string())?;
            let (Some(folder), Some(name)) = (whole.parent(), whole.file_name()) else {
                return Err(format!("not a file name: {}", file.display()));
            };
            Target {
                folder: folder.to_path_buf(),
                file: name.to_string_lossy().into_owned(),
                back: kept.as_ref().map_or(DEFAULT_BACK, |k| k.back),
                ahead: kept.as_ref().map_or(DEFAULT_AHEAD, |k| k.ahead),
                // another file is another reader: what the settings allow theirs is not allowed here unasked
                titles: Titles::Busy,
                auto: false,
            }
        }
    };
    if let Some(titles) = titles {
        target.titles = titles;
    }
    let done = write_now(engine.as_ref(), &vault, calendar, &target).await?;
    let cut = if done.truncated {
        "; there are more, only the first are in it"
    } else {
        ""
    };
    Ok(format!(
        "{}: {} ({}: {} entries, titles: {}{cut})",
        if done.unchanged {
            "unchanged"
        } else {
            "written"
        },
        target.path().display(),
        calendar.word(),
        done.count,
        target.titles.word(),
    ))
}

/// A text for the person at the terminal. `Check` fails when an area has
/// no data class, so a script can rely on the exit status.
pub async fn areas(command: AreasCommand) -> Result<String, String> {
    let env = Env::from_process();
    let dir = app_dir(&env)?;
    let file = config::load_file(&dir).map_err(|e| e.to_string())?;
    let state = engine_state(&file.effective(), &env, AreaCheck::Now).await;
    let Some(engine) = state.engine else {
        return Err(format!(
            "the engine is not ready: {}",
            state.note.unwrap_or_default()
        ));
    };
    let names = area_names(engine.as_ref()).await?;
    match command {
        AreasCommand::Propose { private, write } => {
            for name in &private {
                config::valid_area_name(name)
                    .map_err(|why| format!("--private {name:?}: {why}"))?;
            }
            let unknown: Vec<&str> = private
                .iter()
                .map(String::as_str)
                .filter(|p| !names.iter().any(|n| n == p))
                .collect();
            if !unknown.is_empty() {
                return Err(format!(
                    "--private names no area of the vault: {}",
                    unknown.join(", ")
                ));
            }
            let repos = env.path("REPOS_DIR");
            let exists =
                |candidate: &str| repos.as_ref().is_some_and(|r| r.join(candidate).is_dir());
            // What is decided in the active file stays decided.
            let classes = Classes::load(&dir).map_err(|e| e.to_string())?;
            let vault = file.active_name().to_owned();
            let existing = classes.for_vault(&vault);
            let fresh = existing
                .unclassified(names.iter().map(String::as_str))
                .len();
            eprintln!(
                "{} areas keep their entry from areas.json, {fresh} are new",
                names.len() - fresh
            );
            let text = classes::propose_in(
                &vault,
                names.iter().map(String::as_str),
                &private,
                &classes,
                &exists,
            )?;
            if write {
                let target = classes::proposal_path(&dir);
                std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
                std::fs::write(&target, &text).map_err(|e| e.to_string())?;
                eprintln!(
                    "written: {} (read it, then rename it to areas.json; the hub reads only that name)",
                    target.display()
                );
            }
            Ok(text)
        }
        AreasCommand::Check => {
            let policy = Classes::load(&dir)
                .map_err(|e| e.to_string())?
                .for_vault(file.active_name());
            let open = policy.unclassified(names.iter().map(String::as_str));
            if open.is_empty() {
                Ok(format!("all {} areas have a data class", names.len()))
            } else {
                Err(format!(
                    "{} of {} areas have no data class: {}",
                    open.len(),
                    names.len(),
                    open.join(", ")
                ))
            }
        }
    }
}

/// The scheduler of the hub (`crate::schedule`) with the settings of `meetings`: the rules of each vault of the
/// settings by its canonical folder (a vault added later plans with the default until the next start), what was sent
/// kept in `memory` (`schedule.json` beside the settings, never in a vault).
fn scheduler_of(
    file: &config::FileConfig,
    env: &Env,
    memory: PathBuf,
) -> crate::schedule::Scheduler {
    let mut scheduler = crate::schedule::Scheduler::new(Some(memory));
    // The mail of a reminder without a time of day goes out at the hour of the day's notice; `send_at` is checked
    // when the settings are read, so a time that does not parse here keeps the default.
    let remind_mail_at = jiff::civil::Time::strptime("%H:%M", file.app.send_at())
        .unwrap_or(scheduler.default.remind_mail_at);
    scheduler.default.remind_mail_at = remind_mail_at;
    let Some(meetings) = &file.app.meetings else {
        return scheduler;
    };
    scheduler.default = crate::schedule::Rules {
        remind_mail_at,
        ..meetings.rules_for("")
    };
    scheduler.internal_links = meetings.internal_links.unwrap_or(false);
    scheduler.lang = meetings.lang();
    let main = file.vault.clone().or_else(|| env.path("TASKS_VAULT"));
    let named = main
        .map(|path| (config::MAIN_VAULT.to_owned(), path))
        .into_iter()
        .chain(file.vaults.iter().map(|v| (v.name.clone(), v.path.clone())));
    for (name, path) in named {
        let key = std::fs::canonicalize(&path)
            .map_or_else(|_| path.display().to_string(), |p| p.display().to_string());
        scheduler.by_vault.insert(
            key,
            crate::schedule::Rules {
                remind_mail_at,
                ..meetings.rules_for(&name)
            },
        );
    }
    scheduler
}

#[cfg(test)]
mod tests {
    #[test]
    fn own_words_for_a_decision_are_told_only_with_an_engine_that_keeps_decisions() {
        let of = |c: &[&str]| super::told(c.iter().map(|c| (*c).to_owned()).collect());
        assert_eq!(
            of(&["snapshot", "decisions"]),
            ["snapshot", "decisions", super::DECISION_OTHER]
        );
        assert_eq!(of(&["snapshot"]), ["snapshot"]);
    }

    #[test]
    fn only_the_hubs_own_link_is_opened() {
        assert!(super::is_own_link(
            "http://127.0.0.1:17615/#pair=00ff00ff00ff00ff00ff00ff00ff00ff"
        ));
        // with the place of the page another app asked for
        for place in ["&intent=1", "&task=lib.nvim/fix-it"] {
            let link = format!("http://127.0.0.1:17615/#pair=00ff{place}");
            assert!(super::is_own_link(&link));
            // The `&` and `#` of such a link reach the browser as they are: the kit hands the whole link over as
            // one text (Windows: `ShellExecuteW`, no `cmd /c start`, no command line; elsewhere one argument of a
            // list), and takes only links of the plain bytes it names, `&` and `#` among them. What a command line
            // would split or expand is refused there before anything is started.
            assert!(appkit_hub::browser::is_allowed(&link, &[17615]), "{link}");
            for split in [" ", "^", "\"", "|", "<", ">", ";", "`", "$(x)", "\\", "'"] {
                let odd = format!("{link}{split}");
                assert!(!super::is_own_link(&odd), "{odd:?}");
                assert!(!appkit_hub::browser::is_allowed(&odd, &[17615]), "{odd:?}");
            }
        }
        for bad in [
            "http://127.0.0.1:17615/#pair=ab&intent=1&x=1",
            "http://127.0.0.1:17615/#pair=ab&task=../x",
            "http://127.0.0.1:17615/#pair=ab&task=a/b c",
            "http://127.0.0.1:17615/#pair=&intent=1",
            "http://127.0.0.1:17615/#pair=zz&intent=1",
            "",
            "https://127.0.0.1:17615/#pair=ab",
            "http://localhost:17615/#pair=ab",
            "http://127.0.0.1:17615/#pair=",
            "http://127.0.0.1:17615/#pair=ab cd",
            "http://127.0.0.1:17615/#pair=ab&x=1",
            "http://127.0.0.1:17615/path#pair=ab",
            "http://127.0.0.1:1/../#pair=ab",
            "http://127.0.0.1:17615@evil.example/#pair=ab",
            "--help",
            "file:///C:/Windows/System32/calc.exe",
            "http://127.0.0.1:17615/#pair=zz",
        ] {
            assert!(!super::is_own_link(bad), "{bad:?}");
        }
    }

    use super::*;

    #[test]
    fn a_link_that_is_not_the_hubs_own_is_not_launched() {
        for bad in [
            "file:///C:/Windows/System32/calc.exe",
            "http://127.0.0.1:17615/other",
            "http://evil.example/#pair=ab",
        ] {
            let err = launch(bad).unwrap_err();
            assert!(err.contains("not opened"), "{bad}: {err}");
        }
    }

    #[test]
    fn the_port_comes_from_the_option_then_the_environment_then_the_file() {
        let file = FileConfig {
            port: Some(20000),
            ..FileConfig::default()
        };
        let env = Env::from_pairs([("TASKS_DESKTOP_PORT", "30000")]);
        let opts = ServeOptions { port: Some(40000) };
        assert_eq!(wanted_port(&opts, &file, &env).unwrap(), 40000);
        let none = ServeOptions::default();
        assert_eq!(wanted_port(&none, &file, &env).unwrap(), 30000);
        assert_eq!(wanted_port(&none, &file, &Env::default()).unwrap(), 20000);
        assert_eq!(
            wanted_port(&none, &FileConfig::default(), &Env::default()).unwrap(),
            DEFAULT_PORT
        );
    }

    #[test]
    fn a_bad_port_in_the_environment_is_an_error() {
        let none = ServeOptions::default();
        for bad in ["abc", "80", "70000", "-1", ""] {
            let env = Env::from_pairs([("TASKS_DESKTOP_PORT", bad)]);
            let got = wanted_port(&none, &FileConfig::default(), &env);
            // An empty variable counts as unset.
            if bad.is_empty() {
                assert_eq!(got.unwrap(), DEFAULT_PORT);
            } else {
                assert!(got.is_err(), "{bad:?}");
            }
        }
    }

    #[test]
    fn the_limit_of_pairings_is_raised_for_the_browser_tests_in_a_debug_build_only() {
        let env = |v: &str| Env::from_pairs([("TASKS_DESKTOP_TEST_EXCHANGE_MAX", v)]);
        let raised = test_exchange_max(&env("200"));
        if cfg!(debug_assertions) {
            assert_eq!(raised, Some(200));
        } else {
            assert_eq!(raised, None, "a release build keeps the guard of appkit");
        }
        for bad in ["0", "abc", "-1", "", "100000"] {
            assert_eq!(test_exchange_max(&env(bad)), None, "{bad:?}");
        }
        assert_eq!(test_exchange_max(&Env::default()), None);
    }
}

#[cfg(test)]
mod vault_tests {
    use hub_testkit::scratch::Scratch;

    use super::*;

    #[test]
    fn the_ending_hub_leaves_the_secret_a_next_hub_wrote_before_its_record() {
        let base = Scratch::new("forget-own");
        let dir = base.join("app");
        std::fs::create_dir_all(&dir).unwrap();
        let record = HubRecord {
            app: APP_NAME.to_owned(),
            port: 1,
            pid: 1,
            version: "test".to_owned(),
            instance: "ending".to_owned(),
        };
        registry::write_secret(&dir, "aa11").unwrap();
        registry::write_record(&dir, &record).unwrap();
        // The next hub has written its secret; its record is not there yet.
        registry::write_secret(&dir, "bb22").unwrap();
        forget_own(&dir, "ending", "aa11");
        assert_eq!(registry::read_record(&dir).unwrap(), None);
        assert_eq!(
            registry::read_secret(&dir).unwrap().as_deref(),
            Some("bb22")
        );
        // Without a next hub, the own secret goes with the record.
        registry::write_secret(&dir, "aa11").unwrap();
        registry::write_record(&dir, &record).unwrap();
        forget_own(&dir, "ending", "aa11");
        assert_eq!(registry::read_secret(&dir).unwrap(), None);
    }

    /// The vaults of a config folder of its own. The last one is the folder all of it lives in: keep it until the test
    /// ends, it is removed when it drops.
    fn admin(name: &str) -> (ConfigVaults, PathBuf, PathBuf, Scratch) {
        let base = Scratch::new(&format!("cv-{name}"));
        let cfg = base.join("cfg");
        let vault = base.join("vault-two");
        std::fs::create_dir_all(&vault).unwrap();
        std::fs::create_dir_all(&cfg).unwrap();
        let main = base.join("main-vault");
        std::fs::create_dir_all(&main).unwrap();
        let file = FileConfig {
            vault: Some(main),
            ..FileConfig::default()
        };
        // The hub starts from the file on disk, and a change reads it again.
        config::save_file(&cfg, &file).unwrap();
        (
            ConfigVaults::new(cfg.clone(), Env::default(), file),
            cfg,
            vault,
            base,
        )
    }

    /// The engine of a new list of variables reads the vault the hub reads now, as it holds it: a change of the file by
    /// hand meanwhile (another folder of the active vault, another main vault) is not taken by the way.
    #[test]
    fn a_new_list_of_engine_variables_starts_the_engine_of_the_vault_that_is_read() {
        let reading = FileConfig {
            vault: Some(PathBuf::from("/read/main")),
            active: Some("work".to_owned()),
            vaults: vec![config::VaultEntry {
                name: "work".to_owned(),
                path: PathBuf::from("/read/work"),
            }],
            ..FileConfig::default()
        };
        let started = started_with(&reading, vec!["OTHER".to_owned()]);
        assert_eq!(started.app.engine_vars(), ["OTHER"]);
        assert_eq!(started.effective().vault, Some(PathBuf::from("/read/work")));
        assert_eq!(started.vault, Some(PathBuf::from("/read/main")));
    }

    /// A new start of the engine writes nothing, and one that does not start says why and keeps the one before (here
    /// there is no Neovim, as on a machine whose Neovim went away).
    #[tokio::test]
    async fn an_engine_started_anew_writes_nothing_and_one_that_does_not_start_says_why() {
        let (admin, cfg, _, _base) = admin("restart");
        let before = std::fs::read(cfg.join("config.json")).unwrap();
        let err = match crate::enginevars::EngineVarsAdmin::restart(&admin).await {
            Ok(_) => panic!("an engine started without Neovim"),
            Err(err) => err,
        };
        assert!(err.contains("nvim_not_found"), "{err}");
        assert!(err.contains("the one before still answers"), "{err}");
        assert_eq!(std::fs::read(cfg.join("config.json")).unwrap(), before);
    }

    /// A folder of its own beside `vault`: two names never read one folder.
    fn spare(vault: &Path, name: &str) -> String {
        let dir = vault.parent().unwrap().join(format!("spare-{name}"));
        std::fs::create_dir_all(&dir).unwrap();
        dir.to_string_lossy().into_owned()
    }

    #[test]
    fn the_hub_starts_with_the_classes_of_the_vault_it_reads() {
        let (_, cfg, _, _base) = admin("start-policy");
        std::fs::write(
            classes::path(&cfg),
            r#"{"schema":2,"areas":{
                "main:shared":{"class":"public"},
                "work:shared":{"class":"private"}}}"#,
        )
        .unwrap();
        let mut file = FileConfig::default();
        let shown = |file: &FileConfig| {
            start_policy(&cfg, &Env::from_pairs([] as [(&str, &str); 0]), file)
                .unwrap()
                .shown("shared")
        };
        assert_eq!(shown(&file), classes::Shown::Public);
        file.active = Some("work".to_owned());
        assert_eq!(shown(&file), classes::Shown::Private);
        std::fs::write(classes::path(&cfg), "{").unwrap();
        assert!(start_policy(&cfg, &Env::from_pairs([] as [(&str, &str); 0]), &file).is_err());
    }

    #[test]
    fn the_classes_of_a_vault_come_from_the_file_as_it_is_when_the_vault_is_chosen() {
        let (admin, cfg, _, _base) = admin("policy");
        let write = |text: &str| std::fs::write(classes::path(&cfg), text).unwrap();
        write(
            r#"{"schema":2,"areas":{
                "main:shared":{"class":"public"},
                "work:shared":{"class":"private"}}}"#,
        );
        let shown = |vault: &str| admin.policy_for(vault).unwrap().shown("shared");
        assert_eq!(shown("main"), classes::Shown::Public);
        assert_eq!(shown("work"), classes::Shown::Private);
        assert_eq!(shown("third"), classes::Shown::Unclassified);
        // The file is read again at each choice: a change in it is taken without a restart.
        write(r#"{"schema":2,"areas":{"work:shared":{"class":"public"}}}"#);
        assert_eq!(shown("work"), classes::Shown::Public);
        // A file that cannot be used stops the choice, and what the page is told holds no path.
        write("{");
        let err = admin.policy_for("work").unwrap_err();
        assert!(err.contains("areas_unreadable"), "{err}");
        assert!(!err.contains(&*cfg.to_string_lossy()), "{err}");
    }

    /// The vault of the first start becomes the main vault and the one that is read, although the engine cannot read it
    /// yet (no Neovim here): the page then shows the step for Neovim. Neovim is kept as it was chosen, and the engine
    /// is tried with it.
    #[tokio::test]
    async fn the_first_start_keeps_the_vault_and_neovim_even_before_the_engine_runs() {
        let (admin, cfg, vault, _base) = admin("first-start");
        let (target, nvim) = admin.set_first_vault(vault.clone()).await.unwrap();
        assert_eq!(target.status.problem, Some("nvim_not_found"));
        assert!(target.engine.is_none() && target.vault.is_none() && nvim.is_none());
        let saved = config::load_file(&cfg).unwrap();
        assert_eq!(saved.vault.as_deref(), Some(vault.as_path()));
        assert_eq!(saved.active, None);
        assert_eq!(admin.current().vault.as_deref(), Some(vault.as_path()));

        let program = vault.parent().unwrap().join("nvim.exe");
        std::fs::write(&program, "not a program").unwrap();
        let (target, _) = admin.set_first_nvim(program.clone()).await.unwrap();
        assert!(target.engine.is_none());
        assert_ne!(
            target.status.problem,
            Some("nvim_not_found"),
            "the chosen Neovim was tried"
        );
        let saved = config::load_file(&cfg).unwrap();
        assert_eq!(saved.nvim.as_deref(), Some(program.as_path()));
        assert_eq!(
            saved.vault.as_deref(),
            Some(vault.as_path()),
            "the vault stays"
        );
    }

    #[tokio::test]
    async fn the_vault_of_the_first_start_is_not_one_of_the_list_again() {
        let (admin, cfg, vault, _base) = admin("first-start-overlap");
        admin.add("two", &vault.to_string_lossy()).await.unwrap();
        let before = std::fs::read(cfg.join("config.json")).unwrap();
        assert!(admin.set_first_vault(vault.clone()).await.is_err());
        std::fs::create_dir(vault.join("inner")).unwrap();
        // Inside a vault of the list: the engine would read it as an area of that one.
        assert!(admin.set_first_vault(vault.join("inner")).await.is_err());
        assert_eq!(
            std::fs::read(cfg.join("config.json")).unwrap(),
            before,
            "a refusal wrote"
        );
    }

    #[tokio::test]
    async fn adding_checks_the_name_the_folder_and_writes_the_file_once() {
        let (admin, cfg, vault, _base) = admin("add");
        let path = vault.to_string_lossy().into_owned();
        // A share is refused for what it is, before anything looks at it (a lookup is what makes Windows sign in).
        for share in [
            "//host/share/vault",
            r"\\host\share\vault",
            r"/\host\share\vault",
            r"\/host/share/vault",
            r"\\?\UNC\host\share\vault",
            r"\\.\pipe\vault",
            r"\??\UNC\host\share\vault",
            "/??/UNC/host/share/vault",
        ] {
            let why = admin.add("two", share).await.unwrap_err();
            assert!(why.contains("network folder"), "{share}: {why}");
        }
        let before = std::fs::read(cfg.join("config.json")).unwrap();
        for (name, folder) in [
            ("main", path.as_str()),
            ("a b", path.as_str()),
            ("two", "relative/folder"),
            ("two", "/no/such/folder/anywhere"),
            // a network share is never looked at (Windows would sign in to it)
            ("two", "//host/share/vault"),
            ("two", r"\\host\share\vault"),
        ] {
            assert!(admin.add(name, folder).await.is_err(), "{name} {folder}");
        }
        assert_eq!(
            std::fs::read(cfg.join("config.json")).unwrap(),
            before,
            "a refused add wrote"
        );
        admin.add("two", &path).await.unwrap();
        assert!(admin.add("two", &path).await.is_err(), "twice");
        let saved = config::load_file(&cfg).unwrap();
        assert_eq!(saved.vaults.len(), 1);
        assert_eq!(saved.vaults[0].name, "two");
        let list = admin.list();
        assert_eq!(list.active, "main");
        let names: Vec<_> = list.vaults.iter().map(|v| v.name.as_str()).collect();
        assert_eq!(names, ["main", "two"]);
        assert_eq!(list.vaults[1].label, "vault-two", "the last part only");
    }

    #[tokio::test]
    async fn two_names_never_read_one_folder() {
        let (admin, cfg, vault, _base) = admin("same");
        let main = config::load_file(&cfg).unwrap().vault.unwrap();
        let path = vault.to_string_lossy().into_owned();
        // The folder of the main vault, spelled as it is and spelled round the corner.
        let main_text = main.to_string_lossy().into_owned();
        let round = main
            .join("..")
            .join("main-vault")
            .to_string_lossy()
            .into_owned();
        for folder in [main_text.as_str(), round.as_str()] {
            let why = admin.add("three", folder).await.unwrap_err();
            assert!(why.contains("reads this folder already"), "{folder}: {why}");
        }
        admin.add("two", &path).await.unwrap();
        let why = admin.add("three", &path).await.unwrap_err();
        assert!(why.contains("reads this folder already"), "{why}");
        // Moving a vault onto the folder of another is refused too; onto its own folder, or a free one, it is not.
        let before = std::fs::read(cfg.join("config.json")).unwrap();
        assert!(admin.update("two", &main_text).await.is_err());
        assert_eq!(std::fs::read(cfg.join("config.json")).unwrap(), before);
        assert!(admin.update("two", &path).await.unwrap().is_none());
        // A vault is not moved onto a network share either, before anything looks at it.
        for share in [
            r"\\host\share\vault",
            "//host/share/vault",
            r"\\?\UNC\host\share\vault",
        ] {
            let Err(why) = admin.update("two", share).await else {
                panic!("{share} was taken");
            };
            assert!(why.contains("network folder"), "{share}: {why}");
        }
        assert_eq!(std::fs::read(cfg.join("config.json")).unwrap(), before);
        // A folder inside the folder of another vault, or one that holds it, is read twice: refused as well.
        let inside = main.join("sub-area");
        std::fs::create_dir_all(&inside).unwrap();
        let why = admin
            .add("three", &inside.to_string_lossy())
            .await
            .unwrap_err();
        assert!(why.contains("inside or around"), "{why}");
        let around = main.parent().unwrap().to_string_lossy().into_owned();
        let why = admin.add("three", &around).await.unwrap_err();
        assert!(why.contains("inside or around"), "{why}");
        assert_eq!(std::fs::read(cfg.join("config.json")).unwrap(), before);
        let free = vault.parent().unwrap().join("free");
        std::fs::create_dir_all(&free).unwrap();
        assert!(admin
            .update("two", &free.to_string_lossy())
            .await
            .unwrap()
            .is_none());
    }

    #[tokio::test]
    async fn a_setting_changed_by_hand_meanwhile_is_not_written_over() {
        let (admin, cfg, vault, _base) = admin("hand");
        // The person edits the file while the hub runs: the port is new.
        let mut edited = config::load_file(&cfg).unwrap();
        edited.port = Some(23456);
        config::save_file(&cfg, &edited).unwrap();
        admin.add("two", &vault.to_string_lossy()).await.unwrap();
        let saved = config::load_file(&cfg).unwrap();
        assert_eq!(saved.port, Some(23456), "the edit was undone");
        assert_eq!(saved.vaults.len(), 1);
        // A file that cannot be read now stops the change instead of replacing it.
        std::fs::write(cfg.join("config.json"), "{ not json").unwrap();
        assert!(admin.remove("two").await.is_err());
        assert_eq!(
            std::fs::read_to_string(cfg.join("config.json")).unwrap(),
            "{ not json"
        );
    }

    #[tokio::test]
    async fn the_vault_that_is_read_cannot_be_removed_and_an_unknown_one_cannot_be_chosen() {
        let (admin, cfg, vault, _base) = admin("remove");
        admin.add("two", &vault.to_string_lossy()).await.unwrap();
        assert!(admin.remove("main").await.is_err(), "the active vault");
        assert!(admin.remove("nope").await.is_err());
        assert!(admin.select("nope").await.is_err());
        admin.remove("two").await.unwrap();
        assert!(config::load_file(&cfg).unwrap().vaults.is_empty());
    }

    #[tokio::test]
    async fn the_vault_the_hub_reads_cannot_be_removed_even_if_the_file_names_another() {
        let (admin, cfg, vault, _base) = admin("remove-read");
        admin.add("two", &vault.to_string_lossy()).await.unwrap();
        // The hub reads "two" (as kept in memory) ...
        let mut reading = admin.current();
        reading.active = Some("two".to_owned());
        *admin.file.lock().unwrap() = reading;
        // ... while a hand edit moved `active` on disk back to the main vault.
        let mut edited = config::load_file(&cfg).unwrap();
        edited.active = None;
        config::save_file(&cfg, &edited).unwrap();
        let why = admin.remove("two").await.unwrap_err();
        assert!(why.contains("is read"), "{why}");
        assert_eq!(config::load_file(&cfg).unwrap().vaults.len(), 1);
    }

    #[tokio::test]
    async fn a_hand_edit_of_the_active_vault_does_not_move_the_one_the_hub_reads_over_several_changes(
    ) {
        let (admin, cfg, vault, _base) = admin("remove-twice");
        let path = vault.to_string_lossy().into_owned();
        admin.add("two", &path).await.unwrap();
        let third = vault.parent().unwrap().join("vault-three");
        std::fs::create_dir_all(&third).unwrap();
        admin.add("three", &third.to_string_lossy()).await.unwrap();
        // The hub reads "two" ...
        let mut reading = admin.current();
        reading.active = Some("two".to_owned());
        *admin.file.lock().unwrap() = reading;
        // ... a hand edit puts `active` back to the main vault on disk.
        let mut edited = config::load_file(&cfg).unwrap();
        edited.active = None;
        config::save_file(&cfg, &edited).unwrap();
        // A change of the list passes, and must not take the memory over from the disk.
        admin.remove("three").await.unwrap();
        assert_eq!(
            admin.list().active,
            "two",
            "the page names the vault that is read"
        );
        let why = admin.remove("two").await.unwrap_err();
        assert!(why.contains("is read"), "{why}");
        admin.add("four", &spare(&vault, "four")).await.unwrap();
        assert_eq!(admin.list().active, "two");
        assert!(admin.remove("two").await.is_err());
        // The file keeps what the person wrote.
        assert_eq!(config::load_file(&cfg).unwrap().active, None);
    }

    #[tokio::test]
    async fn the_vault_that_is_read_keeps_its_entry_when_the_file_forgets_or_moves_it() {
        let (admin, cfg, vault, _base) = admin("entry");
        let path = vault.to_string_lossy().into_owned();
        admin.add("two", &path).await.unwrap();
        let mut reading = admin.current();
        reading.active = Some("two".to_owned());
        *admin.file.lock().unwrap() = reading;
        // A hand edit drops the entry of the vault that is read ...
        let mut edited = config::load_file(&cfg).unwrap();
        edited.vaults.clear();
        config::save_file(&cfg, &edited).unwrap();
        admin.add("three", &spare(&vault, "three")).await.unwrap();
        let names: Vec<_> = admin.list().vaults.iter().map(|v| v.name.clone()).collect();
        assert_eq!(names, ["main", "three", "two"].map(String::from));
        assert_eq!(admin.list().active, "two");
        // ... or gives it another folder: the entry the hub reads from stays.
        let mut edited = config::load_file(&cfg).unwrap();
        edited.vaults = vec![config::VaultEntry {
            name: "two".to_owned(),
            path: std::env::temp_dir().join("tasks-desktop-elsewhere"),
        }];
        config::save_file(&cfg, &edited).unwrap();
        admin.add("five", &spare(&vault, "five")).await.unwrap();
        let held = admin.current();
        let two = held.vaults.iter().find(|v| v.name == "two").unwrap();
        assert_eq!(two.path, vault);
    }

    /// A choice is the one change that moves the vault the hub reads: it needs a real engine on the fixture vault,
    /// so it is skipped without one (CI sets `TASKS_DESKTOP_REQUIRE_ENGINE` and makes that a failure).
    #[tokio::test]
    async fn a_choice_moves_the_vault_that_is_read_and_a_later_change_does_not_move_it_back() {
        let base = Scratch::new("cv-choice");
        let cfg = base.join("cfg");
        let main = base.join("main-vault");
        std::fs::create_dir_all(&cfg).unwrap();
        std::fs::create_dir_all(&main).unwrap();
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("e2e")
            .join("fixture")
            .join("vault");
        let file = FileConfig {
            vault: Some(main),
            app: config::TasksSettings {
                extra_areas: ["ALL", "nvim-config", "docmap-desktop", "migrate.nvim"]
                    .iter()
                    .map(|s| (*s).to_owned())
                    .collect(),
                ..config::TasksSettings::default()
            },
            ..FileConfig::default()
        };
        config::save_file(&cfg, &file).unwrap();
        let admin = ConfigVaults::new(cfg.clone(), Env::from_process(), file);
        admin.add("two", &fixture.to_string_lossy()).await.unwrap();
        if let Err(why) = admin.select("two").await {
            // Only a vault the engine cannot read is a reason to skip; any other refusal is a bug of the choice.
            assert!(
                why.starts_with("this vault cannot be read"),
                "the choice was refused for another reason: {why}"
            );
            assert!(
                std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
                "the engine is required but not usable: {why}"
            );
            eprintln!("skipped: {why}");
            let _ = std::fs::remove_dir_all(&base);
            return;
        }
        // The choice moved the vault that is read, in memory and in the file.
        assert_eq!(admin.list().active, "two");
        assert_eq!(
            config::load_file(&cfg).unwrap().active.as_deref(),
            Some("two")
        );
        assert!(admin.remove("two").await.is_err(), "the vault that is read");
        // A hand edit puts `active` back on disk; a later add leaves the vault that is read alone.
        let mut edited = config::load_file(&cfg).unwrap();
        edited.active = None;
        config::save_file(&cfg, &edited).unwrap();
        let third = base.join("third-vault");
        std::fs::create_dir_all(&third).unwrap();
        admin.add("three", &third.to_string_lossy()).await.unwrap();
        assert_eq!(admin.list().active, "two");
        assert!(admin.remove("two").await.is_err());
        let _ = std::fs::remove_dir_all(&base);
    }

    /// An engine without the folder of its vault: nothing can be judged, so a server does not take it (the export for
    /// a phone asks for the engine alone).
    #[tokio::test]
    async fn on_a_server_an_engine_whose_vault_is_not_known_is_not_taken() {
        struct Silent;
        impl Engine for Silent {
            fn call<'a>(
                &'a self,
                _: crate::engine::Method,
                _: Option<&'a Value>,
            ) -> crate::engine::CallFuture<'a> {
                Box::pin(async { Err(crate::engine::EngineError::Timeout) })
            }
        }
        let state = || EngineState {
            status: HubStatus {
                engine_ready: true,
                problem: None,
                capabilities: Vec::new(),
            },
            engine: Some(Arc::new(Silent)),
            refusing: None,
            note: None,
            vault: None,
            nvim: None,
            script: None,
            lib_dir: None,
            extra_areas: Vec::new(),
        };
        let policy = |server| Arc::new(AreaPolicy::default().all_released(server));
        let kept = only_released(state(), &policy(false)).await;
        assert!(kept.engine.is_some());
        let shut = only_released(state(), &policy(true)).await;
        assert!(shut.engine.is_none());
        assert_eq!(shut.status.problem, Some(crate::released::CODE));
    }

    /// Every way the hub gets an engine of a vault, on a server: all of them refuse a vault with an area that is
    /// private or has no class, all take it once every area is released, and without the variable nothing is asked.
    /// Needs a real engine on the fixture vault, as `a_choice_moves_the_vault_that_is_read_...`.
    #[tokio::test]
    async fn on_a_server_no_way_to_an_engine_takes_a_vault_with_an_area_that_is_not_released() {
        use crate::allvaults::VaultEngines;
        use crate::enginevars::EngineVarsAdmin;

        let base = Scratch::new("cv-server");
        let cfg = base.join("cfg");
        std::fs::create_dir_all(&cfg).unwrap();
        let fixture = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("..")
            .join("e2e")
            .join("fixture")
            .join("vault");
        let file = FileConfig {
            vault: Some(fixture.clone()),
            app: config::TasksSettings {
                extra_areas: ["ALL", "nvim-config", "docmap-desktop", "migrate.nvim"]
                    .iter()
                    .map(|s| (*s).to_owned())
                    .collect(),
                ..config::TasksSettings::default()
            },
            ..FileConfig::default()
        };
        config::save_file(&cfg, &file).unwrap();
        let vars = || std::env::vars().filter(|(k, _)| k != crate::released::SERVER_VAR);
        let plain = Env::from_pairs(vars());
        let server = Env::from_pairs(
            vars().chain([(crate::released::SERVER_VAR.to_owned(), "1".to_owned())]),
        );

        let state = engine_state(&file.effective(), &plain, AreaCheck::Now).await;
        let (Some(engine), Some(nvim)) = (state.engine, state.nvim) else {
            assert!(
                std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
                "the engine is required but not usable: {:?}",
                state.note
            );
            eprintln!("skipped: {:?}", state.note);
            return;
        };
        let first = area_names(engine.as_ref()).await.unwrap().swap_remove(0);

        // What each way answers: `None` when it gave an engine, else the text or the code of the refusal.
        let ways = |env: &Env| {
            let env = env.clone();
            let (cfg, file, fixture, nvim) =
                (cfg.clone(), file.clone(), fixture.clone(), nvim.clone());
            async move {
                config::save_file(&cfg, &file).unwrap();
                let policy = start_policy(&cfg, &env, &file).unwrap();
                let state = engine_state(&file.effective(), &env, AreaCheck::Later).await;
                let state = only_released(state, &policy).await;
                let admin = ConfigVaults::new(cfg.clone(), env, file.clone());
                let main = config::MAIN_VAULT;
                let mut out = vec![
                    ("start", state.status.problem.map(str::to_owned)),
                    ("select", admin.select(main).await.err()),
                    (
                        "engine_vars",
                        EngineVarsAdmin::set(&admin, Vec::new()).await.err(),
                    ),
                    ("restart", EngineVarsAdmin::restart(&admin).await.err()),
                    ("all_vaults", VaultEngines::engine(&admin, main).await.err()),
                    ("sheets", admin.sheet_command().await.err()),
                ];
                let upload = match admin.upload_engine().await {
                    Ok(engine) => engine
                        .call(Calls::Snapshot, None)
                        .await
                        .err()
                        .map(|e| e.to_string()),
                    Err(why) => Some(why),
                };
                out.push(("upload", upload));
                let problem = |r: Result<(VaultTarget, _), String>| match r {
                    Ok((target, _)) => target.status.problem.map(str::to_owned),
                    Err(why) => Some(why),
                };
                out.push(("first_vault", problem(admin.set_first_vault(fixture).await)));
                out.push(("first_nvim", problem(admin.set_first_nvim(nvim).await)));
                out
            }
        };
        let write = |text: String| std::fs::write(classes::path(&cfg), text).unwrap();
        let private = format!(
            r#"{{"schema":1,"default":"internal","areas":{{"{first}":{{"class":"private"}}}}}}"#
        );
        let unclassified =
            format!(r#"{{"schema":1,"areas":{{"{first}":{{"class":"internal"}}}}}}"#);
        for text in [private, unclassified.clone()] {
            write(text);
            for (way, refusal) in ways(&server).await {
                assert!(
                    refusal
                        .as_ref()
                        .is_some_and(|why| why.contains(crate::released::CODE)),
                    "{way}: {refusal:?}"
                );
            }
        }
        write(r#"{"schema":1,"default":"internal","areas":{}}"#.to_owned());
        for (way, refusal) in ways(&server).await {
            assert_eq!(refusal, None, "{way}: every area is released");
        }
        write(unclassified);
        for (way, refusal) in ways(&plain).await {
            assert_eq!(refusal, None, "{way}: not a server");
        }
    }

    /// A marker file the engine refuses (`tasks-vault.json`): the vault is not chosen, the hub that starts on it can
    /// still ask why, and a new start after the file was repaired reads the vault. Needs the real engine, as the choice.
    #[tokio::test]
    async fn a_refused_marker_file_stops_the_vault_and_a_new_start_after_the_repair_reads_it() {
        let base = Scratch::new("cv-marker");
        let cfg = base.join("cfg");
        let vault = base.join("main-vault");
        std::fs::create_dir_all(&cfg).unwrap();
        std::fs::create_dir_all(vault.join("demo.nvim").join("ROADMAP").join("tasks")).unwrap();
        let marker = vault.join("tasks-vault.json");
        let whole = r#"{ "schema": 1, "plugin": "tasks.nvim", "kind": "tasks.vault", "layout_version": 1 }"#;
        std::fs::write(&marker, whole).unwrap();
        let file = FileConfig {
            vault: Some(vault),
            ..FileConfig::default()
        };
        config::save_file(&cfg, &file).unwrap();
        let admin = ConfigVaults::new(cfg, Env::from_process(), file);
        let restart = || crate::enginevars::EngineVarsAdmin::restart(&admin);
        match restart().await {
            Ok(target) => assert_eq!(target.status.problem, None),
            Err(why) => {
                assert!(
                    std::env::var_os("TASKS_DESKTOP_REQUIRE_ENGINE").is_none(),
                    "the engine is required but not usable: {why}"
                );
                eprintln!("skipped: {why}");
                return;
            }
        }

        std::fs::write(&marker, r#"{ "schema": 1, "plugin": "tasks.nvim" }"#).unwrap();
        let Err(why) = admin.select(config::MAIN_VAULT).await else {
            panic!("a vault with a refused marker file was chosen");
        };
        assert!(why.contains("vault_invalid"), "{why}");
        let Ok(target) = restart().await else {
            panic!("the engine that can say why was not taken");
        };
        assert!(!target.status.engine_ready);
        assert_eq!(target.status.problem, Some("vault_invalid"));
        assert!(target.vault.is_none(), "nothing is watched");
        let said = crate::marker::ask(target.engine.as_ref().unwrap().as_ref())
            .await
            .unwrap();
        assert!(said.present && said.layout_version.is_none());
        let why = said.problem.unwrap();
        assert!(why.starts_with("tasks-vault.json: "), "{why}");

        // Repaired and not read again: `hello` says so, everything else stays shut (nothing judged or watches it).
        std::fs::write(&marker, whole).unwrap();
        let shut = target.engine.unwrap();
        let said = crate::marker::ask(shut.as_ref()).await.unwrap();
        assert_eq!((said.layout_version, said.problem), (Some(1), None));
        for method in Calls::ALL {
            if method == Calls::Hello {
                continue;
            }
            let params = serde_json::json!({ "ops": [] });
            let Err(why) = shut.call(method, Some(&params)).await else {
                panic!("{} was answered", method.as_str());
            };
            assert!(crate::marker::refused(&why), "{}: {why}", method.as_str());
        }

        let Ok(target) = restart().await else {
            panic!("the repaired vault was not read");
        };
        assert!(target.status.engine_ready && target.vault.is_some());
        let said = crate::marker::ask(target.engine.unwrap().as_ref())
            .await
            .unwrap();
        assert_eq!(said.layout_version, Some(1));
    }

    #[tokio::test]
    async fn a_vault_the_file_forgot_that_is_not_read_may_be_added_again() {
        let (admin, cfg, vault, _base) = admin("ghost");
        let path = vault.to_string_lossy().into_owned();
        admin.add("two", &path).await.unwrap();
        // A hand edit drops "two" from the file; the hub reads the main vault, so "two" is no vault of the hub's.
        let mut edited = config::load_file(&cfg).unwrap();
        edited.vaults.clear();
        config::save_file(&cfg, &edited).unwrap();
        admin.add("two", &path).await.unwrap();
        assert_eq!(config::load_file(&cfg).unwrap().vaults.len(), 1);
    }

    #[tokio::test]
    async fn a_name_the_hub_reads_from_is_taken_even_when_the_file_forgot_it() {
        let (admin, cfg, vault, _base) = admin("taken");
        let path = vault.to_string_lossy().into_owned();
        admin.add("two", &path).await.unwrap();
        let mut reading = admin.current();
        reading.active = Some("two".to_owned());
        *admin.file.lock().unwrap() = reading;
        // A hand edit drops the entry; adding the name again, with another folder, must not take the place of the
        // vault that is read (the page would claim a folder the engine does not read).
        let mut edited = config::load_file(&cfg).unwrap();
        edited.vaults.clear();
        config::save_file(&cfg, &edited).unwrap();
        let why = admin.add("two", &path).await.unwrap_err();
        assert!(why.contains("there already"), "{why}");
        assert!(
            config::load_file(&cfg).unwrap().vaults.is_empty(),
            "nothing was written"
        );
    }
}

#[cfg(test)]
mod device_tests {
    use super::*;

    #[test]
    fn the_phone_link_through_tailscale_names_the_phone_page() {
        assert_eq!(
            tailnet_link("pc.example.ts.net", "0123"),
            "https://pc.example.ts.net/m/#pair=0123"
        );
    }

    #[test]
    fn the_device_list_names_each_device_with_its_level_and_days_and_no_key() {
        let doc = serde_json::json!({ "devices": [
            { "id": "a".repeat(32), "name": "Fairphone", "level": "change", "paired": 1_794_096_000u64, "last_used": null },
            { "id": "b".repeat(32), "name": "Tablet", "level": "read", "paired": 0, "last_used": 86_400 },
        ]});
        let text = device_lines(&doc);
        assert_eq!(
            text,
            format!(
                "{}  Fairphone  change  paired 2026-11-08  last used never\n{}  Tablet  read  paired 1970-01-01  last used 1970-01-02",
                "a".repeat(32),
                "b".repeat(32)
            )
        );
        assert_eq!(
            device_lines(&serde_json::json!({ "devices": [] })),
            "no paired devices"
        );
    }

    #[test]
    fn civil_days_are_right_around_leap_years() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(19_782), (2024, 2, 29));
        assert_eq!(civil_from_days(19_783), (2024, 3, 1));
    }
}
