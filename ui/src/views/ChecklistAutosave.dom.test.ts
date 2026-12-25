// @vitest-environment jsdom
// An open entry of a list saves its title, tags and text by itself: a moment after the last change (one write for a
// pause), at once when the focus leaves the form or the entry is closed. One write at a time, each on the version the
// one before made (`etag_after`); what is typed meanwhile goes into the next; a write of the page under way is waited
// for, nothing is lost. A version from elsewhere over something typed is a conflict the person settles; an empty title
// is not sent, the rest is. The double of the engine here applies `entry_set` and judges `if_match` as the engine does.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, type ChecklistQuery, type OpsRequest } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { AUTOSAVE_MS } from '../lib/checklistApp';
import type { ChecklistEntry, Result } from '../lib/contract';
import ListsView from './ListsView.svelte';

type Made = ReturnType<typeof make>;

const LIST = '_list-support';
const ID = `${LIST}/a`;
const SUPPORT = { id: LIST, title: 'Support', created: '2026-11-01T08:00:00Z', total: 2, open: 2, etag: 'sha256:l1' };

function entry(slug: string, more: Partial<ChecklistEntry> = {}): ChecklistEntry {
  return {
    id: `${LIST}/${slug}`,
    slug,
    title: `Eintrag ${slug}`,
    created: '2026-11-20T09:00:00Z',
    tags: ['sap'],
    text: 'Alt',
    file: `${LIST}/${slug}.md`,
    etag: `sha256:${slug}`,
    ...more,
  } as ChecklistEntry;
}

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

/** What is under way comes to its end. The clock of the test stands still and is moved here, never by the real one: a
 *  busy machine makes no case longer and none run into its time limit. */
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await vi.advanceTimersByTimeAsync(20);
    flushSync();
  }
}

/** The pause after the last key is over. */
async function pause(): Promise<void> {
  vi.advanceTimersByTime(AUTOSAVE_MS);
  await settle();
}

/** The engine's `entry_set`: refused on another version than the one there is, else applied with a new one. */
function engine(m: Made): void {
  const answer = m.hub.ops.bind(m.hub);
  let n = 0;
  m.hub.ops = async (request: OpsRequest): Promise<Result> => {
    const result = await answer(request);
    request.ops.forEach((op, i) => {
      if (op.op !== 'entry_set' && op.op !== 'entry_delete') return;
      const list = m.hub.checklistEntries.get(LIST) ?? [];
      const at = list.findIndex((e) => e.id === op.id);
      const results = result.results as unknown as Record<string, unknown>[];
      if (at < 0) {
        results[i] = { n: i + 1, op: op.op, id: op.id, ok: false, error: { code: 'not_found', message: 'no such entry' } };
        return;
      }
      if (op.op === 'entry_delete') {
        list.splice(at, 1);
        return;
      }
      const was = list[at]!;
      if (op.if_match !== was.etag) {
        results[i] = { n: i + 1, op: op.op, id: op.id, ok: false, error: { code: 'conflict', message: 'changed meanwhile' } };
        return;
      }
      n += 1;
      const etag = `sha256:v${n}`;
      const next = { ...was, etag } as ChecklistEntry;
      if (op.title !== undefined) next.title = op.title;
      if (op.tags !== undefined) next.tags = op.tags;
      if (op.body !== undefined) next.text = op.body.trim();
      if (op.done !== undefined) next.done = op.done ? '2026-11-25' : undefined;
      list[at] = next;
      results[i] = { ...results[i], etag_after: etag, inverse: { op: 'entry_set', id: op.id, body: was.text, if_match: etag } };
    });
    return result;
  };
}

async function boot(): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: new Date('2026-11-25T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = ['checklists', 'checklist'];
  m.hub.checklistLists = [SUPPORT];
  m.hub.checklistEntries.set(LIST, [entry('a'), entry('b')]);
  m.hub.doc = snapshot([]);
  engine(m);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ListsView, { target: root, props: { app: m.app } }));
  await settle();
  root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
  await settle();
  return { m, root };
}

const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops);
const field = <T extends HTMLElement>(root: HTMLElement, name: string) => root.querySelector<T>(`[data-entry="${ID}"] [data-entry-${name}]`)!;
const status = (root: HTMLElement) => field(root, 'autosave').textContent;

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.innerHTML = '';
  vi.useRealTimers();
});

describe('an open entry saves itself', () => {
  it('has no Save button: a pause after typing is one write of what changed, on the version shown', async () => {
    const { m, root } = await boot();
    expect(root.querySelector('[data-entry-save]')).toBeNull();
    type(field(root, 'body'), 'N');
    type(field(root, 'body'), 'Neu');
    type(field(root, 'tags'), 'sap hiva');
    await settle();
    expect(sent(m)).toEqual([]);
    await pause();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', tags: ['sap', 'hiva'], body: 'Neu' }]);
    expect(status(root)).toBe('Gespeichert');
    expect(field(root, 'autosave').getAttribute('role')).toBe('status');
    // nothing more to write: another pause sends nothing
    await pause();
    expect(sent(m)).toHaveLength(1);
  });

  it('chains the versions and takes what was typed while a write was on its way into the next one', async () => {
    const { m, root } = await boot();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Eins');
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(status(root)).toBe('Speichert …');
    type(field(root, 'body'), 'Eins zwei');
    await pause();
    // one write at a time: the second waits for the answer of the first
    expect(sent(m)).toHaveLength(1);
    m.hub.holdOps = null;
    release();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Eins' },
      { op: 'entry_set', id: ID, if_match: 'sha256:v1', body: 'Eins zwei' },
    ]);
    expect(m.hub.checklistEntries.get(LIST)![0]!.text).toBe('Eins zwei');
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Eins zwei');
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('waits for another write of the page instead of losing what was typed', async () => {
    const { m, root } = await boot();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    // a tick of the other entry is on its way
    root.querySelector<HTMLInputElement>(`[data-entry="${LIST}/b"] [data-entry-done]`)!.click();
    await settle();
    expect(m.app.saving).toBe(true);
    type(field(root, 'body'), 'Nicht verloren');
    await pause();
    expect(sent(m).map((op) => ('id' in op ? op.id : ''))).toEqual([`${LIST}/b`]);
    m.hub.holdOps = null;
    release();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_set', id: `${LIST}/b`, done: true, if_match: 'sha256:b' },
      { op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Nicht verloren' },
    ]);
  });

  it('writes at once when the focus leaves the form, and when the entry is closed', async () => {
    const { m, root } = await boot();
    type(field(root, 'title'), 'Neuer Titel');
    field(root, 'title').dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', title: 'Neuer Titel' }]);
    type(field(root, 'body'), 'Beim Schließen');
    root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    await settle();
    expect(root.querySelector(`[data-entry="${ID}"] [data-entry-detail]`)).toBeNull();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v1', body: 'Beim Schließen' });
  });

  it('writes nothing when the focus steps from one field to the next, only when it leaves the form', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Weiter');
    field(root, 'body').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: field(root, 'tags') }));
    await settle();
    expect(sent(m)).toEqual([]);
    field(root, 'tags').dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: document.body }));
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Weiter' }]);
  });

  it('keeps what was typed when the entry is opened again while its write is on its way', async () => {
    const { m, root } = await boot();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'X');
    const toggle = () => root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    toggle();
    await settle();
    toggle();
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('X');
    m.hub.holdOps = null;
    release();
    await settle();
    await pause();
    // the old text is never written back over what was typed
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'X' }]);
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('X');
  });

  it('keeps what was typed and the conflict when the entry is closed and opened again', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Meins');
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(field(root, 'conflict')).not.toBeNull();
    const toggle = () => root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    toggle();
    await settle();
    toggle();
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Meins');
    expect(field(root, 'conflict')).not.toBeNull();
    expect(sent(m)).toEqual([]);
  });

  it('sends two writes that waited for the same write of the page one after the other, none refused', async () => {
    const { m, root } = await boot();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    root.querySelector<HTMLInputElement>(`[data-entry="${LIST}/b"] [data-entry-done]`)!.click();
    await settle();
    // entry a: typed and closed, its write waits
    type(field(root, 'body'), 'Von a');
    root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    await settle();
    // entry b: opened, typed, its write waits too
    root.querySelector<HTMLButtonElement>(`[data-entry="${LIST}/b"] [data-entry-open]`)!.click();
    await settle();
    type(root.querySelector<HTMLTextAreaElement>(`[data-entry="${LIST}/b"] [data-entry-body]`)!, 'Von b');
    await pause();
    m.hub.holdOps = null;
    release();
    await settle();
    await settle();
    // The tick took b into the part "Done" below the list: the part opened by itself, b is open there with what was
    // typed, and its new place writes it after its pause.
    expect(root.querySelector<HTMLDetailsElement>('[data-lists-done]')?.open).toBe(true);
    expect(root.querySelector<HTMLTextAreaElement>(`[data-lists-done] [data-entry="${LIST}/b"] [data-entry-body]`)?.value).toBe('Von b');
    await pause();
    await settle();
    // b was opened on the version before the page's own tick: refused there, its write goes again on the tick's (no
    // conflict is said for it)
    expect(m.app.toast?.text ?? '').not.toContain('inzwischen geändert');
    const shown = sent(m).map((op) => op as { id: string; body?: string; if_match?: string });
    expect(shown.map((op) => [op.id.slice(-1), op.body ?? 'tick', op.if_match])).toEqual([
      ['b', 'tick', 'sha256:b'],
      ['a', 'Von a', 'sha256:a'],
      ['b', 'Von b', 'sha256:b'],
      ['b', 'Von b', 'sha256:v1'],
    ]);
    expect(root.querySelector('[data-entry-failed]')).toBeNull();
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('attaches a picture pasted into the text while its own write is on its way', async () => {
    const { m, root } = await boot();
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Mit Bild');
    await pause();
    expect(m.app.saving).toBe(true);
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', { value: { files: [new File(['png'], 'image.png', { type: 'image/png' })] } });
    field(root, 'body').dispatchEvent(paste);
    await settle();
    // not refused because a pause is being written: the picture is attached, the text stays as it is
    expect(paste.defaultPrevented).toBe(true);
    expect(m.hub.uploads).toHaveLength(1);
    expect(m.hub.uploads[0]).toMatchObject({ id: ID, kind: 'image' });
    m.hub.holdOps = null;
    release();
    await settle();
  });

  it('keeps a blank typed at the end of the text when its own write comes back', async () => {
    const { root } = await boot();
    type(field(root, 'body'), 'Ein Wort ');
    await pause();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Ein Wort ');
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('does not send an empty title and says so at the field; the rest is saved', async () => {
    const { m, root } = await boot();
    type(field(root, 'title'), '  ');
    type(field(root, 'body'), 'Text bleibt');
    await pause();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Text bleibt' }]);
    const title = field<HTMLInputElement>(root, 'title');
    expect(title.getAttribute('aria-invalid')).toBe('true');
    const error = document.getElementById(title.getAttribute('aria-describedby')!);
    expect(error?.textContent).toContain('Gib einen Titel an');
    type(title, 'Wieder da');
    await pause();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v1', title: 'Wieder da' });
    expect(title.getAttribute('aria-invalid')).toBeNull();
  });

  it('takes a version from elsewhere when nothing unsaved is in the fields', async () => {
    const { m, root } = await boot();
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Von anderswo');
    type(field(root, 'body'), 'Darauf weiter');
    await pause();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a2', body: 'Darauf weiter' }]);
  });

  it('takes a version from elsewhere that came while its own write was still on its way', async () => {
    const { m, root } = await boot();
    // the write is applied, its answer waits for the list read after it
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdSnapshot = held;
    type(field(root, 'body'), 'Eins');
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(m.hub.checklistEntries.get(LIST)![0]!.etag).toBe('sha256:v1');
    // another device writes on top of it, and the page reads that before the answer of its own write is in
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:x', text: 'Fremd' }), entry('b')]);
    m.app.outsideTick += 1;
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Eins');
    m.hub.holdSnapshot = null;
    release();
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Fremd');
    type(field(root, 'body'), 'Fremd und mehr');
    await pause();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:x', body: 'Fremd und mehr' });
  });

  it('keeps what was typed over a version from elsewhere and lets the person choose', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Noch nicht gespeichert');
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    await pause();
    // nothing is written over the other version unasked
    expect(sent(m)).toEqual([]);
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Noch nicht gespeichert');
    expect(field(root, 'conflict').getAttribute('role')).toBe('alert');
    field<HTMLButtonElement>(root, 'keep-mine').click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a2', body: 'Noch nicht gespeichert' }]);
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('saves every field of mine over the other version, its title too', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Mein Text');
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', title: 'Fremder Titel', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    field<HTMLButtonElement>(root, 'keep-mine').click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a2', title: 'Eintrag a', body: 'Mein Text' }]);
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('takes the other version when the person chooses it', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Verworfen');
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    field<HTMLButtonElement>(root, 'take-theirs').click();
    await settle();
    await pause();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Von anderswo');
    expect(sent(m)).toEqual([]);
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('says a conflict the engine found and writes nothing more until the person chooses', async () => {
    const { m, root } = await boot();
    // changed on disk, not read yet: the engine refuses the version the fields stand on
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a3', text: 'Von anderswo' }), entry('b')]);
    type(field(root, 'body'), 'Meins');
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(field(root, 'conflict')).not.toBeNull();
    type(field(root, 'body'), 'Meins noch mehr');
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Meins noch mehr');
  });

  it('puts a tick of the open entry on the chain of its writes, with what was typed', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Und erledigt');
    field<HTMLInputElement>(root, 'done').click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Und erledigt', done: true }]);
    await pause();
    expect(sent(m)).toHaveLength(1);
  });

  it('a pause is one step back: Undo beside "Saved" takes back the last pause only, and no toast says it twice', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Erste Pause');
    await pause();
    type(field(root, 'body'), 'Zweite Pause');
    await pause();
    expect(sent(m)).toHaveLength(2);
    // one "Saved" for a screen reader: the status line's; no toast of the page for each pause
    expect(m.app.toast).toBeNull();
    expect(status(root)).toBe('Gespeichert');
    field<HTMLButtonElement>(root, 'undo').click();
    await settle();
    expect(sent(m)[2]).toEqual({ op: 'entry_set', id: ID, body: 'Erste Pause', if_match: 'sha256:v2' });
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Erste Pause');
    expect(root.querySelector('[data-entry-undo]')).toBeNull();
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('leaves the toast of another write standing while it saves', async () => {
    const { m, root } = await boot();
    m.app.toast = { kind: 'ok', text: 'Anderes', undo: [{ op: 'entry_set', id: `${LIST}/b`, done: false }] };
    type(field(root, 'body'), 'Still');
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(m.app.toast?.text).toBe('Anderes');
  });

  it('keeps what was typed in a conflict when the entry leaves the page, and brings it back with it', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Nicht verlieren');
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(field(root, 'conflict')).not.toBeNull();
    // the view goes (another tab, another list): the entry leaves the page
    for (const x of mounted) void unmount(x);
    mounted = [];
    await settle();
    const again = document.createElement('div');
    document.body.append(again);
    mounted.push(mount(ListsView, { target: again, props: { app: m.app } }));
    await settle();
    again.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    await settle();
    expect(field<HTMLTextAreaElement>(again, 'body').value).toBe('Nicht verlieren');
    expect(field(again, 'conflict')).not.toBeNull();
    expect(sent(m)).toEqual([]);
    field<HTMLButtonElement>(again, 'keep-mine').click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a2', body: 'Nicht verlieren' }]);
  });

  it('takes its own version when the answer of its write did not come', async () => {
    const { m, root } = await boot();
    const engineOps = m.hub.ops.bind(m.hub);
    let lose = true;
    m.hub.ops = async (request) => {
      const result = await engineOps(request);
      if (!lose) return result;
      lose = false;
      // written by the engine, the answer lost on the way
      throw new ApiError(502, 'outcome_unknown', 'no answer');
    };
    type(field(root, 'body'), 'Vielleicht');
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(m.hub.checklistEntries.get(LIST)![0]!.etag).toBe('sha256:v1');
    m.app.writes += 1;
    await settle();
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    expect(status(root)).toBe('Gespeichert');
    type(field(root, 'body'), 'Vielleicht doch');
    await pause();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v1', body: 'Vielleicht doch' });
  });

  it('a second click after the answer, before the list is read again, takes the tick back', async () => {
    const { m, root } = await boot();
    // the answer is in, the list is not read again yet
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdChecklist = held;
    field<HTMLInputElement>(root, 'done').click();
    await settle();
    expect(sent(m)).toHaveLength(1);
    field<HTMLInputElement>(root, 'done').click();
    await settle();
    m.hub.holdChecklist = null;
    release();
    await settle();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v1', done: false });
  });
});

describe('what is not saved is known to the page', () => {
  it('keeps no draft of an entry deleted elsewhere while something was typed into it, and says so', async () => {
    const { m, root } = await boot();
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    type(field(root, 'body'), 'Ins Leere');
    // another device deletes it: it leaves the page, its write meets no entry
    m.hub.checklistEntries.set(LIST, [entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(root.querySelector(`[data-entry="${ID}"]`)).toBeNull();
    expect(m.app.checklistDrafts.size).toBe(0);
    expect(m.app.hasChecklistUnsaved).toBe(false);
    expect(m.app.toast?.kind).toBe('error');
    await m.app.selectVault('native');
    expect(m.hub.vaultCalls).toEqual(['select native']);
  });

  it('keeps no draft of an entry deleted here after a failed write', async () => {
    const { m, root } = await boot();
    const answer = m.hub.ops.bind(m.hub);
    let refuse = true;
    m.hub.ops = async (request: OpsRequest): Promise<Result> => {
      if (refuse && request.ops[0]?.op === 'entry_set') {
        refuse = false;
        return {
          kind: 'tasks.result',
          ok: false,
          dry_run: false,
          results: [{ n: 1, op: 'entry_set', id: ID, ok: false, error: { code: 'io', message: 'disk' } }],
        } as unknown as Result;
      }
      return answer(request);
    };
    type(field(root, 'body'), 'Nicht gespeichert');
    await pause();
    expect(root.querySelector('[data-entry-failed]')).not.toBeNull();
    field<HTMLButtonElement>(root, 'delete').click();
    await settle();
    expect(root.querySelector(`[data-entry="${ID}"]`)).toBeNull();
    expect(m.app.checklistDrafts.size).toBe(0);
    expect(m.app.hasChecklistUnsaved).toBe(false);
  });

  it('counts an entry as unsaved while its pause is not over and while its write is on its way', async () => {
    const { m, root } = await boot();
    expect(m.app.hasChecklistUnsaved).toBe(false);
    type(field(root, 'body'), 'Noch in der Pause');
    expect(m.app.hasChecklistUnsaved).toBe(true);
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    await pause();
    expect(sent(m)).toHaveLength(1);
    expect(m.app.hasChecklistUnsaved).toBe(true);
    m.hub.holdOps = null;
    release();
    await settle();
    expect(m.app.hasChecklistUnsaved).toBe(false);
  });

  it('does not count an empty title, which is never saved, as something to lose', async () => {
    const { m, root } = await boot();
    type(field(root, 'title'), '');
    await pause();
    expect(m.app.hasChecklistUnsaved).toBe(false);
  });

  it('writes what was typed before the page loads another vault', async () => {
    const { m, root } = await boot();
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    type(field(root, 'body'), 'Vor dem Wechsel');
    await m.app.selectVault('native');
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Vor dem Wechsel' }]);
    expect(m.hub.vaultCalls).toEqual(['select native']);
  });

  it('keeps the page on its vault while an entry holds a conflict, and says why', async () => {
    const { m, root } = await boot();
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    type(field(root, 'body'), 'Noch nicht gespeichert');
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(root.querySelector('[data-entry-conflict]')).not.toBeNull();
    await m.app.selectVault('native');
    expect(m.hub.vaultCalls).toEqual([]);
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toContain('Vault');
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Noch nicht gespeichert');
  });
});

describe('Undo of a pause, and what is said once', () => {
  it('takes back what was typed since the pause with it, and the version the Undo makes is no conflict', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Erste Pause');
    await pause();
    // typing again, the next pause not over yet, and Undo beside "Saved"
    type(field(root, 'body'), 'Noch getippt');
    field<HTMLButtonElement>(root, 'undo').click();
    await settle();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: ID, body: 'Alt', if_match: 'sha256:v1' });
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Alt');
    await pause();
    expect(sent(m)).toHaveLength(2);
    type(field(root, 'body'), 'Danach weiter');
    await pause();
    expect(sent(m)[2]).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v2', body: 'Danach weiter' });
  });

  it('gives back what was typed when the Undo does not go through, and saves it on the version there is', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Erste Pause');
    await pause();
    // an attachment made elsewhere changed the version, not the text: the Undo, on the old one, is refused
    const list = m.hub.checklistEntries.get(LIST)!;
    list[0] = { ...list[0]!, etag: 'sha256:zz' };
    type(field(root, 'body'), 'Noch getippt');
    field<HTMLButtonElement>(root, 'undo').click();
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Noch getippt');
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    await pause();
    expect(sent(m).at(-1)).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:zz', body: 'Noch getippt' });
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('takes the version of the Undo as its own when something was typed before the list showed it', async () => {
    const { m, root } = await boot();
    type(field(root, 'body'), 'Erste Pause');
    await pause();
    // the list read after the Undo waits: meanwhile the person types on
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdSnapshot = held;
    field<HTMLButtonElement>(root, 'undo').click();
    await settle();
    // the fields stand where the pause began at once: typing on goes on from there, the pause stays taken back
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Alt');
    type(field(root, 'body'), 'Alt und mehr');
    m.hub.holdSnapshot = null;
    release();
    await settle();
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    await pause();
    expect(sent(m).at(-1)).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v2', body: 'Alt und mehr' });
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('keeps the focus in the entry when the Undo button goes', async () => {
    const { root } = await boot();
    type(field(root, 'body'), 'Erste Pause');
    await pause();
    const undo = field<HTMLButtonElement>(root, 'undo');
    undo.focus();
    undo.click();
    await settle();
    expect(root.querySelector('[data-entry-undo]')).toBeNull();
    expect(document.activeElement).toBe(field(root, 'body'));
  });

  it('says a conflict the engine found once: in the entry, not in a toast too', async () => {
    const { m, root } = await boot();
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a3', text: 'Von anderswo' }), entry('b')]);
    type(field(root, 'body'), 'Meins');
    await pause();
    expect(field(root, 'conflict').getAttribute('role')).toBe('alert');
    expect(m.app.toast).toBeNull();
  });

  it('says a conflict met by an entry that went into the part "Done" closed: in a toast, as no entry there judges it', async () => {
    const { m, root } = await boot();
    // b is done: the part "Done" stands below the list, opened
    m.hub.checklistEntries.set(LIST, [entry('a'), entry('b', { done: '2026-11-24' })]);
    m.app.outsideTick += 1;
    await settle();
    const part = root.querySelector<HTMLDetailsElement>('[data-lists-done]')!;
    part.open = true;
    part.dispatchEvent(new Event('toggle'));
    await settle();
    // typed into a and closed: its write is on its way
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Meins');
    root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    await settle();
    // another device changed its text and ticked it: a goes into the part, closed there
    m.hub.checklistEntries.set(LIST, [
      entry('a', { etag: 'sha256:a3', text: 'Von anderswo', done: '2026-11-25' }),
      entry('b', { done: '2026-11-24' }),
    ]);
    m.app.outsideTick += 1;
    await settle();
    expect(part.querySelector(`[data-entry="${ID}"]`)).not.toBeNull();
    expect(part.querySelector(`[data-entry="${ID}"] [data-entry-body]`)).toBeNull();
    m.hub.holdOps = null;
    release();
    await settle();
    await settle();
    // refused on the old version: said by the page, the typed text kept for when it is opened again
    expect(m.app.toast?.text ?? '').toContain('inzwischen geändert');
    expect(m.app.checklistDrafts.get(ID)?.text).toBe('Meins');
  });

  it('says a failure once, with the reason of the engine', async () => {
    const { m, root } = await boot();
    // refused, nothing written
    m.hub.ops = async (): Promise<Result> =>
      ({
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [{ n: 1, op: 'entry_set', id: ID, ok: false, error: { code: 'invalid_argument', message: 'Text zu lang' } }],
      }) as unknown as Result;
    type(field(root, 'body'), 'Viel zu viel');
    await pause();
    expect(field(root, 'failed').getAttribute('role')).toBe('alert');
    expect(field(root, 'failed').textContent).toContain('Text zu lang');
    expect(m.app.toast).toBeNull();
  });

  it('does not say again what the toast of the page said when no answer came', async () => {
    const { m, root } = await boot();
    m.hub.ops = async (): Promise<Result> => {
      throw new ApiError(500, 'engine_failed', 'no');
    };
    type(field(root, 'body'), 'Ohne Antwort');
    await pause();
    expect(m.app.toast?.kind).toBe('error');
    expect(field(root, 'failed').getAttribute('role')).toBeNull();
  });
});

describe('a picture attached while typing', () => {
  /** The engine's `attach`: the entry gets its asset and `updated`, so its version changes, its text does not. */
  function attachChangesVersion(m: Made): void {
    const upload = m.hub.upload.bind(m.hub);
    m.hub.upload = async (id: string, file: File, kind?: string): Promise<Result> => {
      const list = m.hub.checklistEntries.get(LIST)!;
      const at = list.findIndex((e) => e.id === id);
      list[at] = { ...list[at]!, etag: `sha256:att${m.hub.uploads.length}`, folder: true, assets: [`assets/images/${file.name}`] } as ChecklistEntry;
      return upload(id, file, kind);
    };
  }

  function pastePicture(root: HTMLElement): ClipboardEvent {
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', { value: { files: [new File(['png'], 'image.png', { type: 'image/png' })] } });
    field(root, 'body').dispatchEvent(paste);
    return paste;
  }

  it('is no conflict in a pause of typing: what was typed is written on the version the attachment made', async () => {
    const { m, root } = await boot();
    attachChangesVersion(m);
    type(field(root, 'body'), 'Mit Bild');
    pastePicture(root);
    await settle();
    expect(m.hub.uploads).toHaveLength(1);
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    await pause();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:att0', body: 'Mit Bild' }]);
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
  });

  it('is no conflict while its own write is on its way: the refused write goes again on the new version', async () => {
    const { m, root } = await boot();
    attachChangesVersion(m);
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Mit Bild');
    await pause();
    expect(m.app.saving).toBe(true);
    pastePicture(root);
    await settle();
    expect(m.hub.uploads).toHaveLength(1);
    m.hub.holdOps = null;
    release();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Mit Bild' },
      { op: 'entry_set', id: ID, if_match: 'sha256:att0', body: 'Mit Bild' },
    ]);
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    expect(m.hub.checklistEntries.get(LIST)![0]!.text).toBe('Mit Bild');
  });
});

describe('an open entry the filter hides and shows again', () => {
  /** The engine's filter of the state: `done` shows only what is ticked. */
  function filterByState(m: Made): void {
    const read = m.hub.checklist.bind(m.hub);
    m.hub.checklist = async (query: ChecklistQuery) => {
      const doc = await read(query);
      return query.state === 'done' ? { ...doc, items: doc.items.filter((e) => e.done !== undefined) } : doc;
    };
  }

  async function state(root: HTMLElement, value: string): Promise<void> {
    const select = root.querySelector<HTMLSelectElement>('[data-lists-state]')!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    await settle();
  }

  it('shows what was typed and goes on from its write when it comes back while that write is on its way', async () => {
    const { m, root } = await boot();
    filterByState(m);
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Getippt');
    await pause();
    expect(sent(m)).toHaveLength(1);
    await state(root, 'done');
    expect(root.querySelector(`[data-entry="${ID}"]`)).toBeNull();
    await state(root, 'all');
    // open again, as it was: what was typed, not the list as it was read before the write
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Getippt');
    type(field(root, 'body'), 'Getippt und mehr');
    m.hub.holdOps = null;
    release();
    await settle();
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    await pause();
    expect(sent(m).at(-1)).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v1', body: 'Getippt und mehr' });
    expect(root.querySelector('[data-entry-conflict]')).toBeNull();
    expect(m.app.hasChecklistUnsaved).toBe(false);
  });

  it('lets the vault change once the write of an entry the filter hid has gone through', async () => {
    const { m, root } = await boot();
    filterByState(m);
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Vor dem Wechsel');
    await pause();
    await state(root, 'done');
    const switching = m.app.selectVault('native');
    await settle();
    expect(m.hub.vaultCalls).toEqual([]);
    m.hub.holdOps = null;
    release();
    await switching;
    expect(m.hub.vaultCalls).toEqual(['select native']);
    expect(m.app.toast).toBeNull();
  });

  it('shows the conflict of its write when it comes back before that write was refused', async () => {
    const { m, root } = await boot();
    filterByState(m);
    // changed on disk, not read yet: the write will be refused
    m.hub.checklistEntries.set(LIST, [entry('a', { etag: 'sha256:a3', text: 'Von anderswo' }), entry('b')]);
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdOps = held;
    type(field(root, 'body'), 'Meins');
    await pause();
    await state(root, 'done');
    await state(root, 'all');
    m.hub.holdOps = null;
    release();
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Meins');
    expect(root.querySelector('[data-entry-conflict]')).not.toBeNull();
    expect(m.app.hasChecklistUnsaved).toBe(true);
  });

  it('ends failed, with what was typed, when the writes it hands over throw; the switch of vault does not throw', async () => {
    const { m, root } = await boot();
    filterByState(m);
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    // Not a refusal of the engine (`app.write` answers those): the write itself throws.
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    const write = vi.spyOn(m.app, 'write').mockImplementation(async () => {
      await held;
      throw new Error('broken');
    });
    type(field(root, 'body'), 'Getippt');
    await pause();
    expect(write).toHaveBeenCalledTimes(1);
    await state(root, 'done');
    await state(root, 'all');
    release();
    await settle();
    expect(field<HTMLTextAreaElement>(root, 'body').value).toBe('Getippt');
    expect(field(root, 'failed')).not.toBeNull();
    expect(status(root)).not.toMatch(/Speichert|Saving/);
    expect(m.app.hasChecklistUnsaved).toBe(true);
    // what waits for the writes is told the truth, nothing throws
    await expect(m.app.saveChecklists()).resolves.toBe(false);
    // the hub writes again: the switch writes what was typed first, then goes
    write.mockRestore();
    await m.app.selectVault('native');
    expect(sent(m).at(-1)).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Getippt' });
    expect(m.hub.vaultCalls).toEqual(['select native']);
  });
});

describe('the switch of vault', () => {
  it('takes no more input into an entry once what was typed is saved and the hub switches', async () => {
    const { m, root } = await boot();
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    type(field(root, 'body'), 'Vor dem Wechsel');
    const { promise: held, resolve: release } = Promise.withResolvers<void>();
    m.hub.holdSelect = held;
    const switching = m.app.selectVault('native');
    await settle();
    // written first, then the hub is asked; meanwhile the fields take no input
    expect(sent(m)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', body: 'Vor dem Wechsel' }]);
    expect(m.hub.vaultCalls).toEqual(['select native']);
    expect(field<HTMLTextAreaElement>(root, 'body').disabled).toBe(true);
    expect(field<HTMLInputElement>(root, 'tags').disabled).toBe(true);
    expect(field<HTMLInputElement>(root, 'title').disabled).toBe(true);
    // a change that gets in anyway (not by a key: the field is disabled) starts no write of its own
    type(field(root, 'body'), 'Danach');
    await pause();
    expect(sent(m)).toHaveLength(1);
    release();
    await switching;
    expect(m.reloads()).toBe(1);
  });

  it('gives the fields back when the hub does not switch', async () => {
    const { m, root } = await boot();
    await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
    m.hub.vaultError = new ApiError(500, 'broken', 'the hub errs');
    await m.app.selectVault('native');
    await settle();
    expect(m.reloads()).toBe(0);
    expect(field<HTMLTextAreaElement>(root, 'body').disabled).toBe(false);
  });
});
