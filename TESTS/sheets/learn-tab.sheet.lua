-- The area Learning of the rail in the page, against a hub with a vault and the real engine (the app `levels-hub` of
-- .testing.lua), step by step:
--   testing sheets step learn-tab --headed
-- The steps go by the ids of the areas and the addresses of the tabs, not by their words: the page speaks the language
-- of the browser. Which views the area offers is ui/src/lib/learnViews.ts and shellAreas.ts (unit tests beside them); the
-- whole page in a DOM is ui/src/AppAreas.dom.test.ts, the real hub with axe ui/e2e/learn-tab.spec.ts. A screen reader,
-- the eye on both themes and the installed window stay in the hand run
-- tasks-desktop/abnahme-reiter-lernplaene-und-ansichten-von-hand.

local AREA = "[data-rail=learning]"
local MORE = "[data-pop=more-views]"
-- The views of the area (shellAreas.ts); which of them it offers is the engine's (its capabilities) and the switch of
-- gamification. Those of ALWAYS need no capability of their own.
local AREA_VIEWS =
  "['learn','learnnext','learncards','paths','pathmap','competences','learnstats','learntime','badges','evidence','learnnotes']"

--- The ids of the views the links of `selector` lead to, in their order.
---@param selector string
---@return string
local function ids_of(selector)
  return "[...document.querySelectorAll('"
    .. selector
    .. "')].map((a) => new URLSearchParams((a.getAttribute('href') ?? '').replace(/^[^#]*#/, '')).get('view'))"
end
local TABS = ids_of("[role=tablist] [role=tab]")

return {
  id = "tasks.learn-tab",
  feature = "tasks.learn-tab",
  task = "tasks-desktop/menue-ansichten-kategorie-lernplaene-mit-untereintraegen",
  title = "tasks-desktop: the area Learning of the rail (its place, its tabs, the rare views behind More)",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    { open = "${link}&view=paths", note = "the link of the hub, straight to the learning paths" },
    {
      wait = "document.querySelector('" .. AREA .. "') !== null",
      timeout = 20000,
      note = "paired: the area is in the rail (the engine has the learning paths)",
    },
    {
      expect = "[...document.querySelectorAll('[data-rail]')].map((a) => a.dataset.rail).join(',')"
        .. " === 'tasks,plan,review,office,lists,documents,learning'",
      note = "its place: the last of the areas",
    },
    {
      expect = "[...document.querySelectorAll('[data-rail][aria-current=page]')].map((a) => a.dataset.rail).join(',') === 'learning'",
      note = "the link #view=paths marks the area, and no other",
    },
    {
      expect = "(() => { const ids = "
        .. TABS
        .. "; return ['learn','paths','pathmap'].every((v) => ids.includes(v)) && ids.every((v) => "
        .. AREA_VIEWS
        .. ".includes(v)); })()",
      note = "the tabs the engine of the run allows: those without a capability of their own, none of another area",
    },
    {
      expect = "document.querySelector('[role=tab][aria-selected=true]')?.getAttribute('href').endsWith('view=paths') === true",
      note = "the learning paths, the tab chosen",
    },
    { shot = "tabs" },
    { click = MORE .. " > button", note = "the rare views" },
    { wait = "document.querySelector('" .. MORE .. " a') !== null", timeout = 5000 },
    {
      expect = ids_of(MORE .. " a") .. ".includes('learnstats')",
      note = "the statistics of the learning plans are among them",
    },
    { shot = "more-open" },
    { click = MORE .. ' a[href*="view=learnstats"]', note = "the statistics chosen" },
    {
      wait = TABS .. ".at(-1) === 'learnstats' && location.hash.includes('view=learnstats')",
      timeout = 5000,
      note = "shown, they stand as the last tab",
    },
    { click = "[data-rail=tasks]", note = "the area Tasks" },
    {
      wait = "document.querySelector('[role=tab][href*=\"view=list\"]') !== null",
      timeout = 5000,
      note = "its tabs",
    },
    {
      expect = "!" .. TABS .. ".some((v) => " .. AREA_VIEWS .. ".includes(v))",
      note = "none of the learning views is among the tasks",
    },
  },
  judge = {
    "the area shown is told from the others by more than its colour, folded to the icons too",
    "the tabs and the button for the rare views read as one row, in light and dark",
  },
}
