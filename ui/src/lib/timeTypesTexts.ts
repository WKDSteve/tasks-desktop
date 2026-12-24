// The words about a `time-types.json` that does not hold (`TimeTypesNote`), beside their component: the page loads them
// with the views of the calendar entries, not at its start.
import { chunkTexts } from './chunkTexts';

const de = {
  'types.broken': 'time-types.json lässt sich nicht lesen: es gelten nur die eingebauten Typen, bis die Datei gerichtet ist.',
  'types.notes': 'In time-types.json gilt nicht alles ({n}), das hier ist ausgelassen:',
  'types.more': 'und {n} weitere',
  'types.open': 'Zeit-Typen ansehen ...',
  'types.manage': 'Typen verwalten ...',
};
const en: typeof de = {
  'types.broken': 'time-types.json cannot be read: only the built-in types hold until the file is mended.',
  'types.notes': 'Not all of time-types.json holds ({n}), this is left out:',
  'types.more': 'and {n} more',
  'types.open': 'See the time types ...',
  'types.manage': 'Manage the types ...',
};

export type TimeTypesKey = keyof typeof de;
export const timeTypesTexts = chunkTexts<TimeTypesKey>(en, de);
