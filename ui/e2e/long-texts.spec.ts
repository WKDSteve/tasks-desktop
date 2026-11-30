import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';
import { chooseFromMenu } from './menu';

// Long texts and empty lists in the layout (task tasks-desktop/abnahme-lange-texte-und-leerzustaende-im-layout): a task
// whose title is 300 characters without a space and whose text holds a path of 200 characters. In the list, the board,
// the detail, the repos and the statistics the page does not scroll sideways, and neither text sticks out of a box
// that does not clip it (it wraps, or the box cuts it off with an ellipsis or scrolls it). A search that matches
// nothing shows the empty state of the list and of the board.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

async function pair(page: Page, path: string): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
}

const SLUG = 'lt-e2e-long';
const TITLE = `Lt${'e2e'.repeat(99)}X`;
const PATH = `src/${'deeper/'.repeat(27)}abc.lua`;

/** The page does not scroll sideways. */
async function noSideways(page: Page, where: string): Promise<void> {
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(wide, `${where}: the page scrolls sideways by ${wide} px`).toBeLessThanOrEqual(0);
}

/**
 * The element stays inside every box around it up to the first one that clips it (overflow other than visible): a box
 * that cuts it off or scrolls it is a choice of the layout, a text that runs over the edge of a box that does not is
 * the fault. Returns the box it sticks out of, or null.
 */
function sticksOut(text: Locator): Promise<string | null> {
  return text.evaluate((el) => {
    const r = el.getBoundingClientRect();
    for (let a = el.parentElement; a && a !== document.documentElement; a = a.parentElement) {
      if (getComputedStyle(a).overflowX !== 'visible') return null;
      const q = a.getBoundingClientRect();
      if (r.right > q.right + 1) return `${a.tagName.toLowerCase()}.${[...a.classList].join('.')} (${Math.round(r.right - q.right)} px)`;
    }
    return null;
  });
}

async function fits(page: Page, text: string, where: string): Promise<void> {
  const shown = page.getByText(text.slice(0, 30)).first();
  await expect(shown, `${where}: the text is shown`).toBeVisible();
  expect(await sticksOut(shown), `${where}: the text sticks out of`).toBeNull();
  await noSideways(page, where);
}

test('a title of 300 characters and a path of 200 without a space stay in their boxes; an empty list says so', async ({ page }) => {
  expect(TITLE.length).toBe(300);
  expect(PATH.length).toBe(200);
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${SLUG}.md`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(
    file,
    `---\ntitle: "${TITLE}"\nstatus: open\nkind: task\ncreated: 2026-11-30\nupdated: 2026-11-30\n---\n\nThe file \`${PATH}\` and once more without code: ${PATH}\n`,
  );
  try {
    await pair(page, '/');
    await chooseFromMenu(page, 'View', 'List');
    const search = page.getByRole('searchbox', { name: /search/i }).first();
    await search.fill(SLUG);
    await fits(page, TITLE, 'list');

    await chooseFromMenu(page, 'View', 'Board');
    await fits(page, TITLE, 'board');

    await chooseFromMenu(page, 'View', 'List');
    await page.getByText(TITLE.slice(0, 30)).first().click();
    await expect(page.getByText(PATH.slice(0, 30)).first()).toBeVisible();
    await fits(page, TITLE, 'detail: the title');
    await fits(page, PATH, 'detail: the path');
    await page.keyboard.press('Escape');

    await chooseFromMenu(page, 'View', 'Repos');
    await noSideways(page, 'repos');
    await page.goto('/#view=stats');
    await expect(page.getByRole('table', { name: 'The numbers per area' })).toBeVisible();
    await noSideways(page, 'statistics');

    // Empty: a search that matches nothing.
    await page.goto('/');
    await chooseFromMenu(page, 'View', 'List');
    await page
      .getByRole('searchbox', { name: /search/i })
      .first()
      .fill('zz-lt-e2e-nothing-matches');
    await expect(page.getByText('No task matches.')).toBeVisible();
    await noSideways(page, 'empty list');
    await chooseFromMenu(page, 'View', 'Board');
    await expect(page.getByText('Nothing here').first()).toBeVisible();
    await noSideways(page, 'empty board');
  } finally {
    removeFile(file);
  }
});
