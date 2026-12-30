// The words of the card "Course of the plan" (`views/PlanHistory.svelte`), English and German: with the chunk of the plan
// view, not with the start of the page (as listsTexts.ts).

import type { Lang } from './i18n';

const EN = {
  title: 'Course of the plan',
  hint: 'How many tasks the plan had on each day and how many of them were finished. The gap between the lines is what is open: where it stays the same, the plan grows as fast as it is worked on.',
  about: 'What the course of the plan shows',
  loading: 'Reading the history of the plan …',
  failed: 'The history of the plan could not be read.',
  retry: 'Try again',
  none: 'The plan has no tasks yet.',
  total: 'Tasks',
  done: 'Finished',
  open: 'Open',
  day: 'Day',
  chart: 'Course of the plan from {since} to {until}: {total} tasks, {done} finished, {open} open',
  probe: 'Days of the plan',
  numbers: 'The numbers as a table',
  caption: 'The days on which a number changed',
  'basis.git': 'Counted are the tasks the plan has today, each from the day it joined the plan.',
  'basis.created': 'Counted are the tasks the plan has today, each from the day it was created: the vault has no Git history that says when it joined the plan.',
  undated: 'Finished tasks without a day they were finished: {n}. They stand among the open ones here.',
  incomplete: 'Could not be read, so not counted: {n}',
};
export type PlanHistoryKey = keyof typeof EN;

const DE: Record<PlanHistoryKey, string> = {
  title: 'Verlauf des Plans',
  hint: 'Wie viele Tasks der Plan an jedem Tag hatte und wie viele davon erledigt waren. Der Abstand der Linien ist, was offen ist: Bleibt er gleich, wächst der Plan so schnell, wie er abgearbeitet wird.',
  about: 'Was der Verlauf des Plans zeigt',
  loading: 'Der Verlauf des Plans wird gelesen …',
  failed: 'Der Verlauf des Plans konnte nicht gelesen werden.',
  retry: 'Erneut versuchen',
  none: 'Der Plan hat noch keine Tasks.',
  total: 'Tasks',
  done: 'Erledigt',
  open: 'Offen',
  day: 'Tag',
  chart: 'Verlauf des Plans von {since} bis {until}: {total} Tasks, {done} erledigt, {open} offen',
  probe: 'Tage des Plans',
  numbers: 'Die Zahlen als Tabelle',
  caption: 'Die Tage, an denen sich eine Zahl geändert hat',
  'basis.git': 'Gezählt sind die heutigen Tasks des Plans, jede ab dem Tag, an dem sie in den Plan kam.',
  'basis.created': 'Gezählt sind die heutigen Tasks des Plans, jede ab ihrem Anlegedatum: Der Vault hat keinen Git-Verlauf, aus dem hervorgeht, wann sie in den Plan kam.',
  undated: 'Erledigte Tasks ohne Tag der Erledigung: {n}. Sie stehen hier bei den offenen.',
  incomplete: 'Nicht lesbar und darum nicht gezählt: {n}',
};

const TEXTS: Record<Lang, Record<PlanHistoryKey, string>> = { en: EN, de: DE };

export function planHistoryText(lang: Lang, key: PlanHistoryKey, params: Record<string, string | number> = {}): string {
  return TEXTS[lang][key].replace(/\{(\w+)\}/g, (all, name: string) => (Object.hasOwn(params, name) ? String(params[name]) : all));
}
