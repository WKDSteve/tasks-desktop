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
  [join(state().vault, 'lib.nvim', 'ROADMAP', 'reports', `${NAMES.report}.md`)]: `# E2e lc report\n\nThe text of the report.\n\n## The first part\n\n## The middle part\n\n${'A line to scroll by.\n\n'.repeat(60)}## The last part\n\nneedle at the end\n`,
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

test('a path is read in a float and goes back, with what was entered in it', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, 'paths');
  await page.locator(`[data-path$="${NAMES.path}"]`).click();
  const content = page.locator('[data-list-content] .content');
  await expect(content.getByText('First point', { exact: true })).toBeVisible();
  // A form of the path, with something typed into it.
  await page.locator('[data-head-open]').click();
  const field = content.locator('.head-edit input[type="text"], .head-edit input:not([type])').first();
  await field.fill('typed and not saved');
  await page.locator('[data-document-float]').click();
  const float = page.locator('[data-document-dialog]');
  await expect(float).toBeVisible();
  await expect(float.getByText('First point', { exact: true })).toBeVisible();
  await expect(field).toHaveValue('typed and not saved');
  expect((await float.boundingBox())!.width).toBeGreaterThan(900);
  await expectAccessible(page, 'paths: the float of a path');
  await page.keyboard.press('Escape');
  await expect(float).toBeHidden();
  await expect(content.getByText('First point', { exact: true })).toBeVisible();
  await expect(field).toHaveValue('typed and not saved');
  await expect(page.locator('[data-document-float]')).toBeFocused();
  expect(await violations(page)).toEqual([]);
});

test('Escape closes the float of a document alone: the task chosen behind it stays', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, `paths&open=${encodeURIComponent(`lib.nvim/${NAMES.task}`)}`);
  await page.locator(`[data-path$="${NAMES.path}"]`).click();
  await expect(page).toHaveURL(/open=/);
  await page.locator('[data-document-float]').click();
  const float = page.locator('[data-document-dialog]');
  await expect(float).toBeVisible();
  // The focus fell out of the float, as when the element it was on goes (a reference followed in a report): the key
  // comes from the page then, not from the dialog.
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
  await page.keyboard.press('Escape');
  await expect(float).toBeHidden();
  await expect(page.locator('[data-document-float]')).toBeFocused();
  // The address follows the page a moment later: seen again after it had the time to change.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/open=/);
  // Without a float the key lets go of the task, as before.
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/open=/);
});

test('a report in its float: the contents and the search bring their place into view there', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await open(page, 'reports');
  await page.locator(`[data-report="lib.nvim/${NAMES.report}"]`).click();
  await expect(page.locator('[data-report-text]')).toBeVisible();
  await page.locator('[data-document-float]').click();
  const room = page.locator('[data-document-dialog] [data-document-room]');
  await expectAccessible(page, 'reports: the float of a report');
  await page.screenshot({ path: test.info().outputPath('report-float.png') });
  const last = room.getByText('needle at the end');
  await expect(last).not.toBeInViewport();
  await room.getByRole('searchbox').fill('needle');
  await expect(last).toBeInViewport();
  await room.evaluate((e) => e.scrollTo(0, 0));
  await room.locator('summary').first().click();
  await room.getByRole('button', { name: 'The last part' }).click();
  await expect(room.getByRole('heading', { name: 'The last part' })).toBeInViewport();
  expect(await violations(page)).toEqual([]);
});

for (const { view, entry, shows } of VIEWS.filter((v) => v.view !== 'inbox')) {
  test(`${view}: the document in a window of its own, without the menu, the rail and the list`, async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 800 });
    await open(page, view);
    await page.locator(entry).click();
    await expect(page.locator(shows).first()).toBeVisible();
    const name = view === 'lookup' ? await page.locator('[data-lookup-text]').getAttribute('data-lookup-text') : null;
    const [apart] = await Promise.all([page.waitForEvent('popup'), page.locator('[data-document-window]').click()]);
    await watchViolations(apart);
    const alone = async (): Promise<void> => {
      await expect(apart.locator('[data-doc-alone]')).toBeVisible({ timeout: 15_000 });
      await expect(apart.locator(shows).first()).toBeVisible();
      if (name !== null) await expect(apart.locator('[data-lookup-text]')).toHaveAttribute('data-lookup-text', name);
      await expect(apart.getByRole('menubar')).toHaveCount(0);
      await expect(apart.locator('[data-list-side]')).toBeHidden();
    };
    await alone();
    await expectAccessible(apart, `${view}: the document alone`);
    await apart.screenshot({ path: test.info().outputPath(`${view}-alone.png`) });
    // The address says it: a reload stays with the document. A narrow window shows it as well, not the list.
    await apart.reload();
    await alone();
    await apart.setViewportSize({ width: 400, height: 760 });
    await alone();
    // The way to the whole page, in this window.
    await apart.locator('[data-document-whole]').click();
    await expect(apart.getByRole('menubar')).toBeVisible();
    await expect(apart).not.toHaveURL(/alone=1/);
    // The window it came from stayed as it is.
    await expect(page.locator('[data-list-side]')).toBeVisible();
    await apart.close();
  });
}
