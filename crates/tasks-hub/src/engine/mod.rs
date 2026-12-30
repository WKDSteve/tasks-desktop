//! The engine seam of the tasks hub: the seam itself is `appkit_hub::engine`; what is the tasks
//! engine's own is here: its calls, its dialect and how a setup becomes a `CliEngine`.
//!
//! A [`Method`] is a closed list, never a string from outside (concept 5.5 Nr. 8): the only way
//! from a name to a call is [`Calls::parse`].

// Named, not a glob: the kit's own `probe` takes the dialect, this module's `probe` is the one of the tasks engine.
pub use appkit_hub::engine::{
    ascii_json, child_env, is_unprintable, CallFuture, CliEngine, CliEngineConfig, Engine,
    EngineBuild, EngineDialect, EngineError, EngineInfo, EngineRefusal, EngineVars, HostFailure,
    Method, MethodSpec, ProbeProblem, Reply,
};

use crate::config::Env;
use crate::discovery::{engine_script, Setup};

/// The contract version this hub speaks.
pub const SCHEMA: u64 = 1;

/// The most items one page of a list call of the engine holds (`LIMITS.list_items` of tasks.nvim's contract): a larger
/// `limit` is refused.
pub const LIST_PAGE: u64 = 100;

/// What the read side of the app needs from the engine.
pub const REQUIRED_CAPABILITIES: &[&str] = &["hello", "snapshot", "list", "task", "next", "areas"];

/// What the seam must know about the tasks engine.
pub const DIALECT: EngineDialect = EngineDialect {
    schema: SCHEMA,
    schema_tag: None,
    error_kind: "tasks.error",
    host_script: "tasks-host.lua",
    vault_var: "TASKS_VAULT",
    extra_areas_var: "TASKS_EXTRA_AREAS",
    required_capabilities: REQUIRED_CAPABILITIES,
    hello: Calls::Hello,
    engine_name: "the tasks.nvim checkout",
};

/// Ask `hello` and check the answer against what this app needs.
///
/// # Errors
///
/// A [`ProbeProblem`] when the engine does not answer, speaks another
/// contract version or lacks a capability.
pub async fn probe(engine: &dyn Engine) -> Result<EngineInfo, ProbeProblem> {
    appkit_hub::engine::probe(engine, &DIALECT).await
}

/// The longest a call that reads every file of the vault ([`SCAN_CALLS`]) may take. The first one of a large vault,
/// whose files were never read (a virus scanner looks at each, the machine is busy), took 56 s for 6000 tasks where the
/// next took 0.8 s (2026-11-28); past the 30 s of the other calls it ended the persistent host and its parse cache, so
/// the next try started from nothing again.
pub const SCAN_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(180);

/// The calls that read every file of the vault and come first after a start: the hub asks `areas` once it serves (is
/// the vault empty, which classes do its areas have), the page asks `snapshot` for its list. Whichever runs first pays
/// for the files never read; under load that was `areas` (twice 30 s, the hub did not come up in 7 minutes).
///
/// `finished` and `activity` read every file of the Backlog folders the first time (the engine keeps them after, while
/// no Backlog folder changes): 40 to 60 s for 6000 finished tasks on a fresh start under the virus scanner
/// (2026-12-19), so the Today tile showed a dash where the count of finished tasks belonged.
pub const SCAN_CALLS: [Method; 5] = [
    Calls::Snapshot,
    Calls::Areas,
    Calls::Finished,
    Calls::Activity,
    Calls::Machines,
];

/// The question the hub asks `finished` once it serves, after the areas ([`SCAN_CALLS`]): its answer is thrown away,
/// it is asked for the engine to read the Backlog folders before the Today tile does. The test engine counts it apart
/// (`.fake-calls-warm`), so the tests that count the questions of a page are not disturbed by it.
#[must_use]
pub fn warm_finished() -> serde_json::Value {
    serde_json::json!({ "limit": 1, "window": "created" })
}

/// `report_named_by` with the finished tasks too (capability `report_named_by_finished`): the same question of the
/// engine, which then reads every finished task of the vault (seconds), so it runs beside the queue and no other
/// question waits behind it. A call beside the queue has ten times the engine's limit by itself (appkit), so none is
/// set here; the route's limit is in `guard_rules`. Not in [`Calls::ALL`]: the name is that of [`Calls::ReportNamedBy`].
pub const NAMED_BY_FINISHED: Method = Method::new(&MethodSpec::aside(
    "report_named_by",
    "tasks.report_named_by",
));

/// The engine of the hub for `cfg`: a persistent host, or a process per question (`one_process`), with the calls that
/// read the whole vault given their own limit ([`SCAN_TIMEOUT`]).
#[must_use]
pub fn tasks_engine(cfg: CliEngineConfig, one_process: bool) -> CliEngine {
    let engine = if one_process {
        CliEngine::new(cfg)
    } else {
        CliEngine::with_host(cfg)
    };
    SCAN_CALLS.into_iter().fold(engine, |engine, call| {
        engine.with_call_timeout(call, SCAN_TIMEOUT)
    })
}

/// The configuration of a `CliEngine` for what the setup found.
#[must_use]
pub fn cli_config_from_setup(setup: &Setup, env: Env) -> CliEngineConfig {
    CliEngineConfig {
        dialect: DIALECT,
        nvim: setup.nvim.value.clone(),
        script: engine_script(&setup.engine_dir.value),
        vault: setup.vault.value.clone(),
        lib_dir: setup.lib_dir.as_ref().map(|l| l.value.clone()),
        extra_areas: setup.extra_areas.clone(),
        env,
        timeout: std::time::Duration::from_secs(30),
        max_queue: 64,
        // The snapshot of the real vault is below 8 MiB (concept 11.1, P1).
        max_reply_bytes: 16 * 1024 * 1024,
    }
}

/// The calls of the contract `tasks-export/1` and `tasks-ops/1`: the table of this app. The seam
/// reads the flags of each entry; it knows no call by name.
static SPECS: [MethodSpec; 62] = [
    MethodSpec::bare("hello", "tasks.hello"),
    MethodSpec::bare("snapshot", "tasks.snapshot"),
    MethodSpec::read("list", "tasks.list"),
    MethodSpec::read("task", "tasks.task"),
    MethodSpec::read("bodies", "tasks.bodies"),
    MethodSpec::aside("check", "tasks.check"),
    MethodSpec::read("estimate", "tasks.estimate"),
    MethodSpec::read("next", "tasks.next"),
    MethodSpec::bare("areas", "tasks.areas"),
    MethodSpec::bare("links", "tasks.links"),
    MethodSpec::read("finished", "tasks.finished"),
    MethodSpec::read("done_preview", "tasks.donepreview"),
    MethodSpec::read("plan_for", "tasks.planfor"),
    MethodSpec::write("ops", "tasks.result"),
    MethodSpec::read("order", "tasks.order"),
    MethodSpec::bare("lists", "tasks.lists"),
    MethodSpec::bare("groupings", "tasks.groupings"),
    MethodSpec::bare("views", "tasks.views"),
    MethodSpec::read("waits", "tasks.waits"),
    MethodSpec::bare("plan_compare", "tasks.plan_compare"),
    MethodSpec::read("agent_answer", "tasks.agent_answer"),
    MethodSpec::read("history", "tasks.history"),
    // Asked without `yes` only: what the engine would do with an intent, nothing written.
    MethodSpec::read("intent", "tasks.intent"),
    // The meetings of a window of days, for the scheduler of the hub (capability `meetings`).
    MethodSpec::read("meetings", "tasks.meetings"),
    // One meeting with its body and the sections the engine reads (capability `meetings`).
    MethodSpec::read("meeting", "tasks.meeting"),
    // The open learning paths with their progress (capability `paths`).
    MethodSpec::read("paths", "tasks.paths"),
    // One learning path with its body and its tree (capability `path`).
    MethodSpec::read("path", "tasks.path"),
    // A line of the quick capture read into a proposal of a meeting, nothing written (capability `meeting_parse`).
    MethodSpec::read("meeting_parse", "tasks.meetingparse"),
    // The reads of the tab "Lernpläne" over all learning paths (capabilities `learn_next`, `learn_notes`,
    // `learn_evidence`, `learn_history`, `competences`).
    MethodSpec::read("learn_next", "tasks.learn_next"),
    MethodSpec::read("learn_notes", "tasks.learn_notes"),
    MethodSpec::read("learn_evidence", "tasks.learn_evidence"),
    MethodSpec::read("learn_history", "tasks.learn_history"),
    MethodSpec::read("competences", "tasks.competences"),
    // The contacts of the vault, by name, one page, and one contact with its notes (capabilities `contacts`, `contact`).
    MethodSpec::read("contacts", "tasks.contacts"),
    MethodSpec::read("contact", "tasks.contact"),
    // The checklists of the vault with their counts, and the entries of one list through its filter (capability
    // `checklists`).
    MethodSpec::read("checklists", "tasks.checklists"),
    MethodSpec::read("checklist", "tasks.checklist"),
    // The contacts as one vCard or CSV text to save (capability `contacts_export`); the import is the operation
    // `contacts_import` of `ops`.
    MethodSpec::read("contacts_export", "tasks.contacts_export"),
    // Created and finished per day or week of a window, from the files alone: fetched once, played back by the page
    // (capability `activity`).
    MethodSpec::read("activity", "tasks.activity"),
    // The reports and reference works of the vault and one of them with the table of its references (capability
    // `reports`): the page of the tab Documents.
    // The list runs beside the queue: it stood behind everything a page asks at its start (the tasks read anew, their
    // links, the views), 7 s with a vault of 5500 tasks where the list itself takes half a second.
    MethodSpec::aside("reports", "tasks.reports"),
    MethodSpec::read("report", "tasks.report"),
    MethodSpec::read("rule", "tasks.rule"),
    // The calendar entries that are no meetings of a window of days, with their sums per day and type (capability
    // `time_entries`); the writes are `time_add`, `time_set`, `time_remove` and `time_import` of `ops`.
    MethodSpec::read("time_entries", "tasks.time_entries"),
    // The places in code a task names (`code:`), each with its repo, the state of its docmap map and its addresses on
    // GitHub (capability `code_places`): the section "Betrifft" of the detail.
    MethodSpec::read("code_places", "tasks.code_places"),
    // The learning tree of an open task, the section `## Lernpunkte` of its file (capability `task_tree`): the tree in the
    // detail of a task. Never for a phone.
    MethodSpec::read("task_tree", "tasks.task_tree"),
    // The milestones (capability `milestones`): the list with the progress of each, and one with its members. The hub
    // reads the list to tell a phone that one was reached (`server::push`); a phone reads one, cut
    // (`device_cut::milestone`).
    MethodSpec::read("milestones", "tasks.milestones"),
    MethodSpec::read("milestone", "tasks.milestone"),
    // The figures of the calendar entries over a window of days (capability `time_stats`): the sums per day, week,
    // month and year, per tag, weekday and quarter hour, as the engine counts them. The view Worktime of the tab Office.
    MethodSpec::read("time_stats", "tasks.time_stats"),
    // The events of an iCalendar text in a window (capability `time_read_ics`): what the sources of `crate::calendars`
    // hold, read and not written. Never for a phone.
    MethodSpec::read("time_read_ics", "tasks.time_ics"),
    // The calendar entries of a window as one iCalendar text (capability `time_export_ics`), which the hub writes into
    // the file the person chose (`crate::time_export`). Never for a phone.
    MethodSpec::read("time_export_ics", "tasks.time_export_ics"),
    // The recorded time per learning path over a window of days (capability `time_by_path`): work and private study
    // apart, and their sum, as the engine counts them. The view Learning time. Never for a phone.
    MethodSpec::read("time_by_path", "tasks.time_by_path"),
    // Where the release of every plan and project that names one stands (capability `release_state`): the engine reads
    // the tags of the local checkouts. Never for a phone.
    MethodSpec::bare("release_state", "tasks.release_state"),
    // The text of the meetings, for the search of the hub (capability `meeting_bodies`): no route hands it on.
    MethodSpec::read("meeting_bodies", "tasks.meeting_bodies"),
    // The types and categories of the calendar entries, built in and of the vault's `time-types.json`, and what of that
    // file does not hold (capability `time_type_list`). Never for a phone.
    MethodSpec::bare("time_type_list", "tasks.time_type_list"),
    // The recordings of an item with their chapters (capability `chapters`). Never for a phone.
    MethodSpec::read("chapters", "tasks.chapters"),
    // How fresh the claims of other machines are, after asking `origin` for them (capability `claims_refresh`): it only
    // fetches. It may wait 20 s for the network, so it runs beside the queue. Never for a phone.
    MethodSpec::aside("claims_refresh", "tasks.claims_refresh"),
    // Who names a report or reference work: documents and open tasks (capability `report_named_by`), asked apart from
    // its text.
    MethodSpec::read("report_named_by", "tasks.report_named_by"),
    // The decisions AI sessions made by themselves (capability `decisions`); the answer is the operation
    // `decision_answer` of `ops`. Never for a phone.
    MethodSpec::read("decisions", "tasks.decisions"),
    // The open tasks of an area in the order to work through them, and apart what cannot be started (capability
    // `work_order`). Computed by the engine on each call; the page shows it and never orders itself.
    MethodSpec::read("work_order", "tasks.work_order"),
    // What each machine did and does: finished tasks and the claims it works on (capability `machines`).
    MethodSpec::read("machines", "tasks.machines"),
    // The questions of the self checks one by one with what was answered so far (capability `learn_questions`): the
    // question cards of the tab "Lernpläne" and of the phone page (cut); the answer is the operation `question_answer`.
    MethodSpec::read("learn_questions", "tasks.learn_questions"),
    // How one plan grew, day by day (capability `plan_history`). The engine reads the git history of the vault for it,
    // up to 4 s: it runs beside the queue, so no write and no question waits behind a drawing. Never for a phone.
    MethodSpec::aside("plan_history", "tasks.plan_history"),
];

/// The calls of the tasks engine, by name.
pub struct Calls;

#[allow(non_upper_case_globals)]
impl Calls {
    pub const Hello: Method = Method::new(&SPECS[0]);
    pub const Snapshot: Method = Method::new(&SPECS[1]);
    pub const List: Method = Method::new(&SPECS[2]);
    pub const Task: Method = Method::new(&SPECS[3]);
    pub const Bodies: Method = Method::new(&SPECS[4]);
    pub const Check: Method = Method::new(&SPECS[5]);
    pub const Estimate: Method = Method::new(&SPECS[6]);
    pub const Next: Method = Method::new(&SPECS[7]);
    pub const Areas: Method = Method::new(&SPECS[8]);
    pub const Links: Method = Method::new(&SPECS[9]);
    pub const Finished: Method = Method::new(&SPECS[10]);
    pub const DonePreview: Method = Method::new(&SPECS[11]);
    pub const PlanFor: Method = Method::new(&SPECS[12]);
    pub const Ops: Method = Method::new(&SPECS[13]);
    pub const Order: Method = Method::new(&SPECS[14]);
    pub const Lists: Method = Method::new(&SPECS[15]);
    pub const Groupings: Method = Method::new(&SPECS[16]);
    pub const Views: Method = Method::new(&SPECS[17]);
    pub const Waits: Method = Method::new(&SPECS[18]);
    pub const PlanCompare: Method = Method::new(&SPECS[19]);
    pub const AgentAnswer: Method = Method::new(&SPECS[20]);
    pub const History: Method = Method::new(&SPECS[21]);
    pub const Intent: Method = Method::new(&SPECS[22]);
    pub const Meetings: Method = Method::new(&SPECS[23]);
    pub const Meeting: Method = Method::new(&SPECS[24]);
    pub const Paths: Method = Method::new(&SPECS[25]);
    pub const Path: Method = Method::new(&SPECS[26]);
    pub const MeetingParse: Method = Method::new(&SPECS[27]);
    pub const LearnNext: Method = Method::new(&SPECS[28]);
    pub const LearnNotes: Method = Method::new(&SPECS[29]);
    pub const LearnEvidence: Method = Method::new(&SPECS[30]);
    pub const LearnHistory: Method = Method::new(&SPECS[31]);
    pub const Competences: Method = Method::new(&SPECS[32]);
    pub const Contacts: Method = Method::new(&SPECS[33]);
    pub const Contact: Method = Method::new(&SPECS[34]);
    pub const Checklists: Method = Method::new(&SPECS[35]);
    pub const Checklist: Method = Method::new(&SPECS[36]);
    pub const ContactsExport: Method = Method::new(&SPECS[37]);
    pub const Activity: Method = Method::new(&SPECS[38]);
    pub const Reports: Method = Method::new(&SPECS[39]);
    pub const Report: Method = Method::new(&SPECS[40]);
    pub const Rule: Method = Method::new(&SPECS[41]);
    pub const TimeEntries: Method = Method::new(&SPECS[42]);
    pub const CodePlaces: Method = Method::new(&SPECS[43]);
    pub const TaskTree: Method = Method::new(&SPECS[44]);
    pub const Milestones: Method = Method::new(&SPECS[45]);
    pub const Milestone: Method = Method::new(&SPECS[46]);
    pub const TimeStats: Method = Method::new(&SPECS[47]);
    pub const TimeReadIcs: Method = Method::new(&SPECS[48]);
    pub const TimeExportIcs: Method = Method::new(&SPECS[49]);
    pub const TimeByPath: Method = Method::new(&SPECS[50]);
    pub const ReleaseState: Method = Method::new(&SPECS[51]);
    pub const MeetingBodies: Method = Method::new(&SPECS[52]);
    pub const TimeTypeList: Method = Method::new(&SPECS[53]);
    pub const Chapters: Method = Method::new(&SPECS[54]);
    pub const ClaimsRefresh: Method = Method::new(&SPECS[55]);
    pub const ReportNamedBy: Method = Method::new(&SPECS[56]);
    pub const Decisions: Method = Method::new(&SPECS[57]);
    pub const WorkOrder: Method = Method::new(&SPECS[58]);
    pub const Machines: Method = Method::new(&SPECS[59]);
    pub const LearnQuestions: Method = Method::new(&SPECS[60]);
    pub const PlanHistory: Method = Method::new(&SPECS[61]);

    /// Every call of the table.
    pub const ALL: [Method; 62] = [
        Self::Hello,
        Self::Snapshot,
        Self::List,
        Self::Task,
        Self::Bodies,
        Self::Check,
        Self::Estimate,
        Self::Next,
        Self::Areas,
        Self::Links,
        Self::Finished,
        Self::DonePreview,
        Self::PlanFor,
        Self::Ops,
        Self::Order,
        Self::Lists,
        Self::Groupings,
        Self::Views,
        Self::Waits,
        Self::PlanCompare,
        Self::AgentAnswer,
        Self::History,
        Self::Intent,
        Self::Meetings,
        Self::Meeting,
        Self::Paths,
        Self::Path,
        Self::MeetingParse,
        Self::LearnNext,
        Self::LearnNotes,
        Self::LearnEvidence,
        Self::LearnHistory,
        Self::Competences,
        Self::Contacts,
        Self::Contact,
        Self::Checklists,
        Self::Checklist,
        Self::ContactsExport,
        Self::Activity,
        Self::Reports,
        Self::Report,
        Self::Rule,
        Self::TimeEntries,
        Self::CodePlaces,
        Self::TaskTree,
        Self::Milestones,
        Self::Milestone,
        Self::TimeStats,
        Self::TimeReadIcs,
        Self::TimeExportIcs,
        Self::TimeByPath,
        Self::ReleaseState,
        Self::MeetingBodies,
        Self::TimeTypeList,
        Self::Chapters,
        Self::ClaimsRefresh,
        Self::ReportNamedBy,
        Self::Decisions,
        Self::WorkOrder,
        Self::Machines,
        Self::LearnQuestions,
        Self::PlanHistory,
    ];

    /// Parse the name of a route or a request. Nothing else is accepted.
    #[must_use]
    pub fn parse(name: &str) -> Option<Method> {
        Method::find(&Self::ALL, name)
    }
}

#[cfg(test)]
mod table_tests {
    use super::Calls;

    /// The seam treats a call by its flags, not by its name: these are the calls that were special
    /// when the names were still matched in the seam.
    #[test]
    fn only_ops_writes_and_the_slow_reads_run_aside() {
        // Outside `ALL`: the read of the finished tasks that name a document takes seconds, so it runs aside too.
        assert!(super::NAMED_BY_FINISHED.is_aside() && !super::NAMED_BY_FINISHED.writes());
        assert_eq!(
            super::NAMED_BY_FINISHED.as_str(),
            Calls::ReportNamedBy.as_str()
        );
        for m in Calls::ALL {
            assert_eq!(m.writes(), m == Calls::Ops, "{}", m.as_str());
            assert_eq!(m.needs_params(), m == Calls::Ops, "{}", m.as_str());
            assert_eq!(
                m.is_aside(),
                m == Calls::Check
                    || m == Calls::ClaimsRefresh
                    || m == Calls::Reports
                    || m == Calls::PlanHistory,
                "{}",
                m.as_str()
            );
        }
    }

    #[test]
    fn the_calls_without_parameters_are_the_ten_bare_reads() {
        let bare: Vec<_> = Calls::ALL
            .iter()
            .filter(|m| !m.takes_params())
            .map(|m| m.as_str())
            .collect();
        assert_eq!(
            bare,
            [
                "hello",
                "snapshot",
                "areas",
                "links",
                "lists",
                "groupings",
                "views",
                "plan_compare",
                "release_state",
                "time_type_list"
            ]
        );
    }

    #[test]
    fn every_name_round_trips_and_every_answer_kind_is_the_apps() {
        for m in Calls::ALL {
            assert_eq!(Calls::parse(m.as_str()), Some(m));
            assert!(m.reply_kind().starts_with("tasks."), "{}", m.as_str());
        }
        assert_eq!(Calls::ALL.len(), 62);
    }
}
