// @vitest-environment jsdom
// The quick entry of Worktime in a DOM: what the line would do is asked of the engine (a dry run) and said before it is
// written, only what was said is written (on the version of the day it was said for), a refusal stands at the field once
// the text was left or sent, and nothing of it is there without the capability. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Result } from '../lib/contract';
import { emptyForm } from '../lib/timeEntries';
import WorktimeView from './WorktimeView.svelte';

type Made = ReturnType<typeof make>;
const TODAY = '2026-11-20';
const NOW = new Date(`${TODAY}T10:40:00`).getTime();
const CAPS = ['time_entries', 'time_ops', 'time_stats', 'time_log', 'time_log_entry'];

const LOGGED = { start: '10:30', open: true, type: 'work', title: 'Fall XY', tags: ['sap-1'], ended: { start: '09:00', end: '10:30', type: 'meeting', title: 'Runde' } };
const answer = (entry: Record<string, unknown>): Result =>
  ({ kind: 'tasks.result', ok: entry['ok'], dry_run: true, results: [{ n: 1, op: 'time_log', changed_ids: [], ...entry }] }) as unknown as Result;
const would = (etag: string | null = 'sha256:one', logged: Record<string, unknown> = LOGGED): Result =>
  answer({ ok: true, outcome: 'would_change', ...(etag === null ? {} : { etag_before: etag }), logged });
const refused = (code: string, message: string): Result => answer({ ok: false, outcome: 'failed', error: { code, message, retryable: false } });

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) {
    await new Promise((r) => setTimeout(r, 10));
    await settle();
  }
  expect(ok()).toBe(true);
}
async function show(caps = CAPS): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = caps;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(WorktimeView, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}
const get = <T extends HTMLElement>(root: HTMLElement, name: string): T => root.querySelector<T>(`[data-worktime-quick-${name}]`)!;
const type = (root: HTMLElement, name: string, value: string): void => {
  const el = get<HTMLInputElement>(root, name);
  el.value = value;
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  flushSync();
};
const enter = (root: HTMLElement): void => {
  root.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
};
const said = (root: HTMLElement): string => get(root, 'said').textContent ?? '';
const written = (m: Made) => m.hub.sent.filter((r) => r.dry_run !== true);

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('Worktime: the quick entry', () => {
  it('says what the line would do before anything is written, then writes just that', async () => {
    const { m, root } = await show();
    expect(get<HTMLInputElement>(root, 'date').value).toBe(TODAY);
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY beginnen #sap-1');
    await until(() => said(root) !== '');
    expect(said(root)).toBe('Ab 10:30, offen · Arbeitszeit: Fall XY #sap-1. „Runde“ endet um 10:30.');
    expect(m.hub.sent).toHaveLength(1);
    const op = { op: 'time_log', area: m.app.timeArea, date: TODAY, text: '10:30 Fall XY beginnen #sap-1' };
    expect(m.hub.sent[0]).toMatchObject({ dry_run: true, ops: [op] });
    enter(root);
    await until(() => written(m).length === 1);
    expect(written(m)[0]!.ops).toEqual([{ ...op, if_match: 'sha256:one' }]);
    await until(() => get<HTMLInputElement>(root, 'text').value === '');
    expect(said(root)).toBe('');
    expect(document.activeElement).toBe(get(root, 'text'));
  });

  it('sends the day, the times and the type that were given; 00:00 is the end of the day', async () => {
    const { m, root } = await show();
    m.hub.next_ops = would(null, { start: '22:00', end: '24:00', type: 'break', title: 'X', tags: [] });
    type(root, 'date', '2026-11-18');
    type(root, 'start', '22:00');
    type(root, 'end', '00:00');
    type(root, 'type', 'break');
    type(root, 'text', 'X');
    await until(() => said(root) !== '');
    expect(said(root)).toBe('22:00–24:00 · Kurze Pause: X.');
    enter(root);
    await until(() => written(m).length === 1);
    // the day had no file: the write says so
    expect(written(m)[0]!.ops).toEqual([{ op: 'time_log', area: m.app.timeArea, date: '2026-11-18', text: 'X', at: '22:00', end: '24:00', type: 'break', if_match: '' }]);
  });

  it('Enter before the answer brings the answer, writes nothing and says that it takes another Enter', async () => {
    const { m, root } = await show();
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY');
    enter(root);
    await until(() => said(root) !== '');
    expect(said(root)).toMatch(/„Runde“ endet um 10:30\. Enter noch einmal, um es einzutragen\.$/);
    // in the live region a screen reader reads out
    expect(get(root, 'said').getAttribute('aria-live')).toBe('polite');
    expect(written(m)).toHaveLength(0);
    enter(root);
    await until(() => written(m).length === 1);
    // the next line that rests is only shown: nothing was pressed for it
    await until(() => get<HTMLInputElement>(root, 'text').value === '' && !m.app.saving);
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY');
    await until(() => said(root) !== '');
    expect(said(root)).not.toContain('Enter');
  });

  it('an answer for another line is never written', async () => {
    const { m, root } = await show();
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY');
    await until(() => said(root) !== '');
    type(root, 'text', '10:30 Fall XYZ');
    expect(said(root)).toBe('');
    m.hub.next_ops = would('sha256:one', { ...LOGGED, title: 'Fall XYZ' });
    enter(root);
    await until(() => said(root).includes('XYZ'));
    expect(written(m)).toHaveLength(0);
  });

  it('a refusal stands at the field once the text was left, not while it is typed', async () => {
    const { m, root } = await show();
    const text = get<HTMLInputElement>(root, 'text');
    m.hub.next_ops = refused('invalid_argument', 'time_log needs at');
    type(root, 'text', 'Fall XY');
    await until(() => m.hub.sent.length === 1);
    await settle();
    expect(said(root)).toBe('');
    expect(text.getAttribute('aria-invalid')).toBe('false');
    text.dispatchEvent(new FocusEvent('blur'));
    await settle();
    expect(said(root)).toBe('time_log needs at');
    expect(text.getAttribute('aria-invalid')).toBe('true');
    expect(text.getAttribute('aria-describedby')).toBe(get(root, 'said').id);
  });

  it('the day changed since: nothing is lost, what the line does now is said', async () => {
    const { m, root } = await show();
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY');
    await until(() => said(root) !== '');
    m.hub.ops_queue = [refused('conflict', 'the day changed'), would('sha256:two', { start: '10:30', open: true, type: 'work', title: 'Fall XY', tags: [] })];
    enter(root);
    await until(() => said(root) === 'Ab 10:30, offen · Arbeitszeit: Fall XY. Enter noch einmal, um es einzutragen.');
    expect(get<HTMLInputElement>(root, 'text').value).toBe('10:30 Fall XY');
    enter(root);
    await until(() => written(m).length === 2);
    expect(written(m)[1]!.ops[0]).toMatchObject({ if_match: 'sha256:two' });
  });

  it('a line typed on while the one before is written stays', async () => {
    const { m, root } = await show();
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY');
    await until(() => said(root) !== '');
    enter(root);
    type(root, 'text', '11:00 Fall Z');
    await until(() => written(m).length === 1 && !m.app.saving);
    await settle();
    expect(get<HTMLInputElement>(root, 'text').value).toBe('11:00 Fall Z');
  });

  it('goes to the area of the entry saved last, or the one chosen here, which is the last one then', async () => {
    const { m, root } = await show();
    const other = 'side';
    m.app.hubAreas = [{ name: 'pub' }, { name: other }] as typeof m.app.hubAreas;
    await settle();
    // at once, not only once the list is read again
    const saving = m.app.saveTimeEntry(emptyForm(other, TODAY, '08:00', '09:00'), null);
    flushSync();
    expect(get<HTMLSelectElement>(root, 'area').value).toBe(other);
    await saving;
    m.hub.next_ops = would();
    type(root, 'text', '10:30 Fall XY');
    await until(() => said(root) !== '');
    expect(m.hub.sent.at(-1)!.ops[0]).toMatchObject({ area: other });
    m.hub.next_ops = would();
    type(root, 'area', 'pub');
    expect(said(root)).toBe('');
    await until(() => said(root) !== '');
    expect(m.hub.sent.at(-1)!.ops[0]).toMatchObject({ area: 'pub' });
    enter(root);
    await until(() => get<HTMLInputElement>(root, 'text').value === '');
    expect(m.app.timeArea).toBe('pub');
  });

  it('is not there without the capability', async () => {
    const { root } = await show(CAPS.filter((c) => c !== 'time_log_entry'));
    expect(root.querySelector('[data-worktime-new]')).not.toBeNull();
    expect(root.querySelector('[data-worktime-quick]')).toBeNull();
  });
});
