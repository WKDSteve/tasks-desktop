import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { showTimes } from './menu';
import { removeFile } from './hub';

// The vault's own types of the calendar entries (`time-types.json`) against the real hub and the real engine: an entry of
// one has the name, the mark and the colour place of the definition, the legend names it, a hidden type is not offered, a
// type nobody lists any more keeps its word; a file changed outside the hub shows without a reload, a broken one says so
// and leaves the built-in types. Three days ago, so that no test of today or yesterday tidies its day file away. On a
// screen as narrow as a phone too. Every name is invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const BACK = 3;
const day = ((): string => {
  const d = new Date();
  d.setDate(d.getDate() - BACK);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${day}.md`);
const typesFile = (): string => join(state().vault, 'time-types.json');
/** How long a change of a file outside the hub may take to show (the watcher, the engine's answer). */
const OUTSIDE = 15_000;

const type = (name: string, category: string, en: string, mark?: string) => ({ name, category, label: { de: en, en }, ...(mark ? { mark } : {}) });
const TYPES = {
  version: 1,
  hidden: { types: ['choir'], categories: [] },
  categories: [
    { name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 8 },
    { name: 'family', label: { de: 'Familie', en: 'Family' }, counts_as: 'absence', colour: 11 },
  ],
  types: [type('club', 'volunteering', 'Club night', 'CN'), type('choir', 'volunteering', 'Choir', 'CH'), type('parental', 'family', 'Parental leave', 'PL')],
};
const writeTypes = (doc: unknown): void => writeFileSync(typesFile(), typeof doc === 'string' ? doc : JSON.stringify(doc));

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  return problems;
}
const block = (page: Page, n: number) => page.locator(`.entry[data-time-entry="lib.nvim/${day}#${n}"]`);
async function openDay(page: Page): Promise<void> {
  await showTimes(page);
  await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
  await expect(page.locator('[data-timegrid="day"]')).toBeVisible();
  for (let i = 0; i < BACK; i += 1) await page.getByRole('button', { name: 'Back' }).click();
  await expect(block(page, 1)).toBeVisible();
}

test.beforeEach(() => {
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['- 09:00-10:00 club: Board', '- 11:00-12:00 old_word', '- 13:00-14:00 work: Case', '- all-day parental', ''].join('\n'));
  writeTypes(TYPES);
});
test.afterEach(() => {
  removeFile(dayFile());
  removeFile(typesFile());
});

for (const [name, theme, size] of [
  ['light', 'light', { width: 1280, height: 800 }],
  ['dark', 'dark', { width: 1280, height: 800 }],
  ['as narrow as a phone', 'light', { width: 375, height: 812 }],
] as const) {
  test(`time: types of the vault have their name, mark and colour, the legend names them (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await openDay(page);
    await expect(block(page, 1)).toHaveClass(/\btc-place-8\b/);
    await expect(block(page, 1)).toContainText('CN');
    await expect(block(page, 1)).toHaveAttribute('aria-label', /Club night/);
    await expect(block(page, 2)).toHaveClass(/\btc-unknown\b/);
    await expect(block(page, 2)).toContainText('Unknown: old_word');
    // the colour of the place is one, and not that of the built-in work
    const colour = (n: number): Promise<string> => block(page, n).evaluate((el) => getComputedStyle(el).borderLeftColor);
    expect(await colour(1)).not.toBe(await colour(3));
    const legend = page.locator('[data-time-legend]');
    await legend.locator('summary').click();
    await expect(legend.locator('[data-time-legend-type="club"]')).toHaveText(/CN\s*Club night/);
    await expect(legend.locator('[data-time-legend-unknown]')).toContainText('Unknown: old_word');
    await expect(legend.locator('[data-time-legend-type="choir"]')).toHaveCount(0);
    await expect(page.locator('[data-time-types-note]')).toHaveCount(0);
    // the form offers the types of the vault, not the hidden one
    await block(page, 1).click();
    const field = page.locator('[data-time-type]');
    await expect(field).toHaveValue('club');
    await expect(field.locator('option[value="parental"]')).toHaveCount(1);
    await expect(field.locator('option[value="choir"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // nothing of it makes the page wider than the screen
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await expectAccessible(page, `types of the vault (${name})`);
    await page.screenshot({ path: test.info().outputPath(`own-types-${size.width}-${theme}.png`), fullPage: true });
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });

  test(`time: a time-types.json changed outside the hub shows at once, a broken one says so (${name})`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await pair(page, '/#view=calendar');
    await openDay(page);
    await expect(block(page, 1)).toHaveAttribute('aria-label', /Club night/);
    writeTypes({ ...TYPES, types: [type('club', 'volunteering', 'Sailing club', 'SC')] });
    await expect(block(page, 1)).toHaveAttribute('aria-label', /Sailing club/, { timeout: OUTSIDE });

    const note = page.locator('[data-time-types-note]');
    writeTypes({ ...TYPES, types: [...TYPES.types, type('lost', 'nowhere', 'Lost')] });
    await expect(note).toHaveAttribute('data-time-types-note', 'notes', { timeout: OUTSIDE });
    await expect(note).toContainText('nowhere');
    writeTypes('{ "version": 1, ');
    await expect(note).toHaveAttribute('data-time-types-note', 'broken', { timeout: OUTSIDE });
    await expect(note).toContainText('only the built-in types hold');
    // the entry stays, with its word
    await expect(block(page, 1)).toContainText('Board');
    await expect(block(page, 1)).toHaveAttribute('aria-label', /Unknown: club/);
    await expect(block(page, 1)).toHaveClass(/\btc-unknown\b/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    await expectAccessible(page, `a broken time-types.json (${name})`);
    await page.screenshot({ path: test.info().outputPath(`broken-types-${size.width}-${theme}.png`), fullPage: true });
    writeTypes(TYPES);
    await expect(note).toHaveCount(0, { timeout: OUTSIDE });
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}
