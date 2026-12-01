-- The hand check of the tab "Documents" in the real vault and in the window of the app: what no test reaches is the
-- real tasks-vault (its many reports in many areas, forms that differ, attachments), the program of the app itself (a
-- new window from a reference) and the colours of the file view to the eye. What a machine checks runs elsewhere: the
-- sheet TESTS/sheets/reports.sheet.lua (the hub of the tests with the fixture vault, the files of a report included),
-- ui/e2e/reports.spec.ts with axe, the route tests of crates/tasks-hub (report_files) and the web hub
-- (ui/web/hub-report-file.test.mjs).
--   testing sheets step reports-live
return {
  id = "tasks-desktop.reports-live",
  title = "The tab Documents by hand: the real vault, references and new windows in the app, the file view in both themes",
  task = "tasks-desktop/abnahme-reports-ansicht-im-echten-vault-und-im-fenster-der",
  engine = "manual",
  steps = {
    {
      ask = "The installed hub with the real tasks-vault, tab Documents: every report and reference work is listed, also"
        .. " those with a frontmatter or without a day in the name; the filters area and month give what they say?",
    },
    {
      ask = "A report with many references (a catalog of an orchestrator in ALL): a task, a rule and a report reference"
        .. " each jump, a typo stays text, a finished task opens read only?",
    },
    {
      ask = "In the program of the app (not only in a browser): Ctrl+click or a middle click on a reference opens a new"
        .. " window at the right place; a plain click stays in the window?",
    },
    {
      ask = "File view: the CSV of takt/ROADMAP/reports/2026-11-17_spike-zero-copy-rohdaten/ as a table (the switch"
        .. " shows its raw text), a JSON of ALL/rohdaten/ coloured, a picture, an HTML file only as a link into a new tab"
        .. " (it runs no script there); the colours read well in light and in dark?",
    },
    {
      ask = "A code block in a report and in the detail of a task (```json, ```lua, ```yaml) is coloured the same way as"
        .. " a file; one without a language stays plain?",
    },
    {
      ask = "The float of a rule shows the text of the rule; 'open in rules-desktop', where it is built, lands on the"
        .. " rule?",
    },
    {
      ask = "In the installed hub (not the hub of the tests): Options > Engine variables shows RULES_VAULT as set;"
        .. " without the entry a rule id in the reader stays text, after 'Default' and Save it is a link again?",
    },
  },
}
