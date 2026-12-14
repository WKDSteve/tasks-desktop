import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';
import { chooseFromMenu } from './menu';

// The meetings of the calendar with the mouse and with real meetings (task
// tasks-desktop/abnahme-meetings-kalender-woche-tag-ziehen-zeitleisten-raute): meetings-calendar.spec.ts moves them with
// the keys, the unit tests lay them out; here the pointer does it in the browser. The month shows the cover of a
// meeting as a 16 px picture; the week puts two overlapping meetings side by side with a sign; the day shows the
// place, the link to join and the number of participants, and the line of now where now is; the timeline puts a
// diamond with the picture on the row of each task of a meeting, lights them all up under the pointer, and gives a
// meeting without a task a row "Meetings"; in the week a drag moves a meeting (into another column too), its lower edge
// changes its length, and a drag over empty time opens the form with that day, beginning and length.

test.use({ locale: 'en-US', viewport: { width: 1400, height: 1500 } });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const WRITE_BUDGET = 15_000;
const PX_PER_MIN = 0.8;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

function nextAnswer(page: Page): Promise<unknown> {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/tasks/ops', {
    timeout: WRITE_BUDGET,
  });
  answer.catch(() => undefined);
  return answer;
}

/** A day on the wall of this machine, `YYYY-MM-DD`, `n` days from today. */
function day(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Press the mouse in the middle of `from`, move it by `dx`, `dy` in steps, let go. */
async function dragBy(page: Page, from: Locator, dx: number, dy: number): Promise<void> {
  // The grid scrolls to the hour of now: in the evening a block of the morning stands half above the edge of the
  // scroller, and a press near its top lands outside it (red 8 of 8 at 21:00). Bring it wholly into view first.
  await from.scrollIntoViewIfNeeded();
  const box = await from.boundingBox();
  if (!box) throw new Error('nothing to drag');
  const x = box.x + box.width / 2;
  const y = box.y + Math.min(box.height / 2, 8);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 5 });
  await page.mouse.move(x + dx, y + dy, { steps: 5 });
  await page.mouse.up();
}

const A = 'lib.nvim';
const head = (fields: string) => `---\n${fields}\ncreated: 2026-11-30\nupdated: 2026-11-30\n---\n\n`;

test('meetings with the mouse: a picture in the month, overlap, the day, diamonds on the timeline, drag, edge and empty time', async ({ page }) => {
  const vault = state().vault;
  const meetings = join(vault, A, 'MEETINGS');
  const tasks = join(vault, A, 'ROADMAP', 'tasks');
  const folderA = join(meetings, 'mm-e2e-a');
  mkdirSync(join(folderA, 'assets', 'images'), { recursive: true });
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(folderA, 'assets', 'images', 'cover.png'), PNG);
  const fileA = join(folderA, 'mm-e2e-a.md');
  writeFileSync(
    fileA,
    head(
      `title: MM e2e a\nstatus: planned\ndate: ${day(0)}\ntime: "10:00"\nduration: 1h\nlocation: Room 9\nonline: https://meet.example/mm\ncover: assets/images/cover.png\ntasks: [${A}/mm-e2e-t1, ${A}/mm-e2e-t2]`,
    ) + '## Teilnehmer\n\n- [x] Ann\n- [x] Bob\n- [ ] Cid\n',
  );
  const fileB = join(meetings, 'mm-e2e-b.md');
  writeFileSync(fileB, head(`title: MM e2e b\nstatus: planned\ndate: ${day(0)}\ntime: "10:30"\nduration: 1h`) + 'It overlaps a.\n');
  const fileC = join(meetings, 'mm-e2e-c.md');
  writeFileSync(fileC, head(`title: MM e2e c\nstatus: planned\ndate: ${day(1)}\ntime: "16:00"\nduration: 30m`) + 'No task.\n');
  const taskFiles = ['mm-e2e-t1', 'mm-e2e-t2'].map((slug) => {
    const file = join(tasks, `${slug}.md`);
    writeFileSync(file, head(`title: MM e2e ${slug}\nstatus: open\nkind: task\nstart: ${day(-1)}\ndue: ${day(3)}`) + 'A bar.\n');
    return file;
  });
  const idA = `${A}/mm-e2e-a`;
  const idB = `${A}/mm-e2e-b`;
  const idC = `${A}/mm-e2e-c`;
  try {
    const problems = await pair(page, '/#view=calendar');

    // The month: the chip of a carries its cover as a picture of 16 px.
    const chipA = page.locator(`.chip[data-meeting="${idA}"]`);
    await expect(chipA).toBeVisible();
    const thumb = chipA.locator('img');
    await expect(thumb).toHaveAttribute('src', /^blob:/);
    expect(await thumb.evaluate((img) => Math.round(img.getBoundingClientRect().width))).toBe(16);

    // The week: a and b overlap, stand side by side and carry the sign.
    await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
    const grid = page.locator('[data-timegrid="week"]');
    const blockA = grid.locator(`.block[data-meeting="${idA}"]`);
    const blockB = grid.locator(`.block[data-meeting="${idB}"]`);
    await expect(blockA).toBeVisible();
    await expect(blockB).toBeVisible();
    await expect(blockA.locator('[data-conflict]')).toContainText('⚠');
    await expect(blockB.locator('[data-conflict]')).toContainText('⚠');
    const [ra, rb] = [await blockA.boundingBox(), await blockB.boundingBox()];
    expect(ra && rb && (ra.x + ra.width <= rb.x + 1 || rb.x + rb.width <= ra.x + 1), 'side by side, not on top of each other').toBe(true);

    // The day: the place, the link to join and the participants in the block; the line of now where now is.
    await page.getByRole('combobox', { name: 'Show' }).selectOption('day');
    const dayGrid = page.locator('[data-timegrid="day"]');
    const dayA = dayGrid.locator(`.block[data-meeting="${idA}"]`);
    await expect(dayA).toContainText('Room 9');
    await expect(dayA).toContainText('3 participants');
    await expect(dayA.locator('a.join')).toHaveAttribute('href', 'https://meet.example/mm');
    const now = dayGrid.locator('[data-now]');
    await expect(now).toHaveCount(1);
    const at = new Date();
    const expected = (at.getHours() * 60 + at.getMinutes()) * PX_PER_MIN;
    const top = await now.evaluate((el) => parseFloat(getComputedStyle(el).top));
    expect(Math.abs(top - expected), `the line of now at ${top} px, now is ${expected} px`).toBeLessThanOrEqual(2 * PX_PER_MIN);

    // The timeline: a diamond with the picture on the row of each task of a; the pointer on one lights up both; c has
    // no task and stands in a row "Meetings".
    await chooseFromMenu(page, 'Office', 'Timeline');
    const diamondsA = page.locator(`.diamond[data-meeting="${idA}"]`);
    await expect(diamondsA).toHaveCount(2);
    await expect(diamondsA.first().locator('img')).toHaveAttribute('src', /^blob:/);
    await expect(diamondsA.last().locator('img')).toHaveAttribute('src', /^blob:/);
    await diamondsA.first().hover();
    await expect(diamondsA.nth(0)).toHaveClass(/hot/);
    await expect(diamondsA.nth(1)).toHaveClass(/hot/);
    await expect(page.locator('[data-meetings-row]').filter({ hasText: 'Meetings' }).first()).toBeVisible();
    await expect(page.locator(`.diamond[data-meeting="${idC}"]`)).toHaveCount(1);
    await page.mouse.move(2, 2);

    // The week again: a dragged an hour down and into another column.
    await page.goto('/#view=calendar');
    await page.getByRole('combobox', { name: 'Show' }).selectOption('week');
    await expect(blockA).toBeVisible();
    const cols = await grid
      .locator('[data-col]')
      .evaluateAll((els) => els.map((el) => ({ day: el.getAttribute('data-col') ?? '', x: el.getBoundingClientRect().x })));
    const here = cols.findIndex((c) => c.day === day(0));
    expect(here).toBeGreaterThanOrEqual(0);
    const from = cols[here];
    const to = cols[here < cols.length - 1 ? here + 1 : here - 1];
    if (!from || !to) throw new Error('the week has no column beside today');
    let answer = nextAnswer(page);
    await dragBy(page, blockA.locator('.open'), to.x - from.x, 60 * PX_PER_MIN);
    await answer;
    await expect.poll(() => readFileSync(fileA, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(new RegExp(`date: "?${to.day}`));
    expect(readFileSync(fileA, 'utf8')).toMatch(/time: "?11:00/);
    expect(readFileSync(fileA, 'utf8')).toMatch(/duration: 1h\b/);

    // Its lower edge half an hour down: the length.
    const moved = grid.locator(`.block[data-meeting="${idA}"]`);
    await expect(moved).toHaveCSS('top', `${660 * PX_PER_MIN}px`, { timeout: WRITE_BUDGET });
    answer = nextAnswer(page);
    await dragBy(page, moved.locator('[data-resize]'), 0, 30 * PX_PER_MIN);
    await answer;
    await expect.poll(() => readFileSync(fileA, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/duration: 1h30m/);
    // The page holds every drag while a write is on its way (`app.locked`; the press over empty time is let go
    // silently then), and that lasts past the answer and the file (the list is read again): the edge of a block is
    // drawn only when it is over (`canMove` of TimeGrid). Red 2 of 8 times without this wait (CI 46644585715).
    await expect(moved.locator('[data-resize]')).toBeAttached({ timeout: WRITE_BUDGET });

    // Over empty time, from 18:00 an hour and a half down: the form with that day, beginning and length.
    // 17:00 on top of the scroller, whatever hour now is, so 18:00 to 19:30 is in view (measured after the scroll)
    await grid.locator('.scroll').evaluate((el, top) => (el.scrollTop = top), 17 * 60 * PX_PER_MIN);
    const col = grid.locator(`[data-col="${day(0)}"]`);
    const box = await col.boundingBox();
    if (!box) throw new Error('no column of today');
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 18 * 60 * PX_PER_MIN + 1);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 19 * 60 * PX_PER_MIN, { steps: 5 });
    await page.mouse.move(x, box.y + 19.5 * 60 * PX_PER_MIN - 1, { steps: 5 });
    await page.mouse.up();
    const form = page.getByRole('dialog', { name: 'New meeting' });
    await expect(form).toBeVisible();
    await expect(form.getByLabel('Date')).toHaveValue(day(0));
    await expect(form.getByLabel('Begins')).toHaveValue('18:00');
    await expect(form.getByRole('textbox', { name: 'Duration' })).toHaveValue('1h30m');
    await page.keyboard.press('Escape');

    expect(problems).toEqual([]);
  } finally {
    for (const file of [fileB, fileC, ...taskFiles]) if (existsSync(file)) removeFile(file);
    if (existsSync(folderA)) removeFile(folderA);
  }
});
