//! The windows of the shell: `main` on the page of the hub, and one more for every page the page opens itself
//! (`window.open`, a link with a target, Ctrl+click or a middle click: a detached task or view).
//!
//! Every window has the same guards: it stays on the origin of the hub, a link to a site on the web goes to the browser
//! of the system (`nav.rs`), its title is the page's, and it has no IPC (no command, no permission, no global
//! `__TAURI__`: `tauri.conf.json`, `capabilities/`). Drag and drop is the page's own (`disable_drag_drop_handler`: the
//! board drags cards with HTML drag and drop, which the handler of the shell would take away on Windows). Back and
//! forward by Alt+arrow and the mouse buttons 4 and 5 are WebView2's own and stay on.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use url::Url;

use crate::nav::{decide, hub_origin, Nav, Opened};
use crate::script;

/// The label of the window the shell opens on the hub.
pub const MAIN: &str = "main";

/// The labels of the windows the page opens: `window-1`, `window-2`, ...
pub const DETACHED_PREFIX: &str = "window-";

/// The label of the hidden quick-capture window (`?window=capture`): the shell shows it on the hotkey or the tray entry
/// "New task", its page draws the capture dialog alone (`ui/src/App.svelte`), and once the dialog is done the page sets
/// the title [`script::CAPTURE_HIDE`], by which the shell hides it and reloads it (`guarded`).
pub const CAPTURE: &str = "capture";

static NEXT: AtomicUsize = AtomicUsize::new(1);

/// What the windows of one run share.
#[derive(Debug, Clone, Copy)]
pub struct Shell {
    /// The port of the hub.
    pub port: u16,
    /// `--smoke`: the title of `main` reports a session (`script::smoke_probe`). With a profile of the run's own `main`
    /// then opens a window, and the title of that one ends the run; without one the run ends here.
    pub smoke: bool,
}

/// Open the window `main` on the page of the hub, with `code` handed to the page before it runs; its WebView2 profile
/// in `profile` if given (`crate::keep`), else the shell's own. The windows the page opens share the profile of `main`.
///
/// # Errors
///
/// The code is no pairing code, or the window cannot be made.
/// The WebView2 arguments the smoke run gives a window that shares a profile of the run's own, so its page may open a
/// window without a click (the popup blocker would refuse it). Every webview on one user-data-folder must be made with
/// the SAME arguments, or WebView2 refuses the next one ("Class not registered", `0x8007139F`): `main` and the capture
/// window both take them; the detached windows the page opens inherit `main`'s environment and need nothing here. The
/// first switch is the one wry sets when none is named.
#[cfg(windows)]
fn smoke_args<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    shell: Shell,
    has_profile: bool,
) -> WebviewWindowBuilder<'a, R, M> {
    if shell.smoke && has_profile {
        builder.additional_browser_args(
            "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --disable-popup-blocking",
        )
    } else {
        builder
    }
}

pub fn open_main<R: Runtime, M: Manager<R>>(
    app: &M,
    shell: Shell,
    code: &str,
    profile: Option<&Path>,
) -> Result<WebviewWindow<R>, String> {
    let origin = hub_origin(shell.port);
    let url = Url::parse(&format!("{origin}/")).map_err(|e| e.to_string())?;
    let init = script::pairing(&origin, code).ok_or("the hub sent no pairing code")?;
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(url))
        .title(tasks_hub::IDENTITY.title)
        .inner_size(1280.0, 860.0)
        .min_inner_size(480.0, 400.0)
        .initialization_script(init);
    // The page opens a window without a click there, which the popup blocker of WebView2 refuses. The first switch is the
    // one wry sets when none is named. Only with a profile of the run's own: two windows on one profile need the same
    // switches, and the person's shell may be open.
    #[cfg(windows)]
    let builder = smoke_args(builder, shell, profile.is_some());
    let app = app.app_handle().clone();
    guarded(
        builder,
        app,
        shell,
        profile.map(Path::to_owned),
        None,
        false,
    )
    .build()
    .map_err(|e| format!("the window cannot be opened: {e}"))
}

/// Open the hidden quick-capture window on the hub at `origin/?window=capture`, with `code` handed to its page before
/// it runs (its own one-time code, like `open_main`). It starts hidden; [`show_capture`] brings it up. The page draws
/// the capture dialog alone and, once it is done, sets [`script::CAPTURE_HIDE`] (`guarded` then hides and reloads it).
///
/// # Errors
///
/// The code is no pairing code, or the window cannot be made.
pub fn open_capture<R: Runtime, M: Manager<R>>(
    app: &M,
    shell: Shell,
    code: &str,
    profile: Option<&Path>,
) -> Result<WebviewWindow<R>, String> {
    let origin = hub_origin(shell.port);
    let url = Url::parse(&format!("{origin}/?window={CAPTURE}")).map_err(|e| e.to_string())?;
    let init = script::pairing(&origin, code).ok_or("the hub sent no pairing code")?;
    let builder = WebviewWindowBuilder::new(app, CAPTURE, WebviewUrl::External(url))
        .title(tasks_hub::IDENTITY.title)
        .inner_size(560.0, 640.0)
        .min_inner_size(360.0, 320.0)
        .visible(false)
        .initialization_script(init);
    // The same WebView2 switches as `main` when the profile is shared: a second webview on one user-data-folder must
    // be made with the same arguments (`smoke_args`).
    #[cfg(windows)]
    let builder = smoke_args(builder, shell, profile.is_some());
    let handle = app.app_handle().clone();
    guarded(
        builder,
        handle,
        shell,
        profile.map(Path::to_owned),
        None,
        true,
    )
    .build()
    .map_err(|e| format!("the capture window cannot be opened: {e}"))
}

/// Show the quick-capture window and focus it (the hotkey, the tray entry "New task"). It was made hidden at the start,
/// so this is only a show. Nothing happens when there is none (a shell that could not make it).
pub fn show_capture<R: Runtime>(app: &AppHandle<R>) {
    if let Some(capture) = app.get_webview_window(CAPTURE) {
        let _ = capture.unminimize();
        let _ = capture.show();
        let _ = capture.set_focus();
    }
}

/// `--smoke`, right before the run ends: show the capture window and say how long showing the pre-made hidden window
/// took (`tests/smoke.rs` reads the line). Best effort: without a capture window it says nothing.
fn smoke_show_capture<R: Runtime>(app: &AppHandle<R>) {
    if let Some(capture) = app.get_webview_window(CAPTURE) {
        let at = std::time::Instant::now();
        let _ = capture.show();
        let _ = capture.set_focus();
        println!("smoke: capture shown in {} ms", at.elapsed().as_millis());
    }
}

/// What the shell needs to open `main` again: the hub program to ask for a code, and the WebView2 profile (`open_main`).
#[derive(Debug, Clone)]
pub struct Reopen {
    pub program: PathBuf,
    pub profile: Option<PathBuf>,
}

/// What bringing `main` forward comes to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Front {
    /// `main` is there (maybe hidden or minimised): show it and focus it.
    Show,
    /// `main` was closed while a detached window keeps the shell alive: open it again on the hub.
    Reopen,
}

/// What to do for the person who asks for the window (a second start, the tray): `main` if it is there, else a new one.
#[must_use]
pub fn front(main_open: bool) -> Front {
    if main_open {
        Front::Show
    } else {
        Front::Reopen
    }
}

/// Bring the window `main` forward, or open it again when it was closed (the shell lives on in a detached window). The
/// hub is asked for a new code first, as at the start, so this may take a moment; a failure is said on stderr.
pub fn bring_main<R: Runtime>(app: &AppHandle<R>, reopen: &Reopen) {
    match front(app.get_webview_window(MAIN).is_some()) {
        Front::Show => {
            if let Some(main) = app.get_webview_window(MAIN) {
                let _ = main.unminimize();
                let _ = main.show();
                let _ = main.set_focus();
            }
        }
        Front::Reopen => {
            let app = app.clone();
            let reopen = reopen.clone();
            tauri::async_runtime::spawn(async move {
                let made = async {
                    let (port, code) = crate::hub::prepare(&reopen.program).await?;
                    open_main(
                        &app,
                        Shell { port, smoke: false },
                        &code,
                        reopen.profile.as_deref(),
                    )
                }
                .await;
                match made {
                    Ok(main) => {
                        let _ = main.set_focus();
                    }
                    Err(why) => eprintln!("tasks-app: the window cannot be opened again: {why}"),
                }
            });
        }
    }
}

/// A window the page asked for: on the origin of the hub, the same profile as `main` (its session reaches it: the copy
/// of the session storage a new window gets, or `appkit-ui/handoff`), no code of its own.
///
/// The webview takes the profile from the window that opened it (`window_features`) whatever is named here, but Tauri
/// makes the folder that is named, and for none the one of the person's shell: a test run would leave it behind.
fn open_detached<R: Runtime>(
    app: &AppHandle<R>,
    shell: Shell,
    profile: Option<PathBuf>,
    features: NewWindowFeatures,
) -> tauri::Result<WebviewWindow<R>> {
    let label = format!("{DETACHED_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let blank = WebviewUrl::External(Url::parse("about:blank").expect("a valid address"));
    let opened = Some((label.clone(), Arc::new(Mutex::new(Opened::default()))));
    let builder = WebviewWindowBuilder::new(app, label, blank)
        .title(tasks_hub::IDENTITY.title)
        .window_features(features);
    guarded(builder, app.clone(), shell, profile, opened, false).build()
}

/// The guards every window of the shell has, and the profile all of them share (`open_main`); `opened` is the label and
/// the state of a window the page opened (`nav::Opened`: one that the page sends to another program first closes itself).
fn guarded<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    app: AppHandle<R>,
    shell: Shell,
    profile: Option<PathBuf>,
    opened: Option<(String, Arc<Mutex<Opened>>)>,
    capture: bool,
) -> WebviewWindowBuilder<'a, R, M> {
    let port = shell.port;
    let own = app.clone();
    let detached = opened.is_some();
    let opens = shell.smoke && !detached && profile.is_some();
    let smoked = AtomicBool::new(false);
    let builder = match &profile {
        Some(dir) => builder.data_directory(dir.clone()),
        None => builder,
    };
    builder
        .disable_drag_drop_handler()
        .on_navigation(move |url| {
            let (nav, close) = match &opened {
                Some((_, state)) => state
                    .lock()
                    .map_or((Nav::Refuse, true), |mut state| state.go(url, port)),
                None => (decide(url, port), false),
            };
            if let (true, Some((label, _))) = (close, &opened) {
                close_window(&own, label);
            }
            match nav {
                Nav::Stay => true,
                Nav::Browser(link) => {
                    open_in_browser(link);
                    false
                }
                Nav::Refuse => false,
            }
        })
        .on_new_window(move |url, features| match decide(&url, port) {
            Nav::Stay => match open_detached(&app, shell, profile.clone(), features) {
                Ok(window) => NewWindowResponse::Create { window },
                Err(_) => NewWindowResponse::Deny,
            },
            Nav::Browser(link) => {
                open_in_browser(link);
                NewWindowResponse::Deny
            }
            Nav::Refuse => NewWindowResponse::Deny,
        })
        .on_document_title_changed(move |window, title| {
            if capture {
                // The capture window: its page sets this title when its dialog is done. Put the window away and reload
                // it, so the next hotkey finds a fresh, empty dialog; the session in its storage survives the reload,
                // so it does not pair again. The smoke flow is driven by `main`, never by this window.
                if title == script::CAPTURE_HIDE {
                    let _ = window.hide();
                    let _ = window.eval("window.location.reload();");
                }
                return;
            }
            if shell.smoke && title == script::SMOKE_PAIRED {
                // Once per window: the page may write its own title over the one of the probe.
                if smoked.swap(true, Ordering::Relaxed) {
                    return;
                }
                println!(
                    "smoke: the window{} is paired",
                    if detached { " the page opened" } else { "" }
                );
                if opens {
                    let _ = window.eval(script::SMOKE_OPEN);
                } else {
                    // The last step of the smoke run: show the hidden capture window and time it, then end with 0.
                    smoke_show_capture(window.app_handle());
                    window.app_handle().exit(0);
                }
                return;
            }
            let _ = window.set_title(&title);
        })
}

/// Close the window `label`, off the thread of its navigation.
fn close_window<R: Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        std::thread::spawn(move || {
            let _ = window.close();
        });
    }
}

/// Hand `link` (checked by `nav::decide`) to the browser of the system, off the thread of the window.
fn open_in_browser(link: String) {
    std::thread::spawn(move || {
        if let Err(why) = tauri_plugin_opener::open_url(&link, None::<&str>) {
            eprintln!("the browser did not open {link}: {why}");
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_closed_main_is_opened_again_and_an_open_one_is_shown() {
        assert_eq!(front(true), Front::Show);
        assert_eq!(front(false), Front::Reopen);
    }
}
