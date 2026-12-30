// The capture window of the shell (`crates/tasks-app`): a window that shows nothing but the quick-capture dialog, so a
// global hotkey can bring up "new task" over any other program. The shell pre-creates it hidden and loads the page with
// `?window=capture`; `App.svelte` then draws only the capture dialog, without the menu, the rail or a view.
//
// The shell has no IPC (no command, no `__TAURI__`): the page tells the shell to put the window away through the one
// channel the shell reads, the window title (`crates/tasks-app/src/script.rs`, as the smoke test does). After the task
// is made or the dialog is cancelled, the page sets the title to [`CAPTURE_HIDE_TITLE`]; the shell hides the window and
// reloads it, so the next hotkey finds a fresh, empty capture dialog. In a browser (no shell) the title is all that
// changes; the mode is the shell's.

/** The value of `?window=` that asks for the capture-only page. */
export const CAPTURE_WINDOW = 'capture';

/**
 * The title the capture page sets once its dialog is done (created or cancelled): the shell hides the window and
 * reloads it. It must match `script::CAPTURE_HIDE` of the shell (`crates/tasks-app/tests/wiring.rs` holds the two
 * together) and be nothing a real page would set as its title.
 */
export const CAPTURE_HIDE_TITLE = 'tasks-app: hide';

/** Whether the address asks for the capture-only window (`?window=capture`). */
export function isCaptureWindow(search: string): boolean {
  return new URLSearchParams(search).get('window') === CAPTURE_WINDOW;
}
