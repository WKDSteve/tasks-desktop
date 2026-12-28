import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { logLines } from './lines';

// The page of the machines and the choice of one, against the real engine: the cards, the finished tasks of a machine,
// and the list of finished tasks that follows the choice, over a reload. With TASKS_E2E_SHOTS the pictures for the look.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string; config: string } =>
  JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };
const shots = process.env.TASKS_E2E_SHOTS;

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

/** Two tasks finished today on two machines and one that names none. */
function finishTasks(): string[] {
  const now = new Date();
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const folder = join(state().vault, 'lib.nvim', 'Backlog', 'TASKS');
  mkdirSync(folder, { recursive: true });
  return [
    ['e2e-machine-a', 'Machine task alpha', 'worked_on: [e2e-box-a]\n'],
    ['e2e-machine-b', 'Machine task bravo', 'finished_on: e2e-box-b\n'],
    ['e2e-machine-n', 'Machine task nowhere', ''],
  ].map(([slug, title, extra]) => {
    const file = join(folder, `${day}_${slug}.md`);
    writeFileSync(file, `---\ntitle: ${title}\nstatus: done\nkind: task\ncreated: ${day}\nupdated: ${day}\n${extra}---\n\nDone.\n`);
    return file;
  });
}

async function look(page: Page, name: string): Promise<void> {
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `${name}, ${scheme}`);
    if (shots) await page.screenshot({ path: `${shots}/${name}-${scheme}.png`, fullPage: true });
  }
  const size = page.viewportSize();
  await page.setViewportSize({ width: 375, height: 800 });
  // nothing runs out of a narrow page
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  if (shots) await page.screenshot({ path: `${shots}/${name}-375.png`, fullPage: true });
  if (size) await page.setViewportSize(size);
  await page.emulateMedia({ colorScheme: 'light' });
}

test('the page of the machines counts each, and the finished tasks follow the chosen one', async ({ page }) => {
  const files = finishTasks();
  try {
    const problems = await pair(page, '/#view=machines');
    const box = page.locator('.card[data-machine="e2e-box-a"]');
    await expect(box.getByRole('heading', { name: 'e2e-box-a' })).toBeVisible();
    await expect(box).toContainText('Machine task alpha');
    await expect(box).toContainText('No task claimed');
    await box.getByRole('button', { name: 'Details' }).click();
    const details = page.locator('#machines-details');
    await expect(details.getByRole('button', { name: 'Machine task alpha' })).toBeVisible();
    await expect(details).not.toContainText('Machine task bravo');
    // what testing.nvim ran there: testing-desktop is started at the machine, on a click
    const log = join(state().config, '..', 'testing.log');
    removeFile(log);
    await details.getByRole('button', { name: 'Show test runs in testing-desktop' }).click();
    await expect(details.getByRole('status').filter({ hasText: 'testing-desktop opens.' })).toBeVisible();
    await expect.poll(() => logLines(log)).toEqual(['--machine e2e-box-a']);
    await look(page, 'machines');
    // the cards add up to the number of the tile Today, the tasks of no machine included (none here is of two)
    const todayOf = (card: string) => page.locator(`.machines ${card} dl > div:first-child dd`).allTextContents();
    const perCard = (await todayOf('.card')).map(Number);
    expect(perCard.length).toBeGreaterThanOrEqual(3);
    await expect(page.locator('.card[data-machine="none"]')).toBeVisible();
    await page.goto('/#view=today');
    const sum = perCard.reduce((a, b) => a + b, 0);
    await expect(page.locator('[data-tile="daily"] [data-figure="finished"] .num')).toHaveText(String(sum));

    await page.goto('/#view=done');
    const choice = page.getByRole('group', { name: 'Finished on' });
    // the tile comes folded, its head saying what is chosen
    await expect(choice.locator('summary')).toHaveText('Finished on: All machines');
    await choice.locator('summary').click();
    await choice.getByRole('button', { name: 'e2e-box-b' }).click();
    await expect(choice.getByRole('button', { name: 'e2e-box-b' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Machine task bravo')).toBeVisible();
    await expect(page.getByText('Machine task alpha')).toBeHidden();
    await page.reload();
    await expect(choice.getByRole('button', { name: 'e2e-box-b' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Machine task alpha')).toBeHidden();
    await look(page, 'finished-of-one-machine');
    await choice.getByRole('button', { name: 'All machines' }).click();
    await expect(page.getByText('Machine task alpha')).toBeVisible();

    await page.goto('/#view=board');
    await expect(page.getByText('does not apply here')).toBeHidden();
    // the period of the statistics counts the finished tasks of the chosen machine
    await page.goto('/#view=today');
    await page.getByRole('group', { name: 'Finished on' }).getByRole('button', { name: 'e2e-box-a' }).click();
    await expect(page.getByText('Only the finished tasks are narrowed to a machine, not the open ones, created, changed or the balance.')).toBeVisible();
    await look(page, 'today-of-one-machine');
    // in the statistics the choice stands in the cards that follow it, not over the bars of the open tasks
    await page.goto('/#view=stats');
    await expect(page.locator('[data-card="figures"] .machine-filter')).toBeVisible();
    await expect(page.locator('[data-card="chart"]')).toBeVisible();
    await expect(page.locator('[data-card="chart"] .machine-filter')).toHaveCount(0);
    await look(page, 'statistics-of-one-machine');
    // a page that cannot narrow says so while a machine is chosen
    await page.goto('/#view=board');
    await expect(page.getByText('The choice of the machine e2e-box-a does not apply here')).toBeVisible();
    await page.getByRole('button', { name: 'All machines' }).click();
    await expect(page.getByText('does not apply here')).toBeHidden();
    // a kept choice that no task names (any more) is said, with the way back
    await page.evaluate(() => localStorage.setItem('tasks-desktop.machine', 'e2e-box-gone'));
    await page.goto('/#view=done');
    await page.reload();
    await expect(page.getByRole('alert').filter({ hasText: 'e2e-box-gone' })).toBeVisible();
    await page.getByRole('group', { name: 'Finished on' }).getByRole('button', { name: 'All machines' }).click();
    await expect(page.getByText('Machine task alpha')).toBeVisible();
    expect(problems).toEqual([]);
  } finally {
    for (const file of files) removeFile(file);
  }
});
