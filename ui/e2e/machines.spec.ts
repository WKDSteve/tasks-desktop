import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import golden from 'appkit-ui/pool.golden.json' with { type: 'json' };
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { chooseFromMenu } from './menu';

// The view Machines on the real page and hub. The answer of the engine is the example document of the kit (a pool needs
// machines nobody has in a test; the route itself is tested in crates/hub-testkit, pool_route.rs), and two tasks of the
// vault get a claim on their way to the page: one names this computer, one a computer the list does not know.

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };
const claim = (host: string) => ({ by: 'cdx', host, since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired: false });

async function pair(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.route(/\/api\/tasks\/pool(\?refresh=1)?$/, (route) => route.fulfill({ json: golden }));
  await page.route('**/api/tasks/pool/self', (route) => route.fulfill({ json: { kind: 'hub.pool_self', host: 'DESK-1' } }));
  await page.route('**/api/tasks/snapshot*', async (route) => {
    const answer = await route.fetch();
    if (answer.status() !== 200) return route.fulfill({ response: answer });
    const doc = (await answer.json()) as { tasks: { claim?: unknown }[] };
    if (doc.tasks[0]) doc.tasks[0].claim = claim('desk-1');
    if (doc.tasks[1]) doc.tasks[1].claim = claim('LAPTOP');
    return route.fulfill({ response: answer, json: doc });
  });
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

test('Machines: from the menu, each machine with its tasks, a claim of an unknown computer below, a click opens the task', async ({ page }) => {
  const problems = await pair(page);
  await chooseFromMenu(page, 'View', 'Machines');
  await expect(page.locator('main h1')).toHaveText('Machines');
  const panel = page.locator('[data-pool]');
  await expect(panel).toHaveAttribute('data-status', 'ok');
  await expect(panel.locator('[data-machine]')).toHaveCount(golden.machines.length);
  const own = golden.machines.find((m) => m.kind === 'local');
  const here = panel.locator(`[data-machine="${own?.id}"] [data-machine-tasks]`);
  await expect(here.getByRole('button')).toHaveCount(1);
  const others = page.locator('[data-machines-others]');
  await expect(others.getByRole('heading', { name: 'LAPTOP' })).toBeVisible();
  await expectAccessible(page, 'the machines');
  await here.getByRole('button').click();
  await expect(page).toHaveURL(/task=/);
  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('Machines: a narrow window needs no sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await pair(page);
  await page.goto('/#view=machines');
  await expect(page.locator('[data-pool]')).toHaveAttribute('data-status', 'ok');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
