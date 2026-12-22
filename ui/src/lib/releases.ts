// The release targets of plans and projects (`tasks.release_state`, capability `release_state`): which rows a view shows
// and in which order. The state, the tag that fulfils a target and the tag to make are the engine's (rule WEB-13).

import type { ReleaseState } from './contract';

export type ReleaseRow = ReleaseState['items'][number];

/** What asks for something first: a tag that is due, one nobody could look up, one still to come, one that is there. */
const ORDER: readonly ReleaseRow['state'][] = ['due', 'unchecked', 'open', 'tagged'];

/** An unknown state (a newer engine) stands last. */
const rank = (state: string): number => {
  const at = (ORDER as readonly string[]).indexOf(state);
  return at === -1 ? ORDER.length : at;
};

/** The targets of the plan or project `id`, in the order of its file. */
export function targetsOf(rows: readonly ReleaseRow[], id: string): ReleaseRow[] {
  return rows.filter((r) => r.id === id);
}

/** The targets of the vault that are not tagged yet: what is due first, then as the engine lists them. */
export function pendingTargets(rows: readonly ReleaseRow[]): ReleaseRow[] {
  return rows.filter((r) => r.state !== 'tagged').toSorted((a, b) => rank(a.state) - rank(b.state));
}

export function dueCount(rows: readonly ReleaseRow[]): number {
  return rows.filter((r) => r.state === 'due').length;
}
