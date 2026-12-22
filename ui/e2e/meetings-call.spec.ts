import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeTree } from '../web/tmp.mjs';

// The call of a meeting against the real hub and the real engine (capability `meeting_call_files`): in the tab Result
// the online meeting has its own section; its transcript (a file below `assets/transcripts/`) is read through the hub
// (`meeting/transcript`) and shown as lines with their times; the summary taken from it is written as
// `## Zusammenfassung`; a chosen recording and a chosen transcript are attached into their folders and named in the
// meeting. Every rule is the engine's: the test reads what it wrote into the files.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

/** How long a write may take to be answered (the engine's 5 s for a call, and a call it may wait behind). */
const WRITE_BUDGET = 15_000;

const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Rick>Hello all, call e2e.</v>\n\n00:01:05.000 --> 00:01:07.000\nWe ship in March.\n';
/** The first bytes of an MP4 (`ftyp` at 4): the hub checks them against the ending. */
const MP4 = Buffer.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0, 0, 0, 0]);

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

function nextAnswer(page: Page, path = '/api/tasks/ops'): Promise<unknown> {
  const answer = page.waitForResponse((r) => r.request().method() === 'POST' && new URL(r.url()).pathname === path, { timeout: WRITE_BUDGET });
  answer.catch(() => undefined);
  return answer;
}

test('the call of a meeting: its transcript read as lines, the summary taken from it, a recording and a transcript attached', async ({ page }) => {
  test.slow();
  // over at 10:00 of the page's today: the page opens on the tab Result
  const today = '2026-11-11';
  await page.clock.setFixedTime(new Date(`${today}T10:00:00Z`));
  const folder = join(state().vault, 'lib.nvim', 'MEETINGS', 'call-e2e-m01');
  mkdirSync(join(folder, 'assets', 'transcripts'), { recursive: true });
  const file = join(folder, 'call-e2e-m01.md');
  writeFileSync(
    file,
    `---\ntitle: Call e2e m01\nstatus: planned\ndate: ${today}\ntime: "06:00"\nduration: 30m\nonline: https://zoom.us/j/123\ntranscript: assets/transcripts/call.vtt\n---\n\nThe call.\n`,
  );
  writeFileSync(join(folder, 'assets', 'transcripts', 'call.vtt'), VTT);
  try {
    const problems = await pair(page, '/#view=calendar');
    await page.locator('.chip[data-meeting="lib.nvim/call-e2e-m01"]').click();
    const dialog = page.locator('dialog.meeting-page');
    await expect(dialog.getByRole('tab', { name: 'Result' })).toHaveAttribute('aria-selected', 'true');
    const call = dialog.locator('[data-meeting-call]');
    await expect(call.getByRole('heading', { name: 'Online call' })).toBeVisible();
    await expect(call.getByRole('link', { name: 'Join' })).toHaveAttribute('href', 'https://zoom.us/j/123');
    await expect(call).toContainText('File of the meeting: call.vtt');

    // the transcript, read when it is opened
    const read = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/tasks/meeting/transcript');
    await call.locator('details[data-transcript] summary').click();
    expect((await read).headers()['content-type']).toBe('text/plain; charset=utf-8');
    const cues = call.locator('ol.cues li');
    await expect(cues).toHaveText(['00:01 Rick: Hello all, call e2e.', '01:05 We ship in March.']);
    await expectAccessible(page, 'the call of a meeting with its transcript');

    // the summary, taken from the transcript and written as its section
    await call.getByRole('button', { name: 'Take from the transcript' }).click();
    const recap = call.getByRole('textbox', { name: 'Summary (recap)' });
    await expect(recap).toHaveValue('00:01 Rick: Hello all, call e2e.\n01:05 We ship in March.');
    let answer = nextAnswer(page);
    await call.getByRole('button', { name: 'Save summary' }).click();
    await answer;
    await expect
      .poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET })
      .toMatch(/## Zusammenfassung\n+00:01 Rick: Hello all, call e2e\.\n01:05 We ship in March\./);
    await expect(call.locator('pre.recap')).toContainText('We ship in March.', { timeout: WRITE_BUDGET });

    // a recording chosen: attached below assets/videos/ and named in the meeting
    answer = nextAnswer(page);
    await call.locator('input[type="file"][accept^="video/*"]').setInputFiles({ name: 'clip.mp4', mimeType: 'video/mp4', buffer: MP4 });
    await answer;
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^recording: assets\/videos\/clip\.mp4$/m);
    expect(existsSync(join(folder, 'assets', 'videos', 'clip.mp4'))).toBe(true);
    await expect(call).toContainText('File of the meeting: clip.mp4', { timeout: WRITE_BUDGET });

    // a transcript chosen: below assets/transcripts/, in place of the one before
    answer = nextAnswer(page);
    await call
      .locator('input[type="file"][accept=".vtt,.srt,.txt,.docx,.md"]')
      .setInputFiles({ name: 'second.srt', mimeType: 'text/plain', buffer: Buffer.from('1\n00:00:02,000 --> 00:00:03,000\nSecond\n') });
    await answer;
    await expect.poll(() => readFileSync(file, 'utf8'), { timeout: WRITE_BUDGET }).toMatch(/^transcript: assets\/transcripts\/second\.srt$/m);
    expect(existsSync(join(folder, 'assets', 'transcripts', 'second.srt'))).toBe(true);
    await expect(call).toContainText('File of the meeting: second.srt', { timeout: WRITE_BUDGET });

    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    if (existsSync(folder)) removeTree(folder, { retries: 10, delay: 100 });
  }
});

test('the search of the list finds a meeting by a word of its transcript, also of one changed later, and opens its page', async ({ page }) => {
  const folder = join(state().vault, 'lib.nvim', 'MEETINGS', 'call-e2e-s01');
  const transcripts = join(folder, 'assets', 'transcripts');
  mkdirSync(transcripts, { recursive: true });
  const cue = (words: string): string => `WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Rick>${words}</v>\n`;
  writeFileSync(
    join(folder, 'call-e2e-s01.md'),
    '---\ntitle: Call e2e s01\nstatus: planned\ndate: 2026-11-12\ntranscript: assets/transcripts/call.vtt\n---\n\n## Ergebnis\n\nresults01word\n',
  );
  writeFileSync(join(transcripts, 'call.vtt'), cue('spokens01word at last'));
  try {
    const problems = await pair(page, '/#view=list');
    const box = page.getByRole('searchbox', { name: 'Search id and title' });
    const hits = page.locator('[data-meeting-hits] button');
    await expect(async () => {
      await box.fill('');
      await box.fill('results01word');
      await expect(hits).toHaveCount(1, { timeout: 3000 });
    }).toPass({ timeout: WRITE_BUDGET });
    await box.fill('spokens01word');
    await expect(hits).toHaveCount(1);
    await expect(hits).toContainText('Call e2e s01');
    await expect(hits.locator('mark')).toHaveText('spokens01word');
    await expectAccessible(page, 'the meetings a search of the list found');

    // the transcript alone changes: the next search reads it
    writeFileSync(join(transcripts, 'call.vtt'), cue('laters01word instead of the other'));
    await box.fill('laters01word');
    await expect(hits).toHaveCount(1);
    await hits.click();
    await expect(page.locator('dialog.meeting-page')).toContainText('Call e2e s01');
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    if (existsSync(folder)) removeTree(folder, { retries: 10, delay: 100 });
  }
});
