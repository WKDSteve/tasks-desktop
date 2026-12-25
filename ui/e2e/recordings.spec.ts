// A recording of a meeting played over the page, against the real hub: read in parts with the session, opened at the
// second a place in the text names, the keys of the player taken once and kept from the page, and the page itself
// still usable behind it.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, violations, watchViolations } from './a11y';
import { STATE } from './global';
import { removeFile } from './hub';

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

const SECONDS = 600;
const RATE = 8000;

/** A sound of ten minutes every browser plays (8 bit PCM): larger than one part of the hub (4 MiB), so it is read in two. */
function wav(): Buffer {
  const data = SECONDS * RATE;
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
---

A meeting of one browser test.

## Unterlagen

- [Recording recplay](assets/videos/weekly-recplay.wav)
- [Lost recplay](assets/videos/gone.webm)

## Ergebnis

Agreed at [05:12](assets/videos/weekly-recplay.wav#t=312), questions at [07:00](assets/videos/weekly-recplay.wav#t=420).
`,
  );
  try {
    const { problems, foreign, media } = await pair(page, '/#task=lib.nvim%2Falpha');
    const detail = page.locator('aside.detail');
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
    const shots = process.env.RECORDING_SHOTS;
    if (shots) {
      for (const scheme of ['light', 'dark'] as const) {
        for (const [name, width, height] of [['wide', 1280, 800], ['narrow', 390, 800]] as const) {
          await page.emulateMedia({ colorScheme: scheme });
          await page.setViewportSize({ width, height });
          await expect(player).toBeVisible();
          await page.screenshot({ path: join(shots, `meeting-${scheme}-${name}.png`) });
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
    const places = meetingPage.locator('button[data-recording]');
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

    expect(foreign, 'no request to another host').toEqual([]);
    expect(await violations(page)).toEqual([]);
    expect(problems.filter((p) => !p.includes('404'))).toEqual([]);
  } finally {
    removeFile(folder);
  }
});
