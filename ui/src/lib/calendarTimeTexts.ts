// The words of the switch of the layer "Time" in the dialog Options (`views/OptionsCalendar.svelte`), English and
// German; they come with the chunk of the dialog (lib/chunkTexts.ts), not with the start.

import { chunkTexts } from './chunkTexts';

const EN = {
  'layer.legend': 'Calendar',
  'layer.on': 'Layer “Time”: work time, breaks and absences',
  'layer.on.hint': 'Off, the calendar shows no calendar entries and no bar for them, for this vault. The entries stay, and Worktime shows them.',
};

const DE: Record<keyof typeof EN, string> = {
  'layer.legend': 'Kalender',
  'layer.on': 'Ebene „Zeit“: Arbeitszeit, Pausen und Abwesenheiten',
  'layer.on.hint': 'Aus zeigt der Kalender weder Kalendereinträge noch deren Leiste, für diesen Vault. Die Einträge bleiben, und die Arbeitszeit zeigt sie.',
};

export type CalendarTimeKey = keyof typeof EN;

export const calendarTimeTexts = chunkTexts<CalendarTimeKey>(EN, DE);
