//! The windows of the shell: `main` on the page of the hub, and one more for every page the page opens itself
//! (`window.open`, a link with a target, Ctrl+click or a middle click: a detached task or view).
//!
//! Every window has the same guards: it stays on the origin of the hub, a link to a site on the web goes to the browser
//! of the system (`nav.rs`), its title is the page's, and it has no IPC (no command, no permission, no global
//! `__TAURI__`: `tauri.conf.json`, `capabilities/`). Drag and drop is the page's own (`disable_drag_drop_handler`: the
//! board drags cards with HTML drag and drop, which the handler of the shell would take away on Windows). Back and
//! forward by Alt+arrow and the mouse buttons 4 and 5 are WebView2's own and stay on.

use std::sync::atomic::{AtomicUsize, Ordering};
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

static NEXT: AtomicUsize = AtomicUsize::new(1);

/// What the windows of one run share.
#[derive(Debug, Clone, Copy)]
pub struct Shell {
    /// The port of the hub.
    pub port: u16,
    /// `--smoke`: the title of `main` reports a session (`script::smoke_probe`) and ends the run.
    pub smoke: bool,
}

/// Open the window `main` on the page of the hub, with `code` handed to the page before it runs; its WebView2 profile
/// in `profile` if given (`crate::keep`), else the shell's own. The windows the page opens share the profile of `main`.
///
/// # Errors
///
/// The code is no pairing code, or the window cannot be made.
pub fn open_main<R: Runtime, M: Manager<R>>(
    app: &M,
    shell: Shell,
    code: &str,
    profile: Option<&std::path::Path>,
) -> Result<WebviewWindow<R>, String> {
    let origin = hub_origin(shell.port);
    let url = Url::parse(&format!("{origin}/")).map_err(|e| e.to_string())?;
    let init = script::pairing(&origin, code).ok_or("the hub sent no pairing code")?;
    let builder = WebviewWindowBuilder::new(app, MAIN, WebviewUrl::External(url))
        .title(tasks_hub::IDENTITY.title)
        .inner_size(1280.0, 860.0)
        .min_inner_size(480.0, 400.0)
        .initialization_script(init);
    let builder = match profile {
        Some(dir) => builder.data_directory(dir.to_owned()),
        None => builder,
    };
    guarded(builder, app.app_handle().clone(), shell, None)
        .build()
        .map_err(|e| format!("the window cannot be opened: {e}"))
}

/// A window the page asked for: on the origin of the hub, the same profile as `main` (its session reaches it: the copy
/// of the session storage a new window gets, or `appkit-ui/handoff`), no code of its own.
fn open_detached<R: Runtime>(
    app: &AppHandle<R>,
    shell: Shell,
    features: NewWindowFeatures,
) -> tauri::Result<WebviewWindow<R>> {
    let label = format!("{DETACHED_PREFIX}{}", NEXT.fetch_add(1, Ordering::Relaxed));
    let blank = WebviewUrl::External(Url::parse("about:blank").expect("a valid address"));
    let opened = Some((label.clone(), Arc::new(Mutex::new(Opened::default()))));
    let builder = WebviewWindowBuilder::new(app, label, blank)
        .title(tasks_hub::IDENTITY.title)
        .window_features(features);
    guarded(
        builder,
        app.clone(),
        Shell {
            smoke: false,
            ..shell
        },
        opened,
    )
    .build()
}

/// The guards every window of the shell has; `opened` is the label and the state of a window the page opened
/// (`nav::Opened`: one that the page sends to another program first closes itself).
fn guarded<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    app: AppHandle<R>,
    shell: Shell,
    opened: Option<(String, Arc<Mutex<Opened>>)>,
) -> WebviewWindowBuilder<'a, R, M> {
    let port = shell.port;
    let own = app.clone();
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
            Nav::Stay => match open_detached(&app, shell, features) {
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
            if shell.smoke && title == script::SMOKE_PAIRED {
                println!("smoke: the window is paired");
                window.app_handle().exit(0);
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
