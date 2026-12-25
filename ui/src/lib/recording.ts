// What a recording that runs shows of itself (views/RecordingState.svelte): how long it runs, how loud it is, how large
// its file is by now. The recorder is the one of `AttachBar`; this only listens beside it.

import type { Lang } from './i18n';

/** The recorder hands out what it has this often, so that the size is known while it runs. */
export const PART_MS = 1000;

/** From here on GitHub refuses a file (the hub says the same once it is attached: `LARGE_FOR_GIT`). */
export const LARGE_FOR_GIT = 100 * 1024 * 1024;
/** The page says it before that, while there is still time to stop. */
export const NEARLY_LARGE = 90 * 1024 * 1024;

/** The quietest sound the meter shows, in decibels below the loudest one. */
const FLOOR_DB = -60;
/** Below this level there is no sound: a muted microphone gives zeros, a silent room a little noise. */
const SILENT = 0.02;
/** So long without a sound from the start on, and the page asks whether the microphone is muted. */
export const SILENT_AFTER_MS = 5000;

/** How loud `samples` (-1 to 1) are, 0 to 1 on a scale the ear knows (decibels). */
export function soundLevel(samples: Float32Array): number {
  let sum = 0;
  for (const s of samples) sum += s * s;
  const rms = samples.length === 0 ? 0 : Math.sqrt(sum / samples.length);
  if (!(rms > 0)) return 0;
  return Math.min(1, Math.max(0, 1 - (20 * Math.log10(rms)) / FLOOR_DB));
}

export const hearsSomething = (level: number): boolean => level > SILENT;

export interface Ear {
  /** How loud it is now, 0 to 1; null while the browser does not let the page listen. */
  level(): number | null;
  close(): void;
}

/** Listen to the sound of `stream`; null when it has none, or the browser has nothing to measure it with. */
export function earOf(stream: MediaStream): Ear | null {
  if (stream.getAudioTracks().length === 0 || typeof AudioContext !== 'function') return null;
  let context: AudioContext | undefined;
  try {
    context = new AudioContext();
    const analyser = context.createAnalyser();
    // connected to nothing behind it: the person does not hear themself
    context.createMediaStreamSource(stream).connect(analyser);
    const samples = new Float32Array(analyser.fftSize);
    const open = context;
    return {
      level: () => {
        if (open.state !== 'running') return null;
        analyser.getFloatTimeDomainData(samples);
        return soundLevel(samples);
      },
      close: () => void open.close().catch(() => undefined),
    };
  } catch {
    // the recording goes on without a meter
    void context?.close().catch(() => undefined);
    return null;
  }
}

const two = (n: number): string => String(n).padStart(2, '0');

/** `0:07`, `12:30`, `1:02:03`. */
export function clockText(ms: number): string {
  const all = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(all / 3600);
  const m = Math.floor(all / 60) % 60;
  return h > 0 ? `${h}:${two(m)}:${two(all % 60)}` : `${m}:${two(all % 60)}`;
}

/** The size of the file by now, in megabytes with one digit: `0.4 MB`, `12,3 MB`. */
export function megabytesText(lang: Lang, bytes: number): string {
  const number = new Intl.NumberFormat(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(bytes / (1024 * 1024));
  return `${number} MB`;
}
