// How a plan grew (`tasks.plan_history`): the geometry of its two lines. Every figure is the engine's (rule WEB-13): it
// names the days on which one changed, and between two of them nothing did, so the lines are steps, never slopes.

import type { PlanHistory, PlanHistoryPoint } from './contract';

const DAY_MS = 86_400_000;
/** Days since 1970 of a `YYYY-MM-DD`. */
const dayNumber = (day: string): number => Math.round(Date.parse(`${day}T00:00:00Z`) / DAY_MS);
const dayName = (n: number): string => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** Above this many days (a file with a wrong `created`) only the days with a change are points of the readout. */
export const MAX_DAYS = 3660;

/** One day of the readout, and where it stands across the plot, 0 (first day) to 1 (last day). */
export interface HistoryDay extends PlanHistoryPoint {
  at: number;
}

/** Every day from the first to the last, each with the figures of the last change before or on it. */
export function daysOf(points: readonly PlanHistoryPoint[]): HistoryDay[] {
  const first = points[0];
  const last = points.at(-1);
  if (!first || !last) return [];
  const from = dayNumber(first.day);
  const span = dayNumber(last.day) - from;
  const atOf = (n: number): number => (span <= 0 ? 1 : (n - from) / span);
  if (span > MAX_DAYS) return points.map((p) => ({ ...p, at: atOf(dayNumber(p.day)) }));
  const out: HistoryDay[] = [];
  let i = 0;
  for (let n = from; n <= from + span; n += 1) {
    const day = dayName(n);
    while (i + 1 < points.length && (points[i + 1] as PlanHistoryPoint).day <= day) i += 1;
    const p = points[i] as PlanHistoryPoint;
    out.push({ day, total: p.total, done: p.done, at: atOf(n) });
  }
  return out;
}

/** The whole step between two lines of the grid, so that three to five of them cross the plot. */
export function gridStep(highest: number): number {
  const raw = highest / 4;
  if (raw <= 1) return 1;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const unit = raw / pow;
  return (unit <= 1 ? 1 : unit <= 2 ? 2 : unit <= 5 ? 5 : 10) * pow;
}

export interface PlanLines {
  /** The steps of all tasks and of the finished ones. */
  total: string;
  done: string;
  ticks: { value: number; y: number }[];
  max: number;
}

const round1 = (n: number): number => Math.round(n * 10) / 10;

/** The height of a value in a plot of `height` whose top is `max`. */
export const heightOf = (value: number, max: number, height: number): number => round1(height * (1 - value / max));

/** The two lines in a plot of `width` x `height`; a plan of one day is two level lines over the whole width. */
export function linesOf(points: readonly PlanHistoryPoint[], width: number, height: number): PlanLines {
  const highest = Math.max(1, ...points.map((p) => p.total));
  const step = gridStep(highest);
  const max = Math.ceil(highest / step) * step;
  const from = dayNumber(points[0]?.day ?? '1970-01-01');
  const span = dayNumber(points.at(-1)?.day ?? '1970-01-01') - from;
  const draw = (value: (p: PlanHistoryPoint) => number): string => {
    let d = '';
    let y = NaN;
    points.forEach((p, i) => {
      const x = span <= 0 ? width : round1(((dayNumber(p.day) - from) / span) * width);
      const next = heightOf(value(p), max, height);
      if (i === 0) d = `M0 ${next}`;
      if (i > 0 || span <= 0) d += `H${x}`;
      if (i > 0 && next !== y) d += `V${next}`;
      y = next;
    });
    return d;
  };
  const ticks = Array.from({ length: Math.round(max / step) + 1 }, (_, i) => ({ value: i * step, y: heightOf(i * step, max, height) }));
  return { total: draw((p) => p.total), done: draw((p) => p.done), ticks, max };
}

/**
 * Where the names at the ends of the lines stand: as near as they can to the heights they name (given from the top
 * down), never closer than `gap` and never outside 0 to `height`.
 */
export function spread(wanted: readonly number[], gap: number, height: number): number[] {
  const out: number[] = [];
  for (const y of wanted) out.push(Math.max(y, (out.at(-1) ?? -Infinity) + gap));
  let limit = height;
  for (let i = out.length - 1; i >= 0; i -= 1) {
    out[i] = Math.min(out[i] as number, limit);
    limit = (out[i] as number) - gap;
  }
  return out;
}

/** The figures at the end of a history. */
export function endOf(doc: PlanHistory): { total: number; done: number; open: number } {
  const last = doc.points.at(-1) ?? { total: 0, done: 0 };
  return { total: last.total, done: last.done, open: last.total - last.done };
}

/**
 * What the history of a plan depends on, as far as the page knows it: the plan, its open tasks and the day. The engine
 * reads the git history for it (up to 4 s), so another change of the vault is no reason to ask again.
 */
export function historyKey(plan: string, tasks: readonly { id: string; plan?: string }[], today: string): string {
  const open = tasks.filter((task) => task.plan === plan).map((task) => task.id);
  return [plan, today, ...open.toSorted()].join('|');
}
