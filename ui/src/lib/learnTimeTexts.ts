// The words of the view "Learning time" (`views/LearnTimeView.svelte`), of the table of sessions
// (`views/PathSessions.svelte`) and of the hours at a learning point, English and German. They live here and not in
// `i18n`: the view is a chunk of its own, and its words come with it instead of with the start of the page (the start
// has a budget, tools/check-bundle-size.py). The menu entry and its hint stay in `i18n`.

import type { Lang } from './i18n';
import { parseDate } from './calendar';
import { span, type DueInfo } from './learnTime';

const EN = {
  'learntime.title': 'Learning time',
  'learntime.intro':
    'The hours each learning path plans ({h=N} on a point) against the hours done ({done_h=N}), what is left, and how many weeks the rest takes at the pace of the last four weeks. The engine counts every figure.',
  'learntime.project': 'Project',
  'learntime.project.all': 'All projects',
  'learntime.table': 'Planned and done hours of {n} paths',
  'learntime.col.path': 'Path',
  'learntime.col.planned': 'Planned',
  'learntime.col.done': 'Done',
  'learntime.col.left': 'Left',
  'learntime.col.work': 'Recorded: work',
  'learntime.col.study': 'Recorded: private',
  'learntime.col.total': 'Recorded: total',
  'learntime.recorded':
    'Recorded: the calendar entries of the last {n} days (since {date}) that name the path, work and private study apart. The hours done are noted by hand at the points and not mixed with it.',
  'learntime.recorded_failed': 'The recorded time could not be read.',
  'learntime.recorded_gaps': 'Some day files could not be read in full: recorded time may be missing.',
  'learntime.days_one': '1 whole day',
  'learntime.days': '{n} whole days',
  'learntime.running': 'still running',
  'learntime.no_start': 'entries without a beginning are not counted',
  'learntime.overlap': '{n} h in both at once',
  'learntime.others': 'Recorded for paths that are finished or gone:',
  'learntime.others_done': 'finished',
  'learntime.others_missing': 'gone',
  'learntime.others_row': 'work {work}, private {study}, total {total}',
  'learntime.no_plan': 'no hours planned',
  'learntime.col.bar': 'Done of planned',
  'learntime.col.forecast': 'Done in',
  'learntime.col.due': 'Target day',
  'learntime.due': 'Target day: {day}',
  'learntime.due.today': 'today',
  'learntime.due.in_one': 'in 1 day',
  'learntime.due.in': 'in {n} days',
  'learntime.due.past_one': 'passed 1 day ago',
  'learntime.due.past': 'passed {n} days ago',
  'learntime.due.weekly': '{n} a week needed',
  'learntime.due.rest': '{n} left until then',
  'learntime.due.nothing_left': 'no planned hours left',
  'learntime.due.no_hours': 'no hours planned, so no hours a week',
  'learntime.due.in_time': 'the pace of the last four weeks is enough',
  'learntime.due.tight': 'the pace of the last four weeks is only just enough',
  'learntime.due.late': 'the pace of the last four weeks is not enough',
  'learntime.h': '{n} h',
  'learntime.over': '+{n} h over the plan',
  'learntime.over_short': '+{n} h',
  'learntime.within': '{percent} % of the plan',
  'learntime.weeks': '~{n} weeks',
  'learntime.weeks_one': '~1 week',
  'learntime.weeks_span': '~{min}–{max} weeks',
  'learntime.no_pace': 'no pace yet',
  'learntime.no_pace_hint': 'The forecast needs four weeks of the learning series and some progress in them.',
  'learntime.sessions': 'Sessions',
  'learntime.sessions_of': 'Sessions of {title}',
  'learntime.sessions_none': 'No session: a point with {h=N} as a root or one level below is one.',
  'learntime.sessions_failed': 'The sessions could not be read.',
  'learntime.sessions_reading': 'Reading the sessions …',
  'learntime.col.session': 'Session',
  'learntime.col.state': 'State',
  'learntime.col.result': 'Result',
  'learntime.state.open': 'open',
  'learntime.state.partial': 'partly',
  'learntime.state.done': 'done',
  'learntime.closed': '{closed} of {total} closed',
  'learntime.open_path': 'Open {title}',
  'learntime.none': 'No hours planned.',
  'learntime.none_how': '{h=N} on a point plans it (a span: {h=8-10}); {done_h=N} records what was done.',
  'learntime.to_paths': 'To the learning paths',
  'learntime.none_filtered': 'No path of this project plans hours.',
  'learntime.no_engine': 'The engine of this hub does not count the hours of the paths (tasks.nvim with the capability path_hours).',
  'learntime.failed': 'The learning paths could not be read.',
  'learntime.point.planned': '{n} planned',
  'learntime.point.done': '{n} done',
  'learntime.retry': 'Read again',
  'learntime.reading': 'Reading the learning paths …',
  'learntime.hint.project': 'Only the paths of one project.',
};

type LearnTimeKey = keyof typeof EN;

const DE: Record<LearnTimeKey, string> = {
  'learntime.title': 'Lernzeit',
  'learntime.intro':
    'Die Stunden, die jeder Lernpfad plant ({h=N} an einem Punkt), gegen die geleisteten ({done_h=N}), was übrig ist und wie viele Wochen der Rest beim Tempo der letzten vier Wochen braucht. Jede Zahl zählt die Engine.',
  'learntime.project': 'Projekt',
  'learntime.project.all': 'Alle Projekte',
  'learntime.table': 'Geplante und geleistete Stunden von {n} Pfaden',
  'learntime.col.path': 'Pfad',
  'learntime.col.planned': 'Geplant',
  'learntime.col.done': 'Geleistet',
  'learntime.col.left': 'Rest',
  'learntime.col.work': 'Erfasst: Arbeit',
  'learntime.col.study': 'Erfasst: privat',
  'learntime.col.total': 'Erfasst: Summe',
  'learntime.recorded':
    'Erfasst: die Kalendereinträge der letzten {n} Tage (seit {date}), die den Pfad nennen, Arbeit und privates Lernen getrennt. Die geleisteten Stunden sind von Hand an den Punkten notiert und werden nicht damit vermischt.',
  'learntime.recorded_failed': 'Die erfasste Zeit ließ sich nicht lesen.',
  'learntime.recorded_gaps': 'Einige Tagesdateien ließen sich nicht ganz lesen: erfasste Zeit kann fehlen.',
  'learntime.days_one': '1 ganzer Tag',
  'learntime.days': '{n} ganze Tage',
  'learntime.running': 'läuft noch',
  'learntime.no_start': 'Einträge ohne Anfang zählen nicht mit',
  'learntime.overlap': '{n} h in beiden zugleich',
  'learntime.others': 'Erfasst für Pfade, die fertig oder nicht mehr da sind:',
  'learntime.others_done': 'fertig',
  'learntime.others_missing': 'nicht mehr da',
  'learntime.others_row': 'Arbeit {work}, privat {study}, Summe {total}',
  'learntime.no_plan': 'keine Stunden geplant',
  'learntime.col.bar': 'Geleistet vom Plan',
  'learntime.col.forecast': 'Fertig in',
  'learntime.col.due': 'Zieldatum',
  'learntime.due': 'Zieldatum: {day}',
  'learntime.due.today': 'heute',
  'learntime.due.in_one': 'in 1 Tag',
  'learntime.due.in': 'in {n} Tagen',
  'learntime.due.past_one': 'seit 1 Tag vorbei',
  'learntime.due.past': 'seit {n} Tagen vorbei',
  'learntime.due.weekly': '{n} je Woche nötig',
  'learntime.due.rest': 'bis dahin noch {n}',
  'learntime.due.nothing_left': 'keine geplanten Stunden mehr offen',
  'learntime.due.no_hours': 'keine Stunden geplant, darum keine Stunden je Woche',
  'learntime.due.in_time': 'das Tempo der letzten vier Wochen reicht',
  'learntime.due.tight': 'das Tempo der letzten vier Wochen reicht nur knapp',
  'learntime.due.late': 'das Tempo der letzten vier Wochen reicht nicht',
  'learntime.h': '{n} h',
  'learntime.over': '+{n} h über dem Plan',
  'learntime.over_short': '+{n} h',
  'learntime.within': '{percent} % des Plans',
  'learntime.weeks': '~{n} Wochen',
  'learntime.weeks_one': '~1 Woche',
  'learntime.weeks_span': '~{min}–{max} Wochen',
  'learntime.no_pace': 'noch kein Tempo',
  'learntime.no_pace_hint': 'Die Prognose braucht vier Wochen der Lernreihe und etwas Fortschritt darin.',
  'learntime.sessions': 'Sitzungen',
  'learntime.sessions_of': 'Sitzungen von {title}',
  'learntime.sessions_none': 'Keine Sitzung: ein Punkt mit {h=N} als Wurzel oder eine Ebene darunter ist eine.',
  'learntime.sessions_failed': 'Die Sitzungen ließen sich nicht lesen.',
  'learntime.sessions_reading': 'Die Sitzungen werden gelesen …',
  'learntime.col.session': 'Sitzung',
  'learntime.col.state': 'Stand',
  'learntime.col.result': 'Ergebnis',
  'learntime.state.open': 'offen',
  'learntime.state.partial': 'teilweise',
  'learntime.state.done': 'fertig',
  'learntime.closed': '{closed} von {total} erledigt',
  'learntime.open_path': '{title} öffnen',
  'learntime.none': 'Keine Stunden geplant.',
  'learntime.none_how': '{h=N} an einem Punkt plant ihn ein (eine Spanne: {h=8-10}); {done_h=N} hält fest, was geleistet ist.',
  'learntime.to_paths': 'Zu den Lernpfaden',
  'learntime.none_filtered': 'Kein Pfad dieses Projekts plant Stunden.',
  'learntime.no_engine': 'Die Engine dieses Hubs zählt keine Stunden der Pfade (tasks.nvim mit der Fähigkeit path_hours).',
  'learntime.failed': 'Die Lernpfade ließen sich nicht lesen.',
  'learntime.point.planned': '{n} geplant',
  'learntime.point.done': '{n} geleistet',
  'learntime.retry': 'Neu lesen',
  'learntime.reading': 'Die Lernpfade werden gelesen …',
  'learntime.hint.project': 'Nur die Pfade eines Projekts.',
};

export type { LearnTimeKey };

/** Whether `key` is a word of the view (else one of the page, `i18n`). */
export function isLearnTimeKey(key: string): key is LearnTimeKey {
  return Object.hasOwn(EN, key);
}

/** A word of the view; `{h=N}` and the like in a text stay as written (only the named values are put in). */
export function learnTimeText(lang: Lang, key: LearnTimeKey, params: Record<string, string | number> = {}): string {
  const text: string = lang === 'de' ? DE[key] : EN[key];
  return text.replace(/\{(\w+)\}/g, (all, k: string) => (Object.hasOwn(params, k) ? String(params[k]) : all));
}

const NUMBERS: Record<Lang, Intl.NumberFormat> = {
  de: new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 }),
  en: new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }),
};

/** A figure of hours in the language of the page, without its unit. */
export function hoursNumber(lang: Lang, n: number): string {
  return NUMBERS[lang].format(n);
}

/** Hours as shown, a span when the two ends differ: `8 h`, `8–10 h`. */
export function hoursIn(lang: Lang, min: number, max: number = min): string {
  return learnTimeText(lang, 'learntime.h', { n: span(min, max, (n) => hoursNumber(lang, n)) });
}

/** The hours at a learning point (capability `path_hours`), `''` for one that has none: `4–6 h planned · 2 h done`. */
export function pointHours(lang: Lang, node: { h?: { min: number; max: number }; done_h?: number }): string {
  return [
    ...(node.h ? [learnTimeText(lang, 'learntime.point.planned', { n: hoursIn(lang, node.h.min, node.h.max) })] : []),
    ...(node.done_h !== undefined ? [learnTimeText(lang, 'learntime.point.done', { n: hoursIn(lang, node.done_h) })] : []),
  ].join(' · ');
}

const DAYS: Record<Lang, Intl.DateTimeFormat> = {
  de: new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeZone: 'UTC' }),
  en: new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }),
};

/** A day `YYYY-MM-DD` in the language of the page; a text that is no day stays as it is. */
export function dayIn(lang: Lang, text: string): string {
  const date = parseDate(text);
  return date ? DAYS[lang].format(date) : text;
}

/**
 * What stands beside the day a path is aimed at: the days left (`past`: it is over), the hours a week the rest takes
 * until then, and whether the pace is enough (`slow`: it is not). Every figure is the engine's; a path without planned
 * hours says so, and without a forecast nothing is said of the pace.
 */
export function dueNotes(lang: Lang, due: DueInfo): { past: boolean; slow: boolean; notes: string[] } {
  const plan = due.plan;
  if (!plan) return { past: false, slow: false, notes: [] };
  const word = (key: LearnTimeKey, n: string | number = '') => learnTimeText(lang, key, { n });
  const days = plan.in_days;
  if (days < 0) return { past: true, slow: false, notes: [days === -1 ? word('learntime.due.past_one') : word('learntime.due.past', -days)] };
  const notes = [days === 0 ? word('learntime.due.today') : days === 1 ? word('learntime.due.in_one') : word('learntime.due.in', days)];
  const { weekly_min: min, weekly_max: max } = plan;
  if (min === undefined || max === undefined) return { past: false, slow: false, notes: [...notes, word('learntime.due.no_hours')] };
  if (max === 0) return { past: false, slow: false, notes: [...notes, word('learntime.due.nothing_left')] };
  // with less than a week left the engine's figure is the whole rest
  notes.push(word(days < 7 ? 'learntime.due.rest' : 'learntime.due.weekly', hoursIn(lang, min, max)));
  if (due.outlook) notes.push(word(`learntime.due.${due.outlook}`));
  return { past: false, slow: due.outlook === 'late', notes };
}
