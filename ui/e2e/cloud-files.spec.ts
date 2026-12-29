import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { cloudHome, removeFile } from './hub';

// A file of a cloud folder against the real hub and engine: the dialog of the detail finds the Dropbox of the run, walks
// into a folder and attaches a file as a reference, which the engine writes and the detail lists; a small file is copied
// into the assets of the task. axe finds nothing, in light and dark. The home folder of the services is the run's own.

test.use({ locale: 'en-US' });

const state = () => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string; config: string };
const SLUG = 'e2e-cloud-files-task';

test('a file of a cloud folder as a reference and as a copy; axe', async ({ page }) => {
  const { vault, config, token } = state();
  const tasks = join(vault, 'lib.nvim', 'ROADMAP', 'tasks');
  const home = cloudHome(config);
  mkdirSync(join(home, 'Dropbox', 'Plans'), { recursive: true });
  writeFileSync(join(home, 'Dropbox', 'Plans', 'a b.txt'), 'the plan');
  mkdirSync(tasks, { recursive: true });
  writeFileSync(join(tasks, `${SLUG}.md`), '---\ntitle: E2e cloud files task\nstatus: open\n---\n\nThe files.\n');
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((session) => sessionStorage.setItem('tasks-desktop.session', session), token);
  try {
    await page.goto('/#view=list');
    await page.getByRole('button', { name: new RegExp(String.raw`^lib\.nvim/${SLUG} `) }).click();
    const attach = page.locator('[data-attach="cloud"]');
    const dialog = page.locator('[data-cloud-dialog]');
    await attach.click();
    await expect(dialog.locator('[data-cloud-service]')).toHaveText(['Dropbox']);
    await dialog.locator('[data-cloud-entry="Plans"]').click();
    await dialog.locator('[data-cloud-entry="a b.txt"]').click();
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme });
      await expectAccessible(page, `the dialog of the cloud folders, ${colorScheme}`);
      if (process.env['CLOUD_SHOTS']) await page.screenshot({ path: `${process.env['CLOUD_SHOTS']}-${colorScheme}.png` });
    }
    await dialog.locator('[data-cloud-link]').click();
    await expect(dialog).toHaveCount(0);
    const row = page.locator('[data-cloud-ref="dropbox:Plans/a b.txt"]');
    await expect(row.locator('[data-cloud-show]')).toBeVisible();
    expect(readFileSync(join(tasks, `${SLUG}.md`), 'utf8')).toContain('dropbox:Plans/a b.txt');
    await expectAccessible(page, 'the cloud folders of the detail');
    if (process.env['CLOUD_SHOTS']) await page.screenshot({ path: `${process.env['CLOUD_SHOTS']}-detail.png` });

    // the keyboard: the button has the focus again, Escape closes the dialog
    await expect(attach).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.locator('[data-cloud-entry="Plans"]')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await attach.click();
    await dialog.locator('[data-cloud-entry="Plans"]').click();
    await dialog.locator('[data-cloud-entry="a b.txt"]').click();
    await dialog.locator('[data-cloud-copy]').click();
    await expect(dialog).toHaveCount(0);
    await expect(attach).toBeFocused();
    // the first asset makes the plain task a folder
    expect(readFileSync(join(tasks, SLUG, 'assets', 'a-b.txt'), 'utf8')).toBe('the plan');
    expect(problems).toEqual([]);
  } finally {
    removeFile(join(tasks, SLUG));
    removeFile(join(tasks, `${SLUG}.md`));
    removeFile(home);
  }
});
