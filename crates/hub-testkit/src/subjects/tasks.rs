//! The tasks hub as a subject of the matrix.

use std::sync::Arc;

use appkit_core::identity::AppIdentity;
use appkit_hub::{BoxFuture, RunningServer};
use tasks_hub::classes::AreaPolicy;
use tasks_hub::server::{start, start_with, Extras, ServerConfig};

use appkit_testkit::subject::{StartConfig, Subject};

/// `tasks-hub`, with no engine, no vault and no page.
pub struct Tasks;

/// `tasks-hub` with a desktop page and the phone page under `/m/` (as a build with `ui/dist-mobile` has), and paired
/// devices kept in a scratch folder of its own (removed when the value is dropped).
pub struct TasksWithPhonePage {
    dir: crate::scratch::Scratch,
    tailnet: Option<&'static str>,
}

impl TasksWithPhonePage {
    #[must_use]
    pub fn new() -> Self {
        Self {
            dir: crate::scratch::Scratch::new("phone-devices"),
            tailnet: None,
        }
    }

    /// The same hub, also reached through Tailscale Serve under `name` (`TASKS_DESKTOP_TAILNET`).
    #[must_use]
    pub fn through_tailnet(name: &'static str) -> Self {
        Self {
            tailnet: Some(name),
            ..Self::new()
        }
    }
}

impl Default for TasksWithPhonePage {
    fn default() -> Self {
        Self::new()
    }
}

/// The prefix and the Trusted Types policy of the phone page.
pub const PHONE_PREFIX: &str = "/m";
pub const PHONE_WORKER_POLICY: &str = "tasks-mobile-worker";

fn start_phone_hub(
    cfg: StartConfig,
    ui: tasks_hub::ui::UiFiles,
    devices: Option<std::path::PathBuf>,
    tailnet: Option<String>,
) -> BoxFuture<'static, std::io::Result<RunningServer>> {
    Box::pin(async move {
        start_with(
            ServerConfig {
                addr: cfg.addr,
                limits: cfg.limits,
                clock: cfg.clock,
                pairing_ttl: cfg.pairing_ttl,
                control_secret: cfg.control_secret,
                instance: cfg.instance,
                engine: None,
                policy: Arc::new(AreaPolicy::default()),
                usage: None,
                ui,
                devices,
                watch: None,
                status: cfg.status,
            },
            Extras {
                tailnet,
                ..Extras::default()
            },
        )
        .await
    })
}

const DATA_ROUTES: [&str; 67] = [
    "snapshot",
    "task",
    "next",
    "areas",
    "about",
    "links",
    "enums",
    "groupings",
    "views",
    "finished",
    "history",
    "activity",
    "machines",
    "reports",
    "report",
    "report_named_by",
    "report_file",
    "rule",
    "code",
    "waits",
    "work_order",
    "badge",
    "plan_compare",
    "plan_history",
    "release_state",
    "claims_refresh",
    "events",
    "ops",
    "repos",
    "repos/image",
    "repos/commits",
    "meetings",
    "meeting",
    "meeting/ics",
    "meeting/thumb",
    "meeting/transcript",
    "contacts",
    "contact",
    "asset",
    "media",
    "linked_file",
    "chapters",
    "paths",
    "path",
    "meeting_parse",
    "board",
    "learn_next",
    "learn_notes",
    "learn_evidence",
    "learn_questions",
    "learn_history",
    "competences",
    "decisions",
    "time_entries",
    "time_stats",
    "time_by_path",
    "time_type_list",
    "calendars",
    "calendar_events",
    "time_export",
    "time_feed",
    "task_tree",
    "milestone",
    "milestones",
    "control",
    "mail_account",
    "mail_password",
];

impl Subject for TasksWithPhonePage {
    fn identity(&self) -> &'static AppIdentity {
        &tasks_hub::IDENTITY
    }

    fn start(&self, cfg: StartConfig) -> BoxFuture<'_, std::io::Result<RunningServer>> {
        start_phone_hub(
            cfg,
            tasks_hub::ui::UiFiles::from_static(&[
                (
                    "index.html",
                    "text/html; charset=utf-8",
                    b"<!doctype html>",
                    None,
                ),
                (
                    "m/index.html",
                    "text/html; charset=utf-8",
                    b"<!doctype html>",
                    None,
                ),
                ("m/sw.js", "text/javascript; charset=utf-8", b"//", None),
                (
                    "m/manifest.webmanifest",
                    "application/manifest+json",
                    b"{}",
                    None,
                ),
            ]),
            Some(self.dir.join("devices.json")),
            self.tailnet.map(str::to_owned),
        )
    }

    fn data_routes(&self) -> Vec<&'static str> {
        DATA_ROUTES.to_vec()
    }

    // The hub lets the desktop page use the camera and the microphone (`GuardRules::with_page_capture`).
    fn page_may_capture(&self) -> bool {
        true
    }

    // It plays the recordings it read itself (`GuardRules::with_page_playback`).
    fn page_may_play(&self) -> bool {
        true
    }

    fn tailnet_name(&self) -> Option<&'static str> {
        self.tailnet
    }
}

impl Subject for Tasks {
    fn identity(&self) -> &'static AppIdentity {
        &tasks_hub::IDENTITY
    }

    // The hub lets the desktop page use the camera and the microphone (`GuardRules::with_page_capture`).
    fn page_may_capture(&self) -> bool {
        true
    }

    // It plays the recordings it read itself (`GuardRules::with_page_playback`).
    fn page_may_play(&self) -> bool {
        true
    }

    fn start(&self, cfg: StartConfig) -> BoxFuture<'_, std::io::Result<RunningServer>> {
        Box::pin(async move {
            start(ServerConfig {
                devices: None,
                addr: cfg.addr,
                limits: cfg.limits,
                clock: cfg.clock,
                pairing_ttl: cfg.pairing_ttl,
                control_secret: cfg.control_secret,
                instance: cfg.instance,
                engine: None,
                policy: Arc::new(AreaPolicy::default()),
                usage: None,
                ui: tasks_hub::ui::UiFiles::none(),
                watch: None,
                status: cfg.status,
            })
            .await
        })
    }

    fn data_routes(&self) -> Vec<&'static str> {
        vec![
            "snapshot",
            "task",
            "next",
            "areas",
            "about",
            "links",
            "enums",
            "groupings",
            "views",
            "finished",
            "history",
            "activity",
            "machines",
            "reports",
            "report",
            "report_named_by",
            "report_file",
            "decisions",
            "rule",
            "code",
            "waits",
            "work_order",
            "badge",
            "plan_compare",
            "plan_history",
            "release_state",
            "claims_refresh",
            "events",
            "ops",
            "repos",
            "repos/image",
            "repos/commits",
            "meetings",
            "meeting",
            "meeting/ics",
            "meeting/thumb",
            "meeting/transcript",
            "asset",
            "media",
            "linked_file",
            "chapters",
            "meeting_parse",
            "board",
        ]
    }
}
