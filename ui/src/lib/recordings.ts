// The recordings (videos and sounds) below `assets/` of a container: which file is one, and whether a text points at
// one. The player itself is `views/RecordingPlayer.svelte`, loaded when a recording is first opened.

import { safeRecordingPlace } from 'appkit-ui';

/** A place somebody asked the player for. `ask` counts the asks, so the same place asked again leads there again. */
export interface RecordingAsk {
  file: string;
  start: number;
  ask: number;
}

/** A path below `assets/` that names a recording the player plays. */
export function isRecording(path: string | undefined): path is string {
  return typeof path === 'string' && safeRecordingPlace(encodeURI(path)) !== null;
}

/** The name of a recording for the title of the player: its file name. */
export function recordingName(file: string): string {
  return file.slice(file.lastIndexOf('/') + 1);
}

// The address of a Markdown link, plain or in angle brackets.
const LINK = /\]\(\s*(?:<([^>\n]*)>|([^\s)]+))/g;

/** Whether a text has a link to a recording of its folder: only then it is drawn as Markdown for the places in it. */
export function hasRecordingLink(text: string): boolean {
  for (const m of text.matchAll(LINK)) {
    if (safeRecordingPlace(m[1] ?? m[2] ?? '') !== null) return true;
  }
  return false;
}

/** The next ask for a place: one more than the last. */
export function askFor(last: RecordingAsk | null, file: string, start: number): RecordingAsk {
  return { file, start, ask: (last?.ask ?? 0) + 1 };
}
