//! What the shell puts into its window before the page runs: the pairing code, never in an address or an argument
//! (TAU-10: argv and the fragment leave traces in the list of processes and in the history).
//!
//! The page takes the global [`PAIR_GLOBAL`] once and removes it (`ui/src/lib/inject.ts`, `ui/src/main.ts`). The script
//! runs before every document of the window; it hands the code over once per window, and only to the page of the hub:
//! a document of another origin (there should be none, `nav.rs`) and a page that holds a session already
//! ([`SESSION_KEY`]: a reload) get nothing.

/// The global the page reads the code from (`ui/src/main.ts`, `takeInjected(window, '__TASKS_PAIR')`).
pub const PAIR_GLOBAL: &str = "__TASKS_PAIR";

/// The key of the session in the session storage of the page (`TOKEN_KEY` of `ui/src/lib/app.svelte.ts`).
pub const SESSION_KEY: &str = "tasks-desktop.session";

/// The key the script notes in the session storage that it handed the code over: the code is spent on the first use,
/// a reload that failed to pair gets the page's own question for a code instead of the same code again.
pub const HANDED_KEY: &str = "tasks-app.handed";

/// A pairing code as the hub makes it and the page accepts it (`CODE` of `appkit-ui/pair`).
#[must_use]
pub fn is_code(code: &str) -> bool {
    (32..=128).contains(&code.len()) && code.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// The initialization script for a window on the hub at `origin` that hands over `code`. `None` for a code that is
/// not one (it is written into the script as it is, so only hex digits may come in).
#[must_use]
pub fn pairing(origin: &str, code: &str) -> Option<String> {
    if !is_code(code)
        || !origin
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b":/.".contains(&b))
    {
        return None;
    }
    Some(format!(
        "(() => {{\n\
         if (window.location.origin !== '{origin}') return;\n\
         try {{\n\
         const store = window.sessionStorage;\n\
         if (store.getItem('{SESSION_KEY}') !== null || store.getItem('{HANDED_KEY}') !== null) return;\n\
         store.setItem('{HANDED_KEY}', '1');\n\
         }} catch {{\n\
         return;\n\
         }}\n\
         Object.defineProperty(window, '{PAIR_GLOBAL}', {{ value: '{code}', configurable: true, writable: true }});\n\
         }})();\n"
    ))
}

/// What `--smoke` runs in its windows again and again: the title says whether the page holds a session, and if it does
/// not, how far it got ([`SMOKE_WAITING`]: its load state, whether the code was handed over, and what it shows, which is
/// where a refusal of the hub stands). The shell reads it through the title (no IPC). A window that is still empty
/// (`about:blank`) does not count: it may see the session of the page that opened it already. Never the code or the
/// session themselves. Only the smoke test runs it.
#[must_use]
pub fn smoke_probe() -> String {
    format!(
        "(() => {{ try {{ if (window.location.protocol !== 'http:') return; \
         const store = window.sessionStorage; \
         if (store.getItem('{SESSION_KEY}') !== null) {{ document.title = '{SMOKE_PAIRED}'; return; }} \
         const shown = ((document.body && document.body.innerText) || '').replace(/\\s+/g, ' ').trim().slice(0, 200); \
         document.title = '{SMOKE_WAITING}: ' + document.readyState + ', code ' \
         + (store.getItem('{HANDED_KEY}') === null ? 'not handed over' : 'handed over') \
         + ', the page shows: ' + shown; }} catch {{}} }})();"
    )
}

/// The title [`smoke_probe`] gives a page that holds a session.
pub const SMOKE_PAIRED: &str = "tasks-app smoke: paired";

/// How the title of [`smoke_probe`] begins for a page that holds no session (yet).
pub const SMOKE_WAITING: &str = "tasks-app smoke: waiting";

/// The title the quick-capture page sets once its dialog is done (created or cancelled): by it the shell hides the
/// capture window and reloads it (`window::open_capture`, `window::guarded`). It matches `ui/src/lib/captureWindow.ts`
/// `CAPTURE_HIDE_TITLE` (`tests/wiring.rs` holds the two together), and is nothing a real page sets as its title.
pub const CAPTURE_HIDE: &str = "tasks-app: hide";

/// What `--smoke` runs once `main` is paired: the page opens a window as it does for a detached task or view
/// (`ui/src/main.ts`, `openWindow`).
pub const SMOKE_OPEN: &str = "window.open(window.location.pathname, '_blank');";

#[cfg(test)]
mod tests {
    use super::*;

    const CODE: &str = "0123456789abcdef0123456789abcdef";

    #[test]
    fn the_script_names_the_origin_and_the_code() {
        let script = pairing("http://127.0.0.1:17615", CODE).unwrap();
        assert!(script.contains("window.location.origin !== 'http://127.0.0.1:17615'"));
        assert!(script.contains(&format!("value: '{CODE}'")));
        assert!(script.contains("'__TASKS_PAIR'"));
        assert!(script.contains("getItem('tasks-desktop.session')"));
    }

    #[test]
    fn only_a_code_goes_into_the_script() {
        for bad in [
            "",
            "0123",
            "0123456789ABCDEF0123456789ABCDEF",
            "0123456789abcdef0123456789abcde'",
            "0123456789abcdef0123456789abcdef'); alert(1); ('",
        ] {
            assert_eq!(pairing("http://127.0.0.1:1", bad), None, "{bad}");
        }
        assert_eq!(pairing("http://127.0.0.1:1'+x+'", CODE), None);
        assert!(is_code(&"f".repeat(128)));
        assert!(!is_code(&"f".repeat(129)));
    }

    #[test]
    fn the_probe_sets_the_title_it_is_read_by() {
        assert!(smoke_probe().contains(SMOKE_PAIRED));
        assert!(smoke_probe().contains(SESSION_KEY));
        assert!(smoke_probe().contains(SMOKE_WAITING));
        // It says whether the code arrived, never what it is.
        assert!(smoke_probe().contains(HANDED_KEY));
        assert!(!smoke_probe().contains(PAIR_GLOBAL));
    }

    #[test]
    fn the_titles_the_shell_reads_are_all_different() {
        // The smoke title, the hide title and the shell's own window title must not be mistaken for one another.
        assert_ne!(CAPTURE_HIDE, SMOKE_PAIRED);
        assert_ne!(CAPTURE_HIDE, tasks_hub::IDENTITY.title);
        assert_ne!(SMOKE_PAIRED, tasks_hub::IDENTITY.title);
    }
}
