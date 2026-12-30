// The browser reports the closing of a dialog only with its next frame. A dialog asked for again before that report
// used to lose the key (the page still held it for open), and the late report closed what had just been opened. The
// page takes the report itself when a key comes first (lib/dialogClose.ts): one case per dialog that a key opens (a menu takes several frames, so no report is still to come there).

import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { statusField } from './menu';
import { tasksFloat } from './open-task';

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

// The dialogs a single key asks for, and what has to be done once before the key has something to open.
const DIALOGS: { name: string; key: { key: string; ctrlKey?: boolean }; select?: boolean }[] = [
  { name: 'New task (c)', key: { key: 'c' } },
  { name: 'the matrix (e)', key: { key: 'e' } },
  { name: 'the float of the selected task (o)', key: { key: 'o' }, select: true },
  { name: 'the command palette (Ctrl+K)', key: { key: 'k', ctrlKey: true } },
];

for (const { name, key, select } of DIALOGS) {
  test(`${name}: asked for again right after closing, it opens and stays open`, async ({ page }) => {
    await tasksFloat(page.context());
    await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
    await page.goto('/#view=list');
    await expect(statusField(page, 'hub')).toBeVisible();
    await expect(page.locator('button.row').first()).toBeVisible();
    if (select) await page.keyboard.press('j');
    const press = `${key.ctrlKey ? 'Control+' : ''}${key.key}`;
    await page.keyboard.press(press);
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toHaveCount(1);

    // Closed and asked for again before the next frame: the report of the browser is still to come.
    await page.evaluate(async (init) => {
      document.querySelector<HTMLDialogElement>('dialog[open]')!.close();
      // a key press is a task of the page of its own: what follows from the closing is done by then
      // (a message is the quickest such task: a timer let a frame, and with it the browser's report, slip in between)
      await new Promise((done) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = done;
        channel.port2.postMessage(null);
      });
      document.body.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true }));
    }, key);
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await expect(dialog).toHaveCount(1);

    // and the page knows it as open: Escape closes it, and it opens once more
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press(press);
    await expect(dialog).toHaveCount(1);
  });
}

// Opened again in the same go as the closing, then closed by a key: that closing must still reach the page.
test('a dialog closed by a key after it was reopened at once still tells the page', async ({ page }) => {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  await expect(statusField(page, 'hub')).toBeVisible();
  await page.keyboard.press('c');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toHaveCount(1);
  await page.evaluate(async () => {
    const form = document.querySelector<HTMLDialogElement>('dialog[open]')!;
    form.close();
    form.showModal();
    await new Promise((done) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = done;
      channel.port2.postMessage(null);
    });
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift', bubbles: true }));
  });
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press('c');
  await expect(dialog).toHaveCount(1);
});
