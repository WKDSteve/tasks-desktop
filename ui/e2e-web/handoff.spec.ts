// Requests of another page from disk (casedesk-web) for the open vault (web/handoff.ts): the page reads only after the
// person allowed it and writes only after a yes to the change itself; the engine writes as for the page's own changes.
// The other page is a second tab of the same file: every page from disk shares the origin, as casedesk.html does.

import { expect, isMachineFault, test } from './load-guard';
import type { Page } from '@playwright/test';
import { disk, editOnDisk, fakePicker, pageUrl, vaultFiles, violations, watchPage } from './page';

async function openVault(page: Page, extra: Record<string, string> = {}): Promise<void> {
  await fakePicker(page, { ...vaultFiles(), ...extra });
  await page.goto(pageUrl());
  await page.getByRole('button', { name: /Choose folder|Ordner wählen/ }).click();
  await expect(page.getByText('Eta tests').first()).toBeVisible({ timeout: 30_000 });
}

/** A request from the other tab, and the answer to it. */
async function ask(other: Page, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return other.evaluate(
    (b) =>
      new Promise<Record<string, unknown>>((resolve) => {
        const channel = new BroadcastChannel('tasks-web.handoff');
        const id = `t-${Math.random()}`;
        channel.addEventListener('message', (ev) => {
          const d = ev.data as Record<string, unknown>;
          if (d['id'] === id && d['type'] === 'answer') {
            channel.close();
            resolve(d);
          }
        });
        channel.postMessage({ schema: 'tasks-handoff/1', to: 'tasks-web', from: 'casedesk-web', id, ...b });
      }),
    body,
  );
}

test('another page reads after an allow and writes a task after a yes; a no writes nothing', async ({ page, context }) => {
  await watchPage(page);
  await openVault(page);
  const other = await context.newPage();
  await other.goto(pageUrl());

  // a read asks once
  const reading = ask(other, { type: 'read', what: 'case_tasks', tag: 'sap-1268054' });
  const allow = page.getByRole('dialog', { name: /another page|andere Seite/i });
  await expect(allow).toBeVisible();
  await allow.getByRole('button', { name: /^(Allow|Erlauben)$/ }).click();
  expect(await reading).toMatchObject({ ok: true, data: { tasks: [] } });

  // a change the person refuses writes nothing
  const before = await disk(page);
  const op = {
    op: 'new',
    area: 'lib.nvim',
    title: 'Antwort zum Workaround senden',
    fields: { kind: 'task', tags: ['sap-1268054', 'antwort-senden'], actor: 'pair' },
    body: 'Folgearbeit zum Fall `sap-1268054`.\n\n## Notizen\n',
  };
  const refused = ask(other, { type: 'ops', op, remind: '+5d' });
  const question = page.getByRole('dialog', { name: /casedesk-web/ });
  await expect(question).toContainText('Antwort zum Workaround senden');
  await expect(question).toContainText('sap-1268054, antwort-senden');
  await question.getByRole('button', { name: /^(No|Nein)$/ }).click();
  expect(await refused).toMatchObject({ ok: false, error: { code: 'refused' } });
  expect(await disk(page)).toEqual(before);

  // Escape is a no as well
  const left = ask(other, { type: 'ops', op, remind: '+5d' });
  await expect(question).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await left).toMatchObject({ ok: false, error: { code: 'refused' } });
  expect(await disk(page)).toEqual(before);

  // a yes: the task, its tags and the reminder are in the file, and the read finds it
  const written = ask(other, { type: 'ops', op, remind: '+5d' });
  await page.getByRole('dialog', { name: /casedesk-web/ }).getByRole('button', { name: /^(Write it|Schreiben)$/ }).click();
  const answer = await written;
  expect(answer).toMatchObject({ ok: true, data: { id: 'lib.nvim/antwort-zum-workaround-senden' } });
  const file = (await disk(page))['lib.nvim/ROADMAP/tasks/antwort-zum-workaround-senden.md'];
  expect(file).toMatch(/\ntags: \[sap-1268054, antwort-senden\]\n/);
  // the engine keeps the reminder as the day it stands for: five days after the task was made
  const created = /\ncreated: (\d{4}-\d{2}-\d{2})\n/.exec(file ?? '')?.[1] ?? '';
  const day = new Date(`${created}T12:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 5);
  expect(file).toContain(`\nremind: ${day.toISOString().slice(0, 10)}\n`);
  expect(file).toContain('Folgearbeit zum Fall `sap-1268054`.');
  const found = await ask(other, { type: 'read', what: 'case_tasks', tag: 'sap-1268054' });
  expect(found).toMatchObject({ ok: true, data: { tasks: [{ id: 'lib.nvim/antwort-zum-workaround-senden' }] } });
  // the task of the case with its text, as the engine reads it
  const one = await ask(other, { type: 'read', what: 'task', task: 'lib.nvim/antwort-zum-workaround-senden' });
  expect(one).toMatchObject({ ok: true, data: { task: { id: 'lib.nvim/antwort-zum-workaround-senden', title: 'Antwort zum Workaround senden', tags: ['sap-1268054', 'antwort-senden'], body_truncated: false } } });
  const task = (one['data'] as { task: { body: string; etag: unknown } }).task;
  expect(task.body).toContain('Folgearbeit zum Fall `sap-1268054`.');
  expect(typeof task.etag).toBe('string');

  // a request outside the set is refused without a question
  expect(await ask(other, { type: 'ops', op: { op: 'done', id: 'lib.nvim/antwort-zum-workaround-senden' } })).toMatchObject({
    ok: false,
    error: { code: 'invalid_argument' },
  });
});

test('another page hands in calendar entries: a dry run in the question, written after a yes, a hand edit kept', async ({ page, context }) => {
  await watchPage(page);
  // the area of the calendar entries is a folder of the vault like every area (the engine makes none)
  await openVault(page, { 'Zeit/ROADMAP/README.md': '# Zeit\n' });
  const other = await context.newPage();
  await other.goto(pageUrl());
  const day = 'Zeit/TIME/2026-12-01.md';
  const block = (n: number, start: string, end: string, title: string) => ({
    date: '2026-12-01',
    start,
    end,
    type: 'work',
    title,
    tags: [`sap-10000${n}`],
    key: `pc1:2026-12-01:${n}`,
    certainty: 'likely',
  });
  const doc = (entries: Record<string, unknown>[]) => ({ schema: 'time-blocks/1', source: 'casedesk', tz: 'Europe/Vienna', days: ['2026-12-01'], entries });
  const first = [block(1, '09:00', '10:15', 'Case 100001'), block(2, '10:30', '11:00', 'Case 100002')];

  // the question shows the entries and the dry run; a yes writes the day file of the area
  const written = ask(other, { type: 'ops', op: { op: 'time_import', area: 'Zeit', doc: doc(first) } });
  const question = page.getByRole('dialog', { name: /casedesk-web/ });
  await expect(question).toContainText(/Calendar entries into Zeit|Kalendereinträge in Zeit/);
  await expect(question).toContainText('2026-12-01 09:00–10:15 work: Case 100001 #sap-100001');
  await expect(question).toContainText(/2 (new|neu), 0 (replaced|ersetzt)/);
  await question.getByRole('button', { name: /^(Write it|Schreiben)$/ }).click();
  expect(await written).toMatchObject({ ok: true, data: { written: true, report: { added: 2 } } });
  const text = (await disk(page))[day] ?? '';
  expect(text).toContain('09:00-10:15 work: Case 100001 #sap-100001 {source=casedesk key=pc1:2026-12-01:1');
  expect(text).toContain('10:30-11:00 work: Case 100002');

  // the same entries again change nothing: answered without a question
  expect(await ask(other, { type: 'ops', op: { op: 'time_import', area: 'Zeit', doc: doc(first) } })).toMatchObject({
    ok: true,
    data: { written: false, report: { unchanged: 2 } },
  });

  // an entry changed here by hand stays, and the question names it; a no writes nothing
  await editOnDisk(page, day, text.replace('work: Case 100001 ', 'work: Case 100001 checked '));
  await expect.poll(async () => (await disk(page))[day]).toContain('Case 100001 checked');
  const before = await disk(page);
  const second = [block(1, '09:00', '10:30', 'Case 100001'), block(2, '10:30', '11:15', 'Case 100002')];
  const refused = ask(other, { type: 'ops', op: { op: 'time_import', area: 'Zeit', doc: doc(second) } });
  await expect(question).toContainText(/1 (replaced|ersetzt)/);
  await expect(question).toContainText(/(by hand|von Hand).*2026-12-01 09:00–10:30 Case 100001/);
  await question.getByRole('button', { name: /^(No|Nein)$/ }).click();
  expect(await refused).toMatchObject({ ok: false, error: { code: 'refused' } });
  expect(await disk(page)).toEqual(before);

  // a document that is not one is refused without a question, with the reason
  const bad = await ask(other, { type: 'ops', op: { op: 'time_import', area: 'Zeit', doc: doc([{ ...first[0], sum: 'abc' }]) } });
  expect(bad).toMatchObject({ ok: false, error: { code: 'invalid_argument', message: 'time_import: entries[0]: unknown field' } });
});

test('the calendar fetches entries from a supplier in another tab: a button only after its answer, its read, the dry run, the import', async ({ page, context }) => {
  const seen = await watchPage(page);
  const d = new Date();
  const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  await openVault(page, { 'Zeit/ROADMAP/README.md': '# Zeit\n' });
  const calendar = async () => {
    await page.getByRole('menuitem', { name: /^Office(,|$)/ }).click();
    await page.getByRole('menuitemradio', { name: /^(Calendar|Kalender)$/ }).or(page.getByRole('menuitem', { name: /^(Calendar|Kalender)$/ })).first().click();
    await expect(page.locator('[data-calendar-time]')).toBeVisible({ timeout: 30_000 });
  };
  // no supplier: no button
  await calendar();
  await expect(page.locator('[data-time-import-open]')).toBeVisible();
  await page.waitForTimeout(1500);
  await expect(page.locator('[data-time-fetch-open]')).toHaveCount(0);

  // casedesk-web in another tab answers the question and hands over what it is asked for (it asks its own person first,
  // which this stand-in leaves out); it keeps the read it got
  const other = await context.newPage();
  await other.goto(pageUrl());
  await other.evaluate((day) => {
    const channel = new BroadcastChannel('tasks-web.handoff');
    const w = window as unknown as { reads: unknown[] };
    w.reads = [];
    channel.addEventListener('message', (ev) => {
      const m = ev.data as Record<string, unknown>;
      const back = { schema: 'tasks-handoff/1', from: 'casedesk-web', to: 'tasks-web', id: m['id'] };
      if (m['type'] === 'hello' && m['want'] === 'time-entries') {
        channel.postMessage({ ...back, type: 'here', supplies: 'time-entries', name: 'casedesk', since: null, options: { modes: ['merged', 'exact'], away: true, breaks: true, notes: true } });
      }
      if (m['type'] === 'read' && m['what'] === 'time-entries' && m['to'] === 'casedesk-web') {
        w.reads.push(m);
        const entries = [
          { date: day, start: '09:00', end: '10:15', type: 'work', title: 'Case 100003', tags: ['sap-100003'], key: `pc1:${day}:1`, certainty: 'likely', ...(m['notes'] ? { note: 'called back' } : {}) },
        ];
        channel.postMessage({ ...back, type: 'answer', ok: true, data: { doc: { schema: 'time-blocks/1', source: 'casedesk', tz: 'Europe/Vienna', days: [day], entries } } });
      }
    });
  }, today);

  // the layer is asked again when it is switched on: now the supplier answers
  await page.bringToFront();
  await page.locator('[data-calendar-time]').uncheck();
  await page.locator('[data-calendar-time]').check();
  const open = page.locator('[data-time-fetch-open="casedesk-web"]');
  await expect(open).toContainText('casedesk');
  await open.click();
  const dialog = page.getByRole('dialog', { name: /casedesk/ });
  await expect(dialog).toBeVisible();
  expect(await violations(page)).toEqual([]);
  await dialog.locator('[data-time-fetch-notes]').check();
  await dialog.locator('[data-time-fetch-area]').selectOption('Zeit');
  await dialog.locator('[data-time-fetch-ask]').click();
  await expect(dialog.locator('[data-time-fetch-summary]')).toContainText(/1 (new|neu)/);
  expect(await other.evaluate(() => (window as unknown as { reads: unknown[] }).reads)).toEqual([
    expect.objectContaining({ since: today, until: today, mode: 'merged', away: false, breaks: false, notes: true }),
  ]);
  // nothing written before Import
  expect(Object.keys(await disk(page)).filter((p) => p.startsWith('Zeit/TIME/'))).toEqual([]);
  await dialog.locator('[data-time-fetch-run]').click();
  await expect(dialog.locator('[data-time-fetch-done]')).toBeVisible({ timeout: 15_000 });
  const file = (await disk(page))[`Zeit/TIME/${today}.md`] ?? '';
  expect(file).toContain('09:00-10:15 work: Case 100003 #sap-100003 {source=casedesk');
  expect(file).toContain('called back');
  expect(await violations(page)).toEqual([]);
  expect(seen.errors.filter((line) => !isMachineFault(line))).toEqual([]);
});
