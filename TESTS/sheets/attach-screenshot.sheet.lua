-- Image > Take a screenshot in the detail of a task with the browser's real getDisplayMedia (the app `exercise-hub` of
-- .testing.lua: its vault is a copy of e2e/fixture/vault in the folder of the run). `media = { "screen" }` makes
-- Chromium share its test screen without its choice of a screen (testing.nvim docs/SHEETS.md), so the sheet checks
-- what follows the choice: the picture is taken, lands in assets/screenshots/ of the task, and the link names it.
-- ui/e2e (app.spec.ts) stands a canvas in for the screen; this sheet takes the browser's own stream. What still needs a
-- person: the browser's choice itself, and that the picture does not show it
-- (tasks-desktop/bildschirmfoto-nimmt-den-auswahldialog-von-chrome-mit, attach-hardware-live).
--   testing sheets step attach-screenshot --headed

local FLOAT = "aside[data-surface=aside]"

return {
  id = "tasks.attach-screenshot",
  feature = "tasks.attach-screenshot",
  task = "tasks-desktop/handtest-anhang-echte-kamera-mikrofon-bildschirm-auswahl-und",
  title = "tasks-desktop: Take a screenshot attaches a PNG of the shared screen to the task, no choice of a screen",
  engine = "browser",
  app = "exercise-hub",
  media = { "screen" },
  sizes = { { cols = 1200, rows = 850 } },
  steps = {
    { open = "${link}&view=list", note = "the link of the hub, the list" },
    {
      wait = "document.querySelector('button.row[data-mark-id=\"lib.nvim/alpha\"]') !== null",
      timeout = 20000,
      note = "paired, the task alpha is listed",
    },
    { click = 'button.row[data-mark-id="lib.nvim/alpha"]', note = "the task alpha" },
    {
      wait = "document.querySelector('" .. FLOAT .. ' details[data-choice="image"]\') !== null',
      timeout = 20000,
      note = "the float of the task with its attach buttons",
    },
    { click = FLOAT .. ' details[data-choice="image"] summary', note = "Image" },
    {
      wait = "(() => { const b = document.querySelector('"
        .. FLOAT
        .. ' button[data-choice-id="image-screenshot"]\'); return b !== null'
        .. " && b.getAttribute('aria-disabled') !== 'true'; })()",
      timeout = 10000,
      note = "Take a screenshot can be chosen",
    },
    { click = FLOAT .. ' button[data-choice-id="image-screenshot"]', note = "Take a screenshot" },
    {
      wait = "/^!\\[screenshot-\\d{8}-\\d{6}\\.png\\]\\(assets\\/screenshots\\/screenshot-\\d{8}-\\d{6}\\.png\\)$/"
        .. ".test(document.querySelector('"
        .. FLOAT
        .. " .attached input')?.value ?? '')",
      timeout = 20000,
      note = "the link of the picture in assets/screenshots/",
    },
    { shot = "attached", note = "the float with the attached picture" },
  },
  judge = { "the float shows the attached screenshot and nothing reads wrong" },
}
