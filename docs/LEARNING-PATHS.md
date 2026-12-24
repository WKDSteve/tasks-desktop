# Creating a learning path (desktop and web variant)

The desktop app and the web variant mostly **show** learning paths; they are created and edited as files by the engine
(tasks.nvim). A whole path can be made of the text of a draft in the app (below). The full workflow, with checklists for before writing, for every point and for finishing, is one document
for all surfaces:

**[tasks.nvim/docs/LEARNING-PATH-WORKFLOW.md](https://github.com/WKDSteve/tasks.nvim/blob/main/docs/LEARNING-PATH-WORKFLOW.md)**
(local: `$REPOS_DIR/tasks.nvim/docs/LEARNING-PATH-WORKFLOW.md`)

## What this app adds

| Need | Where in the app |
| --- | --- |
| See progress, XP and levels of all paths | tab **Learning plans › Learning paths** (`#view=paths` in the web variant) |
| See which point to learn next | tab **Learning plans**, the view with the next points per running path |
| See paths as a map of competences | **Learning plans › Competence map** (`#view=pathmap`) |
| Set what a path requires | **Learning plans › Competence map**: drag a box onto the path that builds on it, or `l` and the arrow keys; the menu of an arrow makes it hard or soft, or removes it |
| See a badge or image of a path | the path folder's `assets/` (images only from there, `LP-16`) |
| Make a whole path of a draft | **Learning plans › Learning paths › From a draft** (engine capability `path_from_draft`, also the web variant): paste or pick the draft and the area; the engine checks it first (`path-new --from --dry-run`), the findings are shown with line and code (a click selects the line), and **Create the path** is offered only for the text that passed. A draft is at most 100000 characters; a paired phone cannot make a path at all |
| Give the points XP | right-click a point › **XP …**, or **Suggest XP and rewards …** in the path (with ai-desktop): a value and a reason per point and a reward per level, written only when ticked. A draft written by an AI brings the XP itself: `{xp=N}` at the end of a point's line, one per point without children (LEARNING-PATH-WORKFLOW.md) |
| Tick a point, set a reward | the path view; the file is changed by the engine (`node_set`), not by editing text |

## Checks after you made a path (5 minutes in the app)

- [ ] The path appears in the list with the right title, icon and status.
- [ ] Points, XP and the stage list match `tasks path <area>/<slug>`.
- [ ] Badges show as images (not as broken links); a missing badge means a wrong path in `## Level`.
- [ ] Open a **point with an exercise note**: Aufgabe, Erwartet, Nachweis and Ergebnis are readable (format of `tasks-vault/ALL/Lernpunkt-Aufgabenblock-Format-2026-11-23.md`). An exercise point that shows only a title
  is the known gap `tasks.nvim/uebungspunkte-mit-ausformulierter-aufgabe` (click-through to the written-out task).
- [ ] Optional groups (literature) do not count towards "path done".

If something looks wrong here, fix the file, not the app (the app is a view).
