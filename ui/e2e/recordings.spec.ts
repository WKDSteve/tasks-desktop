// A recording of a meeting played over the page, against the real hub: read in parts with the session, opened at the
// second a place in the text names, the keys of the player taken once and kept from the page, and the page itself
// still usable behind it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

const state = (): { token: string; vault: string; config: string } =>
  JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };

const RATE = 8000;

/** A sound of ten minutes every browser plays (8 bit PCM): larger than one part of the hub (4 MiB), so it is read in two. */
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

async function pair(page: Page, path: string): Promise<{ problems: string[]; foreign: string[]; media: string[] }> {
  const problems: string[] = [];
  const foreign: string[] = [];
  const media: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol !== 'blob:' && url.protocol !== 'data:' && url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') foreign.push(r.url());
    if (url.pathname === '/api/tasks/media') media.push(r.headers().range ?? '');
  });
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return { problems, foreign, media };
}

const at = (page: Page) => page.evaluate(() => document.querySelector<HTMLVideoElement>('[data-video]')?.currentTime ?? -1);

test('a recording of a meeting plays over the page, from the documents and from a place in the text', async ({ page }) => {
  const slug = 'recplay-e2e-m01';
  const folder = join(state().vault, 'lib.nvim', 'MEETINGS', slug);
  mkdirSync(join(folder, 'assets', 'videos'), { recursive: true });
  writeFileSync(join(folder, 'assets', 'videos', 'weekly-recplay.wav'), wav());
  writeFileSync(
    join(folder, `${slug}.md`),
    `---
title: Recplay e2e m01
status: planned
date: 2030-11-11
time: "10:00"
duration: 1h
tasks: [lib.nvim/alpha]
transcript: assets/transcripts/weekly-recplay.vtt
recording: assets/videos/weekly-recplay.wav
---

A meeting of one browser test.

## Unterlagen

- [Recording recplay](assets/videos/weekly-recplay.wav)
- [Lost recplay](assets/videos/gone.webm)

## Ergebnis

Agreed at [05:12](assets/videos/weekly-recplay.wav#t=312), questions at [07:00](assets/videos/weekly-recplay.wav#t=420).

## Zusammenfassung

The budget was settled at [08:20](assets/videos/weekly-recplay.wav#t=500).
`,
  );
  mkdirSync(join(folder, 'assets', 'transcripts'), { recursive: true });
  writeFileSync(
    join(folder, 'assets', 'transcripts', 'weekly-recplay.vtt'),
    'WEBVTT\n\n00:01:40.000 --> 00:01:44.000\n<v Rick>Welcome recplay.</v>\n\n00:09:10.000 --> 00:09:14.000\nThe last point recplay.\n',
  );
  try {
    const { problems, foreign, media } = await pair(page, '/#task=lib.nvim%2Falpha');
    const detail = page.locator('[data-task-detail]');
    await expect(detail.getByRole('button', { name: 'Recplay e2e m01' })).toBeVisible({ timeout: 20_000 });
    await detail.getByRole('button', { name: 'Recplay e2e m01' }).click();
    const meetingPage = page.getByRole('dialog', { name: /Recplay e2e m01/ });
    await expect(meetingPage).toBeVisible();
    const docs = meetingPage.locator('section[aria-labelledby="meeting-documents"] li');
    await expect(docs).toHaveCount(2);

    // Nothing of the player is in the page, and nothing of the recording was asked for, before somebody plays it.
    const player = page.locator('[data-video-float]');
    await expect(player).toHaveCount(0);
    expect(media).toEqual([]);

    // From the documents: read in parts with the session, played as a blob, from the beginning.
    // each button says which recording it plays
    await expect(docs.nth(1).getByRole('button')).toHaveAccessibleName('Play: Lost recplay');
    await docs.nth(0).getByRole('button', { name: 'Play: Recording recplay' }).click();
    await expect(player).toBeVisible();
    // a sound has no picture: the player is its controls, not an empty screen
    expect((await player.locator('[data-video]').boundingBox())?.height ?? 999).toBeLessThan(80);
    await expect(player.getByRole('heading', { name: 'weekly-recplay.wav' })).toBeVisible();
    const video = player.locator('[data-video]');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 20_000 });
    // Pictures for a person to look at, only when a folder for them is named (never in the CI).
    const firstShots = process.env.RECORDING_SHOTS;
    if (firstShots) {
      for (const scheme of ['light', 'dark'] as const) {
        for (const [name, width, height] of [['wide', 1280, 800], ['narrow', 390, 800]] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          await page.setViewportSize({ width, height });
          await expect(player).toBeVisible();
          await page.screenshot({ path: join(firstShots, `meeting-${scheme}-${name}.png`) });
        }
      }
      await page.emulateMedia({ colorScheme: null });
      await page.setViewportSize({ width: 1280, height: 720 });
    }
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('[data-video]')?.readyState ?? 0) >= 1);
    expect(media).toEqual(['bytes=0-', 'bytes=4194304-']);
    expect(await at(page)).toBeLessThan(30);
    // The page behind it is still the page: the dialog of the player does not block it.
    expect(await player.evaluate((d) => d.matches(':modal'))).toBe(false);
    await expectAccessible(page, 'a recording playing over a meeting');

    // A key of the player acts once, and the page does not hear it.
    await page.evaluate(() => {
      const heard: string[] = [];
      (window as unknown as { heard: string[] }).heard = heard;
      window.addEventListener('keydown', (e) => heard.push(e.key));
      document.querySelector<HTMLVideoElement>('[data-video]')?.pause();
    });
    await video.focus();
    const before = await at(page);
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => at(page)).toBeCloseTo(before + 5, 0);
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => at(page)).toBeCloseTo(Math.max(0, before + 5 - 30), 0);
    expect(await page.evaluate(() => (window as unknown as { heard: string[] }).heard)).toEqual([]);

    // Escape closes the player, not the meeting behind it.
    await page.keyboard.press('Escape');
    await expect(player).toBeHidden();
    await expect(meetingPage).toBeVisible();

    // A recording that is not there is said in the words of the page.
    await docs.nth(1).getByRole('button', { name: 'Play' }).click();
    await expect(player.locator('[data-video-problem]')).toHaveText('The recording assets/videos/gone.webm is not there any more.');
    await player.getByRole('button', { name: 'Close the player' }).click();
    await expect(player).toBeHidden();

    // A place in the text opens it at its second; the same recording is read again (its address was given back).
    await meetingPage.getByRole('tab').nth(2).click();
    // (the places of the result; the call below it has its own)
    const places = meetingPage.locator('button[data-recording]:not([data-meeting-call] *)');
    await expect(places).toHaveCount(2);
    await places.nth(0).click();
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 20_000 });
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(312);
    expect(await at(page)).toBeLessThan(330);
    await places.nth(1).click();
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(420);
    // The same place again, after listening on: it leads there once more.
    await page.evaluate(() => {
      const v = document.querySelector<HTMLVideoElement>('[data-video]');
      if (v) v.currentTime = 500;
    });
    await places.nth(1).click();
    await expect.poll(() => at(page)).toBeLessThan(440);
    expect(await at(page)).toBeGreaterThanOrEqual(420);
    await expectAccessible(page, 'a place of a recording in the result of a meeting');

    // The call below the result: its recording by its name, the times of its transcript, a place in its summary.
    const call = meetingPage.locator('[data-meeting-call]');
    await expect(call.locator('[data-call-recording]')).toHaveAccessibleName('Play: weekly-recplay.wav');
    await call.locator('details[data-transcript] summary').click();
    const times = call.locator('button[data-cue-at]');
    await expect(times).toHaveCount(2);
    await expect(times.nth(1)).toHaveAccessibleName('Play the recording at 09:10');
    await times.nth(1).click();
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(550);
    await times.nth(0).click();
    await expect.poll(() => at(page)).toBeLessThan(120);
    expect(await at(page)).toBeGreaterThanOrEqual(100);
    await call.locator('[data-recap-places] button[data-recording]').click();
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(500);
    expect(await at(page)).toBeLessThan(520);
    await expectAccessible(page, 'the transcript and the summary of a call with their places');
    const shots = process.env.RECORDING_SHOTS;
    if (shots) {
      await times.nth(0).scrollIntoViewIfNeeded();
      for (const [scheme, name, width] of [['light', 'wide', 1280], ['dark', 'wide', 1280], ['light', 'narrow', 390], ['dark', 'narrow', 390]] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 800 });
        await times.nth(0).scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(shots, `call-${scheme}-${name}.png`) });
      }
      await page.emulateMedia({ colorScheme: null });
      await page.setViewportSize({ width: 1280, height: 720 });
    }

    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
  } finally {
    removeFile(folder);
  }
});

test('the chapters of a recording are written in its player, and a second of it goes into the text', async ({ page }) => {
  // one way through writing, a conflict and a draft that is left, with axe at every stop: 20 s here, 30 beside other work
  test.slow();
  const slug = 'recplay-e2e-m02';
  const folder = join(state().vault, 'lib.nvim', 'MEETINGS', slug);
  const videos = join(folder, 'assets', 'videos');
  const chaptersFile = join(videos, 'chapters-recplay.chapters.vtt');
  mkdirSync(videos, { recursive: true });
  writeFileSync(join(videos, 'chapters-recplay.wav'), wav());
  writeFileSync(chaptersFile, 'WEBVTT\n\n00:00:00.000 --> 00:02:00.000\nWelcome recplay\n');
  writeFileSync(
    join(folder, `${slug}.md`),
    `---
title: Recplay e2e m02
status: planned
date: 2030-11-12
time: "10:00"
duration: 1h
tasks: [lib.nvim/alpha]
recording: assets/videos/chapters-recplay.wav
---

A meeting of one browser test.

## Unterlagen

- [Recording chapters](assets/videos/chapters-recplay.wav)
`,
  );
  const seek = (seconds: number) =>
    page.evaluate((s) => {
      const v = document.querySelector<HTMLVideoElement>('[data-video]');
      v?.pause();
      if (v) v.currentTime = s;
    }, seconds);
  try {
    const { problems, foreign } = await pair(page, '/#task=lib.nvim%2Falpha');
    const detail = page.locator('[data-task-detail]');
    await detail.getByRole('button', { name: 'Recplay e2e m02' }).click({ timeout: 20_000 });
    const meetingPage = page.getByRole('dialog', { name: /Recplay e2e m02/ });
    await meetingPage.getByRole('tab').nth(2).click();
    // The place to write at: the summary, with the caret behind its words.
    const recap = meetingPage.locator('textarea[name="recap"]');
    await recap.fill('The budget:');
    await recap.press('End');

    await meetingPage.getByRole('tab', { name: 'Result' }).click();
    await meetingPage.locator('[data-call-recording]').click();
    const player = page.locator('[data-video-float]');
    const list = player.locator('[data-video-chapters] li');
    await expect(player.locator('[data-video]')).toHaveAttribute('src', /^blob:/, { timeout: 20_000 });
    await expect(list).toHaveText([/Welcome recplay/], { timeout: 20_000 });
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>('[data-video]')?.readyState ?? 0) >= 1);

    await seek(312.4);
    await player.locator('[data-video-stamp]').click();
    await expect(recap).toHaveValue('The budget: [05:12](assets/videos/chapters-recplay.wav#t=312)');
    await expect(recap).toBeFocused();

    // A chapter at the running second: a row with the title to type; a key typed there is text.
    await player.locator('[data-video-chapter-here]').click();
    const rows = player.locator('[data-chapter-row]');
    await expect(rows).toHaveCount(2);
    const title = rows.nth(1).locator('[data-field="title"]');
    await expect(title).toBeFocused();
    await expect(rows.nth(1).locator('[data-field="at"]')).toHaveValue('05:12');
    await page.keyboard.press('Enter');
    await expect(title).toHaveAttribute('aria-invalid', 'true');
    await expectAccessible(page, 'a chapter without a title');
    await page.keyboard.type('Budget and vote');
    await expect(title).not.toHaveAttribute('aria-invalid');
    expect(await at(page)).toBeCloseTo(312.4, 0);
    const shots = process.env.RECORDING_SHOTS;
    const shoot = async (what: string): Promise<void> => {
      if (!shots) return;
      for (const [scheme, name, width] of [['light', 'wide', 1280], ['dark', 'wide', 1280], ['light', 'narrow', 390], ['dark', 'narrow', 390]] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 800 });
        await page.screenshot({ path: join(shots, `${what}-${scheme}-${name}.png`) });
      }
      await page.emulateMedia({ colorScheme: null });
      await page.setViewportSize({ width: 1280, height: 720 });
    };
    await shoot('chapters-form');

    // Somebody else changed the file meanwhile: nothing is lost, neither theirs nor what is typed here.
    const theirs = 'WEBVTT\n\n00:00:00.000 --> 00:01:00.000\nTheirs recplay\n';
    writeFileSync(chaptersFile, theirs);
    await player.locator('[data-chapters-save]').click();
    await expect(player.locator('[data-chapter-form] [role="status"]')).toContainText('Not saved', { timeout: 15_000 });
    await expect(title).toHaveValue('Budget and vote');
    await expect(list).toHaveText([/Theirs recplay/]);
    expect(readFileSync(chaptersFile, 'utf8')).toBe(theirs);
    await expectAccessible(page, 'chapters that were changed elsewhere');
    await shoot('chapters-conflict');

    await player.locator('[data-chapters-save]').click();
    await expect(player.locator('[data-chapter-form]')).toHaveCount(0, { timeout: 15_000 });
    await expect(list).toHaveText([/Welcome recplay/, /05:12\s*Budget and vote/]);
    expect(readFileSync(chaptersFile, 'utf8')).toContain('00:05:12.000 --> ');
    await list.nth(1).getByRole('button').click();
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(312);
    await expectAccessible(page, 'the chapters of a recording');
    await shoot('chapters-list');

    // Typed and left: the page names the recording once its player is gone, and throws the draft away on request.
    await player.locator('[data-chapters-edit]').click();
    await rows.nth(1).locator('[data-field="title"]').fill('Half a title');
    await player.getByRole('button', { name: 'Close the player' }).click();
    await recap.fill('');
    await meetingPage.getByRole('button', { name: 'Close', exact: true }).first().click();
    await expect(meetingPage).toBeHidden();
    const left = page.locator('[data-chapter-drafts-left]');
    await expect(left).toContainText('chapters-recplay.wav');
    await expectAccessible(page, 'chapters that were typed and left');
    await shoot('chapters-left');
    await left.getByRole('button').click();
    await expect(left).toHaveText('');
    await expect(page.locator('main')).toBeFocused();

    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems).toEqual([]);
  } finally {
    removeFile(folder);
  }
});

/**
 * The hub answers with what a test just wrote to the vault: its watcher sees a new file a moment later. A page opened
 * before reads a list without it, and an address naming the task is let go of ("gone").
 */
async function served(request: APIRequestContext, url: string, id: string): Promise<void> {
  await expect
    .poll(async () => (await request.get(url, { headers: { authorization: `Bearer ${state().token}` } })).text(), { timeout: 20_000 })
    .toContain(`"${id}"`);
}

test('a place of a recording plays in the text of a task and of a learning path', async ({ page, request }) => {
  const task = 'recplay-e2e-t01';
  const taskFolder = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', task);
  mkdirSync(join(taskFolder, 'assets', 'audio'), { recursive: true });
  writeFileSync(join(taskFolder, 'assets', 'audio', 'memo-recplay.wav'), wav(120));
  writeFileSync(
    join(taskFolder, `${task}.md`),
    `---
title: Recplay e2e t01
status: open
created: 2026-11-20
updated: 2026-11-20
---

A task with a memo: the point is made at [01:10](assets/audio/memo-recplay.wav#t=70).
`,
  );
  const path = 'recplay-e2e-p01';
  const pathFolder = join(state().vault, 'lib.nvim', 'ROADMAP', 'paths', path);
  mkdirSync(join(pathFolder, 'assets'), { recursive: true });
  writeFileSync(join(pathFolder, 'assets', 'intro-recplay.wav'), wav(120));
  writeFileSync(
    join(pathFolder, `${path}.md`),
    `---
title: Recplay path e2e
status: doing
---

The introduction starts at [00:40](assets/intro-recplay.wav#t=40).

## Lernpunkte

- [ ] Listen recplay {#listen}
  - [ ] Üben: Hören recplay {#hear}
    > **Aufgabe:** Hear the part from [01:00](assets/intro-recplay.wav#t=60).
`,
  );
  try {
    await served(request, '/api/tasks/snapshot', `lib.nvim/${task}`);
    await served(request, '/api/tasks/paths', `lib.nvim/${path}`);
    const { problems, foreign, media } = await pair(page, `/#task=lib.nvim%2F${task}`);
    const player = page.locator('[data-video-float]');
    const place = page.locator('[data-task-detail] .prose button[data-recording]');
    await expect(place).toHaveText('01:10', { timeout: 20_000 });
    expect(media).toEqual([]);
    await place.click();
    await expect(player.getByRole('heading', { name: 'memo-recplay.wav' })).toBeVisible();
    await expect.poll(() => at(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(70);
    expect(await at(page)).toBeLessThan(90);
    await expectAccessible(page, 'a recording playing beside the detail of a task');
    await player.getByRole('button', { name: 'Close the player' }).click();
    await expect(player).toBeHidden();

    await page.goto('/#view=paths');
    await page.locator(`button[data-path="lib.nvim/${path}"]`).click();
    const text = page.locator('[data-path-text] button[data-recording]');
    await expect(text).toHaveText('00:40');
    await text.click();
    await expect(player.getByRole('heading', { name: 'intro-recplay.wav' })).toBeVisible();
    await expect.poll(() => at(page), { timeout: 20_000 }).toBeGreaterThanOrEqual(40);
    expect(await at(page)).toBeLessThan(60);
    await expectAccessible(page, 'a recording playing over a learning path');
    await player.getByRole('button', { name: 'Close the player' }).click();
    await expect(player).toBeHidden();

    // The task of a point: its place plays in the float of the task, and Escape closes the player, not the float.
    await page.locator('[data-point="hear"] button.title-open').click();
    const float = page.locator('dialog[data-exercise]');
    await expect(float).toBeVisible();
    await float.locator('button[data-recording]').click();
    const inFloat = float.locator('[data-video-float]');
    await expect(inFloat.getByRole('heading', { name: 'intro-recplay.wav' })).toBeVisible();
    // (the player of the page may still stand closed in the page: ask the one of the float)
    await expect
      .poll(() => inFloat.locator('[data-video]').evaluate((v) => (v as HTMLVideoElement).currentTime), { timeout: 20_000 })
      .toBeGreaterThanOrEqual(60);
    await expectAccessible(page, 'a recording playing in the task of a learning point');
    await inFloat.getByRole('button', { name: 'Close the player' }).focus();
    await page.keyboard.press('Escape');
    await expect(inFloat).toBeHidden();
    await expect(float).toBeVisible();

    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
  } finally {
    removeFile(taskFolder);
    removeFile(pathFolder);
  }
});

// takt is not started in a test: it counts as installed while `takt.log` beside the config of the hub is there, and
// what it would open is written into it (`TASKS_DESKTOP_TAKT_LOG`, see `env` in hub.ts).
test('a film opens in takt at the second the page is at, and without takt the player offers nothing', async ({ page }) => {
  const videos = join(state().vault, 'lib.nvim', 'MEETINGS', 'takt-e2e-m01', 'assets', 'videos');
  mkdirSync(videos, { recursive: true });
  // the bytes of a sound under the name of a film: the player decides by the name, the browser by the bytes
  writeFileSync(join(videos, 'film-takt.mp4'), wav());
  writeFileSync(
    join(videos, '..', '..', 'takt-e2e-m01.md'),
    `---
title: Takt e2e m01
status: planned
date: 2030-11-12
time: "10:00"
duration: 1h
tasks: [lib.nvim/alpha]
recording: assets/videos/film-takt.mp4
---

A meeting of one browser test.
`,
  );
  const log = join(dirname(state().config), 'takt.log');
  removeFile(log);
  await pair(page, '/#task=lib.nvim%2Falpha');
  await page.locator('[data-task-detail]').getByRole('button', { name: 'Takt e2e m01' }).click({ timeout: 20_000 });
  const meetingPage = page.getByRole('dialog', { name: /Takt e2e m01/ });
  const open = async (): Promise<void> => {
    await meetingPage.getByRole('tab', { name: 'Result' }).click();
    await meetingPage.locator('[data-call-recording]').click();
    await expect.poll(() => at(page)).toBeGreaterThanOrEqual(0);
  };
  await open();
  const player = page.locator('[data-video-float]');
  await expect(player.locator('[data-video-takt]')).toHaveCount(0);
  await player.getByRole('button', { name: 'Close the player' }).click();

  writeFileSync(log, '');
  await open();
  await player.locator('[data-video]').evaluate((v: HTMLVideoElement) => {
    v.pause();
    v.currentTime = 90;
  });
  await player.getByRole('button', { name: 'Open in takt' }).click();
  await expect.poll(() => readFileSync(log, 'utf8')).toMatch(/film-takt\.mp4\t90000\n/);
});

