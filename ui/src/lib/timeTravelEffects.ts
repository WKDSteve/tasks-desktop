// What a special filter adds to the time travel: a table from the sort of a filter (a project, a plan, an area, a tag)
// to the animation it plays. The first and only entry is the milestone of a project: the player holds for a moment on
// a day a plan of it, a stage of a plan or the project itself was finished, and shows it. A filter without an entry
// plays as before. What was reached on which day is the engine's (`events` of `tasks.history`, rule WEB-13).

import type { History, HistoryEvent, Snapshot } from './contract';
import type { Filter } from './filter';
import { daysBetween } from './timeline';

/** The sorts of a filter an animation can be hung on, the most special first: the first one chosen counts. */
export const FILTER_SORTS = ['project', 'plan', 'tag', 'area'] as const;
export type FilterSort = (typeof FILTER_SORTS)[number];

/** An animation: which events of the history it stops at, and how. */
export interface Effect {
  name: 'milestone';
  /** How long the player holds at an event, in ms. */
  holdMs: number;
  /** How much larger the mark of the event gets while the player holds there (1: not at all). */
  grow: number;
  /** Whether an event belongs to the value chosen in the filter. */
  keeps(event: HistoryEvent, value: string): boolean;
}

export type Effects = Partial<Record<FilterSort, Effect>>;

/** The table: another animation is one more entry here (and its marks in `TimeTravel.svelte`). */
export const EFFECTS: Effects = {
  project: {
    name: 'milestone',
    holdMs: 1600,
    grow: 1.8,
    keeps: (event, project) => event.project === project || (event.kind === 'project_done' && event.id === project),
  },
};

/** The one value a filter chooses of a sort; null for none, for several, and for "not written". */
export function chosenOf(filter: Pick<Filter, 'areas' | 'fields' | 'others'>, sort: FilterSort): string | null {
  const values = sort === 'area' ? filter.areas : (filter.fields[sort] ?? []);
  if (sort !== 'area' && (filter.others[sort] ?? []).length > 0) return null;
  const [value] = values;
  return values.length === 1 && value !== undefined && value !== '' && value !== 'none' ? value : null;
}

/** The animation of a filter and the value it is about, or null: the usual time travel. */
export function effectOf(filter: Pick<Filter, 'areas' | 'fields' | 'others'>, effects: Effects = EFFECTS): { effect: Effect; value: string } | null {
  for (const sort of FILTER_SORTS) {
    const effect = effects[sort];
    const value = effect ? chosenOf(filter, sort) : null;
    if (effect && value !== null) return { effect, value };
  }
  return null;
}

/** A day of the series something was reached on. */
export interface Milestone {
  /** The day as a position of the player (days since the first day). */
  pos: number;
  events: HistoryEvent[];
}

/** The days the animation stops at, the earlier first; the events of one day are one stop. */
export function milestonesOf(doc: Pick<History, 'events'> | null, chosen: { effect: Effect; value: string } | null, since: string, until: string): Milestone[] {
  if (doc === null || chosen === null) return [];
  const days = new Map<number, HistoryEvent[]>();
  for (const event of doc.events ?? []) {
    if (event.day < since || event.day > until || !chosen.effect.keeps(event, chosen.value)) continue;
    const pos = daysBetween(since, event.day);
    days.set(pos, [...(days.get(pos) ?? []), event]);
  }
  return [...days].map(([pos, events]) => ({ pos, events })).toSorted((a, b) => a.pos - b.pos);
}

/** The milestones of the days `from`..`to` of the window behind the head. */
export const within = (all: readonly Milestone[], from: number, to: number): Milestone[] => all.filter((m) => m.pos >= from && m.pos <= to);

/**
 * What is still open of what can become a milestone: the plans (with their project), the stages with an open task, the
 * projects. Another value means something was finished, opened again or moved, so the events are asked again.
 */
export function openStand(snapshot: Pick<Snapshot, 'tasks' | 'plans' | 'projects'> | null): string {
  if (snapshot === null) return '';
  const stages = new Set(snapshot.tasks.filter((x) => x.plan && x.phase).map((x) => JSON.stringify([x.plan, x.phase])));
  const plans = (snapshot.plans ?? []).map((x) => JSON.stringify([x.id, x.project ?? null]));
  return JSON.stringify([[...stages].toSorted(), plans.toSorted(), (snapshot.projects ?? []).map((x) => x.id).toSorted()]);
}
