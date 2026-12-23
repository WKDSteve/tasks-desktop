-- The view Worktime in the page, against a hub with the synthetic vault of the run and the real engine (the app
-- `levels-hub` of .testing.lua; tools/sheet-levels-vault.mjs writes two day files of lib.nvim in the year of the run:
-- 5 January 7:30 h of work, 6 January a day of vacation), step by step:
--   testing sheets step worktime --headed
-- The year as a heatmap (the engine's hours of the day, the absence marked), the plan of a day, a click in it that
-- opens the form of a quarter hour, the entry saved and the hours of the day read again. The steps go by the data
-- attributes of the view, not by its words: the page speaks the language of the browser. The same in a DOM is
-- ui/src/views/WorktimeView.dom.test.ts, the real hub with axe ui/e2e/worktime.spec.ts, the page without a hub
-- ui/e2e-web/worktime.spec.ts. Real data, a finger and a screen reader stay in the hand run
-- tasks-desktop/abnahme-runde-kalender-und-arbeitszeit.

--- The day `MM-DD` of the year of the run, as a JS expression.
---@param mmdd string
---@return string
local function day(mmdd)
  return "(new Date().getFullYear() + '-" .. mmdd .. "')"
end

--- The tile of a day of the heatmap, as a JS expression.
---@param mmdd string
---@return string
local function tile(mmdd)
  return "document.querySelector('td[data-day=\"' + " .. day(mmdd) .. " + '\"]')"
end

--- The day `MM-DD` of the year after the run, as a JS expression.
---@param mmdd string
---@return string
local function next_year(mmdd)
  return "((new Date().getFullYear() + 1) + '-" .. mmdd .. "')"
end

--- The day the plan shows (`data-worktime-plan`), as a JS expression.
---@return string
local function plan_day()
  return "document.querySelector('[data-worktime-plan]')?.dataset.worktimePlan"
end

--- Click a control of the plan's navigation by its data attribute, with Shift or without, as a step's expression.
---@param attr string
---@param shift boolean
---@return string
local function nav(attr, shift)
  return "(() => { document.querySelector('[data-worktime-plan-"
    .. attr
    .. "]').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: "
    .. (shift and "true" or "false")
    .. " })); return true; })()"
end

--- The entry `#1` of a day of the plan, as a JS expression (null when it is not drawn).
---@param day_expr string
---@return string
local function entry(day_expr)
  return "document.querySelector('[data-worktime-plan] [data-time-entry=\"lib.nvim/' + "
    .. day_expr
    .. " + '#1\"]')"
end

--- Set a select of the page as a person would, as a step's expression.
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

--- A click (pointer down and up at one place) at a minute of the day in the column of the plan.
---@param minutes integer
---@return string
local function click_at(minutes)
  return "(() => { const col = document.querySelector('[data-worktime-plan] [data-col]'); const r = col.getBoundingClientRect(); "
    .. "const at = { bubbles: true, button: 0, pointerId: 1, clientX: r.left + r.width * 0.8, clientY: r.top + "
    .. minutes
    .. " * 24 / 30 }; col.dispatchEvent(new PointerEvent('pointerdown', at)); col.dispatchEvent(new PointerEvent('pointerup', at)); return true; })()"
end

return {
  id = "tasks.worktime",
  feature = "tasks.worktime",
  task = "tasks-desktop/office-reiter-worktime-monat-woche-jahr-als-heatmap-und",
  title = "tasks-desktop: Worktime (the year as a heatmap of the engine's hours, an absence marked, a click in the plan of a day makes a quarter hour)",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    { open = "${link}&view=worktime", note = "the link of the hub, straight to Worktime" },
    {
      wait = "document.querySelector('[data-worktime-span]') !== null",
      timeout = 20000,
      note = "paired: the bar of Worktime is there (the engine sums calendar entries)",
    },
    { expect = set("[data-worktime-span]", "year"), note = "the year" },
    {
      wait = "document.querySelectorAll('[data-worktime-year] table').length === 12 && " .. tile(
        "01-05"
      ) .. "?.dataset.work === '450'",
      timeout = 15000,
      note = "twelve small months; 5 January has 7:30 h of work, as the engine summed them",
    },
    {
      expect = tile("01-05") .. ".classList.contains('level-4')",
      note = "the day with the most work is the darkest",
    },
    {
      expect = tile("01-06")
        .. ".classList.contains('away') && "
        .. tile("01-06")
        .. ".dataset.work === '0'",
      note = "6 January is marked as a day of absence, without work",
    },
    {
      expect = "(() => { " .. tile("01-05") .. ".click(); return true; })()",
      note = "the plan of 5 January",
    },
    {
      wait = "document.querySelector('[data-worktime-plan] [data-time-entry=\"lib.nvim/' + "
        .. day("01-05")
        .. " + '#1\"]') !== null",
      timeout = 15000,
      note = "its hour grid with the entries of the day",
    },
    {
      expect = click_at(12 * 60 + 35),
      note = "a click at 12:35 on empty time (the gap between the two entries: the engine counts no minute twice)",
    },
    {
      wait = "document.querySelector('[data-time-dialog]')?.open === true && document.querySelector('[data-time-start]').value === '12:30' && document.querySelector('[data-time-end]').value === '12:45'",
      timeout = 10000,
      note = "the form of a new entry for the quarter hour 12:30-12:45",
    },
    { expect = set("[data-time-area]", "lib.nvim"), note = "in the area lib.nvim" },
    {
      expect = "(() => { const i = document.querySelector('[data-time-title]'); i.value = 'Sheet call'; i.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-time-save]').click(); return true; })()",
      note = "a title, saved",
    },
    {
      wait = tile("01-05") .. "?.dataset.work === '465'",
      timeout = 15000,
      note = "the engine wrote the entry: the day has 7:45 h of work now",
    },
    -- paging in the plan: a day (‹ ›), the span of the year with Shift or with ‹‹ ››, and back to today
    { expect = nav("next", false), note = "› : the plan goes to the next day" },
    {
      wait = plan_day() .. " === " .. day("01-06") .. " && " .. entry(day("01-05")) .. " === null",
      timeout = 10000,
      note = "6 January is shown, and the entry of 5 January is gone from the grid",
    },
    { expect = nav("prev", false), note = "‹ : the day before" },
    {
      wait = plan_day() .. " === " .. day("01-05") .. " && " .. entry(day("01-05")) .. " !== null",
      timeout = 10000,
      note = "5 January again, its entry is back",
    },
    { expect = nav("next", true), note = "Shift+click on › steps by the span above (the year)" },
    {
      wait = plan_day()
        .. " === "
        .. next_year("01-05")
        .. " && document.querySelector('td[data-day=\"' + "
        .. next_year("01-05")
        .. " + '\"]') !== null",
      timeout = 10000,
      note = "5 January of the next year; the tiles above went to that year, the plan stays open",
    },
    { expect = nav("prev", true), note = "Shift+click on ‹ : back by a year" },
    {
      wait = plan_day() .. " === " .. day("01-05") .. " && " .. tile("01-05") .. " !== null",
      timeout = 10000,
      note = "5 January of the year of the run, its tiles above",
    },
    { expect = nav("on", false), note = "›› : the span of the year on" },
    {
      wait = plan_day()
        .. " === "
        .. next_year("01-05")
        .. " && document.querySelector('[data-worktime-plan]') !== null",
      timeout = 10000,
      note = "the next year, the plan open",
    },
    { expect = nav("back", false), note = "‹‹ : the span back" },
    {
      wait = plan_day() .. " === " .. day("01-05"),
      timeout = 10000,
      note = "5 January of the year of the run",
    },
    { expect = nav("today", false), note = "the button for today" },
    {
      wait = plan_day()
        .. " === (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()",
      timeout = 10000,
      note = "the plan shows today",
    },
  },
}
