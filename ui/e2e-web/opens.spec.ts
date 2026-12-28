// The single-file page of the web variant, opened from disk in Chrome: it starts, makes no request, breaks no rule of its
// own policy, and with a folder chosen it shows the tasks of the vault. The folder is a fake one (the real picker needs a
// person); its files are the fixture vault of the hub's tests.

import { readFileSync } from 'node:fs';
import { expect, isMachineFault, test } from './load-guard';
import { closeFloat, fakePicker, pageUrl, vaultFiles, violations, watchPage } from './page';

test('the file opens from disk, starts its engine and asks for a folder, without a request', async ({ page }) => {
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  await expect(page.getByRole('heading', { name: /Open a vault|Vault öffnen/ })).toBeVisible();
  // The engine runs in a worker of its own.
  await expect.poll(() => page.workers().length).toBe(1);
  // A real folder cannot be chosen here: the way in must say what it can do, not fail.
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('with a folder chosen the app shows the tasks of the vault, still without a request', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, vaultFiles());
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  // The app takes the place of the way in: a task of the fixture vault is on the page.
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a folder with no area (one level above the vault) is refused with a word, and the vault inside it is named', async ({ page }) => {
  // The slip that left the page empty without a word: the folder that holds the vault was chosen, not the vault.
  const seen = await watchPage(page);
  const nested: Record<string, string> = {};
  for (const [path, text] of Object.entries(vaultFiles())) nested[`my-vault/${path}`] = text;
  await fakePicker(page, nested);
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await expect(page.getByRole('alert')).toContainText('The folder "my-vault" inside it looks like the vault', { timeout: 30_000 });
  // Still the way in: the folder can be chosen again, and the wrong one is not kept in the list of folders used before.
  await expect(page.getByRole('button', { name: /Choose folder|Ordner wählen/ })).toBeVisible();
  await expect(page.getByText('Used before')).toHaveCount(0);
  await expect(page.getByRole('menubar')).toHaveCount(0);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('the watch would see a request: the policy refuses it and says so', async ({ page }) => {
  // A detector that reports nothing proves nothing until it has reported something (the positive test).
  const seen = await watchPage(page);
  await page.goto(pageUrl());
  await expect(page.getByRole('heading', { name: /Open a vault|Vault öffnen/ })).toBeVisible();
  const outcome = await page.evaluate(async () => {
    const results: string[] = [];
    try {
      await fetch('https://example.invalid/data');
      results.push('fetch went out');
    } catch {
      results.push('fetch refused');
    }
    const img = new Image();
    img.src = 'https://example.invalid/pixel.png';
    try {
      new WebSocket('wss://example.invalid/socket');
      results.push('socket opened');
    } catch {
      results.push('socket refused');
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
    return results;
  });
  expect(outcome[0]).toBe('fetch refused');
  const seenByPolicy = (await violations(page)).join('\n');
  expect(seenByPolicy).toContain('connect-src');
  expect(seenByPolicy).toContain('img-src');
  expect(seen.errors.length).toBeGreaterThan(0);
});

test('the search finds a word only the text holds, and the page names the web mode and offers nothing of the machine', async ({ page }) => {
  const seen = await watchPage(page);
  const files = vaultFiles();
  files['cascade.nvim/ROADMAP/tasks/web-search-e2e.md'] =
    '---\ntitle: Web search e2e\nstatus: open\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nIts text holds a quokkabody.\n';
  await fakePicker(page, files);
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole('menuitem', { name: /^(View|Ansicht)(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(List|Liste)$/ }).click();
  await page.getByRole('searchbox').first().fill('QuokkaBody');
  const hit = page.locator('button.hit', { hasText: 'cascade.nvim/web-search-e2e' });
  await expect(hit).toBeVisible({ timeout: 15_000 });
  await expect(hit.locator('mark')).toHaveText('quokkabody');
  // Every text was searched: no note that some were left out.
  await expect(page.locator('section.hits p.note')).toHaveCount(0);

  // The detail of the task shows its file, without the buttons that would start an editor on the machine or take a
  // screenshot from it.
  await hit.click();
  await expect(page.locator('aside.detail .id')).toHaveText('cascade.nvim/web-search-e2e');
  await expect(page.locator('aside.detail')).toContainText('cascade.nvim/ROADMAP/tasks/web-search-e2e.md');
  await expect(page.locator('aside.detail')).not.toContainText('Neovim');
  await expect(page.locator('aside.detail')).not.toContainText(/Attach screenshot|Screenshot anhängen/);
  await closeFloat(page);

  // The menu of the project has no entry that shows the folder in the file explorer, and none that manages the vaults
  // of a hub: in its place one that opens another vault folder, and it is not greyed out.
  await page.getByRole('menuitem', { name: /^(Project|Projekt)$/ }).click();
  await expect(page.getByRole('menuitem', { name: /Manage vaults|Vaults verwalten/ })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: /Open another vault|Anderen Vault öffnen/ })).toBeEnabled();
  await expect(page.getByRole('menuitem', { name: /Show vault folder|Vault-Ordner zeigen/ })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // About names the web mode and the runtime in the browser, no Neovim.
  await page.getByRole('menuitem', { name: /^(Help|Hilfe)$/ }).click();
  await page.getByRole('menuitem', { name: /^(About|Über) \.\.\.$/ }).click();
  const about = page.getByRole('dialog', { name: /^(About|Über) tasks-web$/ });
  await expect(about).toContainText(/web variant|Web-Variante/);
  // The engine is named with the commit it was packed from, and no version that was never given.
  const pin = /^commit\s*=\s*([0-9a-f]{40})/m.exec(readFileSync(new URL('../../engine.lock', import.meta.url), 'utf8'))![1]!;
  await expect(about).toContainText(`${pin.slice(0, 7)}, `);
  await expect(about).not.toContainText(/unknown|unbekannt/);
  await expect(about).not.toContainText('0.0.0');
  await expect(about).toContainText('web+Lua5.4');
  await expect(about).not.toContainText('Neovim');
  // Versions names the same engine beside the commit the page was tested with, and no program behind it.
  await about.getByRole('button', { name: /^(Versions|Versionen) \.\.\.$/ }).click();
  const versions = page.getByRole('dialog', { name: /^(Versions|Versionen)$/ });
  await expect(versions.getByRole('heading', { name: 'tasks-web' })).toBeVisible();
  await expect(versions.locator('[data-group="engine-0"] [data-row="running"] code')).toHaveText(pin.slice(0, 7));
  await expect(versions.locator('[data-group="engine-0"] [data-state="same"]')).toBeVisible();
  await expect(versions).not.toContainText('Neovim');
  await expect(versions).not.toContainText('testing.nvim');
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a file changed in the folder shows when the window gets the focus back', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, vaultFiles());
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });

  const path = 'cascade.nvim/ROADMAP/tasks/eta.md';
  await page.evaluate(
    ([file]) => {
      const w = window as unknown as { __setFile: (p: string, t: string) => void };
      // An editor saved the file with another title.
      w.__setFile(file as string, '---\ntitle: Eta was edited\nstatus: open\nprio: 2\n---\n\nBody.\n');
      window.dispatchEvent(new Event('focus'));
    },
    [path],
  );
  await expect(page.getByText('Eta was edited').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Eta tests')).toHaveCount(0);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('"Open another vault" leads back to the choice of a folder, without the view of the folder that was left', async ({ page }) => {
  const seen = await watchPage(page);
  await fakePicker(page, vaultFiles());
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });

  await page.getByRole('menuitem', { name: /^(Project|Projekt)$/ }).click();
  await page.getByRole('menuitem', { name: /Open another vault|Anderen Vault öffnen/ }).click();
  // The way in again; the address names no view or task of the folder that was left (the history put them there).
  await expect(page.getByRole('heading', { name: /Open a vault|Vault öffnen/ })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole('button', { name: /Choose folder|Ordner wählen/ })).toBeVisible();
  expect(new URL(page.url()).hash).toBe('');
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
