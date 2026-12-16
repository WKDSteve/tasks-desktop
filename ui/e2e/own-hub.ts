// A hub of a test's own: its own vault and settings (`prepareVault`), a free port. For what the hub all the tests share
// must not go through: ending the hub, starting its engine anew.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { env, exe } from './hub';

export interface OwnHub {
  child: ChildProcess;
  origin: string;
}

/** Start the hub of `config` on `port` and wait until its engine answers and it wrote `hub.json`. */
export async function startOwn(config: string, port: number): Promise<OwnHub> {
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(exe, ['serve'], { env: { ...env(config), TASKS_DESKTOP_PORT: String(port) }, stdio: 'ignore' });
  const deadline = Date.now() + 20_000;
  for (;;) {
    const ready = await fetch(`${origin}/api/tasks/hello`).then(
      async (r) => r.ok && ((await r.json()) as { engine: { ready: boolean } }).engine.ready,
      () => false,
    );
    if (ready && existsSync(join(config, 'hub.json'))) break;
    if (Date.now() > deadline) {
      child.kill();
      throw new Error('the hub of this test did not come up');
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return { child, origin };
}

/** End the hub (as one in the background ends itself) and wait for it, at most 10 s. */
export async function endOwn(hub: OwnHub): Promise<void> {
  if (hub.child.exitCode !== null || hub.child.signalCode !== null) return;
  const gone = new Promise<void>((done) => hub.child.once('exit', () => done()));
  hub.child.kill();
  let giveUp: NodeJS.Timeout | undefined;
  await Promise.race([gone, new Promise((done) => (giveUp = setTimeout(done, 10_000)))]);
  clearTimeout(giveUp);
}

/** The link `tasks-desktop link` prints for the hub of `config` on `port`. */
export function linkOf(config: string, port: number): string {
  const out = execFileSync(exe, ['link'], { env: { ...env(config), TASKS_DESKTOP_PORT: String(port) }, encoding: 'utf8' });
  const link = out.trim().split(/\r?\n/)[0] ?? '';
  if (!link.startsWith(`http://127.0.0.1:${port}/#pair=`)) throw new Error(`unexpected link: ${link}`);
  return link;
}
