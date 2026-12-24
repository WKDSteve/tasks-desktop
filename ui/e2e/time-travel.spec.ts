import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The time travel in the timeline "actual" against the real hub and the real engine (`tasks.activity`): the player
// starts held at today, plays and holds by Space, steps by the arrows and jumps by Home and End, has no smooth mode with
// reduced motion, keeps drawing frames while it plays, and axe finds nothing in the light and the dark theme. The
// controls over time (the hold on a change of the filter, the single steps) is in TimeTravel.dom.test.ts.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The day `n` days from `day` (ISO dates, by the calendar). */
function plus(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

async function open(page: Page, hash = '#view=timeline'): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(`/${hash}`);
  await expect(page.getByRole('menubar')).toBeVisible();
  await page.getByRole('region', { name: 'Timeline' }).locator('[data-timeline-mode]').selectOption('actual');
  await expect(page.locator('[data-timetravel-date]')).toBeVisible();
  return problems;
}

test('time travel: held at today, Space plays and holds, the arrows step, Home and End jump, axe light and dark', async ({ page }) => {
  const problems = await open(page);
  const travel = page.locator('[data-timetravel]');
  const date = travel.locator('[data-timetravel-date]');
  const play = travel.locator('[data-timetravel-play]');
  await expect(date).toHaveAttribute('data-timetravel-date', today());
  await expect(play).toHaveAttribute('data-playing', 'false');
  // the stand of today's window, from the engine's series
  await expect(travel.locator('[data-timetravel-created]')).toHaveText(/^\d+$/);

  // Home: the first day of the 120 days; a step forward is a week (glides there)
  await travel.locator('[data-timetravel-today]').focus();
  await page.keyboard.press('Home');
  const first = plus(today(), -119);
  await expect(date).toHaveAttribute('data-timetravel-date', first);
  await page.keyboard.press('ArrowRight');
  await expect(date).toHaveAttribute('data-timetravel-date', plus(first, 7));

  // Space plays (smooth, the day moves on) and holds; on the scrubber (a button takes Space as its own click)
  await travel.locator('[data-timetravel-speed]').selectOption('8');
  await travel.locator('[data-timetravel-scrubber]').focus();
  await page.keyboard.press(' ');
  await expect(play).toHaveAttribute('data-playing', 'true');
  await expect(date).not.toHaveAttribute('data-timetravel-date', plus(first, 7));
  // The page keeps drawing while it plays: the day moves on from frame to frame of the browser, a few times over. Counted
  // in frames, not against the clock of the machine (a busy machine draws fewer frames in a second, which is no stall);
  // a player that stops moving while it says it plays runs out of the frames and is red.
  const run = await page.evaluate(
    () =>
      new Promise<{ frames: number; moves: number }>((done) => {
        const MOVES = 4;
        const FRAMES = 600;
        const day = (): string | null => document.querySelector('[data-timetravel-date]')?.getAttribute('data-timetravel-date') ?? null;
        let frames = 0;
        let moves = 0;
        let seen = day();
        const frame = (): void => {
          frames += 1;
          const now = day();
          if (now !== seen) {
            moves += 1;
            seen = now;
          }
          if (moves < MOVES && frames < FRAMES) requestAnimationFrame(frame);
          else done({ frames, moves });
        };
        requestAnimationFrame(frame);
      }),
  );
  console.log(`time travel: ${run.moves} moves of the day in ${run.frames} frames at 8x`);
  expect(run.moves, `the day moved ${run.moves} times in ${run.frames} frames`).toBe(4);
  await page.keyboard.press(' ');
  await expect(play).toHaveAttribute('data-playing', 'false');
  // said only while it holds
  await expect(travel.locator('[data-timetravel-said]')).not.toHaveText('');

  await travel.locator('[data-timetravel-today]').focus();
  await page.keyboard.press('End');
  await expect(date).toHaveAttribute('data-timetravel-date', today());

  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the time travel, ${colorScheme}`);
  }
  expect(problems).toEqual([]);
});

test('time travel: with reduced motion no smooth mode, and Play takes one step', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const problems = await open(page);
  const travel = page.locator('[data-timetravel]');
  await expect(travel.locator('[data-timetravel-mode="smooth"]')).toBeDisabled();
  await expect(travel.locator('[data-timetravel-mode="steps"]')).toBeChecked();
  await travel.locator('[data-timetravel-today]').focus();
  await page.keyboard.press('Home');
  const first = plus(today(), -119);
  await expect(travel.locator('[data-timetravel-date]')).toHaveAttribute('data-timetravel-date', first);
  await travel.locator('[data-timetravel-play]').click();
  await expect(travel.locator('[data-timetravel-date]')).toHaveAttribute('data-timetravel-date', plus(first, 7));
  await expect(travel.locator('[data-timetravel-play]')).toHaveAttribute('data-playing', 'false');
  await expectAccessible(page, 'the time travel, reduced motion');
  expect(problems).toEqual([]);
});

test.describe('time travel with a project in the filter', () => {
  const PROJECT = 'lib.nvim/travel-e2e-project';
  const reachedOn = plus(today(), -115);
  const files = (): [string, string][] => {
    const area = join(state().vault, 'lib.nvim');
    const head = (lines: string[]): string => ['---', ...lines, 'created: 2026-01-01', `updated: ${reachedOn}`, '---', '', 'Invented by the browser test.', ''].join('\n');
    return [
      [join(area, 'ROADMAP', 'projects', 'travel-e2e-project.md'), head(['title: Travel e2e project', 'status: doing', 'areas: [lib.nvim]', 'phase_order: []'])],
      [join(area, 'Backlog', 'TASKS', `${reachedOn}_travel-e2e-plan.md`), head(['title: Travel e2e plan', 'status: done', 'closed_kind: plan', `project: ${PROJECT}`])],
    ];
  };
  test.beforeEach(() => {
    for (const [path, text] of files()) {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
  });
  test.afterEach(() => {
    for (const [path] of files()) removeFile(path);
  });
  const hash = `#view=timeline&filter=${encodeURIComponent(JSON.stringify({ fields: { project: [PROJECT] } }))}`;

  for (const [name, colorScheme, size] of [
    ['light', 'light', { width: 1280, height: 900 }],
    ['dark', 'dark', { width: 1280, height: 900 }],
    ['as narrow as a phone', 'light', { width: 375, height: 812 }],
  ] as const) {
    test(`stays at a milestone, names it and runs on (${name})`, async ({ page }) => {
      await page.setViewportSize(size);
      await page.emulateMedia({ colorScheme });
      const problems = await open(page, hash);
      const travel = page.locator('[data-timetravel]');
      const date = travel.locator('[data-timetravel-date]');
      const reached = travel.locator('[data-timetravel-reached]');
      await expect(travel.locator('[data-timetravel-gem]')).toHaveCount(1);
      await travel.locator('[data-timetravel-today]').focus();
      await page.keyboard.press('Home');
      await expect(date).toHaveAttribute('data-timetravel-date', plus(today(), -119));
      await expect(reached).toHaveCount(0);

      await travel.locator('[data-timetravel-scrubber]').focus();
      await page.keyboard.press(' ');
      await expect(reached).toContainText('plan "travel e2e plan" finished');
      await expect(date).toHaveAttribute('data-timetravel-date', reachedOn);
      await expect(travel.locator('[data-timetravel-play]')).toHaveAttribute('data-playing', 'true');
      await expect(travel.locator('[data-timetravel-said]')).toContainText('Milestone on');
      // it runs on by itself
      await expect(reached).toHaveCount(0);
      await expect(date).not.toHaveAttribute('data-timetravel-date', reachedOn);
      await page.keyboard.press(' ');
      await expect(travel.locator('[data-timetravel-play]')).toHaveAttribute('data-playing', 'false');

      // held with the milestone in the window: named, and nothing for axe to find
      await travel.locator('[data-timetravel-today]').focus();
      await page.keyboard.press('Home');
      await page.keyboard.press('ArrowRight');
      await expect(reached).toHaveCount(1);
      await expectAccessible(page, `a milestone of the time travel, ${name}`);
      await travel.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
      await page.screenshot({ path: test.info().outputPath(`time-travel-milestone-${size.width}-${colorScheme}.png`) });
      expect(problems).toEqual([]);
    });
  }

  test('with reduced motion the mark is large at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const problems = await open(page, hash);
    const travel = page.locator('[data-timetravel]');
    await travel.locator('[data-timetravel-today]').focus();
    await page.keyboard.press('Home');
    await travel.locator('[data-timetravel-play]').click();
    await expect(travel.locator('[data-timetravel-reached]')).toHaveCount(1);
    const gem = travel.locator('[data-timetravel-gem]');
    expect(await gem.evaluate((x) => [getComputedStyle(x).scale, getComputedStyle(x).transitionDuration])).toEqual(['1.8', '0s']);
    expect(problems).toEqual([]);
  });
});
