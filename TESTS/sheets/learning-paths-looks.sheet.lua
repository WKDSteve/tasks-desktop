-- How the view of the learning paths looks, as screenshots in both themes with a verdict for the person who reads them:
-- the path `lua-lernen` of the fixture vault (the app `levels-hub` of .testing.lua copies that vault; the path holds
-- every state of a point: learned with a note, seen and does not apply with their reason, blocked with its key, a
-- parent that is learned in part, a link), step by step:
--   testing sheets step learning-paths-looks --headed
-- What the other sheets check is what the view does (learning-paths: tick, reasons, change from outside, promote;
-- path-marks: optional groups, links, exercises); this one only looks: the tree, the focus ring on a mark and on the
-- menu button of a point. The same states with a finger and a screen reader stay in the hand run
-- tasks-desktop/abnahme-lernpfad-ansicht-in-der-app-und-im-web-echtes-fenste.

local PATH = "lib.nvim/lua-lernen"

local function point(key)
  return 'li[data-point="' .. key .. '"]'
end

-- The tree of the path is drawn and no write is on its way.
local SETTLED = "document.querySelector('"
  .. point("manual")
  .. " button.mark') !== null && document.querySelector('.busy') === null"

-- Both themes, each with the tree and the two focus rings.
local function looks(scheme)
  return {
    { scheme = scheme },
    { wait = SETTLED, timeout = 10000, note = "the tree stands in the " .. scheme .. " theme" },
    { shot = "tree-" .. scheme },
    {
      focus = point("manual") .. " button.mark",
      note = "the focus on the mark of a learned point",
    },
    { shot = "focus-mark-" .. scheme },
    {
      focus = point("meta") .. ' [data-choice="point"] summary',
      note = "the focus on the menu button of a point",
    },
    { shot = "focus-menu-" .. scheme },
  }
end

local steps = {
  {
    open = "${link}&view=paths",
    note = "the link of the hub, straight to the view of the learning paths",
  },
  {
    wait = "document.querySelector('button[data-path=\"" .. PATH .. "\"]') !== null",
    timeout = 20000,
    note = "paired, the path of the fixture vault is listed",
  },
  { click = 'button[data-path="' .. PATH .. '"]' },
  { wait = SETTLED, timeout = 10000, note = "its tree is shown" },
  {
    expect = "document.querySelector('"
      .. point("manual")
      .. "')?.dataset.state === 'learned' && document.querySelector('"
      .. point("pil")
      .. "')?.dataset.state === 'seen' && document.querySelector('"
      .. point("jit")
      .. "')?.dataset.state === 'dropped' && document.querySelector('"
      .. point("wiki")
      .. "')?.dataset.state === 'blocked'",
    note = "every state of a point is there: learned, seen, does not apply, blocked",
  },
}

local function append(more)
  for i = 1, #more do
    steps[#steps + 1] = more[i]
  end
end
append(looks("light"))
append(looks("dark"))

return {
  id = "tasks.learning-paths-looks",
  feature = "tasks.learning-paths-looks",
  task = "tasks-desktop/testblatt-lernpfade-browser-hell-und-dunkel-als-bildschirmfo",
  title = "tasks-desktop: the learning paths in light and dark (every state of a point, the focus ring on a mark and on the menu button) as screenshots with a verdict",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = steps,
  judge = {
    "the marks of a learned, a seen, a dropped and a blocked point differ at a glance, in light and in dark",
    "the progress bar of the path and the count of the parent that is learned in part read well in both themes",
    "the note under the learned point and the reasons under the seen, dropped and blocked ones are quiet but legible (contrast)",
    "the focus ring on a mark and on the menu button of a point is visible in both themes and is not cut off",
  },
}
