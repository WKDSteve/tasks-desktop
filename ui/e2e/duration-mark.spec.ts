import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectAccessible } from './a11y';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';

// An SVG of one's own before the length of a block in the hour grid, chosen in Options › Appearance, under the policy
// of the hub's page (`img-src 'self' blob:`, `script-src 'self'`). The SVG would run code and reach out if it were a
// document (opened as an `<img>` address in a tab of its own it does: the policy of the page is not handed down to a
// `blob:` document, docs/SECURITY.md "An SVG of one's own"); shown as a mask nothing of it runs, no request leaves the
// hub, the policy refuses nothing, and no picture or link of the page holds its address. The title is invented.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const EVIL = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" onload="window.__pwned=\'onload\'">',
  '<script>window.__pwned = "script"</script>',
  '<circle cx="8" cy="8" r="7"/>',
  '<image href="http://127.0.0.1:9/pwned.png" width="4" height="4"/>',
  '</svg>',
].join('');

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

test('an SVG of one\'s own before the length is a mask under the hub\'s policy: nothing of it runs or reaches out', async ({ page }) => {
  const meetings = join(state().vault, 'lib.nvim', 'MEETINGS');
  mkdirSync(meetings, { recursive: true });
  const file = join(meetings, 'dm-e2e-mark.md');
  writeFileSync(
    file,
    `---\ntitle: DM e2e mark\nstatus: planned\ndate: ${today()}\ntime: "09:00"\nduration: 45m\ncreated: 2026-12-14\nupdated: 2026-12-14\n---\n\nThe mark.\n`,
  );
  try {
    const problems = await pair(page, '/#view=calendar');
    const hub = new URL(page.url()).origin;
    const outside: string[] = [];
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== hub) outside.push(r.url());
    });
    await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
    const span = page.locator('[data-timegrid="week"] .block[data-meeting="lib.nvim/dm-e2e-mark"] [data-span]');
    await expect(span).toBeVisible({ timeout: 15_000 });
    await expect(span).toHaveText('09:00 0:45');
    await expect(span.locator('[data-duration-mark="builtin"]')).toHaveCount(1);

    await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
    await page.getByRole('menuitem', { name: /^Appearance/ }).click();
    await page.locator('input[name="options-duration-mark"][value="svg"]').check();
    await page.locator('input[data-duration-svg]').setInputFiles({ name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(EVIL) });
    await expect(page.locator('[data-options-duration-mark] .sample [data-duration-mark="svg"]')).toBeVisible();
    await page.keyboard.press('Escape');

    const mark = span.locator('[data-duration-mark="svg"]');
    await expect(mark).toBeVisible();
    expect(await mark.evaluate((el) => ({ tag: el.localName, mask: getComputedStyle(el).maskImage }))).toEqual({
      tag: 'span',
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
    await expectAccessible(page, 'the week with a mark of one\'s own');
    expect(outside).toEqual([]);
    // a refusal of the policy (a picture from `data:`, a style attribute) would stand here
    expect(problems).toEqual([]);
  } finally {
    if (existsSync(file)) removeFile(file);
  }
});
