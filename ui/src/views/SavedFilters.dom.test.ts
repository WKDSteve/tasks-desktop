// @vitest-environment jsdom
// Saved filters in a DOM: the filter bar of every view saves the whole filter (the search words with it) under a name
// and loads it again; the strip of the views without the bar (FilterNote) loads one too, also while nothing is on.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { filterText } from '../lib/filter';
import { task } from '../lib/fixtures';
import FilterBar from './FilterBar.svelte';
import FilterNote from './FilterNote.svelte';
import SavedFilters from './SavedFilters.svelte';
import ViewFilter from './ViewFilter.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  await tick();
  flushSync();
}

async function started(): Promise<Made> {
  const m = make({ token: 't' });
  m.hub.doc = snapshot([
    task('pub/a', { status: 'open', actor: 'me', tags: ['ui', 'needs-live-test'] }),
    task('pub/b', { status: 'doing', actor: 'cdx', prio: 2 }),
    task('lib/c', { status: 'open' }),
  ]);
  await m.app.start(null);
  m.app.setLang('en');
  made = m;
  return m;
}

function show(component: typeof FilterBar | typeof FilterNote | typeof SavedFilters | typeof ViewFilter, m: Made, props: Record<string, unknown> = {}): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(component, { target, props: { app: m.app, ...props } });
  flushSync();
  return target;
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

/** Save what is on under `name` through the controls of the bar. */
async function saveAs(page: HTMLElement, name: string): Promise<void> {
  const fold = page.querySelector<HTMLDetailsElement>('details.save-list')!;
  expect(fold.querySelector('summary')?.textContent).toBe('Save filter ...');
  fold.open = true;
  await settle();
  const input = page.querySelector<HTMLInputElement>('.save-row input')!;
  input.value = name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
  page.querySelector<HTMLButtonElement>('.save-row button')!.click();
  await settle();
}

function load(page: HTMLElement, name: string): void {
  const select = page.querySelector<HTMLSelectElement>('select[data-lists]')!;
  select.value = `mine:${name}`;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

describe('saved filters', () => {
  it('in the bar of the statistics: saves the whole filter under a name and loads it back, nothing dropped', async () => {
    const m = await started();
    m.app.setView('stats');
    const page = show(ViewFilter, m);
    // The statistics show the bar unfolded, and with it the saved filters.
    expect(page.querySelector('[data-saved-filters] label')?.textContent).toContain('Load filter');
    m.app.filter = {
      ...m.app.filter,
      statuses: ['open'],
      actors: ['ai', 'none'],
      notTags: ['needs-live-test'],
      ranges: { prio: { max: { label: '2', n: 2 } } },
      dates: { due: { from: '2026-12-01' } },
      updated: '30',
    };
    m.app.setQuery('pub');
    await settle();
    const made = filterText(m.app.filter);
    await saveAs(page, 'Open without acceptance');
    expect(m.app.toast?.text).toBe('Filter Open without acceptance saved.');
    expect(page.querySelector<HTMLSelectElement>('select[data-lists]')?.value).toBe('mine:Open without acceptance');

    // Something else is set; loading brings every part back, the search words with it.
    m.app.resetFilter();
    m.app.setQuery('other');
    await settle();
    expect(page.querySelector<HTMLSelectElement>('select[data-lists]')?.value).toBe('');
    load(page, 'Open without acceptance');
    await settle();
    expect(filterText(m.app.filter)).toBe(made);
    expect(page.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('pub');
    expect(m.app.view).toBe('stats');
  });

  it('deletes the one shown after asking, the focus on the safe answer first', async () => {
    const m = await started();
    m.app.setView('stats');
    const page = show(FilterBar, m);
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    await settle();
    await saveAs(page, 'Doing');
    const del = page.querySelector<HTMLButtonElement>('button.list-delete')!;
    expect(del.getAttribute('aria-label')).toBe('Delete the filter Doing');
    del.click();
    await settle();
    expect(page.querySelector('[data-list-ask]')?.textContent).toContain('there is no way back');
    expect(document.activeElement).toBe(page.querySelector('[data-list-delete-no]'));
    page.querySelector<HTMLButtonElement>('[data-list-delete-yes]')!.click();
    await settle();
    expect(m.app.lists).toEqual([]);
    expect(document.activeElement).toBe(page.querySelector('select[data-lists]'));
  });

  it('in the strip of a view without the bar: only loading, offered once a filter is saved, also while nothing is on', async () => {
    const m = await started();
    m.app.setView('abnahme');
    const page = show(FilterNote, m);
    // No filter on and none saved: no strip at all.
    expect(page.querySelector('select[data-lists]')).toBeNull();
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    m.app.saveList('Doing');
    m.app.resetFilter();
    await settle();
    expect(page.querySelector('[data-testid="filter-note"]')).toBeNull();
    // The choice comes as a chunk of its own (the strip is part of the start of the page).
    await vi.waitFor(() => {
      flushSync();
      expect(page.querySelector('[data-testid="filter-note-load"] select[data-lists]')).not.toBeNull();
    });
    // Nothing to save or delete here.
    expect(page.querySelector('details.save-list')).toBeNull();
    expect(page.querySelector('button.list-delete')).toBeNull();
    load(page, 'Doing');
    await settle();
    expect(m.app.filter.statuses).toEqual(['doing']);
    expect(m.app.view).toBe('abnahme');
    // Now a filter is on: the strip names it and still offers the saved ones.
    await vi.waitFor(() => {
      flushSync();
      expect(page.querySelector<HTMLSelectElement>('[data-testid="filter-note"] select[data-lists]')?.value).toBe('mine:Doing');
    });
  });

  it('in the strip of a view of the area Tasks: no choice, the side bar has it', async () => {
    const m = await started();
    m.app.setView('board');
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    m.app.saveList('Doing');
    const page = show(FilterNote, m);
    await settle();
    expect(page.querySelector('[data-testid="filter-note"]')).not.toBeNull();
    expect(page.querySelector('[data-testid="filter-note-load"]')).toBeNull();
    expect(page.querySelector('select[data-lists]')).toBeNull();
  });

  it('as rows in the side bar: a press sets the whole filter, the one on is marked, deleting keeps the focus here', async () => {
    const m = await started();
    m.app.setView('list');
    const page = show(SavedFilters, m, { rows: true });
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    m.app.setQuery('pub');
    await settle();
    await saveAs(page, 'Doing');
    const row = (): HTMLButtonElement => page.querySelector<HTMLButtonElement>('[data-list="mine:Doing"]')!;
    expect(page.querySelector('select')).toBeNull();
    expect(row().getAttribute('aria-current')).toBe('true');
    m.app.resetFilter();
    m.app.setQuery('');
    await settle();
    expect(row().getAttribute('aria-current')).toBeNull();
    row().click();
    await settle();
    expect(m.app.filter.statuses).toEqual(['doing']);
    expect(m.app.filter.query).toBe('pub');
    page.querySelector<HTMLButtonElement>('button.list-delete')!.click();
    await settle();
    page.querySelector<HTMLButtonElement>('[data-list-delete-yes]')!.click();
    await settle();
    expect(m.app.lists).toEqual([]);
    expect(page.contains(document.activeElement)).toBe(true);
  });
});
