import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { showTimes } from './menu';
import { removeFile } from './hub';

// The dialog of the types and categories of the calendar entries (Options, "Time types") against the real hub and the real
// engine: a category and a type are made, the entries count otherwise only after a yes to the engine's number, a refusal
// stands at its field, a used type is hidden instead of removed, Undo writes the file as it was. In light, in dark and as
// narrow as a phone. Every name is invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
// a day of its own, long before the ones the other tests of the entries use
const DAY = '2026-03-09';
const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${DAY}.md`);
const typesFile = (): string => join(state().vault, 'time-types.json');
interface OwnFile {
  types?: Record<string, unknown>[];
  categories?: Record<string, unknown>[];
  hidden?: { types?: string[] };
}
const own = (): OwnFile => (existsSync(typesFile()) ? (JSON.parse(readFileSync(typesFile(), 'utf8')) as OwnFile) : {});

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=calendar');
  await showTimes(page);
  await page.locator('[data-time-legend] summary').click();
  await page.locator('[data-time-types-open="legend"]').click();
  await expect(page.locator('[data-types-row="type work"]')).toBeVisible();
  return problems;
}
const field = (page: Page, name: string) => page.locator(`[data-types-field="${name}"]`);
const save = (page: Page): Promise<void> => page.locator('[data-types-save]').click();
const listed = (page: Page, row: string) => page.locator(`[data-types-row="${row}"]`);

test.beforeEach(() => {
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['- 09:00-10:00 brigade: Exercise', '- 11:00-12:00 brigade', ''].join('\n'));
  removeFile(typesFile());
});
test.afterEach(() => {
  removeFile(dayFile());
  removeFile(typesFile());
});

for (const [name, theme, size] of [
  ['light', 'light', { width: 1280, height: 900 }],
  ['dark', 'dark', { width: 1280, height: 900 }],
  ['as narrow as a phone', 'light', { width: 375, height: 812 }],
] as const) {
  test(`time types: made, changed after a yes, hidden and taken back in the dialog (${name})`, async ({ page }) => {
    test.slow();
    await page.setViewportSize(size);
    await page.addInitScript((th) => localStorage.setItem('tasks-desktop.theme', th), theme);
    const problems = await open(page);
    const dialog = page.locator('dialog.options');
    const picture = async (what: string): Promise<void> => {
      // nothing of the dialog is wider than it, and it fits the screen
      expect(await dialog.evaluate((d) => d.scrollWidth - d.clientWidth), what).toBeLessThanOrEqual(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), what).toBeLessThanOrEqual(0);
      if (size.width < 480) {
        const small = await dialog.locator('[data-time-types]').locator('button:visible, select:visible, input[type="text"]:visible, .place:visible').evaluateAll((all) =>
          all.filter((x) => !x.closest('.toast-place') && x.getBoundingClientRect().height < 43.5).map((x) => x.outerHTML.slice(0, 90)),
        );
        expect(small, what).toEqual([]);
        // the word of a row's button stands on one line
        const broken = await dialog.locator('.actions button:visible').evaluateAll((all) =>
          all.filter((x) => {
            const text = document.createRange();
            text.selectNodeContents(x);
            return text.getBoundingClientRect().height > 1.6 * parseFloat(getComputedStyle(x).fontSize);
          }).map((x) => x.textContent),
        );
        expect(broken, what).toEqual([]);
      }
      await expectAccessible(page, `time types: ${what} (${name})`);
      await page.screenshot({ path: test.info().outputPath(`time-types-${what}-${size.width}-${theme}.png`) });
    };
    await picture('list');

    // a category with a colour place
    await page.locator('[data-types-new="category"]').click();
    await field(page, 'label.de').fill('Ehrenamt');
    await field(page, 'label.en').fill('Volunteering');
    await expect(field(page, 'name')).toHaveValue('volunteering');
    await field(page, 'counts_as').selectOption('none');
    await page.locator('[data-types-colour="8"]').click();
    await expect(page.locator('[data-types-colour]').filter({ hasText: '✓' })).toHaveCount(1);
    const grounds = await page.locator('[data-types-colour] .colour').evaluateAll((all) => all.map((x) => getComputedStyle(x).backgroundColor));
    expect(new Set(grounds).size).toBe(13);
    await picture('category');
    await save(page);
    await expect(listed(page, 'category volunteering')).toContainText('counts as none of these');
    expect(own().categories).toEqual([{ name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 8 }]);

    // a type: refused at the field first, then made
    await page.locator('[data-types-new="type"]').click();
    await field(page, 'label.de').fill('Feuerwehr');
    await field(page, 'label.en').fill('Brigade');
    await field(page, 'category').selectOption('volunteering');
    await field(page, 'mark').fill('FIREB');
    await save(page);
    await expect(field(page, 'mark')).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page, 'mark')).toBeFocused();
    await picture('refused');
    await field(page, 'mark').fill('FW');
    await save(page);
    // the word nobody listed stood in no group: the engine says that the minutes of its two entries are shared otherwise
    await expect(page.locator('#types-ask')).toHaveText('2 entries of Mar 9, 2026 will share minutes otherwise with entries at the same time, in past months too.');
    await page.locator('[data-types-ask-go]').click();
    await expect(listed(page, 'type brigade')).toContainText('does not count as work');

    // it counts as work from now on: the engine names the entries, nothing is written before the yes
    await listed(page, 'type brigade').locator('[data-types-edit]').click();
    await field(page, 'counts_as_work').selectOption('yes');
    const before = readFileSync(typesFile(), 'utf8');
    await save(page);
    await expect(page.locator('#types-ask')).toContainText('2 entries of Mar 9, 2026 will count as work');
    await picture('question');
    expect(readFileSync(typesFile(), 'utf8')).toBe(before);
    // another entry comes in between: the yes was given to two
    writeFileSync(dayFile(), ['- 09:00-10:00 brigade: Exercise', '- 11:00-12:00 brigade', '- 13:00-14:00 brigade', ''].join('\n'));
    await page.locator('[data-types-ask-go]').click();
    await expect(page.locator('#types-ask')).toContainText('The number has changed meanwhile. 3 entries');
    expect(readFileSync(typesFile(), 'utf8')).toBe(before);
    await page.locator('[data-types-ask-go]').click();
    await expect(listed(page, 'type brigade')).toContainText(/counts as work/);
    await expect(listed(page, 'type brigade')).not.toContainText('does not');
    expect(own().types).toMatchObject([{ name: 'brigade', counts_as_work: true }]);

    // and back: the engine's inverse, from the toast
    await picture('undo');
    await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
    await expect(listed(page, 'type brigade')).toContainText('does not count as work');
    expect(readFileSync(typesFile(), 'utf8')).toBe(before);

    // used, so it is not removed but hidden
    await listed(page, 'type brigade').locator('[data-types-edit]').click();
    await page.locator('[data-types-remove]').click();
    await expect(page.locator('[data-types-fault]')).toContainText('3 entries of Mar 9, 2026 have the type');
    await page.locator('[data-types-used-hide]').click();
    await expect(listed(page, 'type brigade')).toContainText('hidden');
    expect(own().hidden?.types).toEqual(['brigade']);

    await dialog.locator('[data-options-close]').click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('[data-time-types-open="legend"]')).toBeFocused();
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  });
}

test('time types: a change of the file meanwhile is not overwritten, a broken file offers no change', async ({ page }) => {
  writeFileSync(typesFile(), JSON.stringify({ version: 1, types: [{ name: 'choir', category: 'break', label: { de: 'Chor', en: 'Choir' }, mark: 'C' }] }));
  await open(page);
  await listed(page, 'type choir').locator('[data-types-edit]').click();
  await field(page, 'label.en').fill('Chamber choir');
  writeFileSync(typesFile(), JSON.stringify({ version: 1, types: [{ name: 'choir', category: 'break', label: { de: 'Chor', en: 'Choir' }, mark: 'CH' }] }));
  await save(page);
  await expect(page.locator('[data-types-fault]')).toContainText('Nothing was overwritten');
  await expect(field(page, 'label.en')).toHaveValue('Chamber choir');
  await expect(field(page, 'mark')).toHaveValue('CH');
  await save(page);
  await expect(listed(page, 'type choir')).toContainText('Chamber choir');
  expect(own().types).toEqual([{ name: 'choir', category: 'break', label: { de: 'Chor', en: 'Chamber choir' }, mark: 'CH' }]);

  writeFileSync(typesFile(), '{ "version": 1, ');
  await expect(page.locator('[data-types-blocked]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('[data-types-edit], [data-types-hide], [data-types-new]')).toHaveCount(0);
});
