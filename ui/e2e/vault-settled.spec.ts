import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { origin } from './hub';

// A test starts on a hub that has forgotten the tasks of the test before (vault-settled.ts): the first test leaves a task
// the hub knows, the fixture removes its file, and the second one asks the hub as its first step. The two belong together,
// in this order.

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const SLUG = 'settled-e2e-left-behind';
const file = (): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${SLUG}.md`);

async function hubShowsIt(): Promise<boolean> {
  const response = await fetch(`${origin()}/api/tasks/snapshot`, { headers: { Authorization: `Bearer ${state().token}` } });
  return (await response.text()).includes(`"lib.nvim/${SLUG}"`);
}

test('a test leaves a task the hub knows', async () => {
  writeFileSync(file(), '---\ntitle: Settled e2e left behind\nstatus: open\nkind: task\n---\n\nRemoved by the fixture.\n');
  await expect.poll(hubShowsIt, { timeout: 20_000 }).toBe(true);
});

test('the next test starts on a hub that has forgotten it', async () => {
  const shown = await hubShowsIt();
  expect(existsSync(file()), 'the fixture removed the file').toBe(false);
  expect(shown).toBe(false);
});
