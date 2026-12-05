-- The time travel of the timeline "actual" in the page, against a hub with the synthetic vault of the run and the real
-- engine (the app `levels-hub` of .testing.lua), step by step:
--   testing sheets step time-travel --headed
-- Held at today, Home to the first day of the 120 days, a step forward is a week, the scrubber to a day, Play and Hold,
-- End back to today. The steps go by the data attributes of the player, not by its words: the page speaks the language
-- of the browser. The same in a DOM is ui/src/views/TimeTravel.dom.test.ts, the real hub with axe
-- ui/e2e/time-travel.spec.ts; how smoothly it plays over a big vault the perf sheets measure (perf-small, perf-large).
-- The impression of speed and motion stays in the hand run tasks-desktop/handlauf-zeitreise-spieler-und-meilenstein-animation-im.

-- Today in the page and the day `n` days from it, as the player names them (YYYY-MM-DD).
local DAY =
  "((n) => { const d = new Date(); const t = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) + n * 86400000; return new Date(t).toISOString().slice(0, 10); })"

--- The player shows the day `n` days from today.
---@param n integer
---@return string
local function at(n)
  return "document.querySelector('[data-timetravel-date]')?.dataset.timetravelDate === "
    .. DAY
    .. "("
    .. n
    .. ")"
end

--- A key on the player, as a person presses it with the focus inside: true when the player took it (the page then
--- does nothing else with it).
---@param key string
---@return string
local function press(key)
  return "!document.querySelector('[data-timetravel]').dispatchEvent(new KeyboardEvent('keydown', { key: '"
    .. key
    .. "', bubbles: true, cancelable: true }))"
end

local PRESSED = "document.querySelector('[data-timetravel-play]').getAttribute('data-playing')"

return {
  id = "tasks.time-travel",
  feature = "tasks.time-travel",
  task = "tasks-desktop/zeitreise-spieler-in-der-zeitleiste-play-halten-tempo",
  title = "tasks-desktop: the time travel of the timeline actual (held at today, Home, a step, the scrubber, Play and Hold, End)",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    { open = "${link}&view=timeline", note = "the link of the hub, straight to the timeline" },
    {
      wait = "document.querySelector('[data-timeline-mode]') !== null",
      timeout = 20000,
      note = "paired: the bar of the timeline is there",
    },
    {
      expect = "(() => { const el = document.querySelector('[data-timeline-mode]'); el.value = 'actual'; el.dispatchEvent(new Event('change', { bubbles: true })); return el.value === 'actual'; })()",
      note = "the mode actual",
    },
    {
      wait = at(0),
      timeout = 15000,
      note = "the player is there and held at today (the series read once from the engine)",
    },
    { expect = PRESSED .. " === 'false'", note = "nothing plays on its own" },
    { expect = press("Home"), note = "Home" },
    { wait = at(-119), timeout = 5000, note = "the first day of the 120 days" },
    { click = "[data-timetravel-forward]", note = "a step forward" },
    { wait = at(-112), timeout = 5000, note = "a week later (the window is a week)" },
    {
      expect = "(() => { const el = document.querySelector('[data-timetravel-scrubber]'); el.value = '30'; el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()",
      note = "the scrubber to the 30th day",
    },
    { wait = at(-89), timeout = 5000, note = "the head stands on that day" },
    { click = "[data-timetravel-play]", note = "Play" },
    { wait = PRESSED .. " === 'true'", timeout = 5000, note = "it plays" },
    { click = "[data-timetravel-play]", note = "Hold" },
    { wait = PRESSED .. " === 'false'", timeout = 5000, note = "it holds where it was" },
    { expect = press("End"), note = "End" },
    { wait = at(0), timeout = 5000, note = "back at today" },
  },
}
