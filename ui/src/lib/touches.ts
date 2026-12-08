// `touches`: the other plans a task or a plan plays into (capability `touches`). Never a membership: a task that plays
// into a plan does not count in it, does not keep it open and does not wait on it. What plays into a plan
// (`touched_by`) is the engine's (WEB-13); this only reads it and finds the open tasks it names in the snapshot.

import type { Snapshot, TaskEntry } from './contract';

/** A plan of the snapshot. */
export type Plan = Snapshot['plans'][number];

/** A choice of a plan, as the multiple choice of the detail takes it. */
export interface PlanOption {
  value: string;
  label: string;
  title: string;
}

/** The plans a task (or a plan) plays into, as written. */
export function touchesOf(item: { touches?: readonly string[] }): string[] {
  return [...(item.touches ?? [])];
}

/**
 * The plans a task can play into: every open plan except its own (the engine warns `touches-own-plan`), and a plan it
 * names that is gone, so that it can be taken out. By title, the id as the more words of the option.
 */
export function touchOptions(plans: readonly Plan[], task: { plan?: string; touches?: readonly string[] }): PlanOption[] {
  const options = plans
    .filter((p) => p.id !== task.plan)
    .map((p) => ({ value: p.id, label: p.title, title: p.id }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const known = new Set(options.map((o) => o.value));
  for (const id of task.touches ?? []) if (!known.has(id)) options.push({ value: id, label: id, title: id });
  return options;
}

/** What `touches` a choice of the detail writes: the list, or `null` (the key goes) when nothing is chosen. */
export function touchesToWrite(next: readonly string[]): string[] | null {
  return next.length > 0 ? [...next] : null;
}

/**
 * The open tasks that play into `plan` (its contributions): those the engine names in `touched_by.tasks` and the
 * tasks of the plans it names in `touched_by.plans`, each once, in the order of the snapshot. Only what the snapshot
 * holds (the open tasks); none for a plan nobody names.
 */
export function contributions(plan: Plan | undefined, tasks: readonly TaskEntry[]): TaskEntry[] {
  const by = plan?.touched_by;
  if (!by) return [];
  const named = new Set(by.tasks);
  const plans = new Set(by.plans);
  return tasks.filter((t) => t.plan !== plan.id && (named.has(t.id) || (t.plan !== undefined && plans.has(t.plan))));
}

/** One plan that others play into, for the connections: who plays into it and how many open tasks do. */
export interface PlanLink {
  id: string;
  title: string;
  plans: string[];
  tasks: string[];
  open: number;
}

/** The plans that others play into (`touched_by`), the most open contributions first, then by title. */
export function planLinks(plans: readonly Plan[]): PlanLink[] {
  return plans
    .filter((p) => p.touched_by !== undefined)
    .map((p) => ({
      id: p.id,
      title: p.title,
      plans: [...(p.touched_by?.plans ?? [])],
      tasks: [...(p.touched_by?.tasks ?? [])],
      open: p.touched_by?.open ?? 0,
    }))
    .sort((a, b) => b.open - a.open || a.title.localeCompare(b.title));
}

/** The codes the engine refuses a `new` with when its `touches` are wrong (`edges.touches_problems`). */
const TOUCHES_CODES = new Set(['touches-unknown', 'touches-own-plan', 'bad-touches']);

/**
 * What the engine said against the `touches` of a write it refused (`invalid_argument` with `details.problems` naming
 * `touches`), as one line for the field, and what else it said in the same refusal (`others`, one line, empty when
 * nothing): the engine names every problem of a task together (an `after` that names no task with a plan that does not
 * exist), and none of them may go unsaid. `null` when the refusal is not about `touches` (or nothing was refused).
 */
export function touchesRefusal(result: {
  results: readonly { ok: boolean; error?: { code?: string; details?: unknown } }[];
}): { touches: string; others: string } | null {
  for (const entry of result.results) {
    if (entry.ok || entry.error?.code !== 'invalid_argument') continue;
    const details = entry.error.details;
    const problems = details !== null && typeof details === 'object' && Object.hasOwn(details, 'problems') ? (details as { problems: unknown }).problems : null;
    if (!Array.isArray(problems)) continue;
    const listed = problems.filter((p): p is { code?: unknown; key?: unknown; message?: unknown } => p !== null && typeof p === 'object');
    const isTouches = (p: { code?: unknown; key?: unknown }) => p.key === 'touches' || (typeof p.code === 'string' && TOUCHES_CODES.has(p.code));
    const said = (p: { code?: unknown; message?: unknown }) => (typeof p.message === 'string' && p.message !== '' ? p.message : String(p.code ?? ''));
    const words = listed.filter(isTouches).map(said);
    if (words.length > 0) {
      return { touches: words.join('; '), others: listed.filter((p) => !isTouches(p)).map(said).join('; ') };
    }
  }
  return null;
}
