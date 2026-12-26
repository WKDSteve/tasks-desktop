// The page of the machines (`tasks.machines`): what the cards show, computed from the one document the engine counted.
// Nothing is recounted from the tasks: a day, a claim and the last finish are the engine's words. Pure functions.

import type { Machines } from './contract';
import { addDays } from './calendar';
import { NO_MACHINE } from './machineChoice';

/** The days the cards count over, today included; the document is asked for exactly these. */
export const MACHINE_DAYS = 30;

/** The window a page of the machines asks for. */
export function machinesWindow(today: string): { since: string; until: string } {
  return { since: addDays(today, 1 - MACHINE_DAYS), until: today };
}

type Sum = Machines['machines'][number] | Machines['unknown'];

/** One card: a machine, or the tasks that name none. */
export interface MachineCard {
  /** What the choice of a machine and the question of its tasks call it: the name, or `NO_MACHINE`. */
  key: string;
  /** `null` for the card of the tasks that name no machine. */
  name: string | null;
  /** The machine of the hub. */
  here: boolean;
  today: number;
  week: number;
  month: number;
  last: Sum['last'];
  claims: Sum['claims'];
  days: Sum['days'];
  areas: Sum['areas'];
}

function card(sum: Sum, name: string | null, today: string): MachineCard {
  const week = addDays(today, -6);
  let day = 0;
  let seven = 0;
  for (const entry of sum.days) {
    if (entry.day === today) day += entry.count;
    if (entry.day >= week && entry.day <= today) seven += entry.count;
  }
  return {
    key: name ?? NO_MACHINE,
    name,
    here: sum.here === true,
    today: day,
    week: seven,
    month: sum.finished,
    last: sum.last,
    claims: sum.claims,
    days: sum.days,
    areas: sum.areas,
  };
}

/**
 * The cards of the page: the machine of the hub first, then by what was finished, then by name; the tasks of no machine
 * last, and only when there is something to say about them.
 */
export function machineCards(doc: Machines, today: string): MachineCard[] {
  const named = doc.machines
    .map((m) => card(m, m.name ?? '', today))
    .sort((a, b) => Number(b.here) - Number(a.here) || b.month - a.month || (a.name ?? '').localeCompare(b.name ?? ''));
  const unknown = card(doc.unknown, null, today);
  const said = unknown.month > 0 || unknown.claims.length > 0 || unknown.last !== undefined;
  return said ? [...named, unknown] : named;
}

/** Whether the cards add up to more than the tasks there are: a task of two machines counts on both. */
export function countsTwice(doc: Machines): boolean {
  return doc.machines.reduce((sum, m) => sum + m.finished, doc.unknown.finished) > doc.total;
}
