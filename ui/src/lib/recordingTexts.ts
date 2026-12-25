// The words of a recording that runs (views/RecordingState.svelte); they come with the chunk of the attach buttons
// (lib/chunkTexts.ts), not with the start.

import { chunkTexts } from './chunkTexts';

const EN = {
  'rec.time': 'Recorded so far',
  'rec.level': 'Sound level',
  'rec.no_sound': 'without sound',
  'rec.silent': 'No sound has arrived yet: is the microphone muted?',
  'rec.nearly_large': 'The recording is nearly 100 MB: GitHub refuses a file of that size in a Git vault. Stop now and record the rest anew.',
  'rec.large': 'The recording is over 100 MB: in a Git vault GitHub refuses it on a push.',
};

const DE: Record<keyof typeof EN, string> = {
  'rec.time': 'Bisher aufgenommen',
  'rec.level': 'Pegel',
  'rec.no_sound': 'ohne Ton',
  'rec.silent': 'Bisher kam kein Ton an: Ist das Mikrofon stumm?',
  'rec.nearly_large': 'Die Aufnahme hat fast 100 MB: So große Dateien lehnt GitHub in einem Git-Vault ab. Jetzt beenden und den Rest neu aufnehmen.',
  'rec.large': 'Die Aufnahme ist über 100 MB groß: In einem Git-Vault lehnt GitHub sie beim Push ab.',
};

export type RecordingKey = keyof typeof EN;
export const recordingTexts = chunkTexts<RecordingKey>(EN, DE);
