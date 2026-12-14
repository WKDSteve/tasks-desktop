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
