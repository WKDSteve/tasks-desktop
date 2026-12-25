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
  // A name with `#` or `?` is no place the reader could name, and read as an address it would point at another file
  // (`assets/a.mp4#1.mp4` at `assets/a.mp4`): such a file stays its name, as text.
  return typeof path === 'string' && !/[#?]/.test(path) && safeRecordingPlace(encodeURI(path)) !== null;
}

// The endings that hold a sound and never a picture (`ogg` and `webm` may hold either: they keep the picture).
const SOUNDS: readonly string[] = ['mp3', 'm4a', 'oga', 'opus', 'wav', 'flac'];

/** Whether a recording is a sound alone: the player then shows its controls and no empty picture. */
export function isSound(file: string): boolean {
  return SOUNDS.includes(file.slice(file.lastIndexOf('.') + 1).toLowerCase());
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
