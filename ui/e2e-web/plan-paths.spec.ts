// A learning path as part of a plan (capability `path_plan`) in the single-file page, over the engine that runs in it:
// the plan shows its learning paths on a line of their own, an open one of an earlier stage as a hint, the head of a
// path sets plan and stage, and finishing the plan names the path that stays open. Light and dark, checked with axe.

import { expectAccessible } from '../e2e/a11y';
import { expect, isMachineFault, test } from './load-guard';
import { disk, openVault, vaultFiles, violations, watchPage } from './page';

const ROADMAP = 'lib.nvim/ROADMAP';
const DAYS = 'created: 2026-12-07\nupdated: 2026-12-07\n';
const path = (title: string, head = ''): string =>
  `---\ntitle: ${title}\nstatus: doing\n${head}${DAYS}---\n\nA learning path of the tests.\n\n## Lernpunkte\n\n- [x] Basics ${title} {#basics}\n- [ ] More ${title} {#more}\n`;
const PLAN = `${ROADMAP}/plans/web-lp-plan.md`;

const files = (): Record<string, string> => ({
  ...vaultFiles(),
  [PLAN]: `---\ntitle: Web lp plan\nstatus: doing\nareas: [lib.nvim]\nphase_order: [learn, build]\n${DAYS}---\n\nA plan of the tests.\n`,
  [`${ROADMAP}/tasks/web-lp-task.md`]: `---\ntitle: Web lp task\nstatus: open\nplan: lib.nvim/web-lp-plan\nphase: build\n${DAYS}---\n\nA task of the tests.\n`,
  [`${ROADMAP}/plans/web-lp-empty.md`]: `---\ntitle: Web lp empty\nstatus: doing\nareas: [lib.nvim]\nphase_order: []\n${DAYS}---\n\nA plan without tasks.\n`,
  [`${ROADMAP}/paths/web-lp-one.md`]: path('Web lp one', 'plan: lib.nvim/web-lp-plan\nphase: learn\n'),
  [`${ROADMAP}/paths/web-lp-two.md`]: path('Web lp two'),
  [`${ROADMAP}/paths/web-lp-left.md`]: path('Web lp left', 'plan: lib.nvim/web-lp-empty\n'),
});

test('a plan shows its learning paths, a path is put into a plan, and a finished plan names what stays open', async ({ page }, info) => {
  const seen = await watchPage(page);
  await openVault(page, files(), 'Web lp task');
  const plans = page.locator('.plan-select select');
  const line = page.locator('[data-plan-paths]');
  await page.getByRole('menuitem', { name: /^(Learning plans|Lernpläne)$/ }).click();
  await page.getByRole('menuitemradio', { name: /^(Learning paths|Lernpfade)$/ }).click();
  await page.locator('button[data-path="lib.nvim/web-lp-two"]').click({ timeout: 30_000 });

  // the head puts the second path into the stage of the work
  await page.locator('[data-head-open]').click();
  await expect(page.locator('#path-head-phase')).toBeDisabled();
  await page.locator('#path-head-plan').selectOption('lib.nvim/web-lp-plan');
  await page.locator('#path-head-phase').selectOption('build');
  await expectAccessible(page, 'the head of a path with its plan');
  await page.locator('[data-head-form] button[type="submit"]').click();
  await expect(page.locator('[data-path-plan]')).toContainText('Web lp plan', { timeout: 30_000 });
  const written = async () => (await disk(page))[`${ROADMAP}/paths/web-lp-two.md`] ?? '';
  await expect.poll(written).toMatch(/^plan: lib\.nvim\/web-lp-plan$/m);
  expect(await written()).toMatch(/^phase: build$/m);

  // from there into the plan: both paths, half learned each, and the one of the earlier stage as a hint
  await page.locator('[data-path-plan] button').click();
  await expect(plans).toHaveValue('lib.nvim/web-lp-plan');
  await expect(line.locator('[data-plan-paths-progress]')).toHaveText(/^0 (of|von) 2 .* · 50 %$/, { timeout: 30_000 });
  await expect(line.locator('button[data-path="lib.nvim/web-lp-two"]')).toContainText('Web lp two');
  await expect(line.locator('[data-plan-paths-earlier]')).toContainText('Web lp one');
  await expect(line.locator('[data-plan-paths-earlier]')).not.toContainText('Web lp two');
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await expectAccessible(page, `the learning paths of a plan, ${colorScheme}`);
    await page.screenshot({ path: info.outputPath(`plan-paths-${colorScheme}.png`) });
  }
  // a narrow window wraps the line instead of widening the page
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 390, height: 844 });
  await line.scrollIntoViewIfNeeded();
  await expect(line).toBeInViewport();
  expect(await line.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('plan-paths-narrow.png') });
  await page.setViewportSize(size);

  // a plan without tasks is finished by hand: the path that stays open is said before and after
  await plans.selectOption('lib.nvim/web-lp-empty');
  await page.locator('button', { hasText: /^(Finish the plan|Plan erledigen)/ }).click();
  const panel = page.locator('.close-panel');
  await expect(panel.locator('[data-paths-open]')).toContainText('lib.nvim/web-lp-left', { timeout: 30_000 });
  await panel.locator('button.primary').click();
  await expect(page.getByText(/^(Finished|Erledigt); .*lib\.nvim\/web-lp-left\.$/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => Object.keys(await disk(page)).includes(`${ROADMAP}/plans/web-lp-empty.md`)).toBe(false);
  expect(Object.keys(await disk(page))).toContain(`${ROADMAP}/paths/web-lp-left.md`);

  expect(seen.errors.filter((text) => !isMachineFault(text))).toEqual([]);
  expect(await violations(page)).toEqual([]);
});
