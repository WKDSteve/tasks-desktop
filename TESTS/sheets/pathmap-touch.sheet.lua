-- The competence map on a touch screen: the grip of a box dragged by a finger onto another box sets what it builds on.
-- Against the hub and vault of pathmap-edit (the app `pathmap-hub` of .testing.lua), step by step:
--   testing sheets step pathmap-touch --headed
-- The browser is a touch screen (`touch = true`), the finger itself is the pointer events the grip listens to. How well
-- the grip is hit by a real thumb, and whether the page stays still under it, stay in the hand run
-- tasks-desktop/abnahme-runde-tasks-desktop-lernpfade-und-barrierefreiheit.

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
local idle = "document.querySelector('section.pathmap')?.getAttribute('aria-busy') === 'false'"

--- The grip of the box `from` pulled by a finger onto the middle of the box `to`.
local function pull(from, to)
  return "(() => { const grip = document.querySelector('"
    .. box(from)
    .. " .grip'); const target = document.querySelector('"
    .. box(to)
    .. "'); target.scrollIntoView({ block: 'center', inline: 'center' }); "
    .. "const mid = (el) => { const r = el.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; }; "
    .. "const finger = (at) => ({ bubbles: true, button: 0, pointerId: 1, pointerType: 'touch', isPrimary: true, ...at }); "
    .. "const a = mid(grip); const b = mid(target); "
    .. "grip.dispatchEvent(new PointerEvent('pointerdown', finger(a))); "
    .. "grip.dispatchEvent(new PointerEvent('pointermove', finger({ clientX: (a.clientX + b.clientX) / 2, clientY: (a.clientY + b.clientY) / 2 }))); "
    .. "grip.dispatchEvent(new PointerEvent('pointermove', finger(b))); "
    .. "grip.dispatchEvent(new PointerEvent('pointerup', finger(b))); return true; })()"
end

return {
  id = "tasks.pathmap-touch",
  feature = "tasks.pathmap",
  task = "tasks-desktop/abnahme-runde-tasks-desktop-lernpfade-und-barrierefreiheit",
  title = "tasks-desktop: the competence map on a touch screen (the grip of a box pulled onto another sets a requirement)",
  engine = "browser",
  app = "pathmap-hub",
  touch = true,
  sizes = { { cols = 1400, rows = 1000 } },
  steps = {
    { open = "${link}&view=pathmap", note = "the link of the hub, straight to the competence map" },
    {
      wait = "document.querySelector('" .. box("map-sheet-b") .. "') !== null",
      timeout = 20000,
      note = "paired, the map is drawn",
    },
    { expect = "matchMedia('(pointer: coarse)').matches", note = "a touch screen" },
    {
      expect = "getComputedStyle(document.querySelector('"
        .. box("map-sheet-soft")
        .. " .grip')).touchAction === 'none'",
      note = "a finger on the grip does not scroll the page",
    },
    { expect = arrow("map-sheet-soft", "map-sheet-b") .. " === null" },
    { shot = "grips", note = "the boxes with their grips" },
    { expect = pull("map-sheet-soft", "map-sheet-b"), note = "soft pulled onto b" },
    {
      wait = arrow("map-sheet-soft", "map-sheet-b")
        .. "?.classList.contains('hard') === true && "
        .. idle,
      timeout = 15000,
      note = "b builds on soft now, hard",
    },
  },
  judge = {
    "the grip of a box is big and clear enough to be hit with a thumb, and stands apart from the box's words",
  },
}
