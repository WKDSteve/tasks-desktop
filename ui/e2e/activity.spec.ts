import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { OPEN_TASK } from './open-task';

// The section "Period and sessions" of the statistics (`StatsActivity`): the figures of a period are the engine's
// (`tasks.activity`), asked of the real engine here. The sessions come from the git history of a vault; the vault of
// the tests has none of its own, so the answer by session is one of this file (two sessions of today), put in place of
// the engine's on its way to the page. What the hub hands on of `by=session` and `gap` is checked against the engine
// in the tests of the hub.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** Today as the page counts it (the local day of this machine), `YYYY-MM-DD`. */
function localDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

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

/** Two sessions of today in place of the engine's answer by session; `asked` collects the pauses the page asked for. */
async function withSessions(page: Page, asked: string[]): Promise<void> {
  const today = localDay();
  await page.route(/\/api\/tasks\/activity\?.*by=session/, async (route) => {
    asked.push(new URL(route.request().url()).searchParams.get('gap') ?? '');
    const response = await route.fetch().catch(() => null);
    if (response === null) return;
    const doc = (await response.json()) as Record<string, unknown>;
    delete doc['unavailable'];
    doc['sessions'] = [
      { start: `${today}T08:12`, end: `${today}T11:40`, commits: 41, created: 2, finished: 1, created_ids: ['lib.nvim/activity-e2e-made-today'], finished_ids: ['lib.nvim/activity-e2e-long-gone'] },
      { start: `${today}T14:05`, end: `${today}T14:05`, commits: 1, created: 0, finished: 0 },
    ];
    (doc['total'] as Record<string, unknown>)['commits'] = 42;
    await route.fulfill({ response, json: doc }).catch(() => undefined);
  });
}

test('the figures of a period, its sessions and a bar per day; a number opens the tasks it counts', async ({ page }) => {
  test.slow();
  const today = localDay();
  // a task made today: the period of today counts at least this one, in every run
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'activity-e2e-made-today.md');
  writeFileSync(file, `---\ntitle: Activity e2e made today\nstatus: open\nkind: task\ncreated: ${today}\n---\n\nCounted in the period of today.\n`);
  const asked: string[] = [];
  await withSessions(page, asked);
  const problems = await pair(page, '/#view=stats');

  const section = page.getByRole('region', { name: 'Period and sessions' });
  await expect(section).toBeVisible();
  const range = section.locator('[data-activity-range]');
  const mode = section.locator('[data-activity-mode]');
  await mode.selectOption('week');
  await expect(range).toHaveText(/^\d{4}-\d{2}-\d{2} – \d{4}-\d{2}-\d{2}$/);

  // the figures: every one of them with its name and its explanation, the made ones at least the task of this test
  const figures = section.locator('[data-activity-figures] > li');
  await expect(figures).toHaveCount(7);
  await expect(section.locator('[data-activity-figure="commits"] .num')).toHaveText('42');
  // the week holds today: it is compared with as many days of the week before, and says so
  await expect(section.locator('[data-activity-running]')).toContainText('still running');
  await expect(section.locator('[data-activity-figure="created"] .num')).toHaveText(/^[1-9]\d*$/);
  await expect(section.locator('[data-activity-figure="balance"] .num')).toHaveText(/^(\+|−|±)\d+$/);
  await expect(section.locator('[data-activity-figure="balance"] [data-direction]')).toContainText(/the backlog (shrinks|grows|stays the same)/);
  for (const figure of await figures.all()) await expect(figure).toHaveAttribute('data-hint', /\S/);

  // the sessions, newest first; one commit has no duration
  const rows = section.locator('[data-session]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('14:05');
  await expect(rows.nth(0)).toContainText('single commit');
  await expect(rows.nth(1)).toContainText('08:12–11:40');
  await expect(rows.nth(1)).toContainText('3 h 28 min');

  // a session that names its tasks unfolds, by the keys too; an open one opens over the view and Escape comes back
  const more = rows.nth(1).locator('[data-session-more]');
  await expect(rows.nth(0).locator('[data-session-more]')).toHaveCount(0);
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  const made = section.locator('[data-session-task="lib.nvim/activity-e2e-made-today"]');
  await expect(made).toHaveText('Activity e2e made today');
  await expect(section.locator('[data-session-task="lib.nvim/activity-e2e-long-gone"]')).toBeVisible();
  const shots = process.env['W16_SHOTS'];
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await expectAccessible(page, `a session unfolded into its tasks, ${scheme}`);
    if (shots) await section.screenshot({ path: `${shots}/sessions-${scheme}.png` });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await made.click();
  await expect(page.locator(OPEN_TASK).getByText('Activity e2e made today').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(made).toBeFocused();
  await more.click();
  await expect(made).toHaveCount(0);

  // a bar per day of the week, walked by the keys
  await expect(section.locator('[data-bar]')).toHaveCount(7);
  const keys = section.getByRole('slider', { name: 'Finished and created per day' });
  await keys.focus();
  await page.keyboard.press('End');
  const readout = section.locator('[data-probe-readout]');
  await expect(readout).toBeVisible();
  await expect(readout).toContainText('Balance');
  await expectAccessible(page, 'the period and its sessions with the readout of a day');
  await page.keyboard.press('Escape');
  await expect(readout).toHaveCount(0);

  // another pause is asked of the engine and remembered; another period is remembered too
  await section.locator('[data-activity-gap]').selectOption('120');
  await expect.poll(() => asked.at(-1)).toBe('120');
  await mode.selectOption('day');
  await expect(range).toHaveText(today);
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await expect(section.locator('[data-activity-mode]')).toHaveValue('day');
  await expect(section.locator('[data-activity-gap]')).toHaveValue('120');
  await expect(range).toHaveText(today);

  // the period before, and back to today; there is no period after today's
  const next = section.getByRole('button', { name: 'Later period' });
  await expect(next).toBeDisabled();
  await section.getByRole('button', { name: 'Earlier period' }).click();
  await expect(range).not.toHaveText(today);
  await expect(section.locator('[data-activity-running]')).toHaveCount(0);
  await expect(next).toBeEnabled();
  await section.getByRole('button', { name: 'Back to today' }).click();
  await expect(range).toHaveText(today);

  // a number opens what it counts: the tasks made today in the list, with the day in the filter bar
  await section.locator('[data-activity-figure="created"]').getByRole('button').click();
  await expect(page).toHaveURL(/view=list/);
  const active = page.getByRole('list', { name: 'Filters that are on' });
  await expect(active).toContainText('Created');
  await expect(active).toContainText(today);
  await expect(page.getByText('Activity e2e made today').first()).toBeVisible();
  // the day is taken off where every filter is taken off
  await active.getByRole('button', { name: /^Switch off: Created/ }).click();
  await expect(active.getByRole('button', { name: /^Switch off: Created/ })).toHaveCount(0);
  await page.evaluate(() => {
    location.hash = '#view=stats';
  });
  await expect(section).toBeVisible();

  // a number of a session leads to its day: the finished tasks in the view Done
  await section.locator('[data-session-open="finished"]').click();
  await expect(page).toHaveURL(/view=done/);
  expect(problems).toEqual([]);
});

test('a vault without a git history says so and keeps the figures; on a narrow page a session is a card', async ({ page }) => {
  // the answer by session as the engine gives it for a folder that is no repository
  await page.route(/\/api\/tasks\/activity\?.*by=session/, async (route) => {
    const response = await route.fetch().catch(() => null);
    if (response === null) return;
    const doc = (await response.json()) as Record<string, unknown>;
    doc['sessions'] = [];
    doc['unavailable'] = 'no_repository';
    await route.fulfill({ response, json: doc }).catch(() => undefined);
  });
  const problems = await pair(page, '/#view=stats');
  const section = page.getByRole('region', { name: 'Period and sessions' });
  await expect(section.locator('[data-sessions-empty="no_repository"]')).toContainText('not a git repository');
  await expect(section.locator('[data-activity-figure="created"] .num')).toHaveText(/^\d+$/);
  await expectAccessible(page, 'the period of a vault without a history');
  await page.unroute(/\/api\/tasks\/activity\?.*by=session/);

  // narrow: the table of the sessions is a card per session, every value with the name of its column
  const asked: string[] = [];
  await withSessions(page, asked);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  const row = section.locator('[data-session]').first();
  await expect(row).toBeVisible();
  await expect(row).toHaveCSS('display', 'grid');
  await expect(row.locator('td').first()).toHaveAttribute('data-label', 'Time');
  // the day stands at the left of its card, with tasks to unfold or without
  await expect(row.locator('[data-session-more]')).toHaveCount(0);
  const dayAt = await row.locator('th').evaluate((th) => {
    const day = [...th.childNodes].find((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim());
    if (!day) throw new Error('the card names no day');
    const text = document.createRange();
    text.selectNodeContents(day);
    return (text.getBoundingClientRect().left - th.getBoundingClientRect().left) / th.getBoundingClientRect().width;
  });
  expect(dayAt).toBeLessThan(0.2);
  const box = await section.boundingBox();
  const table = await section.locator('[data-sessions]').boundingBox();
  if (!box || !table) throw new Error('the section has no box');
  expect(table.x + table.width).toBeLessThanOrEqual(box.x + box.width + 1);
  await section.locator('[data-session-more]').click();
  const tasksRow = section.locator('[data-session-tasks]');
  await expect(tasksRow).toBeVisible();
  const card = await tasksRow.boundingBox();
  if (!card) throw new Error('the tasks have no box');
  expect(card.x + card.width).toBeLessThanOrEqual(box.x + box.width + 1);
  await expectAccessible(page, 'the sessions as cards on a narrow page');
  const shots = process.env['W16_SHOTS'];
  if (shots) await section.screenshot({ path: `${shots}/sessions-narrow.png` });
  expect(problems).toEqual([]);
});

test('the tile Today leads to the statistics with its period', async ({ page }) => {
  const problems = await pair(page, '/#view=today');
  const tile = page.locator('section[data-tile="daily"]');
  await expect(tile).toBeVisible();
  await tile.getByRole('button', { name: 'Change the period' }).click();
  await tile.getByRole('radio', { name: 'Month' }).check();
  await tile.getByRole('button', { name: 'Earlier period' }).click();
  const shown = (await tile.locator('[data-range]').textContent())?.trim() ?? '';
  expect(shown).toMatch(/^\d{4}-\d{2}-01 – \d{4}-\d{2}-\d{2}$/);
  await tile.getByRole('button', { name: 'See this period in the statistics' }).click();
  await expect(page).toHaveURL(/view=stats/);
  const section = page.getByRole('region', { name: 'Period and sessions' });
  await expect(section).toBeInViewport();
  await expect(section.locator('[data-activity-mode]')).toHaveValue('month');
  await expect(section.locator('[data-activity-range]')).toHaveText(shown);
  expect(problems).toEqual([]);
});
