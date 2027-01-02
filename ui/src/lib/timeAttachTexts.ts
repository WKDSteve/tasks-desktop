// The words of the attachments of a calendar or study entry (`views/TimeEntryDialog.svelte`), English and German;
// they come with the chunk of the dialog (lib/chunkTexts.ts), not with the start of the page (its budget is
// tools/check-bundle-size.py). The menu entry and its hint stay in `i18n`.

import { chunkTexts } from './chunkTexts';

const EN = {
  'time.attach.heading': 'Attachments',
  'time.attach.add': 'Add files',
  'time.attach.hint': 'Pick files, drop them here, or paste a screenshot.',
  'time.attach.busy': 'attaching …',
  'time.attach.none': 'No files attached yet.',
  'time.attach.remove': 'Remove',
  'time.attach.remove_one': 'Remove {name}',
  'time.attach.open_one': 'Open {name}',
  'time.attach.open_failed': '{name} cannot be shown: it is no longer there, too large, or not the kind its name says.',
  'time.attach.save_first': 'Save the entry, then you can attach files to it.',
  'time.attach.kind.video': 'Video',
  'time.attach.kind.image': 'Image',
  'time.attach.kind.screenshot': 'Screenshot',
  'time.attach.kind.audio': 'Audio',
  'time.attach.kind.board': 'Board',
  'time.attach.kind.transcript': 'Transcript',
  'time.attach.kind.badge': 'Badge',
};

const DE: Record<keyof typeof EN, string> = {
  'time.attach.heading': 'Anhänge',
  'time.attach.add': 'Dateien anhängen',
  'time.attach.hint': 'Dateien wählen, hierher ziehen oder einen Screenshot einfügen.',
  'time.attach.busy': 'wird angehängt …',
  'time.attach.none': 'Noch keine Dateien angehängt.',
  'time.attach.remove': 'Entfernen',
  'time.attach.remove_one': '{name} entfernen',
  'time.attach.open_one': '{name} öffnen',
  'time.attach.open_failed': '{name} lässt sich nicht zeigen: nicht mehr da, zu groß oder nicht von der Art, die der Name sagt.',
  'time.attach.save_first': 'Erst den Eintrag speichern, dann lassen sich Dateien anhängen.',
  'time.attach.kind.video': 'Video',
  'time.attach.kind.image': 'Bild',
  'time.attach.kind.screenshot': 'Screenshot',
  'time.attach.kind.audio': 'Audio',
  'time.attach.kind.board': 'Board',
  'time.attach.kind.transcript': 'Transkript',
  'time.attach.kind.badge': 'Abzeichen',
};

export type TimeAttachKey = keyof typeof EN;
export const timeAttachTexts = chunkTexts<TimeAttachKey>(EN, DE);
