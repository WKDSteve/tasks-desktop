-- What the view of the learning paths draws of a point beyond its mark, in the page against a hub with a vault and the
-- real engine (the app `levels-hub` of .testing.lua: the path `marks-sheet` of tools/sheet-levels-vault.mjs), step by
-- step:
--   testing sheets step path-marks --headed
-- An optional group of books (capability `optional_points`): its first point says so once, the group is muted and its
-- figures stand apart from the progress. A reading point with five links: the row shows its text, the links stand as
-- chips folded under their count, the web ones open in a new tab and the pages of a file beside the vault are only
-- named. An exercise that needs a result (capability `path_needs_result`, or the note where the engine is older): its
-- mark opens the task float instead of ticking it, a plain point beside it is ticked. What a file holds is read through
-- the hub (`/api/tasks/path`, with the session of the page), which reads it with the engine.
-- The DOM tests PathsViewOptional, PathsViewLinks and PathsViewExercise check the same against a hub in memory; what
-- only eyes judge (the muted group and the chips in both themes, a real path with many reading points) stays in the
-- hand run tasks-desktop/abnahme-optionale-teilbaeume-link-chips-und-uebungen-eines.

local PATH = "lib.nvim/marks-sheet"

-- The session the page holds, as the client sends it.
local AUTH =
  "headers: { Authorization: 'Bearer ' + sessionStorage.getItem('tasks-desktop.session') }"

-- The body of the path has a line that holds `part`.
local function line_with(part)
  return "(async () => { const r = await fetch('/api/tasks/path?id="
    .. PATH
    .. "', { cache: 'no-store', credentials: 'omit', "
    .. AUTH
    .. " }); if (!r.ok) return false; const d = await r.json(); return d.body.split('\\n').some((l) => l.includes('"
    .. part
    .. "')); })()"
end

local function point(key)
  return 'li[data-point="' .. key .. '"]'
end

-- The number of elements `selector` finds is `n`.
local function count(selector, n)
  return "document.querySelectorAll('" .. selector .. "').length === " .. n
end

local FLOAT = "dialog[data-exercise][open]"

return {
  id = "tasks.path-marks",
  feature = "tasks.path-marks",
  task = "tasks-desktop/abnahme-optionale-teilbaeume-link-chips-und-uebungen-eines",
  title = "tasks-desktop: an optional group of a learning path, a reading point with many links as chips, an exercise that needs a result",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    {
      open = "${link}&view=paths",
      note = "the link of the hub, straight to the view of the learning paths",
    },
    {
      wait = "document.querySelector('button[data-path=\"" .. PATH .. "\"]') !== null",
      timeout = 20000,
      note = "paired, the path of the run is listed",
    },
    { click = 'button[data-path="' .. PATH .. '"]' },
    {
      wait = "document.querySelector('" .. point("reading") .. "') !== null",
      timeout = 20000,
      note = "the tree of the path is drawn",
    },

    -- the optional group
    {
      expect = count(point("books") .. " [data-optional-point]", 1)
        .. " && document.querySelectorAll('[data-optional-point]').length === 2"
        .. " && "
        .. count(point("extras") .. " [data-optional-point]", 1)
        .. " && document.querySelector('[data-optional-point]').type === 'button'"
        .. " && !document.querySelector('[data-optional-point]').hasAttribute('title')"
        .. " && document.querySelector('[data-optional-point]').dataset.hint.length > 0",
      note = "the first point of each optional group says so, and no other point does; what optional means is a hint"
        .. " the badge shows on focus too, no hover-only title",
    },
    {
      expect = "document.querySelector('"
        .. point("books")
        .. "').classList.contains('optional')"
        .. " && document.querySelector('"
        .. point("reading")
        .. "').classList.contains('optional')"
        .. " && !document.querySelector('"
        .. point("plain")
        .. "').classList.contains('optional')",
      note = "the whole group is muted, the points of the path are not",
    },
    {
      expect = "document.querySelector('[data-optional]') !== null"
        .. " && /0\\/2/.test(document.querySelector('[data-optional]').textContent)",
      note = "the figures of the optional points stand in a line of their own: none of two learned",
    },
    {
      expect = "(() => { const row = document.querySelector('"
        .. point("chapter")
        .. "'); const c = row.querySelector('.count:not([data-optional-count])'); const o ="
        .. " row.querySelector('[data-optional-count]'); return c !== null && /^2\\D.*\\D0\\D*$/.test(c.textContent.trim())"
        .. " && o !== null && /0\\/1/.test(o.textContent); })()",
      note = "a parent with an optional group below it counts its two learned points and none open, as its state;"
        .. " the open optional point stands apart beside it (capability optional_node_progress)",
    },

    -- the reading point with five links
    {
      expect = "document.querySelector('"
        .. point("reading")
        .. ' [data-point-links="5"] details:not([open])\') !== null',
      note = "five links are more than four: folded under their count",
    },
    {
      expect = "!document.querySelector('"
        .. point("reading")
        .. " .row .label').textContent.includes('](')",
      note = "the row shows the text of the label, no markdown of a link",
    },
    {
      click = point("reading") .. " [data-point-links] summary",
      note = "unfolded (the menu of the point is a details too)",
    },
    {
      wait = count(point("reading") .. " [data-point-links] details[open] .chip", 5),
      note = "five chips",
    },
    {
      expect = count(
        point("reading")
          .. ' a.chip[target="_blank"][rel~="noopener"][href^="https://example.org/"]',
        2
      )
        .. " && "
        .. count(point("reading") .. " button.chip.local", 3)
        .. " && document.querySelector('"
        .. point("reading")
        .. " button.chip.local').dataset.target.includes('book.pdf#page=10')",
      note = "the web links open in a new tab, the pages of the book are only named",
    },
    {
      expect = "(() => { const c = document.querySelector('"
        .. point("reading")
        .. " button.chip.local');"
        .. " return c.type === 'button' && !c.hasAttribute('title') && c.dataset.hint.includes('book.pdf')"
        .. " && c.dataset.hint.includes('10') && c.getAttribute('aria-label').endsWith(', ' + c.dataset.hint)"
        .. " && !c.hasAttribute('aria-describedby'); })()",
      note = "a page of the book is named without hover: the chip is a button that shows the file and the page in its"
        .. " hint, and they are part of its name, heard once",
    },

    -- the exercise and the plain point
    { click = point("exercise") .. " button.mark", note = "the mark of the exercise" },
    {
      wait = "document.querySelector('" .. FLOAT .. "') !== null",
      timeout = 10000,
      note = "it opens the task float: the exercise is learned with a result",
    },
    {
      expect = line_with("- [ ] Exercise point"),
      note = "and nothing is written: the point is still open in the file",
    },
    { shot = "exercise-float" },
    { press = "Escape", note = "closed" },
    {
      wait = "document.querySelector('" .. FLOAT .. "') === null",
      note = "the float is gone",
    },
    { click = point("plain") .. " button.mark", note = "the mark of the plain point" },
    {
      wait = line_with("- [x] Plain point"),
      timeout = 15000,
      note = "is ticked: the file has it learned",
    },
    {
      expect = "document.querySelector('" .. FLOAT .. "') === null",
      note = "without a float",
    },

    -- the looks, for the person who reads the shots
    { scheme = "light" },
    { shot = "light" },
    { scheme = "dark" },
    { shot = "dark" },
  },
  judge = {
    "the optional group reads as muted but legible, its word 'optional' plain beside the label, in light and dark",
    "the chips of the reading point keep their border and contrast in dark; the pages of the book look quieter than the web links",
  },
}
