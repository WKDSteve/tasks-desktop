-- The statistics as a person uses them, against a hub with a vault that has more tags than stacks, several plans and
-- projects, efforts and severities (the app `stats-hub` of .testing.lua, tools/sheet-stats-vault.mjs), step by step:
--   testing sheets step stats-tiles --headed
-- The filter bar folded away and back, a status chosen in it, the cut by tag with its further tags, the way from a
-- stack into the list, a tile hidden and brought back. The steps go by ids, data attributes and classes, not by words:
-- the page speaks the language of the browser. The counting is ui/src/lib/stats.test.ts and statsTiles.test.ts, the
-- page in a DOM ui/src/views/StatsView.dom.test.ts, the real hub with axe ui/e2e/stats.spec.ts. Whether ten colours
-- can be told apart on a real vault, and the crosses under a finger, stay in the hand run
-- tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local FOLD = ".stats .filter .fold"
local BAR = "document.querySelector('#stats-filter-body')"
-- The first choice of the bar is the status (status, who; the areas are in the side bar); its boxes come in the order of `STATUSES`.
local STATUS = "document.querySelectorAll('#stats-filter-body .filters .multi')[0]"
local TILE = '[data-tile="d:status"]'
local HIDDEN = "document.querySelector('[data-testid=tiles-hidden]')"

--- The filter the address carries, as JSON text ('' when there is none).
local ADDRESS = "(() => { const part = location.hash.slice(1).split('&').find((p) => p.startsWith('filter='));"
  .. " return part === undefined ? '' : JSON.stringify(JSON.parse(decodeURIComponent(part.slice(7)))); })()"

--- The number an entry of the legend says, as an expression.
---@param bucket string
---@return string
local function legend(bucket)
  return "Number(document.querySelector('.legend .entry[data-bucket=\""
    .. bucket
    .. "\"] .muted')?.textContent)"
end

return {
  id = "tasks.stats-tiles",
  feature = "tasks.stats-tiles",
  task = "tasks-desktop/testblatt-statistik-gegen-hub-mit-beispiel-vault",
  title = "tasks-desktop: the statistics with many tags: the filter bar folded and a status chosen, the cut by tag with the further tags, a stack opened in the list, a tile hidden and brought back",
  engine = "browser",
  app = "stats-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    { open = "${link}&view=stats", note = "the link of the hub, straight to the statistics" },
    {
      wait = BAR .. " !== null && document.querySelector('" .. TILE .. "') !== null",
      timeout = 20000,
      note = "paired: the filter bar is unfolded, the tiles are drawn",
    },
    { shot = "start" },

    -- the bar
    { click = FOLD, note = "the filter bar folded away" },
    {
      wait = BAR .. " === null",
      timeout = 5000,
      note = "the bar is gone, its head stays",
    },
    { click = FOLD, note = "and back" },
    { wait = BAR .. " !== null", timeout = 5000 },
    {
      expect = "(() => { window.sheetTotal = "
        .. legend("open")
        .. "; "
        .. STATUS
        .. ".querySelector('.trigger').click(); return window.sheetTotal > 0; })()",
      note = "the choice of the status opened; how many are open is kept for later",
    },
    { wait = STATUS .. ".querySelector('.popup') !== null", timeout = 5000 },
    { shot = "status-choice" },
    {
      expect = "(() => { "
        .. STATUS
        .. ".querySelectorAll('.popup input[type=checkbox]')[3].click(); return true; })()",
      note = "the status open ticked",
    },
    {
      wait = ADDRESS .. ' === \'{"statuses":["open"]}\'',
      timeout = 5000,
      note = "the address carries the status",
    },
    {
      expect = "(() => { const sum = [...document.querySelectorAll('.chart .total')].reduce((n, el) => n + Number(el.textContent), 0);"
        .. " return sum === window.sheetTotal; })()",
      note = "the bars count the open tasks alone",
    },
    {
      expect = "document.querySelectorAll('" .. TILE .. " .value').length === 1",
      note = "the tile of the status follows: one value",
    },
    { shot = "status-open" },
    { click = "ul.active li:last-child button.linkish", note = "the filter off again" },
    { wait = ADDRESS .. " === ''", timeout = 5000 },

    -- the cut by tag
    { click = ".dims [data-dim=tag]", note = "cut up by tag" },
    {
      wait = "document.querySelector('.legend .entry[data-bucket=other]') !== null",
      timeout = 5000,
      note = "more tags than stacks: the rest is one stack, further",
    },
    {
      expect = "[...document.querySelectorAll('.legend .entry')].filter((el) => !['none', 'other'].includes(el.dataset.bucket)).length === 10",
      note = "ten tags have a stack of their own",
    },
    {
      expect = legend("sheet-tag-01") .. " === 16 && " .. legend("sheet-tag-10") .. " === 7",
      note = "a task counts in each of its tags",
    },
    {
      expect = "document.querySelector('[data-note=multi]') !== null && document.querySelector('[data-note=other]') !== null",
      note = "both notes stand there: counted more than once, only the most frequent named",
    },
    {
      expect = "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
      note = "nothing scrolls sideways",
    },
    { shot = "by-tag" },
    { click = ".dims [data-dim=project]", note = "cut up by project" },
    {
      wait = "document.querySelector('.legend .entry[data-bucket=\"lib.nvim/stats-sheet-house\"]') !== null",
      timeout = 5000,
      note = "the projects of the plans",
    },
    { click = ".dims [data-dim=plan]", note = "cut up by plan, one with a long name" },
    {
      wait = "document.querySelector('.legend .entry[data-bucket=\"lib.nvim/stats-sheet-garden\"]') !== null",
      timeout = 5000,
    },
    {
      expect = "document.documentElement.scrollWidth <= document.documentElement.clientWidth",
      note = "the long name does not push the page aside",
    },
    { shot = "by-plan" },

    -- a tile
    {
      click = TILE .. " .hide",
      note = "the tile of the status hidden with its cross",
    },
    {
      wait = "document.querySelector('" .. TILE .. "') === null && " .. HIDDEN .. " !== null",
      timeout = 5000,
      note = "the tile is gone, the head says how many are hidden",
    },
    { shot = "tile-hidden" },
    { click = ".tiles .pick .trigger", note = "the choice of the tiles" },
    { wait = "document.querySelector('.tiles .pick .popup .reset') !== null", timeout = 5000 },
    { click = ".tiles .pick .popup .reset", note = "the tiles as they came" },
    {
      wait = "document.querySelector('" .. TILE .. "') !== null",
      timeout = 5000,
      note = "the tile is back",
    },

    -- from a stack into the list
    { click = ".dims [data-dim=tag]", note = "by tag again" },
    {
      wait = "document.querySelector('.legend .entry[data-bucket=\"sheet-tag-10\"]') !== null",
      timeout = 5000,
    },
    {
      expect = "(() => { const seg = document.querySelector('.chart .seg[data-bucket=\"sheet-tag-10\"]');"
        .. " window.sheetStack = Number(seg.style.flexGrow); seg.click(); return window.sheetStack > 0; })()",
      note = "the stack of a tag in one area pressed",
    },
    {
      wait = "location.hash.includes('view=list') && document.querySelectorAll('.line.row-host').length === window.sheetStack",
      timeout = 10000,
      note = "the list shows exactly as many tasks as the stack said",
    },
    { shot = "list-of-the-stack" },
  },
  judge = {
    "the ten colours of the tags can be told apart, and further is grey beside them, in light and dark",
    "the long name of a plan wraps in the legend and in the table without breaking the columns",
    "n hidden and the choice of the tiles read as one line above the tiles",
  },
}
