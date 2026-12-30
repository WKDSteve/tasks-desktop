-- The tree of the projects, against a hub with a vault that has two projects, three plans below them and tasks in
-- every plan (the app `stats-hub` of .testing.lua, tools/sheet-stats-vault.mjs), step by step:
--   testing sheets step project-tree --headed
-- A project opens and closes by its arrow and by the keys (Right opens and then goes to the first child, Left closes,
-- Home and End go to the ends), "Open all" and "Close all" do it for the whole tree, and a name leads to its page: a
-- task to its detail, a plan to the plan view (and the way back of the browser to the tree), a project to its page. The steps go by roles, data attributes and the
-- address, not by words: the page speaks the language of the browser. The rows are ui/src/lib/projectTree.test.ts,
-- the keys ui/src/lib/treeKeys.test.ts, the tree in a DOM ui/src/views/ProjectTree.dom.test.ts. Whether the tree
-- reads well with the real projects stays in the hand run
-- tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im.

local ITEMS = "document.querySelectorAll('[role=tree] [role=treeitem]')"
local ACTIVE = "document.activeElement"

--- How many rows of `kind` (project, plan, task) the tree shows, as an expression.
---@param kind string
---@return string
local function rows(kind)
  return "document.querySelectorAll('[role=tree] li[data-row=" .. kind .. "]').length"
end

--- The steps that open the tree from the link of the hub and wait for its two projects.
---@return table[]
local function open_tree()
  return {
    { open = "${link}&view=tree", note = "the link of the hub, straight to the tree" },
    {
      wait = rows("project") .. " === 2",
      timeout = 20000,
      note = "paired: the two projects are there",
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

local steps = open_tree()
add(steps, {
  {
    expect = rows("plan")
      .. " === 0 && [..."
      .. ITEMS
      .. "].every((i) => i.getAttribute('aria-expanded') === 'false' && i.getAttribute('aria-level') === '1')",
    note = "both closed, both on the first level",
  },
  {
    expect = ITEMS .. "[0].tabIndex === 0 && " .. ITEMS .. "[1].tabIndex === -1",
    note = "one stop for Tab: the first project",
  },
  {
    click = "[role=tree] li[data-row=project] [data-arrow]",
    note = "the arrow of the first project",
  },
  {
    wait = rows("plan") .. " >= 1 && " .. ITEMS .. "[0].getAttribute('aria-expanded') === 'true'",
    note = "open: its plans are below it, the item says so",
  },
  { focus = "[role=tree] [role=treeitem]", note = "the name of the first project" },
  { press = "ArrowLeft", note = "closed by key" },
  { wait = rows("plan") .. " === 0", note = "the plans are gone" },
  { press = "ArrowRight", note = "opened by key" },
  { wait = rows("plan") .. " >= 1" },
  { expect = ACTIVE .. " === " .. ITEMS .. "[0]", note = "the focus stayed on the project" },
  { press = "ArrowRight", note = "once more: to its first plan" },
  {
    wait = ACTIVE
      .. ".getAttribute('aria-level') === '2' && "
      .. ACTIVE
      .. ".closest('li').dataset.row === 'plan'",
    note = "the focus is on a plan, one level deeper",
  },
  { press = "ArrowRight", note = "the plan opened" },
  { wait = rows("task") .. " > 0", note = "its open tasks are below it" },
  { press = "End", note = "to the last row" },
  {
    wait = ACTIVE .. " === " .. ITEMS .. "[" .. ITEMS .. ".length - 1]",
    note = "the focus is on the last row of the tree",
  },
  { press = "Home", note = "and back to the first" },
  { wait = ACTIVE .. " === " .. ITEMS .. "[0]" },
  { click = "[data-tree=close-all]", note = "everything closed" },
  { wait = ITEMS .. ".length === 2", note = "only the projects are left" },
  { click = "[data-tree=open-all]", note = "everything opened" },
  {
    wait = rows("plan") .. " === 3 && " .. rows("task") .. " > 0",
    note = "three plans and their tasks",
  },
  { shot = "open" },
  { click = "[role=tree] li[data-row=task] [role=treeitem]", note = "the name of a task" },
  {
    wait = "document.querySelector('[data-task-detail]') !== null",
    timeout = 5000,
    note = "the task beside the tree, which stays as it is",
  },
  { expect = rows("plan") .. " === 3", note = "the tree is as it was" },
  { press = "Escape", note = "the task closed" },
  { wait = "document.querySelector('[data-task-detail]') === null" },
  { click = "[role=tree] li[data-row=plan] [role=treeitem]", note = "the name of a plan" },
  {
    wait = "location.hash.includes('view=plan')"
      .. " && decodeURIComponent(location.hash).includes('plan=lib.nvim/stats-sheet-')",
    timeout = 5000,
    note = "the plan view, on that plan",
  },
  {
    expect = "(() => { history.back(); return true; })()",
    note = "back, as the button of the browser goes",
  },
  {
    wait = rows("project") .. " === 2",
    timeout = 5000,
    note = "the tree again",
  },
  { click = "[role=tree] li[data-row=project] [role=treeitem]", note = "the name of a project" },
  {
    wait = "document.querySelector('[data-project]')?.dataset.project.startsWith('lib.nvim/stats-sheet-') === true",
    timeout = 5000,
    note = "the page of that project",
  },
})

return {
  id = "tasks.project-tree",
  feature = "tasks.project-tree",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-ansichten-und-bedienung-im",
  title = "tasks-desktop: the tree of the projects opens and closes by arrow, keys and buttons, and a name leads to its task, plan or project",
  engine = "browser",
  app = "stats-hub",
  sizes = { { cols = 1280, rows = 800 } },
  steps = steps,
  judge = {
    "the levels are told apart at a glance (indent, the weight of a project), the figures beside a name do not crowd it",
  },
}
