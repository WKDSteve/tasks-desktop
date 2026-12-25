// A place somebody asked the player of a recording for. Apart from `recordings.ts`, which knows the reader of the kit:
// a view that only opens the player (the detail of a task is part of the start) takes this and nothing of the kit.

/** A place somebody asked the player for. `ask` counts the asks, so the same place asked again leads there again. */
export interface RecordingAsk {
  file: string;
  start: number;
  ask: number;
}

/** The next ask for a place: one more than the last. */
export function askFor(last: RecordingAsk | null, file: string, start: number): RecordingAsk {
  return { file, start, ask: (last?.ask ?? 0) + 1 };
}
