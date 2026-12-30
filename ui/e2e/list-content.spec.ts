import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectAccessible, violations, watchViolations } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// A list with its content (ListContent.svelte): Inbox, Paths, Reports with Reference works and Look up stand side by side
// down to one width, and below it show one at a time: the list, one level deeper the content, with a button back.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const NAMES = { path: 'e2e-lc-path', report: '2026-10-05_e2e-lc-report', ref: 'e2e-lc-ref', task: 'e2e-lc-unsorted' };
const files = (): Record<string, string> => ({
  [join(state().vault, 'lib.nvim', 'ROADMAP', 'paths', `${NAMES.path}.md`)]: '---\ntitle: E2e lc path\n---\n\n## Lernpunkte\n\n- [ ] First point {#k1}\n',
  [join(state().vault, 'lib.nvim', 'ROADMAP', 'reports', `${NAMES.report}.md`)]: '# E2e lc report\n\nThe text of the report.\n',
  [join(state().vault, 'lib.nvim', 'ROADMAP', 'nachschlagewerke', `${NAMES.ref}.md`)]: '# E2e lc ref\n\nStand 2026-10-05\n\nThe text of the reference work.\n',
  [join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${NAMES.task}.md`)]: '---\ntitle: E2e lc unsorted\nstatus: open\n---\n\nNot sorted yet.\n',
});

test.beforeAll(() => {
  for (const [file, text] of Object.entries(files())) {
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
  }
});
test.afterAll(() => {
  for (const file of Object.keys(files())) removeFile(file);
});

/** Each view: its place, what is chosen in its list, and what shows that its content is there. */
const VIEWS = [
  { view: 'inbox', entry: `.inbox [data-mark-id="lib.nvim/${NAMES.task}"]`, shows: '[data-list-content] .content input[value="E2e lc unsorted"], [data-list-content] .content :text("E2e lc unsorted")' },
  { view: 'paths', entry: `[data-path$="${NAMES.path}"]`, shows: '.content :text("First point")' },
  { view: 'reports', entry: `[data-report="lib.nvim/${NAMES.report}"]`, shows: '[data-report-text] :text("The text of the report.")' },
  { view: 'references', entry: `[data-report="lib.nvim/ref/${NAMES.ref}"]`, shows: '[data-report-text] :text("The text of the reference work.")' },
  { view: 'lookup', entry: '[data-lookup-item] >> nth=1', shows: '[data-lookup-text]' },
] as const;

async function open(page: Page, view: string): Promise<void> {
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(`/#view=${view}`);
  await expect(page.locator('[data-list-content]')).toBeVisible({ timeout: 15_000 });
}

for (const { view, entry, shows } of VIEWS) {
  test(`${view}: the list and its content, side by side or one at a time at one width`, async ({ page }) => {
    // 832 px are the 52rem of the component: one pixel more stands side by side.
    await page.setViewportSize({ width: 833, height: 800 });
    await open(page, view);
    const side = page.locator('[data-list-side]');
    const back = page.locator('[data-list-back]');
    const row = page.locator(entry);
    await row.click();
    await expect(page.locator(shows).first()).toBeVisible();
    await expect(side).toBeVisible();
    await expect(back).toBeHidden();
    const [a, b] = [(await side.boundingBox())!, (await page.locator('[data-list-content] > .content').boundingBox())!];
    expect(b.x).toBeGreaterThanOrEqual(a.x + a.width);

    // Narrow: what was chosen is shown, in the whole width, with the way back.
    await page.setViewportSize({ width: 832, height: 800 });
    await expect(side).toBeHidden();
    await expect(back).toBeVisible();
    await page.setViewportSize({ width: 375, height: 760 });
    await expect(page.locator(shows).first()).toBeVisible();
    await expectAccessible(page, `${view}: the content, narrow`);
    await page.screenshot({ path: test.info().outputPath(`${view}-content.png`) });

    // Back: the list, with the focus on the entry that was read.
    await back.click();
    await expect(side).toBeVisible();
    await expect(page.locator(shows).first()).toBeHidden();
    await expect(row).toBeFocused();
    await expectAccessible(page, `${view}: the list, narrow`);
    await page.screenshot({ path: test.info().outputPath(`${view}-list.png`) });
    // The same entry again, by key: the focus goes along with it.
    await page.keyboard.press('Enter');
    await expect(side).toBeHidden();
    await expect(back).toBeFocused();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

    // Wide again: both, the text no wider than one reads.
    await page.setViewportSize({ width: 1900, height: 900 });
    await expect(side).toBeVisible();
    if (view !== 'inbox') expect((await page.locator('[data-list-content] > .content').boundingBox())!.width).toBeLessThanOrEqual(1024);
    await page.screenshot({ path: test.info().outputPath(`${view}-wide.png`) });
    expect(await violations(page)).toEqual([]);
  });
}

test('paths: a narrow window begins with the list, not with a path nobody chose', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await open(page, 'paths');
  await expect(page.locator('[data-path]').first()).toBeVisible();
  await expect(page.locator('[data-path][aria-current="true"]')).toHaveCount(1);
  await expect(page.locator('[data-list-back]')).toBeHidden();
});

test('the handle folds the list away for the view, the content takes the room, and it is kept', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, 'paths');
  await page.locator(`[data-path$="${NAMES.path}"]`).click();
  const side = page.locator('[data-list-side]');
  const handle = page.locator('[data-list-handle]');
  const content = page.locator('[data-list-content] > .content');
  await expect(content.getByText('First point', { exact: true })).toBeVisible();
  const before = (await content.boundingBox())!.width;
  await expect(handle).toHaveAttribute('aria-expanded', 'true');
  await handle.focus();
  await page.keyboard.press('Enter');
  await expect(side).toBeHidden();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect(handle).toBeFocused();
  await expect(content.getByText('First point', { exact: true })).toBeVisible();
  expect((await content.boundingBox())!.width).toBeGreaterThan(before + 200);
  await expectAccessible(page, 'paths: the list folded away');

  // Kept for this view alone, over a reload.
  await page.reload();
  await expect(handle).toHaveAttribute('aria-expanded', 'false');
  await expect(side).toBeHidden();
  await page.goto('about:blank');
  await page.goto('/#view=reports');
  await expect(page.locator('[data-list-side]')).toBeVisible();
  await page.goto('about:blank');
  await page.goto('/#view=paths');
  await expect(handle).toHaveAttribute('aria-expanded', 'false');

  // A narrow window shows one part at a time and has no handle: the list is there to choose from.
  await page.setViewportSize({ width: 800, height: 760 });
  await expect(handle).toBeHidden();
  await expect(side).toBeVisible();
  await page.setViewportSize({ width: 1100, height: 800 });
  await handle.click();
  await expect(side).toBeVisible();
  expect(await violations(page)).toEqual([]);
});
