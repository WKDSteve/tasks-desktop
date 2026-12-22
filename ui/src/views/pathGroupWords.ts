// The words of the learning projects above the list of the paths (PathsView.svelte), in both languages. They come with
// the chunk of that view, not with the start (tools/check-bundle-size.py; the start is at its budget).

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'progress': '{done} von {total} Pfaden erledigt · {percent} %',
    'empty': 'Noch kein Lernpfad',
    'rest': 'Ohne Lernprojekt',
    'page': 'Projektseite',
    'page_of': 'Projektseite von {title}',
  },
  en: {
    'progress': '{done} of {total} paths finished · {percent} %',
    'empty': 'No learning path yet',
    'rest': 'In no learning project',
    'page': 'Project page',
    'page_of': 'Project page of {title}',
  },
} as const;

export type GroupWord = keyof (typeof WORDS)['en'];

/** A word of the groups in the language of the page, `{name}` filled from `params`. */
export function groupWord(lang: Lang, key: GroupWord, params: Record<string, string | number> = {}): string {
  const table: Record<GroupWord, string> = lang === 'de' ? WORDS.de : WORDS.en;
  return table[key].replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : all));
}
