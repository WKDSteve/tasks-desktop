-- The task calendar and the timeline "actual" in the page, against a hub with the synthetic vault of the run and the
-- real engine (the app `levels-hub` of .testing.lua; the fixture has three finished tasks around the turn of 2025/26,
-- all made on 2026-01-01), step by step:
--   testing sheets step task-calendar --headed
-- A range of one's own by the day finished, the same by the day made, the year as a density, then the timeline in the
-- mode actual. The steps go by the data attributes of the views, not by their words: the page speaks the language of
-- the browser. The same in a DOM is ui/src/views/TaskCalendarView.dom.test.ts and TimelineActual.dom.test.ts, the
-- real hub with axe ui/e2e/task-calendar.spec.ts. A finger, a screen reader and the real vault stay in the hand run.

--- Set a field of the view (a select or a date input) as a person would, as a step's expression.
---@param selector string
---@param value string
---@return string
local function set(selector, value)
  return "(() => { const el = document.querySelector('"
    .. selector
    .. "'); el.value = '"
    .. value
    .. "'; el.dispatchEvent(new Event('change', { bubbles: true })); return el.value === '"
    .. value
    .. "'; })()"
end

--- The ids on the list of a day of the agenda, apart by `|`.
---@param day string
---@return string
local function listed(day)
  return "[...document.querySelectorAll('[data-daylist=\""
    .. day
    .. "\"] [data-task]')].map((b) => b.dataset.task).sort().join('|')"
end

return {
  id = "tasks.task-calendar",
  feature = "tasks.task-calendar",
  task = "tasks-desktop/neue-ansicht-tasks-kalender-alle-tasks-nach-waehlbarem-datum",
  title = "tasks-desktop: the task calendar (finished and open tasks by the date chosen, a range of one's own, the year) and the timeline actual",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    {
      open = "${link}&view=taskcalendar",
      note = "the link of the hub, straight to the task calendar",
    },
    {
      wait = "document.querySelector('[data-taskcal-field]') !== null",
      timeout = 20000,
      note = "paired: the bar of the task calendar is there",
    },
    { expect = set("[data-taskcal-field]", "done"), note = "by the day finished" },
    { expect = set("[data-taskcal-span]", "range"), note = "a range of one's own" },
    {
      expect = set("[data-taskcal-from]", "2025-12-29"),
      note = "from the Monday before the turn of the year",
    },
    { expect = set("[data-taskcal-to]", "2026-01-04"), note = "to the Sunday after" },
    {
      wait = listed("2026-01-02") .. " === 'cascade.nvim/no-effort|lib.nvim/old-done'",
      timeout = 15000,
      note = "the two finished on 2 January stand on that day (read from the engine's Backlog)",
    },
    {
      expect = listed("2025-12-30") .. " === 'lib.nvim/shipped-bug'",
      note = "and the one finished on 30 December on its day",
    },
    { expect = set("[data-taskcal-field]", "created"), note = "by the day made" },
    {
      wait = listed("2026-01-01")
        .. ".split('|').filter((id) => ['cascade.nvim/no-effort', 'lib.nvim/old-done', 'lib.nvim/shipped-bug'].includes(id)).length === 3",
      timeout = 15000,
      note = "all three were made on 1 January",
    },
    { expect = set("[data-taskcal-span]", "year"), note = "the year as a density" },
    {
      wait = "document.querySelectorAll('[data-taskcal-year] table').length === 12",
      timeout = 10000,
      note = "twelve small months, a number on each day that has tasks",
    },
    {
      expect = "(() => { location.hash = '#view=timeline'; return true; })()",
      note = "the timeline, by its link in the same page (the pairing link holds once)",
    },
    {
      wait = "document.querySelector('[data-timeline-mode]') !== null",
      timeout = 20000,
      note = "its bar is there",
    },
    { expect = set("[data-timeline-mode]", "actual"), note = "the mode actual" },
    {
      wait = "document.querySelector('[data-actual=\"lib.nvim/old-done\"]') !== null && document.querySelector('[data-actual-days=\"lib.nvim/old-done\"]') !== null",
      timeout = 15000,
      note = "a finished task of the last year is a bar from made to finished with its days",
    },
    {
      expect = "document.querySelectorAll('[data-timeline-actual] [draggable=\"true\"]').length === 0",
      note = "nothing in the mode actual can be dragged",
    },
  },
}
