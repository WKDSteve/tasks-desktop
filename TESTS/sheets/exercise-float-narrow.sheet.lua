-- The task float of an exercise point in the light and the dark theme, in a wide and a narrow window (the app
-- `exercise-hub` of .testing.lua: tools/sheet-exercise-vault.mjs), step by step:
--   testing sheets step exercise-float-narrow --headed
-- ui/e2e/learn-exercise.spec.ts checks what the float does (open, the result required, written by the engine, Escape);
-- this sheet checks how it lies in the window: nothing past its edges, the result field and both buttons in view, and a
-- picture of each theme for the person who judges how it reads. Nothing is written.

local FLOAT = "dialog[data-exercise][open]"

-- The float and the page fit the window: no horizontal scrolling, the float inside the viewport.
local FITS = "(() => { const d = document.querySelector('"
  .. FLOAT
  .. "'); if (!d) return false; const r = d.getBoundingClientRect();"
  .. " return r.left >= 0 && r.right <= window.innerWidth + 0.5"
  .. " && document.documentElement.scrollWidth <= window.innerWidth; })()"

-- An element of the float can be seen without scrolling the page: inside the viewport (the float may scroll itself).
local function in_view(selector)
  return "(() => { const e = document.querySelector('"
    .. FLOAT
    .. " "
    .. selector
    .. "'); if (!e) return false; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect();"
    .. " return r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight + 0.5 && r.left >= 0"
    .. " && r.right <= window.innerWidth + 0.5; })()"
end

return {
  id = "tasks.exercise-float-narrow",
  feature = "tasks.exercise-float",
  task = "tasks-desktop/abnahme-aufgaben-float-der-lernpunkte-in-dunkel-schmalem",
  title = "tasks-desktop: the task float of an exercise point fits a narrow window (400 px), in the light and the dark theme",
  engine = "browser",
  app = "exercise-hub",
  sizes = { { cols = 400, rows = 800 } },
  steps = {
    { scheme = "light" },
    { open = "${link}&view=paths", note = "the link of the hub, the learning paths" },
    {
      wait = "document.querySelector('button[data-path=\"lib.nvim/sheet-exercise\"]') !== null",
      timeout = 20000,
      note = "paired, the path is listed",
    },
    { click = 'button[data-path="lib.nvim/sheet-exercise"]', note = "the path" },
    {
      wait = "document.querySelector('li[data-point=\"ls\"] button.title-open') !== null",
      timeout = 15000,
      note = "its learning points",
    },
    { click = 'li[data-point="ls"] button.title-open', note = "the title of the exercise point" },
    {
      wait = "document.querySelector('" .. FLOAT .. "') !== null",
      timeout = 10000,
      note = "the float",
    },
    {
      expect = "['aufgabe', 'fertig', 'nachweis'].every((k) => document.querySelector('"
        .. FLOAT
        .. " [data-part=\"' + k + '\"]')?.textContent.trim().length > 0)",
      note = "task, done when and proof are shown",
    },
    { expect = FITS, note = "the float lies inside the window, the page does not scroll sideways" },
    { expect = in_view("textarea"), note = "the result field can be reached" },
    {
      expect = in_view("[data-exercise-learned]"),
      note = "'Save and mark as learned' can be reached",
    },
    { expect = in_view("[data-exercise-close]"), note = "'Close' can be reached" },
    { shot = "float-light" },
    { scheme = "dark" },
    { expect = FITS, note = "the same in the dark theme" },
    { shot = "float-dark" },
    -- The pointer still rests where the title was clicked, and the float may now lie under it: on the result field the
    -- hint popup of its form opens, and the first Escape closes that popup, not the float (WCAG 1.4.13, appkit-ui
    -- tooltip.ts). The pointer goes to the float's heading (no hint) and the popup is waited away before Escape.
    {
      hover = "#exercise-title",
      note = "the pointer on the heading of the float, off the result field",
    },
    {
      wait = "(() => { const t = document.querySelector('.hint-tip'); return t === null || t.hidden; })()",
      timeout = 2000,
      note = "no hint popup is open",
    },
    { press = "Escape", note = "closed" },
    { wait = "document.querySelector('" .. FLOAT .. "') === null", timeout = 5000 },
  },
  judge = {
    "light and dark: the text of the float reads well, task, done when and proof are told apart",
    "narrow: the float fills the window without cutting text, the buttons are large enough to hit",
  },
}
