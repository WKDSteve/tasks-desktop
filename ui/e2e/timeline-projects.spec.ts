import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { zoomTimeline } from './menu';
import { removeFile } from './hub';

// The timeline in a vault that has projects (capability `projects`), against the real hub and the real engine: a
// project is a row above its plans, its bar spans the plans and its own tasks, and folding it hides the plans and the
// tasks below. (`rowsOf` is tested alone in Vitest; this is the page with the engine's answer.)

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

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

const A = 'lib.nvim';
const id = (slug: string) => `${A}/${slug}`;
const head = (fields: string) => `---\n${fields}\ncreated: 2026-11-30\nupdated: 2026-11-30\n---\n\n`;

/** A project with a plan of two dated tasks and a dated task of its own. */
const FILES: Record<string, string> = {
  [`${A}/ROADMAP/projects/tl-e2e-project.md`]: head(`title: TL e2e project\nstatus: doing\nareas: [${A}]\nphase_order: []`),
  [`${A}/ROADMAP/plans/tl-e2e-plan.md`]: head(`title: TL e2e plan\nstatus: doing\nareas: [${A}]\nphase_order: []\nproject: ${id('tl-e2e-project')}`),
  [`${A}/ROADMAP/tasks/tl-e2e-one.md`]: head(`title: TL e2e one\nstatus: open\nkind: task\nplan: ${id('tl-e2e-plan')}\nstart: 2026-12-02\ndue: 2026-12-05`) + 'One.\n',
  [`${A}/ROADMAP/tasks/tl-e2e-two.md`]: head(`title: TL e2e two\nstatus: open\nkind: task\nplan: ${id('tl-e2e-plan')}\nstart: 2026-12-08\ndue: 2026-12-12`) + 'Two.\n',
  [`${A}/ROADMAP/tasks/tl-e2e-own.md`]: head(`title: TL e2e own\nstatus: open\nkind: task\nproject: ${id('tl-e2e-project')}\nstart: 2026-12-14\ndue: 2026-12-18`) + 'Own.\n',
};

test('the timeline puts a project above its plans, its bar spans them, and folding it hides what is below', async ({ page }) => {
  const made: string[] = [];
  for (const [path, text] of Object.entries(FILES)) {
    const file = join(state().vault, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    made.push(file);
  }
  try {
    const problems = await pair(page, '/#view=timeline');
    const projectKey = `project:${id('tl-e2e-project')}`;
    const planKey = `${projectKey}/plan:${id('tl-e2e-plan')}`;
    const project = page.locator(`[data-group="${projectKey}"]`);
    const plan = page.locator(`[data-group="${planKey}"]`);
    await expect(project).toBeVisible({ timeout: 15_000 });
    await expect(plan).toBeVisible();
    await expect(project).toHaveAttribute('aria-expanded', 'true');
    // The project is the row above its plan, and the plan above its tasks.
    const y = async (locator: ReturnType<Page['locator']>): Promise<number> => (await locator.boundingBox())!.y;
    const one = page.locator('[data-bar="lib.nvim/tl-e2e-one"]');
    const own = page.locator('[data-bar="lib.nvim/tl-e2e-own"]');
    await expect(one).toBeVisible();
    await expect(own).toBeVisible();
    expect(await y(project)).toBeLessThan(await y(plan));
    expect(await y(plan)).toBeLessThan(await y(one));
    // The bar of the project covers its plan's, which covers the tasks of the plan; the own task of the project is in it too.
    const span = async (key: string): Promise<{ left: number; right: number }> => {
      const box = (await page.locator(`[data-span="${key}"]`).boundingBox())!;
      return { left: box.x, right: box.x + box.width };
    };
    const outer = await span(projectKey);
    const inner = await span(planKey);
    expect(outer.left).toBeLessThanOrEqual(inner.left + 0.5);
    expect(outer.right).toBeGreaterThanOrEqual(inner.right - 0.5);
    const ownBox = (await own.boundingBox())!;
    expect(outer.right).toBeGreaterThanOrEqual(ownBox.x + ownBox.width - 0.5);
    expect(outer.left).toBeLessThanOrEqual((await one.boundingBox())!.x + 0.5);
    await expectAccessible(page, 'the timeline with a project');

    // Folded: the plan, the tasks of the plan and the own task of the project are gone; the project row stays.
    await project.click();
    await expect(project).toHaveAttribute('aria-expanded', 'false');
    await expect(plan).toHaveCount(0);
    await expect(one).toHaveCount(0);
    await expect(own).toHaveCount(0);
    await project.click();
    await expect(plan).toBeVisible();
    await expect(one).toBeVisible();
    await expect(own).toBeVisible();
    expect(problems).toEqual([]);
  } finally {
    for (const file of made) removeFile(file);
  }
});

test('a bar held at the right edge of the picture scrolls it on, and giving the drag up writes nothing', async ({ page }) => {
  // A task that runs for months: the days of the picture are wider than the window at the zoom "week".
  const file = join(state().vault, A, 'ROADMAP', 'tasks', 'tl-e2e-far.md');
  mkdirSync(dirname(file), { recursive: true });
  const text = head(`title: TL e2e far\nstatus: open\nkind: task\nstart: 2026-12-02\ndue: 2027-04-30`) + 'Far.\n';
  writeFileSync(file, text);
  try {
    const problems = await pair(page, '/#view=timeline');
    await zoomTimeline(page, 'week');
    const bar = page.locator('[data-bar="lib.nvim/tl-e2e-far"]');
    await expect(bar).toBeVisible({ timeout: 15_000 });
    const scroller = page.locator('.timeline .scroll');
    const frame = (await scroller.boundingBox())!;
    expect(await scroller.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(200);
    const before = await scroller.evaluate((el) => el.scrollLeft);
    const from = (await bar.getAttribute('data-from')) ?? '';
    const box = (await bar.boundingBox())!;
    const y = box.y + box.height / 2;
    const x = Math.min(box.x + box.width / 2, frame.x + frame.width / 2);
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 30, y, { steps: 4 });
    // Held in the band at the right edge: the picture goes on by itself, and the bar's preview goes with it.
    await page.mouse.move(frame.x + frame.width - 6, y, { steps: 6 });
    await expect.poll(() => scroller.evaluate((el) => el.scrollLeft), { timeout: 5_000 }).toBeGreaterThan(before + 100);
    await expect(bar).not.toHaveAttribute('data-from', from);
    // The window losing the focus gives the drag up: the dates are as they were and nothing was written.
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(bar).toHaveAttribute('data-from', '2026-12-02');
    await page.mouse.up();
    const stopped = await scroller.evaluate((el) => el.scrollLeft);
    await page.waitForTimeout(300);
    expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(stopped);
    expect(readFileSync(file, 'utf8')).toBe(text);
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});
