//! The integration tests of hub-testkit as one test program: every file directly in `tests/` would be a program of its
//! own that links the whole library again, and cargo runs the programs one after the other. Run one module with
//! `cargo test -p hub-testkit --test it <module>::`.
//!
//! The CI runs them with `--test-threads=1`, as each program before: the tests start hubs and wait bounded times for
//! answers and events, and side by side on a busy runner they took the time from each other. The modules hold no
//! state of the process (no variable, working folder or priority class is set here); a test that needs to set one
//! gets a program of its own.

#[path = "../common/mod.rs"]
mod common;

mod badge_route;
mod cli_engine;
mod data_routes;
mod detail_cache;
mod devices;
mod docmap_route;
mod dropped_reads;
mod events;
mod first_start;
mod github_vault;
mod host_engine;
mod open_file;
mod promote_across;
mod push;
mod real_assets;
mod real_calendars;
mod real_engine;
mod real_events;
mod real_history;
mod real_lists;
mod real_meetings;
mod real_promote_across;
mod real_series_schedule;
mod real_time_calendars;
mod real_time_export;
mod real_time_feed;
mod real_upload;
mod reminders_mail;
mod repo_status_route;
mod repos_route;
mod search_route;
mod second_instance;
mod security;
mod sheet_run;
mod testing_link;
mod ui_files;
mod usage_log;
mod vault_sync;
mod vaults;
mod write_route;
