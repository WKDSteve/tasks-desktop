-- The hand check of the shell's quick-capture hotkey on the real desktop: the global hotkey from another program, the
-- tray's New task, and the window that puts itself away once a task is added. A Claude session may not do this (it sees
-- a redirected AppData and HKCU, WIN-02/03), and not on the workstation while the native apps are not released there
-- (MASCHINE-04); a person does it on the normal account. What a machine checks runs in the shell's CI (the wiring test,
-- and `--smoke` times showing the pre-made hidden capture window) and in the webview sheet shell-window; here only what
-- a person at the desktop must see: a global hotkey works across programs, focus, and the hidden window.
--   testing sheets step shell-live
return {
  id = "tasks-desktop.shell-live",
  title = "tasks-app: the quick-capture hotkey and the tray's New task on the real desktop",
  task = "tasks-desktop/huelle-handlauf-live-sheet",
  engine = "manual",
  steps = {
    {
      ask = "With the shell running (installed, or target/debug/tasks-app) and another program in front, the global"
        .. " hotkey Ctrl+Alt+T brings the capture dialog up over it, focused and ready to type a title?",
    },
    {
      ask = "A title typed and the task added: the window disappears at once, and the hotkey pressed again shows a"
        .. " fresh, empty capture dialog (nothing of the last one is left)?",
    },
    {
      ask = "The hotkey pressed while the capture window is already up: it stays up and focused, no second window?",
    },
    {
      ask = 'config.json with "shortcut": "Ctrl+Alt+N" and the hub and shell restarted: Ctrl+Alt+N opens the'
        .. " capture, the old Ctrl+Alt+T no longer does?",
    },
    {
      ask = 'A "shortcut" that is no hotkey (e.g. "Strg+"): the shell still starts, Ctrl+Alt+T (the default) works,'
        .. " and shell.log or stderr says the value could not be parsed?",
    },
    {
      ask = "The tray menu entry New task opens the same capture window as the hotkey?",
    },
    {
      ask = "In the login's background run (the tray, no main window): the hotkey and the tray's New task both open"
        .. " the capture, and adding a task works?",
    },
  },
}
