import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The page of an overview project (capability `project_includes`) against the real hub and the real engine: the
// projects it includes, one of them finished and one that does not exist, and the sum. One path lies below two of the
// projects, so the engine's sum is not that of the rows.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

const A = 'lib.nvim';
const id = (slug: string) => `${A}/${slug}`;
const head = (fields: string) => `---\n${fields}\ncreated: 2026-12-20\nupdated: 2026-12-20\n---\n\n`;
const tree = (slug: string, learned: boolean) => `## Lernpunkte\n\n- [${learned ? 'x' : ' '}] Inc e2e ${slug} one {#one}\n- [ ] Inc e2e ${slug} two {#two}\n`;
const project = (title: string, more = '') => head(`title: ${title}\nstatus: doing\nareas: [${A}]\nphase_order: []${more}`);

const FILES: Record<string, string> = {
  [`${A}/ROADMAP/projects/inc-e2e-top.md`]: project(
    'INC e2e technology',
    `\nincludes: [${['inc-e2e-electronics', 'inc-e2e-circuits', 'inc-e2e-old', 'inc-e2e-nowhere'].map(id).join(', ')}]`,
  ),
  // Circuits is below the overview by itself and below electronics: its path is in both rows, once in the sum.
  [`${A}/ROADMAP/projects/inc-e2e-electronics.md`]: project('INC e2e electronics', `\nincludes: [${id('inc-e2e-circuits')}]`),
  [`${A}/ROADMAP/projects/inc-e2e-circuits.md`]: project('INC e2e circuits'),
  [`${A}/Backlog/FEATURES/2026-12-20_inc-e2e-old.md`]: head(`title: INC e2e old\nstatus: done\nclosed_kind: project`),
  [`${A}/ROADMAP/paths/inc-e2e-a.md`]: head(`title: INC e2e path a\nstatus: doing\nproject: ${id('inc-e2e-electronics')}`) + tree('a', false),
  [`${A}/ROADMAP/paths/inc-e2e-b.md`]: head(`title: INC e2e path b\nstatus: doing\nproject: ${id('inc-e2e-circuits')}`) + tree('b', true),
};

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

test('an overview project shows the projects it includes and their sum, and they say what they are part of', async ({ page }) => {
  const made: string[] = [];
  for (const [path, text] of Object.entries(FILES)) {
    const file = join(state().vault, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    made.push(file);
  }
  try {
    const problems = await pair(page, '/#view=plan');
    const which = page.getByRole('combobox', { name: 'Project', exact: true });
    await expect(which.locator('option', { hasText: 'INC e2e technology' })).toHaveCount(1, { timeout: 15_000 });
    await which.selectOption({ label: 'INC e2e technology' });
    const part = (slug: string) => page.locator(`[data-part="${id(slug)}"]`);
    await expect(part('inc-e2e-electronics')).toContainText('0/2 learning paths');
    await expect(part('inc-e2e-circuits')).toContainText('0/1 learning paths');
    await expect(part('inc-e2e-old')).toContainText('finished');
    await expect(part('inc-e2e-nowhere')).toContainText('unknown');
    await expect(page.locator('[data-sum]')).toContainText('0/2 learning paths');
    await expectAccessible(page, 'the page of an overview project');
    if (process.env.INC_SHOT) await page.screenshot({ path: process.env.INC_SHOT });

    // On a narrow page nothing runs over the edge.
    await page.setViewportSize({ width: 420, height: 800 });
    await expect(part('inc-e2e-electronics')).toBeVisible();
    expect(await part('inc-e2e-electronics').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });

    await part('inc-e2e-circuits').getByRole('button', { name: 'INC e2e circuits' }).click();
    const above = page.locator('[data-included-by]');
    await expect(above).toContainText('INC e2e electronics');
    await above.getByRole('button', { name: 'INC e2e technology' }).click();
    await expect(page.locator('[data-sum]')).toBeVisible();
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    for (const file of made) removeFile(file);
  }
});
