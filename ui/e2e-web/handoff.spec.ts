// Requests of another page from disk (casedesk-web) for the open vault (web/handoff.ts): the page reads only after the
// person allowed it and writes only after a yes to the change itself; the engine writes as for the page's own changes.
// The other page is a second tab of the same file: every page from disk shares the origin, as casedesk.html does.

import { expect, test, type Page } from '@playwright/test';
import { disk, fakePicker, pageUrl, vaultFiles, watchPage } from './page';

async function openVault(page: Page): Promise<void> {
  await fakePicker(page, vaultFiles());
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

  // a request outside the set is refused without a question
  expect(await ask(other, { type: 'ops', op: { op: 'done', id: 'lib.nvim/antwort-zum-workaround-senden' } })).toMatchObject({
    ok: false,
    error: { code: 'invalid_argument' },
  });
});
