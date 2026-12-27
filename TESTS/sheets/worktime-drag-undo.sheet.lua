-- The plan of a day in Worktime on its quarter-hour grid, against a hub with the synthetic vault of the run and the real
-- engine (the app `levels-hub` of .testing.lua; 5 January has 09:00-12:30 and 13:00-17:00 of work), step by step:
--   testing sheets step worktime-drag-undo --headed
-- An entry is moved and pulled longer with the pointer and moved with the keys, and each write is taken back with Undo.
-- The pointer is a synthetic one (the events the grid listens to); a real mouse, the feel of it and real days stay in
-- the hand run tasks-desktop/abnahme-runde-kalender-und-arbeitszeit, so does a screen reader.

local DAY = "(new Date().getFullYear() + '-01-05')"

--- The block of the entry `#n` in the plan, as a JS expression.
---@param n integer
---@return string
local function entry(n)
  return "document.querySelector('[data-worktime-plan] .entry[data-time-entry=\"lib.nvim/' + "
    .. DAY
    .. " + '#"
    .. n
    .. "\"]')"
end

--- The entry `#n` is drawn from `from` to `to`, as a JS expression.
---@param n integer
---@param from string
---@param to string
---@return string
local function spans(n, from, to)
  return "(() => { const t = "
    .. entry(n)
    .. "?.querySelector('[data-span]')?.textContent ?? ''; return t.includes('"
    .. from
    .. "') && t.includes('"
    .. to
    .. "'); })()"
end

--- Pull `target` (a JS expression) down by `minutes` with a pointer: down, moves, up. 24 px are half an hour.
---@param target string
---@param minutes integer
---@return string
local function drag(target, minutes)
  return "(() => { const el = "
    .. target
    .. "; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2; "
    .. "const y = r.top + Math.min(8, r.height / 2); const to = y + "
    .. minutes
    .. " * 24 / 30; const at = (cy) => ({ bubbles: true, button: 0, pointerId: 1, clientX: x, clientY: cy }); "
    .. "el.dispatchEvent(new PointerEvent('pointerdown', at(y))); "
    .. "el.dispatchEvent(new PointerEvent('pointermove', at((y + to) / 2))); "
    .. "el.dispatchEvent(new PointerEvent('pointermove', at(to))); "
    .. "el.dispatchEvent(new PointerEvent('pointerup', at(to))); return true; })()"
end

--- The Undo button of the message at the bottom, as a JS expression (undefined when there is none).
local UNDO =
  "[...document.querySelectorAll('.toast-place button')].find((b) => /Undo|Rückgängig/.test(b.textContent))"

local PRESS_UNDO = "(() => { " .. UNDO .. ".click(); return true; })()"

return {
  id = "tasks.worktime-drag-undo",
  feature = "tasks.worktime",
  task = "tasks-desktop/abnahme-runde-kalender-und-arbeitszeit",
  title = "tasks-desktop: Worktime (an entry of the day plan moved and pulled longer with the pointer and moved with the keys, each taken back with Undo)",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    { open = "${link}&view=worktime", note = "the link of the hub, straight to Worktime" },
    {
      wait = "document.querySelector('[data-worktime-span]') !== null",
      timeout = 20000,
      note = "paired: the bar of Worktime is there",
    },
    {
      expect = "(() => { const s = document.querySelector('[data-worktime-span]'); s.value = 'year'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()",
      note = "the year",
    },
    {
      wait = "document.querySelector('td[data-day=\"' + "
        .. DAY
        .. " + '\"]')?.dataset.work === '450'",
      timeout = 15000,
      note = "5 January has 7:30 h of work",
    },
    {
      expect = "(() => { document.querySelector('td[data-day=\"' + "
        .. DAY
        .. " + '\"]').click(); return true; })()",
      note = "the plan of 5 January",
    },
    {
      wait = spans(1, "09:00", "12:30") .. " && " .. spans(2, "13:00", "17:00"),
      timeout = 15000,
      note = "its two entries on the grid",
    },

    { expect = drag(entry(1), 30), note = "the first entry pulled half an hour down" },
    {
      wait = spans(1, "09:30", "13:00") .. " && " .. UNDO .. " !== undefined",
      timeout = 15000,
      note = "moved as a whole, written, and offered to be taken back",
    },
    { expect = PRESS_UNDO, note = "Undo" },
    { wait = spans(1, "09:00", "12:30"), timeout = 15000, note = "back where it was" },

    {
      wait = entry(2) .. "?.querySelector('[data-time-resize]') !== null",
      timeout = 15000,
      note = "the lower edge of the second entry can be taken",
    },
    {
      expect = drag(entry(2) .. ".querySelector('[data-time-resize]')", 30),
      note = "the lower edge pulled half an hour down",
    },
    {
      wait = spans(2, "13:00", "17:30"),
      timeout = 15000,
      note = "longer by half an hour, the beginning stays",
    },
    { wait = UNDO .. " !== undefined", timeout = 15000, note = "offered to be taken back" },
    { expect = PRESS_UNDO, note = "Undo" },
    { wait = spans(2, "13:00", "17:00"), timeout = 15000, note = "the old end again" },

    {
      expect = "(() => { const el = "
        .. entry(2)
        .. "; el.focus(); return document.activeElement === el; })()",
      note = "the focus on the second entry",
    },
    { press = "Shift+ArrowDown", note = "Shift+Down: one step of the grid later" },
    {
      wait = spans(2, "13:15", "17:15"),
      timeout = 15000,
      note = "a quarter of an hour, the step of the grid",
    },
    { wait = UNDO .. " !== undefined", timeout = 15000, note = "offered to be taken back" },
    { expect = PRESS_UNDO, note = "Undo" },
    { wait = spans(2, "13:00", "17:00"), timeout = 15000, note = "back again" },
  },
}
