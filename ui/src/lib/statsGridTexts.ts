// The words of the two cards "Effort and value" and "Age of the open tasks" (`views/StatsWorth.svelte`,
// `StatsAge.svelte`), English and German: with the chunk of the statistics, not with the start of the page (listsTexts.ts).

import type { Lang } from './i18n';
import type { AgeId } from './statsGrid';

const EN = {
  'worth.title': 'Effort and value',
  'worth.hint': 'How many open tasks have which effort and which value: at the top left stands what brings much and costs little. A number opens its tasks in the list.',
  'worth.effort': 'Effort',
  'worth.value': 'Value',
  'worth.cell': 'Effort {effort}, value {value}, open tasks: {n}',
  'worth.without': 'Without an effort or a value: {n}',
  'age.title': 'Age of the open tasks',
  'age.hint': 'How long ago the open tasks were made. A bar opens its tasks in the list.',
  'age.age': 'Age',
  'age.week': 'up to 1 week',
  'age.weeks': 'up to 2 weeks',
  'age.month': 'up to 1 month',
  'age.months2': 'up to 2 months',
  'age.months3': 'up to 3 months',
  'age.older': 'over 3 months',
  'age.row': '{age}, open tasks: {n}',
  'age.without': 'Without a day they were made: {n}',
  'left.what': 'Not counted above',
};
export type GridKey = keyof typeof EN;

const DE: Record<GridKey, string> = {
  'worth.title': 'Aufwand und Wert',
  'worth.hint': 'Wie viele offene Tasks welchen Aufwand und welchen Wert haben: Oben links steht, was viel bringt und wenig kostet. Eine Zahl öffnet ihre Tasks in der Liste.',
  'worth.effort': 'Aufwand',
  'worth.value': 'Wert',
  'worth.cell': 'Aufwand {effort}, Wert {value}, offene Tasks: {n}',
  'worth.without': 'Ohne Aufwand oder Wert: {n}',
  'age.title': 'Alter der offenen Tasks',
  'age.hint': 'Wie lange die offenen Tasks schon angelegt sind. Ein Balken öffnet seine Tasks in der Liste.',
  'age.age': 'Alter',
  'age.week': 'bis 1 Woche',
  'age.weeks': 'bis 2 Wochen',
  'age.month': 'bis 1 Monat',
  'age.months2': 'bis 2 Monate',
  'age.months3': 'bis 3 Monate',
  'age.older': 'über 3 Monate',
  'age.row': '{age}, offene Tasks: {n}',
  'age.without': 'Ohne Tag der Anlage: {n}',
  'left.what': 'Oben nicht gezählt',
};

const TEXTS: Record<Lang, Record<GridKey, string>> = { en: EN, de: DE };

export function gridText(lang: Lang, key: GridKey, params: Record<string, string | number> = {}): string {
  return TEXTS[lang][key].replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : all));
}

export const ageText = (lang: Lang, id: AgeId): string => gridText(lang, `age.${id}`);
