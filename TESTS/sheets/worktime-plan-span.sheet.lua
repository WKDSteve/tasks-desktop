-- The plan of Worktime as a week and a month (Stefan's wish of 2026-12-18), in the page, against a hub with the
-- synthetic vault of the run and the real engine (the app `levels-hub` of .testing.lua; tools/sheet-levels-vault.mjs
-- writes two day files of lib.nvim in the year of the run: 5 January 7:30 h of work, 6 January a day of vacation), step
-- by step:
--   testing sheets step worktime-plan-span --headed
-- The plan of 5 January switched to its week (seven columns, the entry in the column of 5 January), then to its month (a
-- cell per day of January, the entry of the 5th and the absence of the 6th listed), a step back to December with the
-- year above going along, and a day of the month that opens its day plan. The steps go by the data attributes of the
-- view, not by its words: the page speaks the language of the browser. The same in a DOM is
-- ui/src/views/WorktimeView.dom.test.ts, the page without a hub with axe light and dark
-- ui/e2e-web/worktime-plan-span.spec.ts.

--- The day `MM-DD` of the year of the run, as a JS expression.
---@param mmdd string
---@return string
local function day(mmdd)
  return "(new Date().getFullYear() + '-" .. mmdd .. "')"
end

--- The element of the page `attr` names for a day `MM-DD`, as a JS expression.
---@param attr string
---@param mmdd string
---@return string
local function at(attr, mmdd)
  return "document.querySelector('[" .. attr .. "=\"' + " .. day(mmdd) .. " + '\"]')"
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

--- Choose what the plan shows (a radio of the plan), as a step's expression.
---@param span string
---@return string
local function plan_span(span)
  return "(() => { const r = document.querySelector('[data-worktime-plan-span-choice=\""
    .. span
    .. "\"]'); r.checked = true; r.dispatchEvent(new Event('change', { bubbles: true })); return true; })()"
end

--- The plan shows `span` around the day `MM-DD`, as a JS expression.
---@param span string
---@param mmdd string
---@return string
local function plan_is(span, mmdd)
  return "document.querySelector('[data-worktime-plan]')?.dataset.worktimePlanSpan === '"
    .. span
    .. "' && document.querySelector('[data-worktime-plan]')?.dataset.worktimePlan === "
    .. day(mmdd)
end

return {
  id = "tasks.worktime-plan-span",
  feature = "tasks.worktime",
  task = "tasks-desktop/arbeitszeitkalender-tagesplan-auf-wochen-und-monatsplan",
  title = "tasks-desktop: Worktime (the plan of a day switched to its week and its month, a day of the month opens its day plan)",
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
      wait = at("data-day", "01-05") .. "?.dataset.work === '450'",
      timeout = 15000,
      note = "5 January has 7:30 h of work, as the engine summed them",
    },
    {
      expect = "(() => { " .. at("data-day", "01-05") .. ".click(); return true; })()",
      note = "the plan of 5 January",
    },
    { wait = plan_is("day", "01-05"), timeout = 15000, note = "a day plan" },
    { expect = plan_span("week"), note = "the plan as a week" },
    {
      wait = "document.querySelectorAll('[data-worktime-plan] [data-col]').length === 7 && document.querySelector('[data-worktime-plan] [data-col=\"' + "
        .. day("01-05")
        .. " + '\"] [data-time-entry=\"lib.nvim/' + "
        .. day("01-05")
        .. " + '#1\"]') !== null",
      timeout = 15000,
      note = "seven columns, the entry of 5 January in its column",
    },
    { expect = plan_span("month"), note = "the plan as a month" },
    {
      wait = "document.querySelectorAll('[data-worktime-month] [data-month-cell]').length === 31 && "
        .. at("data-month-cell", "01-05")
        .. "?.querySelector('[data-time-entry]') !== null && "
        .. at("data-month-cell", "01-06")
        .. "?.querySelector('[data-time-entry]') !== null",
      timeout = 15000,
      note = "31 cells of January, the work of the 5th and the vacation of the 6th listed",
    },
    {
      expect = "(() => { document.querySelector('[data-worktime-plan-prev]').click(); return true; })()",
      note = "a month back",
    },
    {
      wait = "document.querySelector('[data-worktime-plan]')?.dataset.worktimePlanSpan === 'month' && document.querySelector('[data-worktime-plan]')?.dataset.worktimePlan === (new Date().getFullYear() - 1) + '-12-05' && document.querySelectorAll('[data-worktime-month] [data-month-cell]').length === 31",
      timeout = 15000,
      note = "December of the year before, still a month",
    },
    {
      expect = "document.querySelector('[data-worktime-heading]').textContent.trim() === String(new Date().getFullYear() - 1)",
      note = "the year above went along",
    },
    {
      expect = "(() => { document.querySelector('[data-worktime-plan-next]').click(); return true; })()",
      note = "and on to January again",
    },
    {
      wait = at("data-month-day", "01-06") .. " !== null",
      timeout = 15000,
      note = "the days of January",
    },
    {
      expect = "(() => { " .. at("data-month-day", "01-06") .. ".click(); return true; })()",
      note = "6 January in the month",
    },
    { wait = plan_is("day", "01-06"), timeout = 15000, note = "opens its day plan" },
  },
}
