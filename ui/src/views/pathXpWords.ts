// The words of the XP and rewards ai-desktop proposes for a learning path (PathXp.svelte), in both languages; those every
// form that asks about a path uses: pathAskWords.ts. Here and not in the tables of `i18n` because only that form, loaded
// on demand, uses them (tools/check-bundle-size.py). The button that opens it stands in the tables (`paths.ask_xp.open`).

import type { Lang } from '../lib/i18n';

const WORDS = {
  de: {
    'intro': 'Genau dieser Text geht an ai-desktop, sonst nichts aus dem Pfad. Gefragt wird nach XP für {points} Punkt(e) und Belohnungen für {levels} Level:',
    'send': 'XP berechnen lassen',
    'send.rewards': 'XP und Belohnungen vorschlagen lassen',
    'asking': 'ai-desktop schätzt, wie schwer die Stationen sind …',
    'points': 'Vorgeschlagene XP',
    'rewards': 'Vorgeschlagene Belohnungen',
    'hint.choose': 'Geschrieben wird nur, was abgehakt ist, mit dem Wert, der im Feld steht. Du kannst jeden Wert ändern.',
    'hint.pick': 'Mit Haken wird dieser Vorschlag in den Pfad geschrieben, ohne Haken bleibt der Pfad an dieser Stelle, wie er ist.',
    'hint.xp': 'Die XP, die dieser Punkt bringt: eine ganze Zahl von 0 bis 100000. Der Vorschlag steht schon drin, du kannst ihn ändern.',
    'hint.reward': 'Die Belohnung für dieses Level, als kurzer Text. Der Vorschlag steht schon drin, du kannst ihn ändern.',
    'xp_of': 'XP für {label}',
    'reward_of': 'Belohnung für {label}',
    'now': 'bisher {n} XP',
    'now.reward': 'bisher: {reward}',
    'level': 'Level {n}',
    'done': 'Ganzer Pfad',
    'gone': 'Hat sich inzwischen geändert und wird nicht geschrieben.',
    'invalid.xp': 'Eine ganze Zahl von 0 bis 100000.',
    'invalid.reward': 'Ein Text, oder nimm den Haken weg.',
    'all': 'Alle abhaken',
    'none': 'Keinen abhaken',
    'add': 'Abgehakte übernehmen ({n})',
  },
  en: {
    'intro': 'Exactly this text goes to ai-desktop, nothing else of the path. It asks for the XP of {points} point(s) and rewards for {levels} level(s):',
    'send': 'Suggest XP',
    'send.rewards': 'Suggest XP and rewards',
    'asking': 'ai-desktop is judging how hard the stations are …',
    'points': 'Suggested XP',
    'rewards': 'Suggested rewards',
    'hint.choose': 'Only what is ticked is written, with the value in its field. You can change every value.',
    'hint.pick': 'Ticked, this proposal is written into the path; unticked, the path stays as it is at this place.',
    'hint.xp': 'The XP this point gives: a whole number from 0 to 100000. The proposal is filled in, you can change it.',
    'hint.reward': 'The reward of this level, as a short text. The proposal is filled in, you can change it.',
    'xp_of': 'XP for {label}',
    'reward_of': 'Reward for {label}',
    'now': '{n} XP so far',
    'now.reward': 'so far: {reward}',
    'level': 'Level {n}',
    'done': 'Whole path',
    'gone': 'Changed meanwhile, it is not written.',
    'invalid.xp': 'A whole number from 0 to 100000.',
    'invalid.reward': 'A text, or untick it.',
    'all': 'Tick all',
    'none': 'Tick none',
    'add': 'Take the ticked ones ({n})',
  },
} as const;

export type XpWord = keyof (typeof WORDS)['en'];

export function xpWord(lang: Lang, key: XpWord, params: Record<string, string | number> = {}): string {
  return WORDS[lang === 'de' ? 'de' : 'en'][key].replace(/\{(\w+)\}/g, (whole, name: string) => String(params[name] ?? whole));
}
