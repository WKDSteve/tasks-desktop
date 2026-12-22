import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type CDPSession, type Page, type Response } from '@playwright/test';
import { STATE } from '../e2e/global';
import { origin, pairingLink, port, removeFile } from '../e2e/hub';
import {
  assertChromeInFront,
  chromeTab,
  connect,
  disconnect,
  findDevice,
  foreground,
  reverse,
  REAL_HUB_PORT,
  type Phone,
} from './android';

// The hand test of the phone page as a suite on a real Android phone (Chrome over adb): pairing, a restart, create,
// status, conflict, finish, the share target, offline and sending, unpair. The hub is the one of the tests (its own
// vault, its own port, see e2e/hub.ts); the phone reaches it through `adb reverse`. Playwright drives the page over
// Chrome's DevTools socket: input goes to that one page, never to the screen, so no other app of the person gets a tap.
// The page lives under the port of the run, an origin of its own; its data is deleted before and after.

test.describe.configure({ mode: 'serial' });

interface State {
  vault: string;
  config: string;
}

const state = (): State => JSON.parse(readFileSync(STATE, 'utf8')) as State;
const device = findDevice(process.env);
let phone: Phone | null = null;
let page: Page;
let network: CDPSession | null = null;
let touch: CDPSession | null = null;

/** Deletes everything the page of this origin keeps on the phone (key, copy, queue, worker). */
async function clearOrigin(p: Phone): Promise<void> {
  // Through a tab of the suite: Chrome on Android refuses it on the browser session ("Internal error").
  const blank = await p.context.newPage();
  try {
    const cdp = await p.context.newCDPSession(blank);
    await cdp.send('Storage.clearDataForOrigin', {
      origin: origin(),
      storageTypes: 'all',
    });
  } finally {
    await blank.close();
  }
}

/** A new tab of the suite, in English whatever the phone's language is (the texts below are the English ones). */
async function openPage(p: Phone, url: string): Promise<Page> {
  const fresh = await p.context.newPage();
  const cdp = await p.context.newCDPSession(fresh);
  const userAgent = await fresh.evaluate(() => navigator.userAgent);
  await cdp.send('Emulation.setUserAgentOverride', {
    userAgent,
    acceptLanguage: 'en-US',
  });
  await fresh.goto(url);
  // The tab of the suite is the one Chrome shows: a tab behind another one is paused (no frames, so a click waits for
  // ever). Chrome on Android does not always switch at the first ask.
  await expect
    .poll(
      async () => {
        await fresh.bringToFront();
        return fresh.evaluate(() => document.visibilityState);
      },
      { message: 'the tab of the suite is not shown on the phone', timeout: 15_000 },
    )
    .toBe('visible');
  return fresh;
}

/**
 * The PC is out of reach, or back: the reverse port goes (as when the cable or the tunnel goes) and the page is offline
 * (a connection Chrome already holds outlives the reverse port, so that alone does not cut the page off).
 */
async function reachable(on: boolean): Promise<void> {
  reverse(phone!.serial, phone!.hubPort, on);
  // The session stays open: detaching it would end the emulation again.
  network ??= await page.context().newCDPSession(page);
  await network.send('Network.enable');
  await network.send('Network.emulateNetworkConditions', {
    offline: !on,
    latency: 0,
    downloadThroughput: -1,
    uploadThroughput: -1,
  });
}

function taskFile(slug: string): string {
  return join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
}

/**
 * Leaves the field so the on-screen keyboard goes, as a person does before tapping a button under it. While it is up,
 * Chrome shifts the visible part of the page and Playwright's click (in layout coordinates) lands beside the button
 * (on the phone of the suite in two of three runs).
 */
async function keyboardAway(): Promise<void> {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const v = window.visualViewport;
          return !v || (v.offsetTop === 0 && Math.abs(v.height - window.innerHeight) < 1);
        }),
      { message: 'the on-screen keyboard did not go', timeout: 10_000 },
    )
    .toBe(true);
}

async function create(title: string): Promise<void> {
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await page.getByLabel('Title').fill(title);
  await page.getByLabel('Area').selectOption('lib.nvim');
  await page.getByRole('button', { name: 'Create' }).click();
}

test.beforeAll(async () => {
  // The list reporter does not print the reason of a skip: said here, so that a run without a phone is never silently
  // green.
  if ('skip' in device)
    console.warn(`
DEVICE SUITE SKIPPED: ${device.skip}
`);
  test.skip('skip' in device, 'skip' in device ? `device suite skipped: ${device.skip}` : '');
  if (!('serial' in device)) return;
  if (port() === REAL_HUB_PORT)
    throw new Error(`the hub of the tests must not take port ${REAL_HUB_PORT} (the real hub)`);
  phone = await connect(device.serial, port());
  await clearOrigin(phone);
});

test.beforeEach(() => {
  if (phone) assertChromeInFront(phone.serial);
});

test.afterAll(async () => {
  if (!phone) return;
  try {
    // A tab behind another app is paused: closing it or deleting the data would wait forever.
    if (chromeTab(foreground(phone.serial))) {
      for (const p of phone.context.pages()) if (p.url().startsWith(origin())) await p.close();
      await clearOrigin(phone);
    } else {
      console.warn(`
DEVICE SUITE: Chrome is not in front any more, the tabs of ${origin()} stay open on the phone
`);
    }
  } finally {
    await disconnect(phone);
    phone = null;
  }
});

test('pairs through a pairing link', async () => {
  page = await openPage(phone!, pairingLink(state().config).replace('/#pair=', '/m/#pair='));
  await expect(page.getByTestId('connection')).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
  expect(new URL(page.url()).hash).toBe('');
  // the page starts on Today (what to take next); the list is one tap away
  await expect(page.getByRole('region', { name: 'Next' }).getByRole('button').first()).toBeVisible();
  await page.getByRole('button', { name: 'List' }).click();
  await expect(page.getByTestId('task-list').locator('[data-id]').first()).toBeVisible();
});

test('signs in by itself after a restart, without pairing again', async () => {
  await page.close();
  network = null;
  touch = null;
  page = await openPage(phone!, `${origin()}/m/`);
  await expect(page.getByTestId('connection')).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
  await expect(page.getByRole('heading', { name: 'Connect to the PC' })).toHaveCount(0);
});

test('creates a task and sets its status', async () => {
  await create('Device capture d001');
  await expect(page.getByTestId('notice')).toHaveText('Created: “Device capture d001”');
  expect(existsSync(taskFile('device-capture-d001'))).toBe(true);
  await page.getByRole('button', { name: 'List' }).click();
  await page.locator('[data-id="lib.nvim/device-capture-d001"]').click();
  await expect(page.getByTestId('task-body')).toBeVisible();
  await page.getByLabel('Status').selectOption('doing');
  await page.getByRole('button', { name: 'Set status' }).click();
  await expect.poll(() => readFileSync(taskFile('device-capture-d001'), 'utf8')).toMatch(/^status: doing$/m);
});

test('a change on the PC is a conflict, nothing is overwritten', async () => {
  await page.getByRole('button', { name: 'List' }).click();
  await page.locator('[data-id="lib.nvim/device-capture-d001"]').click();
  await expect(page.getByTestId('task-body')).toBeVisible();
  const file = taskFile('device-capture-d001');
  const changed = `${readFileSync(file, 'utf8')}\nChanged on the PC d001.\n`;
  writeFileSync(file, changed);
  await page.getByLabel('Status').selectOption('blocked');
  await page.getByRole('button', { name: 'Set status' }).click();
  await page.getByRole('button', { name: /Waiting/ }).click();
  await expect(page.getByTestId('queue').locator('li')).toHaveAttribute('data-state', 'conflict');
  expect(readFileSync(file, 'utf8')).toBe(changed);
  await page.getByRole('button', { name: 'Drop' }).click();
  await expect(page.getByTestId('queue').locator('li')).toHaveCount(0);
});

test('finishes a task after the preview and goes back to the list', async () => {
  await create('Device finish d002');
  await expect(page.getByTestId('notice')).toHaveText('Created: “Device finish d002”');
  await page.getByRole('button', { name: 'List' }).click();
  await page.locator('[data-id="lib.nvim/device-finish-d002"]').click();
  await page.getByRole('button', { name: 'Finish …' }).click();
  await expect(page.getByTestId('done-preview')).toBeVisible();
  await page.getByRole('button', { name: 'Yes, finish' }).click();
  await expect(page.getByTestId('notice')).toHaveText('Done: “Device finish d002”');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('[data-id="lib.nvim/device-finish-d002"]')).toHaveCount(0);
  const finished = readdirSync(join(state().vault, 'lib.nvim'), {
    recursive: true,
    encoding: 'utf8',
  }).filter((f) => f.endsWith('device-finish-d002.md'));
  expect(finished).toHaveLength(1);
  expect(readFileSync(join(state().vault, 'lib.nvim', finished[0]!), 'utf8')).toMatch(/^status: done$/m);
});

test('a shared link fills the form and creates nothing', async () => {
  // What Chrome opens for a share to the installed app: the share_target of the manifest (GET, these names).
  const query = new URLSearchParams({
    share_title: 'Device share d003',
    share_url: 'https://example.org/d003',
  });
  await page.goto(`${origin()}/m/?${query}`);
  await expect(page.getByTestId('from-share')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Title')).toHaveValue('Device share d003');
  await expect(page.getByLabel(/context/i)).toHaveValue(/https:\/\/example\.org\/d003/);
  expect(existsSync(taskFile('device-share-d003'))).toBe(false);
});

test('the page Lernen: the next step of a path is ticked learned on the way, the file of the PC shows it', async () => {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths', 'device-learn-d001.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      '---',
      'title: Device learn d001',
      'status: doing',
      'created: 2026-11-20',
      'updated: 2026-11-20',
      '---',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Stage {#s}',
      '  - [x] First d001 {#first}',
      '  - [ ] Second d001 {#second}',
      '',
    ].join('\n'),
  );
  try {
    await page.getByRole('button', { name: 'Learn', exact: true }).click();
    await expect(page.getByRole('region', { name: 'My learning' }).getByRole('group', { name: 'Period' })).toBeVisible();
    const step = page.locator('li[data-step="lib.nvim/device-learn-d001"]');
    await expect(step).toContainText('Second d001');
    await step.getByRole('button', { name: 'Learned: Second d001' }).click();
    await expect.poll(() => readFileSync(file, 'utf8')).toMatch(/- \[x\] Second d001/);
  } finally {
    rmSync(file, { force: true });
  }
});

test('an exercise point: its task as a sheet, its result typed without a zoom and written by the engine', async () => {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths', 'device-exercise-d001.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      '---',
      'title: Device exercise d001',
      'status: doing',
      '---',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Stage d001 {#s}',
      '  - [ ] Üben: Ordner d001 {#ls}',
      '    > **Aufgabe:** Zeige den Ordner mit `ls -l` an.',
      '    > **Fertig, wenn:** Du nennst die Spalten.',
      '    > **Nachweis:** Die Ausgabe von `ls -lh`.',
      '    > **Ergebnis:**',
      '',
    ].join('\n'),
  );
  try {
    await page.getByRole('button', { name: 'Learn', exact: true }).click();
    await page.getByTestId('learn-all-paths').click();
    await page.getByTestId('paths').getByRole('button', { name: /Device exercise d001/ }).click();
    const point = page.locator('li[data-point="ls"]');
    await point.getByRole('button', { name: 'Task', exact: true }).click();
    const sheet = page.getByTestId('exercise');
    await expect(sheet.locator('[data-part="aufgabe"] code')).toHaveText('ls -l');
    // The sheet fits the screen of the phone, and its field has a font of 16 px or more: Chrome does not zoom in.
    const box = await sheet.boundingBox();
    const width = await page.evaluate(() => window.innerWidth);
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    const field = sheet.getByTestId('exercise-result');
    expect(parseFloat(await field.evaluate((el) => getComputedStyle(el).fontSize))).toBeGreaterThanOrEqual(16);
    await field.fill('total 0 d001');
    await keyboardAway();
    await sheet.getByRole('button', { name: 'Save with the result as learned' }).click();
    await expect(point).toHaveAttribute('data-state', 'learned');
    await expect.poll(() => readFileSync(file, 'utf8')).toContain('> **Ergebnis:** total 0 d001');
    expect(readFileSync(file, 'utf8')).toMatch(/- \[x\] Üben: Ordner d001/);
  } finally {
    rmSync(file, { force: true });
  }
});

/** A learning path of the vault of the run, with what it builds on (`requires`). */
function writePath(area: string, slug: string, title: string, requires: string[] = []): string {
  const file = join(state().vault, area, 'ROADMAP', 'paths', `${slug}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      '---',
      `title: ${title}`,
      'status: doing',
      ...(requires.length ? [`requires: [${requires.join(', ')}]`] : []),
      '---',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Stage {#s}',
      `  - [ ] Point of ${title} {#p}`,
      '',
    ].join('\n'),
  );
  return file;
}

/** A tap of a finger at a point of the page (CDP touch events, as Chrome on the phone gets them from the screen). */
async function tap(x: number, y: number): Promise<void> {
  // The session stays open, as the one of `reachable`: on the phone the page was gone for Playwright right after a
  // detach.
  touch ??= await page.context().newCDPSession(page);
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 0 }] });
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

async function axeClean(): Promise<void> {
  const scan = await new AxeBuilder({ page }).analyze();
  expect(scan.violations).toEqual([]);
}

test('the competence map: drawn with its arrows, a requirement not released as a neutral box, a tap opens a path', async () => {
  // docmap-desktop has no class in areas.json: not released to a phone, so its path is a box without title or id.
  // Short titles: a box shows about 17 characters of a title and cuts the rest.
  const files = [
    writePath('docmap-desktop', 'device-map-secret-d001', 'Map SECRET d001'),
    writePath('lib.nvim', 'device-map-base-d001', 'Map base d001'),
    writePath('lib.nvim', 'device-map-next-d001', 'Map next d001', [
      'lib.nvim/device-map-base-d001',
      'docmap-desktop/device-map-secret-d001',
    ]),
  ];
  // What the hub gives the phone, not only what the page draws: the path not released is in no answer either.
  const bodies: Promise<string>[] = [];
  const onResponse = (r: Response): void => {
    if (r.url().includes('/api/')) bodies.push(r.text().catch(() => ''));
  };
  page.on('response', onResponse);
  try {
    await page.getByRole('button', { name: 'Learn', exact: true }).click();
    await page.getByTestId('learn-pathmap').click();
    await expect(page.getByRole('heading', { name: 'Competence map' })).toBeVisible();
    const canvas = page.getByTestId('pathmap-canvas');
    const base = canvas.locator('[data-box="p:lib.nvim/device-map-base-d001"]');
    const next = canvas.locator('[data-box="p:lib.nvim/device-map-next-d001"]');
    await expect(base).toContainText('Map base d001', { timeout: 15_000 });
    await expect(next).toContainText('Map next d001');
    // One arrow from base, one from the neutral box; both end at next.
    await expect(canvas.locator('[data-edge*="device-map-next-d001"]')).toHaveCount(2);
    const hidden = canvas.locator('[data-kind="hidden"]');
    await expect(hidden).toHaveCount(1);
    await expect(hidden.locator('.title')).toHaveText('?');
    const html = await page.content();
    expect(html).not.toContain('SECRET');
    expect(html).not.toContain('device-map-secret');
    const answers = (await Promise.all(bodies)).join('\n');
    // the answers were read at all: the paths of the map are in them
    expect(answers).toContain('lib.nvim/device-map-next-d001');
    expect(answers).not.toContain('SECRET');
    expect(answers).not.toContain('device-map-secret');
    expect(answers).not.toContain('docmap-desktop');
    // The page itself never scrolls sideways on the phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await axeClean();

    // A finger on the box of next opens the path; back returns to the map.
    // The box itself into view (a wide map scrolls inside its canvas, so the canvas alone may leave it outside).
    await canvas.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await next.scrollIntoViewIfNeeded();
    const box = (await next.boundingBox())!;
    const width = await page.evaluate(() => window.innerWidth);
    expect(box.x + box.width / 2, 'the middle of the box is on the screen').toBeLessThan(width);
    await tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect(page.getByTestId('path-title')).toContainText('Map next d001');
    await page.getByRole('button', { name: '← Competence map' }).click();
    await expect(next).toBeVisible();
  } finally {
    page.off('response', onResponse);
    // removeFile, not rmSync: the watcher or the engine may hold a file a moment (EPERM would hide the real failure)
    for (const f of files) removeFile(f);
  }
});

test('a milestone opened as from its notice: the congratulation with its title and parts', async () => {
  const path = writePath('lib.nvim', 'device-milestone-part-d001', 'Device milestone part d001');
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'milestones', 'device-milestone-d001.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      '---',
      'title: Device milestone d001',
      // Reached, as one whose notice was tapped: the page cheers only for a milestone with `reached`. By hand
      // (`close: manual`), so the engine keeps it reached although its part is open.
      'status: done',
      'reached: 2026-12-06',
      'close: manual',
      'includes: [lib.nvim/device-milestone-part-d001]',
      '---',
      '',
      'Reached on the phone.',
      '',
    ].join('\n'),
  );
  try {
    // What the service worker opens for a tapped notice (public/sw.js of tasks-mobile).
    await page.goto(`${origin()}/m/?milestone=${encodeURIComponent('lib.nvim/device-milestone-d001')}`);
    await expect(page.getByTestId('connection')).toHaveAttribute('data-state', 'live', { timeout: 15_000 });
    await expect(page.getByTestId('milestone-cheer').getByRole('heading')).toBeVisible();
    await expect(page.getByTestId('milestone-title')).toHaveText('Device milestone d001');
    await expect(page.getByTestId('milestone-members')).toContainText('Device milestone part d001');
    expect(new URL(page.url()).search).toBe('');
    await axeClean();
    await page.getByRole('button', { name: '← Today' }).click();
    await expect(page.getByTestId('milestone-cheer')).toHaveCount(0);
  } finally {
    removeFile(file);
    removeFile(path);
  }
});

test('a report: found in the list, its text with a table, an open task it names opens here', async () => {
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'reports', '2026-12-20_device-report-d001.md');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    [
      '# Device report d001',
      '',
      'Next is `lib.nvim/device-capture-d001`.',
      '',
      '| Step | ms |',
      '| --- | --- |',
      '| read | 12 |',
      '',
    ].join('\n'),
  );
  try {
    await page.getByRole('button', { name: 'Today', exact: true }).click();
    await page.getByTestId('open-reports').click();
    await page.getByTestId('reports-search').fill('d001');
    await page.locator('[data-report="lib.nvim/2026-12-20_device-report-d001"]').click();
    await expect(page.getByTestId('report-title')).toHaveText('Device report d001');
    const text = page.getByTestId('report-text');
    await expect(text.getByRole('cell', { name: '12' })).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    await text.locator('a[data-ref-kind="task"]').click();
    await expect(page.getByTestId('task-title')).toHaveText('Device capture d001');
    await page.getByRole('button', { name: /^←/ }).click();
    await expect(page.getByTestId('report-title')).toHaveText('Device report d001');
  } finally {
    await removeFile(file);
  }
});

test('offline, a new task waits and is sent when the PC is back', async () => {
  await reachable(false);
  await create('Device offline d004');
  await expect(page.getByTestId('notice')).toHaveText('Waiting for the PC: “Device offline d004”', { timeout: 15_000 });
  await page.getByRole('button', { name: /Waiting/ }).click();
  await expect(page.getByTestId('queue').locator('li')).toHaveAttribute('data-state', 'waiting');
  expect(existsSync(taskFile('device-offline-d004'))).toBe(false);
  // Back online: the page sends by itself (the `online` event), "Send now" is the way when it does not.
  await reachable(true);
  await expect(page.getByTestId('queue').locator('li')).toHaveCount(0, {
    timeout: 15_000,
  });
  expect(existsSync(taskFile('device-offline-d004'))).toBe(true);
});

test('unpairing deletes the list and what waits', async () => {
  await reachable(false);
  await create('Device unpair d005');
  await expect(page.getByTestId('notice')).toHaveText('Waiting for the PC: “Device unpair d005”', { timeout: 15_000 });
  await page.getByRole('button', { name: /Waiting/ }).click();
  await page.getByRole('button', { name: 'Disconnect and delete the data' }).click();
  await page.getByTestId('forget-confirm').getByRole('button', { name: 'Disconnect and delete the data' }).click();
  await expect(page.getByRole('heading', { name: 'Connect to the PC' })).toBeVisible();
  await reachable(true);
  // A reload with the PC reachable again: nothing is left to send, and no list without pairing.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Connect to the PC' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('task-list')).toHaveCount(0);
  await page.waitForTimeout(2_000);
  expect(existsSync(taskFile('device-unpair-d005'))).toBe(false);
});
