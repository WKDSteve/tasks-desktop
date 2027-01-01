// What a paired phone was given last, through the real hub and the real engine, with the page of `mobile.lock`: the
// question cards of the self checks, the recordings a report links to, and the files a path links to. The page alone is
// tested in tasks-mobile on a synthetic vault, the hub alone in crates/hub-testkit; here the two have to understand
// each other.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { devices, type Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { STATE } from './global';
import { pairingLink, removeFile } from './hub';

test.use({ ...devices['Pixel 7'], channel: 'chrome', locale: 'en-US' });

const state = (): { vault: string; config: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { vault: string; config: string };

/** The phone page, paired; answers what the console said, without `expected`. */
async function pairPhone(page: Page, expected?: RegExp): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    const said = `${m.type()}: ${m.text()} ${m.location().url}`;
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text()) && !expected?.test(said)) problems.push(said);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await page.goto(pairingLink(state().config).replace('/#pair=', '/m/#pair='));
  await expect(page.getByTestId('connection')).toHaveAttribute('data-state', 'live');
  return problems;
}

test('a question of a self check is answered on the phone: only the verdict is sent, and the path stays as it was', async ({ page }, info) => {
  // The answers outlive the file of the path: a second try needs a path nobody answered yet.
  const tag = `m${info.repeatEachIndex}${info.retry}1`;
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `phone-questions-${tag}.md`);
  const text =
    `---\ntitle: Phone questions ${tag}\nstatus: doing\n---\n\n## Lernpunkte\n\n- [ ] Locks ${tag} {#locks}\n\n` +
    `## Selbstcheck\n\n1. What is a lock ${tag}?\n\n   One at a time ${tag}\n`;
  writeFileSync(file, text);
  try {
    const sent: string[] = [];
    page.on('request', (r) => {
      if (r.method() === 'POST') sent.push(r.postData() ?? '');
    });
    const problems = await pairPhone(page);
    await page.locator('nav.bottom').getByRole('button', { name: 'Learn', exact: true }).click();
    await page.getByTestId('learn-questions-open').click();
    await page.getByRole('button', { name: `Begin new questions: Phone questions ${tag}` }).click();
    await expect(page.getByTestId('question-text')).toContainText(`What is a lock ${tag}?`);
    expect(await page.content()).not.toContain(`One at a time ${tag}`);

    await page.getByLabel('Your answer').fill('MY-OWN-WORDS');
    await page.getByTestId('question-compare').click();
    await expect(page.getByTestId('question-answer')).toContainText(`One at a time ${tag}`);
    await page.getByTestId('question-known').click();
    // The day it comes again is the engine's answer: the phone says it only once the engine took the verdict.
    await expect(page.getByTestId('question-state')).toContainText('It comes again on');

    const verdicts = sent.filter((body) => body.includes('question_answer'));
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]).toContain(`lib.nvim/phone-questions-${tag}`);
    expect(sent.join('\n')).not.toContain('MY-OWN-WORDS');
    expect(readFileSync(file, 'utf8')).toBe(text);
    // Read again from the hub, the question counts as answered today.
    await page.reload();
    await expect(page.getByTestId('connection')).toHaveAttribute('data-state', 'live');
    await page.locator('nav.bottom').getByRole('button', { name: 'Learn', exact: true }).click();
    await page.getByTestId('learn-questions-open').click();
    await expect(page.getByRole('heading', { name: 'Question cards', level: 2 })).toBeVisible();
    await expect(page.getByText(`What is a lock ${tag}?`)).toBeVisible();
    await expect(page.getByRole('button', { name: `Begin new questions: Phone questions ${tag}` })).toHaveCount(0);
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});

const RATE = 8000;

/** A sound of ten minutes (8 bit PCM): larger than one part of the hub (4 MiB), so the phone reads it in two. */
function wav(seconds = 600): Buffer {
  const data = seconds * RATE;
  const file = Buffer.alloc(44 + data, 128);
  file.write('RIFF', 0, 'latin1');
  file.writeUInt32LE(36 + data, 4);
  file.write('WAVEfmt ', 8, 'latin1');
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE, 28);
  file.writeUInt16LE(1, 32);
  file.writeUInt16LE(8, 34);
  file.write('data', 36, 'latin1');
  file.writeUInt32LE(data, 40);
  return file;
}

test('a report opens on the phone, and a place in its recording plays from that second', async ({ page }) => {
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'reports');
  mkdirSync(join(dir, 'assets', 'videos'), { recursive: true });
  const report = join(dir, '2026-12-02_phone-walk-m001.md');
  const recording = join(dir, 'assets', 'videos', 'phone-walk-m001.wav');
  writeFileSync(recording, wav());
  writeFileSync(report, '# Phone walk m001\n\nThe beds stand [05:12](assets/videos/phone-walk-m001.wav#t=312) by the wall.\n');
  try {
    const parts: string[] = [];
    page.on('response', (r) => {
      if (new URL(r.url()).pathname === '/api/tasks/media') parts.push(`${r.status()} ${r.headers()['content-range'] ?? ''}`);
    });
    // The engine knows no chapters of a report, and the hub refuses a phone the question: the recording plays without.
    const problems = await pairPhone(page, /403.*\/api\/tasks\/chapters/);
    await page.getByTestId('open-reports').click();
    await page.locator('[data-report="lib.nvim/2026-12-02_phone-walk-m001"]').click();
    await expect(page.getByTestId('report-title')).toHaveText('Phone walk m001');
    await page.getByTestId('report-text').getByRole('button', { name: '05:12' }).click();
    const video = page.locator('[data-video-float] video');
    await expect.poll(() => video.evaluate((v: HTMLVideoElement) => Math.floor(v.currentTime))).toBeGreaterThanOrEqual(312);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((p) => p.startsWith('206 bytes '))).toBe(true);
    expect(problems).toEqual([]);
  } finally {
    removeFile(report);
    removeFile(recording);
  }
});

test('a book and a picture a path links to open on the phone after a question, and nothing is read before it', async ({ page }) => {
  const { vault } = state();
  const dir = join(vault, 'lib.nvim', 'ROADMAP', 'paths');
  const books = join(vault, '..', 'repos', 'phone-books-m001');
  mkdirSync(join(dir, 'assets'), { recursive: true });
  mkdirSync(books, { recursive: true });
  const path = join(dir, 'phone-books-m001.md');
  const book = join(books, 'locks.pdf');
  const picture = join(dir, 'assets', 'phone-lock-m001.svg');
  // Larger than one part of the hub (4 MiB).
  writeFileSync(book, `%PDF-1.4\n${'% synthetic\n'.repeat(400_000)}%%EOF\n`);
  writeFileSync(picture, '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="10"><rect width="20" height="10" fill="#888"/></svg>');
  const link = '../../../../repos/phone-books-m001';
  writeFileSync(
    path,
    `---\ntitle: Phone books m001\nstatus: doing\n---\n\n![Lock](assets/phone-lock-m001.svg)\n\n## Lernpunkte\n\n` +
      `- [ ] [Locks](${link}/locks.pdf#page=3) {#locks}\n- [ ] [Gone](${link}/gone.pdf) {#gone}\n`,
  );
  try {
    const parts: string[] = [];
    page.on('response', (r) => {
      if (new URL(r.url()).pathname === '/api/tasks/linked_file') parts.push(`${r.status()} ${r.headers()['content-range'] ?? ''}`);
    });
    const problems = await pairPhone(page);
    await page.locator('nav.bottom').getByRole('button', { name: 'Learn', exact: true }).click();
    await page.getByTestId('learn-all-paths').click();
    await page.getByTestId('paths').getByRole('button', { name: /Phone books m001/ }).click();
    const dialog = page.getByTestId('linked-file');

    await page.locator('li[data-point="locks"]').getByRole('button', { name: 'Locks' }).click();
    await expect(dialog.getByTestId('linked-size')).toHaveText('4.6 MB, on your PC, page 3');
    expect(parts).toEqual([]);
    await dialog.getByTestId('linked-load').click();
    await expect(dialog.getByTestId('linked-open')).toHaveAttribute('href', /^blob:.+#page=3$/);
    expect(parts).toHaveLength(2);
    expect(parts.every((p) => p.startsWith('206 bytes '))).toBe(true);
    await dialog.getByRole('button', { name: 'Close' }).click();

    await page.getByRole('button', { name: 'Load the picture: Lock' }).click();
    await dialog.getByTestId('linked-load').click();
    await expect(page.getByTestId('path-body').getByRole('img', { name: 'Lock' })).toBeVisible();

    await page.locator('li[data-point="gone"]').getByRole('button', { name: 'Gone' }).click();
    await expect(dialog.getByTestId('linked-no')).toHaveText('This file is not on the PC (any more).');
    expect(problems).toEqual([]);
  } finally {
    removeFile(path);
    removeFile(book);
    removeFile(picture);
  }
});
