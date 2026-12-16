import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { WRITE_BUDGET } from './camera';
import { menuTab } from './menu';
import { removeFile } from './hub';

// The tab Lists against the real hub and engine: a list made from the tab, a line typed with a #tag, the filter, a
// tick, a picture pasted into the line (an entry with that picture in its folder), the entry made a task with its
// picture, and the export as Markdown. Each test makes its own lists (names only this file uses) and removes them.

test.use({ locale: 'en-US' });
test.describe.configure({ mode: 'serial' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const LIST = '_list-e2e-lists';
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

test.afterEach(() => {
  const vault = state().vault;
  for (const name of readdirSync(vault)) {
    if (name.startsWith('_list-e2e')) removeFile(join(vault, name));
  }
  const tasks = join(vault, 'lib.nvim', 'ROADMAP', 'tasks');
  for (const name of existsSync(tasks) ? readdirSync(tasks) : []) {
    if (name.startsWith('e2e-lists-')) removeFile(join(tasks, name));
  }
});

function writeList(): void {
  const dir = join(state().vault, LIST);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'list.md'), '---\ntitle: E2e Lists\ncreated: 2026-01-01T08:00:00Z\n---\n');
}

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

/** The entries of the list on disk: their file names (plain and folder form). */
const onDisk = (): string[] => readdirSync(join(state().vault, LIST)).filter((n) => n !== 'list.md');

test('Lists: the tab holds the view and New list, which makes a list', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await menuTab(page, 'Lists').click();
  const menu = page.getByRole('menu', { name: /^Lists/ });
  await expect(menu.getByRole('menuitemradio', { name: 'Lists' })).toHaveAttribute('href', /#view=lists/);
  await menu.getByRole('menuitem', { name: 'New list' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lists');
  const form = page.locator('[data-lists-form="new"]');
  await expect(form.getByRole('textbox')).toBeFocused();
  await form.getByRole('textbox').fill('E2e Lists');
  await form.getByRole('button', { name: 'Make the list' }).click();
  await expect(page.locator('[data-lists-choose]')).toHaveValue(LIST);
  expect(readFileSync(join(state().vault, LIST, 'list.md'), 'utf8')).toMatch(/title: E2e Lists/);
  expect(problems).toEqual([]);
});

test('Lists: a line with a #tag, the filter, a tick and the export', async ({ page }) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  await line.fill('E2e first #e2etag');
  await line.press('Enter');
  await expect(page.locator('[data-entry] [data-entry-open]').first()).toHaveText('E2e first');
  await line.fill('E2e second');
  await line.press('Enter');
  await expect(page.locator('[data-entry] [data-entry-open]')).toHaveText(['E2e second', 'E2e first']);
  await expect(page.locator('[data-entry-tag="e2etag"]')).toHaveCount(1);
  await expectAccessible(page, 'the tab Lists');

  await page.locator('[data-lists-tag]').selectOption('e2etag');
  await expect(page.locator('[data-entry] [data-entry-open]')).toHaveText(['E2e first']);
  await page.locator('[data-lists-reset]').click();
  await expect(page.locator('[data-entry]')).toHaveCount(2);

  const second = page.locator('[data-entry]').filter({ hasText: 'E2e second' });
  await second.locator('[data-entry-done]').click();
  // Ticked, it goes into the part "Done" below the list (folded): open it to see it there.
  await page.locator('[data-lists-done] summary').click();
  await expect(page.locator('[data-lists-done]').locator('[data-entry]').filter({ hasText: 'E2e second' })).toHaveClass(/done/, {
    timeout: WRITE_BUDGET,
  });
  await page.locator('[data-lists-state]').selectOption('open');
  await expect(page.locator('[data-entry] [data-entry-open]')).toHaveText(['E2e first']);

  await page.locator('[data-lists-export] summary').click();
  const download = page.waitForEvent('download');
  await page.locator('[data-export="markdown"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^list-e2e-lists-\d{4}-\d{2}-\d{2}\.md$/);
  const text = readFileSync(await file.path(), 'utf8');
  expect(text).toContain('# E2e Lists');
  expect(text).toContain('## E2e first');
  expect(text).not.toContain('E2e second');
  expect(problems).toEqual([]);
});

test('Lists: a picture pasted into the line is an entry with it, and the entry becomes a task with its picture', async ({ page }) => {
  test.slow();
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  await line.fill('E2e Lists picture');
  // A paste is two writes in a row (the entry, then its picture with the move to the folder form), each read again
  // after; the picture shows only after the second. On a busy machine that took more than the 5 s of an `expect` (seen
  // with four workers): the upload comes late here on purpose, and the wait is the one of a write.
  await page.route(
    (url) => url.pathname === '/api/tasks/upload',
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 6_000));
      await route.continue().catch(() => undefined);
    },
    { times: 1 },
  );
  await line.evaluate((input, bytes) => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(bytes)], 'image.png', { type: 'image/png' }));
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, [...PNG]);
  const entry = page.locator('[data-entry]').filter({ hasText: 'E2e Lists picture' });
  await expect(entry.locator('[data-entry-files]')).toBeVisible({ timeout: WRITE_BUDGET });
  const folder = onDisk().find((n) => !n.endsWith('.md'));
  expect(folder, onDisk().join(', ')).toBeDefined();
  const images = join(state().vault, LIST, folder as string, 'assets', 'images');
  expect(readdirSync(images).some((n) => /^pasted-\d{8}-\d{6}\.png$/.test(n))).toBe(true);

  await entry.locator('[data-entry-open]').click();
  await expect(entry.locator('[data-entry-file]')).toHaveCount(1);
  await entry.locator('[data-entry-area]').selectOption('lib.nvim');
  await entry.locator('[data-entry-promote]').click();
  await expect(page.locator('[data-entry]')).toHaveCount(0);
  const task = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', 'e2e-lists-picture');
  await expect.poll(() => existsSync(join(task, 'e2e-lists-picture.md'))).toBe(true);
  expect(readdirSync(join(task, 'assets', 'images')).some((n) => n.endsWith('.png'))).toBe(true);
  expect(onDisk()).toEqual([]);
  expect(problems).toEqual([]);
});

/** A POST of the page's session to a route of the hub (the list of vaults); the status of the answer. */
async function hubPost(page: Page, path: string, body: unknown): Promise<number> {
  return page.evaluate(
    async ({ path, body, token }) =>
      (
        await fetch(path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify(body),
        })
      ).status,
    { path, body, token: state().token },
  );
}

test('Lists: an entry is made a task of another vault with its file, and stays here done with the id of the task', async ({ page }) => {
  writeList();
  const slug = '20260101-080000-e2e-across';
  const folder = join(state().vault, LIST, slug);
  mkdirSync(join(folder, 'assets'), { recursive: true });
  writeFileSync(join(folder, `${slug}.md`), '---\ntitle: E2e across vaults\ncreated: 2026-01-01T08:00:00Z\n---\n\nThe text.\n');
  writeFileSync(join(folder, 'assets', 'notes.txt'), 'the notes');
  // a second vault with one area, known to the hub by a name only this test uses
  const name = `across${Date.now().toString(36)}`;
  const second = join(state().vault, '..', `vault-${name}`);
  const area = join(second, 'solo.nvim', 'ROADMAP', 'tasks');
  mkdirSync(area, { recursive: true });
  writeFileSync(join(area, 'solo.md'), '---\ntitle: Solo\nstatus: open\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nSolo.\n');
  const problems = await pair(page, '/#view=lists');
  expect(await hubPost(page, '/api/vaults/add', { name, path: second, confirm: true })).toBe(200);
  try {
    await page.locator('[data-lists-choose]').selectOption(LIST);
    const entry = page.locator('[data-entry]').filter({ hasText: 'E2e across vaults' });
    await entry.locator('[data-entry-open]').click();
    const choice = entry.locator(`[data-entry-area] optgroup[data-vault="${name}"] option`, { hasText: 'solo.nvim' });
    await expect(choice).toHaveCount(1);
    await entry.locator('[data-entry-area]').selectOption((await choice.getAttribute('value')) as string);
    await expectAccessible(page, 'the choice of an area of another vault');
    await entry.locator('[data-entry-promote]').click();
    await expect(page.locator('.toast')).toContainText(`${name}:solo.nvim/e2e-across-vaults`, { timeout: WRITE_BUDGET });

    // the task in the other vault, with the file
    const task = join(second, 'solo.nvim', 'ROADMAP', 'tasks', 'e2e-across-vaults');
    expect(readFileSync(join(task, 'e2e-across-vaults.md'), 'utf8')).toMatch(/title: E2e across vaults[\s\S]*The text\./);
    expect(readFileSync(join(task, 'assets', 'notes.txt'), 'utf8')).toBe('the notes');
    // the entry here: done, the id of the task in its text, without its files
    expect(existsSync(folder)).toBe(false);
    const kept = readFileSync(join(state().vault, LIST, `${slug}.md`), 'utf8');
    expect(kept).toMatch(/^done: \d{4}-\d{2}-\d{2}$/m);
    expect(kept).toContain(`→ \`${name}:solo.nvim/e2e-across-vaults\``);
    await expect(entry).toHaveClass(/done/);
    expect(problems).toEqual([]);
  } finally {
    await hubPost(page, '/api/vaults/remove', { name });
    removeFile(second);
  }
});

test('Lists: the text of an entry is formatted with the buttons above it and with Ctrl+B, Ctrl+Z takes a step back, the Markdown saves itself', async ({
  page,
}) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  await line.fill('E2e formatted');
  await line.press('Enter');
  const entry = page.locator('[data-entry]').filter({ hasText: 'E2e formatted' });
  await entry.locator('[data-entry-open]').click();
  const body = entry.locator('[data-entry-body]');
  const bar = entry.getByRole('toolbar', { name: 'Format the text' });
  await expect(bar).toBeVisible();
  await expectAccessible(page, 'an entry with the formatting row');

  await body.fill('one\ntwo');
  await body.selectText();
  await bar.getByRole('button', { name: 'List', exact: true }).click();
  await expect(body).toHaveValue('- one\n- two');
  // The field kept the focus and the change is selected: Ctrl+B makes the whole of it bold, Ctrl+Z takes that back.
  await expect(body).toBeFocused();
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(2, 5));
  await body.press('Control+b');
  await expect(body).toHaveValue('- **one**\n- two');
  await body.press('Control+z');
  await expect(body).toHaveValue('- one\n- two');
  await body.press('Control+y');
  await expect(body).toHaveValue('- **one**\n- two');
  // Ctrl+K puts a link in: the command palette (Ctrl+K elsewhere) stays shut.
  await body.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(el.value.length, el.value.length));
  await body.press('Control+k');
  await expect(body).toHaveValue('- **one**\n- two[](https://)');
  await expect(page.getByRole('dialog', { name: 'Command palette' })).toHaveCount(0);
  await body.press('Control+z');
  await expect(body).toHaveValue('- **one**\n- two');

  // One tab stop: Tab from the field's label side reaches the row once, the arrows walk it.
  await bar.getByRole('button', { name: 'Bold (Ctrl+B)' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(bar.getByRole('button', { name: 'Italic (Ctrl+I)' })).toBeFocused();

  // No Save button: the text is written by itself a moment after the last key.
  await expect(entry.locator('[data-entry-save]')).toHaveCount(0);
  await expect
    // The plain files of the entries; a temporary file of an atomic write comes and goes meanwhile.
    .poll(
      () =>
        onDisk()
          .filter((name) => name.endsWith('.md'))
          .map((name) => readFileSync(join(state().vault, LIST, name), 'utf8'))
          .join('\n'),
      { timeout: WRITE_BUDGET },
    )
    .toContain('- **one**\n- two');
  expect(problems).toEqual([]);
});

test('Lists: an open entry saves its title, tags and text by itself, and they are there after a reload', async ({ page }) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  await line.fill('E2e autosave r000');
  await line.press('Enter');
  const entry = page.locator('[data-entry]').filter({ hasText: 'E2e autosave r000' });
  await entry.locator('[data-entry-open]').click();
  const status = entry.locator('[data-entry-autosave]');
  await expect(status).toHaveAttribute('role', 'status');

  // Typed key by key: one write after the pause, none per key.
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops') writes.push(r.postData() ?? '');
  });
  await entry.locator('[data-entry-body]').pressSequentially('Typed and kept', { delay: 20 });
  await expect(status).toHaveText('Saved', { timeout: WRITE_BUDGET });
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('Typed and kept');
  await expectAccessible(page, 'an entry that saved itself');

  // Tags and title, then the focus leaves the form: written at once.
  await entry.locator('[data-entry-tags]').fill('e2esaved');
  await entry.locator('[data-entry-title]').fill('E2e autosave r001');
  await line.focus();
  await expect(page.locator('[data-entry] [data-entry-open]').filter({ hasText: 'E2e autosave r001' })).toHaveCount(1, {
    timeout: WRITE_BUDGET,
  });
  await expect(page.locator('[data-entry-tag="e2esaved"]')).toHaveCount(1, { timeout: WRITE_BUDGET });

  await page.reload();
  await expect(page.getByRole('menubar')).toBeVisible();
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const again = page.locator('[data-entry]').filter({ hasText: 'E2e autosave r001' });
  await again.locator('[data-entry-open]').click();
  await expect(again.locator('[data-entry-body]')).toHaveValue('Typed and kept');
  await expect(again.locator('[data-entry-tags]')).toHaveValue('e2esaved');
  expect(problems).toEqual([]);
});

test('Lists: a ticked entry goes into the folded part "Done" below the list, which opens and folds again', async ({ page }) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  for (const title of ['E2e donepart r000', 'E2e donepart r001']) {
    await line.fill(title);
    await line.press('Enter');
    await expect(page.locator('[data-entry]').filter({ hasText: title })).toHaveCount(1);
  }
  const part = page.locator('[data-lists-done]');
  await expect(part).toHaveCount(0);

  // The box goes with its entry into the part: a click, not `check()` (that looks for the box once more after it).
  await page.locator('[data-entry]').filter({ hasText: 'E2e donepart r000' }).locator('[data-entry-done]').click();
  await expect(part.locator('summary')).toHaveText('Done (1)', { timeout: WRITE_BUDGET });
  // Folded: the open one is the list, the done one is not drawn.
  await expect(page.locator('[data-entry]')).toHaveCount(1);
  await expect(page.locator('[data-entry]')).toContainText('E2e donepart r001');

  await part.locator('summary').click();
  const done = part.locator('[data-entry]');
  await expect(done).toHaveCount(1);
  await expect(done).toContainText('E2e donepart r000');
  await expect(done.locator('[data-entry-done]')).toBeChecked();
  await expectAccessible(page, 'the part Done opened');

  // Opened again (unticked) it goes back into the list; the part is gone with its last entry.
  await done.locator('[data-entry-done]').click();
  await expect(part).toHaveCount(0, { timeout: WRITE_BUDGET });
  await expect(page.locator('[data-entry]')).toHaveCount(2);
  expect(problems).toEqual([]);
});

test('Lists: the text of an open entry dragged larger at its corner makes the tile larger with it', async ({ page }) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  await line.fill('E2e resized r000');
  await line.press('Enter');
  const entry = page.locator('[data-entry]').filter({ hasText: 'E2e resized r000' });
  await entry.locator('[data-entry-open]').click();
  const body = entry.locator('[data-entry-body]');
  await expect(body).toBeVisible();

  // A long line of code in the text (drawn above the fields once saved) scrolls in itself: the tile stays as wide as
  // the list.
  await body.fill(['```', 'x'.repeat(400), '```'].join('\n'));
  await expect(entry.locator('[data-entry-autosave]')).toHaveText('Saved', { timeout: WRITE_BUDGET });
  await expect(entry.locator('[data-entry-text] pre')).toBeVisible();
  const list = await page.locator('ul.entries').first().boundingBox();
  const narrow = await entry.boundingBox();
  if (!list || !narrow) throw new Error('no box of the list');
  expect(narrow.x + narrow.width).toBeLessThanOrEqual(list.x + list.width + 1);

  // The browser's own grip at the bottom right corner of the field, dragged past the width of the list and down.
  const before = await body.boundingBox();
  if (!before) throw new Error('the text field has no box');
  await page.mouse.move(before.x + before.width - 3, before.y + before.height - 3);
  await page.mouse.down();
  await page.mouse.move(before.x + before.width + 300, before.y + before.height + 200, { steps: 8 });
  await page.mouse.up();

  const field = await body.boundingBox();
  const tile = await entry.boundingBox();
  if (!field || !tile) throw new Error('no box after the drag');
  expect(field.width).toBeGreaterThan(before.width + 200);
  expect(field.height).toBeGreaterThan(before.height + 100);
  // The tile holds the field on every side.
  expect(tile.x + tile.width).toBeGreaterThanOrEqual(field.x + field.width);
  expect(tile.y + tile.height).toBeGreaterThanOrEqual(field.y + field.height);
  expect(field.x).toBeGreaterThanOrEqual(tile.x);
  expect(problems).toEqual([]);
});

test('Lists: an entry moves with the arrow keys of its grip and by dragging it, the order is kept in the files', async ({ page }) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  for (const title of ['E2e move one', 'E2e move two', 'E2e move three']) {
    await line.fill(title);
    await line.press('Enter');
    await expect(page.locator('[data-entry] [data-entry-open]').filter({ hasText: title })).toHaveCount(1);
  }
  const titles = page.locator('[data-entry] [data-entry-open]');
  await expect(titles).toHaveCount(3);
  // The order as it comes is the engine's (newest first; entries of the same second by their name): taken as it is.
  const [a, b, c] = (await titles.allTextContents()) as [string, string, string];
  await expectAccessible(page, 'the entries with their grips');

  // A step down with the keys: the engine puts it after the next one and keeps the order in the files (rank).
  const grip = (title: string) => page.locator('[data-entry]').filter({ hasText: title }).locator('[data-entry-grip]');
  await grip(a).focus();
  await page.keyboard.press('ArrowDown');
  await expect(titles).toHaveText([b, a, c], { timeout: WRITE_BUDGET });
  // The grip keeps the focus, the new place is said, and the next step goes on from there.
  await expect(grip(a)).toBeFocused();
  await expect(page.locator('[data-lists-note]')).toHaveText(`${a} is now at place 2 of 3.`);
  await page.keyboard.press('ArrowDown');
  await expect(titles).toHaveText([b, c, a], { timeout: WRITE_BUDGET });
  await expect(grip(a)).toBeFocused();
  // The step up as on a busy machine: its answer comes after the read for the event of the hub has shown the new order,
  // and the reads of the entries begun after the answer are slow. The move is settled only by such a read; a drop
  // before it is refused ("Still saving"), so the drop below waits for the grip to have the focus again
  // (`settleMove`), not only for the order.
  let answered = false;
  await page.route('**/api/tasks/ops', async (route) => {
    const response = await route.fetch().catch(() => null);
    if (response === null) return route.abort().catch(() => undefined);
    await expect(titles).toHaveText([b, a, c], { timeout: 3_000 }).catch(() => undefined);
    answered = true;
    await route.fulfill({ response }).catch(() => undefined);
  }, { times: 1 });
  await page.route('**/api/tasks/checklist?**', async (route) => {
    if (answered) await new Promise((resolve) => setTimeout(resolve, 1_000));
    await route.continue().catch(() => undefined);
  });
  await page.keyboard.press('ArrowUp');
  await expect(titles).toHaveText([b, a, c], { timeout: WRITE_BUDGET });
  await expect(grip(a)).toBeFocused({ timeout: WRITE_BUDGET });
  // The answer was held: a renamed route would make this step prove nothing.
  expect(answered).toBe(true);

  // Dragged by the grip onto the upper half of the first entry: it goes on top.
  const top = page.locator('[data-entry]').filter({ hasText: b });
  await grip(c).dragTo(top, { targetPosition: { x: 20, y: 4 } });
  await expect(titles).toHaveText([c, b, a], { timeout: WRITE_BUDGET });
  await page.unrouteAll({ behavior: 'wait' });

  // The order is the engine's: read again after a reload, it stays.
  await page.reload();
  await page.locator('[data-lists-choose]').selectOption(LIST);
  await expect(titles).toHaveText([c, b, a]);
  const ranks = onDisk()
    .filter((name) => name.endsWith('.md'))
    .map((name) => readFileSync(join(state().vault, LIST, name), 'utf8'))
    .filter((text) => /^rank: /m.test(text));
  expect(ranks.length).toBeGreaterThan(0);
  expect(problems).toEqual([]);
});

test('Lists: a favorite stays on top, several entries are pinned, ticked, moved into another list and deleted at once', async ({ page }) => {
  writeList();
  const other = join(state().vault, '_list-e2e-lists-other');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'list.md'), '---\ntitle: E2e Lists other\ncreated: 2026-01-02T08:00:00Z\n---\n');
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  for (const title of ['E2e fav one', 'E2e fav two', 'E2e fav three']) {
    await line.fill(title);
    await line.press('Enter');
    await expect(page.locator('[data-entry] [data-entry-open]').filter({ hasText: title })).toHaveCount(1);
  }
  const titles = page.locator('[data-entry] [data-entry-open]');
  const [a, b, c] = (await titles.allTextContents()) as [string, string, string];
  const row = (title: string) => page.locator('[data-entry]').filter({ hasText: title });

  // The star of the last one pins it on top, written into its file.
  await row(c).locator('[data-entry-favorite]').click();
  await expect(titles).toHaveText([c, a, b], { timeout: WRITE_BUDGET });
  await expect(row(c).locator('[data-entry-favorite]')).toHaveAttribute('aria-pressed', 'true');
  const pinned = onDisk().map((name) => readFileSync(join(state().vault, LIST, name), 'utf8'));
  expect(pinned.filter((text) => /^favorite: true$/m.test(text))).toHaveLength(1);

  // Choose the two others (a click, then Shift+click) and pin them: three favorites.
  await page.locator('[data-lists-select]').click();
  await row(a).locator('[data-entry-select]').click();
  await row(b).locator('[data-entry-select]').click({ modifiers: ['Shift'] });
  await expect(page.locator('[data-lists-selected]')).toHaveText('2 chosen');
  await expectAccessible(page, 'the entries with the bar of the selection');
  await page.locator('[data-bulk="pin"]').click();
  await expect(page.locator('[data-entry-favorite][aria-pressed="true"]')).toHaveCount(3, { timeout: WRITE_BUDGET });

  // Tick both, then move them into the other list: there they are, with their pin and their tick.
  await page.locator('[data-bulk="done"]').click();
  await expect(page.locator('[data-entry] [data-entry-done]:checked')).toHaveCount(2, { timeout: WRITE_BUDGET });
  await page.locator('[data-bulk-to]').selectOption('_list-e2e-lists-other');
  await page.locator('[data-bulk="relist"]').click();
  await expect(titles).toHaveText([c], { timeout: WRITE_BUDGET });
  const moved = readdirSync(other).filter((n) => n !== 'list.md');
  expect(moved).toHaveLength(2);
  for (const name of moved) {
    const text = readFileSync(join(other, name), 'utf8');
    expect(text).toMatch(/^favorite: true$/m);
    expect(text).toMatch(/^done: /m);
  }

  // The last one: chosen and deleted; the list is empty.
  await row(c).locator('[data-entry-select]').click();
  await page.locator('[data-bulk="delete"]').click();
  await expect(page.locator('[data-lists-empty]')).toBeVisible({ timeout: WRITE_BUDGET });
  expect(onDisk()).toEqual([]);
  expect(problems).toEqual([]);
});

test('Lists: Undo puts a moved entry back (keys and drag) and brings a deleted one back with its title, tags, text and place', async ({
  page,
}) => {
  writeList();
  const problems = await pair(page, '/#view=lists');
  await page.locator('[data-lists-choose]').selectOption(LIST);
  const line = page.locator('[data-lists-line]');
  for (const title of ['E2e undo one #e2eundo', 'E2e undo two', 'E2e undo three']) {
    await line.fill(title);
    await line.press('Enter');
    await expect(page.locator('[data-entry] [data-entry-open]').filter({ hasText: title.replace(' #e2eundo', '') })).toHaveCount(1);
  }
  const titles = page.locator('[data-entry] [data-entry-open]');
  await expect(titles).toHaveCount(3);
  const [a, b, c] = (await titles.allTextContents()) as [string, string, string];
  const row = (title: string) => page.locator('[data-entry]').filter({ hasText: title });
  const grip = (title: string) => row(title).locator('[data-entry-grip]');
  const undo = page.getByRole('button', { name: 'Undo', exact: true });

  // A step down with the keys, taken back: the old order.
  await grip(a).focus();
  await page.keyboard.press('ArrowDown');
  await expect(titles).toHaveText([b, a, c], { timeout: WRITE_BUDGET });
  // Settled (see the test of the grip above): a later drop is not refused as a move still on its way.
  await expect(grip(a)).toBeFocused({ timeout: WRITE_BUDGET });
  await undo.click();
  await expect(titles).toHaveText([a, b, c], { timeout: WRITE_BUDGET });

  // Dragged on top, taken back.
  await grip(c).dragTo(row(a), { targetPosition: { x: 20, y: 4 } });
  await expect(titles).toHaveText([c, a, b], { timeout: WRITE_BUDGET });
  await undo.click();
  await expect(titles).toHaveText([a, b, c], { timeout: WRITE_BUDGET });

  // The entry with the tag gets a text, then it is deleted and comes back as it was, in its place.
  const tagged = (await titles.allTextContents()).find((t) => t.startsWith('E2e undo one')) as string;
  const order = await titles.allTextContents();
  const entry = row(tagged);
  await entry.locator('[data-entry-open]').click();
  await entry.locator('[data-entry-body]').fill('A text to keep');
  await expect(entry.locator('[data-entry-autosave]')).toHaveText('Saved', { timeout: WRITE_BUDGET });
  // the lines of each file, sorted: the engine may write the fields of the frontmatter in another order
  const files = (): Record<string, string[]> =>
    Object.fromEntries(onDisk().filter((n) => n.endsWith('.md')).map((n) => [n, readFileSync(join(state().vault, LIST, n), 'utf8').split('\n').toSorted()]));
  const before = files();
  await entry.locator('[data-entry-delete]').click();
  await expect(titles).toHaveCount(2, { timeout: WRITE_BUDGET });
  await undo.click();
  await expect(titles).toHaveText(order, { timeout: WRITE_BUDGET });
  await expect(row(tagged).locator('[data-entry-tag="e2eundo"]')).toHaveCount(1);
  // the entry may still be the open one (the same id): opened only when it is not
  const open = row(tagged).locator('[data-entry-open]');
  if ((await open.getAttribute('aria-expanded')) !== 'true') await open.click();
  await expect(row(tagged).locator('[data-entry-body]')).toHaveValue('A text to keep');
  // made again by the engine from its inverse: the same files, the same fields (day, rank, tags) and text
  expect(files()).toEqual(before);
  expect(problems).toEqual([]);
});
