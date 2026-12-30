import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { WRITE_BUDGET } from './camera';
import { STATE } from './global';
import { removeFile } from './hub';
import { OPEN_TASK } from './open-task';

// The working order (`WorkOrderView`) against the real hub and the real engine: the rows stand in the order the engine
// reckons (`tasks.work_order`), a row is moved by Alt+Down on its grip, by its arrow buttons and by dragging the grip
// with the mouse, the engine writes the place (`order` in the file) and the toast takes it back; a task that waits for
// another one is never placed before it, whatever the page asks. Three tasks of priority 1 with due days of their own
// stand together at the top of the area, so the other tasks of the shared vault are not between them.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const AREA = 'lib.nvim';
const A = `${AREA}/order-e2e-r001-a`;
const B = `${AREA}/order-e2e-r001-b`;
const C = `${AREA}/order-e2e-r001-c`;
const D = `${AREA}/order-e2e-r001-d`;

function file(id: string): string {
  return join(state().vault, AREA, 'ROADMAP', 'tasks', `${id.slice(AREA.length + 1)}.md`);
}

function seed(id: string, title: string, lines: string[]): void {
  writeFileSync(file(id), ['---', `title: ${title}`, 'status: open', 'prio: 1', 'actor: me', ...lines, '---', '', 'A task of the working order test.', ''].join('\n'));
}

async function open(page: Page): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=workorder');
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

const row = (view: Locator, id: string): Locator => view.locator(`[data-workorder-rows] > li[data-id="${id}"]`);

/** The places of the test's own rows among all rows of the list, in the order of the page. */
async function mine(view: Locator): Promise<string[]> {
  const ids = await view.locator('[data-workorder-rows] > li[data-id]').evaluateAll((rows) => rows.map((r) => (r as HTMLElement).dataset['id'] ?? ''));
  return ids.filter((id) => id.includes('order-e2e-r001-')).map((id) => id.slice(-1));
}

/** Hold the grip of `id` and bring the pointer to the upper half of the row `over` (read while the grip is held). */
async function dragAbove(page: Page, view: Locator, id: string, over: string): Promise<void> {
  const grip = await row(view, id).locator('button[data-control="grip"]').boundingBox();
  if (!grip) throw new Error('the grip has no box');
  const x = grip.x + grip.width / 2;
  await page.mouse.move(x, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, grip.y + grip.height / 2 - 8, { steps: 2 });
  await expect(async () => {
    const target = await row(view, over).boundingBox();
    if (!target) throw new Error('the row has no box');
    await page.mouse.move(x, target.y + 4, { steps: 4 });
    const now = await row(view, over).boundingBox();
    expect(Math.abs((now?.y ?? 0) - target.y)).toBeLessThan(1);
  }).toPass();
}

/** One step that writes: the answer of the write is awaited, then what the page says of it. */
async function moved(page: Page, view: Locator, step: () => Promise<void>, kind: string): Promise<void> {
  await step();
  await expect(view.locator('[data-workorder-note]')).toHaveAttribute('data-workorder-note', kind, { timeout: WRITE_BUDGET });
  await expect(view.locator('button[data-control="grip"]').first()).toBeEnabled({ timeout: WRITE_BUDGET });
}

test('the working order: rows in the order of the engine, moved by keys, buttons and the mouse, and taken back', async ({ page }) => {
  test.slow();
  seed(A, 'Order e2e r001 a', ['due: 2001-01-01']);
  seed(B, 'Order e2e r001 b', ['due: 2001-01-02']);
  seed(C, 'Order e2e r001 c', ['due: 2001-01-03']);
  // waits for a: never before it
  // (its due day is the latest: right behind a it would be in the way of a's step down)
  seed(D, 'Order e2e r001 d', ['due: 2001-01-04', `blocked_by: [${A}]`]);
  try {
    const problems = await open(page);
    const view = page.getByRole('region', { name: 'Working order' });
    await view.locator('[data-workorder-area]').selectOption(AREA);
    await expect(row(view, A)).toBeVisible({ timeout: WRITE_BUDGET });
    // The engine's order: by due day among the same priority; d waits for a, so it is not before it.
    expect((await mine(view)).filter((x) => x !== 'd')).toEqual(['a', 'b', 'c']);
    const places = await mine(view);
    if (places.includes('d')) expect(places.indexOf('d')).toBeGreaterThan(places.indexOf('a'));
    // every row says what decided its place, in the engine's words
    await expect(row(view, A).locator('[data-workorder-why]')).not.toBeEmpty();
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `the working order, ${colorScheme}`);
    }

    // Alt+Down on the grip: a goes behind b, the engine writes its place into the file.
    await row(view, A).locator('button[data-control="grip"]').focus();
    await moved(page, view, () => page.keyboard.press('Alt+ArrowDown'), 'ok');
    expect((await mine(view)).filter((x) => x !== 'd')).toEqual(['b', 'a', 'c']);
    await expect.poll(() => readFileSync(file(A), 'utf8')).toMatch(/^order: /m);
    // only the moved task: its neighbours have no number
    for (const other of [B, C, D]) expect(readFileSync(file(other), 'utf8')).not.toMatch(/^order: /m);
    await expect(row(view, A).locator('button[data-control="grip"]')).toBeFocused();

    // Undo of the toast: the old order, and the file has no place by hand any more.
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect.poll(async () => (await mine(view)).filter((x) => x !== 'd'), { timeout: WRITE_BUDGET }).toEqual(['a', 'b', 'c']);
    await expect.poll(() => readFileSync(file(A), 'utf8')).not.toMatch(/^order: /m);
    await expect(view.locator('button[data-control="grip"]').first()).toBeEnabled({ timeout: WRITE_BUDGET });

    // The arrow button of a row does the same as the key.
    await moved(page, view, () => row(view, C).locator('button[data-control="up"]').click(), 'ok');
    expect((await mine(view)).filter((x) => x !== 'd')).toEqual(['a', 'c', 'b']);

    // The mouse: the grip of b dragged above a; a line marks the place while it is held.
    await dragAbove(page, view, B, A);
    await expect(view.locator('[data-workorder-marker]')).toBeVisible();
    await moved(page, view, () => page.mouse.up(), 'ok');
    expect((await mine(view)).filter((x) => x !== 'd')).toEqual(['b', 'a', 'c']);

    // Escape while the grip is held: nothing is sent, the list stays.
    await dragAbove(page, view, C, B);
    await expect(view.locator('[data-workorder-marker]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view.locator('[data-workorder-marker]')).toHaveCount(0);
    await page.mouse.up();
    await expect(view.locator('[data-workorder-note]')).toContainText('Move cancelled.');
    expect((await mine(view)).filter((x) => x !== 'd')).toEqual(['b', 'a', 'c']);

    // A dependency wins: d waits for a. Asked to stand before a, it is either refused with the engine's reason or
    // stays where it is, and the page says which; it never stands before a.
    if ((await mine(view)).includes('d')) {
      await dragAbove(page, view, D, B);
      await page.mouse.up();
      await expect(view.locator('[data-workorder-note]')).toHaveAttribute('data-workorder-note', /^(refused|kept)$/, { timeout: WRITE_BUDGET });
      await expect(view.locator('button[data-control="grip"]').first()).toBeEnabled({ timeout: WRITE_BUDGET });
      const after = await mine(view);
      expect(after.indexOf('d')).toBeGreaterThan(after.indexOf('a'));
    }

    // "Open the next task" opens the first row of the list.
    const firstId = await view.locator('[data-workorder-rows] > li[data-id]').first().getAttribute('data-id');
    await view.locator('[data-workorder-next]').click();
    const float = page.locator(OPEN_TASK);
    await expect(float).toBeVisible();
    await expect(float).toContainText(firstId ?? 'no first row');
    await page.keyboard.press('Escape');
    await expect(float).toHaveCount(0);

    // The quick variant is another order: rows are not moved there, and the page says why.
    await view.locator('[data-workorder-variant]').selectOption('quick');
    await expect(view.locator('[data-workorder-fixed]')).toBeVisible();
    await expect(view.locator('button[data-control="grip"]')).toHaveCount(0);
    await expect(row(view, A)).toBeVisible({ timeout: WRITE_BUDGET });

    // Narrow: the list stays inside the page.
    await view.locator('[data-workorder-variant]').selectOption('default');
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(row(view, A).locator('button[data-control="grip"]')).toBeVisible({ timeout: WRITE_BUDGET });
    const box = await view.boundingBox();
    const narrow = await row(view, A).boundingBox();
    if (!box || !narrow) throw new Error('the view has no box');
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(box.x + box.width + 1);
    await expectAccessible(page, 'the working order on a narrow page');
    expect(problems).toEqual([]);
  } finally {
    for (const id of [A, B, C, D]) removeFile(file(id));
  }
});
