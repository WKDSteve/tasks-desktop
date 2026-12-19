-- Changing what a learning path builds on, on the competence map, against a hub with a vault of the run and the real
-- engine (the app `pathmap-hub` of .testing.lua, the vault of tools/sheet-pathmap-vault.mjs), step by step:
--   testing sheets step pathmap-edit --headed
-- `l` on a box and the focus on another make the other build on it (Enter: hard); an arrow's menu turns it soft; a
-- drop that would close a circle is refused in the engine's words; Delete on an arrow takes it away. Each is one
-- `path_set` at the path that builds on it. The steps go by data attributes, not by words (the page speaks the language
-- of the browser); the engine's message is English. The browser test ui/e2e/pathmap.spec.ts checks the same with axe.

local A = "lib.nvim"
local function box(slug)
  return '[data-box="' .. A .. "/" .. slug .. '"]'
end
local function edge(from, to)
  return "p:" .. A .. "/" .. from .. ">p:" .. A .. "/" .. to
end
local function arrow(from, to)
  return "document.querySelector('[data-edge=\"" .. edge(from, to) .. "\"]')"
end
local function hit(from, to)
  return 'path.hit[data-edge-hit="' .. edge(from, to) .. '"]'
end
local idle = "document.querySelector('section.pathmap')?.getAttribute('aria-busy') === 'false'"

return {
  id = "tasks.pathmap-edit",
  feature = "tasks.pathmap",
  task = "tasks-desktop/kompetenzkarte-requires-per-ziehen-von-box-zu-box-setzen-und",
  title = "tasks-desktop: the competence map changes requirements (l and the keys, the menu of an arrow, a circle refused, Delete)",
  engine = "browser",
  app = "pathmap-hub",
  sizes = { { cols = 1400, rows = 1000 } },
  steps = {
    { open = "${link}&view=pathmap", note = "the link of the hub, straight to the competence map" },
    {
      wait = "document.querySelector('" .. box("map-sheet-b") .. "') !== null",
      timeout = 20000,
      note = "paired, the map is drawn",
    },

    -- l on soft, the focus on b: b is to need soft; the arrow to come is drawn dashed
    { focus = box("map-sheet-soft") },
    { press = "l", note = "join the box" },
    { focus = box("map-sheet-b"), note = "the path that is to build on it" },
    {
      wait = "document.querySelector('[data-pathmap-preview]') !== null",
      note = "the arrow to come",
    },
    {
      shot = "joining",
      note = "the join on its way: both boxes outlined, the arrow dashed, the words above the map",
    },
    { press = "Enter", note = "set it, hard" },
    {
      wait = arrow("map-sheet-soft", "map-sheet-b")
        .. "?.classList.contains('hard') === true && "
        .. idle,
      timeout = 15000,
    },

    -- the menu of the arrow: soft
    { focus = hit("map-sheet-soft", "map-sheet-b") },
    { press = "Enter", note = "the menu of the arrow" },
    {
      wait = "document.activeElement?.matches('[data-pathmap-edge-menu] [data-edge-toggle]') === true",
    },
    { shot = "menu", note = "the menu: make soft, remove, open" },
    { press = "Enter", note = "make soft" },
    {
      wait = arrow("map-sheet-soft", "map-sheet-b")
        .. "?.classList.contains('soft') === true && "
        .. idle,
      timeout = 15000,
    },

    -- b dropped on soft would close a circle (soft would build on b, which builds on soft): refused, nothing drawn
    {
      drag = { from = box("map-sheet-b"), to = box("map-sheet-soft") },
      note = "a drop that closes a circle",
    },
    {
      wait = "[...document.querySelectorAll('[role=alert]')].some((el) => el.textContent.includes('requires closes a circle'))",
      timeout = 15000,
      note = "the engine's words",
    },
    { expect = arrow("map-sheet-b", "map-sheet-soft") .. " === null" },

    -- Delete on the arrow takes it away
    { wait = idle, timeout = 15000 },
    { focus = hit("map-sheet-soft", "map-sheet-b") },
    { press = "Delete", note = "take the arrow away" },
    { wait = arrow("map-sheet-soft", "map-sheet-b") .. " === null && " .. idle, timeout = 15000 },
  },
  judge = {
    "while a join is on its way, the box it starts at and the one chosen are outlined and the arrow to come is dashed",
    "the menu of an arrow stands at the arrow, readable, with its first button focused",
  },
}
