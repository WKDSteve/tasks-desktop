// The mark before the length of a block in the hour grid, chosen in Options › Appearance (Stefan's choice of 2026-12-14),
// in the single-file page opened from disk: characters of one's own, then an SVG of one's own from a file. The SVG is
// one that would run code and reach out if it were a document; shown as a mask nothing of it runs, no request leaves,
// and no picture or link of the page holds its `blob:` address (docs/SECURITY.md, "An SVG of one's own").
// The case numbers are invented.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { openVault, vaultFiles, violations, watchPage } from './page';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Runs where it can and reaches out: a document of it would set `__pwned` and ask 127.0.0.1:9 for a picture. */
const EVIL = [
  '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 16 16" onload="window.__pwned=\'onload\'">',
  '<script>window.__pwned = "script"</script>',
  '<circle cx="8" cy="8" r="7"/>',
  '<image href="http://127.0.0.1:9/pwned.png" width="4" height="4"/>',
  '</svg>',
].join('');

async function look(page: Page): Promise<void> {
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: /^Appearance/ }).click();
  await expect(page.locator('[data-options-duration-mark]')).toBeVisible();
}

async function week(page: Page): Promise<void> {
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
  await expect(page.locator('[data-calendar-time]')).toBeVisible({ timeout: 30_000 });
  await page.locator('select').filter({ has: page.locator('option[value="week"]') }).first().selectOption('week');
  await expect(page.locator('[data-timegrid="week"]')).toBeVisible({ timeout: 30_000 });
}

test('characters and an SVG of one\'s own before the length: the SVG as a mask, nothing of it runs or reaches out', async ({ page }) => {
  const seen = await watchPage(page);
  const outside: string[] = [];
  page.on('request', (r) => {
    if (/^https?:/.test(r.url())) outside.push(r.url());
  });
  await openVault(page, {
    ...vaultFiles(),
    [`lib.nvim/TIME/${today()}.md`]: ['---', `date: ${today()}`, '---', '', '- 09:00-10:30 work: SAP 100002 #sap-100002', ''].join('\n'),
  });
  await week(page);
  const span = page.locator(`[data-timegrid="week"] .entry[data-time-entry="lib.nvim/${today()}#1"] [data-span]`);
  await expect(span).toBeVisible({ timeout: 30_000 });
  await expect(span.locator('[data-duration-mark="builtin"]')).toHaveCount(1);

  await look(page);
  await page.locator('input[name="options-duration-mark"][value="char"]').check();
  await page.locator('input[data-duration-char]').fill('⏱');
  await page.locator('input[data-duration-char]').press('Tab');
  await expect(page.locator('[data-options-duration-mark] .sample [data-duration-mark="char"]')).toHaveText('⏱');
  await page.locator('input[name="options-duration-mark"][value="svg"]').check();
  await expect(page.locator('[data-options-duration-mark]')).toContainText('shown in one colour');
  await page.locator('input[data-duration-svg]').setInputFiles({ name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(EVIL) });
  await expect(page.locator('[data-options-duration-mark] .sample [data-duration-mark="svg"]')).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await page.keyboard.press('Escape');

  const mark = span.locator('[data-duration-mark="svg"]');
  await expect(mark).toBeVisible();
  expect(await mark.evaluate((el) => ({ tag: el.localName, hidden: el.getAttribute('aria-hidden'), mask: getComputedStyle(el).maskImage }))).toEqual({
    tag: 'span',
    hidden: 'true',
    mask: expect.stringMatching(/^url\("blob:/),
  });
  expect(
    await page.evaluate(() => ({
      pwned: (window as unknown as { __pwned?: string }).__pwned ?? null,
      pictures: [...document.querySelectorAll('img, image, iframe, object, embed')].filter((el) => /blob:/.test(el.outerHTML)).length,
      links: document.querySelectorAll('a[href^="blob:"]').length,
      inText: document.body.innerText.includes('blob:'),
    })),
  ).toEqual({ pwned: null, pictures: 0, links: 0, inText: false });
  expect(outside).toEqual([]);
  expect(await violations(page)).toEqual([]);

  // kept for the vault: after a reload the mask again
  await page.reload();
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await week(page);
  await expect(span.locator('[data-duration-mark="svg"]')).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => (window as unknown as { __pwned?: string }).__pwned ?? null)).toBeNull();
  expect(outside).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
