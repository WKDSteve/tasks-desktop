-- The web rules of the page on a touch screen (Chromium with `touch = true` answers `(pointer: coarse)`), against the hub
-- of the example vault (the app `levels-hub` of .testing.lua), step by step:
--   testing sheets step web-rules-touch --headed
-- Measured, not looked at: every control of the views is at least 44 x 44 px (a finger), every field of the detail of a
-- task and of the vaults dialog has a computed font of 16 px or more (iOS Safari zooms into a smaller one), and every
-- `code`, `kbd`, `pre` and `.id` sits under `translate="no"`. The same three in Playwright against the real hub:
-- ui/e2e/hit-areas.spec.ts, ui/e2e/field-zoom.spec.ts; in the source: ui/src/fieldSize.test.ts, translate.test.ts.
-- Not measurable, so still by hand: the real Chrome translator, the zoom of iOS Safari, a real thumb.
-- The mouse side (24 x 24 px) is web-rules-mouse.sheet.lua.

--- The controls shown that are smaller than `limit` px in either direction (the count; the walk of hit-areas.spec.ts).
---@param limit integer
---@return string
local function small_controls(limit)
  return "(() => { let n = 0; const sel = 'button, [role=button], select, summary, input[type=checkbox], input[type=radio], a[href]';"
    .. " for (const el of document.querySelectorAll(sel)) {"
    .. " if (el.closest('[inert], [hidden], .sr-only, .sr')) continue;"
    .. " if (el.matches('.kit-shell-skip:not(:focus)')) continue;"
    .. " const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none') continue;"
    .. " if (el.matches('.link') || (el.tagName === 'A' && s.display === 'inline')) continue;"
    .. " let r = el.getBoundingClientRect();"
    .. " if (el instanceof HTMLInputElement && el.labels && el.labels.length > 0) { const l = el.labels[0].getBoundingClientRect(); if (l.width * l.height > r.width * r.height) r = l; }"
    .. " if (r.width === 0 || r.height === 0) continue;"
    .. " if (r.width < "
    .. limit
    .. " - 0.5 || r.height < "
    .. limit
    .. " - 0.5) n++; }"
    .. " return n; })()"
end

--- The fields under `root` (a selector) a person types into, shown, as a list of their computed font sizes.
---@param root string
---@return string
local function field_fonts(root)
  return "[...document.querySelectorAll('"
    .. root
    .. " input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=file]), "
    .. root
    .. " textarea, "
    .. root
    .. " select')].filter((el) => el.offsetParent !== null).map((el) => parseFloat(getComputedStyle(el).fontSize))"
end

--- The elements that name a command, a key or an id and are not under `translate="no"` (the count).
local UNPROTECTED =
  "[...document.querySelectorAll('code, kbd, pre, .id')].filter((el) => !el.closest('[translate=no]')).length"
local PROTECTED_SEEN = "document.querySelectorAll('code, kbd, pre, .id').length"

local DETAIL = "dialog.peek[open] aside.detail"

return {
  id = "tasks.web-rules-touch",
  feature = "tasks.web-rules",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: the web rules on a touch screen (controls 44 px, fields 16 px, translate=no)",
  engine = "browser",
  app = "levels-hub",
  touch = true,
  sizes = { { cols = 900, rows = 900 } },
  steps = {
    { open = "${link}&view=list", note = "the link of the hub, straight to the list" },
    {
      wait = "document.querySelector('button.row') !== null",
      timeout = 20000,
      note = "paired: the rows of the vault are there",
    },
    {
      expect = "matchMedia('(pointer: coarse)').matches",
      note = "the page runs on a touch screen",
    },
    {
      measure = small_controls(44),
      name = "controls under 44 px in the list",
      unit = "controls",
      max = 0,
    },
    { tap = "button.row", note = "the detail of the first task opens in its float" },
    { wait = "document.querySelector('" .. DETAIL .. "') !== null", timeout = 10000 },
    {
      measure = field_fonts(DETAIL) .. ".length",
      name = "fields in the detail",
      unit = "fields",
      min = 1,
    },
    {
      measure = "Math.min(...(" .. field_fonts(DETAIL) .. "))",
      name = "smallest field font in the detail",
      unit = "px",
      min = 16,
    },
    {
      measure = PROTECTED_SEEN,
      name = "code kbd pre ids on the page",
      unit = "elements",
      min = 1,
    },
    {
      measure = UNPROTECTED,
      name = "code kbd pre ids without translate no",
      unit = "elements",
      max = 0,
    },
    { tap = "dialog.peek[open] button[data-close]", note = "the detail closes" },
    { wait = "document.querySelector('dialog.peek[open]') === null" },
    { tap = { role = "menuitem", name = "Project" } },
    { tap = { role = "menuitem", name = "Manage vaults ..." } },
    {
      wait = "document.querySelector('dialog[aria-labelledby=vaults-title][open]') !== null",
      timeout = 10000,
    },
    {
      measure = field_fonts("dialog[aria-labelledby=vaults-title]") .. ".length",
      name = "fields in the vaults dialog",
      unit = "fields",
      min = 1,
    },
    {
      measure = "Math.min(...(" .. field_fonts("dialog[aria-labelledby=vaults-title]") .. "))",
      name = "smallest field font in the vaults dialog",
      unit = "px",
      min = 16,
    },
    {
      measure = small_controls(44),
      name = "controls under 44 px in the vaults dialog",
      unit = "controls",
      max = 0,
    },
  },
  judge = { "nothing overlaps: the controls are large and still sit clear of each other" },
  manual = {
    "the real Chrome translator (German to English) leaves commands, task ids, paths and the mark alone",
    "on a real phone (iOS Safari too) a field takes the focus without the page zooming in",
    "a thumb hits the buttons without a slip",
  },
}
