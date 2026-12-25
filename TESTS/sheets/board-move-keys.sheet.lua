-- The keys of the board, against a hub with a vault and the real engine (the app `levels-hub` of .testing.lua), step
-- by step:
--   testing sheets step board-move-keys --headed
-- The focus on a card selects it when the keyboard moved it there (the keys act on the card the person is on, which
-- is the one a screen reader says), and Shift with j, k, l and h moves the selected card one place down, one place
-- up, into the column parked (the neighbour of open) and back. Every move is a write of the engine and is said in a
-- status message; nothing opens. board-move-bar.sheet.lua goes the same way by clicks on the bar; the model of both
-- is ui/e2e/app.spec.ts ("the board without dragging ..."), which also runs axe. The steps go by the data attributes
-- of the board, the messages by their words in English and German (the page speaks the language of the browser).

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

--- The first two cards of open stand in this order of the two kept before (`a`, `b`: 0 or 1).
---@param a integer
---@param b integer
---@return string
local function first_two(a, b)
  return "JSON.stringify("
    .. titles("open")
    .. ".slice(0, 2)) === JSON.stringify([window.__sheetOpen["
    .. a
    .. "], window.__sheetOpen["
    .. b
    .. "]])"
end

--- The card kept first is the selected one, wherever it stands: the bar names it and its card says so.
local SELECTED = "document.querySelector('[data-move-bar] .who')?.textContent.includes(window.__sheetOpen[0]) === true"
  .. " && document.querySelector('.card[aria-current=true] .title')?.textContent.trim() === window.__sheetOpen[0]"

return {
  id = "tasks-desktop.board-move-keys",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-prueflaeufe-auf-dem-runner-und",
  title = "tasks-desktop: on the board the focus on a card selects it, and Shift with j, k, l and h moves it down, up, into the next column and back; the status message says where it went",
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
      press = "Escape",
      note = "a key first: nothing is selected, and what moves the focus next is the keyboard",
    },
    {
      expect = "document.querySelector('[data-move-bar] [data-move]') === null"
        .. " && document.querySelector('.card[aria-current=true]') === null",
      note = "nothing selected: the bar offers no button, no card is the current one",
    },
    { focus = OPEN, note = "the focus on the first card of open, as Tab brings it there" },
    {
      wait = SELECTED,
      timeout = 5000,
      note = "the focus selected the card: the bar names it, the card is the current one",
    },
    {
      expect = "document.querySelector('[role=dialog]') === null",
      note = "the focus opened nothing",
    },
    { press = "Shift+J", note = "Shift+J: one place down" },
    {
      wait = told('/Moved ".*" down\\.|nach unten verschoben/') .. " && " .. first_two(1, 0),
      timeout = 15000,
      note = "the status message says the card went down, and the first two cards changed places",
    },
    {
      wait = SETTLED .. " && " .. SELECTED,
      timeout = 15000,
      note = "the write is done, the card is still selected",
    },
    { shot = "down" },
    { press = "Shift+K", note = "Shift+K: one place up again" },
    {
      wait = told('/Moved ".*" up\\.|nach oben verschoben/') .. " && " .. first_two(0, 1),
      timeout = 15000,
      note = "the status message says the card went up, and the two cards stand as before",
    },
    {
      wait = SETTLED .. " && " .. SELECTED,
      timeout = 15000,
      note = "the write is done, the card is still selected",
    },
    { press = "Shift+L", note = "Shift+L: into the column to the right, parked" },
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
    {
      wait = SETTLED .. " && " .. SELECTED,
      timeout = 15000,
      note = "the write is done, the card is still selected",
    },
    { shot = "parked" },
    { press = "Shift+H", note = "Shift+H: back into the column to the left, open" },
    {
      wait = told('/Moved ".*" to the open column\\./')
        .. " || ("
        .. titles("open")
        .. ".includes(window.__sheetOpen[0]) && !"
        .. titles("parked")
        .. ".includes(window.__sheetOpen[0]))",
      timeout = 15000,
      note = "the card stands in the column open again",
    },
    {
      wait = SETTLED
        .. " && "
        .. titles("open")
        .. ".includes(window.__sheetOpen[0]) && document.querySelector('[role=dialog]') === null",
      timeout = 15000,
      note = "the write is done; no key opened anything",
    },
    { shot = "back" },
  },
  judge = {
    "a screen reader says the card the focus is on, and after each move the status message",
    "the selected card is marked as selected in every shot, and the bar above the columns names it",
  },
}
