// @vitest-environment jsdom
// An open entry that no longer matches the filter of its list (its tag deleted while it saves itself) stays in sight
// and can be typed in, with a mark that says so, until it is closed; it shows the version its own writes made. The
// double of the engine applies `entry_set` and filters by tag as the engine does.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpsRequest } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { AUTOSAVE_MS } from '../lib/checklistApp';
import type { ChecklistEntry, Result } from '../lib/contract';
import ListsView from './ListsView.svelte';

type Made = ReturnType<typeof make>;

const LIST = '_list-outside';
const ID = `${LIST}/a`;

function entry(slug: string, tags: string[]): ChecklistEntry {
  return {
    id: `${LIST}/${slug}`,
    slug,
    title: `Eintrag ${slug}`,
    created: '2026-11-20T09:00:00Z',
    tags,
    text: 'Alt',
    file: `${LIST}/${slug}.md`,
    etag: `sha256:${slug}`,
  } as ChecklistEntry;
}

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

/** The clock of the test stands still and is moved here, never by the real one: a busy machine makes no case longer. */
async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await vi.advanceTimersByTimeAsync(20);
    flushSync();
  }
}

function engine(m: Made): void {
  const answer = m.hub.ops.bind(m.hub);
  let n = 0;
  m.hub.ops = async (request: OpsRequest): Promise<Result> => {
    const result = await answer(request);
    request.ops.forEach((op, i) => {
      if (op.op !== 'entry_set') return;
      const list = m.hub.checklistEntries.get(LIST) ?? [];
      const at = list.findIndex((e) => e.id === op.id);
      const was = list[at]!;
      const results = result.results as unknown as Record<string, unknown>[];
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
      list[at] = next;
      results[i] = { ...results[i], etag_after: etag };
    });
    return result;
  };
}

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

describe('an open entry outside the filter', () => {
  it('stays open and keeps the focus when its tag is deleted, shows what it wrote, and leaves the list once closed', async () => {
    const m = make({ token: 't', now: new Date('2026-11-25T10:00:00').getTime() });
    made = m;
    m.hub.capabilities = ['checklists', 'checklist'];
    m.hub.checklistLists = [{ id: LIST, title: 'Outside', created: '2026-11-01T08:00:00Z', total: 2, open: 2, etag: 'sha256:l1' }];
    m.hub.checklistEntries.set(LIST, [entry('a', ['sap']), entry('b', ['sap'])]);
    m.hub.doc = snapshot([]);
    engine(m);
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted.push(mount(ListsView, { target: root, props: { app: m.app } }));
    await settle();

    // The filter on the tag, then the entry opened.
    const tag = root.querySelector<HTMLSelectElement>('[data-lists-tag]')!;
    tag.value = 'sap';
    tag.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.checklistQueries.at(-1)?.tag).toBe('sap');
    root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    await settle();

    // The tag deleted from the field and a pause: the write goes through, the list is read again without the entry.
    const tags = root.querySelector<HTMLInputElement>(`[data-entry="${ID}"] [data-entry-tags]`)!;
    tags.focus();
    type(tags, '');
    const reads = m.hub.checklistQueries.length;
    vi.advanceTimersByTime(AUTOSAVE_MS);
    await settle();
    expect(m.hub.sent.flatMap((r) => r.ops)).toEqual([{ op: 'entry_set', id: ID, if_match: 'sha256:a', tags: [] }]);
    expect(m.hub.checklistQueries.length).toBeGreaterThan(reads);

    // Still there, open, the focus in the field, with the mark; the other entry as it was.
    const row = root.querySelector(`[data-entry="${ID}"]`);
    expect(row).not.toBeNull();
    expect(row!.querySelector('[data-entry-detail]')).not.toBeNull();
    expect(document.activeElement).toBe(row!.querySelector('[data-entry-tags]'));
    expect(row!.querySelector('[data-entry-outside]')?.getAttribute('role')).toBe('status');
    expect(row!.querySelectorAll('[data-entry-tag]')).toHaveLength(0);
    expect(root.querySelectorAll('[data-entry]')).toHaveLength(2);

    // Typing goes on, on the version the last write made (no conflict).
    type(root.querySelector<HTMLTextAreaElement>(`[data-entry="${ID}"] [data-entry-body]`)!, 'Neu');
    vi.advanceTimersByTime(AUTOSAVE_MS);
    await settle();
    expect(m.hub.sent.flatMap((r) => r.ops).at(-1)).toEqual({ op: 'entry_set', id: ID, if_match: 'sha256:v1', body: 'Neu' });
    expect(root.querySelector(`[data-entry="${ID}"] [data-entry-autosave]`)?.textContent).toMatch(/Gespeichert|Saved/);

    // Closed: it leaves the list.
    root.querySelector<HTMLButtonElement>(`[data-entry="${ID}"] [data-entry-open]`)!.click();
    await settle();
    expect(root.querySelector(`[data-entry="${ID}"]`)).toBeNull();
    expect(root.querySelectorAll('[data-entry]')).toHaveLength(1);
  });
});
