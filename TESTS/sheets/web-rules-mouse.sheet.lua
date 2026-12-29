-- The web rules of the page with a mouse (`pointer: fine`), against the hub of the example vault (the app `levels-hub` of
-- .testing.lua): every control of the main views is at least 24 x 24 px. The finger side (44 px, fields, translate) is
-- web-rules-touch.sheet.lua; the same walk in Playwright is ui/e2e/hit-areas.spec.ts.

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

local steps = {
  { open = "${link}&view=list", note = "the link of the hub, straight to the list" },
  {
    wait = "document.querySelector('button.row') !== null",
    timeout = 20000,
    note = "paired: the rows are there",
  },
  { expect = "matchMedia('(pointer: fine)').matches", note = "the page runs with a mouse" },
}
local views = { "list", "board", "inbox", "calendar", "stats" }
for i = 1, #views do
  local view = views[i]
  steps[#steps + 1] = {
    expect = "(() => { location.hash = 'view=" .. view .. "'; return true; })()",
    note = "the view " .. view,
  }
  steps[#steps + 1] = { wait = "location.hash.includes('view=" .. view .. "')" }
  steps[#steps + 1] = {
    wait = "document.querySelector('main, [role=main], .view') !== null",
    timeout = 10000,
    note = "the view is drawn",
  }
  steps[#steps + 1] = {
    measure = small_controls(24),
    name = "controls under 24 px in " .. view,
    unit = "controls",
    max = 0,
  }
end

return {
  id = "tasks.web-rules-mouse",
  feature = "tasks.web-rules",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: the web rules with a mouse (controls 24 px in the main views)",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = steps,
  judge = { "the rows are not uncomfortably taller than before" },
  manual = { "the page at 100 % and 200 % zoom: nothing is cut off" },
}
