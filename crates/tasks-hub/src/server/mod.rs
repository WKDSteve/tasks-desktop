//! The local HTTP server: loopback only, every request checked before any
//! route sees it (concept 5.5).
//!
//! The order inside [`guard`] is the contract, and each step has a test in
//! `hub-testkit/tests/it/security.rs`:
//!
//! 1. `Host` is one of our three loopback names (DNS rebinding);
//! 2. a declared body over the limit is refused unread;
//! 3. `Origin` (if sent) and `Sec-Fetch-Site` (if sent) are ours;
//! 4. the method is one the route knows;
//! 5. a mutation without `Origin` is a program client: it needs a bearer
//!    credential and must not look like a browser;
//! 6. the rate limit for mutations (`ops` has a coarse one of its own here, dry
//!    runs included, and its writes are counted again by the handler: only the
//!    body tells a write from a dry run);
//! 7. the credential the route needs (none, the control secret, a session);
//! 8. a mutation carries `application/json`.
//!
//! The data routes (`snapshot`, `task`, `next`, `areas`) sit under `/api/`,
//! so they are closed to anything without a session. A route added later
//! is closed the same way until it is deliberately opened.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use appkit_core::authn::{Clock, Secret};
use axum::body::{Body, Bytes};
use axum::extract::{DefaultBodyLimit, RawQuery, State};
use axum::http::header::{self, HeaderMap, HeaderValue};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::Router;
use serde_json::json;
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;

use appkit_hub::devices::Level;
use appkit_hub::{
    bearer, error_body, etag_matches, json_response, no_query, not_modified, parse_query, single,
    too_many, vault_request, vault_text, BuildRuntime, Caller, ServeParts,
};

use crate::classes::{AreaPolicy, Shown};
use crate::editor::FileOpener;
use crate::engine::{Calls, Engine, EngineError, Method};
use crate::search::{self, SearchIndex};
use crate::store::{self, RefreshOptions, SnapshotStore, StoreOptions};
use crate::ui::UiFiles;
use crate::usage::UsageLog;
use crate::watch::{self as fswatch, Hint};
use appkit_hub::streams::StreamCounter;

mod agent_code;
mod answer;
mod assets;
mod badge;
mod boards;
mod brief;
mod calendars;
mod chapters;
mod check;
mod checklists;
mod cloud;
mod code_places;
mod cold_read;
mod contacts;
mod crossvault;
pub(crate) mod device_cut;
mod events;
mod github;
mod history;
mod learn;
mod linked;
mod local;
mod mail;
mod media;
mod meetings;
mod paths;
mod phone_undo;
mod phone_view;
mod push;
mod reading;
mod report_files;
mod repos;
mod routes;
mod runtime;
mod schedule;
mod settings;
mod setup;
mod takt;
mod testing;
mod time;
mod time_export;
mod time_feed;
mod upload;
mod vault_sync;
pub use self::upload::DEFAULT_UPLOAD_MAX_BYTES;
mod vaults;

pub use self::push::HubPush;
pub use self::settings::{ServerConfig, WatchConfig};
pub use self::vaults::VaultTarget;
pub use appkit_hub::{
    BoxFuture, GuardRules, HubStatus, Limits, RunningServer, Runtime, VaultAdmin, VaultInfo,
    VaultList,
};

use self::agent_code::CodeJobs;
use self::answer::*;
use self::check::*;
use self::events::*;
use self::routes::*;
use self::runtime::*;

/// The name the hub gives itself in `hello` and in `hub.json`.
pub const APP_NAME: &str = crate::IDENTITY.app;

/// The default port. It is part of the origin, so it is fixed (concept 3.3);
/// below the ephemeral ranges of Windows (49152) and Linux (32768).
pub const DEFAULT_PORT: u16 = crate::IDENTITY.default_port;

/// The core of the hub with the runtime of this app.
type Shared = appkit_hub::Core<VaultRuntime>;

/// Bind and serve.
///
/// # Errors
///
/// An I/O error of binding, or `InvalidInput` for an address that is not
/// loopback.
pub async fn start(cfg: ServerConfig) -> std::io::Result<RunningServer> {
    start_with(cfg, Extras::default()).await
}

/// Makes an engine process for one upload.
pub type UploadEngine =
    Arc<dyn Fn() -> BoxFuture<'static, Result<Arc<dyn Engine>, String>> + Send + Sync>;

/// What a hub may have besides the data routes.
#[derive(Default)]
pub struct Extras {
    /// The list of vaults the page may choose from.
    pub vaults: Option<Arc<dyn VaultAdmin<VaultTarget>>>,
    /// How a task file is shown in Neovim.
    pub opener: Option<Arc<dyn FileOpener>>,
    /// The run of the test sheets of a task; none: the route says this hub has none.
    pub sheet_run: Option<Arc<crate::sheetrun::SheetRunJob>>,
    /// The pairing of this hub with the testing hub (`tasks-hub testing link`), for a phone that starts the test
    /// sheets of a task there; none: the routes say this hub has none.
    pub testing: Option<Arc<crate::testing_link::TestingLink>>,
    /// The check over all vaults; none: the route says this hub has none.
    pub all_vaults: Option<Arc<crate::allvaults::AllVaultsCheck>>,
    /// The other vaults, for an entry of a checklist made a task of one of them; none: the routes say this hub has
    /// none.
    pub other_vaults: Option<Arc<dyn crate::crossvault::OtherVaults>>,
    /// The entry that starts the hub at login; none: the page offers no switch.
    pub login: Option<Arc<dyn crate::loginentry::LoginEntry>>,
    /// The order to stay of a hub in the background (`keep_running` of the settings); none: the page offers no switch.
    pub keep_running: Option<Arc<dyn crate::keeprunning::KeepRunning>>,
    /// The addresses of the person for the short report; none: only those of git.
    pub brief_mine: Option<Arc<crate::briefmine::Mine>>,
    /// What paired phones see; none: cut by class, as on a server.
    pub phone_view: Option<Arc<crate::phoneview::PhoneView>>,
    /// The folders whose PDFs a learning point may open, and the viewer (`reading` of the settings); none: the page
    /// opens no file.
    pub reading: Option<Arc<dyn crate::reading::ReadingAdmin>>,
    /// The folders of sync services on this device (`cloud` of the settings); none: the page offers none.
    pub cloud: Option<Arc<crate::cloud::Cloud>>,
    /// The variables the engine gets besides the fixed ones (`engine_vars` of the settings); none: the page offers no
    /// list to change.
    pub engine_vars: Option<Arc<dyn crate::enginevars::EngineVarsAdmin>>,
    /// takt, the player of the family; none: the page offers no way to open a recording in it.
    pub takt: Option<Arc<dyn crate::takt::Takt>>,
    /// The other apps of the family (ai-desktop); none: the route says none is found.
    pub family: Option<Arc<dyn crate::family::FamilyApps>>,
    /// Where a task is handed to an agent (ai-desktop's job intake); none: the route says this hub hands nothing over.
    pub agent: Option<Arc<dyn crate::agent::JobIntake>>,
    /// The steps of the first start in the page; none: the page only says what is missing.
    pub first_start: Option<Arc<dyn crate::firststart::FirstStart>>,
    /// GitHub, asked with the `gh` and `git` of this machine, for a vault from a repository; none: the picker says that
    /// there is no `gh`.
    pub github: Option<appkit_hub::github::Github>,
    /// The folders `attach` takes the newest screenshot from (the settings' `attach_dirs`); none: only the clipboard.
    pub attach_dirs: Vec<std::path::PathBuf>,
    /// The folder of the hub's own a file from the page lies in until the engine has taken it; none: this hub takes no
    /// files.
    pub upload_dir: Option<std::path::PathBuf>,
    /// The largest file one upload takes; none: [`DEFAULT_UPLOAD_MAX_BYTES`].
    pub upload_max_bytes: Option<u64>,
    /// The engine process that copies one upload; none: the engine of the page does it, within its time limit.
    pub upload_engine: Option<UploadEngine>,
    /// The folder of the plugin checkouts (`REPOS_DIR`) the text snapshots of the test sheets are read from; none: the
    /// route answers 404.
    pub snapshot_root: Option<std::path::PathBuf>,
    /// The repo tiles of this device (`repos.json` in the config folder); none: the routes say this hub keeps none.
    pub repos: Option<Arc<crate::repos::Store>>,
    /// The state of the repos of the tiles (their checkout, the CI of their newest push: `crate::repos::status`);
    /// none: the route says this hub looks at none.
    pub repo_status: Option<Arc<crate::repos::status::Status>>,
    /// How the vault follows its server (`crate::vault_sync`); none: this hub does not look, and says nothing of it.
    pub vault_sync: Option<Arc<crate::vault_sync::VaultSync>>,
    /// The other calendars of this device (`crate::calendars`); none: the routes say this hub keeps none.
    pub calendars: Option<Arc<crate::calendars::Calendars>>,
    /// The calendar entries as an `.ics` file (`crate::time_export`); none: the route says this hub writes none.
    pub time_export: Option<Arc<crate::time_export::TimeExport>>,
    /// The calendar entries under an address of this PC (`crate::time_feed`); none: the route says so.
    pub time_feed: Option<Arc<crate::time_feed::TimeFeed>>,
    /// Where a mail with reminders leaves the hub (`crate::mail`); none: the route says this hub has no mail account.
    pub mail: Option<Arc<dyn crate::mail::Transport>>,
    /// The mail account of the settings (`crate::smtp`), for the routes that set it up; none: the page offers none. The
    /// same account is `mail` in a hub that has one.
    pub mail_account: Option<Arc<crate::smtp::SmtpAccount>>,
    /// The previews and the sequences of the invitations of meetings (`crate::meetings`), beside the settings; none:
    /// each preview is made anew and every invitation has the sequence 0.
    pub meetings: Option<Arc<crate::meetings::MeetingFiles>>,
    /// The name of this machine in the tailnet (`pc.example.ts.net`), for a phone that comes through Tailscale Serve;
    /// none: only loopback. Needs the devices of `ServerConfig`.
    pub tailnet: Option<String>,
    /// Web Push to the paired phones (`remind`, `decision`); none: this hub sends none. Needs the devices of
    /// `ServerConfig`.
    pub push: Option<HubPush>,
    /// Tests only: routes the guard lets a paired device through to (at `read`), so that what answers it is the
    /// handler's own refusal, the second wall of a route that is not released for devices. Empty in every hub.
    #[doc(hidden)]
    pub past_the_guard: Vec<&'static str>,
    /// The runtime of the start looks at the areas of the vault once the hub serves (`spawn_area_look`): the start did
    /// not ask them (`app::AreaCheck::Later`). Off where the engine was asked already, and in the tests.
    pub look_at_areas: bool,
    /// The hub runs as a server (`crate::released::is_server`): nobody is at its machine, so it starts no program there
    /// and takes no path of it (`local`).
    pub as_server: bool,
}

/// Bind and serve, with a list of vaults the page may choose from.
///
/// The runtime (watcher, refresher, indexer) is built before the address is checked and bound: an address that is
/// refused (not loopback, in use) builds one that is dropped again at once, whose `Drop` stops its watcher and jobs.
/// `app::serve` asks a second time after `AddrInUse`, so such a start builds the runtime twice.
///
/// # Errors
///
/// As [`start`].
pub async fn start_with(cfg: ServerConfig, extras: Extras) -> std::io::Result<RunningServer> {
    let Extras {
        vaults,
        opener,
        sheet_run,
        testing,
        all_vaults,
        other_vaults,
        login,
        keep_running,
        brief_mine,
        phone_view,
        reading,
        cloud,
        engine_vars,
        takt,
        family,
        agent,
        first_start,
        github,
        attach_dirs,
        upload_dir,
        upload_max_bytes,
        upload_engine,
        snapshot_root,
        repos,
        repo_status,
        vault_sync,
        calendars,
        time_export,
        time_feed,
        mail,
        mail_account,
        meetings,
        tailnet,
        push,
        past_the_guard,
        look_at_areas,
        as_server,
    } = extras;
    let rules = self::local::named(guard_rules(), as_server);
    let rules = past_the_guard.iter().fold(rules, |rules, name| {
        rules.with_device_route(crate::IDENTITY.route(name), Level::Read)
    });
    let guard_rules = device_rules(
        rules,
        cfg.devices.clone(),
        tailnet,
        push.as_ref().map(|p| Arc::clone(&p.push)),
    )?;
    if let Some(dir) = &upload_dir {
        appkit_hub::upload::sweep(dir);
    }
    let (vault, refresh) = match cfg.watch {
        Some(w) => (Some(w.vault), w.refresh),
        None => (None, RefreshOptions::default()),
    };
    // The hour the reminders go out from is the hour the hub writes down the figures of the day from.
    let send_at = push.as_ref().map_or_else(
        || crate::notices::DEFAULT_SEND_AT.to_owned(),
        |p| p.notices.send_at().to_owned(),
    );
    let parts = AppParts {
        send_at,
        classes: cfg.policy,
        opener,
        sheet_run,
        testing,
        all_vaults,
        other_vaults,
        login,
        keep_running,
        brief_mine,
        phone_view,
        reading,
        cloud,
        engine_vars,
        takt,
        family,
        agent,
        first_start,
        github: github.map(|g| Arc::new(self::github::GithubVaults::new(g))),
        usage: cfg.usage,
        streams: Arc::new(StreamCounter::default()),
        snapshot_root: snapshot_root.map(Arc::new),
        upload_dir: upload_dir.map(Arc::new),
        upload_max_bytes: upload_max_bytes.unwrap_or(DEFAULT_UPLOAD_MAX_BYTES),
        upload_engine,
        repos,
        repo_status,
        code_jobs: CodeJobs::default(),
        vault_sync,
        calendars,
        time_export,
        time_feed,
        mail,
        mail_account,
        meetings,
        push,
        attach_dirs: Arc::new(
            attach_dirs
                .iter()
                .map(|d| d.to_string_lossy().into_owned())
                .collect(),
        ),
    };
    let max_age = cfg.limits.snapshot_max_age;
    let runtime = build_runtime(
        cfg.engine,
        cfg.status,
        vault,
        max_age,
        refresh.clone(),
        &parts,
    );
    if look_at_areas {
        runtime.look_at_areas();
    }
    let build: BuildRuntime<VaultRuntime> = Arc::new(move |target: VaultTarget| {
        // The classes belong to the vault: the one that is chosen brings its own.
        let mut app = parts.clone();
        if let Some(policy) = target.policy {
            app.classes = policy;
        }
        build_runtime(
            target.engine,
            target.status,
            target.vault,
            max_age,
            refresh.clone(),
            &app,
        )
    });
    appkit_hub::serve(
        ServeParts {
            addr: cfg.addr,
            limits: cfg.limits,
            clock: cfg.clock,
            pairing_ttl: cfg.pairing_ttl,
            control_secret: cfg.control_secret,
            instance: cfg.instance,
            app: APP_NAME,
            version: crate::VERSION,
            build_id: crate::BUILD,
            guard_rules,
            ui: Arc::new(cfg.ui),
            runtime,
            build,
            vaults,
        },
        app_routes,
    )
    .await
}

/// The rules of the guard with the devices this hub keeps, the tailnet name it answers to and its push. A tailnet name
/// or a push without devices, or a name that is not a plain host name, is a mistake of the settings: `InvalidInput`, the
/// hub does not start.
fn device_rules(
    rules: GuardRules,
    devices: Option<PathBuf>,
    tailnet: Option<String>,
    push: Option<Arc<appkit_hub::push::Push>>,
) -> std::io::Result<GuardRules> {
    let invalid = |why: String| std::io::Error::new(std::io::ErrorKind::InvalidInput, why);
    let rules = match devices {
        Some(file) => rules.with_devices(file),
        None => rules,
    };
    let rules = match push {
        None => rules,
        Some(_) if rules.devices_file().is_none() => {
            return Err(invalid(
                "push needs the paired devices of the hub".to_owned(),
            ))
        }
        Some(push) => rules.with_push(push),
    };
    match tailnet {
        None => Ok(rules),
        Some(_) if rules.devices_file().is_none() => Err(invalid(
            "a tailnet name needs the paired devices of the hub".to_owned(),
        )),
        Some(name) if !crate::config::valid_tailnet_name(&name) => Err(invalid(format!(
            "the tailnet name must be a plain host name like pc.example.ts.net, not {name:?}"
        ))),
        Some(name) => Ok(rules.with_tailnet_name(name)),
    }
}

/// The routes of this app, under `/api/tasks/`. The page, `hello`, the pairing and the list of
/// vaults are the core's; the guard is in front of both.
fn app_routes(core: &Arc<Shared>) -> Router<Arc<Shared>> {
    let small = core.limits.small_body_bytes;
    let r = |name: &str| crate::IDENTITY.route(name);
    Router::new()
        .route(&r("snapshot"), get(snapshot))
        .route(&r("task"), get(task))
        .route(&r("next"), get(next))
        .route(&r("areas"), get(areas))
        .route(&r("about"), get(about))
        .route(&r("events"), get(events))
        .route(&r("search"), get(search_route))
        .route(&r("rescan"), post(rescan))
        .route(&r("done_preview"), get(done_preview))
        .route(&r("device"), get(device))
        .route(&r("testing_sheets"), get(testing::testing_sheets))
        .route(&r("testing_run"), get(testing::testing_run))
        .route(&r("testing_start"), post(testing::testing_start))
        .route(&r("sheet_snap"), get(sheet_snap))
        .route(&r("finished"), get(finished))
        .route(&r("history"), get(history))
        .route(&r("activity"), get(activity))
        .route(&r("machines"), get(machines))
        .route(&r("reports"), get(reports))
        .route(&r("report"), get(report))
        .route(&r("report_named_by"), get(report_named_by))
        // The files a report names (the folders beside it, its links to files), for the file view.
        .route(&r("report_file"), get(self::report_files::report_file))
        // The places in code a task names, resolved by the engine (section "Betrifft" of the detail).
        .route(&r("code"), get(self::code_places::code_get))
        .route(&r("rule"), get(rule))
        .route(&r("waits"), get(waits))
        .route(&r("work_order"), get(work_order))
        .route(&r("badge"), get(self::badge::badge))
        .route(&r("links"), get(links))
        .route(&r("enums"), get(enums))
        .route(&r("order"), get(order))
        .route(&r("lists"), get(lists))
        // The open tasks that match, summed up by area (the engine's `list` with `group_by`, capability `list_query`).
        .route(&r("list_groups"), get(list_groups))
        .route(&r("groupings"), get(groupings))
        .route(&r("views"), get(views))
        .route(&r("plan_for"), get(plan_for))
        .route(&r("plan_compare"), get(plan_compare))
        .route(&r("plan_history"), get(self::paths::plan_history))
        .route(&r("release_state"), get(release_state))
        .route(&r("claims_refresh"), get(claims_refresh))
        .route(&r("check"), get(check_state))
        // The meetings (concept 6): a window of days, one meeting, its invitation and its preview; the writes are `ops`.
        .route(&r("meetings"), get(self::meetings::meetings))
        .route(&r("meeting"), get(self::meetings::meeting))
        .route(&r("meeting/ics"), get(self::meetings::meeting_ics))
        .route(&r("meeting/thumb"), get(self::meetings::meeting_thumb))
        .route(
            &r("meeting/transcript"),
            get(self::meetings::meeting_transcript),
        )
        // The contacts (Office concept, wave 3): the list and one contact; the writes are `ops`. Not for a phone.
        .route(&r("contacts"), get(self::contacts::contacts))
        .route(&r("time_entries"), get(self::time::time_entries))
        .route(&r("worktime"), get(self::time::worktime))
        .route(&r("time_stats"), get(self::time::time_stats))
        .route(&r("time_by_path"), get(self::time::time_by_path))
        .route(&r("time_type_list"), get(self::time::time_type_list))
        .route(
            &r("calendars"),
            get(self::calendars::calendars_get)
                .post(self::calendars::calendars_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("calendar_events"), get(self::calendars::calendar_events))
        .route(
            &r("calendar_released"),
            get(self::calendars::calendar_released),
        )
        .route(
            &r("time_feed"),
            get(self::time_feed::time_feed_get)
                .post(self::time_feed::time_feed_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("time_export"),
            get(self::time_export::time_export_get)
                .post(self::time_export::time_export_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("contact"), get(self::contacts::contact))
        .route(&r("contacts_export"), get(self::contacts::contacts_export))
        // The checklists (tab "Lists"): the lists with their counts and one list through its filter; the writes are
        // `ops`, the attachments `upload` and `board`. Not for a phone.
        .route(&r("checklists"), get(self::checklists::checklists))
        .route(&r("checklist"), get(self::checklists::checklist))
        // The image files below `assets/` of a task, plan, project, path or meeting (concept "Lernplan" 11.3, E12).
        .route(&r("asset"), get(self::assets::asset))
        .route(&r("media"), get(self::media::media))
        .route(&r("linked_file"), get(self::linked::linked_file))
        .route(
            &r("takt"),
            get(self::takt::takt_get)
                .post(self::takt::takt_open)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("chapters"), get(self::chapters::chapters))
        // The learning paths (concept "Lernplan" 11.3): the open paths, one path with its tree; the writes are `ops`.
        .route(&r("paths"), get(self::paths::paths))
        .route(&r("path"), get(self::paths::path))
        .route(&r("task_tree"), get(self::paths::task_tree))
        // One milestone (the phone opens the one its notice names; cut for it).
        .route(&r("milestone"), get(self::paths::milestone))
        // Every milestone with its progress (the tile of the statistics). Not for a phone.
        .route(&r("milestones"), get(self::paths::milestones))
        // The reads of the tab "Lernpläne" over all paths (concept "Reiter Lernpläne"); a phone has the first and the
        // fourth, for its released areas (`learn::read_for`).
        .route(&r("learn_next"), get(self::learn::learn_next))
        .route(&r("learn_notes"), get(self::learn::learn_notes))
        .route(&r("learn_evidence"), get(self::learn::learn_evidence))
        .route(&r("learn_questions"), get(self::learn::learn_questions))
        .route(&r("learn_history"), get(self::learn::learn_history))
        .route(&r("competences"), get(self::learn::competences))
        .route(&r("decisions"), get(self::learn::decisions))
        .route(
            &r("meeting_parse"),
            post(self::meetings::meeting_parse).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("check"),
            post(check_start).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("check_open"),
            post(self::check::check_open).layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("ops"), post(ops))
        .route(&r("estimate"), post(estimate))
        .route(
            &r("open"),
            post(open_file).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("vault_reveal"),
            post(vault_reveal).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("code_open"),
            post(self::code_places::code_open).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("report_file_reveal"),
            post(self::report_files::report_file_reveal).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("upload"),
            post(self::upload::attach).layer(DefaultBodyLimit::disable()),
        )
        // A whiteboard of the page's drawing surface, saved with `board_save` (concept 7.8): the board and its preview
        // as texts, written to the upload folder by the hub.
        .route(
            &r("board"),
            post(self::boards::board)
                .layer(DefaultBodyLimit::max(self::boards::BOARD_MAX_BYTES))
                .layer(axum::middleware::from_fn(self::boards::within_board)),
        )
        .route(
            &r("sheet_run"),
            get(sheet_run_state)
                .post(sheet_run_start)
                .layer(DefaultBodyLimit::max(small)),
        )
        // An entry of a checklist made a task of another vault (`crate::crossvault`): the page of the PC only.
        .route(
            &r("promote_targets"),
            get(self::crossvault::promote_targets),
        )
        .route(
            &r("promote_across"),
            post(self::crossvault::promote_across).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("check_all"),
            get(check_all_state)
                .post(check_all_start)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("autostart"),
            get(autostart_get)
                .post(autostart_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("engine_vars"),
            get(engine_vars_get)
                .post(engine_vars_set)
                .layer(DefaultBodyLimit::max(crate::enginevars::MAX_BODY_BYTES)),
        )
        .route(
            &r("control"),
            get(control_get)
                .post(control_post)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("keep_running"),
            get(keep_running_get)
                .post(keep_running_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("reading"),
            get(self::reading::reading_get)
                .post(self::reading::reading_set)
                .layer(DefaultBodyLimit::max(crate::reading::MAX_BODY_BYTES)),
        )
        .route(
            &r("open_link"),
            post(self::reading::open_link).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("cloud"),
            get(self::cloud::cloud_get)
                .post(self::cloud::cloud_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("cloud_refs"), get(self::cloud::refs_get))
        .route(
            &r("cloud_list"),
            post(self::cloud::list).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("cloud_open"),
            post(self::cloud::open).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("cloud_copy"),
            post(self::cloud::copy).layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("ai_desktop"), get(ai_desktop_get))
        .route(&r("docmap"), get(docmap_get))
        .route(
            &r("docmap_open"),
            post(docmap_open).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("commits_ci"),
            // 20 commits, each up to 141 bytes: more than the small limit
            post(commits_ci).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            &r("testing_machine"),
            post(testing_machine).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("agent"),
            post(agent_send).layer(DefaultBodyLimit::max(small)),
        )
        // "Paste an intent" (`wkd-intent/1`): at most 64 KiB of text, and the envelope around it.
        .route(
            &r("intent"),
            post(intent_check).layer(DefaultBodyLimit::max(160 * 1024)),
        )
        // "Suggest fields" of the new-task form: a draft-task job of ai-desktop; its text may be 64 KiB.
        .route(
            &r("draft"),
            post(draft_send).layer(DefaultBodyLimit::max(128 * 1024)),
        )
        .route(
            &r("draft_job"),
            post(draft_job).layer(DefaultBodyLimit::max(small)),
        )
        // A review or a prepared decision: where it stands, its answer taken apart by the engine.
        .route(
            &r("agent_result"),
            post(agent_result).layer(DefaultBodyLimit::max(small)),
        )
        // Files of repositories for a local model: which there are, the hand-over, the answer, and to put it away.
        .route(
            &r("agent_files"),
            post(self::agent_code::files).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("agent_code"),
            post(self::agent_code::send).layer(DefaultBodyLimit::max(self::agent_code::MAX_ASK)),
        )
        .route(
            &r("agent_code_result"),
            post(self::agent_code::result).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("agent_code_drop"),
            post(self::agent_code::drop_job).layer(DefaultBodyLimit::max(small)),
        )
        // The one-time ticket that signs the dashboard of ai-desktop in (the page puts it into the fragment of the address).
        .route(
            &r("agent_ticket"),
            post(agent_ticket).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("draft_confirm"),
            post(draft_confirm).layer(DefaultBodyLimit::max(small)),
        )
        // A draft nobody waits for (a no to its question, a closed form) is put away in ai-desktop.
        .route(
            &r("draft_drop"),
            post(draft_drop).layer(DefaultBodyLimit::max(small)),
        )
        // "Split into tasks" of a plan: a split-plan job of ai-desktop; its yes for a private area is the same route
        // as a draft's.
        .route(
            &r("split"),
            post(split_send).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("split_job"),
            post(split_job).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("split_confirm"),
            post(draft_confirm).layer(DefaultBodyLimit::max(small)),
        )
        // A split nobody waits for (a no to its question, a closed dialog): put away like a draft.
        .route(
            &r("split_drop"),
            post(draft_drop).layer(DefaultBodyLimit::max(small)),
        )
        // Questions for the self check of a learning path: the text a model would see, then the job, its answer, its yes
        // and its no (the last two as for a draft).
        .route(
            &r("questions_text"),
            post(questions_text).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("questions"),
            post(questions_send).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("questions_job"),
            post(questions_job).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("questions_confirm"),
            post(draft_confirm).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("questions_drop"),
            post(draft_drop).layer(DefaultBodyLimit::max(small)),
        )
        // XP of the points and rewards of the levels of a learning path: the same five steps.
        .route(
            &r("xp_text"),
            post(xp_text).layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("xp"), post(xp_send).layer(DefaultBodyLimit::max(small)))
        .route(
            &r("xp_job"),
            post(xp_job).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("xp_confirm"),
            post(draft_confirm).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("xp_drop"),
            post(draft_drop).layer(DefaultBodyLimit::max(small)),
        )
        // A badge for a level of a learning path, drawn by ai-desktop from a few words: ask, where it stands, the
        // person's yes for a private path, the picture itself, and putting the job away.
        // The prompt alone may be 2000 bytes (what ai-desktop takes), more than a small body: the path and the JSON
        // around it fit beside it.
        .route(
            &r("badge"),
            post(badge_send).layer(DefaultBodyLimit::max(4096)),
        )
        .route(
            &r("badge_job"),
            post(badge_job).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("badge_confirm"),
            post(draft_confirm).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("badge_picture"),
            post(badge_picture).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("badge_drop"),
            post(draft_drop).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("vault_pick"),
            post(vault_pick).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("vault_create"),
            post(vault_create).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("github_account"),
            post(self::github::github_account).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("github_sign_in"),
            post(self::github::github_sign_in).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("github_choose"),
            post(self::github::github_choose).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("github_job"),
            post(self::github::github_job).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("github_stop"),
            post(self::github::github_stop).layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("setup"), get(self::setup::setup_state))
        .route(
            &r("setup_vault"),
            post(self::setup::setup_vault).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("setup_example"),
            post(self::setup::setup_example).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("setup_nvim"),
            post(self::setup::setup_nvim).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("setup_install"),
            post(self::setup::setup_install).layer(DefaultBodyLimit::max(small)),
        )
        .route(&r("vault_sync"), get(self::vault_sync::vault_sync))
        .route(&r("repos"), get(self::repos::repos))
        .route(&r("repos/image"), get(self::repos::repo_image))
        .route(&r("repos/suggest"), get(self::repos::repo_suggest))
        .route(&r("repos/status"), get(self::repos::repo_status))
        .route(&r("brief"), get(self::brief::brief))
        .route(
            &r("phone_view"),
            get(self::phone_view::get)
                .post(self::phone_view::set)
                .layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            &r("brief/mine"),
            post(self::brief::brief_mine).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(&r("repos/commits"), get(self::repos::repo_commits))
        .route(
            &r("repos/add"),
            post(self::repos::repo_add).layer(DefaultBodyLimit::max(4 * 1024)),
        )
        .route(
            &r("repos/save"),
            post(self::repos::repo_save).layer(DefaultBodyLimit::max(64 * 1024)),
        )
        .route(
            &r("repos/open"),
            post(self::repos::repo_open).layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("reminders/mail"),
            post(self::mail::reminders_mail).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .route(
            &r("mail_account"),
            get(self::mail::mail_account_get)
                .post(self::mail::mail_account_set)
                .layer(DefaultBodyLimit::max(small)),
        )
        .route(
            &r("mail_password"),
            post(self::mail::mail_password_set).layer(DefaultBodyLimit::max(small)),
        )
        .layer(axum::middleware::from_fn_with_state(
            Arc::clone(core),
            only_released,
        ))
        .layer(axum::middleware::from_fn_with_state(
            core.clone(),
            self::phone_view::apply,
        ))
}

/// On a server: no route answers while an area of the vault is not released, also not from what the hub holds of it.
/// Asked before the route, and after it for a read, whose answer may have seen an area that came meanwhile. Only
/// `setup` is let through, which names the problem and nothing of the vault.
async fn only_released(
    State(st): State<Arc<Shared>>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let Some(watch) = st.rt().released.clone() else {
        return next.run(request).await;
    };
    if request.uri().path() == crate::IDENTITY.route("setup") {
        return next.run(request).await;
    }
    let refused = || {
        error_body(
            StatusCode::SERVICE_UNAVAILABLE,
            crate::released::CODE,
            crate::released::MESSAGE,
        )
    };
    let reads = request.method().is_safe();
    if watch.check().await.is_err() {
        return refused();
    }
    let response = next.run(request).await;
    if reads && watch.check().await.is_err() {
        return refused();
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The list may wait for the first scan of a large vault (`engine::SCAN_TIMEOUT`) and one call ahead of it; the
    /// guard's 30 s ended it with a 408. So may the counts of the Today tile (`finished`, `activity`), whose first
    /// question reads every finished task. Every other route keeps the guard's limit.
    #[test]
    fn the_list_may_wait_for_the_scan_and_nothing_else_may() {
        let rules = guard_rules();
        for scan in ["snapshot", "finished", "activity", "machines"] {
            let limit = rules
                .long_limit(&crate::IDENTITY.route(scan))
                .unwrap_or_else(|| panic!("{scan} has a limit of its own"));
            assert!(limit > crate::engine::SCAN_TIMEOUT, "{scan}: {limit:?}");
        }
        for other in ["task", "ops", "events", "hello", "areas"] {
            assert_eq!(
                rules.long_limit(&crate::IDENTITY.route(other)),
                None,
                "{other}"
            );
        }
    }

    #[test]
    fn task_ids_are_two_plain_names() {
        for good in [
            "lib.nvim/alpha",
            "wkdbook-tasks.nvim/tasks-app-p2",
            "ALL/x_y.z",
        ] {
            assert!(valid_task_id(good), "{good}");
        }
        for bad in [
            "", "a", "a/", "/b", "a/b/c", "../b", "a/..", "a/.b", ".a/b", "a b/c", "a/b c",
            "a\\b/c", "a/b?c", "a/b%2e", "a/b\n",
        ] {
            assert!(!valid_task_id(bad), "{bad:?}");
        }
        assert!(!valid_task_id(&format!("a/{}", "b".repeat(129))));
    }

    #[test]
    fn a_query_is_plain_or_refused() {
        let ok = parse_query(Some("id=lib.nvim/alpha&n=2"), &["id", "n"]).unwrap();
        assert_eq!(ok.get("id").map(String::as_str), Some("lib.nvim/alpha"));
        assert!(parse_query(None, &["id"]).unwrap().is_empty());
        assert!(parse_query(Some(""), &["id"]).unwrap().is_empty());
        for bad in [
            "id",
            "id=",
            "x=1",
            "id=a&id=b",
            "id=a%20b",
            "id=a+b",
            "id=a b",
            "id=a;b",
        ] {
            assert!(parse_query(Some(bad), &["id"]).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn if_none_match_is_read_the_way_http_says() {
        let tag = "sha256:00aa";
        assert!(etag_matches("\"sha256:00aa\"", tag));
        assert!(etag_matches("W/\"sha256:00aa\"", tag));
        assert!(etag_matches("*", tag));
        assert!(etag_matches("\"x\" , \"sha256:00aa\"", tag));
        assert!(!etag_matches("sha256:00aa", tag));
        assert!(!etag_matches("\"sha256:00ab\"", tag));
        assert!(!etag_matches("", tag));
    }

    #[tokio::test]
    async fn a_refusal_is_cut_to_a_word_and_a_line() {
        use crate::engine::EngineRefusal;
        let refusal = EngineRefusal {
            code: "../../etc".to_owned(),
            message: format!("line one\nline two\u{1b}[31m{}", "x".repeat(10_000)),
            retryable: true,
            text: String::new(),
        };
        let response = engine_failure(EngineError::Refused(refusal));
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .unwrap();
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(doc["error"]["code"], "engine_failed");
        let message = doc["error"]["message"].as_str().unwrap();
        assert!(message.chars().count() <= 512, "{}", message.len());
        assert!(!message.contains(|c: char| c.is_control()));
        assert_eq!(doc["error"]["retryable"], true);
    }

    /// An engine that answers `tasks.check` after a moment, and counts the questions.
    struct SlowCheck(std::sync::atomic::AtomicUsize);

    impl Engine for SlowCheck {
        fn call<'a>(
            &'a self,
            _method: Method,
            _params: Option<&'a serde_json::Value>,
        ) -> crate::engine::CallFuture<'a> {
            Box::pin(async move {
                self.0.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                tokio::time::sleep(Duration::from_millis(150)).await;
                Ok(crate::engine::Reply {
                    kind: "tasks.check".to_owned(),
                    text: r#"{"kind":"tasks.check","findings":[]}"#.to_owned(),
                })
            })
        }
    }

    fn bare_runtime() -> Arc<VaultRuntime> {
        runtime_over(None)
    }

    fn runtime_over(engine: Option<Arc<dyn Engine>>) -> Arc<VaultRuntime> {
        runtime_of(engine, true, None)
    }

    fn runtime_of(
        engine: Option<Arc<dyn Engine>>,
        engine_ready: bool,
        vault: Option<std::path::PathBuf>,
    ) -> Arc<VaultRuntime> {
        let status = HubStatus {
            engine_ready,
            problem: None,
            capabilities: Vec::new(),
        };
        Arc::new(build_runtime(
            engine,
            status,
            vault,
            None,
            RefreshOptions::default(),
            &AppParts {
                send_at: crate::notices::DEFAULT_SEND_AT.to_owned(),
                classes: Arc::new(AreaPolicy::default()),
                opener: None,
                sheet_run: None,
                testing: None,
                all_vaults: None,
                other_vaults: None,
                login: None,
                keep_running: None,
                brief_mine: None,
                phone_view: None,
                reading: None,
                cloud: None,
                engine_vars: None,
                takt: None,
                family: None,
                agent: None,
                first_start: None,
                github: None,
                usage: None,
                streams: Arc::new(StreamCounter::default()),
                push: None,
                snapshot_root: None,
                attach_dirs: Arc::default(),
                upload_dir: None,
                upload_max_bytes: DEFAULT_UPLOAD_MAX_BYTES,
                upload_engine: None,
                repos: None,
                calendars: None,
                time_export: None,
                time_feed: None,
                mail: None,
                mail_account: None,
                meetings: None,
                repo_status: None,
                code_jobs: CodeJobs::default(),
                vault_sync: None,
            },
        ))
    }

    /// An engine whose `areas` answers only when the test lets it, with the names it was given; it refuses the rest.
    /// It counts the questions for the areas and the answers it gave.
    struct HeldAreas {
        go: tokio::sync::Notify,
        names: Vec<&'static str>,
        asked: std::sync::atomic::AtomicUsize,
        answered: std::sync::atomic::AtomicUsize,
    }

    impl HeldAreas {
        fn new(names: Vec<&'static str>) -> Arc<Self> {
            Arc::new(Self {
                go: tokio::sync::Notify::new(),
                names,
                asked: std::sync::atomic::AtomicUsize::new(0),
                answered: std::sync::atomic::AtomicUsize::new(0),
            })
        }
    }

    impl Engine for HeldAreas {
        fn call<'a>(
            &'a self,
            method: Method,
            _params: Option<&'a serde_json::Value>,
        ) -> crate::engine::CallFuture<'a> {
            Box::pin(async move {
                if method != Calls::Areas {
                    return Err(EngineError::Busy);
                }
                self.asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                self.go.notified().await;
                let areas: Vec<_> = self.names.iter().map(|n| json!({ "name": n })).collect();
                self.answered
                    .fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                Ok(crate::engine::Reply {
                    kind: "tasks.areas".to_owned(),
                    text: json!({ "kind": "tasks.areas", "areas": areas }).to_string(),
                })
            })
        }
    }

    /// Waits until the look at the areas has had its answer, and a moment for the look to act on it.
    async fn after_the_look(engine: &HeldAreas) {
        for _ in 0..200 {
            if engine.answered.load(std::sync::atomic::Ordering::SeqCst) > 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(engine.answered.load(std::sync::atomic::Ordering::SeqCst), 1);
        tokio::time::sleep(Duration::from_millis(50)).await;
    }

    #[tokio::test]
    async fn the_hub_is_ready_while_the_areas_are_read_and_an_empty_vault_is_said_after() {
        let engine = HeldAreas::new(Vec::new());
        let rt = runtime_over(Some(engine.clone()));
        rt.look_at_areas();
        // The areas are asked but not read yet (a large vault read for the first time): the hub already answers, ready.
        tokio::time::sleep(Duration::from_millis(50)).await;
        assert_eq!(engine.asked.load(std::sync::atomic::Ordering::SeqCst), 1);
        assert!(Runtime::status(rt.as_ref()).engine_ready);
        // They came, and there is none: the wrong folder, said by the status as before.
        engine.go.notify_one();
        after_the_look(&engine).await;
        let status = Runtime::status(rt.as_ref());
        assert!(!status.engine_ready);
        assert_eq!(status.problem, Some("vault_empty"));
    }

    /// Every runtime of a vault whose engine can be asked (at the start and after another vault is chosen) has the
    /// task files opened when the first list is late: one job more than without an engine to read them for.
    #[tokio::test]
    async fn a_vault_with_an_engine_has_the_reader_of_a_late_list() {
        let vault = hub_testkit::scratch::Scratch::new("cold-read-wired");
        let jobs = |ready| {
            let engine: Arc<dyn Engine> = HeldAreas::new(vec!["pub"]);
            let rt = runtime_of(Some(engine), ready, Some(vault.to_path_buf()));
            let count = rt.jobs.lock().unwrap().len();
            VaultRuntime::stop(&rt);
            count
        };
        assert_eq!(jobs(true), jobs(false) + 1);
    }

    #[tokio::test]
    async fn a_vault_with_areas_stays_ready_after_the_look() {
        let engine = HeldAreas::new(vec!["pub"]);
        let rt = runtime_over(Some(engine.clone()));
        rt.look_at_areas();
        engine.go.notify_one();
        after_the_look(&engine).await;
        assert!(rt.late_status.get().is_none());
        assert!(Runtime::status(rt.as_ref()).engine_ready);
    }

    #[test]
    fn the_routes_read_the_status_as_the_runtime_says_it() {
        // The field holds the status of the start; a later `vault_empty` is only in `Runtime::status`. A route that read
        // the field said `null` where hello said `vault_empty`, and the page asked the setup again every five seconds.
        for (name, source) in [
            ("setup.rs", include_str!("setup.rs")),
            ("answer.rs", include_str!("answer.rs")),
        ] {
            for raw in ["rt.status.", "rt().status."] {
                assert!(
                    !source.contains(raw),
                    "{name} reads `{raw}` past Runtime::status"
                );
            }
        }
    }

    #[tokio::test]
    async fn only_the_runtime_of_the_start_looks_at_the_areas() {
        // A vault that was chosen was asked for its areas before (`AreaCheck::Now`): its runtime asks nothing more.
        let engine = HeldAreas::new(vec!["pub"]);
        let _rt = runtime_over(Some(engine.clone()));
        tokio::time::sleep(Duration::from_millis(100)).await;
        assert_eq!(engine.asked.load(std::sync::atomic::Ordering::SeqCst), 0);
    }

    #[tokio::test]
    async fn a_check_is_started_once_and_ends_with_the_engine_s_document() {
        let rt = bare_runtime();
        let engine = Arc::new(SlowCheck(std::sync::atomic::AtomicUsize::new(0)));
        let first = start_check_job(&rt, engine.clone(), serde_json::Map::new()).unwrap();
        assert_eq!(first["job"]["state"], "running");
        // A second start answers the job that runs and asks the engine nothing more.
        let again = start_check_job(&rt, engine.clone(), serde_json::Map::new()).unwrap();
        assert_eq!(again["job"]["id"], first["job"]["id"]);
        tokio::time::sleep(Duration::from_millis(500)).await;
        let state = rt.check.lock().unwrap().to_json();
        assert_eq!(state["job"]["state"], "done", "{state}");
        assert_eq!(state["job"]["result"]["kind"], "tasks.check");
        assert_eq!(engine.0.load(std::sync::atomic::Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn no_check_is_started_in_a_runtime_that_was_retired() {
        let rt = bare_runtime();
        let engine = Arc::new(SlowCheck(std::sync::atomic::AtomicUsize::new(0)));
        // Another vault was chosen: the old runtime is stopped ...
        rt.stop();
        // ... and a start that was on its way (it took the runtime before the swap) is refused.
        let refused = start_check_job(&rt, engine.clone(), serde_json::Map::new());
        assert_eq!(refused.unwrap_err(), CheckStart::Retired);
        assert_eq!(rt.check.lock().unwrap().to_json()["job"]["state"], "idle");
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            engine.0.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "no process was asked"
        );
    }

    /// An engine whose scan never ends: how often it was asked, and how many of its calls are still held by somebody.
    #[derive(Default)]
    struct EndlessScan {
        asked: std::sync::atomic::AtomicUsize,
        held: Arc<std::sync::atomic::AtomicUsize>,
    }

    struct Held(Arc<std::sync::atomic::AtomicUsize>);

    impl Drop for Held {
        fn drop(&mut self) {
            self.0.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
        }
    }

    impl Engine for EndlessScan {
        fn call<'a>(
            &'a self,
            _method: Method,
            _params: Option<&'a serde_json::Value>,
        ) -> crate::engine::CallFuture<'a> {
            Box::pin(async move {
                self.asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                self.held.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                let _held = Held(Arc::clone(&self.held));
                std::future::pending().await
            })
        }
    }

    #[tokio::test]
    async fn a_scan_under_way_ends_with_the_runtime_and_none_is_started_after_it() {
        let engine = Arc::new(EndlessScan::default());
        let rt = runtime_over(Some(engine.clone()));
        let asked = || engine.asked.load(std::sync::atomic::Ordering::SeqCst);
        let held = || engine.held.load(std::sync::atomic::Ordering::SeqCst);
        // The first look of the page at a large vault: the store reads on a task of its own.
        let first = tokio::spawn({
            let store = Arc::clone(&rt.store);
            async move { store.current().await.is_err() }
        });
        for _ in 0..500 {
            if held() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!((asked(), held()), (1, 1), "the scan is under way");
        // Another vault is chosen.
        rt.stop();
        let failed = tokio::time::timeout(Duration::from_secs(10), first)
            .await
            .expect("who waited for the scan is let go")
            .unwrap();
        assert!(failed);
        for _ in 0..500 {
            if held() == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
        assert_eq!(held(), 0, "the call of the engine was given up");
        // The indexer of the search waited at the gate of the store for the same scan: when the stop frees the gate it
        // may ask once before it sees the stop, and gives that up at once (`held` above). From here on nobody asks.
        let before = asked();
        assert!(before <= 2, "{before} questions");
        assert!(rt.store.current().await.is_err());
        rt.store.refresh_soon("ops");
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(
            (asked(), held()),
            (before, 0),
            "nothing is asked after the stop"
        );
    }

    #[tokio::test]
    async fn a_check_that_is_running_when_the_runtime_is_stopped_is_stopped_with_it() {
        let rt = bare_runtime();
        let engine = Arc::new(SlowCheck(std::sync::atomic::AtomicUsize::new(0)));
        start_check_job(&rt, engine, serde_json::Map::new()).unwrap();
        rt.stop();
        tokio::time::sleep(Duration::from_millis(400)).await;
        // The job was aborted before it set its end: the state is still the running one of the retired runtime,
        // which nobody reads any more.
        assert_eq!(
            rt.check.lock().unwrap().to_json()["job"]["state"],
            "running"
        );
    }

    fn change(seq: u64) -> Arc<store::Change> {
        Arc::new(store::Change {
            seq,
            rev: None,
            cause: "fs",
            changed: Vec::new(),
            added: Vec::new(),
            removed: Vec::new(),
            truncated: false,
        })
    }

    const FAST: AutoCheckTiming = AutoCheckTiming {
        quiet: Duration::from_millis(100),
        gap: Duration::from_millis(600),
        poll: Duration::from_millis(20),
    };

    /// A follower on a channel of its own; `listening` and the switch of the runtime are the ones given.
    fn follower(
        listening: bool,
        auto: bool,
    ) -> (
        Arc<VaultRuntime>,
        Arc<SlowCheck>,
        broadcast::Sender<Arc<store::Change>>,
        JoinHandle<()>,
    ) {
        let rt = bare_runtime();
        rt.auto_check
            .store(auto, std::sync::atomic::Ordering::SeqCst);
        let engine = Arc::new(SlowCheck(std::sync::atomic::AtomicUsize::new(0)));
        let (tx, rx) = broadcast::channel(16);
        let handle = tokio::spawn(follow_changes(
            Arc::downgrade(&rt),
            engine.clone(),
            rx,
            FAST,
            move || listening,
        ));
        (rt, engine, tx, handle)
    }

    fn asked(engine: &SlowCheck) -> usize {
        engine.0.load(std::sync::atomic::Ordering::SeqCst)
    }

    #[tokio::test(start_paused = true)]
    async fn the_check_runs_again_once_after_a_burst_of_changes_has_gone_quiet() {
        let (rt, engine, tx, _handle) = follower(true, true);
        for seq in 1..=5 {
            tx.send(change(seq)).unwrap();
            tokio::time::sleep(Duration::from_millis(40)).await;
        }
        // Still inside the quiet time of the last change: nothing yet.
        assert_eq!(asked(&engine), 0);
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(asked(&engine), 1, "one check for the whole burst");
        assert_eq!(rt.check.lock().unwrap().to_json()["job"]["state"], "done");
    }

    #[tokio::test(start_paused = true)]
    async fn two_starts_are_at_least_a_gap_apart_however_the_vault_changes() {
        let (_rt, engine, tx, _handle) = follower(true, true);
        tx.send(change(1)).unwrap();
        tokio::time::sleep(Duration::from_millis(350)).await;
        assert_eq!(asked(&engine), 1);
        // A change right after: its quiet time passes, the gap (600 ms since the first start) has not.
        tx.send(change(2)).unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(asked(&engine), 1, "the gap holds the second one back");
        tokio::time::sleep(Duration::from_millis(600)).await;
        assert_eq!(asked(&engine), 2);
    }

    #[tokio::test(start_paused = true)]
    async fn no_check_runs_without_a_client_and_none_after_a_check_with_refs() {
        let (_rt, engine, tx, _handle) = follower(false, true);
        tx.send(change(1)).unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(asked(&engine), 0, "nobody is listening");
        let (_rt, engine, tx, _handle) = follower(true, false);
        tx.send(change(1)).unwrap();
        tokio::time::sleep(Duration::from_millis(500)).await;
        assert_eq!(asked(&engine), 0, "the last check was one with refs");
    }

    #[tokio::test(start_paused = true)]
    async fn a_check_that_runs_is_not_joined_by_another_and_the_change_is_checked_after_it() {
        let (rt, engine, tx, _handle) = follower(true, true);
        start_check_job(&rt, engine.clone(), serde_json::Map::new()).unwrap();
        tx.send(change(1)).unwrap();
        // Quiet and gap pass while the first still runs? The gap holds it back past its end (150 ms): it then starts one.
        tokio::time::sleep(Duration::from_millis(900)).await;
        assert_eq!(asked(&engine), 2);
    }

    /// An engine that keeps what it was asked.
    struct Recording(StdMutex<Vec<Option<serde_json::Value>>>);

    impl Engine for Recording {
        fn call<'a>(
            &'a self,
            _method: Method,
            params: Option<&'a serde_json::Value>,
        ) -> crate::engine::CallFuture<'a> {
            Box::pin(async move {
                self.0.lock().unwrap().push(params.cloned());
                Ok(crate::engine::Reply {
                    kind: "tasks.check".to_owned(),
                    text: r#"{"kind":"tasks.check","findings":[]}"#.to_owned(),
                })
            })
        }
    }

    #[tokio::test(start_paused = true)]
    async fn the_check_of_the_hub_asks_for_the_area_the_person_asked_for() {
        let rt = bare_runtime();
        rt.auto_check
            .store(true, std::sync::atomic::Ordering::SeqCst);
        rt.check_params
            .lock()
            .unwrap()
            .insert("area".to_owned(), serde_json::json!("lib.nvim"));
        let engine = Arc::new(Recording(StdMutex::new(Vec::new())));
        let (tx, rx) = broadcast::channel(16);
        let _handle = tokio::spawn(follow_changes(
            Arc::downgrade(&rt),
            engine.clone(),
            rx,
            FAST,
            || true,
        ));
        tx.send(change(1)).unwrap();
        tokio::time::sleep(Duration::from_millis(400)).await;
        let asked = engine.0.lock().unwrap().clone();
        assert_eq!(asked, vec![Some(serde_json::json!({ "area": "lib.nvim" }))]);
    }

    #[tokio::test]
    async fn the_follower_ends_with_the_runtime() {
        let (rt, _engine, tx, handle) = follower(true, true);
        rt.stop();
        drop(rt);
        let _ = tx.send(change(1));
        tokio::time::timeout(Duration::from_secs(2), handle)
            .await
            .expect("the follower ended")
            .unwrap();
    }

    #[test]
    fn a_failed_check_says_one_sentence_without_hidden_characters_or_paths() {
        use crate::engine::EngineRefusal;
        let refused = EngineError::Refused(EngineRefusal {
            code: "invalid_argument".to_owned(),
            message: format!("unknown area{}x{}y\u{202e}z", '\u{200b}', '\u{7}'),
            retryable: false,
            text: String::new(),
        });
        let (code, message) = check_failure(&refused);
        assert_eq!(code, "engine_refused");
        assert_eq!(message, "unknown areaxyz");
        // A process that failed holds paths in its error output: the page gets a fixed sentence.
        let failed = EngineError::Failed {
            code: Some(1),
            detail: "E:/repos/secret/vault exploded".to_owned(),
        };
        let (code, message) = check_failure(&failed);
        assert_eq!(code, "engine_failed");
        assert!(!message.contains("secret"), "{message}");
    }

    #[test]
    fn engine_failures_become_the_right_status_and_tell_no_detail() {
        use crate::engine::EngineRefusal;
        let refusal = |code: &str| {
            EngineError::Refused(EngineRefusal {
                code: code.to_owned(),
                message: "m".to_owned(),
                retryable: false,
                text: String::new(),
            })
        };
        let cases = [
            (refusal("invalid_argument"), 400),
            (refusal("not_found"), 404),
            (refusal("conflict"), 409),
            (refusal("forbidden"), 403),
            (refusal("locked"), 503),
            (refusal("internal"), 502),
            (EngineError::Busy, 503),
            (EngineError::Timeout, 504),
            (EngineError::BadRequest("x".to_owned()), 400),
            (EngineError::OutcomeUnknown("x".to_owned()), 502),
            (
                EngineError::Failed {
                    code: Some(1),
                    detail: "C:\\Users\\someone\\secret".to_owned(),
                },
                502,
            ),
            (EngineError::Spawn("C:\\x".to_owned()), 502),
            (EngineError::Protocol("x".to_owned()), 502),
        ];
        for (error, status) in cases {
            let shown = error.to_string();
            let r = engine_failure(error);
            assert_eq!(r.status().as_u16(), status, "{shown}");
        }
        assert_eq!(
            engine_failure(EngineError::Busy)
                .headers()
                .get(header::RETRY_AFTER)
                .and_then(|v| v.to_str().ok()),
            Some("1")
        );
    }
}
