# Saved views

A saved view shows the **open tasks of a vault grouped by one field**: as columns side by side, as a list of sections
that fold, or as a matrix of two fields. The view is a plain file of the vault, `<area>/ROADMAP/views/<slug>.md`, so it
is the same on every machine (a pull that brings or changes one shows it in the tab without a reload). The tab is
**Saved views** (`g v`, *Tasks › More views*, or `View: <name>` in the palette). This page adds workflows and examples to the
paragraph **Views** of the [README](../README.md); the README stays the full reference.

## What it is, and what it is not

- **Not the board.** The board is the built-in view of the views: columns by status, with its own order and runs. It has
  a tab of its own (`g b`), cannot be deleted and has no file; the saved ones are the rows of *Saved views* in the side bar.
- **Look or keep.** *Open as a view* only looks (a view with no file: "Not saved: a view to look with"); *Save as view*
  makes it a file of the vault. A view you only look with is never written.
- **What a file keeps:** a name, the area it lives in, the field to group by, the form (columns, list or matrix), a
  second field for the rows of a matrix, the groups you folded, and, if you like, what the view selects (areas,
  statuses, who, kinds, tags, plans, projects).

## Three ways to make one

1. **New view.** In the bar of the views press *New view*. Give it a name, the area it is kept in (*Kept in area*), the
   field (*Group by*) and the form (*Show as*: Columns, List or Matrix; a matrix also asks for *Rows*). *Take the filter
   of the list* copies the current filter of the list as what the view selects. The form shows *This is what you
   create* before you confirm.
2. **From a task, an area or a plan.** Right click (or the menu key, or `Shift`+`F10`) on a task of the list, an area of
   the overview, the plan chosen in the Plan view or a group of a view and choose *Open as a view*: the same tasks as
   columns or a list, or grouped by a field. Then *Save as view* keeps it.
3. **From the palette.** *View: group the list by …* takes the list as it is filtered now and groups it by the field you
   pick; *Save as view* keeps that too.

A name, field and form can be changed in place afterwards, and every change, making and deleting included, can be
taken back.

## Three examples

The files below were written by the engine itself (`tasks_nvim.views`, the code behind the app's *New view*) in a scratch
vault, with the fields and forms that `GET /api/tasks/groupings` lists.

### Triage by tag

Goal: sort what comes in by tag.

```markdown
---
title: Triage by tag
display: columns
group_by: tags
created: 2026-12-19
updated: 2026-12-19
---
```

Drag a card to another column and the tag it leaves goes and the one it enters comes. Hold `Ctrl` while dragging (or
`Shift`+`Alt` with `h` `l` on the card) to keep the old tag as well. A marked card takes the other marked cards of the
view along, and what the engine refuses is said in its words.

### Priority by area

Goal: see where the urgent work piles up.

```markdown
---
title: Priority by area
display: matrix
group_by: area
group_by2: prio
created: 2026-12-19
updated: 2026-12-19
---
```

Every area is a column, every priority a row; a cell shows how many tasks have both, and a click on the number lists
them. A card of that list dragged onto another cell (or `Shift` with `h` `l` for the column and `j` `k` for the row)
writes both fields in one change. A matrix does not move the area.

### Open documentation work of one area

Goal: a short list of what is still to do in one area.

```markdown
---
title: Open docs work
display: list
group_by: status
sel_areas: [demo]
sel_statuses: [open, blocked]
sel_tags: [docs]
created: 2026-12-19
updated: 2026-12-19
---
```

The easy way to make it: filter the list to the area, the statuses and the tag, then *New view* with *Take the filter
of the list*, or the palette entry and *Save as view*.

## Limits

- Part of the filter is not kept by a view: *Without tag* and *Claimed* (the view selects tags, it does not exclude),
  ranges, dates and reminders. Making a view from such a filter leaves them out, and the form says so.
- The derived fields (readiness) cannot be dragged, and a field that every task has cannot be taken away.
- A view grouped by area moves a card to another area as a **move of the file**: the engine is asked first, and the
  dialog says what it does (the new id, the places that follow, a taken name, a change of the data class). Only the
  confirmation moves it.
- Learning tasks can be left out of the views (*Options > Lists … > Hide learning tasks in the views and the
  overview*); a view that asks for the tag `learning` keeps them.
- A view of an area that is private or unclassified is not in an export's file name or text, unless the person let that
  area go when the export asked.
