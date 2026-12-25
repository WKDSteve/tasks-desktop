-- Escape in the dialog New task, against the hub of the example vault (the app `levels-hub` of .testing.lua), step by
-- step:
--   testing sheets step leave-dialog --headed
-- An empty form closes at once; one with a title asks first, keeps what was typed on "Keep editing" and closes on
-- "Discard"; the focus is back on the row it came from. The dialog is opened with the key of the page (`c`), the rest
-- goes by roles and the names of the English page (the browser of a sheet runs in English). The same in Playwright
-- is ui/e2e/leave-dialog.spec.ts; the other dialogs with the same question (plan, meeting, tags, add tasks) stay in
-- the hand run tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local DIALOG = "dialog[open]"
local TITLE = { role = "textbox", name = "Title" }
local TYPED = "Something I would not like to lose"
local ASK = "document.querySelector('" .. DIALOG .. " [role=alert] button') !== null"

return {
  id = "tasks.leave-dialog",
  feature = "tasks.leave-dialog",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: Escape in New task asks while there is a title, keeps it on Keep editing and closes on Discard",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1280, rows = 800 } },
  steps = {
    { open = "${link}&view=list", note = "the link of the hub, straight to the list" },
    {
      wait = "document.querySelector('button.row') !== null",
      timeout = 20000,
      note = "paired: the rows are there",
    },
    { press = "c", note = "a new task" },
    {
      wait = "document.querySelector('" .. DIALOG .. "') !== null",
      timeout = 5000,
      note = "the form is open",
    },
    {
      expect = "document.querySelector('" .. DIALOG .. "').getAttribute('closedby') === 'none'",
      note = "the browser does not close it by itself: the page decides",
    },
    { press = "Escape", note = "nothing typed" },
    { wait = "document.querySelector('" .. DIALOG .. "') === null", note = "closed at once" },
    { focus = "button.row", note = "the first row has the focus" },
    { press = "c", note = "again, from the row" },
    { wait = "document.querySelector('" .. DIALOG .. "') !== null", timeout = 5000 },
    { fill = TITLE, value = TYPED },
    { press = "Escape", note = "with a title" },
    { wait = ASK, note = "the dialog stays and asks" },
    { shot = "asks" },
    { click = { role = "button", name = "Keep editing" } },
    { wait = "!(" .. ASK .. ")", note = "the question is gone" },
    {
      expect = "[...document.querySelectorAll('"
        .. DIALOG
        .. " input')].some((i) => i.value === '"
        .. TYPED
        .. "')",
      note = "the title is still there",
    },
    { press = "Escape", note = "asked again" },
    { wait = ASK },
    { click = { role = "button", name = "Discard" } },
    { wait = "document.querySelector('" .. DIALOG .. "') === null", note = "closed" },
    {
      expect = "document.activeElement === document.querySelector('button.row')",
      note = "the focus is back on the row it came from",
    },
    {
      expect = "![...document.querySelectorAll('button.row')].some((r) => r.textContent.includes('"
        .. TYPED
        .. "'))",
      note = "no task was made",
    },
  },
}
