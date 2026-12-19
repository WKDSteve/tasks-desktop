// Changing what a learning path or project builds on (`requires`) from the competence map: a box dropped on another,
// or `l` and the keys, makes the other build on it; an arrow's menu turns it hard or soft or takes it away. Each is
// one `path_set` (or `project_set`) at the one that builds on it, on the version the map was read from (`if_match`).
// Whether the change is allowed (an id that is no path or project, a circle) is the engine's (tasks.nvim
// `plans.set`, WEB-13): it refuses with its reason and the page shows it. What a file says is only read here.
//
// The gate (`requires_gate`) belongs to the file, not to one arrow: all requirements of a path are hard or soft
// together. So a hard arrow dropped on a path whose requirements are soft turns all of them hard; the words say so
// before the drop (`othersOf`), and the menu of an arrow names it ("for all 3 requirements").

import type { Op } from './api';
import type { Requires, RequiresGate } from './contract';

/** The one a requirement is set at: an open path or an open project, as the map has it. */
export interface RequireHolder {
  kind: 'path' | 'project';
  id: string;
  requires?: Requires;
  requires_gate?: RequiresGate;
  /** The version read (`if_match`); an older engine names none and the write goes unguarded. */
  etag?: string;
  /** Finished (closed into the Backlog): no file to change. */
  done?: boolean;
}

export type RequireAction = 'remove' | 'toggle';

/** The gate the holder's requirements have now: the file's, else what its entries say, else soft (the default). */
export function gateOf(holder: RequireHolder): RequiresGate {
  return holder.requires_gate ?? holder.requires?.[0]?.gate ?? 'soft';
}

const idsOf = (holder: RequireHolder): string[] => (holder.requires ?? []).map((r) => r.id);

/** Whether `from` can become a requirement of the holder: not itself, not finished, not named already. */
export function canRequire(holder: RequireHolder, from: string): boolean {
  return holder.done !== true && from !== holder.id && !idsOf(holder).includes(from);
}

/** How many requirements of the holder other than `from` a write with `gate` turns to that gate. */
export function othersOf(holder: RequireHolder, from: string, gate: RequiresGate): number {
  return gateOf(holder) === gate ? 0 : idsOf(holder).filter((id) => id !== from).length;
}

function opOf(holder: RequireHolder, patch: Record<string, unknown>): Op {
  return { op: holder.kind === 'path' ? 'path_set' : 'project_set', id: holder.id, patch, ...(holder.etag ? { if_match: holder.etag } : {}) };
}

/** The gate as the patch writes it: soft is the default and leaves the key out of the file (`null` removes it). */
const gateValue = (gate: RequiresGate): RequiresGate | null => (gate === 'hard' ? 'hard' : null);

/**
 * The write that makes the holder build on `from` with `gate`: `from` after the requirements it names (the file's
 * order kept), and the gate only when it changes. Null when it cannot (`canRequire`).
 */
export function requireOp(holder: RequireHolder, from: string, gate: RequiresGate): Op | null {
  if (!canRequire(holder, from)) return null;
  const patch: Record<string, unknown> = { requires: [...idsOf(holder), from] };
  // A file without a gate is soft: a hard one is written, a soft one stays the default.
  if (gateOf(holder) !== gate) patch['requires_gate'] = gateValue(gate);
  return opOf(holder, patch);
}

/**
 * The write behind the menu of the arrow from `from` to the holder: `remove` takes `from` out of its requirements
 * (the last one takes the gate with it), `toggle` turns the gate (of all its requirements) round. Null when the
 * holder does not name `from` or is finished.
 */
export function editRequireOp(holder: RequireHolder, from: string, action: RequireAction): Op | null {
  if (holder.done === true || !idsOf(holder).includes(from)) return null;
  if (action === 'toggle') return opOf(holder, { requires_gate: gateValue(gateOf(holder) === 'hard' ? 'soft' : 'hard') });
  const rest = idsOf(holder).filter((id) => id !== from);
  if (rest.length > 0) return opOf(holder, { requires: rest });
  return opOf(holder, { requires: null, ...(holder.requires_gate !== undefined ? { requires_gate: null } : {}) });
}
