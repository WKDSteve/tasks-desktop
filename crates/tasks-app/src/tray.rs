//! The tray symbol of the shell: one icon with the number of what waits for the person (`badge.rs`: the hub counts), a
//! tooltip with the two parts, and a menu from the table [`MENU`] (Open, Quit).
//!
//! The symbols are pre-drawn files (`icons/tray/tray-0.png` .. `tray-9.png`, `tray-more.png`, made once by
//! `tools/gen-tray-icons.mjs`): the shell draws nothing at run time, it picks a file by the number ([`icon_name`]).
//! The tray is the shell's own and has no IPC: no command, no permission for the page.

use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Runtime};

use crate::badge::{Counted, Session};
use crate::window::{bring_main, show_capture, Reopen};

/// How often the shell asks the hub for the number. One local request: the hub counts from the snapshot it holds (the
/// vault watcher keeps it fresh) and asks the engine one `hello` for the day, about 1 ms on a warm engine (measured
/// 2026-12-23: median 0.98 ms, at most 1.4 ms over 30 calls), so no cache of the day is kept.
pub const POLL: Duration = Duration::from_secs(20);

/// What a menu entry does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Show `main` (open it again if it was closed, `window::bring_main`).
    ShowMain,
    /// Show the quick-capture window (`window::show_capture`), the same as the hotkey.
    ShowCapture,
    /// End the shell (the hub keeps running: it is the person's, not the shell's).
    Quit,
}

/// One entry of the menu.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Item {
    pub id: &'static str,
    pub label: &'static str,
    pub action: Action,
}

/// The menu, as a table: the order is the order shown. "New task" shows the quick-capture window (the same as the
/// hotkey, `window::show_capture`), so a task can be added without the main window.
pub const MENU: [Item; 3] = [
    Item {
        id: "new",
        label: "New task",
        action: Action::ShowCapture,
    },
    Item {
        id: "open",
        label: "Open",
        action: Action::ShowMain,
    },
    Item {
        id: "quit",
        label: "Quit",
        action: Action::Quit,
    },
];

/// The action of the menu entry `id`.
#[must_use]
pub fn action_of(id: &str) -> Option<Action> {
    MENU.iter()
        .find(|item| item.id == id)
        .map(|item| item.action)
}

/// The most the symbols show; more is `tray-more`.
pub const MOST: u32 = 9;

/// The name of the symbol file for a number.
#[must_use]
pub fn icon_name(total: u32) -> String {
    if total > MOST {
        "tray-more".to_owned()
    } else {
        format!("tray-{total}")
    }
}

/// The bytes of a symbol file, compiled in. `None` for a name that is no symbol.
#[must_use]
pub fn icon_bytes(name: &str) -> Option<&'static [u8]> {
    macro_rules! icon {
        ($file:literal) => {
            Some(include_bytes!(concat!("../icons/tray/", $file, ".png")).as_slice())
        };
    }
    match name {
        "tray-0" => icon!("tray-0"),
        "tray-1" => icon!("tray-1"),
        "tray-2" => icon!("tray-2"),
        "tray-3" => icon!("tray-3"),
        "tray-4" => icon!("tray-4"),
        "tray-5" => icon!("tray-5"),
        "tray-6" => icon!("tray-6"),
        "tray-7" => icon!("tray-7"),
        "tray-8" => icon!("tray-8"),
        "tray-9" => icon!("tray-9"),
        "tray-more" => icon!("tray-more"),
        _ => None,
    }
}

/// The tooltip: the title, and the two parts of the number.
#[must_use]
pub fn tooltip(counted: Option<Counted>) -> String {
    let title = tasks_hub::IDENTITY.title;
    match counted {
        None => format!("{title}: no answer from the hub"),
        Some(c) if c.total == 0 => format!("{title}: nothing waits"),
        Some(c) => format!(
            "{title}: {} decision{}, {} reminder{}",
            c.decisions,
            plural(c.decisions),
            c.reminders,
            plural(c.reminders)
        ),
    }
}

fn plural(n: u32) -> &'static str {
    if n == 1 {
        ""
    } else {
        "s"
    }
}

fn image(name: &str) -> Result<Image<'static>, String> {
    let bytes = icon_bytes(name).ok_or_else(|| format!("no symbol {name}"))?;
    Image::from_bytes(bytes).map_err(|e| e.to_string())
}

/// Put the symbol in the tray and keep its number current: ask the hub every [`POLL`], set the file and the tooltip.
///
/// # Errors
///
/// The tray or its menu cannot be made.
pub fn install<R: Runtime>(app: &AppHandle<R>, reopen: Reopen) -> Result<(), String> {
    let items = MENU
        .iter()
        .map(|item| MenuItem::with_id(app, item.id, item.label, true, None::<&str>))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    let refs: Vec<&dyn tauri::menu::IsMenuItem<R>> = items
        .iter()
        .map(|item| item as &dyn tauri::menu::IsMenuItem<R>)
        .collect();
    let menu = Menu::with_items(app, &refs).map_err(|e| e.to_string())?;
    let tray = TrayIconBuilder::with_id("badge")
        .icon(image(&icon_name(0))?)
        .tooltip(tooltip(None))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event({
            let reopen = reopen.clone();
            move |app, event| match action_of(event.id().as_ref()) {
                Some(Action::ShowMain) => bring_main(app, &reopen),
                Some(Action::ShowCapture) => show_capture(app),
                Some(Action::Quit) => app.exit(0),
                None => {}
            }
        })
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                bring_main(tray.app_handle(), &reopen);
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn(async move {
        let mut session = Session::default();
        let mut shown: Option<u32> = None;
        loop {
            let counted = session.badge().await.ok();
            let total = counted.map(|c| c.total);
            // An answer that did not come keeps the symbol of before; only the tooltip says so.
            if let Some(total) = total
                && shown != Some(total)
                && let Ok(img) = image(&icon_name(total))
            {
                let _ = tray.set_icon(Some(img));
                shown = Some(total);
            }
            let _ = tray.set_tooltip(Some(tooltip(counted)));
            tokio_sleep(POLL).await;
        }
    });
    Ok(())
}

/// Run `make` (the making of the tray) so that it can never stop the shell: an error and a panic both come back as the
/// text of what went wrong. On Linux the tray library loads libayatana-appindicator at run time and panics when it is
/// not there; the shell then runs without a symbol.
///
/// # Errors
///
/// What `make` returned as an error, or that it panicked.
pub fn attempt(make: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(make)) {
        Ok(done) => done,
        Err(_) => {
            Err("the tray library failed (on Linux: libayatana-appindicator is missing)".to_owned())
        }
    }
}

async fn tokio_sleep(d: Duration) {
    let _ = tauri::async_runtime::spawn_blocking(move || std::thread::sleep(d)).await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_is_a_table_of_new_task_open_and_quit() {
        let ids: Vec<_> = MENU.iter().map(|i| i.id).collect();
        assert_eq!(ids, ["new", "open", "quit"]);
        assert_eq!(action_of("new"), Some(Action::ShowCapture));
        assert_eq!(action_of("open"), Some(Action::ShowMain));
        assert_eq!(action_of("quit"), Some(Action::Quit));
        assert_eq!(action_of("other"), None);
        // An id is used once, and no label is empty.
        for (n, item) in MENU.iter().enumerate() {
            assert!(!item.label.is_empty());
            assert!(MENU.iter().skip(n + 1).all(|other| other.id != item.id));
        }
    }

    #[test]
    fn a_tray_that_cannot_be_made_never_stops_the_shell() {
        assert_eq!(attempt(|| Ok(())), Ok(()));
        assert_eq!(
            attempt(|| Err("no area".to_owned())),
            Err("no area".to_owned())
        );
        let panicked = attempt(|| panic!("no library"));
        assert!(panicked.unwrap_err().contains("tray library failed"));
    }

    #[test]
    fn the_number_picks_a_pre_drawn_file_and_more_than_nine_is_more() {
        assert_eq!(icon_name(0), "tray-0");
        assert_eq!(icon_name(9), "tray-9");
        assert_eq!(icon_name(10), "tray-more");
        assert_eq!(icon_name(4000), "tray-more");
    }

    #[test]
    fn every_symbol_is_a_png_of_one_size() {
        let mut names: Vec<String> = (0..=MOST).map(icon_name).collect();
        names.push(icon_name(MOST + 1));
        assert_eq!(names.len(), 11);
        for name in names {
            let bytes = icon_bytes(&name).unwrap_or_else(|| panic!("{name} is not compiled in"));
            assert_eq!(&bytes[..8], b"\x89PNG\r\n\x1a\n", "{name}");
            // IHDR: width and height, big endian.
            assert_eq!(&bytes[16..24], &[0, 0, 0, 32, 0, 0, 0, 32], "{name}");
        }
        assert!(icon_bytes("tray-10").is_none());
    }

    #[test]
    fn the_tooltip_names_the_two_parts() {
        let c = |decisions, reminders| Counted {
            decisions,
            reminders,
            total: decisions + reminders,
        };
        assert!(tooltip(Some(c(2, 1))).ends_with("2 decisions, 1 reminder"));
        assert!(tooltip(Some(c(1, 0))).ends_with("1 decision, 0 reminders"));
        assert!(tooltip(Some(c(0, 0))).ends_with("nothing waits"));
        assert!(tooltip(None).ends_with("no answer from the hub"));
    }
}
