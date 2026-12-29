import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The question cards against the real hub and the real engine (`tasks.learn_questions`, `question_answer`): the new
// questions of a path by keys alone, the answer hidden until asked for, the day a question comes again, a choice changed
// on the same day. The days are the engine's; axe in both themes and in a narrow window.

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

test('question cards: answered by keys, compared, written, changed on the same day', async ({ page }, info) => {
  test.slow();
  // The answers outlive the file of the path: a second try needs a path nobody answered yet.
  const slug = `lc-e2e-cards-${info.repeatEachIndex}-${info.retry}`;
  const PATH = `lib.nvim/${slug}`;
  const file = join(state().vault, `lib.nvim/ROADMAP/paths/${slug}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    '---\ntitle: LC e2e cards\nstatus: doing\ncreated: 2026-11-20\nupdated: 2026-11-20\n---\n\n## Selbstcheck\n\n1. LC what is a lock?\n\n   LC needle: one at a time\n2. LC without an answer?\n',
  );
  try {
    const problems = await pair(page, '/#view=learncards');
    const begin = page.locator(`[data-new="${PATH}"]`).getByRole('button');
    await expect(begin).toBeVisible();
    await expectAccessible(page, 'the start of the cards');
    await begin.focus();
    await page.keyboard.press('Enter');
    const card = page.locator('[data-card]');
    await expect(card).toBeFocused();
    await expect(card).toHaveAccessibleName(/Question 1 of 2.*LC what is a lock\?/);
    await expect(page.getByText('LC needle')).toHaveCount(0);
    await expectAccessible(page, 'a card before the answer');
    await page.keyboard.press('Tab');
    await page.keyboard.type('one holder');
    await page.keyboard.press('Control+Enter');
    await expect(page.locator('[data-compare]')).toBeFocused();
    await expect(page.locator('[data-compare]')).toContainText('LC needle: one at a time');
    // the link to the path, then the two choices
    await page.keyboard.press('Tab');
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-known]')).toBeFocused();
    await page.keyboard.press('Enter');
    const again = page.locator('[data-again]');
    await expect(again).toContainText('It comes again on', { timeout: 15_000 });
    const known = await again.textContent();
    await expect(page.locator('[data-next]')).toBeFocused();
    await expectAccessible(page, 'a card answered, light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expectAccessible(page, 'a card answered, dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 400, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await expectAccessible(page, 'a card answered, narrow');
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.locator('[data-next]').click();
    await expect(card).toHaveAccessibleName(/Question 2 of 2/);
    await page.locator('[data-next]').click();
    await expect(page.locator('[data-summary]')).toHaveText('Run ended: 1 known, 0 not known, 1 left open.');

    // later the same day, from the list: missed after all, so it comes sooner
    const today = page.locator('[data-today]').filter({ hasText: 'LC what is a lock?' });
    await today.getByRole('button').click();
    await expect(page.locator('[data-known]')).toHaveAttribute('aria-pressed', 'true');
    // a write still being read back is refused with a word, not sent: press until it is taken
    await expect(async () => {
      await page.locator('[data-missed]').click();
      await expect(page.locator('[data-missed]')).toHaveAttribute('aria-pressed', 'true', { timeout: 3_000 });
    }).toPass({ timeout: 20_000 });
    expect(await again.textContent()).not.toBe(known);
    await page.locator('[data-next]').click();
    await expect(today).toContainText('Did not know it');
    await expect(page.locator(`[data-new="${PATH}"]`)).toContainText('1 new question');
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
  }
});
