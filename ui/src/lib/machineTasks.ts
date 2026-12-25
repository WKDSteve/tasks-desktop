// Which task is worked on at which machine of the pool. A claim names a computer (`on`, else `host`), the pool names the
// entries of the user's own list (`id`, `label`): two lists nobody keeps in step. So a name is compared, never guessed: a
// claim that fits no machine, or two of them, stands under the other machines with the name it gives.

import { validClaim } from './claims';
import type { TaskEntry } from './contract';

/** What of a machine of the pool is compared. */
export interface PoolMachine {
  id: string;
  label: string;
  /** `local` is the computer the hub runs on; a machine may say none. */
  kind?: string | undefined;
}

export interface MachineTasks {
  /** The tasks in work per id of a machine; a machine without one has an empty list. */
  byMachine: Map<string, TaskEntry[]>;
  /** The tasks in work elsewhere, by the name their claim gives (`''`: it names none), in the order of the names. */
  others: { name: string; tasks: TaskEntry[] }[];
}

const same = (text: string): string => text.trim().toLowerCase();

/** The one machine a computer name stands for: the hub's own computer first, then the `id`, then the `label`. */
export function machineOf(name: string, machines: readonly PoolMachine[], ownHost: string): PoolMachine | null {
  const wanted = same(name);
  if (wanted === '') return null;
  const only = (fits: (m: PoolMachine) => boolean): PoolMachine | null | undefined => {
    const found = machines.filter(fits);
    return found.length === 0 ? undefined : found.length === 1 ? (found[0] ?? null) : null;
  };
  if (wanted === same(ownHost)) {
    const own = only((m) => m.kind === 'local');
    if (own !== undefined) return own;
  }
  const byId = only((m) => same(m.id) === wanted);
  if (byId !== undefined) return byId;
  return only((m) => same(m.label) === wanted) ?? null;
}

/**
 * The tasks a valid claim holds, by machine. `ownHost` is the name of the hub's computer (`''`: not known, then its
 * machine is found by `id` or `label` like any other).
 */
export function tasksByMachine(machines: readonly PoolMachine[], tasks: readonly TaskEntry[], ownHost: string): MachineTasks {
  const byMachine = new Map<string, TaskEntry[]>(machines.map((m) => [m.id, []]));
  const others = new Map<string, { name: string; tasks: TaskEntry[] }>();
  for (const task of tasks) {
    const claim = validClaim(task);
    if (!claim) continue;
    const name = (claim.on ?? claim.host ?? '').trim();
    const machine = machineOf(name, machines, ownHost);
    if (machine) {
      byMachine.get(machine.id)?.push(task);
      continue;
    }
    const key = same(name);
    const entry = others.get(key) ?? { name, tasks: [] };
    entry.tasks.push(task);
    others.set(key, entry);
  }
  // Named ones by name, the claims without a name last.
  const rest = [...others.values()].sort((a, b) => Number(a.name === '') - Number(b.name === '') || a.name.localeCompare(b.name));
  return { byMachine, others: rest };
}
