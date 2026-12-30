-- The tab "Documents" in the page against a hub with a vault and the real engine (the app `reports-hub` of .testing.lua:
-- a copy of the fixture vault in a folder of the run with the files of tools/sheet-reports-vault.mjs: two reports of
-- lib.nvim in two months, one of cascade.nvim, a reference work, files beside the newest report: CSV, JSON, a picture,
-- a PDF and an HTML file for the file view), step by step:
--   testing sheets step reports --headed
-- The steps go by data attributes, not by words: the page speaks the language of the browser. The browser tests
-- ui/e2e/reports.spec.ts check the same against the test hub of the e2e run, with axe; what only eyes show (the text
-- of a report as it reads, a reference against the text around it) stays in the judgement below.

local A = "lib.nvim"
local SPIKE = A .. "/2026-11-17_reports-sheet-spike"
local OLDER = A .. "/2026-10-30_reports-sheet-older"
local STATUS = A .. "/ref/reports-sheet-status"
local OTHER = "cascade.nvim/2026-11-02_reports-sheet-other"
local FILES = A .. "/ROADMAP/reports/reports-sheet-spike-daten"
-- the folder named like the newest report: the engine lists its files below the text
local BESIDE = A .. "/ROADMAP/reports/2026-11-17_reports-sheet-spike-dateien"
local function q(selector)
  return "document.querySelector('" .. selector .. "')"
end
local function rows()
  return "[...document.querySelectorAll('[data-report]')].map((b) => b.dataset.report).join(',')"
end
local function text()
  return "(" .. q("[data-report-text]") .. "?.textContent ?? '')"
end

return {
  id = "tasks.reports",
  feature = "tasks.reports",
  task = "tasks-desktop/reports-ansicht-mit-liste-leser-und-spruengen",
  title = "tasks-desktop: the tab Documents (reports and reference works from the engine; filters, a report read with its references as links, a jump to another report and Back, a task in its float)",
  engine = "browser",
  app = "reports-hub",
  sizes = { { cols = 1400, rows = 1000 } },
  steps = {
    -- the list of the reports
    { open = "${link}&view=reports", note = "the link of the hub, straight to the reports" },
    {
      wait = q('[data-report="' .. SPIKE .. '"]') .. " !== null",
      timeout = 20000,
      note = "paired, the reports of the vault are listed",
    },
    { click = "[data-reports-all-months]", note = "not only the month it starts with" },
    {
      expect = rows() .. " === '" .. OTHER .. "," .. SPIKE .. "," .. OLDER .. "'",
      note = "by area, then newest first; the reference work is not among them",
    },
    { shot = "list", note = "the list with its filters" },

    -- a filter: the month
    {
      expect = "(() => { const m = "
        .. q("[data-reports-month]")
        .. "; m.value = '2026-10'; m.dispatchEvent(new Event('change', { bubbles: true })); return true; })()",
      note = "the month October",
    },
    { wait = rows() .. " === '" .. OLDER .. "'", timeout = 5000, note = "only the older report" },
    {
      expect = "(() => { const m = "
        .. q("[data-reports-month]")
        .. "; m.value = ''; m.dispatchEvent(new Event('change', { bubbles: true })); return true; })()",
      note = "every month again",
    },
    { wait = rows() .. " === '" .. OTHER .. "," .. SPIKE .. "," .. OLDER .. "'", timeout = 5000 },

    -- a report read
    { click = '[data-report="' .. SPIKE .. '"]', note = "the newest report of lib.nvim" },
    {
      wait = text() .. ".includes('Reports sheet spike')",
      timeout = 10000,
      note = "read by the engine",
    },
    {
      expect = "[...document.querySelectorAll('[data-report-reader] a[data-ref-kind]')].map((a) => a.dataset.refKind).join(',') === 'task,rule,report,report,file,commit,report'",
      note = "the task, the rule, the two documents, the data file, the commit and the id of the reference work in the text are links (the engine's table)",
    },
    {
      expect = text()
        .. ".includes('lib.nvim/alpah-reports-sheet') && "
        .. text()
        .. ".includes('other.nvim@5e6f7a8') && "
        .. "[...document.querySelectorAll('[data-report-reader] a[data-ref-kind]')].every((a) => !a.textContent.includes('other.nvim'))",
      note = "the typo and a commit of a repository commit-links.json does not name stay text",
    },
    {
      expect = "(() => { const a = "
        .. q('[data-report-reader] a[data-ref-kind="commit"]')
        .. "; return a.textContent === 'tasks.nvim@1a2b3c4' && a.target === '_blank' && a.rel.includes('noopener')"
        .. " && a.href === 'https://github.com/octo-org/tasks.nvim/commit/1a2b3c4' })()",
      note = "the commit of tasks.nvim leads to its page on GitHub, in a new tab",
    },
    { shot = "reader", note = "the report as it reads, with its references" },

    -- another report, and Back
    {
      click = '[data-report-reader] a[data-ref-kind="report"]',
      note = "the older report in the reader",
    },
    { wait = text() .. ".includes('The older text of the reports sheet')", timeout = 10000 },
    { click = "[data-report-back]", note = "Back" },
    {
      wait = text() .. ".includes('Reports sheet spike')",
      timeout = 10000,
      note = "the report before",
    },

    -- the files beside it in the file view
    { click = '[data-report-reader] a[data-ref-kind="file"]', note = "the data file" },
    {
      wait = "[...document.querySelectorAll('[data-report-file=\""
        .. FILES
        .. "/a.csv\"] th')].map((th) => th.textContent).join(',') === 'step,ms'",
      timeout = 10000,
      note = "the CSV as a table, read by the hub",
    },
    { shot = "file-csv", note = "the CSV as a table" },
    {
      click = '[data-report-file-open="' .. BESIDE .. '/m.json"]',
      note = "the JSON of the list of files",
    },
    {
      wait = q('[data-report-file="' .. BESIDE .. '/m.json"] .tok-key')
        .. "?.textContent === '\"step\"'",
      timeout = 10000,
      note = "coloured as runs: a key",
    },
    { shot = "file-json", note = "the JSON coloured" },
    { click = '[data-report-file-open="' .. BESIDE .. '/p.svg"]', note = "the picture" },
    {
      -- a file named .svg is only a background in the file view of the kit, never an <img> to open in a tab of its own
      -- (tasks-desktop@4b7abdc7, docs/SECURITY.md "Images of an item")
      wait = "(() => { const e = "
        .. q('[data-report-file="' .. BESIDE .. '/p.svg"] .file-image')
        .. "; return !!e && getComputedStyle(e).backgroundImage.startsWith('url(\"blob:') && e.getBoundingClientRect().width > 0"
        .. " && "
        .. q("[data-report-file] img")
        .. " === null })()",
      timeout = 10000,
      note = "drawn as the background of an element from a blob: of the page, no <img>",
    },
    { click = '[data-report-file-open="' .. BESIDE .. '/paper.pdf"]', note = "the PDF" },
    {
      wait = "(() => { const a = "
        .. q('[data-report-file] a[target="_blank"]')
        .. "; return !!a && a.href.startsWith('blob:') && a.rel.includes('noopener') })()",
      timeout = 10000,
      note = "only a link into a new tab",
    },
    { click = '[data-report-file-open="' .. BESIDE .. '/page.html"]', note = "the HTML file" },
    {
      wait = "(() => { const a = "
        .. q('[data-report-file] a[target="_blank"]')
        .. "; return !!a && a.href.startsWith('blob:') && "
        .. q("[data-report-file] iframe, [data-report-file] script")
        .. " === null })()",
      timeout = 10000,
      note = "only a link into a new tab as well, nothing of it in the page",
    },
    { click = "[data-report-file-close]", note = "back to the text" },
    { wait = text() .. ".includes('Reports sheet spike')", timeout = 10000 },

    -- the rule in its float (the engine got the rules-vault of the run: engine_vars of the hub)
    { click = '[data-report-reader] a[data-ref-kind="rule"]', note = "the rule RSH-01" },
    {
      wait = q('dialog[data-rule-float="RSH-01"][open] [data-rule-text]') .. " !== null",
      timeout = 10000,
      note = "its float with the text the engine read",
    },
    { shot = "rule-float", note = "the rule over the reader" },
    { click = "[data-rule-close]", note = "Close" },
    { wait = q("dialog[data-rule-float][open]") .. " === null", timeout = 5000 },

    -- the open task
    { click = '[data-report-reader] a[data-ref-kind="task"]', note = "the task lib.nvim/alpha" },
    { wait = q("[data-task-detail]") .. " !== null", timeout = 10000, note = "the task" },
    { shot = "task-float", note = "the task beside the list" },

    -- the reference works
    {
      expect = "(location.hash = '#view=references', true)",
      note = "the reference works (the same page: the link pairs only once)",
    },
    {
      wait = rows() .. " === '" .. STATUS .. "'",
      timeout = 20000,
      note = "only the reference work",
    },
    { click = '[data-report="' .. STATUS .. '"]' },
    { wait = text() .. ".includes('Stand 2026-11-20')", timeout = 10000 },
    { shot = "reference", note = "a reference work read" },

    -- the id of a reference work in running text (tasks.nvim aa63e75) is a link to it
    {
      expect = "(location.hash = '#view=reports&report=" .. SPIKE .. "', true)",
      note = "the newest report again",
    },
    { wait = text() .. ".includes('Reports sheet spike')", timeout = 10000 },
    {
      expect = "(() => { const a = [...document.querySelectorAll('[data-report-reader] a[data-ref-kind=\"report\"]')].find((x) => x.textContent === '"
        .. STATUS
        .. "'); if (!a) return false; a.click(); return true; })()",
      note = "a click on the id in the text, not on the link [the status]",
    },
    {
      wait = text() .. ".includes('Stand 2026-11-20') && location.hash.includes('view=references')",
      timeout = 10000,
      note = "the reference work in its view",
    },
  },
  judge = {
    "the list reads as a list of documents: title, area and day of each, the filters above it",
    "the report reads like the Markdown it is (headings, the table, code), at the width of a page",
    "a reference that is a link looks like a link and says what it leads to; the typo and the commit of other.nvim look like the text around them",
    "Back says where it goes; the task stands docked beside the list as anywhere else",
    "the file view: the CSV reads as a table, the JSON in colours that tell key, string, number and literal apart, the"
      .. " picture whole; the PDF and the HTML file say that they open in a new tab",
  },
}
