// The port the hub of the browser tests listens on. The global setup takes a free one for each run (`ensureE2ePort`) and
// hands it to the workers in `TASKS_E2E_PORT`, so that runs on one machine (the self-hosted runner, a terminal, another
// session) never take the same port; a given `TASKS_E2E_PORT` is kept. 17698 is only what a process reads that was not
// started by the setup.

import { mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { freePort } from 'appkit-web/e2e-node';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_E2E_PORT = 17698;

/** The port from the environment: a whole number from 1024 to 65535, else the default; a wrong value is an error. */
export function e2ePort(env: Record<string, string | undefined>): number {
  const raw = env['TASKS_E2E_PORT'];
  if (raw === undefined || raw === '') return DEFAULT_E2E_PORT;
  const port = Number(raw);
  if (!/^\d+$/.test(raw) || port < 1024 || port > 65535) {
    throw new Error(`TASKS_E2E_PORT must be a port from 1024 to 65535, got ${JSON.stringify(raw)}`);
  }
  return port;
}

/**
 * The port of this run: `TASKS_E2E_PORT` when it is given (checked as `e2ePort` does), else a free one, written to
 * `env` so that the processes started after it (the workers) read the same.
 */
export async function ensureE2ePort(env: Record<string, string | undefined>): Promise<number> {
  const given = env['TASKS_E2E_PORT'];
  if (given !== undefined && given !== '') return e2ePort(env);
  const port = await freePort();
  env['TASKS_E2E_PORT'] = String(port);
  return port;
}

/** `ui/test-results/`, where the configs (in `ui/`) put the folders of the runs. */
export const RESULTS = fileURLToPath(new URL('../test-results/', import.meta.url));

/** Whether a process with this id runs: signal 0 tests it (ESRCH: gone; EPERM: there, but not ours to signal). */
export function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Where the folders of failed tests of ended runs are kept, under `test-results/`. */
export const KEPT = 'kept';
/** How many folders of failed tests are kept at most: the newest stay, the oldest go. */
export const KEPT_MAX = 20;

/** Whether a folder of a test holds what a failed test leaves: its trace or its picture of the failure. */
function failed(dir: string): boolean {
  try {
    return readdirSync(dir).some((name) => name === 'trace.zip' || name.startsWith('test-failed-'));
  } catch {
    return false;
  }
}

/**
 * Moves the folders of the failed tests of an ended run (`run`, named `run-<pid>`) to `<root>/kept/`, named by the
 * time the folder was last written, the run and the test (`2026-12-15T21-40-12-1234-lists-...`): the next run that
 * is to repeat a flake finds the trace of the red one. A folder that cannot be moved now is left to go with its run.
 */
function keepFailed(root: string, run: string, pid: number): void {
  let tests: string[];
  try {
    tests = readdirSync(join(root, run));
  } catch {
    return;
  }
  for (const test of tests) {
    const from = join(root, run, test);
    if (!failed(from)) continue;
    try {
      const stamp = statSync(from).mtime.toISOString().slice(0, 19).replaceAll(':', '-');
      mkdirSync(join(root, KEPT), { recursive: true });
      renameSync(from, join(root, KEPT, `${stamp}-${pid}-${test}`));
    } catch {
      // EBUSY and the like: it goes with its run.
    }
  }
}

/** Removes the oldest kept folders beyond `max` (by their names, which begin with the time); returns those removed. */
export function capKept(root: string, max: number = KEPT_MAX, rm: (path: string) => void = (path) => rmSync(path, { recursive: true, force: true })): string[] {
  let names: string[];
  try {
    names = readdirSync(join(root, KEPT)).toSorted();
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names.slice(0, Math.max(0, names.length - max))) {
    try {
      rm(join(root, KEPT, name));
      removed.push(name);
    } catch {
      // left for the next run
    }
  }
  return removed;
}

/**
 * Removes the folders `run-<n>` under `root` whose run has ended (no process `n` any more), never the one of `own` and
 * nothing else; returns the names it removed. Before that, with `keep`, the folders of the failed tests of such a run
 * go to `<root>/kept/` (at most `KEPT_MAX`, the newest; `kept/` itself is never a run). A folder that cannot be
 * removed now (a file still open) stays for the next run instead of failing this one.
 */
export function pruneRuns(
  root: string,
  own: number,
  alive: (pid: number) => boolean = processAlive,
  rm: (path: string) => void = (path) => rmSync(path, { recursive: true, force: true }),
  keep = false,
): string[] {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const name of names) {
    const found = /^run-(\d+)$/.exec(name);
    if (!found) continue;
    const pid = Number(found[1]);
    if (pid === own || alive(pid)) continue;
    if (keep) keepFailed(root, name, pid);
    try {
      rm(join(root, name));
      removed.push(name);
    } catch {
      // EBUSY and the like: left for the next run.
    }
  }
  if (keep) capKept(root, KEPT_MAX, rm);
  return removed;
}

/**
 * The folder of this run's results (traces of failed tests) under `test-results/`: a run clears its folder when it
 * starts, so two runs side by side must not share one. Named after the process that loads the config first (the
 * runner), which also removes the folders of runs that have ended, keeping the failed tests of those under
 * `test-results/kept/` (not on CI, where the artifact `playwright-traces` holds them); the workers it starts inherit the
 * name from the environment and remove nothing.
 */
export function runOutputDir(
  env: Record<string, string | undefined>,
  pid: number,
  root: string = RESULTS,
  alive: (pid: number) => boolean = processAlive,
): string {
  if (env['TASKS_E2E_RUN'] === undefined) {
    env['TASKS_E2E_RUN'] = String(pid);
    pruneRuns(root, pid, alive, undefined, env['CI'] === undefined);
  }
  return `test-results/run-${env['TASKS_E2E_RUN']}`;
}

/**
 * Where `--last-failed` finds the last run: Playwright keeps it in the outputDir, which is a new one for every run, so
 * the file is put at one place per suite (`name`) instead. A path given in the environment is kept.
 */
export function lastRunFile(env: Record<string, string | undefined>, name: string, root: string = RESULTS): string {
  env['PLAYWRIGHT_LAST_RUN_OUTPUT_FILE'] ??= join(root, `.last-run-${name}.json`);
  return env['PLAYWRIGHT_LAST_RUN_OUTPUT_FILE'];
}
