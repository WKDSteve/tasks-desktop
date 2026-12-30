-- Copy text of a task in its formats, into the real clipboard of the machine (the app `exercise-hub` of .testing.lua:
-- its vault is a copy of e2e/fixture/vault in the folder of the run). ui/e2e (copy-format.spec.ts) records what the
-- page hands to navigator.clipboard; this sheet reads what another program would paste: Rich text puts the Markdown
-- and its HTML side by side, Normal the Markdown alone. `clipboard = "real"`: testing.nvim keeps what the clipboard
-- held and puts it back after the run, and runs the browser with a window (headless Chromium keeps a clipboard of its
-- own); on CI the sheet is a reported skip. What still needs a person: how Outlook, Teams and Jira paste the HTML,
-- and Safari (tasks-desktop/abnahme-kopierformate-in-echte-ziele-einfuegen-und-in-safari).

local FLOAT = "aside[data-surface=aside]"
local GROUP = FLOAT .. ' [data-copy-as="body"]'

return {
  id = "tasks.copy-formats-real-clipboard",
  feature = "tasks.copy-formats",
  task = "tasks-desktop/abnahme-kopierformate-in-echte-ziele-einfuegen-und-in-safari",
  title = "tasks-desktop: Copy text puts rich text and the Markdown on the real clipboard",
  engine = "browser",
  app = "exercise-hub",
  clipboard = "real",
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
      wait = "document.querySelector('" .. GROUP .. " button[data-copy-text]') !== null",
      timeout = 20000,
      note = "the float of the task with Copy text",
    },
    { copy = "before the copy", note = "another program copied something" },
    {
      expect = "document.querySelector('"
        .. GROUP
        .. " select[data-copy-format]').value === 'html'",
      note = "Rich text is the format",
    },
    { click = GROUP .. " button[data-copy-text]", note = "Copy text" },
    {
      clipboard = "text",
      match = "^The body of alpha%.\n\n## Plan\n",
      timeout = 8000,
      note = "the Markdown of the body as the plain text beside the HTML",
    },
    {
      clipboard = "html",
      match = "The body of alpha%..-<li",
      note = "the HTML: the paragraph and the list of the plan",
    },
    {
      expect = "(() => { const s = document.querySelector('"
        .. GROUP
        .. " select[data-copy-format]'); s.value = 'raw'; s.dispatchEvent(new Event('change', { bubbles: true })); return s.value === 'raw'; })()",
      note = "Normal",
    },
    { copy = "between the copies", note = "another program copied again" },
    { click = GROUP .. " button[data-copy-text]", note = "Copy text as it is" },
    {
      clipboard = "text",
      match = "^The body of alpha%.\n\n## Plan\n.-%- %[ %] 3%. third %(dropped%)$",
      timeout = 8000,
      note = "the Markdown as it is, to its last line",
    },
  },
  manual = {
    "Paste the rich text into Outlook, Teams and a Jira field: links clickable, list and table kept, code as code",
  },
}
