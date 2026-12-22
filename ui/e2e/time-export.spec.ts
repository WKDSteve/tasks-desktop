import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { removeTree, tempDir } from '../web/tmp.mjs';

// "Write as ICS file" of Worktime against the real hub and the real engine: the button opens the dialog, a wrong folder
// is refused and nothing is written, a good one gets the file with times only, the titles go in when the person says so,
// and the target can be forgotten while the file stays. The case number and the title are invented.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;
const TITLE = 'SAP 300877 export';

/** A day of its own, ten days ahead: the other specs write into the day file of today. */
const day = (): string => {
  const d = new Date();
  d.setDate(d.getDate() + 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const dayFile = (): string => join(state().vault, 'lib.nvim', 'TIME', `${day()}.md`);
let out = '';

test.beforeEach(() => {
  out = tempDir('e2e-time-export');
  mkdirSync(dirname(dayFile()), { recursive: true });
  writeFileSync(dayFile(), ['---', `date: ${day()}`, 'tz: Europe/Berlin', '---', '', `- 09:00-10:15 work: ${TITLE} #sap-300877`, ''].join('\n'));
});

test.afterEach(async ({ request }) => {
  const forgotten = await request.post('/api/tasks/time_export', { data: { remove: true }, headers: { authorization: `Bearer ${state().token}` } });
  await request.post('/api/tasks/time_feed', { data: { off: true }, headers: { authorization: `Bearer ${state().token}` } });
  if (existsSync(dayFile())) removeFile(dayFile());
  removeTree(out);
  expect(forgotten.ok()).toBe(true);
});

async function open(page: Page, start = (): Promise<void> => page.locator('[data-worktime-export]').click()): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=worktime');
  await start();
  return problems;
}

test('worktime: the entries as a calendar file, busy first, titles on request, and the target forgotten', async ({ page }) => {
  const problems = await open(page);
  const dialog = page.getByRole('dialog', { name: 'Calendar file' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-time-export-state]')).toContainText('No file is set yet', { timeout: WRITE_BUDGET });
  await expect(dialog.locator('form [data-time-window-titles="busy"]')).toBeChecked();
  await expect(dialog.locator('[data-time-export-auto]')).not.toBeChecked();
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the dialog of the calendar file, ${colorScheme}`);
  }

  // no whole path: said at the field, before the hub is asked
  await dialog.locator('[data-time-export-field="folder"]').fill('calendar');
  await dialog.locator('[data-time-export-write]').click();
  await expect(dialog.locator('[data-time-export-field="folder"]')).toBeFocused();
  await expect(dialog.locator('[data-time-export-problem]')).toBeVisible();

  // times only
  const file = join(out, 'worktime.ics');
  await dialog.locator('[data-time-export-field="folder"]').fill(out);
  await dialog.locator('[data-time-export-write]').click();
  await expect(dialog.locator('[data-time-export-written]')).toBeVisible({ timeout: WRITE_BUDGET });
  const busy = readFileSync(file, 'utf8');
  expect(busy).toMatch(/^BEGIN:VCALENDAR\r\n/);
  expect(busy).toContain(day().replaceAll('-', ''));
  expect(busy).not.toContain('300877');

  // the titles, because the person says so; nothing but the file is left in the folder
  await dialog.locator('form [data-time-window-titles="full"]').check();
  await dialog.locator('[data-time-export-write]').click();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain(TITLE);
  expect(readdirSync(out)).toEqual(['worktime.ics']);

  // the target is kept over a reload, and forgotten on request; the file stays
  await expect(dialog.locator('[data-time-export-write]')).toBeEnabled();
  await page.reload();
  await page.locator('[data-worktime-export]').click();
  await expect(dialog.locator('[data-time-export-field="folder"]')).toHaveValue(out, { timeout: WRITE_BUDGET });
  await expect(dialog.locator('form [data-time-window-titles="full"]')).toBeChecked();
  await dialog.locator('[data-time-export-remove]').click();
  await expect(dialog.locator('[data-time-export-state]')).toContainText('No file is set yet', { timeout: WRITE_BUDGET });
  expect(existsSync(file)).toBe(true);

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('worktime: the address on this PC gives a calendar program the entries, and nothing once it is renewed or off', async ({ page, request }) => {
  const problems = await open(page);
  const feed = page.getByRole('region', { name: 'As an address on this PC' });
  await expect(feed.locator('[data-time-feed-state]')).toContainText('The address is off', { timeout: WRITE_BUDGET });
  await feed.locator('[data-time-feed-on]').click();
  const field = feed.locator('[data-time-feed-address="here"]');
  await expect(field).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/feed\/[0-9a-f]{64}\.ics$/, { timeout: WRITE_BUDGET });
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the calendar address, ${colorScheme}`);
  }

  // the stub of a calendar program: a plain request without a session
  const address = await field.inputValue();
  let busy = '';
  await expect
    .poll(
      async () => {
        const reply = await request.get(address).catch(() => null);
        busy = reply?.ok() ? await reply.text() : '';
        return busy;
      },
      { timeout: WRITE_BUDGET },
    )
    .toMatch(/^BEGIN:VCALENDAR\r\n/);
  expect(busy).toContain(day().replaceAll('-', ''));
  expect(busy).not.toContain('300877');

  await feed.locator('[data-time-feed-renew]').click();
  await expect(field).not.toHaveValue(address, { timeout: WRITE_BUDGET });
  const renewed = await field.inputValue();
  await expect.poll(async () => (await request.get(renewed).catch(() => null))?.status(), { timeout: WRITE_BUDGET }).toBe(200);
  expect((await request.get(address)).status()).toBe(404);

  // opened again: on, asked, and the address only on request
  await page.reload();
  await page.locator('[data-worktime-export]').click();
  await expect(feed.locator('[data-time-feed-state]')).toContainText('Last asked', { timeout: WRITE_BUDGET });
  await expect(field).toHaveCount(0);
  await feed.locator('[data-time-feed-show]').click();
  await expect(field).toHaveValue(renewed, { timeout: WRITE_BUDGET });

  await feed.locator('[data-time-feed-off]').click();
  await expect(feed.locator('[data-time-feed-state]')).toContainText('The address is off', { timeout: WRITE_BUDGET });
  await expect.poll(() => request.get(renewed).then(() => 'answers', () => 'gone'), { timeout: WRITE_BUDGET }).toBe('gone');

  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('Options: the calendar address answers in the local network only when an address is chosen and confirmed', async ({ page }) => {
  // Everything is the real hub but its addresses and the word that opens one: no test listens in the network of this machine.
  const orders: unknown[] = [];
  let at: string | null = null;
  let elsewhere = false;
  await page.route('**/api/tasks/time_feed', async (route) => {
    const order = route.request().postDataJSON() as Record<string, unknown> | null;
    if (order !== null) orders.push(order);
    const isNet = order !== null && 'net' in order;
    if (isNet) [at, elsewhere] = [order['net'] as string | null, false];
    const reply = await route.fetch(isNet ? { postData: JSON.stringify({ address: true }) } : {}).catch(() => null);
    if (reply === null) return;
    const doc = (await reply.json()) as Record<string, unknown>;
    doc['net'] = { at, choices: [{ address: '192.168.1.5', name: 'WLAN' }], error: elsewhere ? 'not chosen here' : null, elsewhere, listening: at !== null && !elsewhere };
    if (at !== null && typeof doc['address'] === 'string') doc['net_address'] = doc['address'].replace('127.0.0.1', at);
    await route.fulfill({ response: reply, json: doc }).catch(() => undefined);
  });
  const problems = await open(page, async () => {
    await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Calendar address ...' }).click();
  });
  const dialog = page.getByRole('dialog', { name: 'Calendar address' });
  await expect(dialog.locator('[data-time-feed-state]')).toContainText('The address is off', { timeout: WRITE_BUDGET });
  await expect(dialog).toContainText('Switch the address on first');
  await dialog.locator('[data-time-feed-on]').click();
  const here = dialog.getByRole('radio', { name: 'Only on this PC' });
  await expect(here).toBeChecked({ timeout: WRITE_BUDGET });
  await expect(dialog.locator('[data-time-feed-address="net"]')).toHaveCount(0);

  await dialog.getByRole('radio', { name: /192\.168\.1\.5 \(WLAN\)/ }).check();
  expect(orders).toHaveLength(1);
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.locator('[data-time-feed-address="net"]')).toHaveValue(/^http:\/\/192\.168\.1\.5:\d+\/feed\//, { timeout: WRITE_BUDGET });
  expect(orders[1]).toEqual({ net: '192.168.1.5' });
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the calendar address in the network, ${colorScheme}`);
  }

  // the PC is in another network with the same address: said, and opened again with the button alone
  elsewhere = true;
  await dialog.locator('[data-calendar-address-close]').click();
  await expect(dialog).toBeHidden();
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Calendar address ...' }).click();
  await expect(dialog.locator('[data-time-feed-net-elsewhere]')).toContainText('192.168.1.5', { timeout: WRITE_BUDGET });
  await expectAccessible(page, 'the calendar address in another network');
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.locator('[data-time-feed-net-on]')).toBeVisible({ timeout: WRITE_BUDGET });
  await expect(dialog.locator('[data-time-feed-net-elsewhere]')).toHaveCount(0);

  await here.check();
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog.locator('[data-time-feed-address="net"]')).toHaveCount(0, { timeout: WRITE_BUDGET });
  await dialog.locator('[data-calendar-address-close]').click();
  await expect(dialog).toBeHidden();
  expect(await violations(page)).toEqual([]);
  expect(problems).toEqual([]);
});

test('worktime: a folder that is not there is refused in the dialog, in the words of the hub', async ({ page }) => {
  await open(page);
  const dialog = page.getByRole('dialog', { name: 'Calendar file' });
  await expect(dialog.locator('[data-time-export-state]')).toContainText('No file is set yet', { timeout: WRITE_BUDGET });
  await dialog.locator('[data-time-export-field="folder"]').fill(join(out, 'gone'));
  await dialog.locator('[data-time-export-write]').click();
  await expect(dialog.locator('[data-time-export-failed]')).toContainText('folder', { timeout: WRITE_BUDGET });
  await expect(dialog.locator('[data-time-export-written]')).toHaveCount(0);
  expect(readdirSync(out)).toEqual([]);
});
