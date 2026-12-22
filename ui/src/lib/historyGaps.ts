// What of the series of the figures could not be read (`incomplete` of `tasks.history` and `tasks.learn_history`): a
// broken line (`<file>:<line>: <why>`) costs a step of the curve, a whole file (`<file>: <why>`) costs a month, and the
// page then says which one. The words live here and not in `i18n`: only the two views of the series say them, each a
// chunk of its own.

import { chunkTexts } from './chunkTexts';
import type { Lang } from './i18n';
import { markHidden } from './text';

const EN = {
  'history.unread': 'Missing from the history, because too large or not readable: {files}.',
  'history.unread_more': '{files} and {n} more',
};

const DE: Record<keyof typeof EN, string> = {
  'history.unread': 'Fehlt im Verlauf, weil zu groß oder nicht lesbar: {files}.',
  'history.unread_more': '{files} und {n} weitere',
};

export const historyGapsTexts = chunkTexts<keyof typeof EN>(EN, DE);

/** The most files the message names. */
const SHOWN = 5;

/** The files of the series that were not read (names without their folder), and the number of lines left out of others. */
export function historyGaps(incomplete: readonly string[]): { files: string[]; lines: number } {
  const files: string[] = [];
  let lines = 0;
  for (const entry of incomplete) {
    const file = /^_Telemetry\/(history|history\/[^/:]+): /.exec(entry)?.[1];
    if (file === undefined) lines += 1;
    else files.push(file.replace(/^history\//, ''));
  }
  return { files, lines };
}

/** The message that names the files that were not read. */
export function historyGapsText(lang: Lang, files: readonly string[]): string {
  const shown = files.slice(0, SHOWN).map(markHidden).join(', ');
  const rest = files.length - SHOWN;
  return historyGapsTexts.text(lang, 'history.unread', {
    files: rest > 0 ? historyGapsTexts.text(lang, 'history.unread_more', { files: shown, n: rest }) : shown,
  });
}
