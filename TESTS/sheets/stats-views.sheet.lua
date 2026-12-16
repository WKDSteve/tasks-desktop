-- The views of the statistics in the tab Check of the menu bar, in the page, against a hub with a vault and the real
-- engine (the app `levels-hub` of .testing.lua), step by step:
--   testing sheets step stats-views --headed
-- The steps go by the ids of the menus, the addresses of the items and the cards, not by their words: the page speaks
-- the language of the browser. Which views the tab offers is ui/src/lib/viewTabMenu.ts and statsViews.ts
-- (statsViews.test.ts); the whole page in a DOM is ui/src/AppStatsViews.dom.test.ts, the real hub with axe
-- ui/e2e/view-menu.spec.ts. The eye on the section in both themes and in the installed window stays in the hand run
-- tasks-desktop/projekt-baum-und-reiter-planen-review-im-echten-fenster.

local TRIGGER = "button.mb-trigger[data-for=check]"
local POPUP = "[role=menu][data-menu=check]"
local CARDS =
  "[...document.querySelectorAll('.stats [data-card]')].map((el) => el.dataset.card).join(',')"
-- The ids of the views the tab offers, in the order of the menu.
local IDS = "[...document.querySelectorAll('"
  .. POPUP
  .. " [role=menuitemradio]')].map((a) => new URLSearchParams((a.getAttribute('href') ?? '').replace(/^[^#]*#/, '')).get('view'))"

return {
  id = "tasks.stats-views",
  feature = "tasks.stats-views",
  task = "tasks-desktop/reiter-auswertung-mit-mehreren-statistik-ansichten",
  title = "tasks-desktop: the views of the statistics in the tab Check (overview, areas, history, figures), each with its cards",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    {
      open = "${link}&view=statsareas",
      note = "the link of the hub, straight to the areas of the statistics",
    },
    {
      wait = "document.querySelectorAll('.stats [data-card]').length > 0",
      timeout = 20000,
      note = "paired: the statistics are drawn",
    },
    {
      -- the card sums needs the engine's capability list_query, which the pin of engine.lock has (ae13531) and the page
      -- does not show (app.capabilities comes with the hello of the token): an engine without it is no engine of a run
      -- the sums come with an answer of their own (list_groups), after the first card: wait for them
      wait = CARDS .. " === 'chart,table,sums'",
      timeout = 5000,
      note = "the areas: the bars, their table and the engine's sums per area (statsViews.ts), nothing else",
    },
    {
      expect = "document.querySelector('" .. TRIGGER .. " .mb-current') !== null",
      note = "the tab Check carries the dot of the view shown",
    },
    { shot = "areas" },
    { click = TRIGGER, note = "the tab opened" },
    { wait = "document.querySelector('" .. POPUP .. "') !== null", timeout = 5000 },
    {
      expect = "(() => { const ids = "
        .. IDS
        .. "; const stats = ids.filter((v) => v.startsWith('stats'));"
        .. " return ids[0] === 'abnahme'"
        .. " && ['stats', 'statsareas', 'statsfigures'].every((v) => stats.includes(v))"
        .. " && stats.join(',') === ['stats', 'statsareas', 'statshistory', 'statsfigures'].filter((v) => stats.includes(v)).join(',')"
        .. " && (ids.indexOf('done') === -1 || ids.indexOf('done') > ids.indexOf('statsfigures')); })()",
      note = "the acceptance first, then the views of the statistics in their order (the history where the engine keeps"
        .. " the series), the finished tasks after them",
    },
    {
      expect = "document.querySelectorAll('" .. POPUP .. " [role=group]').length >= 1",
      note = "the statistics stand in a section with a heading",
    },
    {
      expect = "document.querySelector('"
        .. POPUP
        .. ' [role=menuitemradio][href*="view=statsareas"]\')'
        .. "?.getAttribute('aria-checked') === 'true'",
      note = "the areas, checked",
    },
    { shot = "tab-open" },
    {
      click = POPUP .. ' [role=menuitemradio][href*="view=statsfigures"]',
      note = "the figures chosen",
    },
    { wait = CARDS .. " === 'figures'", timeout = 5000, note = "the figures alone" },
    { shot = "figures" },
    { click = TRIGGER, note = "the tab opened again" },
    { wait = "document.querySelector('" .. POPUP .. "') !== null", timeout = 5000 },
    { click = POPUP .. ' [role=menuitemradio][href$="view=stats"]', note = "the overview chosen" },
    {
      wait = "['chart', 'figures', 'table'].every((c) => document.querySelector(`.stats [data-card=\"${c}\"]`) !== null)",
      timeout = 5000,
      note = "the overview has every card, as the statistics had before (the history where the engine keeps the series)",
    },
    { shot = "overview" },
  },
  judge = {
    "the heading Statistics in the tab Check reads as a section between the acceptance and the finished tasks",
    "the heading of the page names the family and the view (Statistics: Areas) and the tab says the same",
    "each view shows only its cards, the filter bar on top stays the same between them",
  },
}
