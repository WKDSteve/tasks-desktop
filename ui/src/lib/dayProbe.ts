// What a chart over days or weeks says about one of them, and which of them a pointer or a key means. The drawing
// stays the chart's; `DayProbe.svelte` puts the readout and the keys over it. Nothing here knows a figure of the vault.

/** One row of the readout: a value with its name, and the class that colours its key (the chart's own). */
export interface ProbeLine {
  name: string;
  value: string;
  /** The class of the swatch (a band, a bar); none: the row has no key. */
  swatch?: string;
}

/** One day or week of a chart. */
export interface ProbePoint {
  /** The day (or the first day of the week), `YYYY-MM-DD`: what a choice hands on. */
  key: string;
  /** Where it stands across the plot, 0 (start) to 1 (end). */
  at: number;
  /** The first line of the readout: the day or week in words. */
  head: string;
  /** The sum, or the one figure; null: the chart knows nothing of that day. */
  total: string | null;
  /** What `total` is called (the figure, "Total"). */
  totalName: string;
  /** A word behind the total ("carried over", "incomplete"). */
  note?: string;
  /** Why this point has no figure, where the chart knows more than "unknown" (a day not begun yet). */
  gap?: string;
  /** The values the total is made of, in the order of the drawing; empty for one figure. */
  lines: readonly ProbeLine[];
}

/** The parts of the box that are not plot, as fractions of its width (the axis numbers, the margin). */
export interface ProbeInset {
  start: number;
  end: number;
}

/**
 * The point nearest to `fraction` (0 to 1 across the whole box), or null without points. A pointer left or right of
 * the plot means its first or last point: the reader aims at a day, never at a mark.
 */
export function nearestPoint(points: readonly ProbePoint[], fraction: number, inset: ProbeInset = { start: 0, end: 0 }): number | null {
  if (points.length === 0) return null;
  const width = 1 - inset.start - inset.end;
  const at = width <= 0 ? 0 : (fraction - inset.start) / width;
  let best = 0;
  let distance = Infinity;
  points.forEach((p, i) => {
    const d = Math.abs(p.at - at);
    if (d < distance) {
      distance = d;
      best = i;
    }
  });
  return best;
}

/** Where a key takes the readout from `index` (null: nothing shown yet, the last point is where it starts), or null when the key is not one of the probe's. */
export function stepPoint(key: string, index: number | null, count: number): number | null {
  if (count === 0) return null;
  const last = count - 1;
  const from = index ?? last;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return index === null ? last : Math.max(0, from - 1);
    case 'ArrowRight':
    case 'ArrowUp':
      return index === null ? last : Math.min(last, from + 1);
    case 'PageDown':
      return Math.max(0, from - 7);
    case 'PageUp':
      return Math.min(last, from + 7);
    case 'Home':
      return 0;
    case 'End':
      return last;
    default:
      return null;
  }
}

/** The readout of a point in one sentence (what a screen reader is told when the point changes). */
export function pointText(point: ProbePoint, unknown: string): string {
  const total = point.total === null ? (point.gap ?? unknown) : `${point.totalName} ${point.total}${point.note ? ` (${point.note})` : ''}`;
  const lines = point.total === null ? [] : point.lines.map((l) => `${l.name} ${l.value}`);
  return [`${point.head}: ${total}`, ...lines].join(', ');
}

/** Where the point stands across the whole box, in percent (the hairline and the readout are placed by it). */
export const pointLeft = (point: ProbePoint, inset: ProbeInset = { start: 0, end: 0 }): number =>
  Math.round((inset.start + point.at * (1 - inset.start - inset.end)) * 10000) / 100;
