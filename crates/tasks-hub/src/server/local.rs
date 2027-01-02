//! What happens on the machine of the hub: a program is started there, a dialog opens on its screen, or a path of its
//! disk is taken. The one list of these routes. A hub that runs as a server (`crate::released::is_server`) offers none
//! of them: the guard refuses each (`403 local_action_off`) and `hello` names none, so the page leaves the buttons out.
//!
//! Two routes do more than one thing and look themselves (`off`): `ops` with an attachment from the clipboard or the
//! screenshot folder, and `calendars` with a file of the machine. `badge` (its GET is the picture of a path) has no
//! ai-desktop to ask on a server (`Extras::agent`).

use axum::http::StatusCode;
use axum::response::Response;

use super::{error_body, GuardRules, Shared};

/// Name (what the page asks `hello` for) and routes below `/api/tasks/`.
const ACTIONS: [(&str, &[&str]); 5] = [
    // An editor, a file manager, a viewer, another app of the family.
    (
        "programs",
        &[
            "open",
            "check_open",
            "vault_reveal",
            "report_file_reveal",
            "code_open",
            "repos/open",
            "open_link",
            "docmap",
            "docmap_open",
            "takt",
            "commits_ci",
            "testing_machine",
            "cloud_open",
        ],
    ),
    ("sheets", &["testing_start", "sheet_run"]),
    // A folder or a file of the machine, from a dialog or by its path.
    (
        "folders",
        &[
            "vault_pick",
            "vault_create",
            "repos/add",
            "reading",
            "time_export",
            "setup_vault",
            "setup_example",
            "setup_nvim",
            // A clone into a folder from the dialog, and the programs that make it.
            "github_account",
            "github_sign_in",
            "github_choose",
            "github_job",
            "github_stop",
            // The folders of sync services on this machine.
            "cloud",
            "cloud_refs",
            "cloud_list",
            "cloud_copy",
        ],
    ),
    ("install", &["autostart", "keep_running", "setup_install"]),
    (
        "ai_desktop",
        &[
            "ai_desktop",
            "agent",
            "agent_result",
            "agent_ticket",
            "agent_files",
            "agent_code",
            "agent_code_result",
            "agent_code_drop",
            "draft",
            "draft_job",
            "draft_confirm",
            "draft_drop",
            "split",
            "split_job",
            "split_confirm",
            "split_drop",
            "questions_text",
            "questions",
            "questions_job",
            "questions_confirm",
            "questions_drop",
            "xp_text",
            "xp",
            "xp_job",
            "xp_confirm",
            "xp_drop",
            "badge_job",
            "badge_confirm",
            "badge_picture",
            "badge_drop",
        ],
    ),
];

/// The routes of the core that take a path of the machine: adding a vault, and naming its new folder.
const CORE_FOLDERS: [&str; 2] = ["/api/vaults/add", "/api/vaults/update"];

/// `rules` with the list; as a server the hub offers none of it.
pub(super) fn named(rules: GuardRules, as_server: bool) -> GuardRules {
    let rules = ACTIONS.iter().fold(rules, |rules, (name, routes)| {
        let own = routes.iter().map(|route| crate::IDENTITY.route(route));
        let core = CORE_FOLDERS
            .iter()
            .filter(|_| *name == "folders")
            .map(|p| (*p).to_owned());
        rules.with_local_action(name, own.chain(core))
    });
    if as_server {
        rules.without_local_actions()
    } else {
        rules
    }
}

/// The refusal of a route that looks itself, on a hub that offers no local action; `None` on the person's own machine.
pub(super) fn off(st: &Shared) -> Option<Response> {
    st.guard_rules
        .local_actions()
        .is_some_and(|offered| offered.is_empty())
        .then(|| {
            error_body(
                StatusCode::FORBIDDEN,
                "local_action_off",
                "this hub does nothing on the machine it runs on",
            )
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The routes that do nothing on the machine: they read the vault or the hub's own files, or ask the engine.
    const ELSEWHERE: &str = "\
        snapshot task next areas about events search rescan done_preview device testing_sheets testing_run sheet_snap \
        finished history activity machines reports report report_named_by report_file code rule waits work_order badge \
        links enums order lists list_groups groupings views plan_for plan_compare plan_history release_state claims_refresh check \
        meetings meeting meeting/ics meeting/thumb meeting/transcript contacts time_entries worktime time_stats time_by_path \
        time_type_list calendars calendar_events calendar_released time_feed contact contacts_export checklists checklist asset media linked_file \
        chapters paths path task_tree milestone milestones learn_next learn_notes learn_evidence learn_history \
        learn_questions competences decisions meeting_parse ops estimate upload board promote_targets promote_across check_all \
        engine_vars control intent setup vault_sync repos repos/image repos/suggest repos/status brief phone_view \
        brief/mine repos/commits repos/save reminders/mail mail_account mail_password";

    /// Every route of the router is in the list or known to do nothing on the machine: a new one is red here until
    /// somebody has decided which it is.
    #[test]
    fn every_route_is_a_local_action_or_known_to_be_none() {
        let router = include_str!("mod.rs");
        let router = &router[router.find("fn app_routes(").expect("the router")..];
        let router = &router[..router.find("\n}\n").expect("its end")];
        let routes: Vec<&str> = router
            .split("&r(\"")
            .skip(1)
            .map(|rest| &rest[..rest.find('"').expect("a name")])
            .collect();
        assert!(routes.len() > 150, "the routes were not found: {routes:?}");
        let rules = named(super::super::guard_rules(), false);
        let elsewhere: Vec<&str> = ELSEWHERE.split_whitespace().collect();
        for route in &routes {
            let local = rules
                .local_action_of(&crate::IDENTITY.route(route))
                .is_some();
            assert_ne!(
                local,
                elsewhere.contains(route),
                "{route}: does it start a program, open a dialog or take a path of the machine? Then it belongs in \
                 ACTIONS, else in ELSEWHERE"
            );
        }
        let gone = ACTIONS
            .iter()
            .flat_map(|(_, names)| names.iter().copied())
            .chain(elsewhere.iter().copied())
            .filter(|name| !routes.contains(name))
            .collect::<Vec<_>>();
        assert!(gone.is_empty(), "no such routes any more: {gone:?}");
    }
}
