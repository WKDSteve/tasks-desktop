// The minutes of a meeting in the web variant (the single-file page on a folder, no hub): a typed line is written into
// the file at once, and an entry kept as a draft (`tasks-desktop.minutes-drafts`) outlives the reloads of the page, is
// shown, and is written with its time under `## Protokoll` of the vault it was typed in, never into the meeting of the
// same id in another vault.
//
// A typed line does not become a draft here: the engine runs in the page, so a write always gets an answer (a line the
// engine refuses is told and stays in the field). The draft is left in the browser's storage as an older page left it
// (before the page kept it per vault); the page hands such keys to the first vault it opens. Chrome only: Firefox and
// WebKit open the folder for reading only (no File System Access API), and the minutes write nothing there.

import { expect, test, type Locator, type Page } from '@playwright/test';
import { closeFloat, disk, fakeFolders, pageUrl, pickNext, vaultFiles, violations, watchPage } from './page';

test.use({ locale: 'en-US' });

const A = 'tasks-vault';
const B = 'tricentis-vault';
const ID = 'lib.nvim/minutes-w001';
const FILE = 'lib.nvim/MEETINGS/minutes-w001.md';

/** Today on the wall of this machine, `YYYY-MM-DD`. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const meeting = (): string =>
  ['---', 'title: Minutes w001', 'status: planned', `date: ${today()}`, 'time: "09:30"', 'duration: 3h', '---', '', 'A meeting of one browser test.', ''].join('\n');

/** The meeting of the day view, opened on its page (the page's clock stands inside it: the tab "In the meeting"). */
async function openMeeting(page: Page): Promise<Locator> {
  await closeFloat(page);
  await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
  await page.getByRole('menuitemradio', { name: 'Calendar' }).or(page.getByRole('menuitem', { name: 'Calendar' })).first().click();
  await page.locator('select').filter({ has: page.locator('option[value="day"]') }).first().selectOption('day');
  await page.locator(`[data-timegrid="day"] .block[data-meeting="${ID}"] .open`).click();
  const meetingPage = page.getByRole('dialog', { name: /Minutes w001/ });
  await expect(meetingPage.getByRole('tab', { name: 'In the meeting' })).toHaveAttribute('aria-selected', 'true');
  return meetingPage;
}

async function closeMeeting(meetingPage: Locator): Promise<void> {
  await meetingPage.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(meetingPage).toHaveCount(0);
}

test('a draft of the minutes outlives the reloads, is written with its time into its own vault, never into the other one', async ({ page }) => {
  const seen = await watchPage(page);
  await page.clock.install({ time: new Date(`${today()}T10:00:00`) });
  // Both vaults hold a meeting of the same id; the draft is in the storage once, before the first load.
  const files = { ...vaultFiles(), [FILE]: meeting() };
  await fakeFolders(page, { [A]: files, [B]: { ...files } }, A);
  await page.addInitScript(
    ({ id }) => {
      if (localStorage.getItem('__minutes-seeded') !== null) return;
      localStorage.setItem('__minutes-seeded', '1');
      localStorage.setItem('tasks-desktop.minutes-drafts', JSON.stringify({ [id]: [{ kind: 'text', text: 'Entwurf w001', at: '09:45' }] }));
    },
    { id: ID },
  );

  // A is opened first: the draft is A's from now on. Nothing is written before its meeting is open.
  await page.goto(pageUrl());
  await page.getByRole('button', { name: 'Choose folder ...' }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  expect((await disk(page))[FILE]).not.toContain('Entwurf w001');

  // B (a reload of the page): its meeting of the same id shows no draft and gets none; a typed line is written there.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Open another vault ...' }).click();
  await pickNext(page, B);
  await page.getByRole('button', { name: 'Choose folder ...' }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  let meetingPage = await openMeeting(page);
  const field = () => meetingPage.getByPlaceholder('Write a line, Enter adds it');
  await field().fill('Zeile in B w001');
  await field().press('Enter');
  await expect(meetingPage.locator('.lines')).toContainText('Zeile in B w001', { timeout: 15_000 });
  await expect(meetingPage.locator('.drafts')).toHaveCount(0);
  await expect(meetingPage.locator('.lines')).not.toContainText('Entwurf w001');
  await closeMeeting(meetingPage);

  // Back in A (another reload): the draft is there, goes out with the time it was typed at, and is gone from the storage.
  await closeFloat(page);
  await page.getByRole('menuitem', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitemradio', { name: A, exact: true }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
  meetingPage = await openMeeting(page);
  await expect.poll(async () => (await disk(page))[FILE], { timeout: 15_000 }).toMatch(/## Protokoll\r?\n(?:.*\r?\n)*?- 09:45 Entwurf w001/);
  await expect(meetingPage.locator('.drafts')).toHaveCount(0);
  await expect(meetingPage.locator('.lines')).toContainText('Entwurf w001');
  // A line typed now follows it in the same section, with the page's time.
  await field().fill('Zweite Zeile w001');
  await field().press('Enter');
  await expect.poll(async () => (await disk(page))[FILE], { timeout: 15_000 }).toMatch(/- 09:45 Entwurf w001\r?\n- 10:\d\d Zweite Zeile w001/);
  expect((await disk(page))[FILE]).not.toContain('Zeile in B w001');
  const left = await page.evaluate(() => Object.entries(localStorage).filter(([k, v]) => k.startsWith('tasks-desktop.minutes-drafts') && v.includes('Entwurf w001')));
  expect(left).toEqual([]);
  await closeMeeting(meetingPage);

  expect(seen.errors).toEqual([]);
  expect(seen.requests).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
