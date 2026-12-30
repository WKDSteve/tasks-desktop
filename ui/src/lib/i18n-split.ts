// Which words load before the first paint and which after it. The explanations of the popups (`hint.*`) are a chunk of
// their own (`i18n-hints-en.ts`, `i18n-hints-de.ts`), loaded once the page is drawn (`loadHints` in i18n.ts): they are
// read only on hover and focus, and until they are there an element simply has no popup. The hints below stay with the
// words of the start (`i18n-en.ts`, `i18n-de.ts`), each for a reason: shown as text, used as a name or a description,
// or needed before the first paint. The guard `i18n-split.test.ts` holds both files to this list.
// Used by the tests only: it is not part of the page.

/** A key, or a prefix ending in a dot, of a hint that stays in the start, and why. */
export const STAY_IN_START: Readonly<Record<string, string>> = {
  'hint.about': 'the accessible name of every info button (`Info label`)',
  'hint.region': 'the name of the region of the popup, installed before the first paint (main.ts)',
  'hint.float.move': 'the description of the handle that moves a floating dialog, set when it mounts',
  'hint.dialog.setup': 'the text of an info button: the kit writes it into the page as its description',
  'hint.warnings': 'the text of an info button: the kit writes it into the page as its description',
  'hint.prio': 'a line of the legend of the board, the text of an info button',
  'hint.effort': 'a line of the legend of the board, the text of an info button',
  'hint.steps': 'a line of the legend of the board, the text of an info button',
  'hint.invalid': 'a line of the legend of the board, the text of an info button',
  'hint.critical': 'a line of the legend of the graph, the text of an info button',
  'hint.graph.': 'the legend of the graph, the text of an info button',
  'hint.check.': 'the legend of the check, the text of an info button',
  'hint.item.menu.intent': 'shown as text in the palette (paletteActions)',
  'hint.item.menu.messages': 'shown as text in the palette (paletteActions)',
  'hint.palette.': 'shown as text in the palette (quickMeetingAction)',
};

/** Whether a key belongs to the explanations loaded after the first paint. */
export function loadsLater(key: string): boolean {
  if (!key.startsWith('hint.')) return false;
  return !Object.keys(STAY_IN_START).some((k) => (k.endsWith('.') ? key.startsWith(k) : key === k));
}

// The words of the views and dialogs that load on demand (`Lazy`) are a third chunk (`i18n-views-en.ts`,
// `i18n-views-de.ts`), loaded together with the first such view (`loadViewWords` in i18n.ts, called by `Lazy`) and
// fetched when the page is idle after its start. A prefix below goes there with every key of it, but for the keys that
// the start itself uses (a word of a toast of `App`, an entry of the palette): those stay with the words of the start.
// Which keys the start uses is not a list kept by hand: the guard `i18n-views.test.ts` reads it from the sources the
// start parses (`views/startGraph.ts`), and fails on a key in the wrong chunk.

/** A prefix of the words that load with the views, and the views that use them. */
export const LOADS_WITH_VIEWS: Readonly<Record<string, string>> = {
  'calendar.': 'the calendar, the task calendar, the hour grid and the work time',
  'check.': 'the check dialog',
  'compare.': 'the comparison of plans',
  'conflicts.': 'the conflict center',
  'defaults.': 'the defaults of the options',
  'engine_vars.': 'the dialog of the engine variables',
  'graph.': 'the graph of a plan',
  'inbox.': 'the inbox',
  'keys.': 'the overview of the keys in the status bar',
  'intent.': 'the intent dialog',
  'mail_account.': 'the dialog of the mail account',
  'mark.': 'the marks and their legends in the views',
  'matrix.': 'the matrix',
  'meeting.': 'the meeting form, page, call, minutes and review',
  'recording.': 'the player of a recording of a container (the meeting page)',
  'minutes.': 'the minutes of a meeting',
  'options.': 'the options dialog',
  'paths.': 'the learning paths and their views',
  'list_content.': 'a list with its content beside it (ListContent)',
  'plan.': 'the plan view, its graph, files and wizard',
  'reading.': 'the dialog of the reading places',
  'project.': 'the project page and tree',
  'reminders.': 'the reminders',
  'release.': 'the release targets of the plan view and the project page',
  'repos.': 'the repositories',
  'repostatus.': 'the status of the repositories',
  'shortcut.': 'the shortcut dialog',
  'sort.': 'the sorting of the list',
  'split.': 'the split dialog',
  'stats.': 'the statistics and their cards',
  'taskcal.': 'the task calendar and the timeline of actual work',
  'time.': 'the time entries, their dialogs and the hour grid',
  'timeline.': 'the timeline',
  'timetravel.': 'the time travel',
  'update.': 'the update dialog',
  'vaults.': 'the vaults dialog',
  'versions.': 'the window "Versions"',
};

/** Whether a key is of a prefix that loads with the views (the start may still keep it, see above). */
export function ofViews(key: string): boolean {
  return Object.keys(LOADS_WITH_VIEWS).some((prefix) => key.startsWith(prefix));
}
