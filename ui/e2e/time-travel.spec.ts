import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';

// The time travel in the timeline "actual" against the real hub and the real engine (`tasks.activity`): the player
// starts held at today, plays and holds by Space, steps by the arrows and jumps by Home and End, has no smooth mode with
// reduced motion, keeps drawing frames while it plays, and axe finds nothing in the light and the dark theme. The
// controls over time (the hold on a change of the filter, the single steps) is in TimeTravel.dom.test.ts.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The day `n` days from `day` (ISO dates, by the calendar). */
function plus(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=timeline');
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
