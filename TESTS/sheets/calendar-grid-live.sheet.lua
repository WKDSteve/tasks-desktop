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
  task = "tasks-desktop/abnahme-kalender-raster-und-arbeitszeit-knoepfe-von-hand",
  engine = "manual",
  steps = {
    {
      ask = "Office > Calendar, week and day: each grid once (minute, quarter, half, hour, whole day); the hours zoom with"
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
        .. " now, and the block while it ran had the dashed lower edge?",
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
      ask = "With a screen reader (NVDA or Narrator): the blocks of the grid are read with title, beginning and end; the"
        .. " buttons of Worktime say what they do, and their explanations name the time they write?",
    },
  },
}
