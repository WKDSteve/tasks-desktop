// The tests share one hub and one vault. What a test made is removed when it ends (fixtures.ts), but the hub learns of it
// by its next scan, some hundred milliseconds later. A page the next test opens in between is given tasks whose files are
// gone, and asks about them: the engine refuses the figure of an estimate for a task that is not there ("is no open
// task", 400), and the browser writes the refusal to the console the test expects to be empty (activity.spec.ts on the
// hosted CI, 2026-12-25, twice). The page recovers with the next scan; no person deletes a file and loads the page in the
// same quarter of a second. So the wait belongs here and not into the page.

import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** How long a scan may take on a loaded runner. */
const SETTLE_MS = 10_000;
const ASK_EVERY_MS = 50;

/** The files of the tasks the hub at `origin` shows that are not in `vault` any more. */
export async function goneFiles(origin: string, token: string, vault: string): Promise<string[]> {
  const response = await fetch(`${origin}/api/tasks/snapshot`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`the snapshot was answered with ${response.status}`);
  const { tasks } = (await response.json()) as { tasks: { file: string }[] };
  return tasks.map((task) => task.file).filter((file) => !existsSync(join(vault, file)));
}

/**
 * Wait until the hub shows no task whose file is gone. Never a finding of its own: a hub that does not answer, or not in
 * time, is said on the console, and the test shows what comes of it.
 */
export async function vaultSettled(origin: string, token: string, vault: string): Promise<void> {
  const end = Date.now() + SETTLE_MS;
  try {
    let gone = await goneFiles(origin, token, vault);
    while (gone.length > 0 && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, ASK_EVERY_MS));
      gone = await goneFiles(origin, token, vault);
    }
    if (gone.length > 0) console.warn(`the hub still shows tasks whose files are gone: ${gone.join(', ')}`);
  } catch (error) {
    console.warn(`the hub was not asked for its tasks before the test: ${String(error)}`);
  }
}
