// The words of Worktime (`views/WorktimeView.svelte`), English and German; they come with its chunk (lib/chunkTexts.ts).

import { chunkTexts } from './chunkTexts';

const EN = {
  'worktime.intro': 'The hours of your calendar entries that are no appointments, as the engine sums them: per day of a week or a month, the year as a heatmap (the darker, the more work that day; a hatched day has an absence). A day opens its plan in quarter hours: a click there makes an entry of a quarter hour, a drag one over the quarter hours it covers. The entries go to the area you used last, else to an area Zeit or Time.',
  'worktime.total': 'Work: {hours} h',
  'worktime.absent': 'days absent: {n}',
  'worktime.loading': 'reading the figures …',
  'worktime.failed': 'the figures could not be read',
  'worktime.problems': '{n} day files with lines the engine could not read',
  'worktime.unsupported': 'The engine of this vault does not sum calendar entries yet.',
  'worktime.day': '{date}: {hours} h work',
  'worktime.day_none': '{date}: no work',
  'worktime.legend': 'Little to much work per day:',
  'worktime.table': 'As a table',
  'worktime.col.period': 'Period',
  'worktime.col.work': 'Work (h)',
  'worktime.col.other': 'Other',
  'worktime.plan': 'Plan of {date}',
  'worktime.plan.hint': 'A click makes a quarter hour, a drag a longer span.',
  'worktime.plan.close': 'Close the plan',
  'worktime.work': 'Work from now',
  'worktime.work.hint': 'Puts an entry of work into today, from now to one step of the grid: {start} to {end}. "End now" sets its end later; Undo in the message takes it back.',
  'worktime.end': 'End now',
  'worktime.end.hint': 'Ends “{what}” (running since {start}) now, at {end}; of several running, the one begun last. Undo in the message takes it back.',
  'worktime.lunch': 'Lunch break ({n} min)',
  'worktime.lunch.hint': 'Puts a break of {n} minutes into today, from now: {start} to {end}. Undo in the message takes it back.',
  'worktime.lunch.length': 'Lunch break (min)',
  'worktime.lunch.length.hint': 'How long "Lunch break" lasts, in whole minutes from {min} to {max}; kept for this vault. A break that would run past midnight is not offered.',
};

const DE: typeof EN = {
  'worktime.intro': 'Die Stunden deiner Kalendereinträge, die keine Termine sind, wie die Engine sie summiert: je Tag einer Woche oder eines Monats, das Jahr als Heatmap (je dunkler, desto mehr Arbeit an dem Tag; ein schraffierter Tag hat eine Abwesenheit). Ein Tag öffnet seinen Plan in Viertelstunden: ein Klick dort legt einen Eintrag einer Viertelstunde an, Ziehen einen über die Viertelstunden, die es überstreicht. Die Einträge gehen in die zuletzt genutzte Area, sonst in eine Area Zeit oder Time.',
  'worktime.total': 'Arbeit: {hours} h',
  'worktime.absent': 'Tage abwesend: {n}',
  'worktime.loading': 'lese die Zahlen …',
  'worktime.failed': 'die Zahlen ließen sich nicht lesen',
  'worktime.problems': '{n} Tagesdateien mit Zeilen, die die Engine nicht lesen konnte',
  'worktime.unsupported': 'Die Engine dieses Vaults summiert noch keine Kalendereinträge.',
  'worktime.day': '{date}: {hours} h Arbeit',
  'worktime.day_none': '{date}: keine Arbeit',
  'worktime.legend': 'Wenig bis viel Arbeit je Tag:',
  'worktime.table': 'Als Tabelle',
  'worktime.col.period': 'Zeitraum',
  'worktime.col.work': 'Arbeit (h)',
  'worktime.col.other': 'Sonstiges',
  'worktime.plan': 'Tagesplan {date}',
  'worktime.plan.hint': 'Ein Klick legt eine Viertelstunde an, Ziehen eine längere Spanne.',
  'worktime.plan.close': 'Tagesplan schließen',
  'worktime.work': 'Arbeit ab jetzt',
  'worktime.work.hint': 'Trägt heute ab jetzt Arbeit für einen Schritt des Rasters ein: {start} bis {end}. „Ende jetzt“ setzt ihr Ende später; Rückgängig in der Meldung nimmt sie wieder weg.',
  'worktime.end': 'Ende jetzt',
  'worktime.end.hint': 'Beendet „{what}“ (läuft seit {start}) jetzt, um {end}; laufen mehrere, den zuletzt begonnenen. Rückgängig in der Meldung nimmt es zurück.',
  'worktime.lunch': 'Mittagspause ({n} min)',
  'worktime.lunch.hint': 'Trägt heute ab jetzt {n} Minuten Pause ein: {start} bis {end}. Rückgängig in der Meldung nimmt sie wieder weg.',
  'worktime.lunch.length': 'Mittagspause (min)',
  'worktime.lunch.length.hint': 'Wie lange „Mittagspause“ dauert, in ganzen Minuten von {min} bis {max}; gilt für diesen Vault. Eine Pause, die über Mitternacht liefe, wird nicht angeboten.',
};

export type WorktimeKey = keyof typeof EN;
export const worktimeTexts = chunkTexts<WorktimeKey>(EN, DE);
