-- What a screen reader gets from the view of the learning paths, in the real window of the shell (crates/tasks-app,
-- WebView2) through UI Automation, app `uia-window` of .testing.lua:
--   testing sheets run --sheet learning-paths-a11y
-- Checked here:
-- * a learning project above its paths says its figures, expanded and collapsed, and keeps the focus; one without a path
--   says so, the other paths have a head of their own, and the way to the page of the project names the project
-- * a mark names its point, its state and what a click does, before and after a tick
-- * the button that folds a point says expanded and collapsed and keeps the focus (a step cannot ask that the
--   points below it are gone: PathsView.dom.test.ts does; the same for the paths of a folded project: ui/e2e/paths.spec.ts)
-- * More of a point says collapsed and expanded, and after Escape, Cancel and Save in the note the focus is on it again
-- How that sounds is a person's: learning-paths-live. The same names and the focus in the DOM: PathsView.dom.test.ts.
-- Needs sheet-driver of appkit at level 3 (`focus`, folds, keys into a web page), else it is a reported skip; not part of
-- the CI (a desktop).
return {
  id = "tasks-desktop.learning-paths-a11y",
  title = "Learning paths: names, expanded and collapsed, and the focus as a screen reader gets them",
  task = "tasks-desktop/desktop-testblatt-lernpfade-namen-der-haken-erweitert-reduzi",
  engine = "desktop",
  app = "uia-window",
  sizes = { { cols = 1280, rows = 860 } },
  steps = {
    { wait = "Way to the path", timeout = 40000, note = "the start page of the own hub, paired" },
    { click = "Way to the path", note = "the task that waits for the path" },
    { wait = "lib.nvim/points-sheet", timeout = 10000 },
    { click = "lib.nvim/points-sheet", note = "its button to the path" },
    { press = "Escape", note = "the task lies over the path" },
    {
      wait = { name = "Tick point: open. Click: tick as learned" },
      timeout = 10000,
      note = "a mark says point, state and what a click does",
    },

    {
      expect = { name = "Course sheet 0 of 1 paths finished · 0 %", state = "expanded" },
      note = "the learning project",
    },
    { click = "Course sheet 0 of 1 paths finished · 0 %" },
    {
      expect = {
        name = "Course sheet 0 of 1 paths finished · 0 %",
        state = "collapsed",
        focus = true,
      },
    },
    { click = "Course sheet 0 of 1 paths finished · 0 %" },
    {
      expect = {
        name = "Course sheet 0 of 1 paths finished · 0 %",
        state = "expanded",
        focus = true,
      },
    },
    { expect = "Project page of Course sheet", note = "its content is back" },
    {
      expect = { name = "Bare sheet No learning path yet", state = "expanded" },
      note = "one without a path",
    },
    { expect = { contains = "In no learning project" }, note = "the head of the other paths" },

    { expect = { name = "Fold Points sheet", state = "expanded" } },
    { click = "Fold Points sheet" },
    { expect = { name = "Unfold Points sheet", state = "collapsed", focus = true } },
    { click = "Unfold Points sheet" },
    { expect = { name = "Fold Points sheet", state = "expanded", focus = true } },
    { expect = "Tick point: open. Click: tick as learned", note = "the points are back" },

    { expect = { name = "More for Tick point", state = "collapsed" } },
    { click = "More for Tick point" },
    { wait = "Add a note" },
    { click = "Add a note" },
    { wait = "Save note" },
    { expect = { name = "More for Tick point", focus = false }, note = "the field has the focus" },
    { press = "Escape" },
    {
      expect = { name = "More for Tick point", state = "collapsed", focus = true },
      note = "after Escape",
    },

    { click = "More for Tick point" },
    { wait = "Add a note" },
    { click = "Add a note" },
    { wait = "Save note" },
    { click = "Cancel" },
    {
      expect = { name = "More for Tick point", state = "collapsed", focus = true },
      note = "after Cancel",
    },

    { click = "More for Tick point" },
    { wait = "Add a note" },
    { click = "Add a note" },
    { wait = "Save note" },
    { fill = "Note of Tick point", value = "Read by a screen reader" },
    { click = "Save note" },
    { wait = { contains = "Read by a screen reader" }, timeout = 15000 },
    { wait = { name = "More for Tick point", focus = true }, timeout = 15000, note = "after Save" },

    { click = "Tick point: open. Click: tick as learned" },
    {
      wait = { name = "Tick point: learned. Click: set open again", focus = true },
      timeout = 15000,
      note = "the name says the new state, and the focus stays on the mark",
    },
    { shot = "end" },

    { click = "Project page of Course sheet" },
    { wait = "All plans", timeout = 10000, note = "the page of the project" },
    { expect = { contains = "Course sheet" }, note = "of this one" },
  },
}
