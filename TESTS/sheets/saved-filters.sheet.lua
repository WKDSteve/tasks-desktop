-- Saved filters in the page, against a hub with a vault and the real engine (the app `levels-hub` of .testing.lua),
-- step by step:
--   testing sheets step saved-filters --headed
-- A filter set in the bar of the statistics (a status from the address, search words typed) is saved under a name,
-- everything is switched off, the board is chosen, and the strip of the board loads the saved filter: the address
-- carries the same filter as before, the board stays. Then the filter is deleted in the bar of the statistics.
-- The steps go by the data attributes and classes of the bar, not by its words (the page speaks the language of the
-- browser). The model is ui/src/lib/lists.test.ts, the bar in a DOM ui/src/views/SavedFilters.dom.test.ts, the real hub
-- with axe ui/e2e/app.spec.ts ("a filter saved in the statistics ...").

local NAME = "Sheet saved filter"
local LOAD = "select[data-lists]"

--- The filter the address carries, as JSON text ('' when there is none).
local ADDRESS = "(() => { const part = location.hash.slice(1).split('&').find((p) => p.startsWith('filter='));"
  .. " return part === undefined ? '' : JSON.stringify(JSON.parse(decodeURIComponent(part.slice(7)))); })()"
local MADE = '{"statuses":["open"],"query":"a"}'

--- The search box of the bar set as typed (the page reads the `input` event), as a step's expression.
---@param text string
---@return string
local function search(text)
  return "(() => { const i = document.querySelector('.filters input[type=search]'); i.value = '"
    .. text
    .. "'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()"
end

return {
  id = "tasks.saved-filters",
  feature = "tasks.saved-filters",
  task = "tasks-desktop/filter-speichern-und-laden-benannte-filter-in-jedem-reiter",
  title = "tasks-desktop: a filter saved in the statistics (status and search words) is loaded on the board, the address carries the same filter, and it is deleted again",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    {
      open = "${link}&view=stats&filter=" .. "%7B%22statuses%22%3A%5B%22open%22%5D%7D",
      note = "the link of the hub, straight to the statistics, with the status open in the address",
    },
    {
      wait = "document.querySelector('.filters input[type=search]') !== null && document.querySelector('[data-saved-filters]') !== null",
      timeout = 20000,
      note = "paired: the bar of the statistics shows the saved filters",
    },
    { expect = search("a"), note = "search words typed" },
    {
      wait = ADDRESS .. " === '" .. MADE .. "'",
      timeout = 5000,
      note = "the address carries status and words",
    },
    { click = "details.save-list summary", note = "Save filter ... opened" },
    {
      expect = "(() => { const i = document.querySelector('.save-row input'); i.value = '"
        .. NAME
        .. "'; i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()",
      note = "a name typed",
    },
    { click = ".save-row button", note = "saved" },
    {
      wait = "document.querySelector('" .. LOAD .. "')?.value === 'mine:" .. NAME .. "'",
      timeout = 5000,
      note = "the bar names the saved filter as the one shown",
    },
    { shot = "saved" },
    {
      click = "ul.active li:last-child button.linkish",
      note = "all filters off, the search words with them",
    },
    {
      wait = ADDRESS .. " === ''",
      timeout = 5000,
      note = "nothing on: the address carries no filter",
    },
    { click = "button.mb-trigger[data-for=view]", note = "the menu View" },
    { wait = "document.querySelector('[role=menu][data-menu=view]') !== null", timeout = 5000 },
    {
      click = '[role=menu][data-menu=view] [role=menuitemradio][href*="view=board"]',
      note = "the board chosen",
    },
    {
      wait = "document.querySelector('[data-testid=filter-note-load] " .. LOAD .. "') !== null",
      timeout = 10000,
      note = "the strip of the board offers the saved filter, though nothing is on",
    },
    {
      expect = "(() => { const s = document.querySelector('[data-testid=filter-note-load] "
        .. LOAD
        .. "'); s.value = 'mine:"
        .. NAME
        .. "'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()",
      note = "the saved filter loaded on the board",
    },
    {
      wait = ADDRESS .. " === '" .. MADE .. "' && location.hash.includes('view=board')",
      timeout = 5000,
      note = "the address carries the same filter as when it was saved, and the board stays",
    },
    {
      expect = "document.querySelector('[data-testid=filter-note] "
        .. LOAD
        .. "')?.value === 'mine:"
        .. NAME
        .. "'",
      note = "the strip names the filter and the saved one",
    },
    { shot = "board-loaded" },
    { click = "button.mb-trigger[data-for=check]", note = "the tab Check" },
    { wait = "document.querySelector('[role=menu][data-menu=check]') !== null", timeout = 5000 },
    {
      click = '[role=menu][data-menu=check] [role=menuitemradio][href$="view=stats"]',
      note = "the statistics again",
    },
    {
      wait = "document.querySelector('button.list-delete') !== null",
      timeout = 5000,
      note = "the saved filter is shown",
    },
    { click = "button.list-delete", note = "delete asked" },
    { wait = "document.querySelector('[data-list-delete-yes]') !== null", timeout = 5000 },
    { click = "[data-list-delete-yes]", note = "deleted" },
    {
      wait = "[...document.querySelectorAll('"
        .. LOAD
        .. " option')].every((o) => o.value !== 'mine:"
        .. NAME
        .. "')",
      timeout = 5000,
      note = "the saved filter is gone",
    },
  },
  judge = {
    "Load filter and Save filter ... read as part of the filter bar of the statistics, in light and dark",
    "on the board the choice Load filter sits in the strip above the columns and does not push them aside",
  },
}
