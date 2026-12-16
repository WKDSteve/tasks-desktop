// The files of a meeting's call as the page shows them (capability `meeting_call_files` of the engine): the transcript
// as lines with their time, the heading the recap is written under, and what a path or an address of the call is.
// Pure: the engine judges the fields (`recording`, `transcript`, `## Zusammenfassung`), the page only shows them.

/** One line of a transcript: the time it begins (`01:02:03`, `02:03`; empty in a plain text) and what was said. */
export interface Cue {
  at: string;
  text: string;
}

/** The most lines shown of one transcript (a day of calls); the rest is said to be left out. */
export const MAX_CUES = 5000;

/** A timing line of WebVTT or SRT: `00:01:02.500 --> 00:01:04.000` (SRT writes `,` before the milliseconds). */
const TIMING = /^\s*((?:\d{1,2}:)?\d{1,2}:\d{2})[.,]\d{1,3}\s*-->\s*(?:\d{1,2}:)?\d{1,2}:\d{2}[.,]\d{1,3}/;

/** A tag of a cue (`<v Rick>`, `<b>`, `<00:00:01.000>`): the voice becomes the speaker, every other tag goes. */
const VOICE = /^<v(?:\.[^\s>]*)?\s+([^>]+)>/;
const TAG = /<[^>]*>/g;

/** The time as it is shown: without a leading `00:` hour. */
function shownTime(at: string): string {
  const parts = at.split(':');
  return parts.length === 3 && parts[0] !== undefined && Number(parts[0]) === 0 ? parts.slice(1).join(':') : at;
}

/**
 * The lines of a transcript: a WebVTT or SRT file (told by its timing lines) as one line per cue with its time and
 * the speaker of a voice tag (`Rick: …`), the lines of a cue joined; a plain text as its lines that hold text.
 * `cut` says that more lines were there than `MAX_CUES`.
 */
export function cuesOf(text: string): { cues: Cue[]; cut: boolean } {
  const lines = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const timed = lines.some((line) => TIMING.test(line));
  const cues: Cue[] = [];
  let cut = false;
  const add = (cue: Cue): void => {
    if (cue.text === '') return;
    if (cues.length >= MAX_CUES) cut = true;
    else cues.push(cue);
  };
  if (!timed) {
    for (const line of lines) add({ at: '', text: line.trim() });
    return { cues, cut };
  }
  let at: string | null = null;
  let said: string[] = [];
  const flush = (): void => {
    if (at !== null) add({ at, text: said.join(' ').trim() });
    at = null;
    said = [];
  };
  for (const line of lines) {
    const timing = TIMING.exec(line);
    if (timing) {
      flush();
      at = shownTime(timing[1] ?? '');
    } else if (line.trim() === '') {
      flush();
    } else if (at !== null) {
      const voice = VOICE.exec(line.trim());
      const words = line.replace(TAG, '').trim();
      said.push(voice?.[1] && said.length === 0 ? `${voice[1].trim()}: ${words}` : words);
    }
    // Lines outside a cue (`WEBVTT`, a `NOTE`, the number of an SRT cue, a cue id) are no text.
  }
  flush();
  return { cues, cut };
}

/**
 * The text a chosen file gives the recap field: a WebVTT or SRT file (told by its timing lines) as its lines with their
 * times; any other text as it is, its paragraphs kept (a summary in Markdown loses no blank line).
 */
export function recapFromFile(text: string): string {
  const plain = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return plain.split('\n').some((line) => TIMING.test(line)) ? cueText(cuesOf(plain).cues) : plain.trim();
}

/** The transcript as plain lines for the recap field: `02:03 Rick: …` per cue. */
export function cueText(cues: readonly Cue[]): string {
  return cues.map((c) => (c.at ? `${c.at} ${c.text}` : c.text)).join('\n');
}

/**
 * The heading the recap is written under: the one the body has (`## Zusammenfassung` or `## Recap`); without one, English
 * only when the meeting is written in English (an English heading of the engine and no German one).
 */
export function recapHeading(body: string): 'Zusammenfassung' | 'Recap' {
  if (/^## Zusammenfassung\s*$/m.test(body)) return 'Zusammenfassung';
  if (/^## Recap\s*$/m.test(body)) return 'Recap';
  const english = /^## (Participants|Documents|Minutes|Decisions|Follow-ups|Result)\s*$/m.test(body);
  const german = /^## (Teilnehmer|Unterlagen|Protokoll|Beschlüsse|Folgeaufgaben|Ergebnis)\s*$/m.test(body);
  return english && !german ? 'Recap' : 'Zusammenfassung';
}

/** A value of `recording` or `transcript` that is a file of the meeting's folder (`assets/...`), not an address. */
export function isCallFile(value: string | undefined): boolean {
  return typeof value === 'string' && value.startsWith('assets/');
}

/** The name of a file of the call as shown (`assets/videos/call.mp4` -> `call.mp4`). */
export function callFileName(value: string): string {
  return value.slice(value.lastIndexOf('/') + 1);
}

/** The folder a recording goes to: a sound (`audio/*`, `.m4a`, `.mp3`, ...) `audio`, everything else `video`. */
export function recordingKind(file: { name: string; type: string }): 'video' | 'audio' {
  if (file.type.startsWith('audio/')) return 'audio';
  if (file.type.startsWith('video/')) return 'video';
  return /\.(m4a|mp3|wav|ogg|oga|opus|aac|flac)$/i.test(file.name) ? 'audio' : 'video';
}

/** The endings the transcript picker offers (the engine's `CALL_FILES.transcript`). */
export const TRANSCRIPT_ACCEPT = '.vtt,.srt,.txt,.docx,.md';
/** The endings the recording picker offers (the engine's `CALL_FILES.recording`). */
export const RECORDING_ACCEPT = 'video/*,audio/*,.mp4,.webm,.mov,.mkv,.m4a,.mp3,.wav,.ogg';
/** The largest file read into the recap field (a transcript of a day is far smaller). */
export const MAX_RECAP_FILE_BYTES = 2 * 1024 * 1024;
