// Two cards of the statistics that ask one question each: which open tasks bring much and cost little (effort by
// value), and which have lain for long (their age from `created`). Both count the tasks the filter keeps, and a cell
// or a bar is a filter that shows exactly the tasks it counted.

import type { TaskEntry } from './contract';
import { dayOf, type Filter } from './filter';
import { addDays } from './finished';
import { DAYS } from './stats';

/** The open tasks by effort and value. */
export interface WorthGrid {
  /** The columns: the sizes of the vault, and `DAYS` when a task has an effort in days. */
  efforts: string[];
  /** The rows, the highest value first. */
  values: number[];
  counts: ReadonlyMap<string, number>;
  /** The largest number of a cell. */
  most: number;
  /** The tasks without an effort or without a value: in no cell. */
  without: number;
}

const cell = (effort: string, value: number): string => `${value} ${effort}`;
const columnOf = (effort: string, sizes: readonly string[]): string => (sizes.includes(effort) ? effort : DAYS);

export function worthOf(tasks: readonly TaskEntry[], ranges: { efforts: readonly string[]; values: readonly number[] }): WorthGrid {
  const counts = new Map<string, number>();
  const values = new Set(ranges.values);
  let without = 0;
  let days = false;
  for (const { effort, value } of tasks) {
    if (effort === undefined || effort === '' || value === undefined) {
      without += 1;
      continue;
    }
    const column = columnOf(effort, ranges.efforts);
    days ||= column === DAYS;
    values.add(value);
    counts.set(cell(column, value), (counts.get(cell(column, value)) ?? 0) + 1);
  }
  return {
    efforts: [...ranges.efforts, ...(days ? [DAYS] : [])],
    values: [...values].sort((a, b) => b - a),
    counts,
    most: Math.max(0, ...counts.values()),
    without,
  };
}

export const countAt = (grid: WorthGrid, effort: string, value: number): number => grid.counts.get(cell(effort, value)) ?? 0;

/** How many steps the tint of a cell has. */
export const STEPS = 4;

/** The step of the tint for a number: none for nothing, the last for the largest. */
export const stepOf = (n: number, most: number): number => (n <= 0 ? 0 : Math.ceil((n / most) * STEPS));

/** The filter of a cell: the one that is on, with its effort (the ones in days `tasks` have) and its value. */
export function worthFilter(base: Filter, tasks: readonly TaskEntry[], sizes: readonly string[], effort: string, value: number): Filter {
  const efforts =
    effort === DAYS
      ? [...new Set(tasks.flatMap((t) => (t.value === value && t.effort && columnOf(t.effort, sizes) === DAYS ? [t.effort] : [])))]
      : [effort];
  return { ...base, fields: { ...base.fields, effort: efforts, value: [String(value)] } };
}

/** The classes of the age: the name of each and the most days it holds; the last has no end. */
export const AGES = [
  { id: 'week', upTo: 7 },
  { id: 'weeks', upTo: 14 },
  { id: 'month', upTo: 30 },
  { id: 'months2', upTo: 60 },
  { id: 'months3', upTo: 90 },
  { id: 'older', upTo: null },
] as const;
export type AgeId = (typeof AGES)[number]['id'];

/** Days, both included; an open side holds every day. */
export interface DaySpan {
  from?: string;
  to?: string;
}

export interface AgeRow {
  id: AgeId;
  /** The days of `created` the class holds. */
  span: DaySpan;
  count: number;
}

/** The classes with the days they hold on `today`; the youngest has no last day (a task dated ahead is young). */
export function ageSpans(today: string): { id: AgeId; span: DaySpan }[] {
  return AGES.map(({ id, upTo }, i) => {
    const before = AGES[i - 1]?.upTo;
    return {
      id,
      span: {
        ...(upTo === null ? {} : { from: addDays(today, -upTo) }),
        ...(typeof before === 'number' ? { to: addDays(today, -before - 1) } : {}),
      },
    };
  });
}

const holds = (span: DaySpan, day: string): boolean => (span.from === undefined || day >= span.from) && (span.to === undefined || day <= span.to);

export function agesOf(tasks: readonly TaskEntry[], today: string): { rows: AgeRow[]; without: number } {
  const days = tasks.map((task) => dayOf(task, 'created'));
  return {
    rows: ageSpans(today).map(({ id, span }) => ({ id, span, count: days.filter((day) => day !== undefined && holds(span, day)).length })),
    without: days.filter((day) => day === undefined).length,
  };
}

/** The filter of a class: the one that is on, its days of `created` narrowed to those of the class. */
export function ageFilter(base: Filter, span: DaySpan): Filter {
  const on = base.dates.created;
  const from = [on?.from, span.from].filter((d) => d !== undefined).sort().at(-1);
  const to = [on?.to, span.to].filter((d) => d !== undefined).sort().at(0);
  return { ...base, dates: { ...base.dates, created: { ...(from ? { from } : {}), ...(to ? { to } : {}) } } };
}
