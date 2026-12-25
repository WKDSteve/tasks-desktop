import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import { removeTree } from '../web/tmp.mjs';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { aiDesktopDoubleIn } from './ai-desktop';
import { STATE } from './global';
import { origin, removeFile } from './hub';

// A badge for a level of a learning path, drawn by ai-desktop (a stand-in here) from a few words, against the real hub
// and the real engine: only the words go out, the proposal is a picture from an address of the page, Reject leaves
// nothing, and an accepted picture lies below `assets/badges/` of the path only after the levels are saved. The engine
// stores a badge with the capability `attach_badge`; an engine before it shows no button, which is then all this reads.

test.use({ locale: 'en-US' });

const WRITE_BUDGET = 15_000;
const state = (): { token: string; vault: string; config: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };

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

/** One picture of `form` per width (wide, narrow) and colour scheme, attached as `<name>-<width>-<scheme>`. */
async function shots(page: Page, form: Locator, testInfo: TestInfo, name: string): Promise<void> {
  const before = page.viewportSize();
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 1400 });
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await form.scrollIntoViewIfNeeded();
      await testInfo.attach(`${name}-${width}-${colorScheme}`, { body: await form.screenshot(), contentType: 'image/png' });
    }
  }
  await page.emulateMedia({ colorScheme: 'light' });
  if (before) await page.setViewportSize(before);
}

const JOB = '0123456789abcdef';
const STAR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><title>e2e star</title><circle cx="5" cy="5" r="4" fill="#c8a000"/></svg>';

test('a badge drawn by ai-desktop: shown as a picture, nothing kept on Reject, stored with the levels on Save', async ({ page }, testInfo) => {
  const tag = Date.now().toString(36);
  const slug = `badge-e2e-${tag}`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  const file = join(dir, `${slug}.md`);
  // Attaching the picture turns the path into its folder form.
  const folder = join(dir, slug);
  const badges = join(folder, 'assets', 'badges');
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    file,
    `---\ntitle: Badge ${tag}\nstatus: doing\nareas: [lib.nvim]\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nTo know it.\n\n## Lernpunkte\n\n- [ ] First of ${tag} {#first}\n`,
  );
  let taken = 0;
  const ai = await aiDesktopDoubleIn(state().config, (_, path) => {
    if (path === '/jobs') return { status: 201, body: { job_id: JOB, status: 'running', private: true } };
    if (path === `/jobs/${JOB}`) {
      return { status: 200, body: { id: JOB, source: 'tasks-desktop', kind: 'image', status: 'done', image: { schema: 'ai-desktop-image/1', state: 'ready', format: 'svg', media_type: 'image/svg+xml', bytes: STAR.length } } };
    }
    if (path === `/jobs/${JOB}/image/accept`) {
      taken += 1;
      return { status: 200, body: { job_id: JOB, image: { schema: 'ai-desktop-image/1', state: 'accepted', format: 'svg' }, data: Buffer.from(STAR).toString('base64') } };
    }
    return { status: 404, body: { error: { message: 'no such route' } } };
  });
  try {
    const problems = await pair(page, '/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${slug}"]`).click();
    await page.locator('[data-levels-open]').click();
    const form = page.locator('[data-levels-form]');
    await form.getByRole('button', { name: 'Add a level' }).click();
    await form.getByRole('textbox', { name: 'Threshold' }).fill('10');
    const opener = form.getByRole('button', { name: 'Have ai-desktop draw a badge for level 1' });

    const hello = (await (await page.request.get(`${origin()}/api/tasks/hello`)).json()) as { engine?: { capabilities?: string[] | null } };
    if (!hello.engine?.capabilities?.includes('attach_badge')) {
      // An engine that stores no badge: the button is not there, and neither is a sentence about ai-desktop.
      await expect(opener).toHaveCount(0);
      await expect(form.locator('[data-badge-no-ai]')).toHaveCount(0);
      test.skip(true, 'the engine of this run has no attach_badge yet: the button is rightly not there');
    }

    await opener.click();
    const panel = form.getByRole('group', { name: 'Have a badge drawn for level 1' });
    await panel.getByRole('textbox', { name: 'What should the badge show?' }).fill(`a golden star ${tag}`);
    await testInfo.attach('badge-prompt', { body: await form.screenshot(), contentType: 'image/png' });
    await panel.getByRole('button', { name: 'Draw', exact: true }).click();
    const proposal = panel.getByRole('img', { name: 'Proposal for the badge of level 1' });
    await expect(proposal).toBeVisible({ timeout: 15_000 });
    // Only the words went out, as a job that draws; the picture is an address of the page, drawn (not broken).
    expect(ai.seen.find((r) => r.path === '/jobs')?.body).toMatchObject({ kind: 'image', mode: 'run', markdown: `a golden star ${tag}`, task_id: `lib.nvim/${slug}`, image: { style: 'badge' } });
    expect(await proposal.getAttribute('src')).toMatch(/^blob:/);
    await expect.poll(() => proposal.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(true);
    await expect(panel.locator('a, svg, iframe, object, embed')).toHaveCount(0);
    expect(taken).toBe(1);
    await shots(page, form, testInfo, 'badge-proposal');
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `the proposal of a badge, ${colorScheme}`);
    }

    // Reject: the proposal goes, nothing lies in the path.
    await panel.getByRole('button', { name: 'Reject' }).click();
    await expect(panel).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(existsSync(folder)).toBe(false);

    // Again, and Accept: the picture stands in the row, and still nothing is written.
    await opener.click();
    await panel.getByRole('textbox', { name: 'What should the badge show?' }).fill(`a golden star ${tag}`);
    await panel.getByRole('button', { name: 'Draw', exact: true }).click();
    await panel.getByRole('button', { name: 'Accept' }).click();
    await expect(panel).toHaveCount(0);
    const select = form.getByRole('combobox', { name: 'Badge' });
    await expect(select).toBeFocused();
    await expect(select).toHaveValue(/^assets\/badges\/badge-[0-9a-f]{8}\.svg$/);
    const name = (await select.inputValue()).slice('assets/badges/'.length);
    await expect(select.locator('option:checked')).toHaveText(`${name} (new, not stored yet)`);
    await expect(form.locator('[data-badge-fresh]')).toBeVisible();
    expect(existsSync(folder)).toBe(false);
    expect(readFileSync(file, 'utf8')).not.toContain('## Level');
    await shots(page, form, testInfo, 'badge-accepted');
    await expectAccessible(page, 'the levels with a badge that is not stored yet');

    // Save: the picture is stored below assets/badges/ of the path, and the level names it.
    await form.getByRole('button', { name: 'Save levels' }).click();
    const moved = join(folder, `${slug}.md`);
    await expect.poll(() => existsSync(join(badges, name)), { timeout: WRITE_BUDGET }).toBe(true);
    expect(readFileSync(join(badges, name), 'utf8')).toBe(STAR);
    expect(readdirSync(badges)).toEqual([name]);
    await expect.poll(() => (existsSync(moved) ? readFileSync(moved, 'utf8') : ''), { timeout: WRITE_BUDGET }).toMatch(new RegExp(`## Level\\n\\n- \\[ \\] 10 XP · Badge assets/badges/${name.replace('.', '\\.')}\\n`));
    await expect(form).toHaveCount(0, { timeout: WRITE_BUDGET });
    expect(problems).toEqual([]);
  } finally {
    await ai.close();
    removeFile(file);
    removeTree(folder);
  }
});
