-- The tags of a task in the page, against the hub of the example vault (the app `levels-hub` of .testing.lua), step by
-- step:
--   testing sheets step task-tags --headed
-- The detail shows the tags as chips under the field; the "+" opens the choice, a typed tag is new and is added by the
-- engine; a press on a chip shows every task with that tag in the list; the context menu of a row (Shift+F10) offers
-- "Add tag ..." and opens the same choice. Chips, the choice and the list go by classes and data attributes; the entry
-- of the context menu by its English name (the browser of a sheet runs in English). The long press on a phone, the
-- palette and the look of the chips stay in the hand run
-- tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local TASK = "lib.nvim/alpha"
local TAG = "sheet-tag"
local CHIPS =
  "[...document.querySelectorAll('.tag-chips .tag-chip')].map((c) => c.dataset.tag).sort().join(',')"
local CHOICE = "dialog[open] [data-pick=tags]"
local ROWS = "document.querySelectorAll('button.row').length"

return {
  id = "tasks.task-tags",
  feature = "tasks.task-tags",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: the tags of a task as chips, a new tag from the choice, every task of a tag, the choice from the context menu",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1280, rows = 800 } },
  steps = {
    {
      open = "${link}&view=list&task=" .. TASK,
      note = "the link of the hub, straight to a task with two tags",
    },
    {
      wait = "document.querySelector('.tag-chips .tag-chip') !== null",
      timeout = 20000,
      note = "paired: the detail shows the chips",
    },
    { expect = CHIPS .. " === 'docs,ui'", note = "one chip per tag of the task" },
    { click = ".tag-chips .tag-plus", note = "the choice of the tags there are" },
    {
      wait = "document.activeElement === document.querySelector('"
        .. CHOICE
        .. " [role=combobox]')",
      timeout = 5000,
      note = "the choice is open, the field to search has the focus",
    },
    {
      expect = "document.querySelector('dialog[open] .buttons .primary').disabled",
      note = "nothing chosen: nothing to add",
    },
    { fill = CHOICE .. " [role=combobox]", value = TAG },
    {
      wait = "document.querySelector('" .. CHOICE .. " [data-action=create]') !== null",
      note = "no task has it: offered as a new tag",
    },
    { click = CHOICE .. " [data-action=create]" },
    {
      wait = "!document.querySelector('dialog[open] .buttons .primary').disabled",
      note = "chosen: the button would change one task",
    },
    { shot = "choice" },
    { click = "dialog[open] .buttons .primary", note = "added" },
    {
      wait = CHIPS .. " === 'docs," .. TAG .. ",ui'",
      timeout = 15000,
      note = "the engine wrote it: the task has three chips",
    },
    { expect = "document.querySelector('dialog[open]') === null", note = "the choice is closed" },
    { click = '.tag-chips .tag-chip[data-tag="' .. TAG .. '"]', note = "the chip pressed" },
    {
      wait = "location.hash.includes('view=list') && " .. ROWS .. " === 1",
      timeout = 10000,
      note = "the list shows the one task with that tag",
    },
    {
      wait = "decodeURIComponent(location.hash).includes('" .. TAG .. "')",
      timeout = 5000,
      note = "the address carries the tag as a filter",
    },
    {
      expect = "document.querySelector('.tag-chips') === null",
      note = "the detail made room for the list",
    },
    { focus = "button.row", note = "the row of that task" },
    { press = "Shift+F10", note = "its context menu by key" },
    { click = { role = "menuitem", name = "Add tag ..." } },
    {
      wait = "document.activeElement === document.querySelector('"
        .. CHOICE
        .. " [role=combobox]')",
      timeout = 5000,
      note = "the same choice, for the task of the row",
    },
    {
      expect = "document.querySelector('"
        .. CHOICE
        .. ' [role=option][data-value="'
        .. TAG
        .. "\"]') !== null",
      note = "the new tag is one of the tags there are now",
    },
    { press = "Escape", note = "left without a choice" },
    {
      wait = "document.querySelector('dialog[open]') === null",
      note = "closed at once: nothing was chosen",
    },
  },
  judge = {
    "the chips read as tags of the task (not as buttons of the form), the + beside them is found without a search",
  },
}
