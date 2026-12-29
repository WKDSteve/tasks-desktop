-- The menu bar and the tabs in a narrow window, against the hub of the example vault (the app `levels-hub`
-- of .testing.lua), step by step:
--   testing sheets step menu-narrow --headed
-- A menu and the popup of the rare views lie inside the window, and nothing pushes the page aside. The steps go by the
-- ids of the menus and the attributes of the kit, not by words: the page speaks the language of the browser. The same in
-- Playwright, also in a wide window, is ui/e2e/view-menu.spec.ts. One size only: the link of the hub pairs once, and a
-- second size opened the page of a browser that is not paired. The impression in the window of the installed hub stays in the hand
-- run tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local TRIGGER = "button.mb-trigger[data-for=project]"
local POPUP = "[role=menu][data-menu=project]"
local MORE = "[data-pop=more-views]"

--- Whether every element of `selector` lies inside the window (half a pixel of rounding allowed).
---@param selector string
---@return string
local function inside(selector)
  return "[...document.querySelectorAll('"
    .. selector
    .. "')].every((m) => { const r = m.getBoundingClientRect();"
    .. " return r.left >= -0.5 && r.right <= innerWidth + 0.5; })"
end
local NO_SIDE_SCROLL = "document.documentElement.scrollWidth <= innerWidth"

return {
  id = "tasks.menu-narrow",
  feature = "tasks.menu-bar",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: a menu of the bar and the popup beside the tabs stay inside a narrow window",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 380, rows = 760 } },
  steps = {
    { open = "${link}&view=list", note = "the link of the hub, straight to the list" },
    {
      wait = "document.querySelector('" .. MORE .. " > button') !== null",
      timeout = 20000,
      note = "paired: the tabs are there (the menu bar is, paired or not)",
    },
    { expect = NO_SIDE_SCROLL, note = "the frame itself does not push the page aside" },
    { click = TRIGGER, note = "the menu Project" },
    { wait = "document.querySelector('" .. POPUP .. "') !== null", note = "open" },
    { expect = inside("[role=menu]"), note = "the menu lies inside the window" },
    { expect = NO_SIDE_SCROLL, note = "nothing scrolls sideways" },
    { shot = "menu" },
    { press = "Escape", note = "the menu closed" },
    {
      wait = "document.querySelector('" .. POPUP .. "') === null",
      note = "the bar is as it was",
    },
    { click = MORE .. " > button", note = "the rare views beside the tabs" },
    { wait = "document.querySelector('" .. MORE .. " a') !== null", note = "open" },
    { expect = inside(MORE .. " a"), note = "every entry lies inside the window" },
    { expect = NO_SIDE_SCROLL, note = "nothing scrolls sideways" },
    { shot = "more" },
  },
  judge = {
    "narrow: long labels wrap, nothing is cut off, and the areas and the tabs stay in reach",
  },
}
