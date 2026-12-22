import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// A button with a hint that opens something below itself: with Tab and Enter the hint of the keyboard's focus stays
// open, and the menu opens at that very spot. Each entry and field must be what a press on it meets, and the button has
// its hint again once the menu is closed. The buttons Video and Image of the detail are in app.spec.ts.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const LIST = '_list-e2e-hint';

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

const PLACES = [
  { name: 'Export of the list', path: '/#view=list', details: '.filters details.export' },
  { name: 'the menu of a card of the statistics', path: '/#view=stats', details: 'section.card details.menu' },
  { name: 'Export of a checklist', path: '/#view=lists', details: 'details[data-lists-export]' },
  { name: 'Save list', path: '/#view=list', details: 'details.save-list' },
  { name: 'More filters', path: '/#view=list', details: 'details.more' },
] as const;

/** The entries and fields of the open menu that lie under the hint, by their name, and how many there are. */
function underTheHint(page: Page, details: string): Promise<{ all: number; under: string[] }> {
  return page.locator(details).first().evaluate((menu) => {
    const tip = document.getElementById('hint-tip');
    const box = tip && !tip.hidden ? tip.getBoundingClientRect() : null;
    const controls = [...menu.querySelectorAll<HTMLElement>('button, input, select, textarea')].filter((c) => c.getClientRects().length > 0);
    const under = controls.filter((c) => {
      const r = c.getBoundingClientRect();
      return box !== null && r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top;
    });
    return { all: controls.length, under: under.map((c) => c.getAttribute('aria-label') ?? c.textContent?.trim() ?? c.tagName) };
  });
}

for (const place of PLACES) {
  test(`${place.name}: opened with Tab and Enter, no entry lies under the hint of its button; closed, the hint is back`, async ({ page }) => {
    const dir = join(state().vault, LIST);
    if (place.path.endsWith('lists')) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'list.md'), '---\ntitle: E2e Hint\ncreated: 2026-01-01T08:00:00Z\n---\n');
    }
    try {
      const problems = await pair(page, place.path);
      if (place.path.endsWith('lists')) await page.locator('[data-lists-choose]').selectOption(LIST);
      const button = page.locator(`${place.details} > summary`).first();
      const tip = page.locator('#hint-tip');
      await expect(button).toBeVisible();
      await button.focus();
      await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Tab');
      await expect(button).toBeFocused();
      await expect(tip).toBeVisible();
      const hint = await tip.textContent();
      await page.keyboard.press('Enter');
      await expect(page.locator(place.details).first()).toHaveAttribute('open', '');
      expect((await underTheHint(page, place.details)).all).toBeGreaterThan(0);
      await expect.poll(async () => (await underTheHint(page, place.details)).under).toEqual([]);
      await expect(tip).toBeHidden();
      await page.keyboard.press('Enter');
      await expect(page.locator(place.details).first()).not.toHaveAttribute('open', '');
      await expect(button).toHaveAttribute('data-hint', hint ?? '');
      expect(problems).toEqual([]);
    } finally {
      if (place.path.endsWith('lists')) removeFile(dir);
    }
  });
}
