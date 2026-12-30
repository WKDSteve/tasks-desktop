import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { OPEN_TASK } from './open-task';

// A board drawn on the page's own surface for a plan or a task (through its attach bar) is an asset of its folder: the
// plan view and the detail of the task list it, ✎ opens it on the surface again with its strokes, and closing saves it
// on the version read. The list comes from the files the engine names (`assets` of the plan, of the task document,
// capability `task_assets`), not from a guessed path.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;

const INK = JSON.stringify({ schema: 'tasks-ink/1', pages: [{ background: 'grid', strokes: [{ tool: 'pen', color: 'text', width: 6, points: [40, 40, 0.5, 200, 120, 0.5] }] }] });

/** A board on disk: its strokes and its preview, below `assets/boards/` of `folder`. */
function putBoard(folder: string, name: string): string {
  const boards = join(folder, 'assets', 'boards');
  mkdirSync(boards, { recursive: true });
  writeFileSync(join(boards, `${name}.ink.json`), INK);
  writeFileSync(join(boards, `${name}.svg`), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  return boards;
}

/** Console errors and warnings of the page (machine faults aside), from now on. */
function watchConsole(page: Page): string[] {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  return problems;
}

/** The board open on the surface: one more stroke, closed, and the file holds both. */
async function drawOnAndClose(page: Page, name: string, boards: string): Promise<void> {
  const board = page.getByRole('dialog', { name: `Board ${name}` });
  const surface = board.getByRole('img', { name: /page 1 of 1/ });
  await expect(surface.locator('path:not(.rules)')).toHaveCount(1);
  await expect(board.getByRole('status')).toHaveText('Saved');
  await expectAccessible(page, `the board ${name} on the drawing surface`);
  await stroke(surface, 0.7);
  await expect(surface.locator('path:not(.rules)')).toHaveCount(2);
  await board.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(board).toHaveCount(0);
  const ink = (): { pages: { strokes: unknown[] }[] } => JSON.parse(readFileSync(join(boards, `${name}.ink.json`), 'utf8'));
  await expect.poll(() => ink().pages[0]?.strokes.length, { timeout: WRITE_BUDGET }).toBe(2);
  expect(readFileSync(join(boards, `${name}.svg`), 'utf8')).toMatch(/<path d="M/);
}

/** A stroke of synthetic pen events across the surface. */
async function stroke(surface: Locator, y: number): Promise<void> {
  const box = await surface.boundingBox();
  if (!box) throw new Error('no surface');
  const at = (f: number) => ({ clientX: box.x + box.width * f, clientY: box.y + box.height * y });
  const base = { pointerType: 'pen', pointerId: 21, isPrimary: true, bubbles: true, button: 0, buttons: 1, pressure: 0.8 };
  await surface.dispatchEvent('pointerdown', { ...base, ...at(0.3) });
  for (const f of [0.35, 0.4, 0.45, 0.5, 0.55, 0.6]) await surface.dispatchEvent('pointermove', { ...base, button: -1, ...at(f) });
  await surface.dispatchEvent('pointerup', { ...base, buttons: 0, pressure: 0, ...at(0.6) });
}

test('a board of a plan opens again from the plan view and is saved on the version read', async ({ page }) => {
  const slug = 'board-reopen-e2e-p001';
  const folder = join(state().vault, 'lib.nvim', 'ROADMAP', 'plans', slug);
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, `${slug}.md`),
    '---\ntitle: Board reopen e2e p001\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\ncreated: 2026-12-16\nupdated: 2026-12-16\n---\n\nA plan of one browser test.\n',
  );
  const boards = putBoard(folder, 'skizze-e2e');
  // A preview alone (a board made elsewhere) offers nothing to draw on.
  writeFileSync(join(boards, 'fremd-e2e.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const problems = watchConsole(page);
  try {
    await watchViolations(page);
    await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
    await page.goto('/#view=plan');
    await expect(page.getByRole('menubar')).toBeVisible();
    const select = page.locator('label.plan-select select');
    await expect(select.locator('option', { hasText: 'Board reopen e2e p001' })).toHaveCount(1, { timeout: WRITE_BUDGET });
    await select.selectOption({ label: 'Board reopen e2e p001' });

    const files = page.getByRole('region', { name: 'Links and attachments' });
    await files.getByText(/^Edit links, attachments \(\d+\)$/).click({ timeout: WRITE_BUDGET });
    const list = files.getByRole('list', { name: 'Board' });
    await expect(list.getByRole('listitem')).toHaveCount(1);
    await expect(list.getByRole('button', { name: 'Edit board fremd-e2e' })).toHaveCount(0);
    await expectAccessible(page, 'the boards of a plan');

    await list.getByRole('button', { name: 'Edit board skizze-e2e' }).click();
    await drawOnAndClose(page, 'skizze-e2e', boards);
    // The focus is back on the button that opened it.
    await expect(list.getByRole('button', { name: 'Edit board skizze-e2e' })).toBeFocused();

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    removeFile(folder);
  }
});

test('a board of a task in its folder form opens again from the detail and is saved on the version read', async ({ page }) => {
  const slug = 'board-reopen-e2e-t001';
  const folder = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', slug);
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${slug}.md`), '---\ntitle: Board reopen e2e t001\nstatus: open\nkind: task\n---\n\nA task of one browser test.\n');
  const boards = putBoard(folder, 'tafel-e2e');
  const problems = watchConsole(page);
  try {
    await watchViolations(page);
    await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
    await page.goto('/#view=list');
    await expect(page.getByRole('menubar')).toBeVisible();
    await page.getByRole('searchbox', { name: /search/i }).first().fill('Board reopen e2e t001');
    await page.locator('button.row', { hasText: 'Board reopen e2e t001' }).click({ timeout: WRITE_BUDGET });
    const float = page.locator(OPEN_TASK);
    const list = float.getByRole('list', { name: 'Board' });
    await expect(list.getByRole('button', { name: 'Edit board tafel-e2e' })).toBeVisible({ timeout: WRITE_BUDGET });
    await expectAccessible(page, 'the boards of a task');

    await list.getByRole('button', { name: 'Edit board tafel-e2e' }).click();
    await drawOnAndClose(page, 'tafel-e2e', boards);
    await expect(list.getByRole('button', { name: 'Edit board tafel-e2e' })).toBeFocused();

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    removeFile(folder);
  }
});
