// The words of the question before an export takes areas that are not released (views/ExportAskDialog.svelte), with its
// chunk and not with the start of the page (lib/chunkTexts.ts).

import { chunkTexts } from './chunkTexts';

const EN = {
  'exportask.title': 'Export areas that are not released?',
  'exportask.lead': 'Only public and internal areas leave the app on their own. This export also holds:',
  'exportask.private': 'Private ({n})',
  'exportask.unclassified': 'Not classified ({n})',
  'exportask.no_classes':
    'No area of this vault has a class yet. The classes stand in the file areas.json: in the page without the hub in the folder you chose, with the hub in its configuration.',
  'exportask.some': 'Only released areas',
  'exportask.all': 'Export everything',
};

export type ExportAskKey = keyof typeof EN;

const DE: Record<ExportAskKey, string> = {
  'exportask.title': 'Nicht freigegebene Bereiche exportieren?',
  'exportask.lead': 'Von selbst verlassen nur öffentliche und interne Bereiche die App. Dieser Export enthält auch:',
  'exportask.private': 'Privat ({n})',
  'exportask.unclassified': 'Nicht eingestuft ({n})',
  'exportask.no_classes':
    'Noch kein Bereich dieses Vaults ist eingestuft. Die Klassen stehen in der Datei areas.json: in der Seite ohne Hub im gewählten Ordner, mit Hub in dessen Konfiguration.',
  'exportask.some': 'Nur freigegebene Bereiche',
  'exportask.all': 'Alles exportieren',
};

export const exportAskTexts = chunkTexts<ExportAskKey>(EN, DE);
