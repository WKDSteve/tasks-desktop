-- The window of the shell (crates/tasks-app, docs/SHELL.md) in the real WebView2, app `shell-window` of .testing.lua:
--   testing sheets step shell-window --headed
-- Checked here:
-- * the window shows the page of its own hub (127.0.0.1, the port of the app's entry) and is paired by the code the
--   shell handed over before the page ran: the page holds a session, the code is in neither the address nor the page
-- * a reload keeps the session and gets no code again
-- * an address of another port of this machine and a file stay out of the window
-- Stays in the live sheet (tasks-desktop/huelle-handlauf-live-sheet), with the reason: a second window (Ctrl+click on a
-- view, window.open) is a window the steps of a webview sheet cannot switch to; a link to the web opens the browser of
-- the person; Alt+Left and the mouse buttons 4/5 are keys of WebView2 itself, not of the page. All three were checked
-- in the spike of 2026-12-16 (docs/SHELL.md) over the DevTools port of WebView2.
-- Needs msedgedriver at the version of the installed WebView2 ($TESTING_MSEDGEDRIVER); not part of the CI (a desktop).
-- (A sheet is loaded without globals: no helper functions with upvalues of the file.)
return {
  id = "tasks-desktop.shell-window",
  title = "tasks-desktop: the window of the shell shows its hub paired, keeps the session over a reload, and keeps other addresses out",
  task = "tasks-desktop/tasks-app-tauri-huelle",
  engine = "webview",
  app = "shell-window",
  sizes = { { cols = 1280, rows = 860 } },
  steps = {
    {
      wait = "location.origin === 'http://127.0.0.1:47396' && sessionStorage.getItem('tasks-desktop.session') !== null",
      timeout = 30000,
      note = "the page of the own hub, paired",
    },
    {
      expect = "window.__TASKS_PAIR === undefined && !location.hash.includes('pair=')",
      note = "the code is in neither the page nor the address",
    },
    {
      expect = "document.querySelector('[role=menubar]') !== null",
      note = "the menu bar is the page's",
    },
    {
      expect = "(sessionStorage.setItem('shell-window.before', sessionStorage.getItem('tasks-desktop.session')), location.reload(), true)",
      note = "reload",
    },
    {
      wait = "document.readyState === 'complete' && document.querySelector('[role=menubar]') !== null"
        .. " && sessionStorage.getItem('tasks-desktop.session') === sessionStorage.getItem('shell-window.before')"
        .. " && window.__TASKS_PAIR === undefined",
      timeout = 15000,
      note = "the same session after the reload, no code handed again",
    },
    {
      expect = "(location.assign('http://127.0.0.1:1/'), true)",
      note = "another port of this machine",
    },
    {
      wait = "new Promise((done) => setTimeout(() => done(location.port === '47396'), 1500))",
      timeout = 5000,
      note = "the window stayed on its hub",
    },
    { expect = "(location.assign('file:///C:/Windows/win.ini'), true)", note = "a file" },
    {
      wait = "new Promise((done) => setTimeout(() => done(location.protocol === 'http:' && location.port === '47396'), 1500))",
      timeout = 5000,
      note = "the window stayed on its hub",
    },
    { shot = "shell-window" },
  },
}
