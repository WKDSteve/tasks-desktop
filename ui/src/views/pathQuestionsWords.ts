// The words of the questions ai-desktop proposes for a learning path (PathQuestions.svelte), in both languages. Here
// (those every form that asks about a path uses: pathAskWords.ts) and not in the tables of `i18n` because only that form, loaded on demand, uses them (tools/check-bundle-size.py). The
// button that opens it stands in the tables (`paths.questions.open`).

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'intro': 'Fragen im Selbstcheck bisher: {have}. Genau dieser Text geht an ai-desktop, sonst nichts aus dem Pfad:',
    'send': 'Bis zu {n} Fragen vorschlagen lassen',
    'asking': 'ai-desktop denkt sich Fragen aus …',
    'choose': 'Vorschläge, einzeln wählbar',
    'hint.choose': 'Nur abgehakte Fragen kommen in den Selbstcheck, unter die vorhandenen.',
    'point': 'zu: {label}',
    'add': 'Abgehakte übernehmen ({n})',
  },
  en: {
    'intro': 'Questions in the self check so far: {have}. Exactly this text goes to ai-desktop, nothing else of the path:',
    'send': 'Suggest up to {n} questions',
    'asking': 'ai-desktop is thinking of questions …',
    'choose': 'Suggestions, picked one by one',
    'hint.choose': 'Only ticked questions go into the self check, below the ones there are.',
    'point': 'about: {label}',
    'add': 'Take the ticked ones ({n})',
  },
} as const;

export type QuestionsWord = keyof (typeof WORDS)['en'];

export function questionsWord(lang: Lang, key: QuestionsWord, params: Record<string, string | number> = {}): string {
  return WORDS[lang === 'de' ? 'de' : 'en'][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole));
}
