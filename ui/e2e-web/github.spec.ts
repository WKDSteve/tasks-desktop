// "GitHub" on the start page of the single-file page: nothing is asked before a token is typed, a repository is then shown
// read only, and the token is stored nowhere. GitHub is answered here (web/fake-github.mjs); no test reaches the network.

import { AxeBuilder } from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './load-guard';
import { closeFloat, pageUrl, spyOnIndexedDb, idbWrites, vaultFiles, violations, watchPage } from './page';
import { goTo } from '../e2e/menu';
import { fakeGithub } from '../web/fake-github.mjs';

const TOKEN = 'made-up-token';

async function answerGithub(page: Page, files: Record<string, string>): Promise<string[]> {
  const { calls, answer } = fakeGithub(files, { token: TOKEN });
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('https://api.github.com/**', async (route) => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const { status, json } = answer(request.url(), request.postData() ?? undefined, request.headers()['authorization']);
    return route.fulfill({ status, json, headers });
  });
  return calls;
}

const button = (page: Page) => page.getByRole('button', { name: 'GitHub …' });
const picker = (page: Page) => page.getByRole('dialog', { name: /Repository (on|auf) GitHub/ });

async function typeToken(page: Page, token: string): Promise<void> {
  await picker(page).locator('input[type="password"]').fill(token);
  await picker(page).locator('input[type="password"]').press('Enter');
}

test('a repository is read after the click and the token, shown read only, and the token is stored nowhere', async ({ page }) => {
  const seen = await watchPage(page);
  await spyOnIndexedDb(page);
  const calls = await answerGithub(page, vaultFiles());
  await page.goto(pageUrl());
  await expect(button(page)).toBeVisible();
  await button(page).click();
  await expect(picker(page).locator('input[type="password"]')).toBeVisible();
  // The dialog is open and asks for the token: still nothing went out.
  expect(seen.requests).toEqual([]);
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  await typeToken(page, TOKEN);
  await picker(page).getByRole('button', { name: /me\/vault/ }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  expect(calls[0]).toMatch(/^\/user/);
  expect(seen.requests.every((r) => / https:\/\/api\.github\.com\//.test(r))).toBe(true);

  // Read only, and the reason names GitHub, not the browser.
  await expect(page.locator('footer [data-status="readonly"]')).toBeVisible();
  await closeFloat(page);
  await goTo(page, 'List');
  await page.locator('main').focus();
  await page.keyboard.press('c');
  await expect(page.getByRole('alert').filter({ hasText: 'shows a repository on GitHub, read only' })).toBeVisible({ timeout: 15_000 });

  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, location.href, document.documentElement.outerHTML]));
  expect(kept).not.toContain(TOKEN);
  expect(JSON.stringify(await idbWrites(page))).not.toContain(TOKEN);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(await violations(page)).toEqual([]);

  // Gone with the page: after a reload the start page asks anew, and nothing went out by itself.
  const before = seen.requests.length;
  await page.reload();
  await expect(button(page)).toBeVisible();
  await expect(page.getByText(/Used before|Zuletzt genutzt/)).toHaveCount(0);
  expect(seen.requests.length).toBe(before);
});

test('a wrong token is said and can be typed again, and a repository that is no vault is not opened', async ({ page }) => {
  await answerGithub(page, { 'README.md': '# not a vault' });
  await page.goto(pageUrl());
  await button(page).click();
  await typeToken(page, 'wrong');
  await expect(picker(page).getByRole('alert').or(picker(page).getByText(/not accept|nicht an/)).first()).toBeVisible();
  await typeToken(page, TOKEN);
  await picker(page).getByRole('button', { name: /me\/vault/ }).click();
  await expect(picker(page).getByRole('alert')).toContainText(/no vault in it|kein Vault/);
  await expect(page.getByRole('menubar')).toHaveCount(0);
});
