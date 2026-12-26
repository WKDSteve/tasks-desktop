// Which machine the finished tasks are narrowed to: all, one by its name, or those that name none. Kept per browser.
// Pure functions; the state lives in the app.

/** The word of the engine for the tasks that name no machine; no machine can be called so. */
export const NO_MACHINE = 'none';

/** All machines. */
export const ALL_MACHINES = '';

// The names the engine takes: letters, digits, `_` and `-`, at most 63.
const NAME = /^[A-Za-z0-9_-]{1,63}$/;

/** A stored or typed choice as one the engine takes; anything else is all machines. */
export function parseMachineChoice(value: unknown): string {
  return typeof value === 'string' && NAME.test(value) ? value : ALL_MACHINES;
}

/** The `machine` of a question: left out for all. */
export function machineQuery(choice: string): { machine?: string[] } {
  return choice === ALL_MACHINES ? {} : { machine: [choice] };
}
