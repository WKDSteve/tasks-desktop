import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The section "Lernpunkte" of the detail against the real hub and engine: a task whose file has `## Lernpunkte` (what a
// point promoted from a path brings along) shows its tree; a tick, a reason and a note are written into the file of the
// task by the engine (`node_set` with the task as the container), and a point is left out of the page when it is the
// engine's call (a task without the section shows none). axe finds nothing. Each test writes its own task and removes it.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const SLUG = 'e2e-task-learn-tree';
const taskFile = (): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${SLUG}.md`);
const WRITE_BUDGET = 15_000;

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

test('the learning tree of a task: ticked, given a reason and a note by the engine, in the file of the task; axe', async ({ page }) => {
  mkdirSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks'), { recursive: true });
  writeFileSync(
    taskFile(),
    `---
title: E2e task learn tree
status: open
---

Text above the tree.

## Lernpunkte

- [ ] Tables e2e tree {#tabs}
  - [ ] Metatables e2e tree {#meta}
  - [ ] Coroutines e2e tree {#co}
`,
  );
  try {
    const problems = await pair(page, '/#view=list');
    await page.getByRole('button', { name: new RegExp(String.raw`^lib\.nvim/${SLUG} `) }).click();
    const section = page.locator('[data-task-tree]');
    await expect(section.getByRole('heading', { name: 'Learning points' })).toBeVisible();
    const tree = section.getByRole('list', { name: /^Learning points of / });
    await expect(tree).toBeVisible();
    const point = (key: string) => tree.locator(`li[data-point="${key}"]`);
    await expect(point('tabs').locator('button.mark')).toHaveCount(0);
    await expectAccessible(page, 'the learning tree in the detail of a task');

    // a tick: the engine writes the mark into the file of the task
    await point('meta').locator('button.mark').click();
    await expect(point('meta')).toHaveAttribute('data-state', 'learned', { timeout: WRITE_BUDGET });
    expect(readFileSync(taskFile(), 'utf8')).toContain('- [x] Metatables e2e tree {#meta}');

    // seen asks for its reason first, then the engine writes it beside the mark
    await point('co').locator('[data-choice="task-point"] summary').click();
    await point('co').locator('[data-choice-id="seen"]').click();
    const reason = point('co').getByLabel('Why was it not done?');
    await expect(reason).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(point('co').getByRole('alert')).toHaveText('A reason is needed.');
    await reason.fill('only chapter 1');
    await page.keyboard.press('Enter');
    await expect(point('co')).toHaveAttribute('data-state', 'seen', { timeout: WRITE_BUDGET });
    expect(readFileSync(taskFile(), 'utf8')).toMatch(/Coroutines e2e tree.*only chapter 1/);

    // a note, written by the engine as a line below the point
    await point('meta').locator('[data-choice="task-point"] summary').click();
    await point('meta').locator('[data-choice-id="note"]').click();
    await point('meta').getByRole('textbox').fill('__index first');
    await point('meta').getByRole('button', { name: 'Save note' }).click();
    await expect(point('meta').locator('.note')).toHaveText('__index first', { timeout: WRITE_BUDGET });
    expect(readFileSync(taskFile(), 'utf8')).toContain('__index first');

    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(taskFile());
  }
});

test('a task whose heading only stands in a code fence shows no tree', async ({ page }) => {
  mkdirSync(join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks'), { recursive: true });
  const slug = `${SLUG}-fence`;
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(file, '---\ntitle: E2e task fence\nstatus: open\n---\n\nAn example:\n\n```md\n## Lernpunkte\n- [ ] not a point\n```\n');
  try {
    const problems = await pair(page, '/#view=list');
    await page.getByRole('button', { name: new RegExp(String.raw`^lib\.nvim/${slug} `) }).click();
    await expect(page.getByText('An example:').first()).toBeVisible();
    // the page asks (the text has the heading); the engine finds no tree and the section stays away
    await expect(page.locator('[data-task-tree]')).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});
