import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

// The drafts of the minutes belong to the vault of the hub they were typed in (task
// `hub-seite-entwuerfe-der-mitschrift-gehoeren-zum-vault-nicht`): this browser keeps them per vault the hub names. A
// draft kept for another vault, for a meeting of the same id, is neither shown nor written; the one kept for the vault
// the hub reads is written into the file by the real engine as soon as the meeting is read.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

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

/** The name of the vault the hub reads, as the page asks it. */
async function activeVault(page: Page): Promise<string> {
  return page.evaluate(async (token) => {
    const answer = await fetch('/api/vaults', { headers: { Authorization: `Bearer ${token}` } });
    return ((await answer.json()) as { active: string }).active;
  }, state().token);
}

/** `HH:MM` on the wall of this machine, `minutes` from now. */
function clock(minutes: number): { date: string; time: string } {
  const d = new Date(Date.now() + minutes * 60_000);
  const two = (n: number) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`, time: `${two(d.getHours())}:${two(d.getMinutes())}` };
}

test('a draft of the minutes kept for another vault is not written here; the one of this vault is', async ({ page }) => {
  const slug = 'drafts-vault-e2e-v01';
  const id = `lib.nvim/${slug}`;
  const dir = join(state().vault, 'lib.nvim', 'MEETINGS');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${slug}.md`);
  // On now (begun half an hour ago, an hour long): the page opens on the minutes.
  const start = clock(-30);
  writeFileSync(file, `---\ntitle: Drafts vault e2e v01\nstatus: planned\ndate: ${start.date}\ntime: "${start.time}"\nduration: 60m\n---\n\nOne browser test.\n\n## Protokoll\n`);
  try {
    const problems = await pair(page, '/');
    const vault = await activeVault(page);
    const other = `${vault}-other-e2e`;
    await page.evaluate(
      ({ id, vault, other }) => {
        localStorage.setItem(`tasks-desktop.minutes-drafts@${other}`, JSON.stringify({ [id]: [{ kind: 'text', text: 'Foreign draft v01', at: '08:00' }] }));
        localStorage.setItem(`tasks-desktop.minutes-drafts@${vault}`, JSON.stringify({ [id]: [{ kind: 'decision', text: 'Own draft v01', at: '08:05' }] }));
      },
      { id, vault, other },
    );
    await page.goto('/#view=calendar');
    await expect(page.getByRole('menubar')).toBeVisible();
    await page.locator(`.chip[data-meeting="${id}"]`).first().click();
    const dialog = page.locator('dialog.meeting-page');
    await expect(dialog.getByRole('tab', { name: 'In the meeting' })).toHaveAttribute('aria-selected', 'true');

    // The draft of this vault goes into the file, as it was typed; the foreign one never.
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toContain('Own draft v01');
    expect(readFileSync(file, 'utf8')).not.toContain('Foreign draft v01');
    await expect(dialog.locator('.drafts')).toHaveCount(0);
    await expect(dialog.getByText('Own draft v01')).toBeVisible();
    await expect(dialog.getByText('Foreign draft v01')).toHaveCount(0);
    const kept = await page.evaluate(
      ({ vault, other }) => [localStorage.getItem(`tasks-desktop.minutes-drafts@${vault}`), localStorage.getItem(`tasks-desktop.minutes-drafts@${other}`)],
      { vault, other },
    );
    expect(kept[0]).toBe('{}');
    expect(JSON.parse(kept[1] ?? '{}')).toEqual({ [id]: [{ kind: 'text', text: 'Foreign draft v01', at: '08:00' }] });
    await expectAccessible(page, 'the minutes after their drafts were written');
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});
