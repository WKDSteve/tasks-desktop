// The last forms whose button was locked for an empty field (task tasks-desktop/formulare-mit-gesperrtem-knopf-fuer-ein-
// leeres-feld-detail): each can be sent empty, says what is missing at the field (`aria-invalid`, `aria-describedby`, a
// text beside it) and puts the focus there; nothing is written. The forms before them: `form-errors.spec.ts` and
// `form-errors-more.spec.ts`.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';
import { goTo, openSide } from './menu';

test.use({ locale: 'en-US', viewport: { width: 1100, height: 800 } });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

async function pair(page: Page, start = '/#view=list'): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(start);
  await expect(page.getByRole('menubar')).toBeVisible();
}

/** The field says it is wrong, names its message, and has the focus; the message is the text beside it. */
async function expectFieldError(field: Locator, message: string | RegExp): Promise<void> {
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toBeFocused();
  // The hint of a focused field is added to the ids it names (`hint-desc`): the message is the first.
  const id = ((await field.getAttribute('aria-describedby')) ?? '').split(' ')[0] ?? '';
  expect(id).not.toBe('');
  await expect(field.page().locator(`[id="${id}"]`)).toHaveText(message);
}

const lib = (...parts: string[]): string => join(state().vault, 'lib.nvim', ...parts);

/** Until the hub has the task `id` (a file written by the test is seen by its watcher a moment later). */
async function known(page: Page, id: string): Promise<void> {
  await expect
    .poll(
      async () => {
        const r = await page.request.get('/api/tasks/snapshot', { headers: { Authorization: `Bearer ${state().token}` } });
        return r.ok() && (await r.text()).includes(`"${id}"`);
      },
      { timeout: 20_000 },
    )
    .toBe(true);
}

/** Filled, the field is no longer wrong and names no message. */
async function expectCleared(field: Locator): Promise<void> {
  await field.fill('x');
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
  await expect(field).not.toHaveAttribute('aria-describedby', /-error/);
  await field.fill('');
}

/** The writes the page sends while `act` runs (a request that is not a read). */
async function writesDuring(page: Page, act: () => Promise<void>): Promise<string[]> {
  const sent: string[] = [];
  const seen = (r: { method(): string; url(): string }): void => {
    if (r.method() !== 'GET') sent.push(`${r.method()} ${r.url()}`);
  };
  page.on('request', seen);
  try {
    await act();
  } finally {
    page.off('request', seen);
  }
  return sent;
}

test('Detail: an empty step, note or reason says so at the field, with the focus on it, and nothing is written', async ({ page }) => {
  await pair(page);
  await page.locator('button.row', { hasText: 'lib.nvim/alpha' }).first().click();
  const detail = page.locator('[data-task-detail]');
  await expect(detail.locator('.id')).toHaveText('lib.nvim/alpha');

  const step = detail.getByRole('textbox', { name: /^Add a step/ });
  const note = detail.getByRole('textbox', { name: /^Add a note/ });
  const reason = detail.getByRole('textbox', { name: /^Discard this task/ });
  const addStep = detail.getByRole('button', { name: 'Add step', exact: true });
  const addNote = detail.getByRole('button', { name: 'Add note', exact: true });
  const toTask = detail.getByRole('button', { name: 'Make a task of it', exact: true });
  const discard = detail.getByRole('button', { name: 'Discard', exact: true });

  const sent = await writesDuring(page, async () => {
    await expect(addStep).toBeEnabled();
    await addStep.click();
    await expectFieldError(step, 'Enter the step.');
    await expectCleared(step);
    // Enter in the field is the same send.
    await step.press('Enter');
    await expectFieldError(step, 'Enter the step.');

    await expect(addNote).toBeEnabled();
    await addNote.click();
    await expectFieldError(note, 'Enter the note.');
    await expectCleared(note);
    // "Make a task of it" needs the note as well: no form for a task opens for an empty one.
    await note.blur();
    await toTask.click();
    await expectFieldError(note, 'Enter the note.');
    await expect(page.getByRole('dialog', { name: 'New task' })).toHaveCount(0);

    await expect(discard).toBeEnabled();
    await discard.click();
    await expectFieldError(reason, 'Enter the reason.');
    await expectCleared(reason);
  });
  expect(sent).toEqual([]);
});

test('Blocker: "Block" without a blocker says so at the field, with the focus on it; a wrong id is named there too', async ({ page }) => {
  const file = lib('ROADMAP', 'tasks', 'form-errors-b001.md');
  writeFileSync(file, '---\ntitle: Form errors block b001\nstatus: open\nkind: task\n---\n\nA card of one browser test.\n');
  try {
    await pair(page);
    await known(page, 'lib.nvim/form-errors-b001');
    await goTo(page, 'Board');
    const card = page.getByRole('region', { name: 'open', exact: true }).locator('.card', { hasText: 'Form errors block b001' });
    // A key first: the focus of a script is "from the keyboard" only after the last input was one.
    await page.keyboard.press('Shift');
    await card.focus();
    await expect(card).toHaveAttribute('aria-current', 'true');
    await page.keyboard.press('Shift+h');
    const ask = page.getByRole('dialog', { name: 'Blocked by what?' });
    await expect(ask).toBeVisible();
    const field = ask.getByLabel(/^Blocked by/);
    const block = ask.getByRole('button', { name: 'Block', exact: true });

    const sent = await writesDuring(page, async () => {
      await expect(block).toBeEnabled();
      await block.click();
      await expectFieldError(field, 'Enter the id of the task that blocks it.');
      await expect(ask).toBeVisible();
      // Spaces and commas are no id either.
      await field.fill(' , ');
      await field.press('Enter');
      await expectFieldError(field, 'Enter the id of the task that blocks it.');
      // An id that is no open task is said at the field as well (and still as an alert).
      await field.fill('nowhere/nothing');
      await block.click();
      await expect(ask.getByRole('alert')).toContainText('nowhere/nothing');
      await expect(field).toHaveAttribute('aria-invalid', 'true');
      await expect(field).toHaveAttribute('aria-describedby', /^block-unknown/);
    });
    expect(sent).toEqual([]);
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toBeHidden();
  } finally {
    removeFile(file);
  }
});

test('Intent: "Check" with an empty field says so at the field, with the focus on it, and asks the engine nothing', async ({ page }) => {
  await pair(page);
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Paste an intent ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Paste an intent' });
  await expect(dialog).toBeVisible();
  const field = dialog.getByLabel(/^The intent/);
  const check = dialog.getByRole('button', { name: 'Check' });

  const sent = await writesDuring(page, async () => {
    await expect(check).toBeEnabled();
    await check.click();
    await expectFieldError(field, 'Paste the intent or choose its file.');
    await expect(dialog.getByRole('alert')).toHaveCount(0);
    await expectCleared(field);
  });
  expect(sent).toEqual([]);
  // Closed and opened again, the field starts without the message.
  await dialog.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Paste an intent ...' }).click();
  await expect(field).not.toHaveAttribute('aria-invalid', 'true');
});

test('A saved filter: "Save" without a name says so at the field, with the focus on it, and keeps nothing', async ({ page }) => {
  await pair(page);
  await openSide(page, 'filters');
  await page.getByText('Save filter ...').click();
  const name = page.getByLabel('Name of the filter');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expectFieldError(name, 'Enter a name.');
  await expect(page.getByRole('status').getByText(/saved\.$/)).toHaveCount(0);
  await expectCleared(name);
  await name.press('Enter');
  await expectFieldError(name, 'Enter a name.');
  // Nothing was kept: the side bar still offers none of the page's own.
  await expect(page.locator('[data-list^="mine:"]')).toHaveCount(0);
});

test('A new view: "Create view" without a name says so at the field, with the focus on it, and writes nothing', async ({ page }) => {
  await pair(page);
  await goTo(page, 'Saved views');
  const make = page.getByRole('button', { name: 'New view' });
  await expect(make).toBeEnabled();
  await make.click();
  const form = page.getByRole('form', { name: 'New view' });
  const name = form.getByLabel('Name');
  const create = form.getByRole('button', { name: 'Create view' });
  const sent = await writesDuring(page, async () => {
    await expect(create).toBeEnabled();
    await create.click();
    await expectFieldError(name, 'Enter a name.');
    // The browser's own bubble does not stand in for it (`novalidate`): the field is focused by the page, not a popup.
    await name.fill('   ');
    await name.press('Enter');
    await expectFieldError(name, 'Enter a name.');
    // An area is chosen (the vault of the tests has some): only the name is said.
    await expect(form.getByLabel('Kept in area')).not.toHaveAttribute('aria-invalid', 'true');
    await expectCleared(name);
  });
  expect(sent).toEqual([]);
  await form.getByRole('button', { name: 'Cancel' }).click();
});

test('A project: "Add a plan" without a plan chosen says so at the choice, with the focus on it, and writes nothing', async ({ page }) => {
  const head = (fields: string): string => `---\n${fields}\ncreated: 2026-12-19\nupdated: 2026-12-19\n---\n\n`;
  const files: Record<string, string> = {
    [lib('ROADMAP', 'projects', 'form-errors-p001.md')]: head('title: Form errors project p001\nstatus: doing\nareas: [lib.nvim]\nphase_order: []'),
    [lib('ROADMAP', 'plans', 'form-errors-p001-plan.md')]: head('title: Form errors free plan p001\nstatus: doing\nareas: [lib.nvim]\nphase_order: []'),
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  try {
    await pair(page, '/#view=plan');
    const which = page.getByRole('combobox', { name: 'Project', exact: true });
    await expect(which.locator('option', { hasText: 'Form errors project p001' })).toHaveCount(1, { timeout: 20_000 });
    await which.selectOption({ label: 'Form errors project p001' });
    const choice = page.getByRole('combobox', { name: 'Add a plan to the project', exact: true });
    const add = page.getByRole('button', { name: 'Add a plan to the project', exact: true });
    await expect(choice.locator('option', { hasText: 'Form errors free plan p001' })).toHaveCount(1);
    const sent = await writesDuring(page, async () => {
      await expect(add).toBeEnabled();
      await add.click();
      await expectFieldError(choice, 'Choose the plan to add.');
      await choice.selectOption({ label: 'Form errors free plan p001' });
      await expect(choice).not.toHaveAttribute('aria-invalid', 'true');
    });
    expect(sent).toEqual([]);
  } finally {
    for (const file of Object.keys(files)) removeFile(file);
  }
});

test('Minutes: "Add" and the three kinds with an empty line say so at the field, with the focus on it, and write nothing', async ({ page }) => {
  const meetings = lib('MEETINGS');
  mkdirSync(meetings, { recursive: true });
  const slug = 'form-errors-m007';
  const file = join(meetings, `${slug}.md`);
  const next = new Date(Date.now() + 3 * 24 * 3600_000);
  const two = (n: number): string => String(n).padStart(2, '0');
  const day = `${next.getFullYear()}-${two(next.getMonth() + 1)}-${two(next.getDate())}`;
  writeFileSync(file, `---\ntitle: Form errors m007\nstatus: planned\ndate: ${day}\ntime: "10:00"\nduration: 1h\ntasks: [lib.nvim/alpha]\n---\n\nA meeting of one browser test.\n`);
  try {
    await pair(page);
    await page.locator('button.row', { hasText: 'lib.nvim/alpha' }).first().click();
    await page.locator('[data-task-detail]').getByRole('button', { name: 'Form errors m007' }).click();
    const meeting = page.getByRole('dialog', { name: /Form errors m007/ });
    await expect(meeting).toBeVisible();
    await meeting.getByRole('tab', { name: 'In the meeting' }).click();
    const field = meeting.getByPlaceholder('Write a line, Enter adds it');
    const add = meeting.getByRole('button', { name: 'Add', exact: true });
    const sent = await writesDuring(page, async () => {
      await expect(add).toBeEnabled();
      await add.click();
      await expectFieldError(field, 'Write the line first.');
      // The help of the shortcuts is still named, after the message.
      await expect(field).toHaveAttribute('aria-describedby', /^minutes-line-error minutes-help/);
      // Filled, only the help is named again.
      await field.fill('x');
      await expect(field).toHaveAttribute('aria-describedby', /^minutes-help/);
      await field.fill('');
      for (const kind of ['Task', 'Decision', 'Question']) {
        const button = meeting.getByRole('button', { name: new RegExp(`^. ${kind}$`) });
        await expect(button).toBeEnabled();
        await button.click();
        await expectFieldError(field, 'Write the line first.');
        await expectCleared(field);
      }
    });
    expect(sent).toEqual([]);
  } finally {
    removeFile(file);
  }
});
