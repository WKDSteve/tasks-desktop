//! `tasks-app`: the page of the tasks hub in a window of its own (`src/lib.rs`, `docs/SHELL.md`).
//!
//! `tasks-app` opens the window (a second start focuses it), `tasks-app --smoke` opens it and ends with 0 once it is
//! paired (1 after 20 s; with a config folder of its own its page opens one more window, which has to be paired too), `tasks-app --hub-only` starts or finds the hub and prints its port, without a window.

// A release build is a window program: no console window comes up with it. A debug build keeps its console (the
// errors of a start are read there).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::process::ExitCode;
use std::time::{Duration, Instant};

use tasks_app::window::{self, bring_main, Reopen, Shell, MAIN};
use tasks_app::{hub, mode, script, Mode, SMOKE_LIMIT};
use tauri::Manager;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mode = match mode(&args) {
        Ok(mode) => mode,
        Err(usage) => {
            eprintln!("{usage}");
            return ExitCode::from(2);
        }
    };
    let program = match hub_program() {
        Ok(program) => program,
        Err(why) => {
            eprintln!("tasks-app: {why}");
            return ExitCode::FAILURE;
        }
    };
    let code = match mode {
        Mode::HubOnly => hub_only(&program),
        Mode::Window => run(program, false, false),
        Mode::Smoke => run(program, true, false),
        Mode::Background => run(program, false, true),
    };
    ExitCode::from(u8::try_from(code).unwrap_or(1))
}

/// The hub program beside this one, or the installed one (`hub::program`).
fn hub_program() -> Result<PathBuf, String> {
    let own = std::env::current_exe().map_err(|e| format!("own program not found: {e}"))?;
    let dir = own.parent().ok_or("own program has no folder")?;
    hub::program(dir, &tasks_hub::config::Env::from_process())
}

/// `--hub-only`: the hub that runs or was started now, and its port on stdout.
fn hub_only(program: &std::path::Path) -> i32 {
    match tauri::async_runtime::block_on(hub::prepare(program)) {
        Ok((port, _code)) => {
            println!("{port}");
            0
        }
        Err(why) => {
            eprintln!("tasks-app: {why}");
            1
        }
    }
}

/// The window on the hub until it is closed; the exit code.
///
/// `background` (the login): the tray only, no window; the shell stays when a window is closed, and ends with `Quit` in the
/// menu of the tray (the hub keeps running, as it does when the window is closed in a shell without a tray).
fn run(program: PathBuf, smoke: bool, background: bool) -> i32 {
    let mut builder = tauri::Builder::default();
    let keep = tasks_app::keep(&tasks_hub::config::Env::from_process(), smoke);
    let config = tasks_hub::config::config_dir(&tasks_hub::config::Env::from_process());
    let note = config.clone();
    // One shell: a second start focuses the window of the first and ends. Not for `--smoke` and not for a run with a
    // config folder of its own (`tasks_app::keep`): it would focus the person's shell and say nothing of its own window.
    let reopen = Reopen {
        program: program.clone(),
        profile: keep.webview.clone(),
    };
    if keep.single_instance {
        let again = reopen.clone();
        builder = builder.plugin(tauri_plugin_single_instance::init(
            // A second start by the login (`--background`) brings no window to the front: the first one is there.
            move |app, argv, _cwd| {
                if !argv.iter().any(|a| a == tasks_hub::shell::BACKGROUND) {
                    bring_main(app, &again);
                }
            },
        ));
    }
    // Size and place from the last time, for `main` only: a detached window opens where the page asked for it. Not for
    // a test run (`tasks_app::keep`): it would move the person's window.
    if keep.window_state {
        builder = builder.plugin(
            tauri_plugin_window_state::Builder::new()
                .with_filter(|label| label == MAIN)
                .build(),
        );
    }
    // The global hotkey that shows the capture window (`src/hotkey.rs`): its plugin is added like the others, never for
    // `--smoke` (that run only measures the window). The accelerator is read now (a value that cannot be parsed falls
    // back to the default with a note); the shortcut is registered in `setup`, once the app is up.
    let hotkey = (!smoke).then(|| {
        let (shortcut, warn) =
            tasks_app::hotkey::configured(&tasks_hub::config::Env::from_process());
        if let Some(why) = warn {
            eprintln!("tasks-app: {why}");
        }
        shortcut
    });
    if let Some(shortcut) = hotkey {
        builder = builder.plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, triggered, event| {
                    if *triggered == shortcut && event.state() == ShortcutState::Pressed {
                        window::show_capture(app);
                    }
                })
                .build(),
        );
    }
    let app = builder
        .setup(move |app| {
            let (port, code) = tauri::async_runtime::block_on(hub::prepare(&program))?;
            if !background {
                let main =
                    window::open_main(app, Shell { port, smoke }, &code, keep.webview.as_deref())?;
                if smoke {
                    probe(main);
                }
            }
            // The hidden quick-capture window is made once the event loop runs (`RunEvent::Ready`), not here: creating a
            // second WebView2 window inside `setup`, before the first has finished coming up, fails on Windows
            // (0x8007139F, `appkit_core::webview_args`; the detached windows the page opens are made while the loop
            // runs, for the same reason). Its own one-time pairing code is asked for now, from the running hub, and kept
            // for then. In every mode (the hotkey works without the main window too, as in the login's background run).
            let (_, cap_code) = tauri::async_runtime::block_on(tasks_hub::app::window_pairing())?;
            app.manage(std::sync::Mutex::new(Some(CapturePending {
                port,
                code: cap_code,
                smoke,
                profile: keep.webview.clone(),
            })));
            // Register the hotkey now that the app is up (its plugin was added above). Best effort, like the tray: a
            // shortcut the OS refuses is said on stderr, and the shell runs on without it.
            if let Some(shortcut) = hotkey
                && let Err(why) = app.global_shortcut().register(shortcut)
            {
                eprintln!(
                    "tasks-app: the capture hotkey {shortcut:?} could not be registered: {why}"
                );
            }
            if keep.tray {
                // The tray is a help, not a condition: a shell whose symbol cannot be made (no notification area; on Linux
                // no libayatana-appindicator, which the tray library loads at run time and panics without) runs on without
                // it.
                let handle = app.handle().clone();
                if let Err(why) =
                    tasks_app::tray::attempt(move || tasks_app::tray::install(&handle, reopen))
                {
                    eprintln!("tasks-app: no tray: {why}");
                }
            }
            // The window stands: the word the hub that started this shell waits for (`tasks_hub::shell::start`). A shell
            // that fails before this point ends without it, and the hub opens the browser.
            if !smoke && let Some(dir) = &note {
                tasks_hub::shell::note_running(dir);
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    let code = match app {
        Ok(app) => app.run_return(move |app, event| match event {
            // The event loop is up: make the hidden capture window now (see `setup`). Once only, best effort.
            tauri::RunEvent::Ready => make_capture(app),
            // No window is left (or none was opened): the tray keeps the shell, only `Quit` ends it.
            tauri::RunEvent::ExitRequested {
                code: None, api, ..
            } if background => api.prevent_exit(),
            _ => {}
        }),
        Err(why) => {
            eprintln!("tasks-app: {why}");
            1
        }
    };
    if let Some(dir) = config {
        tasks_hub::shell::forget_running(&dir);
    }
    code
}

/// What `setup` keeps for [`make_capture`]: the hub port, the capture window's own pairing code, whether this is a smoke
/// run, and the WebView2 profile of the run (`tasks_app::keep`).
struct CapturePending {
    port: u16,
    code: String,
    smoke: bool,
    profile: Option<PathBuf>,
}

/// Make the hidden quick-capture window from what `setup` kept ([`CapturePending`]), once (`take`). Called on
/// `RunEvent::Ready`, with the event loop up: creating this second WebView2 window in `setup` fails on Windows
/// (`0x8007139F`). Best effort — a failure is said on stderr and the shell runs on without the window.
fn make_capture(app: &tauri::AppHandle) {
    let Some(state) = app.try_state::<std::sync::Mutex<Option<CapturePending>>>() else {
        return;
    };
    let Some(pending) = state.lock().ok().and_then(|mut slot| slot.take()) else {
        return;
    };
    if let Err(why) = window::open_capture(
        app,
        Shell {
            port: pending.port,
            smoke: pending.smoke,
        },
        &pending.code,
        pending.profile.as_deref(),
    ) {
        eprintln!("tasks-app: the capture window could not be made: {why}");
    }
}

/// `--smoke`: ask the page of every window again and again whether it holds a session (the answer comes as its title,
/// `window::guarded`), and give up after [`SMOKE_LIMIT`].
fn probe(main: tauri::WebviewWindow) {
    std::thread::spawn(move || {
        let start = Instant::now();
        while start.elapsed() < SMOKE_LIMIT {
            for window in main.app_handle().webview_windows().values() {
                let _ = window.eval(script::smoke_probe());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        // The first line before the windows are asked: a stuck event loop would block the questions, not this.
        eprintln!(
            "smoke: not every window held a session after {} s ({} open)",
            SMOKE_LIMIT.as_secs(),
            main.app_handle().webview_windows().len()
        );
        let windows = main
            .app_handle()
            .webview_windows()
            .into_iter()
            .map(|(label, window)| window::SmokeWindow {
                label,
                title: window.title().unwrap_or_default(),
                url: window.url().map(String::from).unwrap_or_default(),
            })
            .collect();
        eprintln!("{}", window::smoke_report(windows));
        main.app_handle().exit(1);
    });
}
