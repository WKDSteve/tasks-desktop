-- A start from the link that works opens nothing: no console window and no shell, neither by the program that was
-- double clicked nor by the hub it puts in the background. The release build is a window program; app-proc-watch is on
-- the starter before the program runs (testing.nvim), so also what the start does at once is seen. The app
-- `link-start-clean` of .testing.lua has no window of its own (the first start is a page in the browser, not opened
-- here). Needs sheet-driver level 4 and $TESTING_PROC_WATCH; on the workstation a reported skip.
-- Proof that it can go red, by hand once: put `cmd /c` before the program in the app entry, the sheet must name cmd.
-- Not covered: "Install" in the page (a desktop sheet drives no browser).
--   testing sheets run --sheet link-start-clean
return {
  id = "tasks-desktop.link-start-clean",
  title = "tasks-hub: a start from a link opens no console window and runs no shell",
  task = "tasks-desktop/desktop-sheet-hub-als-fenster-programm-startet-wie-per-link",
  engine = "desktop",
  app = "link-start-clean",
  steps = {
    { exit = 0, timeout = 60000, note = "the double click ends: the hub runs in the background" },
    { procs = "clean", note = "no shell and no console window since before the start" },
  },
}
