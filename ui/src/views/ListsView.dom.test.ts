// @vitest-environment jsdom
// The tab Lists in a DOM: the lists and their entries, a line typed and sent (also into a vault without a list: the
// first list comes in the same request), a tick, the filter asked of the engine, a picture pasted into the line, the
// export as Markdown, an entry opened and changed, the delete of an entry with attachments asked first. The engine's
// reading (the #tags, the filter itself) is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { ChecklistDocument, ChecklistEntry } from '../lib/contract';
import type { ChecklistQuery } from '../lib/api';
import ListsView from './ListsView.svelte';
import SideLists from './SideLists.svelte';

type Made = ReturnType<typeof make>;

function entry(slug: string, more: Partial<ChecklistEntry> = {}): ChecklistEntry {
  return {
    id: `_list-support/${slug}`,
    slug,
    title: `Eintrag ${slug}`,
    created: '2026-11-20T09:00:00Z',
    tags: [],
    text: '',
    file: `_list-support/${slug}.md`,
    etag: `sha256:${slug}`,
    ...more,
  } as ChecklistEntry;
}

/** Two open entries: the ones a move goes between (a done one is in the part "Done", not among them). */
const TWO_OPEN = (): ChecklistEntry[] => [entry('a', { tags: ['sap'] }), entry('b')];
const SUPPORT = { id: '_list-support', title: 'Support', created: '2026-11-01T08:00:00Z', total: 2, open: 1, etag: 'sha256:l1' };
const AHA = { id: '_list-aha', title: 'Aha', created: '2026-11-02T08:00:00Z', total: 0, open: 0, etag: 'sha256:l2' };

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

async function boot(
  lists = [SUPPORT, AHA],
  entries: ChecklistEntry[] = [entry('a', { tags: ['sap'] }), entry('b', { done: '2026-11-21' })],
  capabilities = ['checklists', 'checklist'],
): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: new Date('2026-11-25T10:00:00').getTime() });
  made = m;
  m.hub.capabilities = capabilities;
  m.hub.checklistLists = lists;
  m.hub.checklistEntries.set('_list-support', entries);
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ListsView, { target: root, props: { app: m.app } }));
  await settle();
  return { m, root };
}

const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops);

/** Unfold the part "Done" below the list, as a click on its summary does. */
async function openDone(root: HTMLElement): Promise<void> {
  const part = root.querySelector<HTMLDetailsElement>('[data-lists-done]')!;
  part.open = true;
  part.dispatchEvent(new Event('toggle'));
  await settle();
}

function type(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.innerHTML = '';
});

describe('the tab Lists', () => {
  it('has its lists in the side bar: how many entries are open, the one shown marked, and a press shows another', async () => {
    const { m, root } = await boot();
    const beside = document.createElement('div');
    document.body.append(beside);
    mounted.push(mount(SideLists, { target: beside, props: { app: m.app, section: 'lists' } }));
    await settle();
    const rows = () => [...beside.querySelectorAll<HTMLButtonElement>('[data-side-row]')];
    expect(rows().map((r) => [r.textContent, r.getAttribute('aria-current')])).toEqual([['Support (1)', 'true'], ['Aha (0)', null]]);
    rows()[1]!.click();
    await settle();
    expect(root.querySelector('[data-lists-shown]')?.textContent).toBe('Aha (0 offen)');
    expect(rows().map((r) => r.getAttribute('aria-current'))).toEqual([null, 'true']);
  });

  it('shows the first list with its open entries and their tags, the done ones in a folded part "Done" below it', async () => {
    const { m, root } = await boot();
    expect(root.querySelector('[data-lists-shown]')?.textContent).toBe('Support (1 offen)');
    const rows = [...root.querySelectorAll('[data-entry]')];
    expect(rows.map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/a']);
    expect(rows[0]?.querySelector('[data-entry-tag]')?.textContent).toBe('#sap');
    // The engine is asked for the open ones and the done ones, each on its own.
    expect(m.hub.checklistQueries.slice(-2)).toEqual([
      { id: '_list-support', state: 'open' },
      { id: '_list-support', state: 'done' },
    ]);
    expect(root.querySelector('[data-lists-count]')?.textContent).toBe('2 von 2 Einträgen');
    const part = root.querySelector<HTMLDetailsElement>('[data-lists-done]')!;
    expect(part.open).toBe(false);
    expect(part.querySelector('summary')?.textContent).toBe('Erledigt (1)');
    expect(part.querySelector('[data-entry]')).toBeNull();

    await openDone(root);
    const done = [...part.querySelectorAll('[data-entry]')];
    expect(done.map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/b']);
    expect(done[0]?.querySelector<HTMLInputElement>('[data-entry-done]')?.checked).toBe(true);
    // No grip in the part: the order of done entries is not set here.
    expect(done[0]?.querySelector('[data-entry-grip]')).toBeNull();

    // Folded again: its entries are gone from the page.
    part.open = false;
    part.dispatchEvent(new Event('toggle'));
    await settle();
    expect(part.querySelector('[data-entry]')).toBeNull();
  });

  it('opens the part "Done" when a chosen entry went into it, so it stays chosen', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    root.querySelector<HTMLButtonElement>('[data-lists-select]')!.click();
    await settle();
    root.querySelector<HTMLInputElement>('[data-entry="_list-support/a"] [data-entry-select]')!.click();
    await settle();
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('1 gewählt');
    // ticked (here or on another device): the list read again has it among the done ones
    m.hub.checklistEntries.set('_list-support', [entry('a', { tags: ['sap'], done: '2026-11-25' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(root.querySelector<HTMLDetailsElement>('[data-lists-done]')?.open).toBe(true);
    expect(root.querySelector('[data-lists-done] [data-entry="_list-support/a"]')).not.toBeNull();
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('1 gewählt');
  });

  it('opens the part "Done" for the open entry that went into it once: folded by hand it stays folded', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    m.hub.checklistEntries.set('_list-support', [entry('a', { tags: ['sap'], done: '2026-11-25' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    const part = root.querySelector<HTMLDetailsElement>('[data-lists-done]')!;
    expect(part.open).toBe(true);
    expect(part.querySelector('[data-entry="_list-support/a"] [data-entry-detail]')).not.toBeNull();
    part.open = false;
    part.dispatchEvent(new Event('toggle'));
    await settle();
    // the next read (a write, a change on disk) leaves it folded
    m.app.writes += 1;
    await settle();
    expect(root.querySelector<HTMLDetailsElement>('[data-lists-done]')?.open).toBe(false);
  });

  it('shows an entry ticked between the two questions once, in the list, and counts it once', async () => {
    const { m, root } = await boot(undefined, [entry('a'), entry('b', { done: '2026-11-21' })]);
    // The question of the open ones is answered, then the entry is ticked elsewhere, then the done ones are asked.
    const read = m.hub.checklist.bind(m.hub);
    m.hub.checklist = (query: ChecklistQuery) => {
      if (query.state === 'done') m.hub.checklistEntries.set('_list-support', [entry('a', { done: '2026-11-25' }), entry('b', { done: '2026-11-21' })]);
      return read(query);
    };
    m.app.outsideTick += 1;
    await settle();
    m.hub.checklist = read;
    await openDone(root);
    expect([...root.querySelectorAll('[data-entry]')].map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/a', '_list-support/b']);
    expect(root.querySelector('[data-lists-done] summary')?.textContent).toBe('Erledigt (1)');
    expect(root.querySelector('[data-lists-count]')?.textContent).toBe('2 von 2 Einträgen');
  });

  for (const how of ['open', 'chosen'] as const) {
    it(`keeps the ${how} entry in sight when it is ticked and its place in "Done" is behind the first page`, async () => {
      const { m, root } = await boot(undefined, [entry('a'), entry('c', { done: '2026-11-21' }), entry('d', { done: '2026-11-22' })]);
      m.hub.checklistPageSize = 1;
      m.app.outsideTick += 1;
      await settle();
      if (how === 'open') root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
      else {
        root.querySelector<HTMLButtonElement>('[data-lists-select]')!.click();
        await settle();
        root.querySelector<HTMLInputElement>('[data-entry="_list-support/a"] [data-entry-select]')!.click();
      }
      await settle();
      // ticked elsewhere: the engine puts it third among the done ones, two pages behind the first
      m.hub.checklistEntries.set('_list-support', [entry('c', { done: '2026-11-21' }), entry('d', { done: '2026-11-22' }), entry('a', { done: '2026-11-25' })]);
      m.app.writes += 1;
      await settle();
      const part = root.querySelector<HTMLDetailsElement>('[data-lists-done]')!;
      expect(part.open).toBe(true);
      expect([...part.querySelectorAll('[data-entry]')].map((r) => r.getAttribute('data-entry'))).toEqual([
        '_list-support/c',
        '_list-support/d',
        '_list-support/a',
      ]);
      if (how === 'open') expect(part.querySelector('[data-entry="_list-support/a"] [data-entry-detail]')).not.toBeNull();
      else expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('1 gewählt');
      // shown once: not kept in the list as well
      expect(root.querySelectorAll('[data-entry="_list-support/a"]')).toHaveLength(1);
      // a write that ticks nothing reads only the first page again (no search behind it)
      const asked = m.hub.checklistQueries.length;
      m.app.writes += 1;
      await settle();
      expect(m.hub.checklistQueries.length).toBe(asked + 2);
    });
  }

  it('reads at most four pages of "Done" after the first for an entry just ticked: the button reads on', async () => {
    const done = Array.from({ length: 7 }, (_, i) => entry(`d${i}`, { done: '2026-11-21' }));
    const { m, root } = await boot(undefined, [entry('a'), ...done]);
    m.hub.checklistPageSize = 1;
    m.app.outsideTick += 1;
    await settle();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    // ticked elsewhere: the engine puts it last among the done ones, seven pages behind the first
    m.hub.checklistEntries.set('_list-support', [...done, entry('a', { done: '2026-11-25' })]);
    const asked = m.hub.checklistQueries.length;
    m.app.writes += 1;
    await settle();
    // the two questions, then four more pages of "Done", not all seven
    expect(m.hub.checklistQueries.slice(asked).map((q) => q.offset ?? 0)).toEqual([0, 0, 1, 2, 3, 4]);
    // not found within them: the part reads on with its own button
    await openDone(root);
    expect(root.querySelectorAll('[data-lists-done] [data-entry]')).toHaveLength(5);
    expect(root.querySelector('[data-lists-done-more]')).not.toBeNull();
  });

  it('shows the bar of the chosen ones only when there is something to choose: done ones only while their part is open', async () => {
    const { root } = await boot(undefined, [entry('c', { done: '2026-11-22' })]);
    root.querySelector<HTMLButtonElement>('[data-lists-select]')!.click();
    await settle();
    expect(root.querySelector('[data-lists-bulk]')).toBeNull();
    await openDone(root);
    expect(root.querySelector('[data-lists-bulk]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-bulk-all]')!.click();
    await settle();
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('1 gewählt');
  });

  it('says that no open entry matches under a filter of words, a tag or days, and that all is done without one', async () => {
    const { root } = await boot(undefined, [entry('c', { done: '2026-11-22' })]);
    expect(root.querySelector('[data-lists-all-done]')?.textContent).toBe('Alles erledigt.');
    const since = root.querySelector<HTMLInputElement>('[data-lists-since]')!;
    since.value = '2026-11-01';
    since.dispatchEvent(new Event('input', { bubbles: true }));
    since.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(root.querySelector('[data-lists-all-done]')?.textContent).toBe('Kein Eintrag passt zum Filter.');
  });

  it('shows the done ones in the list, with no part of their own, when the filter shows only done or only open ones', async () => {
    const { m, root } = await boot();
    const state = root.querySelector<HTMLSelectElement>('[data-lists-state]')!;
    state.value = 'done';
    state.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.checklistQueries.at(-1)).toEqual({ id: '_list-support', state: 'done' });
    expect([...root.querySelectorAll('[data-entry]')].map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/b']);
    expect(root.querySelector('[data-lists-done]')).toBeNull();
    state.value = 'open';
    state.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect([...root.querySelectorAll('[data-entry]')].map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/a']);
    expect(root.querySelector('[data-lists-done]')).toBeNull();
  });

  it('says that all is done when no entry is open, and reads the next page of the part "Done" on its own button', async () => {
    const { m, root } = await boot(undefined, [entry('c', { done: '2026-11-22' }), entry('d', { done: '2026-11-23' })]);
    m.hub.checklistPageSize = 1;
    m.app.outsideTick += 1;
    await settle();
    expect(root.querySelector('[data-lists-all-done]')?.textContent).toBe('Alles erledigt.');
    expect(root.querySelector('[data-lists-empty]')).toBeNull();
    await openDone(root);
    const part = root.querySelector('[data-lists-done]')!;
    expect([...part.querySelectorAll('[data-entry]')].map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/c']);
    root.querySelector<HTMLButtonElement>('[data-lists-done-more]')!.click();
    await settle();
    expect(m.hub.checklistQueries.at(-1)).toEqual({ id: '_list-support', state: 'done', offset: 1 });
    expect([...part.querySelectorAll('[data-entry]')].map((r) => r.getAttribute('data-entry'))).toEqual(['_list-support/c', '_list-support/d']);
    expect(root.querySelector('[data-lists-done-more]')).toBeNull();
  });

  it('sends the typed line to the list shown, as typed (the engine makes the #words tags)', async () => {
    const { m, root } = await boot();
    type(root.querySelector<HTMLInputElement>('[data-lists-line]')!, 'Ticket #sap anlegen');
    root.querySelector<HTMLFormElement>('[data-lists-add]')!.requestSubmit();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_add', list: '_list-support', title: 'Ticket #sap anlegen' }]);
    expect(root.querySelector<HTMLInputElement>('[data-lists-line]')?.value).toBe('');
  });

  it('makes the first list with the first line in a vault without one', async () => {
    const { m, root } = await boot([], []);
    expect(root.querySelector('[data-lists-none]')).not.toBeNull();
    type(root.querySelector<HTMLInputElement>('[data-lists-line]')!, 'Erstes');
    root.querySelector<HTMLFormElement>('[data-lists-add]')!.requestSubmit();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'checklist_new', title: 'Schnellliste', id: '_list-schnellliste' },
      { op: 'entry_add', list: '_list-schnellliste', title: 'Erstes' },
    ]);
    expect(m.app.checklistOpen).toBe('_list-schnellliste');
  });

  it('ticks an entry on the version shown', async () => {
    const { m, root } = await boot();
    root.querySelector<HTMLInputElement>('[data-entry="_list-support/a"] [data-entry-done]')!.click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: '_list-support/a', done: true, if_match: 'sha256:a' }]);
  });

  it('asks the engine for the filter: the state and a tag', async () => {
    const { m, root } = await boot();
    const state = root.querySelector<HTMLSelectElement>('[data-lists-state]')!;
    state.value = 'open';
    state.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const tag = root.querySelector<HTMLSelectElement>('[data-lists-tag]')!;
    expect([...tag.options].map((o) => o.value)).toEqual(['', 'sap']);
    tag.value = 'sap';
    tag.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.checklistQueries.at(-1)).toEqual({ id: '_list-support', state: 'open', tag: 'sap' });
    expect(root.querySelector('[data-lists-reset]')).not.toBeNull();
  });

  it('makes an entry of a picture pasted into the line, with the picture attached', async () => {
    const { m, root } = await boot();
    const line = root.querySelector<HTMLInputElement>('[data-lists-line]')!;
    type(line, 'Fehlerbild');
    const picture = new File(['png'], 'image.png', { type: 'image/png' });
    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', { value: { files: [picture] } });
    line.dispatchEvent(paste);
    await settle();
    expect(paste.defaultPrevented).toBe(true);
    expect(sent(m)).toEqual([{ op: 'entry_add', list: '_list-support', title: 'Fehlerbild' }]);
    expect(m.hub.uploads).toHaveLength(1);
    expect(m.hub.uploads[0]).toMatchObject({ id: '_list-support/made-entry', kind: 'image' });
    expect(m.hub.uploads[0]?.name).toMatch(/^pasted-\d{8}-\d{6}\.png$/);
  });

  it('exports what the filter shows as Markdown', async () => {
    const { m, root } = await boot();
    root.querySelector<HTMLButtonElement>('[data-export="markdown"]')!.click();
    await settle();
    expect(m.files).toHaveLength(1);
    expect(m.files[0]?.name).toBe('list-support-2026-11-25.md');
    expect(m.files[0]?.text).toContain('# Support');
    expect(m.files[0]?.text).toContain('## Eintrag a');
    expect(m.files[0]?.text).toContain('## ~~Eintrag b~~');
    expect(root.querySelector('[data-lists-note]')?.textContent).toBe('2 Einträge gespeichert.');
  });

  it('copies what the filter shows as Markdown, as rich text, with the links written out and as CSV', async () => {
    const { m, root } = await boot();
    const exportMenu = root.querySelector<HTMLDetailsElement>('[data-lists-export]')!;
    exportMenu.open = true;
    exportMenu.dispatchEvent(new Event('toggle'));
    root.querySelector<HTMLButtonElement>('[data-export="copy-raw"]')!.click();
    await settle();
    expect(m.copied).toHaveLength(1);
    expect(m.copied[0]).toContain('# Support');
    expect(m.copied[0]).toContain('## Eintrag a');
    expect(root.querySelector('[data-lists-note]')?.textContent).toBe('2 Einträge kopiert.');
    root.querySelector<HTMLButtonElement>('[data-export="copy-html"]')!.click();
    await vi.waitFor(() => expect(m.copiedAs).toHaveLength(1));
    expect(m.copiedAs[0]?.text).toContain('## Eintrag a');
    expect(m.copiedAs[0]?.html).toContain('<h2');
    root.querySelector<HTMLButtonElement>('[data-export="copy-plain"]')!.click();
    await vi.waitFor(() => expect(m.copiedAs).toHaveLength(2));
    expect(m.copiedAs[1]?.html).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-export="copy-csv"]')!.click();
    await vi.waitFor(() => expect(m.copied).toHaveLength(2));
    expect(m.copied[1]).toContain('Eintrag a');
    expect(m.copied[1]).not.toContain('# Support');
    expect(m.files).toEqual([]);
  });

  it('opens an entry and sends what changed of it', async () => {
    const { m, root } = await boot();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    const detail = root.querySelector('[data-entry="_list-support/a"] [data-entry-detail]')!;
    expect(detail).not.toBeNull();
    type(detail.querySelector<HTMLInputElement>('[data-entry-tags]')!, 'sap, #Hiva');
    type(detail.querySelector<HTMLTextAreaElement>('[data-entry-body]')!, 'Mit **Text**');
    detail.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: '_list-support/a', if_match: 'sha256:a', tags: ['sap', 'hiva'], body: 'Mit **Text**' }]);
  });

  it('formats the text with the buttons above it and with Ctrl+B, and Enter sends the Markdown at once', async () => {
    const { m, root } = await boot();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    const detail = root.querySelector('[data-entry="_list-support/a"] [data-entry-detail]')!;
    const body = detail.querySelector<HTMLTextAreaElement>('[data-entry-body]')!;
    expect(detail.querySelector('[role="toolbar"]')?.getAttribute('aria-label')).toBe('Text formatieren');
    type(body, 'eins\nzwei');
    body.setSelectionRange(0, body.value.length);
    detail.querySelector<HTMLButtonElement>('[data-md-format="bullet"]')!.click();
    await settle();
    expect(body.value).toBe('- eins\n- zwei');
    body.setSelectionRange(2, 6);
    body.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(body.value).toBe('- **eins**\n- zwei');
    detail.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: '_list-support/a', if_match: 'sha256:a', body: '- **eins**\n- zwei' }]);
  });

  it('moves an entry with the arrow keys of its grip: the engine is asked to put it after the next one', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_order'];
    await settle();
    const grip = root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-grip]')!;
    expect(grip).not.toBeNull();
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_move', id: '_list-support/a', after: '_list-support/b', if_match: 'sha256:a' }]);
    // The first entry has nothing above it: no write.
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    await settle();
    expect(sent(m)).toHaveLength(1);
  });

  it('draws a nested entry in by its depth and nests or takes it out with the arrows right and left of its grip', async () => {
    const { m, root } = await boot(undefined, [entry('a'), entry('b', { parent: '_list-support/a', depth: 1 }), entry('c')]);
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_order', 'entry_nest'];
    await settle();
    const b = root.querySelector<HTMLElement>('[data-entry="_list-support/b"]')!;
    expect(b.dataset.entryDepth).toBe('1');
    expect(b.style.getPropertyValue('--depth')).toBe('1');
    const key = (id: string, k: string) =>
      root
        .querySelector<HTMLButtonElement>(`[data-entry="${id}"] [data-entry-grip]`)!
        .dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    key('_list-support/b', 'ArrowLeft');
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: '_list-support/b', parent: '', if_match: 'sha256:b' }]);
    key('_list-support/c', 'ArrowRight');
    await settle();
    expect(sent(m)[1]).toEqual({ op: 'entry_set', id: '_list-support/c', parent: '_list-support/a', if_match: 'sha256:c' });
    // the first entry has nothing above it at its level: no write
    key('_list-support/a', 'ArrowRight');
    await settle();
    expect(sent(m)).toHaveLength(2);
  });

  it('counts the open entries below one, makes a point of its text an entry and puts a child back into the text', async () => {
    const { m, root } = await boot(undefined, [
      entry('a', { children: 2, children_open: 1, points: ['Brot', 'Milch'] }),
      entry('b', { parent: '_list-support/a', depth: 1 }),
      entry('c', { parent: '_list-support/a', depth: 1, done: '2026-01-02' }),
    ]);
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_nest', 'entry_children'];
    await settle();
    expect(root.querySelector('[data-entry="_list-support/a"] [data-entry-children]')?.textContent).toContain('1');
    expect(root.querySelector('[data-entry="_list-support/b"] [data-entry-children]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    expect(root.querySelector('[data-entry="_list-support/a"] [data-entry-children-way]')).not.toBeNull();
    // the parent has no parent: no way back into a text above it
    expect(root.querySelector('[data-entry="_list-support/a"] [data-entry-point-in]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-point="2"]')!.click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_from_item', id: '_list-support/a', item: 2, if_match: 'sha256:a' }]);
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/b"] [data-entry-open]')!.click();
    await settle();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/b"] [data-entry-point-in]')!.click();
    await settle();
    expect(sent(m)[1]).toEqual({ op: 'entry_to_item', id: '_list-support/b', if_match: 'sha256:b' });
  });

  it('offers no points and no count where the engine does not know them', async () => {
    const { root } = await boot(undefined, [entry('a', { points: ['Brot'] }), entry('b', { parent: '_list-support/a', depth: 1 })]);
    await settle();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    expect(root.querySelector('[data-entry-points]')).toBeNull();
  });

  it('moves an entry by a drop on the upper half of another one', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_order'];
    await settle();
    const b = root.querySelector<HTMLElement>('[data-entry="_list-support/b"]')!;
    const a = root.querySelector<HTMLElement>('[data-entry="_list-support/a"]')!;
    a.getBoundingClientRect = () => ({ top: 0, height: 40, bottom: 40, left: 0, right: 100, width: 100, x: 0, y: 0, toJSON: () => ({}) });
    const drag = (type: string, target: HTMLElement, clientY = 0) => {
      const event = new Event(type, { bubbles: true, cancelable: true }) as DragEvent;
      Object.defineProperty(event, 'clientY', { value: clientY });
      Object.defineProperty(event, 'dataTransfer', { value: null });
      target.dispatchEvent(event);
    };
    // A drag that does not start at the row held by its grip (a title, a picture, a selected text) moves nothing.
    drag('dragstart', b.querySelector<HTMLElement>('[data-entry-open]')!);
    drag('dragover', a, 5);
    drag('drop', a, 5);
    await settle();
    expect(sent(m)).toEqual([]);
    // Held by the grip, the row is draggable; let go anywhere, it is not any more.
    const grip = b.querySelector<HTMLElement>('[data-entry-grip]')!;
    grip.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    expect(b.getAttribute('draggable')).toBe('true');
    window.dispatchEvent(new Event('pointerup'));
    await settle();
    expect(b.getAttribute('draggable')).toBeNull();
    grip.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    await settle();
    drag('dragstart', b);
    drag('dragover', a, 5);
    await settle();
    expect(a.classList.contains('drop-before')).toBe(true);
    drag('drop', a, 5);
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_move', id: '_list-support/b', before: '_list-support/a', if_match: 'sha256:b' }]);
    expect(a.classList.contains('drop-before')).toBe(false);
    // The list came again: the new place is said.
    expect(root.querySelector('[data-lists-note]')?.textContent).toMatch(/Stelle \d von \d/);
  });

  it('a click on the grip shows Up and Down, for a pointer that does not drag; a second step waits for the first', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_order'];
    await settle();
    const a = root.querySelector<HTMLElement>('[data-entry="_list-support/a"]')!;
    const grip = a.querySelector<HTMLButtonElement>('[data-entry-grip]')!;
    expect(grip.getAttribute('aria-expanded')).toBe('false');
    grip.click();
    await settle();
    expect(grip.getAttribute('aria-expanded')).toBe('true');
    // The list is read again slowly: the write is done, the new order and version are not there yet. A second step now
    // would be reckoned on the old ones; it is refused with a word until the list came.
    const read = m.hub.checklist.bind(m.hub);
    // Both questions of the read (the open entries and the done ones) wait.
    const held: (() => void)[] = [];
    const release = () => held.splice(0).forEach((go) => go());
    m.hub.checklist = (query: ChecklistQuery) =>
      new Promise<ChecklistDocument>((resolve, reject) => {
        held.push(() => void read(query).then(resolve, reject));
      });
    a.querySelector<HTMLButtonElement>('[data-entry-down]')!.click();
    await settle();
    expect(m.app.saving).toBe(false);
    a.querySelector<HTMLButtonElement>('[data-entry-down]')!.click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_move', id: '_list-support/a', after: '_list-support/b', if_match: 'sha256:a' }]);
    expect(m.app.toast?.kind).toBe('error');
    m.hub.checklist = read;
    release();
    await settle();
    expect(root.querySelector('[data-lists-note]')?.textContent).toMatch(/Stelle/);
  });

  it('a read begun before a move and answered after the write says no place of the old order', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_order'];
    await settle();
    // A change on disk reads the list again; that read (both of its questions) is held, with the order before the move.
    const read = m.hub.checklist.bind(m.hub);
    const held: (() => void)[] = [];
    m.hub.checklist = (query: ChecklistQuery) =>
      new Promise<ChecklistDocument>((resolve, reject) => {
        held.push(() => void read(query).then(resolve, reject));
      });
    m.app.outsideTick += 1;
    await settle();
    expect(held.length).toBeGreaterThan(0);
    m.hub.checklist = read;
    // The write is answered, the reading after it (the snapshot) is held: the read from before comes back now.
    let snapshotGo: () => void = () => undefined;
    m.hub.holdSnapshot = new Promise((r) => (snapshotGo = r));
    const grip = root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-grip]')!;
    grip.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_move', id: '_list-support/a', after: '_list-support/b', if_match: 'sha256:a' }]);
    expect(m.app.answering).toBe(false);
    held.splice(0).forEach((go) => go());
    await settle();
    expect(root.querySelector('[data-lists-note]')?.textContent ?? '').not.toMatch(/Stelle/);
    // The list read after the write has the new order: its place is said.
    m.hub.checklistEntries.set('_list-support', TWO_OPEN().toReversed());
    m.hub.holdSnapshot = null;
    snapshotGo();
    await settle();
    expect(root.querySelector('[data-lists-note]')?.textContent).toMatch(/Stelle 2 von 2/);
  });

  it('a move the engine refuses says no place, and the next step is sent', async () => {
    const { m, root } = await boot(undefined, TWO_OPEN());
    m.app.capabilities = [...(m.app.capabilities ?? []), 'entry_order'];
    await settle();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'entry_move', id: '_list-support/a', ok: false, error: { code: 'conflict', message: 'changed' } }],
    } as never;
    const grip = () => root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-grip]')!;
    grip().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await settle();
    expect(m.app.toast?.kind).toBe('error');
    expect(root.querySelector('[data-lists-note]')?.textContent ?? '').not.toMatch(/Stelle/);
    grip().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    await settle();
    expect(sent(m).filter((op) => op.op === 'entry_move')).toHaveLength(2);
  });

  it('has no grip where the engine keeps no order', async () => {
    const { m, root } = await boot();
    m.app.capabilities = ['checklists'];
    await settle();
    expect(root.querySelector('[data-entry-grip]')).toBeNull();
  });

  it('asks before an entry goes with its attachments', async () => {
    const { m, root } = await boot(undefined, [entry('a', { folder: true, assets: ['assets/notes.txt'] })]);
    root.querySelector<HTMLButtonElement>('[data-entry-open]')!.click();
    await settle();
    root.querySelector<HTMLButtonElement>('[data-entry-delete]')!.click();
    await settle();
    expect(sent(m)).toEqual([]);
    expect(root.querySelector('[data-entry-file="assets/notes.txt"]')).not.toBeNull();
    root.querySelector<HTMLButtonElement>('[data-entry-delete-yes]')!.click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_delete', id: '_list-support/a', if_match: 'sha256:a' }]);
  });

  it('opens its form of a new list when the menu asks for one', async () => {
    const { m, root } = await boot();
    m.app.askNewChecklist();
    await settle();
    expect(m.app.view).toBe('lists');
    expect(root.querySelector('[data-lists-form="new"]')).not.toBeNull();
  });

  it('says an empty name of a new or renamed list at the field, takes the focus there and writes nothing', async () => {
    const { m, root } = await boot();
    for (const kind of ['new', 'rename'] as const) {
      // a new list is asked for outside the view (beside the tabs, the menu)
      if (kind === 'new') m.app.askNewChecklist();
      else root.querySelector<HTMLButtonElement>('[data-lists-rename]')!.click();
      await settle();
      const form = root.querySelector<HTMLFormElement>(`[data-lists-form="${kind}"]`)!;
      const input = form.querySelector<HTMLInputElement>('input')!;
      type(input, '   ');
      expect(form.querySelector('button[type="submit"]')?.hasAttribute('disabled')).toBe(false);
      form.requestSubmit();
      await settle();
      expect(input.getAttribute('aria-invalid'), kind).toBe('true');
      const error = document.getElementById(input.getAttribute('aria-describedby') ?? '');
      expect(error?.textContent?.trim(), kind).not.toBe('');
      expect(document.activeElement, kind).toBe(input);
      expect(sent(m), kind).toEqual([]);
      // a name typed takes the words away
      type(input, 'Neu');
      expect(input.getAttribute('aria-invalid'), kind).toBeNull();
      root.querySelector<HTMLButtonElement>('[data-lists-form] button[type="button"]')!.click();
      await settle();
    }
  });

  it('says an empty line at the field, takes the focus there and writes nothing', async () => {
    const { m, root } = await boot();
    const input = root.querySelector<HTMLInputElement>('[data-lists-line]')!;
    const submit = root.querySelector<HTMLButtonElement>('[data-lists-add] button[type="submit"]')!;
    expect(submit.disabled).toBe(false);
    type(input, '  ');
    root.querySelector<HTMLFormElement>('[data-lists-add]')!.requestSubmit();
    await settle();
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(input.getAttribute('aria-describedby') ?? '')?.textContent?.trim()).not.toBe('');
    expect(document.activeElement).toBe(input);
    expect(sent(m)).toEqual([]);
    type(input, 'Etwas');
    expect(input.getAttribute('aria-invalid')).toBeNull();
  });

  it('keeps what was typed into an open entry when a new version of it comes', async () => {
    const { m, root } = await boot();
    root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
    await settle();
    const body = root.querySelector<HTMLTextAreaElement>('[data-entry-body]')!;
    type(body, 'Noch nicht gespeichert');
    // another device (or a tick of this page) wrote the entry: a new version is read
    m.hub.checklistEntries.set('_list-support', [entry('a', { tags: ['sap'], etag: 'sha256:a2', text: 'Von anderswo' }), entry('b')]);
    m.app.writes += 1;
    await settle();
    expect(root.querySelector<HTMLTextAreaElement>('[data-entry-body]')!.value).toBe('Noch nicht gespeichert');
    // not written over the other version unasked (ChecklistAutosave.dom.test.ts has the choice)
    expect(root.querySelector('[data-entry-conflict]')?.getAttribute('role')).toBe('alert');
    root.querySelector<HTMLFormElement>('[data-entry-detail] form')!.requestSubmit();
    await settle();
    expect(sent(m)).toEqual([]);
  });

  it('reads the next page once, and drops one that comes after the filter changed', async () => {
    const { m, root } = await boot(undefined, [entry('a'), entry('b'), entry('c')]);
    m.hub.checklistPageSize = 1;
    m.app.writes += 1;
    await settle();
    expect(root.querySelectorAll('[data-entry]')).toHaveLength(1);
    const more = root.querySelector<HTMLButtonElement>('[data-lists-more]')!;
    more.click();
    more.click();
    await settle();
    expect([...root.querySelectorAll('[data-entry]')].map((e) => e.getAttribute('data-entry'))).toEqual(['_list-support/a', '_list-support/b']);
    // a page on its way while the filter changes is not put under the new filter's entries
    let release: () => void = () => undefined;
    m.hub.holdChecklist = new Promise((r) => (release = r));
    root.querySelector<HTMLButtonElement>('[data-lists-more]')!.click();
    const state = root.querySelector<HTMLSelectElement>('[data-lists-state]')!;
    state.value = 'open';
    state.dispatchEvent(new Event('change', { bubbles: true }));
    m.hub.holdChecklist = null;
    release();
    await settle();
    expect([...root.querySelectorAll('[data-entry]')].map((e) => e.getAttribute('data-entry'))).toEqual(['_list-support/a']);
  });

  it('asks for the words of the search after a pause in typing, not at each key', async () => {
    const { m, root } = await boot();
    const asked = m.hub.checklistQueries.length;
    const search = root.querySelector<HTMLInputElement>('[data-lists-search]')!;
    // The clock of the pause is a false one, only for the typing: the test waits for no clock of the machine.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    /** What is due now runs, the clock does not move. */
    const flush = async (): Promise<void> => {
      for (let i = 0; i < 8; i += 1) {
        await tick();
        await vi.advanceTimersByTimeAsync(0);
        flushSync();
      }
    };
    try {
      type(search, 's');
      await vi.advanceTimersByTimeAsync(200);
      type(search, 'sa');
      await vi.advanceTimersByTimeAsync(200);
      type(search, 'sap');
      await flush();
      // a key resets the pause: 400 ms after the first key, 249 after the last, nothing is asked yet
      await vi.advanceTimersByTimeAsync(249);
      await flush();
      expect(m.hub.checklistQueries.length).toBe(asked);
      await vi.advanceTimersByTimeAsync(1);
      await flush();
    } finally {
      vi.useRealTimers();
    }
    await settle();
    expect(m.hub.checklistQueries.slice(asked)).toEqual([
      { id: '_list-support', q: 'sap', state: 'open' },
      { id: '_list-support', q: 'sap', state: 'done' },
    ]);
  });

  it('deletes the done entries in one step, and asks first when one of them has attachments', async () => {
    const { m, root } = await boot();
    root.querySelector<HTMLButtonElement>('[data-lists-clear-done]')!.click();
    await settle();
    expect(m.hub.checklistQueries).toContainEqual(expect.objectContaining({ id: '_list-support', state: 'done' }));
    // the double filters by state as the engine does: only the done one goes
    expect(sent(m)).toEqual([{ op: 'entry_delete', id: '_list-support/b' }]);

    m.hub.sent.length = 0;
    m.hub.checklistEntries.set('_list-support', [entry('c', { done: '2026-11-21', folder: true, assets: ['assets/x.png'] })]);
    m.app.writes += 1;
    await settle();
    root.querySelector<HTMLButtonElement>('[data-lists-clear-done]')!.click();
    await settle();
    expect(sent(m)).toEqual([]);
    expect(root.querySelector('[data-lists-clear-ask]')?.textContent).toContain('1 davon haben Anhänge');
    root.querySelector<HTMLButtonElement>('[data-lists-clear-yes]')!.click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_delete', id: '_list-support/c' }]);
  });

  it('reads the list again when a change on disk the snapshot does not hold is told', async () => {
    const { m } = await boot();
    const asked = m.hub.checklistQueries.length;
    (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'finished', data: '{}' });
    await settle();
    expect(m.app.outsideTick).toBe(1);
    // The open entries and the done ones, once each.
    expect(m.hub.checklistQueries.length).toBe(asked + 2);
  });

  it('chooses several entries (Shift+click a run) and pins, ticks, moves and deletes them at once', async () => {
    const entries = [entry('a'), entry('b', { done: '2026-11-21' }), entry('c', { favorite: true })];
    const { m, root } = await boot([SUPPORT, AHA], entries, ['checklists', 'checklist', 'entry_order', 'entry_favorite', 'entry_relist']);
    expect(root.querySelector('[data-lists-bulk]')).toBeNull();
    expect(root.querySelector('[data-entry-select]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-lists-select]')!.click();
    await settle();
    const boxes = () => [...root.querySelectorAll<HTMLInputElement>('[data-entry-select]')];
    // the done one is in its folded part: a choice reaches it once the part is open
    expect(boxes()).toHaveLength(2);
    await openDone(root);
    expect(boxes()).toHaveLength(3);
    // the open ones as the engine put them (the double keeps the order it was given), then the done one: a, c, b
    boxes()[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    boxes()[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, shiftKey: true }));
    await settle();
    expect(boxes().map((b) => b.checked)).toEqual([true, true, true]);
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('3 gewählt');

    root.querySelector<HTMLButtonElement>('[data-bulk="pin"]')!.click();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_set', id: '_list-support/a', favorite: true, if_match: 'sha256:a' },
      { op: 'entry_set', id: '_list-support/b', favorite: true, if_match: 'sha256:b' },
    ]);

    m.hub.sent.length = 0;
    root.querySelector<HTMLButtonElement>('[data-bulk="done"]')!.click();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_set', id: '_list-support/a', done: true, if_match: 'sha256:a' },
      { op: 'entry_set', id: '_list-support/c', done: true, if_match: 'sha256:c' },
    ]);

    // the part "Done" folded: its entry is not chosen any more (a step on the chosen ones reaches no hidden entry)
    const part = root.querySelector<HTMLDetailsElement>('[data-lists-done]')!;
    part.open = false;
    part.dispatchEvent(new Event('toggle'));
    await settle();
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('2 gewählt');
    await openDone(root);
    boxes()[2]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('3 gewählt');

    // a click without Shift takes one out
    m.hub.sent.length = 0;
    boxes()[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    await settle();
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('2 gewählt');
    expect(root.querySelector<HTMLSelectElement>('[data-bulk-to]')?.value).toBe('_list-aha');
    root.querySelector<HTMLButtonElement>('[data-bulk="relist"]')!.click();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_relist', id: '_list-support/a', list: '_list-aha', if_match: 'sha256:a' },
      { op: 'entry_relist', id: '_list-support/b', list: '_list-aha', if_match: 'sha256:b' },
    ]);
    expect(root.querySelector('[data-lists-selected]')?.textContent).toBe('0 gewählt');

    // a delete with an attachment among them asks first
    m.hub.sent.length = 0;
    m.hub.checklistEntries.set('_list-support', [entry('d'), entry('e', { folder: true, assets: ['assets/x.png'] })]);
    m.app.writes += 1;
    await settle();
    root.querySelector<HTMLButtonElement>('[data-bulk-all]')!.click();
    await settle();
    root.querySelector<HTMLButtonElement>('[data-bulk="delete"]')!.click();
    await settle();
    expect(sent(m)).toEqual([]);
    expect(root.querySelector('[data-bulk-ask]')?.textContent).toContain('2 Einträge löschen? 1 davon haben Anhänge');
    root.querySelector<HTMLButtonElement>('[data-bulk-yes]')!.click();
    await settle();
    expect(sent(m)).toEqual([
      { op: 'entry_delete', id: '_list-support/d', if_match: 'sha256:d' },
      { op: 'entry_delete', id: '_list-support/e', if_match: 'sha256:e' },
    ]);

    root.querySelector<HTMLButtonElement>('[data-lists-select]')!.click();
    await settle();
    expect(root.querySelector('[data-lists-bulk]')).toBeNull();
  });

  it('pins an entry with its star, and offers neither star nor pin nor move to an engine without them', async () => {
    const { m, root } = await boot([SUPPORT, AHA], [entry('a'), entry('b', { favorite: true })]);
    expect(root.querySelector('[data-entry-favorite]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[data-lists-select]')!.click();
    await settle();
    expect(root.querySelector('[data-bulk="pin"]')).toBeNull();
    expect(root.querySelector('[data-bulk="relist"]')).toBeNull();
    expect(root.querySelector('[data-bulk="delete"]')).not.toBeNull();
    for (const x of mounted) void unmount(x);
    mounted = [];
    m.app.stop();
    document.body.innerHTML = '';

    const again = await boot([SUPPORT, AHA], [entry('a'), entry('b', { favorite: true })], ['checklists', 'checklist', 'entry_favorite']);
    const stars = [...again.root.querySelectorAll<HTMLButtonElement>('[data-entry-favorite]')];
    expect(stars.map((b) => b.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(again.root.querySelector('[data-entry="_list-support/b"]')?.classList.contains('favorite')).toBe(true);
    stars[0]!.click();
    await settle();
    stars[1]!.click();
    await settle();
    expect(sent(again.m)).toEqual([
      { op: 'entry_set', id: '_list-support/a', favorite: true, if_match: 'sha256:a' },
      { op: 'entry_set', id: '_list-support/b', favorite: false, if_match: 'sha256:b' },
    ]);
  });

  it('pins an open entry on the chain of its own writes (with what was typed)', async () => {
    const { m, root } = await boot([SUPPORT, AHA], [entry('a')], ['checklists', 'checklist', 'entry_favorite']);
    root.querySelector<HTMLButtonElement>('[data-entry-open]')!.click();
    await settle();
    type(root.querySelector<HTMLInputElement>('[data-entry-title]')!, 'Neuer Titel');
    root.querySelector<HTMLButtonElement>('[data-entry-favorite]')!.click();
    await settle();
    expect(sent(m)).toEqual([{ op: 'entry_set', id: '_list-support/a', if_match: 'sha256:a', title: 'Neuer Titel', favorite: true }]);
  });
});

