-- The menu bar in a narrow and in a wide window, against the hub of the example vault (the app `levels-hub` of
-- .testing.lua), step by step:
--   testing sheets step menu-narrow --headed
-- In a narrow window a submenu folds open inside its menu and nothing reaches past the edge; in a wide one it opens
-- beside the menu. The steps go by the ids of the menus and the classes of the kit, not by words: the page speaks the
-- language of the browser. The same in Playwright with axe is ui/e2e/view-menu.spec.ts. The impression in the window
-- of the installed hub stays in the hand run tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local TRIGGER = "button.mb-trigger[data-for=view]"
local POPUP = "[role=menu][data-menu=view]"
local PARENT = POPUP .. " .mb-parent"

--- Whether every menu open now lies inside the window (half a pixel of rounding allowed).
local INSIDE = "[...document.querySelectorAll('[role=menu]')].every((m) => { const r = m.getBoundingClientRect();"
  .. " return r.left >= -0.5 && r.right <= innerWidth + 0.5; })"
local NO_SIDE_SCROLL = "document.documentElement.scrollWidth <= innerWidth"

return {
  id = "tasks.menu-narrow",
  feature = "tasks.menu-bar",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: a submenu of the menu bar folds open inside its menu in a narrow window and beside it in a wide one",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 380, rows = 760 }, { cols = 1280, rows = 800 } },
  steps = {
    { open = "${link}&view=list", note = "the link of the hub, straight to the list" },
    {
      wait = "document.querySelector('" .. TRIGGER .. "') !== null",
      timeout = 20000,
      note = "paired: the menu bar is there",
    },
    { expect = NO_SIDE_SCROLL, note = "the bar itself does not push the page aside" },
    { click = TRIGGER, note = "the menu View" },
    { wait = "document.querySelector('" .. PARENT .. "') !== null", note = "it has a submenu" },
    { expect = INSIDE, note = "the menu lies inside the window" },
    { click = PARENT, note = "the submenu opened" },
    {
      wait = "document.querySelector('" .. PARENT .. "')?.getAttribute('aria-expanded') === 'true'",
      note = "its item says so",
    },
    {
      expect = "(innerWidth < 410) === (document.querySelector('"
        .. POPUP
        .. " .mb-subpopup.mb-fold') !== null)"
        .. " && (innerWidth >= 410) === (document.querySelector('.mb-subpopup.mb-fly') !== null)",
      note = "narrow: folded open inside the menu; wide: beside it",
    },
    { expect = INSIDE, note = "menu and submenu lie inside the window" },
    { expect = NO_SIDE_SCROLL, note = "nothing scrolls sideways" },
    { shot = "submenu" },
    { press = "Escape", note = "the submenu closed" },
    { press = "Escape", note = "the menu closed" },
    {
      wait = "document.querySelector('" .. POPUP .. "') === null",
      note = "the bar is as it was",
    },
  },
  judge = {
    "narrow: the submenu reads as part of its menu (indented under its item), long labels wrap, nothing is cut off",
    "wide: the submenu stands beside the menu and does not cover its item",
  },
}
