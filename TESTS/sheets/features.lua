-- TESTS/sheets/features.lua -- the functionalities of tasks-desktop as its user meets them that have a test sheet;
-- `testing sheets report` says which ones have a feature sheet (`feature = "<id>"`) and in which state. Data: read with
-- an empty environment like a sheet (testing.nvim docs/SHEETS.md). The browser tests of ui/e2e cover the page itself;
-- a sheet stands here where a check was a hand run before.
return {
  {
    id = "tasks.first-start",
    title = "The first start is in the page: the vault and Neovim chosen in the dialogs of the system, the installation offered",
    docs = "README.md",
  },
  {
    id = "tasks.lists",
    title = "The tab Lists: quick lists of short entries, the first line making the first list, a #word a tag, newest on top, ticked, filtered by the engine, an entry made a task, the done ones deleted in one step",
    docs = "README.md",
  },
  {
    id = "tasks.contact-suggestions",
    title = "The contacts in the meeting form: a name offered with its organisation, one contact fills address and role, a name two contacts have fills nothing; the meetings of a contact by link and by address, the latest first",
    docs = "README.md",
  },
  {
    id = "tasks.exercise-float",
    title = "The task float of an exercise point: inside a wide and a narrow window, its field and buttons in reach, in the light and the dark theme",
    docs = "README.md",
  },
  {
    id = "tasks.attach-screenshot",
    title = "Image > Take a screenshot in the detail of a task: the shared screen becomes a PNG in assets/screenshots/ of the task, and its link is filled in",
    docs = "README.md",
  },
  {
    id = "tasks.copy-formats",
    title = "Copy text of a task as rich text (HTML beside the Markdown) or as it is, into the real clipboard",
    docs = "README.md",
  },
  {
    id = "tasks.meetings-make",
    title = "A meeting from a quick line of the palette: nothing written before Create, its cover, a recording, a document; a meeting that is over opens on its result, is ticked and done",
    docs = "README.md",
  },
  {
    id = "tasks.task-calendar",
    title = "The task calendar (open and finished tasks on the day of the date chosen: made, finished, due, start, changed, reminder; tiles, a density for the year, a range of one's own) and the timeline actual (made to finished or today, with the plan above and the days)",
    docs = "README.md",
  },
  {
    id = "tasks.worktime",
    title = "Worktime: the hours of work per day of a week, a month and the year (a heatmap) as the engine sums them, absences marked, and the plan of a day in quarter hours, where a click or a drag makes an entry, switched to its week (seven columns) or its month (the entries of each day listed)",
    docs = "README.md",
  },
  {
    id = "tasks.time-travel",
    title = "The time travel of the timeline actual: a player that plays the history of the filter (made, finished, open) from the first day of a period to today, held at today, with steps, a scrubber, Play and Hold and the keys",
    docs = "README.md",
  },
  {
    id = "tasks.phone-login-busy",
    title = "The phone page against a hub with too many logins (429): said as such, not as offline, not the pairing screen, and back by itself after the minute of the guard",
    docs = "README.md",
  },
  {
    id = "tasks.path-levels",
    title = "The levels of a learning path set in a form: written to ## Level with a badge and rewards, refused by the engine, the XP of a promoted task",
    docs = "README.md",
  },
  {
    id = "tasks.learning-paths",
    title = "A learning path ticked and undone, a point set not applicable or blocked with its reason, a change of the file by another program kept, a point promoted to a task finished as seen",
    docs = "README.md",
  },
  {
    id = "tasks.learning-paths-looks",
    title = "The learning paths in light and dark as screenshots: every state of a point, the focus ring on a mark and on the menu button of a point",
    docs = "README.md",
  },
  {
    id = "tasks.images-looks",
    title = "The pictures in a task and a learning path in light and dark as screenshots: a photo, a drawing, a missing picture, icon and cover, the picture larger on a click, two badges",
    docs = "README.md",
  },
  {
    id = "tasks.path-marks",
    title = "What a learning path draws of a point beyond its mark: an optional group muted with its own figures, the links of a reading point as chips, an exercise that needs a result opens the task float instead of a tick",
    docs = "README.md",
  },
  {
    id = "tasks.learn-steps",
    title = "Three views of the tab Lernpläne: the next learning step (cards, keys, the safety question, the machine filter), the learning time (planned against done hours, the sessions) and notes & sources (the engine's search, a hit opens its point)",
    docs = "README.md",
  },
  {
    id = "tasks.learn-figures",
    title = "The figures of the tab Lernpläne: the overview with its period (today to year) against the period before, in words and a mark, and its bars as a table; the statistics over days of one's own, per path, the learning days",
    docs = "README.md",
  },
  {
    id = "tasks.pathmap",
    title = "The competence map of the learning paths: boxes by stage, frames of projects, the arrows of requires, a circle and a ghost; finished ones hidden, the list, a box opens its path",
    docs = "README.md",
  },
  {
    id = "tasks.learn-tab",
    title = "The tab Learning plans of the menu bar: after View, the views of the learning plans that are there, the dot of the view shown, a link to a view not built yet",
    docs = "README.md",
  },
  {
    id = "tasks.stats-views",
    title = "The views of the statistics in the tab Check: overview, areas, history and figures, each with its cards and its link, the dot of the view shown",
    docs = "README.md",
  },
  {
    id = "tasks.stats-tiles",
    title = "The statistics in use: the filter bar folded, a status chosen, the cut by tag with the further tags, a stack opened in the list, a tile hidden and brought back",
    docs = "README.md",
  },
  {
    id = "tasks.saved-filters",
    title = "Saved filters: the whole filter of the bar (with the search words) kept under a name in one tab, loaded in another (the board's strip), the address carrying the same filter, deleted after asking",
    docs = "README.md",
  },
  {
    id = "tasks.learn-views",
    title = "Badges, rewards, competence catalogue and evidence of all learning paths: earned and open badges, a reward granted and taken back, a field with its stage and paths, evidence by field",
    docs = "README.md",
  },
  {
    id = "tasks.reports",
    title = "The tab Documents: the reports and the reference works of the vault in their views, filtered by area, month and words; a document read with the references the engine names as links to tasks, other documents and files, Back; the files of a document in the file view (CSV as a table, JSON coloured, a picture, a PDF or an HTML file only into a new tab), code blocks coloured",
    docs = "README.md",
  },
  {
    id = "tasks.web-rules",
    title = "The page keeps the web rules of its controls: 24 px under a mouse, 44 px under a finger, fields of 16 px in the detail and the vaults dialog, translate=no on commands, keys and ids",
    docs = "README.md",
  },
}
