// @vitest-environment jsdom
// *Fetch calendar entries ... (<name>)* in a DOM: the button stands in the bar of the time layer only when another page
// answered that it supplies calendar entries, and the dialog asks it for the span, the fineness and what comes along,
// shows the engine's dry run of what came and writes after *Import*. The supplier is a double of web/suppliers.ts; the
// protocol itself is tested in web/suppliers.test.ts. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { OpsRequest } from '../lib/api';
import type { TimeImportReport } from '../lib/contract';
import type { Fetched, TimeQuery, TimeSupplier, TimeSuppliers } from '../web/suppliers';
import CalendarView from './CalendarView.svelte';
import TimeFetchDialog from './TimeFetchDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['time_entries', 'time_ops'];
const CASEDESK: TimeSupplier = { from: 'casedesk-web', name: 'casedesk', since: null, options: { modes: ['merged', 'exact'], away: true, breaks: true, notes: true } };
const DOC = {
  schema: 'time-blocks/1' as const,
  source: 'casedesk',
  days: [TODAY],
  entries: [{ date: TODAY, start: '09:00', end: '10:00', type: 'work', title: 'Case 1', key: 'pc1:1' }],
};
const REPORT: TimeImportReport = { source: 'casedesk', added: 1, replaced: 0, removed: 0, unchanged: 0, kept: 0, failed: 0, conflicts: [], days: [] };

let mounted: ReturnType<typeof mount>[] = [];
let stop: (() => void) | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) await settle();
  expect(ok()).toBe(true);
}

/** A supplier double: who answers, and what a read gives (the queries are kept). */
function double(found: TimeSupplier[], answer: Fetched = { ok: true, doc: DOC }) {
  const queries: TimeQuery[] = [];
  let finds = 0;
  const suppliers: TimeSuppliers = {
    find: async () => {
      finds += 1;
      return found;
    },
    fetch: async (_s, q) => {
      queries.push(q);
      return answer;
    },
  };
  return { suppliers, queries, finds: () => finds };
}

async function show(suppliers: TimeSuppliers | undefined, caps = CAPS) {
  const m = make({ token: 't', now: NOW, ...(suppliers ? { timeSuppliers: suppliers } : {}) });
  stop = () => m.app.stop();
  m.hub.capabilities = caps;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(CalendarView, { target: root, props: { app: m.app } }));
  mounted.push(mount(TimeFetchDialog, { target: root, props: { app: m.app } }));
  await settle();
  return { m, root };
}

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
});

const reportOf = (request: OpsRequest, report: TimeImportReport) => ({
  kind: 'tasks.result',
  ok: true,
  dry_run: request.dry_run === true,
  results: [{ n: 1, op: 'time_import', ok: true, outcome: 'changed', changed_ids: [], report }],
});

describe('fetching calendar entries from another page', () => {
  it('shows the button only when a supplier answered, and not without writing', async () => {
    const none = await show(double([]).suppliers);
    await settle();
    expect(none.root.querySelector('[data-time-fetch-open]')).toBeNull();
    expect(none.root.querySelector('[data-time-import-open]')).not.toBeNull();
    afterEachCleanup();
    const without = await show(undefined);
    expect(without.root.querySelector('[data-time-fetch-open]')).toBeNull();
    afterEachCleanup();
    const d = double([CASEDESK]);
    const reading = await show(d.suppliers, ['time_entries']);
    await settle();
    expect(reading.root.querySelector('[data-time-fetch-open]')).toBeNull();
    expect(d.finds()).toBe(0);
  });

  it('asks the supplier for the span and what comes along, shows the dry run and imports after Import', async () => {
    const d = double([CASEDESK]);
    const { m, root } = await show(d.suppliers);
    await until(() => root.querySelector('[data-time-fetch-open="casedesk-web"]') !== null);
    const open = root.querySelector<HTMLButtonElement>('[data-time-fetch-open="casedesk-web"]')!;
    expect(open.textContent).toContain('casedesk');
    open.click();
    await settle();
    const dialog = root.querySelector<HTMLDialogElement>('[data-time-fetch]')!;
    expect(dialog.open).toBe(true);
    // the options the supplier offers are there and off at first
    const notes = dialog.querySelector<HTMLInputElement>('[data-time-fetch-notes]')!;
    expect(notes.checked).toBe(false);
    notes.click();
    dialog.querySelector<HTMLInputElement>('[data-time-fetch-mode="exact"]')!.click();
    dialog.querySelector<HTMLInputElement>('[data-time-fetch-span="week"]')!.click();
    await settle();
    m.hub.ops_queue.push(reportOf({ client_op_id: 'x', dry_run: true, ops: [] }, REPORT) as never);
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => dialog.querySelector('[data-time-fetch-summary]') !== null);
    // the week of Friday 2026-11-20, as the calendar counts it
    expect(d.queries).toEqual([{ since: '2026-11-16', until: '2026-11-22', mode: 'exact', away: false, breaks: false, notes: true }]);
    expect(m.hub.sent.at(-1)).toMatchObject({ dry_run: true, ops: [{ op: 'time_import', area: expect.any(String), doc: DOC }] });
    expect(dialog.querySelector('[data-time-fetch-summary]')!.textContent).toMatch(/1/);

    m.hub.ops_queue.push(reportOf({ client_op_id: 'x', ops: [] }, REPORT) as never);
    dialog.querySelector<HTMLButtonElement>('[data-time-fetch-run]')!.click();
    await until(() => dialog.querySelector('[data-time-fetch-done]') !== null);
    const written = m.hub.sent.at(-1)!;
    expect(written.dry_run).not.toBe(true);
    expect(written.ops).toEqual([{ op: 'time_import', area: expect.any(String), doc: DOC }]);
  });

  it('says why nothing came and writes nothing', async () => {
    const d = double([CASEDESK], { ok: false, code: 'refused', message: '' });
    const { m, root } = await show(d.suppliers);
    await until(() => root.querySelector('[data-time-fetch-open]') !== null);
    root.querySelector<HTMLButtonElement>('[data-time-fetch-open]')!.click();
    await settle();
    const dialog = root.querySelector<HTMLDialogElement>('[data-time-fetch]')!;
    const sent = m.hub.sent.length;
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => dialog.querySelector('[data-time-fetch-problem]') !== null);
    expect(d.queries).toEqual([{ since: TODAY, until: TODAY, mode: 'merged', away: false, breaks: false, notes: false }]);
    expect(dialog.querySelector('[data-time-fetch-problem]')!.textContent).toContain('casedesk');
    expect(m.hub.sent.length).toBe(sent);
    expect(dialog.querySelector('[data-time-fetch-run]')).toBeNull();
  });

  it('names what the supplier answered in words of its own: no work log open, busy', async () => {
    for (const [code, word] of [
      ['unavailable', /work log|Worklog/],
      ['busy', /another answer|andere Antwort/],
    ] as const) {
      const d = double([CASEDESK], { ok: false, code, message: 'no worklog folder chosen' });
      const { root } = await show(d.suppliers);
      await until(() => root.querySelector('[data-time-fetch-open]') !== null);
      root.querySelector<HTMLButtonElement>('[data-time-fetch-open]')!.click();
      await settle();
      const dialog = root.querySelector<HTMLDialogElement>('[data-time-fetch]')!;
      dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await until(() => dialog.querySelector('[data-time-fetch-problem]') !== null);
      const text = dialog.querySelector('[data-time-fetch-problem]')!.textContent ?? '';
      expect(text).toMatch(word);
      expect(text).not.toContain('no worklog folder chosen');
      afterEachCleanup();
    }
  });

  it('refuses a free span longer than the hand-over takes before it asks', async () => {
    const d = double([CASEDESK]);
    const { root } = await show(d.suppliers);
    await until(() => root.querySelector('[data-time-fetch-open]') !== null);
    root.querySelector<HTMLButtonElement>('[data-time-fetch-open]')!.click();
    await settle();
    const dialog = root.querySelector<HTMLDialogElement>('[data-time-fetch]')!;
    dialog.querySelector<HTMLInputElement>('[data-time-fetch-span="free"]')!.click();
    await settle();
    const since = dialog.querySelector<HTMLInputElement>('[data-time-fetch-since]')!;
    since.value = '2026-01-01';
    since.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(dialog.querySelector('[data-time-fetch-span-bad]')).not.toBeNull();
    expect(dialog.querySelector<HTMLButtonElement>('[data-time-fetch-ask]')!.disabled).toBe(true);
    dialog.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await settle();
    expect(d.queries).toEqual([]);
  });
});

function afterEachCleanup(): void {
  for (const x of mounted) void unmount(x);
  mounted = [];
  stop?.();
  stop = undefined;
  document.body.replaceChildren();
}
