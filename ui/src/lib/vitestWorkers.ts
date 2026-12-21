// How many workers vitest runs (vite.config.ts). Four by default; the `ui-test` step of .testing.lua sets
// TASKS_VITEST_WORKERS, since `ci commit` runs beside other suites and lost workers there under full load.

export const DEFAULT_VITEST_WORKERS = 4;

/** The workers named by TASKS_VITEST_WORKERS; the default unless it is a positive whole number. */
export function vitestWorkers(value: string | undefined): number {
  return value && /^[1-9][0-9]*$/.test(value) ? Number(value) : DEFAULT_VITEST_WORKERS;
}
