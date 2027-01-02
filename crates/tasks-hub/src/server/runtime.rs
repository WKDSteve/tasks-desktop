//! What the hub keeps for the vault it reads: the engine, the snapshot, the search and the caches.

use super::*;

/// What the hub keeps for the vault it reads: the engine and the answers
/// that depend on it. Dropping it stops the watching and the indexing.
pub(super) struct VaultRuntime {
    /// The folder of the vault, when the engine is there.
    pub(super) vault: Option<PathBuf>,
    pub(super) status: HubStatus,
    /// The status that came after the start: the look at the areas (`spawn_area_look`) found none, so the vault is the
    /// wrong folder, or the engine refuses the marker file that was changed since. Set once; until then `status` holds.
    pub(super) late_status: Arc<LateStatus>,
    /// The data classes of the areas.
    pub(super) classes: Arc<AreaPolicy>,
    /// On a server: the watch that closes the vault while an area of it is not released.
    pub(super) released: Option<Arc<crate::released::Released>>,
    /// Shows a task file in an editor; none in a hub that cannot.
    pub(super) opener: Option<Arc<dyn FileOpener>>,
    pub(super) login: Option<Arc<dyn crate::loginentry::LoginEntry>>,
    pub(super) keep_running: Option<Arc<dyn crate::keeprunning::KeepRunning>>,
    pub(super) brief_mine: Option<Arc<crate::briefmine::Mine>>,
    pub(super) phone_view: Option<Arc<crate::phoneview::PhoneView>>,
    pub(super) reading: Option<Arc<dyn crate::reading::ReadingAdmin>>,
    pub(super) cloud: Option<Arc<crate::cloud::Cloud>>,
    pub(super) engine_vars: Option<Arc<dyn crate::enginevars::EngineVarsAdmin>>,
    pub(super) takt: Option<Arc<dyn crate::takt::Takt>>,
    pub(super) family: Option<Arc<dyn crate::family::FamilyApps>>,
    pub(super) agent: Option<Arc<dyn crate::agent::JobIntake>>,
    pub(super) first_start: Option<Arc<dyn crate::firststart::FirstStart>>,
    pub(super) github: Option<Arc<super::github::GithubVaults>>,
    pub(super) all_vaults: Option<Arc<crate::allvaults::AllVaultsCheck>>,
    pub(super) other_vaults: Option<Arc<dyn crate::crossvault::OtherVaults>>,
    pub(super) sheet_run: Option<Arc<crate::sheetrun::SheetRunJob>>,
    pub(super) testing: Option<Arc<crate::testing_link::TestingLink>>,
    /// How often the interface is used (counts per day), if kept.
    pub(super) usage: Option<Arc<UsageLog>>,
    /// The event streams that are open, by session token.
    pub(super) streams: Arc<StreamCounter>,
    /// The way back of the last move of each phone in the working order.
    pub(super) undos: phone_undo::Undos,
    /// The folders `attach` may take the newest screenshot from (the hub's settings, never the page).
    pub(super) attach_dirs: Arc<Vec<String>>,
    /// The folder a file from the page lies in until the engine has taken it; none: this hub takes no files.
    pub(super) upload_dir: Option<Arc<PathBuf>>,
    pub(super) upload_max_bytes: u64,
    pub(super) upload_engine: Option<UploadEngine>,
    /// The folder of the plugin checkouts the snapshots of the test sheets are read from.
    pub(super) snapshot_root: Option<Arc<PathBuf>>,
    pub(super) repos: Option<Arc<crate::repos::Store>>,
    pub(super) repo_status: Option<Arc<crate::repos::status::Status>>,
    /// The jobs with text of repositories this hub sent (`agent_code`): only these are read and put away by its routes.
    pub(super) code_jobs: CodeJobs,
    /// How far the vault lies behind its server.
    pub(super) vault_sync: tokio::sync::watch::Receiver<crate::vault_sync::Standing>,
    /// Held while files of the vault are replaced; a write that does not go through `engine` waits for it itself.
    pub(super) vault_gate: Arc<tokio::sync::RwLock<()>>,
    /// The other calendars of this device; none: this hub keeps none.
    pub(super) calendars: Option<Arc<crate::calendars::Calendars>>,
    /// The calendar entries as an `.ics` file; none: this hub writes none.
    pub(super) time_export: Option<Arc<crate::time_export::TimeExport>>,
    /// The calendar entries under an address of this PC; none: this hub has none.
    pub(super) time_feed: Option<Arc<crate::time_feed::TimeFeed>>,
    /// Where a mail with reminders leaves the hub; none: this hub has no mail account.
    pub(super) mail: Option<Arc<dyn crate::mail::Transport>>,
    /// The mail account of the settings, for the routes that set it up; none: the page offers none.
    pub(super) mail_account: Option<Arc<crate::smtp::SmtpAccount>>,
    /// The previews and the sequences of the invitations of meetings; none: nothing is kept.
    pub(super) meetings: Option<Arc<crate::meetings::MeetingFiles>>,
    pub(super) engine: Option<Arc<dyn Engine>>,
    pub(super) store: Arc<SnapshotStore>,
    pub(super) search: Option<Arc<SearchIndex>>,
    /// The search over the meetings; none: no vault, or an engine without `meeting_bodies`.
    pub(super) meeting_search: Option<Arc<crate::meeting_search::MeetingSearch>>,
    pub(super) details: StdMutex<Details>,
    /// The state of the claims `origin` held at the last answer (`claims_refresh`), of this vault.
    pub(super) claims_rev: StdMutex<Option<String>>,
    /// The check of the vault, run as a job: at most one at a time, and gone with the vault.
    pub(super) check: StdMutex<CheckJob>,
    /// When the last check was started, by a person or by the hub itself.
    pub(super) check_started: StdMutex<Option<tokio::time::Instant>>,
    /// Whether the hub runs the check again after the vault was changed (see `follow_changes`): on once a person
    /// started a check without `refs`, off when one with `refs` was started (running it again would take those out).
    pub(super) auto_check: std::sync::atomic::AtomicBool,
    /// The parameters of the last check a person started (the area), which the hub's own runs repeat.
    pub(super) check_params: StdMutex<serde_json::Map<String, serde_json::Value>>,
    /// The follower of the changes is started once for a runtime.
    pub(super) auto_check_started: std::sync::atomic::AtomicBool,
    /// Set when the runtime is retired (another vault was chosen): nothing is started in it any more.
    pub(super) retired: std::sync::atomic::AtomicBool,
    pub(super) jobs: StdMutex<Vec<JoinHandle<()>>>,
    // Kept alive: the refresher ends when every sender of hints is gone, and
    // the timer must keep running even if the file watcher could not start.
    pub(super) _hints: Option<mpsc::UnboundedSender<Hint>>,
    pub(super) _watcher: Option<fswatch::Watcher>,
    /// A change of the finished tasks (the Backlogs), which the snapshot does not hold: the count of them, for the event
    /// streams (`event: finished`).
    pub(super) finished: broadcast::Sender<u64>,
    /// Every signal of a change of the finished tasks, counted at once (the event above waits for a quiet time): what
    /// the hub holds of the finished tasks is held for one value of it (`device_finished`).
    pub(super) finished_seen: Arc<std::sync::atomic::AtomicU64>,
    /// Every change of the calendar entries (`<area>/TIME/*.md`, private study time `<area>/STUDY/*.md`) the watcher
    /// saw, counted at once: they are in no `rev`, so what the hub holds of them (`time_stats`, `time_entries`,
    /// `time_by_path`) is held for one value of it (`fswatch::time_file`).
    pub(super) time_seen: Arc<std::sync::atomic::AtomicU64>,
    /// The same changes, once per burst, for the event streams (`event: time`).
    pub(super) times: broadcast::Sender<u64>,
}

impl Runtime for VaultRuntime {
    type Target = VaultTarget;

    fn status(&self) -> &HubStatus {
        self.released
            .as_ref()
            .and_then(|r| r.closed_status())
            .or_else(|| self.late_status.get())
            .unwrap_or(&self.status)
    }

    fn stop(&self) {
        VaultRuntime::stop(self);
    }

    fn setup_required(&self) -> Option<&'static str> {
        appkit_hub::discovery::setup_reason(Runtime::status(self).problem)
    }
}

/// What does not change when another vault is chosen but belongs to the state of one vault.
#[derive(Clone)]
pub(super) struct AppParts {
    /// `HH:MM`: the hour of the reminders, which is also the hour the figures of the day are written down from.
    pub(super) send_at: String,
    pub(super) classes: Arc<AreaPolicy>,
    pub(super) opener: Option<Arc<dyn FileOpener>>,
    pub(super) login: Option<Arc<dyn crate::loginentry::LoginEntry>>,
    pub(super) keep_running: Option<Arc<dyn crate::keeprunning::KeepRunning>>,
    pub(super) brief_mine: Option<Arc<crate::briefmine::Mine>>,
    pub(super) phone_view: Option<Arc<crate::phoneview::PhoneView>>,
    pub(super) reading: Option<Arc<dyn crate::reading::ReadingAdmin>>,
    pub(super) cloud: Option<Arc<crate::cloud::Cloud>>,
    pub(super) engine_vars: Option<Arc<dyn crate::enginevars::EngineVarsAdmin>>,
    pub(super) takt: Option<Arc<dyn crate::takt::Takt>>,
    pub(super) family: Option<Arc<dyn crate::family::FamilyApps>>,
    pub(super) agent: Option<Arc<dyn crate::agent::JobIntake>>,
    pub(super) first_start: Option<Arc<dyn crate::firststart::FirstStart>>,
    pub(super) github: Option<Arc<super::github::GithubVaults>>,
    pub(super) all_vaults: Option<Arc<crate::allvaults::AllVaultsCheck>>,
    pub(super) other_vaults: Option<Arc<dyn crate::crossvault::OtherVaults>>,
    pub(super) sheet_run: Option<Arc<crate::sheetrun::SheetRunJob>>,
    pub(super) testing: Option<Arc<crate::testing_link::TestingLink>>,
    pub(super) usage: Option<Arc<UsageLog>>,
    pub(super) streams: Arc<StreamCounter>,
    pub(super) attach_dirs: Arc<Vec<String>>,
    pub(super) upload_dir: Option<Arc<PathBuf>>,
    pub(super) upload_max_bytes: u64,
    pub(super) upload_engine: Option<UploadEngine>,
    pub(super) snapshot_root: Option<Arc<PathBuf>>,
    pub(super) repos: Option<Arc<crate::repos::Store>>,
    pub(super) repo_status: Option<Arc<crate::repos::status::Status>>,
    /// The jobs with text of repositories this hub sent (`agent_code`): only these are read and put away by its routes.
    pub(super) code_jobs: CodeJobs,
    pub(super) vault_sync: Option<Arc<crate::vault_sync::VaultSync>>,
    pub(super) calendars: Option<Arc<crate::calendars::Calendars>>,
    /// The calendar entries as an `.ics` file; none: this hub writes none.
    pub(super) time_export: Option<Arc<crate::time_export::TimeExport>>,
    /// The calendar entries under an address of this PC; none: this hub has none.
    pub(super) time_feed: Option<Arc<crate::time_feed::TimeFeed>>,
    pub(super) mail: Option<Arc<dyn crate::mail::Transport>>,
    pub(super) mail_account: Option<Arc<crate::smtp::SmtpAccount>>,
    pub(super) meetings: Option<Arc<crate::meetings::MeetingFiles>>,
    /// Web Push to the paired phones; none: this hub sends none.
    pub(super) push: Option<HubPush>,
}

impl VaultRuntime {
    /// Look at the areas once (`spawn_area_look`), for a runtime whose engine was not asked them: the start of the hub.
    pub(super) fn look_at_areas(&self) {
        let Some(engine) = self.engine.as_ref().filter(|_| self.status.engine_ready) else {
            return;
        };
        let job = spawn_area_look(
            Arc::clone(engine),
            Arc::clone(&self.classes),
            self.vault.clone(),
            &self.status,
            Arc::clone(&self.late_status),
        );
        if let Ok(mut jobs) = self.jobs.lock() {
            jobs.push(job);
        }
    }

    /// Stop the refresher, the indexer and the reads of the store. Those run on tasks of their own that no handle here
    /// ends: without the stop a first scan of the old vault went on beside the one of the new vault, up to the limit
    /// of a scan, and kept the old host alive.
    pub(super) fn stop(&self) {
        self.store.stop();
        if let Ok(mut jobs) = self.jobs.lock() {
            // Under the lock the jobs are kept in: a start that took the lock first has its handle drained below, one
            // that takes it after sees the flag.
            self.retired
                .store(true, std::sync::atomic::Ordering::Release);
            for job in jobs.drain(..) {
                job.abort();
            }
        }
    }
}

impl Drop for VaultRuntime {
    fn drop(&mut self) {
        self.stop();
    }
}

/// The jobs of the calendars other programs read, one per calendar the engine writes: its file follows what it is made
/// of when the person wants it to, and its address answers while it is switched on. All addresses share one set of
/// limits.
fn spawn_calendars(
    app: &AppParts,
    engine: &Arc<dyn Engine>,
    vault: &str,
    capabilities: &[String],
    time_seen: &Arc<std::sync::atomic::AtomicU64>,
    store: &Arc<SnapshotStore>,
    released: Option<&Arc<crate::released::Released>>,
) -> Vec<JoinHandle<()>> {
    use crate::time_export::{Calendar, Of};
    let mut jobs = Vec::new();
    let offered = || {
        Calendar::ALL
            .into_iter()
            .filter(|c| c.offered(capabilities))
    };
    // The tasks and the meetings are in the `rev` of the snapshot: its changes are counted like those of the day files.
    let vault_seen = Arc::new(std::sync::atomic::AtomicU64::new(0));
    if offered().any(|c| c != Calendar::Work) {
        jobs.push(tokio::spawn(count_changes(
            store.subscribe_quiet(),
            Arc::clone(&vault_seen),
        )));
    }
    let bounds = Arc::new(crate::time_feed::Bounds::new().only_while(released.cloned()));
    for calendar in offered() {
        let of = Of::new(vault, calendar);
        let seen = match calendar {
            Calendar::Work | Calendar::Study => time_seen,
            Calendar::Meetings | Calendar::Tasks => &vault_seen,
        };
        if let Some(export) = &app.time_export {
            jobs.push(tokio::spawn(Arc::clone(export).follow(
                Arc::clone(engine),
                of.clone(),
                Arc::clone(seen),
                crate::time_export::LOOK_EVERY,
            )));
        }
        if let Some(feed) = &app.time_feed {
            jobs.push(tokio::spawn(Arc::clone(feed).serve(
                Arc::clone(engine),
                of,
                Arc::clone(seen),
                Arc::clone(&bounds),
            )));
        }
    }
    jobs
}

/// Count every change of the snapshot in `seen`, until its store is gone.
async fn count_changes(
    mut changes: broadcast::Receiver<Arc<store::Change>>,
    seen: Arc<std::sync::atomic::AtomicU64>,
) {
    // one that was missed counts as well: something changed
    while !matches!(
        changes.recv().await,
        Err(broadcast::error::RecvError::Closed)
    ) {
        seen.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    }
}

/// The state for one vault, with the watcher and the jobs that keep it fresh.
pub(super) fn build_runtime(
    engine: Option<Arc<dyn Engine>>,
    status: HubStatus,
    vault: Option<PathBuf>,
    max_age: Option<Duration>,
    refresh: RefreshOptions,
    app: &AppParts,
) -> VaultRuntime {
    let vault_gate = Arc::new(tokio::sync::RwLock::new(()));
    let (engine, released) = match (engine, &vault) {
        (Some(engine), Some(vault)) => {
            let (engine, released) = crate::released::guarded(engine, &app.classes, vault);
            (Some(engine), released)
        }
        // Without its folder the areas cannot be watched: on a server such an engine answers nothing.
        (Some(_), None) if app.classes.wants_all_released() => (None, None),
        (engine, _) => (engine, None),
    };
    let engine = engine.map(|inner| {
        Arc::new(crate::vault_sync::Gated::new(
            inner,
            Arc::clone(&vault_gate),
        )) as Arc<dyn Engine>
    });
    let late_status = Arc::new(LateStatus::default());
    let read_by_store = engine.clone().map(|inner| {
        let late = Arc::clone(&late_status);
        let refused = move || {
            late.set(HubStatus {
                engine_ready: false,
                problem: Some(crate::marker::PROBLEM),
                capabilities: Vec::new(),
            });
        };
        Arc::new(crate::marker::Watched::new(inner, Box::new(refused))) as Arc<dyn Engine>
    });
    let store = SnapshotStore::new(
        read_by_store,
        crate::store::SHAPE,
        StoreOptions {
            max_age,
            ..StoreOptions::default()
        },
    );
    // The text of the tasks, for the search: kept by the hub, read by the engine.
    let search = engine
        .clone()
        .map(|engine| SearchIndex::new(engine, crate::engine::Calls::Bodies));
    let meeting_search = match (&engine, &vault) {
        (Some(engine), Some(vault))
            if status.capabilities.iter().any(|c| c == "meeting_bodies") =>
        {
            Some(crate::meeting_search::MeetingSearch::new(
                Arc::clone(engine),
                vault.clone(),
            ))
        }
        _ => None,
    };
    let folder = vault.clone();
    let mut jobs = Vec::new();
    let (finished, _) = broadcast::channel(16);
    let finished_seen = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let time_seen = Arc::new(std::sync::atomic::AtomicU64::new(0));
    let (times, _) = broadcast::channel(16);
    // The watcher only says "look again"; the refresher does the looking.
    let (mut hints, mut watcher) = (None, None);
    if let Some(vault) = vault {
        let (tx, rx) = mpsc::unbounded_channel();
        let (backlog_tx, backlog_rx) = mpsc::unbounded_channel();
        jobs.push(fswatch::spawn_told(
            backlog_rx,
            finished.clone(),
            Some(Arc::clone(&finished_seen)),
            refresh.debounce,
            refresh.max_wait,
        ));
        let (time_tx, time_rx) = mpsc::unbounded_channel();
        jobs.push(fswatch::spawn_told(
            time_rx,
            times.clone(),
            None,
            refresh.debounce,
            refresh.max_wait,
        ));
        match fswatch::start(
            &vault,
            tx.clone(),
            Some(backlog_tx),
            Some(fswatch::Times {
                seen: Arc::clone(&time_seen),
                told: time_tx,
            }),
        ) {
            Ok(started) => watcher = Some(started),
            // Not fatal: the timer and the rescan request still work.
            Err(e) => {
                eprintln!("note: the vault cannot be watched ({e}); scanning on a timer only");
            }
        }
        jobs.push(store::spawn_refresher(Arc::clone(&store), rx, refresh));
        // The first list of a vault whose files were never read takes minutes: they are opened ahead of it then.
        if status.engine_ready && engine.is_some() {
            jobs.push(super::cold_read::spawn(vault, Arc::clone(&store)));
        }
        hints = Some(tx);
    }
    // The indexer reads the first snapshot: only once the watcher runs, so that what changed before it is in that
    // snapshot (the watcher of macOS leaves out what it reports from before its start, `watch::predates`).
    if let Some(index) = &search {
        jobs.push(search::spawn_indexer(Arc::clone(index), &store));
    }
    // The notices of this vault, for the phones: only with an engine to read it.
    if let (Some(push), Some(folder), Some(engine)) = (&app.push, &folder, &engine) {
        jobs.push(self::push::spawn_notices(
            push.clone(),
            Arc::clone(engine),
            Arc::clone(&store),
            Arc::clone(&app.classes),
            released.clone(),
            folder.display().to_string(),
        ));
    }
    // The notices at a time of this vault (meetings, reminders at a time of day): only with an engine to read it.
    if let (Some(push), Some(folder), Some(engine)) = (&app.push, &folder, &engine)
        && let Some(scheduler) = &push.scheduler
    {
        jobs.push(self::schedule::spawn_schedule(
            self::schedule::ScheduleJob {
                scheduler: Arc::clone(scheduler),
                push: Some(Arc::clone(&push.push)),
                mail: app.mail.clone(),
                classes: Arc::clone(&app.classes),
                released: released.clone(),
                meetings: status.capabilities.iter().any(|c| c == "meetings"),
            },
            Arc::clone(engine),
            Arc::clone(&store),
            folder.display().to_string(),
        ));
    }
    // The series of the figures (`_Telemetry/history`), where the vault keeps one, and the engine can write it.
    if let (Some(folder), Some(engine)) = (&folder, &engine)
        && status.capabilities.iter().any(|c| c == "history")
    {
        jobs.push(self::history::spawn_history(
            Arc::clone(engine),
            store.subscribe_quiet(),
            folder.clone(),
            app.send_at.clone(),
            self::history::HistoryTiming::default(),
        ));
    }
    if let (Some(folder), Some(engine)) = (&folder, &engine) {
        jobs.extend(spawn_calendars(
            app,
            engine,
            &folder.display().to_string(),
            &status.capabilities,
            &time_seen,
            &store,
            released.as_ref(),
        ));
    }
    // The calendar links of this vault are asked again from time to time, so that a page finds them fresh.
    if let (Some(calendars), Some(folder), Some(_)) = (&app.calendars, &folder, &engine) {
        jobs.push(self::calendars::spawn_refresh(
            Arc::clone(calendars),
            folder.display().to_string(),
        ));
    }
    // The vault follows its server. A hub that does not look says that there is nothing to follow.
    let (standing, vault_sync) = tokio::sync::watch::channel(crate::vault_sync::Standing {
        look: crate::vault_sync::Look::None,
        looked_at: None,
    });
    if let (Some(sync), Some(folder)) = (&app.vault_sync, &folder) {
        standing.send_replace(crate::vault_sync::Standing::default());
        jobs.push(Arc::clone(sync).follow(folder.clone(), Arc::clone(&vault_gate), standing));
    }
    VaultRuntime {
        vault: folder,
        status,
        late_status,
        classes: Arc::clone(&app.classes),
        released,
        opener: app.opener.clone(),
        login: app.login.clone(),
        keep_running: app.keep_running.clone(),
        brief_mine: app.brief_mine.clone(),
        phone_view: app.phone_view.clone(),
        reading: app.reading.clone(),
        cloud: app.cloud.clone(),
        engine_vars: app.engine_vars.clone(),
        takt: app.takt.clone(),
        family: app.family.clone(),
        agent: app.agent.clone(),
        first_start: app.first_start.clone(),
        github: app.github.clone(),
        all_vaults: app.all_vaults.clone(),
        other_vaults: app.other_vaults.clone(),
        sheet_run: app.sheet_run.clone(),
        testing: app.testing.clone(),
        usage: app.usage.clone(),
        streams: Arc::clone(&app.streams),
        undos: Default::default(),
        attach_dirs: Arc::clone(&app.attach_dirs),
        upload_dir: app.upload_dir.clone(),
        upload_max_bytes: app.upload_max_bytes,
        upload_engine: app.upload_engine.clone(),
        snapshot_root: app.snapshot_root.clone(),
        repos: app.repos.clone(),
        repo_status: app.repo_status.clone(),
        code_jobs: Arc::clone(&app.code_jobs),
        vault_sync,
        vault_gate,
        calendars: app.calendars.clone(),
        time_export: app.time_export.clone(),
        time_feed: app.time_feed.clone(),
        mail: app.mail.clone(),
        mail_account: app.mail_account.clone(),
        meetings: app.meetings.clone(),
        engine,
        store,
        search,
        meeting_search,
        details: StdMutex::new(Details::default()),
        claims_rev: StdMutex::new(None),
        check: StdMutex::new(CheckJob::default()),
        check_started: StdMutex::new(None),
        auto_check: std::sync::atomic::AtomicBool::new(false),
        check_params: StdMutex::new(serde_json::Map::new()),
        auto_check_started: std::sync::atomic::AtomicBool::new(false),
        retired: std::sync::atomic::AtomicBool::new(false),
        jobs: StdMutex::new(jobs),
        _hints: hints,
        _watcher: watcher,
        finished,
        finished_seen,
        time_seen,
        times,
    }
}

/// A status that came after the start (`spawn_area_look`, `marker::Watched`), and a signal for the event streams that it
/// came: a page that read `hello` before it reads it again (`event: status`) instead of showing an empty or old list as
/// a working app.
pub(super) struct LateStatus {
    status: std::sync::OnceLock<HubStatus>,
    said: tokio::sync::watch::Sender<bool>,
}

impl Default for LateStatus {
    fn default() -> Self {
        Self {
            status: std::sync::OnceLock::new(),
            said: tokio::sync::watch::channel(false).0,
        }
    }
}

impl LateStatus {
    pub(super) fn get(&self) -> Option<&HubStatus> {
        self.status.get()
    }

    /// Takes the first status only, and says it to the streams then.
    pub(super) fn set(&self, status: HubStatus) {
        if self.status.set(status).is_ok() {
            self.said.send_replace(true);
        }
    }

    /// True once a status was set: at once for a stream opened after, on change for one open before.
    pub(super) fn watch(&self) -> tokio::sync::watch::Receiver<bool> {
        self.said.subscribe()
    }
}

/// The look at the areas, once the hub serves: a vault without one area is nearly always the wrong folder, so the
/// status says `vault_empty` then instead of an empty list that looks like a working app; and the areas without a data
/// class are named on the console. Not before the hub serves: `areas` reads every file of the vault.
pub(super) fn spawn_area_look(
    engine: Arc<dyn Engine>,
    classes: Arc<AreaPolicy>,
    vault: Option<PathBuf>,
    status: &HubStatus,
    late: Arc<LateStatus>,
) -> JoinHandle<()> {
    let capabilities = status.capabilities.clone();
    tokio::spawn(async move {
        match crate::app::area_names(engine.as_ref()).await {
            Ok(names) if names.is_empty() => {
                let place = vault.map_or_else(String::new, |v| format!(" in {}", v.display()));
                eprintln!("no area with ROADMAP/tasks or Backlog was found{place} (is this the right vault?)");
                late.set(HubStatus {
                    engine_ready: false,
                    problem: Some("vault_empty"),
                    capabilities,
                });
            }
            Ok(names) => {
                let open = classes.unclassified(names.iter().map(String::as_str));
                if !open.is_empty() {
                    eprintln!(
                        "note: {} of {} areas have no data class and are treated as unclassified \
                         (run `tasks-hub areas propose`): {}",
                        open.len(),
                        names.len(),
                        open.join(", ")
                    );
                }
                // Then the Backlog folders, before the Today tile asks for its counts: the first `finished` of a fresh
                // engine reads every finished task of the vault, which the page otherwise waits for. One question, its
                // answer unused; after `areas` (the engine answers one at a time), so the status is not held up by it.
                if capabilities.iter().any(|c| c == "finished") {
                    let warm = crate::engine::warm_finished();
                    if let Err(e) = engine.call(Calls::Finished, Some(&warm)).await {
                        eprintln!("note: could not read the finished tasks ahead: {e}");
                    }
                }
            }
            Err(e) => eprintln!("note: could not list the areas: {e}"),
        }
    })
}

/// The most task documents kept.
pub(super) const DETAILS_KEPT: usize = 64;
/// The most bytes all of them hold together: an entry can be large (the finished tasks a phone asked for, cut, over
/// every released area of a large vault are megabytes), so the number alone does not bound the memory.
pub(super) const DETAILS_BYTES: usize = 16 * 1024 * 1024;
/// The largest one answer held: a larger one is answered, but asked anew the next time.
pub(super) const DETAILS_ONE_MAX: usize = 4 * 1024 * 1024;
/// How long one is believed even when no change was seen: the watcher is the
/// way a change is noticed, and this bounds the harm of a notice that was lost.
pub(super) const DETAILS_TTL: Duration = Duration::from_secs(30);
/// How long an answer of `next` is believed: it depends on more than the state of the vault (a claim that runs out,
/// and the day), so it is held only against the questions of a moment (a page and its windows, a phone asking at the
/// same time), not for the life of a state.
pub(super) const NEXT_TTL: Duration = Duration::from_secs(5);

/// The documents of `task` the hub has answered for one state of the vault.
/// A document holds the blockers in both directions, so it is true for the
/// `rev` it was made for and for no other: a change of the vault empties
/// the whole table.
#[derive(Default)]
pub(super) struct Details {
    pub(super) rev: Option<String>,
    pub(super) docs: HashMap<String, (std::time::Instant, Bytes)>,
    pub(super) order: std::collections::VecDeque<String>,
    /// The bytes of all documents in `docs` (bounded by `DETAILS_BYTES`).
    pub(super) bytes: usize,
    /// Raised by every `forget`: an answer read before a write must not be kept after it. The scan after a write runs
    /// in the background, so the state (`rev`) can stay the same for a while after the write answered.
    pub(super) epoch: u64,
    /// The entries held together with one entry (`put_group`: the pieces of a phone's walk under the entry that stands
    /// for it), by that entry: pushed out, replaced and dropped together, so no piece is left without its entry.
    pub(super) groups: HashMap<String, Vec<String>>,
    /// For every entry held in a group, the entry that stands for the group.
    pub(super) member_of: HashMap<String, String>,
}

impl Details {
    /// The entry `id` held for `rev`, while it is younger than `ttl` (`DETAILS_TTL`, or less for an answer that depends
    /// on more than the state).
    pub(super) fn get_within(&mut self, rev: &str, id: &str, ttl: Duration) -> Option<Bytes> {
        if self.rev.as_deref() != Some(rev) {
            return None;
        }
        self.docs
            .get(id)
            .filter(|(at, _)| at.elapsed() < ttl)
            .map(|(_, doc)| doc.clone())
    }

    /// Take `id` out of the table, and nothing else.
    fn remove_entry(&mut self, id: &str) {
        if let Some((_, old)) = self.docs.remove(id) {
            self.bytes -= old.len();
        }
        self.order.retain(|held| held != id);
    }

    /// Drop the answer `id`: it was found out of date although the state of the vault did not change. An entry of a
    /// group takes the whole group with it.
    pub(super) fn drop_one(&mut self, id: &str) {
        let head = self
            .member_of
            .get(id)
            .cloned()
            .unwrap_or_else(|| id.to_owned());
        for member in self.groups.remove(&head).unwrap_or_default() {
            self.member_of.remove(&member);
            self.remove_entry(&member);
        }
        self.remove_entry(&head);
    }

    /// Take one entry out without its group: an entry that ran out on its own (its time) while the rest is held.
    #[cfg(test)]
    pub(super) fn remove_piece_for_test(&mut self, id: &str) {
        self.remove_entry(id);
    }

    fn clear(&mut self) {
        self.docs.clear();
        self.order.clear();
        self.groups.clear();
        self.member_of.clear();
        self.bytes = 0;
    }

    /// Drop every document held: a write changed something the state of the vault may not show.
    pub(super) fn forget(&mut self) {
        self.clear();
        self.epoch += 1;
    }

    /// Begin the table anew for another state of the vault.
    fn for_rev(&mut self, rev: &str) {
        if self.rev.as_deref() != Some(rev) {
            self.rev = Some(rev.to_owned());
            self.clear();
        }
    }

    /// Put `doc` as the newest entry (what was held for `id` before, with its group, goes first).
    fn insert(&mut self, id: &str, doc: Bytes) {
        self.drop_one(id);
        self.bytes += doc.len();
        self.docs
            .insert(id.to_owned(), (std::time::Instant::now(), doc));
        self.order.push_back(id.to_owned());
    }

    /// The oldest go first, a group as a whole, until both the number and the bytes are within their bounds. What was
    /// put last fits (`put` and `put_group` check it before), so it is never what goes.
    fn shrink(&mut self) {
        while self.order.len() > DETAILS_KEPT || self.bytes > DETAILS_BYTES {
            let Some(old) = self.order.front().cloned() else {
                break;
            };
            self.drop_one(&old);
            // Gone in any case, so the loop ends even if the groups were ever out of step.
            self.member_of.remove(&old);
            self.remove_entry(&old);
        }
    }

    /// Keep `doc` for `rev`, unless a write dropped the table since the engine was asked (`epoch`, read before the
    /// question): the document may then be the one of before the write, under a state that is not yet scanned anew.
    pub(super) fn put_since(&mut self, epoch: u64, rev: &str, id: &str, doc: Bytes) {
        if self.epoch == epoch {
            self.put(rev, id, doc);
        }
    }

    pub(super) fn put(&mut self, rev: &str, id: &str, doc: Bytes) {
        self.for_rev(rev);
        if doc.len() > DETAILS_ONE_MAX {
            // Not held; the one held before for `id` is not the answer of the state any more.
            self.drop_one(id);
            return;
        }
        // The answer just written is the newest: it does not keep the place of the one it replaces, or it would be
        // the first pushed out.
        self.insert(id, doc);
        self.shrink();
    }

    /// Keep `head` under `id` together with `members` (id and document each) for `rev`, unless a write dropped the
    /// table since `epoch`: held, replaced, pushed out and dropped as one. A group that would not fit on its own (more
    /// than `DETAILS_BYTES` or `DETAILS_KEPT` together, or one entry over `DETAILS_ONE_MAX`) is not held at all, and
    /// pushes nothing else out; what was held under `id` before goes in any case.
    pub(super) fn put_group(
        &mut self,
        epoch: u64,
        rev: &str,
        id: &str,
        head: Bytes,
        members: Vec<(String, Bytes)>,
    ) {
        if self.epoch != epoch {
            return;
        }
        self.for_rev(rev);
        self.drop_one(id);
        let bytes = head.len() + members.iter().map(|(_, doc)| doc.len()).sum::<usize>();
        let too_large = std::iter::once(&head)
            .chain(members.iter().map(|(_, doc)| doc))
            .any(|doc| doc.len() > DETAILS_ONE_MAX);
        if too_large || bytes > DETAILS_BYTES || members.len() + 1 > DETAILS_KEPT {
            return;
        }
        let mut names = Vec::with_capacity(members.len());
        for (member, doc) in members {
            self.insert(&member, doc);
            self.member_of.insert(member.clone(), id.to_owned());
            names.push(member);
        }
        self.insert(id, head);
        self.groups.insert(id.to_owned(), names);
        self.shrink();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The scan after a write runs in the background, so the state stays the same for a while after the write: a
    /// document asked before the write and kept after it would be served as the state's until the scan ends.
    #[test]
    fn a_document_asked_before_a_write_is_not_kept_after_it() {
        let mut details = Details::default();
        let asked = details.epoch;
        // The write answers: the table is dropped, the state (`rev:1`) is not scanned anew yet.
        details.forget();
        details.put_since(
            asked,
            "rev:1",
            "a/x",
            Bytes::from_static(b"before the write"),
        );
        assert_eq!(details.get_within("rev:1", "a/x", DETAILS_TTL), None);
        // One asked after the write is kept.
        let asked = details.epoch;
        details.put_since(
            asked,
            "rev:1",
            "a/x",
            Bytes::from_static(b"after the write"),
        );
        assert_eq!(
            details.get_within("rev:1", "a/x", DETAILS_TTL),
            Some(Bytes::from_static(b"after the write"))
        );
    }

    fn sized(n: usize) -> Bytes {
        Bytes::from(vec![b'x'; n])
    }

    /// A phone's finished tasks of a large vault are megabytes per question: the table is bounded by its bytes, not
    /// only by the number of entries, and the oldest go first.
    #[test]
    fn entries_over_the_byte_budget_push_out_the_oldest() {
        let mut details = Details::default();
        let quarter = DETAILS_BYTES / 4;
        for id in ["a", "b", "c", "d"] {
            details.put("rev:1", id, sized(quarter));
        }
        assert_eq!(details.bytes, DETAILS_BYTES);
        // One more byte than the budget: the oldest goes, the rest stays.
        details.put("rev:1", "e", sized(1));
        assert_eq!(details.get_within("rev:1", "a", DETAILS_TTL), None);
        for id in ["b", "c", "d", "e"] {
            assert!(
                details.get_within("rev:1", id, DETAILS_TTL).is_some(),
                "{id} kept"
            );
        }
        assert_eq!(details.bytes, 3 * quarter + 1);
        // A new answer for a held entry counts its own size, not both.
        details.put("rev:1", "b", sized(1));
        assert_eq!(details.bytes, 2 * quarter + 2);
        details.drop_one("c");
        assert_eq!(details.bytes, quarter + 2);
        details.forget();
        assert_eq!(details.bytes, 0);
    }

    /// A new answer for an entry already held moves it to the end of the order: when the budget is short, the one
    /// just written is not the first to go.
    #[test]
    fn an_entry_written_anew_is_not_the_first_to_go() {
        let mut details = Details::default();
        details.put("rev:1", "a", sized(1));
        for id in ["b", "c", "d"] {
            details.put("rev:1", id, sized(DETAILS_ONE_MAX));
        }
        details.put("rev:1", "e", sized(DETAILS_ONE_MAX - 1));
        assert_eq!(details.bytes, DETAILS_BYTES);
        details.put("rev:1", "a", sized(DETAILS_ONE_MAX));
        assert_eq!(
            details.get_within("rev:1", "a", DETAILS_TTL),
            Some(sized(DETAILS_ONE_MAX))
        );
        assert_eq!(details.get_within("rev:1", "b", DETAILS_TTL), None);
        for id in ["c", "d", "e"] {
            assert!(
                details.get_within("rev:1", id, DETAILS_TTL).is_some(),
                "{id} kept"
            );
        }
        assert_eq!(details.order, ["c", "d", "e", "a"]);
        assert_eq!(details.bytes, 3 * DETAILS_ONE_MAX + DETAILS_ONE_MAX - 1);
    }

    fn group(n: usize, size: usize) -> Vec<(String, Bytes)> {
        (0..n).map(|i| (format!("g {i}"), sized(size))).collect()
    }

    /// A group is pushed out as a whole: when one of its entries is the oldest, the others go with it, and no entry is
    /// left without the one that stands for the group.
    #[test]
    fn a_group_is_pushed_out_as_a_whole() {
        let mut details = Details::default();
        let quarter = DETAILS_BYTES / 4;
        // Half the budget: 10 bytes for the entry, the rest in two pieces.
        details.put_group(0, "rev:1", "g", sized(10), group(2, quarter - 5));
        for id in ["a", "b"] {
            details.put("rev:1", id, sized(quarter));
        }
        assert!(details.get_within("rev:1", "g", DETAILS_TTL).is_some());
        // One more: the oldest is a piece of the group; the group goes, every entry of it.
        details.put("rev:1", "c", sized(quarter));
        for id in ["g", "g 0", "g 1"] {
            assert_eq!(details.get_within("rev:1", id, DETAILS_TTL), None, "{id}");
        }
        for id in ["a", "b", "c"] {
            assert!(
                details.get_within("rev:1", id, DETAILS_TTL).is_some(),
                "{id}"
            );
        }
        assert_eq!(details.bytes, 3 * quarter);
        assert!(details.groups.is_empty() && details.member_of.is_empty());
    }

    /// A group put anew under the same entry replaces the old one with all its entries; dropping one entry of a group
    /// drops all of it.
    #[test]
    fn a_group_put_anew_or_dropped_leaves_no_entry_behind() {
        let mut details = Details::default();
        details.put_group(0, "rev:1", "g", sized(10), group(3, 100));
        details.put_group(
            0,
            "rev:1",
            "g",
            sized(10),
            vec![("h 0".to_owned(), sized(100))],
        );
        for id in ["g 0", "g 1", "g 2"] {
            assert_eq!(details.get_within("rev:1", id, DETAILS_TTL), None, "{id}");
        }
        assert_eq!(details.bytes, 110);
        details.drop_one("h 0");
        assert_eq!(details.get_within("rev:1", "g", DETAILS_TTL), None);
        assert_eq!(details.bytes, 0);
        assert!(
            details.order.is_empty() && details.groups.is_empty() && details.member_of.is_empty()
        );
    }

    /// A group that does not fit on its own is not held, and pushes nothing else out.
    #[test]
    fn a_group_over_the_budget_is_not_held_and_pushes_nothing_out() {
        let mut details = Details::default();
        details.put("rev:1", "a", sized(10));
        details.put_group(0, "rev:1", "g", sized(10), group(5, DETAILS_ONE_MAX));
        assert_eq!(details.get_within("rev:1", "g", DETAILS_TTL), None);
        assert_eq!(details.get_within("rev:1", "g 0", DETAILS_TTL), None);
        assert_eq!(
            details.get_within("rev:1", "a", DETAILS_TTL),
            Some(sized(10))
        );
        assert_eq!(details.bytes, 10);
        // Too many entries, and one entry too large, are refused alike; a write since the question holds nothing.
        details.put_group(0, "rev:1", "g", sized(1), group(DETAILS_KEPT, 1));
        details.put_group(0, "rev:1", "g", sized(1), group(1, DETAILS_ONE_MAX + 1));
        details.put_group(1, "rev:1", "g", sized(1), group(1, 1));
        assert_eq!(details.get_within("rev:1", "g", DETAILS_TTL), None);
        assert_eq!(details.order.len(), 1);
    }

    /// One answer larger than `DETAILS_ONE_MAX` is not held at all, and the one held before for the same entry goes
    /// (it is no longer the answer of the state).
    #[test]
    fn an_entry_too_large_is_not_held() {
        let mut details = Details::default();
        details.put("rev:1", "small", sized(10));
        details.put("rev:1", "big", sized(10));
        details.put("rev:1", "big", sized(DETAILS_ONE_MAX + 1));
        assert_eq!(details.get_within("rev:1", "big", DETAILS_TTL), None);
        assert_eq!(
            details.get_within("rev:1", "small", DETAILS_TTL),
            Some(sized(10))
        );
        assert_eq!(details.bytes, 10);
        assert_eq!(details.order.len(), 1);
        // A new state empties the count with the table.
        details.put("rev:2", "x", sized(5));
        assert_eq!(details.bytes, 5);
    }
}
