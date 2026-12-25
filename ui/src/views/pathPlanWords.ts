// The words of the plan and the stage a learning path is part of (capability `path_plan`), as the path view names them
// under the title, in both languages. They come with the chunk of that view, not with the start.

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: { 'plan': 'Plan:', 'project': 'Projekt:', 'phase': 'Etappe {phase}', 'open_plan': 'Den Plan {title} zeigen', 'open_project': 'Projektseite von {title}' },
  en: { 'plan': 'Plan:', 'project': 'Project:', 'phase': 'Stage {phase}', 'open_plan': 'Show the plan {title}', 'open_project': 'Project page of {title}' },
} as const;

export type PlanWord = keyof (typeof WORDS)['en'];

/** A word in the language of the page, `{name}` filled from `params`. */
export function planWord(lang: Lang, key: PlanWord, params: Record<string, string | number> = {}): string {
  const table: Record<PlanWord, string> = lang === 'de' ? WORDS.de : WORDS.en;
  return table[key].replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : all));
}
