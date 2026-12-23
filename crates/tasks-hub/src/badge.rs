//! The number on the tray symbol of the shell (`tasks-app`): how many things wait for the person, without a window
//! open. Two kinds, counted from one snapshot:
//!
//! - a **decision**: an open task in `decision` whose `actor` is `me` (it waits for the author, not for an agent);
//! - a **reminder**: an open task whose `remind` day is today or earlier (a task in `decision` for `me` is counted as a
//!   decision only, so the two parts add up to the total and nothing is counted twice). A finished task is no
//!   reminder, a parked one still is: the day was set to bring it back.
//!
//! The hub rounds nothing and weighs nothing: the shell shows `total` (a symbol for 0 to 9, one for more) and the two
//! parts in its tooltip, and calculates none of it itself (`WEB-13`: the page and the shell draw, the hub counts).

use serde::Serialize;
use serde_json::Value;

/// What the tray shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Badge {
    /// Tasks waiting for the author's decision.
    pub decisions: u32,
    /// Tasks whose reminder day has come, besides those.
    pub reminders: u32,
    /// `decisions + reminders`: the number on the symbol.
    pub total: u32,
}

/// Is `day` a plain `YYYY-MM-DD`; the order of such texts is the order of days.
#[must_use]
pub fn plain_day(day: &str) -> bool {
    let b = day.as_bytes();
    b.len() == 10
        && b.iter().enumerate().all(|(i, c)| {
            if i == 4 || i == 7 {
                *c == b'-'
            } else {
                c.is_ascii_digit()
            }
        })
}

/// The badge of the tasks of a `tasks.snapshot` document on the day `today` (`hello.today`: the person's day).
#[must_use]
pub fn count(snapshot: &Value, today: &str) -> Badge {
    let mut decisions = 0u32;
    let mut reminders = 0u32;
    for task in snapshot["tasks"].as_array().map_or(&[][..], Vec::as_slice) {
        let status = task["status"].as_str().unwrap_or_default();
        if status == "done" {
            continue;
        }
        if status == "decision" && task["actor"] == "me" {
            decisions += 1;
        } else if task["remind"]
            .as_str()
            .is_some_and(|day| plain_day(day) && day <= today)
        {
            reminders += 1;
        }
    }
    Badge {
        decisions,
        reminders,
        total: decisions + reminders,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A snapshot as the engine gives it, cut to what the count reads.
    fn fixture() -> Value {
        json!({ "kind": "tasks.snapshot", "tasks": [
            { "id": "a/wait-me", "status": "decision", "actor": "me" },
            { "id": "a/wait-me-too", "status": "decision", "actor": "me", "remind": "2026-12-01" },
            { "id": "a/wait-agent", "status": "decision", "actor": "cdx" },
            { "id": "a/wait-nobody", "status": "decision" },
            { "id": "b/due-today", "status": "open", "remind": "2026-12-23" },
            { "id": "b/overdue", "status": "doing", "actor": "cdx", "remind": "2026-12-20" },
            { "id": "b/parked-due", "status": "parked", "remind": "2026-12-22" },
            { "id": "b/later", "status": "open", "remind": "2026-12-24" },
            { "id": "b/none", "status": "open" },
            { "id": "b/broken-day", "status": "open", "remind": "tomorrow" },
            { "id": "b/done", "status": "done", "remind": "2026-12-01" },
            { "id": "b/me-open", "status": "open", "actor": "me" },
        ] })
    }

    #[test]
    fn the_decisions_for_me_and_the_reminders_that_have_come_are_counted() {
        let badge = count(&fixture(), "2026-12-23");
        // Decisions: wait-me and wait-me-too (the second is counted here only, not as a reminder as well).
        assert_eq!(badge.decisions, 2);
        // Reminders: due-today, overdue, parked-due. Not: later, none, a broken day, a finished task.
        assert_eq!(badge.reminders, 3);
        assert_eq!(badge.total, 5);
    }

    #[test]
    fn the_day_decides_which_reminders_have_come() {
        assert_eq!(count(&fixture(), "2026-12-19").reminders, 0);
        assert_eq!(count(&fixture(), "2026-12-20").reminders, 1);
        assert_eq!(count(&fixture(), "2026-12-24").reminders, 4);
    }

    #[test]
    fn nothing_waiting_is_zero_and_so_is_a_document_without_tasks() {
        let none = Badge {
            decisions: 0,
            reminders: 0,
            total: 0,
        };
        assert_eq!(count(&json!({ "tasks": [] }), "2026-12-23"), none);
        assert_eq!(count(&json!({}), "2026-12-23"), none);
    }

    #[test]
    fn a_day_is_plain_or_it_is_none() {
        assert!(plain_day("2026-12-23"));
        for bad in ["", "2026-12-2", "2026/12/23", "tomorrow", "2026-12-23 "] {
            assert!(!plain_day(bad), "{bad:?}");
        }
    }
}
