-- The icons of the categories in Options > Lists, against the hub of the example vault (the app `levels-hub` of
-- .testing.lua), step by step:
--   testing sheets step category-icons --headed
-- Another icon for `bug` is taken at once and kept over a reload, a text of two characters is said at the field and
-- not taken, an emoji of several code points is one character, and with the switch off the fields are locked and still
-- show what was chosen. The steps go by ids and data attributes, not by words. The same with a task on the board and
-- the list of emojis is ui/e2e/icons.spec.ts, the counting of characters ui/src/lib/icons.test.ts. Win+. as the way to
-- type an emoji, the web variant and the look of the dialog in both themes stay in the hand run
-- tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local OPTIONS = "button.mb-trigger[data-for=options]"
local DIALOG = "[data-testid=options-dialog]"
local FIELD = "[data-category-icon=bug]"
local SWITCH = "[data-pref=category-icons]"
local BUG = "document.querySelector('" .. FIELD .. "')"
local RESET = "[data-testid=defaults-category-icons-reset]"

--- The steps that open the dialog Options on its tab Lists (the third entry of the menu, `OPTION_SECTIONS`).
---@return table[]
local function open_lists()
  return {
    { click = OPTIONS, note = "the menu Options" },
    { wait = "document.querySelector('[role=menu][data-menu=options]') !== null" },
    {
      expect = "(() => { document.querySelectorAll('[role=menu][data-menu=options] [role=menuitem]')[2].click();"
        .. " return true; })()",
      note = "its third entry: Lists",
    },
    {
      wait = "document.querySelector('#options-tab-lists')?.getAttribute('aria-selected') === 'true'"
        .. " && "
        .. BUG
        .. " !== null",
      timeout = 5000,
      note = "the dialog is open on Lists, the icons of the categories are there",
    },
  }
end

--- Append `more` to `list`.
---@param list table[]
---@param more table[]
local function add(list, more)
  for i = 1, #more do
    list[#list + 1] = more[i]
  end
end

local steps = {
  { open = "${link}&view=list", note = "the link of the hub, straight to the list" },
  {
    wait = "document.querySelector('button.row') !== null",
    timeout = 20000,
    note = "paired: the rows are there",
  },
}
add(steps, open_lists())
add(steps, {
  {
    expect = BUG
      .. ".value !== '' && !"
      .. BUG
      .. ".disabled && document.querySelector('"
      .. SWITCH
      .. "').checked",
    note = "bug comes with an icon, the switch is on",
  },
  { fill = FIELD, value = "ab" },
  {
    wait = BUG .. ".getAttribute('aria-invalid') === 'true'",
    note = "two characters: said at the field",
  },
  {
    expect = "document.querySelector('[data-testid=defaults-category-icons] [role=alert]') !== null"
      .. " && !localStorage.getItem('tasks-desktop.category-icons')?.includes('ab')",
    note = "with a message, and not kept",
  },
  { shot = "wrong" },
  { fill = FIELD, value = "🇩🇪" },
  {
    wait = BUG .. ".getAttribute('aria-invalid') !== 'true'",
    note = "a flag is two code points and one character: taken",
  },
  { fill = FIELD, value = "🪲" },
  {
    wait = BUG
      .. ".getAttribute('aria-invalid') !== 'true'"
      .. " && document.querySelector('[data-testid=defaults-category-icons] [role=alert]') === null"
      .. " && !document.querySelector('"
      .. RESET
      .. "').disabled",
    note = "another icon: taken, and there is something to reset",
  },
  { click = SWITCH, note = "the icons switched off" },
  {
    wait = BUG .. ".disabled && " .. BUG .. ".value === '🪲'",
    note = "the field is locked and still shows the chosen icon",
  },
  { click = SWITCH, note = "and on again" },
  { wait = "!" .. BUG .. ".disabled" },
  { click = DIALOG .. " .actions button", note = "the dialog closed" },
  { wait = "!document.querySelector('" .. DIALOG .. "').open" },
  { open = "${link}&view=list", note = "the page loaded again" },
  { wait = "document.querySelector('button.row') !== null", timeout = 20000 },
})
add(steps, open_lists())
add(steps, {
  { expect = BUG .. ".value === '🪲'", note = "kept in this browser" },
  { click = RESET, note = "back to the icons the page comes with" },
  {
    wait = BUG
      .. ".value !== '🪲' && "
      .. BUG
      .. ".value !== '' && document.querySelector('"
      .. RESET
      .. "').disabled",
    note = "bug has its own icon again, nothing is left to reset",
  },
})

return {
  id = "tasks.category-icons",
  feature = "tasks.category-icons",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: the icon of a category is chosen in Options > Lists, checked as one character and kept",
  engine = "browser",
  app = "levels-hub",
  sizes = { { cols = 1280, rows = 800 } },
  steps = steps,
  judge = {
    "the wrong field stands out (its border and the message beside it), the columns of the section are in line",
  },
}
