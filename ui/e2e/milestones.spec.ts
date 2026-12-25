import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The tile "Milestones" of the statistics and the dialog of one milestone, against the real engine: the files of
// `<area>/ROADMAP/milestones/` are read, the state of each is a word and a mark, and a milestone opens its members.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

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

const file = (title: string, front: string[], body: string[] = []): string =>
  ['---', `title: "${title}"`, ...front, 'created: 2025-12-01', 'updated: 2025-12-21', '---', '', ...body, ''].join('\n');

// Titles and slugs of this test alone: the vault is shared with every other test.
const LATE = 'E2E milestone that is late';
const AHEAD = 'E2E milestone still ahead';
const REACHED = 'E2E milestone reached by hand';

test('the milestones of the vault stand in the statistics with their state in words, and one opens its members', async ({ page }) => {
  const dir = join(state().vault, 'cascade.nvim', 'ROADMAP', 'milestones');
  mkdirSync(dir, { recursive: true });
  const files = {
    late: join(dir, 'e2e-ms-late.md'),
    ahead: join(dir, 'e2e-ms-ahead.md'),
    reached: join(dir, 'e2e-ms-reached.md'),
  };
  writeFileSync(files.late, file(LATE, ['status: doing', 'due: 2026-01-01', 'includes: [cascade.nvim/eta, lib.nvim/old-done]'], ['What was due long ago.']));
  writeFileSync(files.ahead, file(AHEAD, ['status: doing', 'due: 2099-01-01', 'includes: [lib.nvim/the-plan]']));
  writeFileSync(
    files.reached,
    file(REACHED, ['status: done', 'includes: [lib.nvim/old-done]', 'close: manual', 'reached: 2026-01-02'], ['## Verlauf', '', '- 2026-01-02 reached']),
  );
  try {
    const problems = await pair(page, '/#view=stats');
    const tile = page.getByRole('region', { name: /^Milestones/ });
    await expect(tile).toBeVisible();
    const row = (title: string) => tile.locator('[data-milestone]').filter({ hasText: title });
    await expect(row(LATE)).toHaveAttribute('data-state', 'overdue');
    await expect(row(LATE).locator('[data-milestone-when]')).toHaveText('overdue, due on 2026-01-01');
    await expect(row(LATE).locator('[data-milestone-progress]')).toHaveText('1 of 2 done');
    await expect(row(AHEAD)).toHaveAttribute('data-state', 'open');
    await expect(row(AHEAD).locator('[data-milestone-when]')).toHaveText('open, due on 2099-01-01');
    await expect(row(REACHED)).toHaveAttribute('data-state', 'reached');
    await expect(row(REACHED).locator('[data-milestone-when]')).toHaveText('reached on 2026-01-02');
    // the order they are read in: what is late before what is ahead, what is reached last
    const titles = await tile.locator('[data-milestone] button').allTextContents();
    const at = (title: string) => titles.indexOf(title);
    expect(at(LATE)).toBeGreaterThanOrEqual(0);
    expect(at(LATE)).toBeLessThan(at(AHEAD));
    expect(at(AHEAD)).toBeLessThan(at(REACHED));
    // a bar a screen reader is told by name
    await expect(row(LATE).getByRole('progressbar', { name: `${LATE}: 50 % done` })).toBeVisible();

    const shots = process.env['W16_SHOTS'];
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the statistics with the milestones, ${scheme}`);
      if (shots) await tile.screenshot({ path: `${shots}/milestones-tile-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: 'light' });

    await row(LATE).getByRole('button', { name: LATE }).click();
    const dialog = page.getByRole('dialog', { name: LATE });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator('[data-milestone-state]')).toHaveAttribute('data-milestone-state', 'overdue');
    const open = dialog.locator('[data-member="cascade.nvim/eta"]');
    await expect(open).toHaveAttribute('data-member-state', 'open');
    await expect(dialog.locator('[data-member="lib.nvim/old-done"]')).toHaveAttribute('data-member-state', 'done');
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expectAccessible(page, `the dialog of a milestone, ${scheme}`);
      if (shots) await dialog.screenshot({ path: `${shots}/milestone-dialog-${scheme}.png` });
    }
    await page.emulateMedia({ colorScheme: 'light' });
    // Escape closes it and the focus is back on what opened it
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(row(LATE).getByRole('button', { name: LATE })).toBeFocused();

    // narrow: the tiles stand under each other and nothing scrolls sideways
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(tile).toBeVisible();
    const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(sideways).toBeLessThanOrEqual(0);
    await expectAccessible(page, 'the statistics with the milestones, narrow');
    if (shots) await tile.screenshot({ path: `${shots}/milestones-tile-narrow.png` });
    expect(problems).toEqual([]);
  } finally {
    for (const f of Object.values(files)) removeFile(f);
  }
});
