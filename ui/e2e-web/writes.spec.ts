// Writing in the single-file page, opened from disk in Chrome: a task is made, a field is set, the task is finished, and
// when another program changed a file meanwhile, nothing is overwritten. The folder is a fake one that the test also
// reads (the files on the fake disk are what the person's git would see).

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { closeFloat, disk, editOnDisk, fakePicker, pageUrl, vaultFiles, violations, watchPage } from './page';

async function openVault(page: Page, files: Record<string, string> = vaultFiles()): Promise<void> {
  await fakePicker(page, files);
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
}

async function showList(page: Page): Promise<void> {
  // The task just made opens in its float over the list: it is closed first.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^(View|Ansicht)(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: /^(List|Liste)$/ }).click();
  await expect(page.locator('button.row').first()).toBeVisible();
}

/** The dialog of the capture, opened with its key (the menu may hold the focus: pressed again until it is there). */
async function capture(page: Page, title: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name: /^(New task|Neuer Task)$/ });
  await expect(async () => {
    if (!(await dialog.isVisible())) await page.keyboard.press('c');
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await dialog.getByLabel(/Title|Titel/).fill(title);
  await dialog.locator('select').first().selectOption('lib.nvim');
  await dialog.getByRole('button', { name: /^(Create|Anlegen)$/ }).click();
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
}

test('a task is made, a field is set and the task is finished: the files on the disk are written', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page);
  const before = await disk(page);

  // 1. made
  await capture(page, 'Web write e2e');
  const made = await disk(page);
  const file = 'lib.nvim/ROADMAP/tasks/web-write-e2e.md';
  expect(made[file]).toMatch(/^---\ntitle: Web write e2e\n/);
  expect(Object.keys(made).filter((p) => made[p] !== before[p]).sort()).toEqual(['lib.nvim/ROADMAP/TASKS.md', file]);
  expect(made['lib.nvim/ROADMAP/TASKS.md']).toContain('web-write-e2e');

  // 2. a field set in the detail
  await showList(page);
  await page.locator('button.row', { hasText: 'lib.nvim/web-write-e2e' }).first().click();
  const detail = page.locator('aside.detail');
  await expect(detail.locator('.id')).toHaveText('lib.nvim/web-write-e2e');
  await detail.getByLabel(/Effort|Aufwand/).selectOption('M');
  await expect.poll(async () => (await disk(page))[file]).toMatch(/\neffort: M\n/);
  // nothing else changed for that
  const set = await disk(page);
  expect(Object.keys(set).filter((p) => set[p] !== made[p]).sort()).toEqual(['lib.nvim/ROADMAP/TASKS.md', file]);

  // 3. finished: the file moves into the Backlog
  await detail.getByRole('button', { name: /^(Done|Erledigt)$/ }).click();
  const done = page.getByRole('dialog', { name: /Finish this task\?|Diesen Task erledigen\?/ });
  await expect(done).toBeVisible();
  await done.getByRole('button', { name: /^(Finish|Erledigen)$/ }).click();
  await expect(done).toHaveCount(0, { timeout: 30_000 });
  // The page closes the dialog when the engine has answered; the files go back into the folder after that, in no
  // fixed order: wait until the task left ROADMAP and the Backlog names it.
  await expect
    .poll(
      async () => {
        const now = await disk(page);
        return now[file] === undefined && (now['lib.nvim/Backlog/README.md'] ?? '').includes('web-write-e2e');
      },
      { timeout: 15_000 },
    )
    .toBe(true);
  const finished = await disk(page);
  expect(finished[file]).toBeUndefined();
  const moved = Object.keys(finished).filter((p) => p.startsWith('lib.nvim/Backlog/') && p.endsWith('_web-write-e2e.md'));
  expect(moved).toHaveLength(1);
  expect(finished[moved[0] as string]).toMatch(/\nstatus: done\n/);
  expect(finished[moved[0] as string]).toMatch(/\neffort: M\n/);
  expect(finished['lib.nvim/Backlog/README.md']).toContain('web-write-e2e');
  // the rest of the vault is exactly as it was
  for (const path of Object.keys(before)) {
    if (path === 'lib.nvim/Backlog/README.md' || path === 'lib.nvim/ROADMAP/TASKS.md') continue;
    expect(finished[path], path).toBe(before[path]);
  }
  await expect(page.locator('button.row', { hasText: 'lib.nvim/web-write-e2e' })).toHaveCount(0);

  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('a file that another program changed meanwhile is not overwritten: the page says so, shows the disk, and a second try works', async ({ page }) => {
  const seen = await watchPage(page);
  await openVault(page);
  await showList(page);
  const file = 'lib.nvim/ROADMAP/tasks/beta.md';
  const original = (await disk(page))[file] as string;

  // An editor saves beta with another title; the page has not looked at the folder since (no focus, no timer).
  const foreign = original.replace('title: Beta waits for alpha', 'title: Beta edited elsewhere');
  await editOnDisk(page, file, foreign);

  await page.locator('button.row', { hasText: 'lib.nvim/beta' }).first().click();
  const detail = page.locator('aside.detail');
  await expect(detail.locator('.id')).toHaveText('lib.nvim/beta');
  await detail.getByLabel(/Effort|Aufwand/).selectOption('L');

  // The page tells it, and what is on the disk is what the editor wrote.
  await expect(page.getByRole('alert').getByText(/changed meanwhile|inzwischen geändert/)).toBeVisible({ timeout: 30_000 });
  expect((await disk(page))[file]).toBe(foreign);
  // The list was read again: the editor's title is on the page.
  await expect(page.getByText('Beta edited elsewhere').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Beta waits for alpha')).toHaveCount(0);

  // Trying again works on the version that is there.
  await expect(detail.locator('.id')).toHaveText('lib.nvim/beta');
  await detail.getByLabel(/Effort|Aufwand/).selectOption('L');
  await expect.poll(async () => (await disk(page))[file]).toMatch(/\neffort: L\n/);
  expect((await disk(page))[file]).toContain('title: Beta edited elsewhere');

  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});

test('closing the page is asked about while a write is under way, and not when none is', async ({ page }) => {
  await watchPage(page);
  await openVault(page);
  await showList(page);
  const file = 'lib.nvim/ROADMAP/tasks/beta.md';
  // what the browser does on leaving: the event goes to the page, and a handler that wants a question cancels it
  const asked = () =>
    page.evaluate(() => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(await asked()).toBe(false);

  await page.evaluate(() => ((window as unknown as { __slowClose: number }).__slowClose = 1500));
  await page.locator('button.row', { hasText: 'lib.nvim/beta' }).first().click();
  await page.locator('aside.detail').getByLabel(/Effort|Aufwand/).selectOption('L');
  await expect.poll(asked, { timeout: 10_000 }).toBe(true);

  await page.evaluate(() => ((window as unknown as { __slowClose: number }).__slowClose = 0));
  await expect.poll(async () => (await disk(page))[file], { timeout: 30_000 }).toMatch(/\neffort: L\n/);
  await expect.poll(asked, { timeout: 10_000 }).toBe(false);
});

test('a task whose file was deleted meanwhile is not written back: nothing is created, the page drops the task', async ({ page }) => {
  await watchPage(page);
  await openVault(page);
  await showList(page);
  const file = 'lib.nvim/ROADMAP/tasks/beta.md';
  const before = await disk(page);
  await page.evaluate((path) => (window as unknown as { __disk: { remove(p: string): void } }).__disk.remove(path), file);

  await page.locator('button.row', { hasText: 'lib.nvim/beta' }).first().click();
  await page.locator('aside.detail').getByLabel(/Effort|Aufwand/).selectOption('L');
  await expect(page.getByRole('alert').getByText(/changed meanwhile|inzwischen geändert/)).toBeVisible({ timeout: 30_000 });
  const after = await disk(page);
  expect(after[file]).toBeUndefined();
  expect(Object.keys(after).sort()).toEqual(Object.keys(before).filter((p) => p !== file).sort());
  await expect(page.locator('button.row', { hasText: 'lib.nvim/beta' })).toHaveCount(0, { timeout: 30_000 });
});

test('contacts: read in the list, made through the form into a file on the disk, and taken back with Undo', async ({ page }) => {
  const seen = await watchPage(page);
  const files = {
    ...vaultFiles(),
    'lib.nvim/CONTACTS/web-rick.md': '---\nname: "Web Rick"\norg: "Web GmbH"\nemails: [web.rick@example.org]\ntags: [web]\n---\n\nA person of the web test.\n',
  };
  await openVault(page, files);
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Contacts' }).click();
  const rick = page.locator('[data-contact="lib.nvim/web-rick"]');
  await expect(rick).toBeVisible();
  await expect(rick).toContainText('Web GmbH');

  // made through the form: a file on the disk, the way back (Undo) removes it again
  await page.getByRole('button', { name: 'New contact', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'New contact' });
  await form.locator('[data-contact-area]').selectOption('lib.nvim');
  await form.locator('[data-contact-name]').fill('Web Made');
  await form.locator('[data-contact-emails]').fill('web.made@example.org');
  await expect(form.getByRole('status')).toContainText('lib.nvim/web-made');
  await form.locator('[data-contact-save]').click();
  await expect(form).toBeHidden();
  await expect.poll(async () => (await disk(page))['lib.nvim/CONTACTS/web-made.md'] ?? '').toContain('web.made@example.org');
  await expect(page.locator('[data-contact="lib.nvim/web-made"]')).toBeVisible();
  expect((await page.locator('[role="status"], [role="alert"]').allTextContents()).join(' | ')).not.toContain('example.org');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await disk(page))['lib.nvim/CONTACTS/web-made.md']).toBeUndefined();
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});

test('a claim in a folder without git is taken and given back in .claims of the folder', async ({ page }) => {
  const seen = await watchPage(page);
  await page.addInitScript(() => localStorage.setItem('tasks-desktop.claim-name', 'web-claimer@pc'));
  await openVault(page);
  await capture(page, 'Web claim e2e');
  const detail = page.locator('aside.detail');
  await expect(detail.locator('.id')).toHaveText('lib.nvim/web-claim-e2e');
  await expect(detail.getByTestId('claims-note')).toHaveCount(0);
  const file = '.claims/lib.nvim/web-claim-e2e.json';
  await detail.getByTestId('detail-claim-toggle').click();
  await expect.poll(async () => (await disk(page))[file]).toContain('"by": "web-claimer@pc"');
  await expect(detail.getByTestId('detail-claim')).toBeVisible();
  // the own claim does not lock the person out of the own task
  await detail.getByLabel(/Title|Titel/).fill('Web claim changed');
  await detail.getByLabel(/Title|Titel/).press('Enter');
  await expect.poll(async () => (await disk(page))['lib.nvim/ROADMAP/tasks/web-claim-e2e.md']).toContain('title: Web claim changed');
  await detail.getByTestId('detail-claim-toggle').click();
  await expect.poll(async () => (await disk(page))[file]).toBeUndefined();
  await expect(detail.getByTestId('detail-claim')).toHaveCount(0);
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});

test('a git clone shows the claims of its git folder and says that they are read only here', async ({ page }) => {
  const seen = await watchPage(page);
  await page.addInitScript(() => localStorage.setItem('tasks-desktop.claim-name', 'web-claimer@pc'));
  const claim = '{ "by": "cdx:somebody", "since": "2020-01-01T00:00:00Z", "until": "2099-01-01T00:00:00Z" }\n';
  const git = { '.git/HEAD': 'ref: refs/heads/main\n', '.git/.claims/cascade.nvim/iota.json': claim };
  await openVault(page, { ...vaultFiles(), ...git });
  await showList(page);
  await page.getByText('Iota waits across areas').first().click();
  const detail = page.locator('aside.detail');
  await expect(detail.locator('.id')).toHaveText('cascade.nvim/iota');
  await expect(detail.getByTestId('detail-claim')).toContainText('cdx:somebody');
  await expect(detail.getByTestId('claims-note')).toBeVisible();
  await expect(detail.getByTestId('detail-claim-toggle')).toHaveCount(0);
  const files = await disk(page);
  expect(Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith('.')))).toEqual(git);
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
  expect(seen.requests).toEqual([]);
});
