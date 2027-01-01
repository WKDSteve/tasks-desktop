-- The phone page on a real Android phone (device = "android": Chrome on the phone over adb, a tab of the sheet's own,
-- the ports of the app through `adb reverse`; testing.nvim docs/SHEETS.md, "On an Android phone"), against the hub of
-- `phone-hub` of .testing.lua (the page of mobile.lock under /m/, the vault of the contacts sheet with its data classes):
--   testing sheets run --sheet tasks.phone-finish-dialog-live
-- The phone pairs, opens a task from the list and asks to finish it: the confirmation is a native <dialog> shown as a
-- modal. A close request closes it as "cancel" -- on the phone that is the back gesture, here it is Escape, which
-- Chrome treats the same way (the swipe itself goes to the screen, not to the tab, and stays a hand check). Nothing is
-- finished: the task is still shown, and a second ask opens the dialog again, where "Cancel" closes it too.
-- Without a phone (adb devices) the sheet is a skip that says why; it never runs where CI is set. The steps go by the
-- test ids and data attributes of the page, never by its words (the page speaks the language of the phone).

local BAR = '[data-testid="connection"]'
local MENU = '[data-testid="menu"]'
-- the place in the menu; its group (Tasks) is the one that is open
local LIST = '[data-testid="menu-drawer"] [data-nav="list"]'
local DIALOG = '[data-testid="done-preview"]'
-- the button that asks to finish: the last one of the status row (it has no test id of its own)
local FINISH = ".status > button:last-of-type"

---The confirmation is open as a modal (or not).
---@param open boolean
---@return string
local function dialog(open)
  local q = "document.querySelector('" .. DIALOG .. "')"
  if open then
    return q .. "?.open === true && " .. q .. ".matches(':modal')"
  end
  return q .. " === null"
end

return {
  id = "tasks.phone-finish-dialog-live",
  task = "testing.nvim/browser-blaetter-am-echten-android-handy-ueber-adb",
  title = "tasks-desktop: on a real Android phone the confirmation of a finish closes by a close request and finishes nothing",
  engine = "browser",
  device = "android",
  app = "phone-hub",
  sizes = { { cols = 412, rows = 915 } },
  steps = {
    { open = "${link}", note = "the phone page with the code of the hub: it pairs" },
    {
      wait = "document.querySelector('" .. BAR .. "')?.dataset.state === 'live'",
      timeout = 30000,
      note = "paired and connected",
    },
    {
      expect = "matchMedia('(pointer: coarse)').matches",
      note = "a touch screen: the phone, not this machine",
    },
    { click = MENU, note = "the menu of the page" },
    { wait = "document.querySelector('" .. LIST .. "') !== null", timeout = 15000 },
    { click = LIST, note = "the list of tasks" },
    {
      wait = "document.querySelector('[data-testid=\"task-list\"] [data-id]') !== null",
      timeout = 15000,
      note = "it has a task",
    },
    {
      expect = "(window.__sheetTask = document.querySelector('[data-testid=\"task-list\"] [data-id]').dataset.id, true)",
      note = "the first one is the task of this sheet",
    },
    { click = '[data-testid="task-list"] [data-id]', note = "open it" },
    {
      wait = "document.querySelector('[data-testid=\"task-body\"]') !== null",
      timeout = 15000,
      note = "the task with its text",
    },
    { click = FINISH, note = "ask to finish it" },
    { wait = dialog(true), timeout = 15000, note = "the confirmation, a modal dialog" },
    { shot = "confirm" },
    { press = "Escape", note = "a close request, as the back gesture of the phone sends one" },
    { wait = dialog(false), timeout = 5000, note = "closed as cancel" },
    {
      expect = "document.querySelector('[data-testid=\"task-body\"]') !== null"
        .. " && document.querySelector('[data-testid=\"notice\"]') === null",
      note = "the task is still shown, nothing was finished and nothing is said",
    },
    { click = FINISH, note = "asked again" },
    { wait = dialog(true), timeout = 15000 },
    {
      click = DIALOG .. " .actions button:first-of-type",
      note = "Cancel, the first and focused control",
    },
    { wait = dialog(false), timeout = 5000 },
    { click = MENU, note = "the menu of the page" },
    { wait = "document.querySelector('" .. LIST .. "') !== null", timeout = 15000 },
    { click = LIST, note = "back to the list" },
    {
      wait = "[...document.querySelectorAll('[data-testid=\"task-list\"] [data-id]')]"
        .. ".some((e) => e.dataset.id === window.__sheetTask)",
      timeout = 15000,
      note = "the task is still open in the list",
    },
  },
}
