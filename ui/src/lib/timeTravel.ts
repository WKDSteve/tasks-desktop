// The player of the time travel (concept D1 to D8 in the vault): its state and how it moves through time.
// Pure functions over a plain value; the page drives `tick` from `requestAnimationFrame` and draws `pos`.
// No counting of tasks here: the numbers per window come from the engine (rule WEB-13).

/** `smooth` lets time run steadily; `steps` jumps one window per beat and glides there (D8). */
export type Mode = 'smooth' | 'steps';

/** Speeds offered by the player (D3). */
export const SPEEDS = [0.5, 1, 2, 4, 8] as const;
/** Window widths in days: day, week, month (D2). */
export const WIDTHS = { day: 1, week: 7, month: 30 } as const;
/** Days per second at 1x in mode `smooth` (D8: 120 days in 40 s). */
export const SMOOTH_DAYS_PER_SECOND = 3;
/** Longest glide of a step, in ms (D8). */
export const GLIDE_MAX_MS = 400;
/** Pause before a loop starts again from the first day, in ms. */
export const LOOP_PAUSE_MS = 400;
/** Longest frame `tick` takes into account: a tab in the background must not leap ahead. */
export const MAX_FRAME_MS = 100;

/** A glide from one position to another, measured in elapsed ms. */
export interface Glide {
  from: number;
  to: number;
  elapsed: number;
  duration: number;
}

export interface Player {
  /** The last day of the series; positions run from 0 (first day) to `span` (today). */
  span: number;
  /** Position in days since the first day, a fraction while time runs (D8). */
  pos: number;
  playing: boolean;
  speed: number;
  /** Width of the window in days. */
  width: number;
  mode: Mode;
  loop: boolean;
  /** `prefers-reduced-motion`: no glide, no `smooth`, no running on its own (D7). */
  reduced: boolean;
  glide: Glide | null;
  /** In mode `steps`: ms until the next step while playing. */
  untilStep: number;
  /** Ms the player still stays at a stop (`Stops`) while playing; 0: time runs. */
  stay: number;
  /** Playing begins at the first day: a stop on that very day counts, though the head does not run onto it. */
  begun: boolean;
}

/** Positions the player holds at for a moment while it plays (a milestone, `timeTravelEffects.ts`), ascending. */
export interface Stops {
  at: readonly number[];
  ms: number;
}
export const NO_STOPS: Stops = { at: [], ms: 0 };

export interface PlayerOptions {
  span: number;
  pos?: number;
  speed?: number;
  width?: number;
  mode?: Mode;
  loop?: boolean;
  reduced?: boolean;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

/** Ease-out (cubic): fast start, soft landing. */
export function easeOut(k: number): number {
  const t = clamp(k, 0, 1);
  return 1 - (1 - t) ** 3;
}

/** Ms between two steps in mode `steps` (D3: 1x = one step per second). */
export function beatMs(speed: number): number {
  return 1000 / speed;
}

/** Duration of the glide of one step: shorter at higher speed, never longer than `GLIDE_MAX_MS`. */
export function glideMs(speed: number): number {
  return Math.min(GLIDE_MAX_MS, 900 / speed);
}

/** Days per second in mode `smooth`. */
export function daysPerSecond(speed: number): number {
  return SMOOTH_DAYS_PER_SECOND * speed;
}

const validSpeed = (s: number | undefined, fallback: number): number =>
  s !== undefined && Number.isFinite(s) && s > 0 ? s : fallback;
const validWidth = (w: number | undefined, fallback: number): number =>
  w !== undefined && Number.isInteger(w) && w > 0 ? w : fallback;

/** A held player; it starts at today (the end of the series) and never runs on its own (D7). */
export function createPlayer(opts: PlayerOptions): Player {
  const span = Math.max(0, Math.floor(opts.span));
  const reduced = opts.reduced ?? false;
  return {
    span,
    pos: clamp(opts.pos ?? span, 0, span),
    playing: false,
    speed: validSpeed(opts.speed, 1),
    width: validWidth(opts.width, WIDTHS.week),
    mode: reduced ? 'steps' : (opts.mode ?? 'smooth'),
    loop: opts.loop ?? false,
    reduced,
    glide: null,
    untilStep: 0,
    stay: 0,
    begun: false,
  };
}

/** The window behind a position: the `width` days ending at the day of `pos`, cut at the first day. */
export function windowAt(pos: number, width: number): { from: number; to: number } {
  const to = Math.max(0, Math.floor(pos));
  return { from: Math.max(0, to - width + 1), to };
}

/** The day (ISO date) at a position, counted from the first day of the series. */
export function dateAt(first: string, pos: number): string {
  const day = Date.parse(`${first}T00:00:00Z`) + Math.floor(pos) * 86_400_000;
  return new Date(day).toISOString().slice(0, 10);
}

/** Where the player is heading: the end of a running glide, else the position. */
export function target(p: Player): number {
  return p.glide ? p.glide.to : p.pos;
}

/** Glide to a position (cut at both ends); with reduced motion it is there at once. */
export function glideTo(p: Player, to: number): Player {
  if (!Number.isFinite(to)) return p;
  const goal = clamp(to, 0, p.span);
  if (p.reduced || goal === p.pos) return { ...p, pos: goal, glide: null };
  return { ...p, glide: { from: p.pos, to: goal, elapsed: 0, duration: glideMs(p.speed) } };
}

/** Play from here; at the end it starts again from the first day. With reduced motion only one step (D7). */
export function play(p: Player): Player {
  if (p.span === 0) return { ...p, playing: false };
  if (p.reduced) return glideTo({ ...p, playing: false }, target(p) + p.width);
  const pos = p.pos >= p.span ? 0 : p.pos;
  return { ...p, pos, glide: null, playing: true, untilStep: 0, stay: 0, begun: pos === 0 };
}

/** Hold: stays where it is, also in the middle of a glide. */
export function pause(p: Player): Player {
  return { ...p, playing: false, glide: null, stay: 0 };
}

export function toggle(p: Player): Player {
  return p.playing ? pause(p) : play(p);
}

/** `n` windows forward (negative: back), held, cut at the first day and today. Steps in a row add up. */
export function step(p: Player, n: number): Player {
  return glideTo({ ...p, playing: false, stay: 0 }, target(p) + n * p.width);
}

/** Jump to a day with a glide (today, first day, a point on the axis), held. */
export function jump(p: Player, day: number): Player {
  return glideTo({ ...p, playing: false, stay: 0 }, day);
}

export const today = (p: Player): Player => jump(p, p.span);
export const first = (p: Player): Player => jump(p, 0);

/** The scrubber: straight to the day, no glide, held. */
export function seek(p: Player, day: number): Player {
  if (!Number.isFinite(day)) return pause(p);
  return { ...pause(p), pos: clamp(day, 0, p.span) };
}

/** A new speed takes effect at once: in `steps` the next step never waits longer than one new beat. */
export function setSpeed(p: Player, speed: number): Player {
  const s = validSpeed(speed, p.speed);
  return { ...p, speed: s, untilStep: Math.min(p.untilStep, beatMs(s)) };
}

/** A new window width; the position (the date) stays where it is. */
export function setWidth(p: Player, width: number): Player {
  return { ...p, width: validWidth(width, p.width) };
}

/** A new mode; `smooth` is refused with reduced motion. */
export function setMode(p: Player, mode: Mode): Player {
  if (p.reduced && mode === 'smooth') return p;
  return { ...p, mode, glide: null, untilStep: 0 };
}

export function setLoop(p: Player, loop: boolean): Player {
  return { ...p, loop };
}

/** Reduced motion switched on: a running glide lands at once, `smooth` becomes `steps`, playing holds. */
export function setReduced(p: Player, reduced: boolean): Player {
  if (!reduced) return { ...p, reduced };
  return { ...p, reduced, mode: 'steps', playing: false, pos: target(p), glide: null, stay: 0 };
}

/** A new series (the data was loaded again): the position stays, cut at the new end. */
export function setSpan(p: Player, span: number): Player {
  const s = Math.max(0, Math.floor(span));
  const glide = p.glide ? { ...p.glide, to: clamp(p.glide.to, 0, s), from: clamp(p.glide.from, 0, s) } : null;
  return { ...p, span: s, pos: clamp(p.pos, 0, s), glide };
}

/** One frame, `dt` ms after the last one. While it plays it stays at each of the `stops` for a moment, then runs on. */
export function tick(p: Player, dt: number, stops: Stops = NO_STOPS): Player {
  const ms = clamp(Number.isFinite(dt) ? dt : 0, 0, MAX_FRAME_MS);
  if (p.playing && p.stay > ms) return { ...p, stay: p.stay - ms };
  const next = run({ ...p, stay: 0, begun: false }, ms);
  if (!p.playing || stops.ms <= 0) return next;
  const from = p.begun ? p.pos - 1 : p.pos;
  // the loop began again in this frame: first what lay between the head and the end
  const again = next.pos < p.pos;
  const stop = stops.at.find((at) => at > from && at <= (again ? p.span : next.pos));
  if (stop === undefined) return again && stops.at[0] === 0 ? { ...next, stay: stops.ms } : next;
  // a glide across the stop is held where it is and ends afterwards
  const glide = p.glide && !next.glide ? { ...p.glide, elapsed: p.glide.duration } : next.glide;
  return { ...next, pos: stop, glide, playing: true, stay: stops.ms };
}

/** One frame of `ms` without a stop. */
function run(p: Player, ms: number): Player {
  let next: Player = p;
  if (next.glide) {
    const g = next.glide;
    const elapsed = g.elapsed + ms;
    next =
      elapsed >= g.duration
        ? { ...next, pos: g.to, glide: null }
        : { ...next, pos: g.from + (g.to - g.from) * easeOut(elapsed / g.duration), glide: { ...g, elapsed } };
  }
  if (!next.playing) return next;
  if (next.mode === 'smooth') {
    next = { ...next, pos: Math.min(next.span, next.pos + (ms / 1000) * daysPerSecond(next.speed)) };
  } else {
    const untilStep = next.untilStep - ms;
    next = { ...next, untilStep };
    if (!next.glide && untilStep <= 0) next = { ...glideTo(next, next.pos + next.width), untilStep: beatMs(next.speed) };
  }
  if (next.pos >= next.span && !next.glide) {
    next = next.loop ? { ...next, pos: 0, untilStep: LOOP_PAUSE_MS } : { ...next, playing: false };
  }
  return next;
}
