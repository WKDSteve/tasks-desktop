-- The hand check of the hour grid and of the quick buttons of Worktime (Stefan's wishes of 2026-12-14): what no test
-- sees is a real mouse and finger on the grid, the feel of the zoom, a screen reader, a real folder of the web variant
-- and the real clock of the day. What a machine checks runs elsewhere: ui/e2e-web (calendar-grid, calendar-zoom,
-- time-move, time-end-now, allday, worktime-lunch, worktime-work, worktime-end, each with a fixed clock and axe),
-- ui/e2e (the same views against the real hub and engine, lang-switch for the explanations loaded after the first
-- paint) and ui/src/views/*.dom.test.ts (the states). In tasks-web on the workstation, or in the app on a private
-- machine (the installed hub is not for the workstation).
--   testing sheets step calendar-grid-live
return {
  id = "tasks-desktop.calendar-grid-live",
  title = "Hour grid and Worktime by hand: grid and zoom, meetings side by side, end open and end now, entries dragged, all-day ones, the quick buttons",
  task = "tasks-desktop/abnahme-runde-kalender-und-arbeitszeit",
  engine = "manual",
  steps = {
    {
      ask = "Office > Time > Calendar, week and day: each grid once (minute, quarter, half, hour, whole day); the hours zoom with"
        .. " it, and the minute at the top of the view stays where it was? The choice is still there after a reload?",
    },
    {
      ask = "Two meetings five minutes apart (e.g. 10:00 and 10:05): they stand side by side, each readable, not one on"
        .. " top of the other; a block in the day shows 'beginning→end', an hourglass and its length (09:30→10:15 0:45), in the"
        .. " week the beginning, the hourglass and the length; the hourglass has the colour of the text, light and dark?",
    },
    {
      ask = "Options > Appearance, 'Mark before the length': Characters (e.g. a stopwatch) and then an SVG of your own"
        .. " (a multi-coloured one): the blocks show it in the colour of the text, light and dark; a right click on the"
        .. " mark offers no 'Open image in new tab' and the mark cannot be dragged; back to Hourglass, it is back?",
    },
    {
      ask = "A calendar entry made with 'End open', later its form with 'End now' and Save: the day file has the end of"
        .. " now, and while it ran it was one dashed line at its beginning, on the right of the column?",
    },
    {
      ask = "With an engine that keeps open entries (way B): 'End open' and Save writes '- HH:MM- work' (no end) into the"
        .. " day file; its line stays one line at its beginning, and the length it says and the sums of the day and of"
        .. " Worktime grow minute by minute; the tab in the background for a few minutes and back: it shows the right"
        .. " length at once?",
    },
    {
      ask = "The line of an open entry, light and dark, in the week and in the day, a meeting beside it: its colour, its"
        .. " width and its place on the right are pleasant, and its text can be read in a narrow week? Dragged, its"
        .. " beginning moves and it stays open; it has no lower edge to pull, and its end comes from 'End now' or the form?",
    },
    {
      ask = "An entry with 'Beginning open' (only its end is known), light and dark, in the week and in the day: one dashed"
        .. " line that ends at its end, on the right, told apart from an open end by its arrow (→10:00); dragged, its end"
        .. " moves; the form gives it a beginning?",
    },
    {
      ask = "The form of a timed entry, on today, on another day and before its beginning: 'Start now', 'End now' and"
        .. " 'End open' are always there; each sets only its time (the day stays), an end before the beginning shows the"
        .. " usual message and the buttons stay; 'All day' ticked, the time buttons are gone? An open entry on a day gone"
        .. " by says that it counts nothing there?",
    },
    {
      ask = "Worktime, 'End now' while nothing runs: it sets the end of the entry of today begun last to now (hint says"
        .. " so); right after 'Work from now', in the same minute, it is disabled and says from when it can end; with an"
        .. " open entry and a range both running, it ends the open one?",
    },
    {
      ask = "A calendar entry dragged with the mouse (body and lower edge), moved with Shift+arrow, onto another day, and"
        .. " Undo of the message each time: every step lands as dragged, Undo takes exactly one back?",
    },
    {
      ask = "All day: a double click on an empty place of the row of whole days makes an all-day meeting (calendar) and an"
        .. " all-day calendar entry (plan of a day in Worktime); both forms open with 'All day' ticked, and the chip"
        .. " stands in the row after saving?",
    },
    {
      ask = "A meeting in tasks-web from a real folder: made with a participant, its page shows the participant, moved by"
        .. " a drag; the file in the folder has it?",
    },
    {
      ask = "After the start, the explanations (hover over a button of the menu bar) come within a moment; on a slow"
        .. " connection they are missing briefly but no key like 'hint.…' is ever shown?",
    },
    {
      ask = "Office > Worktime: 'New entry' stands at the left of the bar, in a narrow window too, and first by Tab; 'Work"
        .. " from now' writes an entry from the minute of now, 'End now' later ends it at the minute of the click?",
    },
    {
      ask = "Worktime: 'Lunch break' writes a break from now as long as the minutes in 'Lunch break (min)' (try 45), the"
        .. " button names the length, Undo takes it away, and the length is still there after a reload?",
    },
    {
      ask = "Worktime with weeks of your own entries, 'Statistics' opened, light and dark, month and year and a free"
        .. " period: the types can be told apart in the stacked bars, the words under the bars can be read, and a click"
        .. " on a case shows its entries in the plan above?",
    },
    {
      ask = "With a screen reader (NVDA or Narrator): the blocks of the grid are read with title, beginning and end; the"
        .. " buttons of Worktime say what they do, and their explanations name the time they write?",
    },
  },
}
