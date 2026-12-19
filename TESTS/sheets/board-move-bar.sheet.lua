-- The move bar of the board, against a hub with a vault and the real engine (the app `levels-hub` of .testing.lua),
-- step by step:
--   testing sheets step board-move-bar --headed
-- A card of the column open is selected by a click on its grip (a click, no drag: it selects and opens nothing), the
-- bar above the columns names it, Down moves it one place down (the engine's order changes, the status message says
-- so), and the button to the right moves it into the column parked, the neighbour of open, with the message
-- "Moved ... to the parked column.". The steps go by the data attributes of the board, the messages by their words in
-- English and German (the page speaks the language of the browser). The model is ui/e2e/app.spec.ts ("the board
-- without dragging ..."), which also presses the keys and runs axe.

local OPEN = "[data-column=open] .card"
--- No write on its way: every card can be dragged again (as settled() of ui/e2e/app.spec.ts).
local SETTLED = "document.querySelector('.card:not([draggable=true])') === null"

--- The titles of the cards of a column, as an expression of the page.
---@param column string
---@return string
local function titles(column)
  return "[...document.querySelectorAll('[data-column="
    .. column
    .. "] .card .title')].map((e) => e.textContent.trim())"
end

--- True when a status message of the page matches the pattern (the count above the board is a status too).
---@param pattern string a JavaScript regular expression literal
---@return string
local function told(pattern)
  return "[...document.querySelectorAll('[role=status]')].some((e) => "
    .. pattern
    .. ".test(e.textContent))"
end

--- The first two cards of open changed places against the order kept before.
local SWAPPED = "JSON.stringify("
  .. titles("open")
  .. ".slice(0, 2)) === JSON.stringify([window.__sheetOpen[1], window.__sheetOpen[0]])"

return {
  id = "tasks-desktop.board-move-bar",
  task = "tasks-desktop/testblatt-board-verschiebeleiste-karte-waehlen-und-down",
  title = "tasks-desktop: the move bar of the board moves the selected card one place down and into the next column by a click, and the status message says where it went",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = {
    { open = "${link}&view=board", note = "the link of the hub, straight to the board" },
    {
      wait = "document.querySelectorAll('"
        .. OPEN
        .. "').length >= 2 && document.querySelector('[data-move-bar]') !== null",
      timeout = 20000,
      note = "paired: the board shows two cards or more in the column open, and the move bar",
    },
    {
      expect = "(() => { window.__sheetOpen = "
        .. titles("open")
        .. "; return window.__sheetOpen.length >= 2; })()",
      note = "the order of the column open kept",
    },
    {
      expect = "document.querySelector('[data-move-bar] [data-move]') === null",
      note = "nothing selected yet: the bar offers no button",
    },
    { click = OPEN .. " .grip", note = "the first card of open selected by its grip" },
    {
      wait = "document.querySelector('[data-move-bar] [data-move=down]') !== null",
      timeout = 5000,
      note = "the bar names the card and offers its moves",
    },
    {
      expect = "document.querySelector('[role=dialog]') === null",
      note = "the click on the grip opened nothing",
    },
    {
      expect = "document.querySelector('[data-move-bar] .who').textContent.includes(window.__sheetOpen[0])",
      note = "the bar names the first card",
    },
    { shot = "selected" },
    { click = "[data-move-bar] [data-move=down]", note = "Down" },
    {
      wait = told('/Moved ".*" down\\.|nach unten verschoben/') .. " && " .. SWAPPED,
      timeout = 15000,
      note = "the status message says the card went down, and the first two cards changed places",
    },
    { shot = "down" },
    {
      wait = SETTLED .. " && document.querySelector('[data-move-bar] [data-move=right]') !== null",
      timeout = 15000,
      note = "the write is done: the cards can be dragged again, the card is still selected",
    },
    { click = "[data-move-bar] [data-move=right]", note = "to the right, the column parked" },
    {
      wait = told('/Moved ".*" to the parked column\\.|in die Spalte .* verschoben/')
        .. " && "
        .. titles("parked")
        .. ".includes(window.__sheetOpen[0]) && !"
        .. titles("open")
        .. ".includes(window.__sheetOpen[0])",
      timeout = 15000,
      note = "the status message names the column parked, and the card stands there",
    },
    { shot = "parked" },
  },
  judge = {
    "the move bar sits above the columns, names the selected card and its buttons read as buttons, in light and dark",
    "after each move the selected card is still marked as selected and the bar still names it",
  },
}
