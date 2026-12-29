import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { goTo, goToArea, menuTab, railItem, viewTab, viewTabs } from './menu';
import { removeFile } from './hub';

// The area Office of the rail against the real hub and engine: its tabs, the button that makes what its tab shows, the
// same in the menu Work, the list of the meetings and its filters.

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

test('Office: its tabs with their links, the button of each tab, and nothing of it left among the tasks', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await expect(viewTab(page, 'Meetings')).toHaveCount(0);
  await goToArea(page, 'office');
  const tabs = viewTabs(page).getByRole('tab');
  await expect(tabs).toHaveText(['Time', 'Meetings', 'Worktime', 'Reminders', 'Contacts']);
  await expect(viewTab(page, 'Time')).toHaveAttribute('href', /#view=calendar/);
  await expect(page).toHaveURL(/#view=calendar/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Time: Calendar');
  await expect(railItem(page, 'office')).toHaveAttribute('aria-current', 'page');
  // What a tab makes stands at the end of the strip; Worktime has its own "New entry", a reminder is made on a task.
  const make = page.locator('[data-new-here]');
  for (const [tab, label] of [
    ['Time', 'New meeting'],
    ['Meetings', 'New meeting'],
    ['Worktime', null],
    ['Reminders', null],
    ['Contacts', 'New contact'],
  ] as const) {
    await viewTab(page, tab).click();
    await expect(viewTab(page, tab)).toHaveAttribute('aria-selected', 'true');
    if (label === null) await expect(make).toHaveCount(0);
    else await expect(make).toContainText(label);
  }
  expect(problems).toEqual([]);
});

test('New meeting: the entry of the menu Work and the button of the tab open the form of a meeting', async ({ page }) => {
  await pair(page, '/#view=list');
  const form = page.getByRole('dialog', { name: 'New meeting' });
  await menuTab(page, 'Work').click();
  await page.getByRole('menuitem', { name: 'New meeting ...' }).click();
  await expect(form).toBeVisible();
  // The focus is on the explanation beside the title: the first Escape takes its popup away, the next closes the form.
  await expect(async () => {
    await page.keyboard.press('Escape');
    await expect(form).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
  await goTo(page, 'Meetings');
  await page.locator('[data-new-here="meetings"]').click();
  await expect(form).toBeVisible();
});

/** A day `offset` days from today on the wall of this machine, `YYYY-MM-DD`. */
function day(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

test('Meetings: the parts of the list, the mark on a past one, the filter, a row opens the meeting, accessible', async ({ page }) => {
  const dir = join(state().vault, 'lib.nvim', 'MEETINGS');
  mkdirSync(dir, { recursive: true });
  const files = [
    ['off-e2e-today', 'Off e2e today', day(0)],
    ['off-e2e-past', 'Off e2e past', day(-3)],
    ['off-e2e-later', 'Off e2e later', day(30)],
  ] as const;
  for (const [slug, title, date] of files) writeFileSync(join(dir, `${slug}.md`), `---
title: ${title}
status: planned
date: ${date}
time: "10:00"
---

A meeting of one browser test.
`);
  try {
    const problems = await pair(page, '/#view=meetings');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Meetings');
    await expect(page.locator('[data-part="today"] [data-meeting="lib.nvim/off-e2e-today"]')).toBeVisible();
    await expect(page.locator('[data-part="later"] [data-meeting="lib.nvim/off-e2e-later"]')).toBeVisible();
    const past = page.locator('[data-part="past"] [data-meeting="lib.nvim/off-e2e-past"]');
    await expect(past).toBeVisible();
    await expect(past.locator('[data-followup]')).toBeVisible();
    await expectAccessible(page, 'the list of the meetings');

    await page.locator('[data-meetings-search]').fill('off e2e later');
    await expect(page.locator('[data-meeting="lib.nvim/off-e2e-today"]')).toHaveCount(0);
    await page.locator('[data-meetings-search]').fill('zzz-no-such-meeting-zzz');
    await expect(page.locator('[data-meetings-empty]')).toBeVisible();
    await page.locator('[data-meetings-search]').fill('off e2e later');
    await page.locator('[data-meeting="lib.nvim/off-e2e-later"]').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    expect(problems).toEqual([]);
  } finally {
    for (const [slug] of files) removeFile(join(dir, `${slug}.md`));
  }
});
