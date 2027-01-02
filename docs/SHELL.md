# The shell: the page of the hub in a window of its own

`tasks-app` (`crates/tasks-app`, Tauri 2) shows the page of the tasks hub in a window instead of a browser tab. It is
the small cut decided on 2026-12-07: a window, one instance, no IPC, around the hub that is there already. The tray with
its badge came after it (below), then the installation beside the hub (README, "The window of its own"), then the
capture hotkey (below).

## What it does

- **A client of the hub.** The shell runs no hub of its own. It asks the hub program to start in the background
  (`<program> start`, as the Start menu entry does): the hub beside the shell (`tasks-desktop.exe` of an installation,
  `tasks-hub.exe` of a build), else the installed one. A hub that runs already is found through its `hub.json`; a shell
  and a hub, or two shells, never make two hubs. It asks with `start --no-shell`: a hub that is asked for a window or for the
  tray by a link or the login starts the installed shell itself (`crates/tasks-hub/src/shell.rs`), and the word, an argument
  and not a variable (a variable would stay with the hub in the background and everything it starts), keeps the hub the
  shell started from starting another. A hub older than the shell answers the word with a usage error; the shell asks again
  without it (that hub starts no shell).
- **`--background`: the tray only.** The login's `start` starts the shell with `--background`: no window is opened, no
  window being left does not end it, `Quit` in the tray ends the shell (the hub keeps running). *Open* opens the window.
- **The hub waits for the word that the window stands.** The shell writes its process id to `shell.pid` in the config
  folder once its window (with `--background`: its tray) is there. A hub that started it waits for that, up to 75 s, and not
  only for the process to be alive: a shell that fails late, or hangs, ends in the browser and one line in `shell.log`.
  After 3 s the terminal says that the window is waited for. A shell that is only slow is not ended: when its window
  stands after the 75 s, both the page in the browser and the window are open; either can be closed.
- **A shell older than the hub shows no empty window.** The page comes from the hub (it carries the interface), the shell
  is the frame and the tray: an older shell beside a newer hub opens the new page; a newer shell beside an older hub has
  no badge route to ask (`GET /api/tasks/badge`), and the symbol stays without a number.
- **Paired without a code by hand.** The shell asks the running hub for a one-time pairing code with the control secret
  (as `tasks-hub open` does) and hands it to the page before the page runs (an initialization script sets
  `window.__TASKS_PAIR`, which the page takes and removes). The code is never in an address, an argument or the history.
  The script hands it over once per window and only to the page of the hub; a reload of a paired page gets nothing.
- **One instance.** A second start focuses the window that is open.
- **Only the page of the hub in the window.** The window stays on `http://127.0.0.1:<port>`. A link to a site on the web
  (`http`, `https`, a public host) opens in the browser of the system; everything else (a file, `javascript:`, another
  port or name of this machine or of its network, IPv6 included, an address with a user in it) goes nowhere. The check is in Rust (`src/nav.rs`).
- **New windows for what the page opens.** `window.open`, a link with a target, Ctrl+click and a middle click on the
  page of the hub open another window of the shell on the same page and the same profile (signed in, at the place the
  link names), never the browser of the system. An empty window the page sends on to something else first (the
  dashboard of ai-desktop on its own port, a site on the web) hands that address to the browser of the system and
  closes itself.
- **Size and place** of the main window are kept from one start to the next; other windows open where the page asks.
- **A test run keeps nothing of the person's shell.** With a config folder of its own (`TASKS_DESKTOP_CONFIG_DIR`: the
  tests, the sheets) the WebView2 profile is `<config>/webview`, no size and place are kept and the run is no single
  instance (it neither focuses the person's shell nor ends because of it); `--smoke` keeps none either. The windows the
  page opens are in the profile of the window that opened them, and name it too: without a name Tauri would make the
  profile folder of the person's shell. The smoke test fails if it changes the window state or makes that folder.
- **No IPC.** No command, no permission, no global `__TAURI__`, no asset protocol, no remote origin in a capability; a
  CSP for anything of the shell's own. `crates/tasks-app/tests/wiring.rs` reads the config and fails without one of
  these.
- **The CSP of the windows is the one the hub sends with its page** (the header of `/`), not the one in
  `tauri.conf.json`: the shell loads the page as `WebviewUrl::External`, and Tauri applies its configured CSP only to
  pages it serves itself. The CSP of the config is a second line for anything of the shell's own.
  `crates/tasks-app/tests/page_csp.rs` starts the hub as the shell does and checks the header (`script-src 'self'`,
  no frames in or around the page, no `unsafe-inline`/`unsafe-eval`).

## Commands

```
cargo build -p tasks-hub -p tasks-app      # the shell finds the hub beside it in target/debug
target/debug/tasks-app                    # the window
target/debug/tasks-app --smoke            # the window, then exit 0 once it is paired, 1 after 20 s; with TASKS_DESKTOP_CONFIG_DIR also a window its page opens
target/debug/tasks-app --hub-only         # no window: start or find the hub, print its port
cargo test -p tasks-app                   # unit, wiring, two shells against one hub, the smoke test (needs a display)
```

## Answers of the spike (real WebView2, 2026-12-16)

The debug build of `tasks-app` against the hub of a build beside it, with a copy of the fixture vault (`e2e/fixture/vault`)
and its own config and WebView2 folders, on Windows 11 with WebView2 159. Driven over the DevTools port of WebView2
(`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=<n>`) with Playwright (`connectOverCDP`): a WebDriver
session (the webview sheets of testing.nvim) needs an msedgedriver of the same version as WebView2, which this machine
did not have.

| Question | Answer |
| --- | --- |
| Paired without a code by hand | Yes: the page holds a session at once; the code is in neither the address nor the page afterwards. `--smoke` proves the same in `cargo test` (red without the initialization script). |
| Session after a reload | Kept: the same session, no code handed again, no question for a code. |
| Palette (Ctrl+K) and focus | Opens over the page with the focus in its field: WebView2 leaves Ctrl+K to the page. |
| Board drag and drop with the drag handler of the shell off (`disable_drag_drop_handler`, Tauri's `dragDropEnabled: false`) | A card moved to another column and the write went through. The drag was dispatched by DevTools, not by a mouse of the system: the drag by hand stays in the live sheet. |
| `window.open`, Ctrl+click on a view | A window of the shell on the same origin, signed in (it gets a copy of the session storage of its opener), at the view of the link; the first window stays where it was. Never the browser of the system. `window.open` without a click of the person is refused by WebView2's popup blocker, as in a browser; the page opens windows only on a click. |
| Another port of this machine, `file:`, a window to another port | Stay out: the window stays on its hub, no window opens. |
| A link to the web | Decided in Rust (`src/nav.rs`, its tests): the browser of the system. Not opened in the spike (it would open the browser of the person): the live sheet. |
| Back and forward by Alt+arrow and the mouse buttons 4/5 | Not reached by DevTools input (those keys are WebView2's, not the page's); the shell leaves `AreBrowserAcceleratorKeysEnabled` as it is (on). By hand in the live sheet. |
| Notice of the page (`deskNotice`) with the window hidden | `Notification.permission` is `default` in the window: the page asks as in a browser. A window cannot be hidden yet (that comes with the tray): the live sheet, with the tray. |
| Menu bar | Only the page's (the menu bar of `appkit-ui`); the shell builds no menu of the system. |

What stays by hand is in the live sheet of `tasks-desktop/huelle-handlauf-live-sheet`; what a webview sheet can check is
`TESTS/sheets/shell-window.sheet.lua` and, for the start in the remembered language, the window of a task, files and
screenshots, `TESTS/sheets/window-language.sheet.lua` (both with the app `shell-window` of `.testing.lua`; each opens a
window on the screen).

## The tray and its badge

The shell of the person (not a run with its own config folder, not `--smoke`) puts one symbol in the tray (`src/tray.rs`):

- **The number** is what waits for the person: tasks in `decision` whose `actor` is `me`, plus the reminders that have
  come (`remind` of an open task on or before today; a task counted as a decision is not counted again). The hub counts
  it (`GET /api/tasks/badge`, `crates/tasks-hub/src/badge.rs`, on the engine's day from the snapshot it holds); the shell
  asks every 20 s (one local request; the hub's `hello` for the day takes about 1 ms on a warm engine) with a session of its own and shows it (`src/badge.rs`), so it follows a change of the vault with no
  window open. A phone does not get the route.
- **The symbol** is a pre-drawn file by the number (`icons/tray/tray-0.png` .. `tray-9.png`, `tray-more.png` for more
  than nine), made once by `tools/gen-tray-icons.mjs`; nothing is drawn at run time. The tooltip names the parts
  ("2 decisions, 1 reminder"). If the hub does not answer, the symbol stays as it was and the tooltip says so.
- **The menu** is the table `MENU` in `tray.rs`: New task, Open and Quit (Quit ends the shell, never the hub). *New task*
  shows the quick-capture window (the capture hotkey, below). A click on the symbol does what Open does: it shows the
  window, or opens `main` again on the hub when it was closed while a detached window keeps the shell alive
  (`window::bring_main`, also the way of a second start).
- **No tray, no failure.** If the symbol cannot be made, the shell runs without it and says so on stderr (`tray::attempt`).
  On Linux the tray library loads `libayatana-appindicator3` at run time (it panics without it, caught there); building
  needs nothing beyond what the window needs (`libgtk-3-dev`).
- Tauri's `tray-icon` feature (and `image-png` for the files) are the only ones turned on besides the window's (`Cargo.toml`,
  TAU-04). The tray has no IPC. How it looks and acts in the real tray stays by hand: the live sheet
  (`tasks-desktop/huelle-handlauf-live-sheet`).

## The capture hotkey

A global hotkey (and the tray's *New task*) brings up a quick "new task" over any other program, without the main
window.

- **A hidden window on the hub.** The shell makes a second window at the start, hidden, on `/?window=capture` with its
  own one-time pairing code (`window::open_capture`). It is made in every mode, the login's `--background` included, so
  the hotkey works without the main window. Windows that share a WebView2 profile need the same browser arguments;
  the kit keeps them (`appkit_core::webview_args`). The page reads the query (`ui/src/lib/captureWindow.ts`,
  `isCaptureWindow`) and draws the capture dialog alone — no menu, no rail, no view (`ui/src/App.svelte`).
- **The hotkey.** The accelerator is `shortcut` in the hub's `config.json` (the way the `global-shortcut` plugin spells
  it, e.g. `Ctrl+Alt+T`; the German modifier names `Strg`/`Umschalt` are read too), or the default `Ctrl+Alt+T`
  (`hotkey::DEFAULT_SHORTCUT`). The shell reads it when it starts, registers it with `tauri-plugin-global-shortcut`
  (its Rust side only; the plugin's commands reach no page), and shows the hidden window on it (`window::show_capture`).
  It is best effort, like the tray: a shell that cannot register the hotkey, or a config value it cannot parse (the
  default is used then), runs on and says so on stderr.
- **Put away through the title, no IPC.** When the person has added a task or cancelled the dialog, the page sets the
  window title to `tasks-app: hide` (`captureWindow.ts` `CAPTURE_HIDE_TITLE` = `script::CAPTURE_HIDE`, held together by
  `tests/wiring.rs`). The shell reads the title — the one channel it has, as the smoke test does — hides the window and
  reloads it, so the next hotkey finds a fresh, empty dialog; the session in the window's storage survives the reload,
  so it does not pair again.
- **Pre-made, so showing is instant.** Because the window exists hidden and paired, the hotkey only shows it.
  `--smoke` times that (`smoke: capture shown in N ms`, `tests/smoke.rs`). How the hotkey behaves against other programs
  stays by hand: the live sheet (`tasks-desktop/huelle-handlauf-live-sheet`).

## Not yet

- A start that fails (no hub program, the hub does not come up) is said on stderr only; a release build is a window
  program and has none, so the person sees nothing. There is no message box for that yet.
- A setup that lays the shell beside the hub and starts it at login is a task of its own.
