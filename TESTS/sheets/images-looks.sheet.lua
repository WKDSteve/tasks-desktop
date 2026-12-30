-- How the pictures look, as screenshots in both themes with a verdict for the person who reads them: a task in folder
-- form with a raster picture wider than its column, a drawing, a picture that is gone, an icon beside the title and a
-- cover (the picture larger on a click), and a learning path with a cover, a drawing at a point and two badges, one of
-- them reached (the app `images-hub` of .testing.lua; tools/sheet-images-vault.mjs draws the pictures), step by step:
--   testing sheets step images-looks --headed
-- What the other tests check is what the page does with a picture (ui/e2e/images.spec.ts: the address of a drawing is
-- sealed, a missing one is said, nothing of a malicious SVG runs; ui/e2e-web/images.spec.ts in three browsers); this
-- sheet only looks. The steps go by the structure of the page, not by its words: the page speaks the language of the
-- browser. The window of the installed app and a real screen stay in the hand run
-- tasks-desktop/abnahme-bilder-icon-und-cover-im-echten-fenster-und-im-web-t.

local TASK = "lib.nvim%2Fimages-look"
local PATH = "lib.nvim/images-look-path"

--- The picture of the prose of the task named by its alt text, as a JS expression (null while it is not there).
---@param alt string
---@return string
local function picture(alt)
  return 'document.querySelector(\'[data-task-detail] .prose [role="img"][aria-label="'
    .. alt
    .. '"], [data-task-detail] .prose img[alt="'
    .. alt
    .. "\"]')"
end

--- Both themes, each with the task, the picture shown larger, and the path.
---@param scheme string
---@return table
local function looks(scheme, first)
  return {
    { scheme = scheme },
    first and {
      open = "${link}&view=paths",
      note = "the view of the learning paths (the first start of the page)",
    } or {
      expect = "(() => { location.hash = '#view=paths'; return true; })()",
      note = "the view of the learning paths (the page follows its address)",
    },
    {
      wait = "document.querySelector('button[data-path=\"" .. PATH .. "\"]') !== null",
      timeout = 20000,
      note = "the path with pictures is listed",
    },
    { click = 'button[data-path="' .. PATH .. '"]' },
    {
      wait = "document.querySelector('.path .cover img')?.complete === true && document.querySelector('li.reached img') !== null",
      timeout = 15000,
      note = "its cover and its badges are drawn",
    },
    { shot = "path-" .. scheme },
    {
      expect = "(() => { location.hash = '#view=list&task=" .. TASK .. "'; return true; })()",
      note = "the task with its pictures, in the "
        .. scheme
        .. " theme (the page follows its address)",
    },
    {
      wait = "[...document.querySelectorAll('aside, main, body *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Images look' && e.getBoundingClientRect().width > 0) !== undefined",
      timeout = 15000,
      note = "the list shows the task",
    },
    {
      expect = "(() => { [...document.querySelectorAll('aside, main, body *')].find((e) => e.children.length === 0 && e.textContent.trim() === 'Images look' && e.getBoundingClientRect().width > 0).click(); return true; })()",
      note = "a click on the task",
    },
    {
      wait = picture("A photo")
        .. "?.complete === true && "
        .. picture("A photo")
        .. ".naturalWidth === 640",
      timeout = 20000,
      note = "the raster picture is drawn from its folder",
    },
    {
      wait = "document.querySelector('[data-task-detail] .prose').textContent.includes('Gone picture')"
        .. " && document.querySelector('[data-task-detail] .cover img')?.complete === true"
        .. " && document.querySelector('[data-task-detail] .title-line [data-icon=\"own\"] img') !== null",
      timeout = 15000,
      note = "the missing picture is said, the cover and the icon are there",
    },
    {
      expect = "(() => { const p = "
        .. picture("A photo")
        .. "; const col = document.querySelector('[data-task-detail] .prose');"
        .. " return p.getBoundingClientRect().width <= col.getBoundingClientRect().width + 1; })()",
      note = "the picture is no wider than its column",
    },
    {
      expect = "(() => { document.querySelector('[data-task-detail] .prose').scrollIntoView({ block: 'center' }); return true; })()",
      note = "the text of the task scrolled into view",
    },
    { shot = "task-" .. scheme },
    {
      expect = "(() => { const b = [...document.querySelectorAll('[data-task-detail] .prose button')].find((e) => (e.getAttribute('aria-label') || '').includes('A drawing') || e.querySelector('[aria-label=\"A drawing\"], img[alt=\"A drawing\"]') !== null); b.click(); return true; })()",
      note = "a click on the drawing",
    },
    {
      wait = "document.querySelector('dialog [data-viewer-image]') !== null",
      timeout = 10000,
      note = "the picture shown larger",
    },
    { shot = "larger-" .. scheme },
    { press = "Escape", note = "closed again" },
    { wait = "document.querySelector('[data-viewer-image]') === null", timeout = 5000 },
  }
end

local steps = {}
local function append(more)
  for i = 1, #more do
    steps[#steps + 1] = more[i]
  end
end
append(looks("light", true))
append(looks("dark"))

return {
  id = "tasks.images-looks",
  feature = "tasks.images-looks",
  task = "tasks-desktop/testblatt-bilder-browser-bilder-im-text-vergroessern-icon-un",
  title = "tasks-desktop: pictures in a task and a learning path (a photo, a drawing, a missing picture, icon and cover, the picture larger, two badges) in light and dark as screenshots with a verdict",
  engine = "browser",
  app = "images-hub",
  sizes = { { cols = 1200, rows = 900 } },
  steps = steps,
  judge = {
    "no picture in the text is larger than its column allows, and the raster picture is sharp (its stripes are crisp, not blurred or stretched)",
    "the line for the picture that is gone is readable in both themes",
    "the icon stands beside the title, aligned with its text, and the cover is not distorted",
    "the picture shown larger is centered with a legible backdrop, in both themes",
    "the badge that is not reached is clearly paler than the reached one, and the contrast holds in dark",
  },
}
