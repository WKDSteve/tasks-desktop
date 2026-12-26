// The names of the machines the finished tasks are named after. The question counts every finished task and holds the
// engine for 100 to 200 ms, and the names hardly change: it is asked once a day, never before the first list of the hub,
// and anew after the page of the machines was open. Another vault loads the page anew, and with it a new app.

import type { App } from './app.svelte';
import { addDays } from './calendar';

const kept = new WeakMap<App, { day: string; names: Promise<string[]> }>();

/** The names of the machines of the longest window the engine counts (800 days); `null` before the first list. */
export function machineNames(app: App): Promise<string[]> | null {
  if (app.snapshot === null) return null;
  const day = app.today;
  const known = kept.get(app);
  if (known?.day === day) return known.names;
  const names = app
    .machines({ since: addDays(day, -799), until: day })
    .then((doc) => doc.machines.map((m) => m.name ?? '').filter((n) => n !== ''));
  kept.set(app, { day, names });
  // a question that failed is not an answer: the next one asks again
  names.catch(() => {
    if (kept.get(app)?.names === names) kept.delete(app);
  });
  return names;
}

/** Ask anew the next time (the page of the machines shows what is there now). */
export function forgetMachineNames(app: App): void {
  kept.delete(app);
}
