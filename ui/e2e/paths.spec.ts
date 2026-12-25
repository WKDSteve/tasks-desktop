import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { closeToast } from './toast';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';
import { logLines } from './lines';
import { removeTree } from '../web/tmp.mjs';
import { closeOptions, openOptions } from './options';

// The view of the learning paths (`PathsView`) against the real hub and the real engine: the tree with its folding by
// keyboard, a point ticked by a finger, seen with its reason from the menu, a note, and a point promoted to a task the
// page then opens. Every rule is the engine's: the test reads what it wrote into the file.

test.use({ locale: 'en-US', hasTouch: true });

const state = (): { token: string; vault: string; config: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };

/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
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

/** How far the middle of the radio button of a label is from the middle of its text, in px. */
function radioOffset(label: Element): number {
  const text = document.createRange();
  text.selectNodeContents(label);
  text.setStartAfter(label.querySelector('input')!);
  const middle = (r: DOMRect): number => r.top + r.height / 2;
  return Math.abs(middle(text.getBoundingClientRect()) - middle(label.querySelector('input')!.getBoundingClientRect()));
}

/** The answer of the next write the page sends. */
function nextAnswer(page: Page): Promise<unknown> {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops', {
    timeout: WRITE_BUDGET,
  });
  answer.catch(() => undefined);
  return answer;
}

const PATH = (slug: string, title: string) => `---
title: ${title}
status: doing
---

A learning path of one browser test.

## Lernpunkte

- [ ] Lua e2e {#lua}
  - [x] [Manual e2e](https://www.lua.org/manual/5.4/) {#manual}
  - [ ] Metatables e2e {#meta}
  - [ ] Coroutines e2e {#co}
  - [ ] Compiler e2e ${slug} {#cc}
`;

test('a learning path: fold by keyboard, tick by finger, seen with a reason, a note, promote and open the task', async ({ page }) => {
  const slug = 'paths-e2e-p01';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e p01';
  writeFileSync(file, PATH(slug, title));
  let made: string | null = null;
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const tree = page.getByRole('list', { name: `Learning points of ${title}` });
    await expect(tree).toBeVisible();
    const point = (key: string) => tree.locator(`li[data-point="${key}"]`);
    await expect(point('manual')).toHaveAttribute('data-state', 'learned');
    // The parent has no mark of its own; its leaves do.
    await expect(point('lua').locator('button.mark')).toHaveCount(0);
    await expect(page.getByRole('img', { name: /^Progress of Path e2e p01: 1 learned · 0 seen · 0 not applicable · 3 open/ })).toBeVisible();
    // The link opens in a new tab without a referrer.
    const link = point('manual').getByRole('link', { name: 'Open the link of Manual e2e in a new tab' });
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /noreferrer/);
    await expectAccessible(page, 'the view of a learning path');

    // Folding by keyboard: the points below go, and come back.
    const fold = point('lua').getByRole('button', { name: 'Fold Lua e2e' });
    await fold.focus();
    await page.keyboard.press('Enter');
    await expect(point('meta')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(point('meta')).toBeVisible();

    // A finger ticks a point as learned: the engine writes the mark.
    let answer = nextAnswer(page);
    await point('meta').locator('button.mark').tap();
    await answer;
    await expect(point('meta')).toHaveAttribute('data-state', 'learned', { timeout: WRITE_BUDGET });
    expect(readFileSync(file, 'utf8')).toContain('- [x] Metatables e2e {#meta}');

    // Seen asks for a reason first; the engine writes it beside the mark.
    await point('co').locator('[data-choice="point"] summary').tap();
    await point('co').locator('[data-choice-id="seen"]').tap();
    const reason = point('co').getByLabel('Why was it not done?');
    await expect(reason).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(point('co').getByRole('alert')).toHaveText('A reason is needed.');
    await expectAccessible(page, 'a reason that is missing');
    await reason.fill('only chapter 1 needed');
    answer = nextAnswer(page);
    await page.keyboard.press('Enter');
    await answer;
    await expect(point('co')).toHaveAttribute('data-state', 'seen', { timeout: WRITE_BUDGET });
    await expect(point('co').locator('.reason')).toHaveText('Reason: only chapter 1 needed');

    // A note of a point, written by the engine into the tree.
    await point('meta').locator('[data-choice="point"] summary').tap();
    await point('meta').locator('[data-choice-id="note"]').tap();
    await point('meta').getByLabel('Note of Metatables e2e').fill('__index first');
    answer = nextAnswer(page);
    await point('meta').getByRole('button', { name: 'Save note' }).tap();
    await answer;
    await expect(point('meta').locator('.note')).toHaveText('__index first', { timeout: WRITE_BUDGET });
    expect(readFileSync(file, 'utf8')).toContain('__index first');

    // Promote: the engine makes the task, the page opens it. The message of the note lies over the choices at the right.
    await closeToast(page);
    await point('cc').locator('[data-choice="point"] summary').tap();
    answer = nextAnswer(page);
    await point('cc').locator('[data-choice-id="promote"]').tap();
    await answer;
    const float = page.getByRole('dialog', { name: 'Task' });
    await expect(float).toBeVisible({ timeout: WRITE_BUDGET });
    const text = readFileSync(file, 'utf8');
    const arrow = /Compiler e2e paths-e2e-p01 → (\S+)/.exec(text);
    expect(arrow, text).not.toBeNull();
    made = arrow![1]!;
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
    // The promoted task: the fixture clears ROADMAP/tasks as well, this is for a run that stops here.
    if (made) {
      const task = join(state().vault, made.split('/')[0]!, 'ROADMAP', 'tasks', `${made.split('/')[1]}.md`);
      if (existsSync(task)) removeFile(task);
    }
  }
});

test('ticking down a list by keyboard: the mark keeps the focus, no tick runs into a conflict, a closed field gives the focus back', async ({
  page,
}) => {
  const slug = 'paths-e2e-p02';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e p02';
  writeFileSync(file, PATH(slug, title));
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const tree = page.getByRole('list', { name: `Learning points of ${title}` });
    await expect(tree).toBeVisible();
    const point = (key: string) => tree.locator(`li[data-point="${key}"]`);
    const mark = (key: string) => point(key).locator('button.mark');

    // Enter on a mark ticks it; the mark is never switched off while the write runs, so the focus stays on it.
    await mark('meta').focus();
    let answer = nextAnswer(page);
    await page.keyboard.press('Enter');
    await answer;
    // The next point at once, while the path may still be read again: refused and said, or sent on the new version;
    // never sent on the version from before the first tick.
    await mark('co').focus();
    await page.keyboard.press('Enter');
    await expect(point('meta')).toHaveAttribute('data-state', 'learned', { timeout: WRITE_BUDGET });
    await expect(mark('meta')).not.toHaveAttribute('aria-disabled', 'true', { timeout: WRITE_BUDGET });
    await expect(mark('co')).not.toHaveAttribute('aria-disabled', 'true', { timeout: WRITE_BUDGET });
    if ((await point('co').getAttribute('data-state')) !== 'learned') {
      answer = nextAnswer(page);
      await page.keyboard.press('Enter');
      await answer;
    }
    await expect(point('co')).toHaveAttribute('data-state', 'learned', { timeout: WRITE_BUDGET });
    await expect(mark('co')).toBeFocused();
    await expect(page.locator('p.conflict')).toHaveCount(0);
    const text = readFileSync(file, 'utf8');
    expect(text).toContain('- [x] Metatables e2e {#meta}');
    expect(text).toContain('- [x] Coroutines e2e {#co}');

    // A note field closed by Escape gives the focus back to the menu of its point, not to the page.
    const menu = point('meta').locator('[data-choice="point"] summary');
    await menu.focus();
    await page.keyboard.press('Enter');
    await point('meta').locator('[data-choice-id="note"]').click();
    await expect(point('meta').getByLabel('Note of Metatables e2e')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(point('meta').locator('textarea')).toHaveCount(0);
    await expect(menu).toBeFocused();
    await expectAccessible(page, 'a learning path after ticking');
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('a path whose text starts with its learning points has no summary line (no checkbox, no {#key})', async ({ page }) => {
  // The engine's summary is the first paragraph; a list of learning points (tasks.nvim 93d87f9) and checkbox lines
  // (90397a6) are none. Before those fixes the line under the title read "- [ ] Summary e2e {#root}".
  const slug = 'paths-e2e-s01';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e s01';
  writeFileSync(file, `---\ntitle: ${title}\nstatus: doing\n---\n\n## Lernpunkte\n\n- [ ] Summary e2e {#root}\n  - [ ] Leaf e2e s01 {#leaf}\n`);
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await expect(page.getByRole('list', { name: `Learning points of ${title}` })).toBeVisible();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await expect(page.locator('.path p.summary')).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('XP and levels: a level reached is said once with its reward, granted on disk, and the switch hides it all', async ({ page }) => {
  const slug = 'paths-e2e-x01';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e x01';
  writeFileSync(
    file,
    `---\ntitle: ${title}\nstatus: doing\n---\n\n## Lernpunkte\n\n- [ ] XP e2e {#root}\n  - [x] One e2e {xp=20} {#one}\n  - [ ] Two e2e {xp=40} {#two}\n\n## Level\n\n- [ ] 20 XP · Starter e2e · Belohnung: Ice e2e\n- [ ] 60 XP · Pro e2e · Belohnung: Movie e2e\n`,
  );
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const tree = page.getByRole('list', { name: `Learning points of ${title}` });
    await expect(tree).toBeVisible();
    const point = (key: string) => tree.locator(`li[data-point="${key}"]`);
    await expect(page.getByRole('img', { name: `XP of ${title}: 20 of 60` })).toBeVisible();
    await expect(page.locator('p.level')).toHaveText('Level 1 (Starter e2e) · 40 XP to level 2');
    await expect(point('one').locator('.xp-point')).toHaveText('20 XP');
    // the level the path is first seen with is no news
    await expect(page.getByText(/reached in Path e2e x01/)).toHaveCount(0);
    await expectAccessible(page, 'a learning path with XP and levels');

    // ticking the last point reaches level 2: said once, with its reward
    let answer = nextAnswer(page);
    await point('two').locator('button.mark').click();
    await answer;
    await expect(page.getByText(`Level 2 reached in ${title}. Treat yourself: Movie e2e`)).toBeVisible({ timeout: WRITE_BUDGET });
    await expect(page.locator('p.level')).toHaveText('Level 2 (Pro e2e)');

    // granted: the mark of its line in ## Level
    answer = nextAnswer(page);
    await page.getByRole('button', { name: 'Mark the reward "Movie e2e" as granted' }).click();
    await answer;
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('- [x] 60 XP · Pro e2e · Belohnung: Movie e2e');
    await expect(page.locator('[data-reward="2"]')).toHaveCount(0, { timeout: WRITE_BUDGET });

    // opened again: no second notice
    await page.reload();
    await expect(page.getByRole('menubar')).toBeVisible();
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await expect(tree).toBeVisible();
    await expect(page.locator('p.level')).toHaveText('Level 2 (Pro e2e)');
    await expect(page.getByText(/reached in Path e2e x01/)).toHaveCount(0);

    // the switch of Options > Appearance hides XP, levels and rewards; the progress stays
    const defaults = await openOptions(page, 'look');
    await defaults.getByRole('checkbox', { name: 'XP, levels and rewards in learning paths' }).uncheck();
    await closeOptions(page);
    await expect(page.locator('p.level')).toHaveCount(0);
    await expect(page.locator('[data-xp]')).toHaveCount(0);
    await expect(tree.locator('.xp-point')).toHaveCount(0);
    await expect(page.getByRole('img', { name: /^Progress of Path e2e x01/ })).toBeVisible();
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('levels set in a form: written into ## Level with a badge, refused when they fall, and the XP of a promoted task', async ({ page }) => {
  const slug = 'paths-e2e-l01';
  const area = join(state().vault, 'lib.nvim', 'ROADMAP');
  const dir = join(area, 'paths', slug);
  mkdirSync(join(dir, 'assets', 'badges'), { recursive: true });
  writeFileSync(
    join(dir, 'assets', 'badges', 'star.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="gold"/></svg>',
  );
  const file = join(dir, `${slug}.md`);
  const taskSlug = 'paths-e2e-l01-task';
  const taskFile = join(area, 'tasks', `${taskSlug}.md`);
  const title = 'Path e2e l01';
  mkdirSync(join(area, 'tasks'), { recursive: true });
  writeFileSync(taskFile, `---\ntitle: Task e2e l01\nstatus: open\nxp: 10\n---\n\nPromoted from a point.\n`);
  writeFileSync(
    file,
    `---\ntitle: ${title}\nstatus: doing\n---\n\n## Lernpunkte\n\n- [ ] Levels e2e {#root}\n  - [x] First e2e {xp=60} {#first}\n  - [ ] Task e2e → lib.nvim/${taskSlug} {#t}\n`,
  );
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const tree = page.getByRole('list', { name: `Learning points of ${title}` });
    await expect(tree).toBeVisible();

    // the form: two levels, a badge of the path's assets/badges/, a reward for the whole path
    await page.getByRole('button', { name: 'Set levels and rewards …' }).click();
    const form = page.getByRole('form', { name: 'Levels and rewards of the path' });
    await expect(form).toBeVisible();
    await form.getByRole('button', { name: 'Add a level' }).click();
    await expect(form.locator('#level-threshold-0')).toHaveValue('50');
    await form.locator('#level-name-0').fill('Starter e2e');
    await form.locator('#level-badge-0').selectOption('assets/badges/star.svg');
    await form.locator('#level-reward-0').fill('Tea e2e');
    await form.getByRole('button', { name: 'Add a level' }).click();
    await expect(form.locator('#level-threshold-1')).toHaveValue('100');
    await form.getByRole('checkbox', { name: 'A reward when the whole path is done' }).check();
    await form.locator('#level-done-reward').fill('Trip e2e');
    await expectAccessible(page, 'the form of the levels of a path');
    let answer = nextAnswer(page);
    await form.getByRole('button', { name: 'Save levels' }).click();
    await answer;
    await expect
      .poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET })
      .toContain('## Level\n\n- [ ] 50 XP · Starter e2e · Badge assets/badges/star.svg · Belohnung: Tea e2e\n- [ ] 100 XP\n- [ ] Pfad fertig · Belohnung: Trip e2e\n');
    await expect(form).toHaveCount(0, { timeout: WRITE_BUDGET });
    // level 1 reached (60 XP): its badge beside the level and in the gallery, as an image
    await expect(page.locator('p.level')).toContainText('Level 1 (Starter e2e)', { timeout: WRITE_BUDGET });
    await expect(page.locator('[data-badge="1"] [data-asset]')).toBeVisible({ timeout: WRITE_BUDGET });
    await expect(page.locator('p.level .badge')).toBeVisible();

    // thresholds that fall: the engine refuses, the file stays, the form stays open with what was typed
    const before = readFileSync(file, 'utf8');
    await page.getByRole('button', { name: 'Edit levels and rewards …' }).click();
    await expect(form).toBeVisible();
    await form.locator('#level-threshold-1').fill('40');
    answer = nextAnswer(page);
    await form.getByRole('button', { name: 'Save levels' }).click();
    await answer;
    await expect(page.getByRole('alert').filter({ hasText: /must rise/ })).toBeVisible({ timeout: WRITE_BUDGET });
    await expect(form).toBeVisible();
    await expect(form.locator('#level-threshold-1')).toHaveValue('40');
    expect(readFileSync(file, 'utf8')).toBe(before);
    await form.getByRole('button', { name: 'Cancel' }).click();
    await expect(form).toHaveCount(0);

    // the XP of the promoted task: xp: of the task, through set
    const t = tree.locator('li[data-point="t"]');
    await expect(t.locator('.xp-point')).toHaveText('10 XP, from the task');
    await closeToast(page);
    await t.locator('[data-choice="point"] summary').click();
    await page.getByRole('button', { name: 'XP of the task …' }).click();
    const field = t.getByLabel(`XP of task lib.nvim/${taskSlug}`);
    await expect(field).toHaveValue('10');
    await field.fill('25');
    answer = nextAnswer(page);
    await field.press('Enter');
    await answer;
    await expect.poll(() => readFileSync(taskFile, 'utf8'), { timeout: WRITE_BUDGET }).toContain('xp: 25');
    await expect(t.locator('.xp-point')).toHaveText('25 XP, from the task', { timeout: WRITE_BUDGET });
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(dir);
    removeFile(taskFile);
  }
});

test('the head of a path set in a form: written into the frontmatter, a link that is none said, emptied fields removed', async ({ page }) => {
  const slug = 'paths-e2e-h01';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e h01';
  writeFileSync(
    file,
    `---\ntitle: ${title}\nstatus: doing\ntags: [rust]\nlinks: [https://example.org/a]\n---\n\n## Lernpunkte\n\n- [ ] Head e2e {#root}\n  - [ ] First e2e {#first}\n`,
  );
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await expect(page.getByRole('list', { name: `Learning points of ${title}` })).toBeVisible();

    await page.getByRole('button', { name: 'Edit title, status, project and more …' }).click();
    const form = page.getByRole('form', { name: 'Head of the path' });
    await expect(form).toBeVisible();
    await expect(form.locator('#path-head-title')).toHaveValue(title);
    await expect(form.locator('#path-head-status')).toHaveValue('doing');
    await expect(form.locator('#path-head-links')).toHaveValue('https://example.org/a');
    // the tags the engine hands out (capability path_tags)
    await expect(form.locator('#path-head-tags')).toHaveValue('rust');
    await expectAccessible(page, 'the form of the head of a path');

    // a link that is no web address: said, nothing sent
    const before = readFileSync(file, 'utf8');
    await form.locator('#path-head-links').fill('ftp://nope');
    await form.getByRole('button', { name: 'Save head' }).click();
    await expect(form.getByRole('alert')).toContainText('ftp://nope');
    expect(readFileSync(file, 'utf8')).toBe(before);

    // the change: only what changed is written
    await form.locator('#path-head-title').fill('Path e2e h01 renamed');
    await form.locator('#path-head-status').selectOption('parked');
    await form.locator('#path-head-links').fill('https://example.org/a, https://example.org/b');
    await form.locator('#path-head-icon').fill('🌙');
    await form.locator('#path-head-tags').fill('rust, on-workstation');
    const answer = nextAnswer(page);
    await form.getByRole('button', { name: 'Save head' }).click();
    await answer;
    // the keys the engine wrote, each line whole (the order of its keys is the engine's)
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('title: Path e2e h01 renamed\nstatus: parked\n');
    const written = readFileSync(file, 'utf8');
    expect(written).toContain('\nlinks: [https://example.org/a, https://example.org/b]\n');
    expect(written).toContain('\nicon: 🌙\n');
    expect(written).toContain('\ntags: [rust, on-workstation]\n');
    await expect(form).toHaveCount(0, { timeout: WRITE_BUDGET });
    await expect(page.locator(`button[data-path="lib.nvim/${slug}"]`)).toContainText('Path e2e h01 renamed', { timeout: WRITE_BUDGET });

    // emptied fields remove their keys
    await page.getByRole('button', { name: 'Edit title, status, project and more …' }).click();
    await expect(form).toBeVisible();
    await form.locator('#path-head-links').fill('');
    await form.locator('#path-head-icon').fill('');
    await form.locator('#path-head-tags').fill('');
    const second = nextAnswer(page);
    await form.getByRole('button', { name: 'Save head' }).click();
    await second;
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).not.toMatch(/links:|icon:|tags:/);
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test.describe('the menu of a point with a mouse', () => {
  test.use({ hasTouch: false });

  test('shows only in the row under the pointer, in the row with the focus and while open, in a place kept for it', async ({ page }) => {
    const slug = 'paths-e2e-p05';
    const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `${slug}.md`);
    const title = 'Path e2e p05';
    writeFileSync(file, PATH(slug, title));
    try {
      const problems = await pair(page, '/#view=paths');
      // Chrome takes any-pointer from the machine, not from the emulation: a machine with a touch screen shows every menu.
      const coarse = await page.evaluate(() => matchMedia('(hover: none), (any-pointer: coarse)').matches);
      test.skip(coarse, 'this machine has a touch screen: every menu is always there');
      await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
      const tree = page.getByRole('list', { name: `Learning points of ${title}` });
      await expect(tree).toBeVisible();
      const row = (key: string) => tree.locator(`li[data-point="${key}"] > .row`);
      const menu = (key: string) => row(key).locator('> [data-choice="point"]');
      await page.mouse.move(0, 0);
      await expect(menu('meta')).toHaveCSS('opacity', '0');
      await expect(menu('co')).toHaveCSS('opacity', '0');
      const before = await menu('meta').boundingBox();

      // The pointer over a row shows its menu, only there, and nothing moves.
      await row('meta').hover();
      await expect(menu('meta')).toHaveCSS('opacity', '1');
      await expect(menu('co')).toHaveCSS('opacity', '0');
      expect(await menu('meta').boundingBox()).toEqual(before);

      // The focus in a row shows it as well, without a pointer.
      await page.mouse.move(0, 0);
      await expect(menu('meta')).toHaveCSS('opacity', '0');
      await row('co').locator('button.mark').focus();
      await expect(menu('co')).toHaveCSS('opacity', '1');
      await expect(menu('meta')).toHaveCSS('opacity', '0');

      // An open menu stays there when the pointer leaves its row, even without the focus in it (a click in Safari does
      // not focus the button it opened).
      await row('meta').hover();
      await menu('meta').locator('summary').click();
      await expect(menu('meta').locator('[data-choice-id="note"]')).toBeVisible();
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.mouse.move(0, 0);
      await expect(menu('meta')).toHaveCSS('opacity', '1');
      await menu('meta').locator('summary').click();
      await expect(menu('meta').locator('[data-choice-id="note"]')).toBeHidden();
      expect(problems).toEqual([]);
    } finally {
      removeFile(file);
    }
  });
});

test('on a touch screen the menu of every point is there without a pointer', async ({ page }) => {
  const slug = 'paths-e2e-p06';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e p06';
  writeFileSync(file, PATH(slug, title));
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).tap();
    const tree = page.getByRole('list', { name: `Learning points of ${title}` });
    await expect(tree).toBeVisible();
    for (const key of ['meta', 'co', 'cc']) {
      await expect(tree.locator(`li[data-point="${key}"] > .row > [data-choice="point"]`)).toHaveCSS('opacity', '1');
    }
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('the text of a path stands above its tree as text, with its headings in order and nothing from it run', async ({ page }) => {
  const slug = 'paths-e2e-p07';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e p07';
  writeFileSync(
    file,
    `---
title: ${title}
status: doing
---

Why this path e2e p07 exists. <b>not bold</b> <img src=x onerror="window.__ran = true">

## Self check

What is a table in Lua?

## Lernpunkte

- [ ] Tables e2e p07 {#tables}
`,
  );
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const tree = page.getByRole('list', { name: `Learning points of ${title}` });
    await expect(tree).toBeVisible();
    const text = page.locator('[data-path-text]');
    await expect(text).toContainText('Why this path e2e p07 exists.');
    await expect(text).toContainText('<b>not bold</b>');
    await expect(text.getByRole('heading', { name: 'Self check', level: 4 })).toBeVisible();
    // The text is above the tree, and the points are not drawn in it a second time.
    await expect(text).not.toContainText('Tables e2e p07');
    expect(await text.evaluate((el, t) => !!(el.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING), await tree.elementHandle())).toBe(true);
    expect(await page.evaluate(() => (window as unknown as { __ran?: boolean }).__ran)).toBeUndefined();
    await expectAccessible(page, 'the text of a learning path above its tree');
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
  }
});

// Review of 7b02eaa9 and 8683e4ed: where a chip of a file beside the vault leads (file and page) and what "optional"
// means stood only in a `title`, out of reach of the keyboard, a finger and a screen reader.
test('the page of a book a reading point names and what optional means are reached by the keyboard, in both schemes', async ({ page }) => {
  const slug = 'paths-e2e-a01';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const title = 'Path e2e a01';
  writeFileSync(
    file,
    `---\ntitle: ${title}\nstatus: doing\n---\n\n## Lernpunkte\n\n- [ ] Root e2e a01 {#root}\n` +
      `  - [ ] Lesen e2e a01: [3.1 Prozess](../../Literatur/os-a01.pdf#page=132) · [Notes](https://example.org/a01) {#reading}\n` +
      `  - [ ] [Prozess e2e a01](https://de.wikipedia.org/wiki/Prozess_(Informatik)) {#wiki}\n` +
      `  - [ ] Bücher e2e a01 {optional} {#books}\n    - [ ] Buch e2e a01 {#book}\n`,
  );
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await expect(page.getByRole('list', { name: `Learning points of ${title}` })).toBeVisible();

    // the engine's count beside the parent leaves the optional group out and gives it apart (optional_node_progress)
    const root = page.locator('li[data-point="root"]');
    await expect(root.locator('.count').first()).toHaveText('0 learned · 0 seen · 0 not applicable · 2 open');
    await expect(root.locator('[data-optional-count]')).toHaveText(' · optional 0/1 learned');
    // the link of a point keeps a target with parentheses (the engine's `link`)
    await expect(page.locator('li[data-point="wiki"] .label a')).toHaveAttribute('href', 'https://de.wikipedia.org/wiki/Prozess_(Informatik)');

    // the chip is a button that names the file and the page once, in its name; the popup shows the same
    const where = 'os-a01.pdf, page 132 (a file the page does not open)';
    const chip = page.locator('li[data-point="reading"]').getByRole('button', { name: `3.1 Prozess, ${where}` });
    await expect(chip).toBeVisible();
    await expect(chip).not.toHaveAttribute('title', /./);
    await expect(chip).toHaveAccessibleDescription('');
    // the keyboard reaches the chip: the web link after it in the row hands the focus back
    await page.locator('li[data-point="reading"] a.chip').focus();
    await page.keyboard.press('Shift+Tab');
    await expect(chip).toBeFocused();
    const tip = page.getByRole('tooltip');
    await expect(tip).toBeVisible();
    await expect(tip).toContainText(where);
    await page.keyboard.press('Escape');
    // a finger on it shows the popup too
    await chip.tap();
    await expect(tip).toContainText(where);
    await page.keyboard.press('Escape');

    // the badge is a button whose one description is what optional means
    const badge = page.locator('li[data-point="books"]').getByRole('button', { name: 'optional', exact: true });
    await expect(badge).not.toHaveAttribute('title', /./);
    await expect(badge).toHaveAccessibleDescription(/^Counts for no progress/);
    await badge.focus();
    await expect(tip).toBeVisible();
    await expect(tip).toContainText('Counts for no progress');
    await expect(badge).toHaveAccessibleDescription(/^Counts for no progress[^]*path being finished$/);
    await page.keyboard.press('Escape');

    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `a reading point and an optional group, ${colorScheme}`);
    }
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    removeFile(file);
  }
});

test('a learning project stands above its paths in the learning plans and not in the project tree', async ({ page }) => {
  const roadmap = join(state().vault, 'lib.nvim', 'ROADMAP');
  const files: Record<string, string> = {
    [join(roadmap, 'projects', 'paths-e2e-course.md')]: '---\ntitle: Course e2e g01\nstatus: doing\nproject_kind: learning\n---\n\nA curriculum.\n\n## Lernpfade\n',
    [join(roadmap, 'projects', 'paths-e2e-work.md')]: '---\ntitle: Work e2e g01\nstatus: planning\n---\n\nA project of work.\n',
    [join(roadmap, 'paths', 'paths-e2e-g01.md')]: PATH('paths-e2e-g01', 'Path e2e g01').replace('status: doing\n', 'status: doing\nproject: lib.nvim/paths-e2e-course\n'),
    [join(roadmap, 'plans', 'paths-e2e-plan.md')]: '---\ntitle: Plan e2e g01\nstatus: doing\nproject: lib.nvim/paths-e2e-course\n---\n\nA plan of the course.\n',
    [join(roadmap, 'tasks', 'paths-e2e-own.md')]: '---\ntitle: Own e2e g01\nstatus: open\nproject: lib.nvim/paths-e2e-course\n---\n\nA task of the course itself.\n',
  };
  for (const folder of ['projects', 'paths', 'plans', 'tasks']) mkdirSync(join(roadmap, folder), { recursive: true });
  try {
    for (const [file, text] of Object.entries(files)) writeFileSync(file, text);
    const problems = await pair(page, '/#view=paths');
    const group = page.locator('[data-path-group="lib.nvim/paths-e2e-course"]');
    const pick = group.locator('button[data-path="lib.nvim/paths-e2e-g01"]');
    // The projects come with the snapshot: the watcher of the hub sees the new files, then the engine reads them.
    await expect(pick).toBeVisible({ timeout: WRITE_BUDGET });
    await expect(group.locator('summary')).toContainText('Course e2e g01');
    await expect(group.locator('summary')).toContainText('0 of 1 paths finished');
    await expectAccessible(page, 'a learning project above its paths');
    // the keyboard folds the project
    await group.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(pick).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(pick).toBeVisible();

    await page.goto('/#view=tree');
    const tree = page.getByRole('tree', { name: 'Project tree' });
    await expect(tree.getByRole('treeitem', { name: 'Work e2e g01' })).toBeVisible();
    await expect(tree.getByRole('treeitem', { name: 'Course e2e g01' })).toHaveCount(0);

    // its plan and its own task left the tree with it: the way to them is the page of the project
    await page.goto('/#view=paths');
    await group.getByRole('button', { name: 'Course e2e g01' }).click();
    await expect(page.locator('[data-project="lib.nvim/paths-e2e-course"]')).toBeVisible();
    await expect(page.locator('li[data-id="lib.nvim/paths-e2e-own"]').getByRole('button', { name: 'Own e2e g01' })).toBeVisible();
    const plan = page.locator('[data-plan="lib.nvim/paths-e2e-plan"]');
    await plan.getByRole('button', { name: 'Plan e2e g01', exact: true }).click();
    const chooser = page.locator('select').filter({ has: page.locator('option[value="lib.nvim/paths-e2e-plan"]') });
    await expect(chooser).toHaveValue('lib.nvim/paths-e2e-plan');
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    for (const file of Object.keys(files)) removeFile(file);
  }
});

test('a reading place opens in the viewer of the machine, once its folder is entered', async ({ page }) => {
  const slug = 'paths-e2e-h01';
  const title = 'Path e2e h01';
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  const books = join(state().config, '..', 'books-h01');
  mkdirSync(books, { recursive: true });
  writeFileSync(join(books, 'os h01.pdf'), '%PDF-1.4');
  const link = `${relative(dir, books).replaceAll('\\', '/')}/os%20h01.pdf#page=132`;
  writeFileSync(file, `---\ntitle: ${title}\nstatus: doing\n---\n\n## Lernpunkte\n\n- [ ] Lesen h01: [3.1 Prozess](${link}) und [web](https://example.org/h01) {#reading}\n`);
  const log = join(state().config, '..', 'editor.log');
  const pdfs = (): string[] => logLines(log).filter((line) => line.startsWith('pdf ') && line.includes('h01'));
  let entered = false;
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    const chip = page.locator('li[data-point="reading"] .chip.local');
    await expect(chip).toHaveAccessibleName(/a file the page does not open/);
    await chip.click();
    await expect(page.getByRole('alert').filter({ hasText: 'No folder is entered' })).toBeVisible();
    expect(pdfs()).toEqual([]);
    await closeToast(page);

    await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Reading places ...' }).click();
    const dialog = page.locator('dialog[data-reading]');
    await expect(dialog).toBeVisible();
    await expectAccessible(page, 'the dialog of the reading places');
    // the button and its text stand on one line (24 px of button beside a line of text: on the baseline it stood above)
    const viewer = dialog.locator('label.choice').first();
    expect(await viewer.evaluate(radioOffset)).toBeLessThan(2);
    await dialog.locator('[data-reading-new]').fill(books);
    await dialog.locator('[data-reading-add]').click();
    await dialog.locator('[data-reading-save]').click();
    entered = true;
    await expect(dialog).toBeHidden();
    await closeToast(page);

    await expect(chip).toHaveAccessibleName('3.1 Prozess, os h01.pdf, page 132 (opens in the viewer)');
    await expectAccessible(page, 'a reading place that opens');
    await chip.click();
    await expect.poll(() => pdfs().length).toBe(1);
    await expect(page.getByText('Turn to page 132')).toBeVisible();
    expect(problems).toEqual([]);
    expect(await violations(page)).toEqual([]);
  } finally {
    if (entered) {
      await page.request.post('/api/tasks/reading', {
        headers: { Authorization: `Bearer ${state().token}`, Origin: new URL(page.url()).origin },
        data: { folders: [], viewer: 'system' },
      });
    }
    removeFile(file);
    removeTree(books);
  }
});
