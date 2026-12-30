// @vitest-environment jsdom
// The filter bar the list and the statistics share, in a DOM: it changes the one filter of the page, names what is on,
// and gives the focus a place when a filter goes. And the fold the statistics put it in: folded it is one line and
// the strip of the other views, and the state is remembered.
import { createRawSnippet, flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import FilterBar from './FilterBar.svelte';
import ViewFilter from './ViewFilter.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  await tick();
  flushSync();
}

async function started(prefs?: Map<string, string>, withRanks = false): Promise<Made> {
  const m = make({ token: 't', ...(prefs ? { prefs } : {}) });
  m.hub.doc = snapshot([
    task('pub/a', { status: 'open', actor: 'me', tags: ['ui'], scope: ['docs'], ...(withRanks ? { prio: 1, effort: 'S' } : {}) }),
    task('pub/b', { status: 'doing', actor: 'cdx', ...(withRanks ? { prio: 3, effort: 'XS' } : {}) }),
    task('lib/c', { status: 'open' }),
  ]);
  await m.app.start(null);
  // The words are asked for in English, whatever the machine speaks.
  m.app.setLang('en');
  made = m;
  return m;
}

function show(component: typeof FilterBar | typeof ViewFilter, m: Made, props: Record<string, unknown> = {}): HTMLElement {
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

describe('FilterBar', () => {
  it('shows the search words of the filter and writes what is typed into it', async () => {
    const m = await started();
    m.app.setQuery('alpha');
    const page = show(FilterBar, m);
    const search = page.querySelector<HTMLInputElement>('input[type="search"]');
    expect(search?.value).toBe('alpha');
    expect(search?.dataset['hint']).toBeTruthy();
    search!.value = 'beta';
    search!.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    expect(m.app.filter.query).toBe('beta');
    // The x beside the field empties the words and gives the field the focus.
    page.querySelector<HTMLButtonElement>('.search-clear')!.click();
    await settle();
    expect(m.app.filter.query).toBe('');
    expect(document.activeElement).toBe(search);
  });

  it('names every filter that is on as a chip, and "Clear all filters" takes them away with the focus on the fold', async () => {
    const m = await started();
    const page = show(FilterBar, m);
    expect(page.querySelector('ul.active')).toBeNull();
    m.app.filter = { ...m.app.filter, statuses: ['open'], fields: { scope: ['docs'] } };
    await settle();
    const chips = [...page.querySelectorAll('ul.active li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(chips.length).toBe(3);
    expect(chips[0]).toContain('Status');
    expect(chips[1]).toContain('Scope: docs');
    // A filter beyond the quick ones is counted on the fold.
    const fold = page.querySelector<HTMLElement>('details.more summary');
    expect(fold?.textContent).toBe('More filters (1)');
    // One chip switched off: the focus stays in the chips.
    page.querySelector<HTMLButtonElement>('ul.active li button')!.click();
    await settle();
    expect(m.app.filter.statuses).toEqual([]);
    expect(page.querySelector('ul.active')?.contains(document.activeElement)).toBe(true);
    const clear = [...page.querySelectorAll<HTMLButtonElement>('ul.active button')].find((b) => b.textContent === 'Clear all filters');
    clear!.click();
    await settle();
    expect(m.app.filter.fields).toEqual({});
    expect(page.querySelector('ul.active')).toBeNull();
    expect(document.activeElement).toBe(fold);
  });

  it('counts the choices a view adds to the fold with the filters, and offers a field only when a task has a value for it', async () => {
    const m = await started();
    m.app.setView('stats');
    const page = show(FilterBar, m, { moreOn: 1 });
    expect(page.querySelector('details.more summary')?.textContent).toBe('More filters (1)');
    const names = [...page.querySelectorAll('details.more .more-body .trigger .summary')].map((el) => el.textContent);
    expect(names).toContain('Tag');
    expect(names).toContain('Scope');
    // No task has a severity: nothing to choose.
    expect(names).not.toContain('Severity');
  });

  it('offers to hide the acceptance lists only while a task is one, off by default; the switch and the tag choices exclude each other', async () => {
    const plain = await started();
    const bare = show(FilterBar, plain);
    // No task carries needs-live-test: nothing to hide, no switch.
    expect(bare.querySelector('.filters input[data-hide-acceptance]')).toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    plain.app.stop();
    document.body.replaceChildren();

    const m = make({ token: 't' });
    m.hub.doc = snapshot([
      task('pub/a', { status: 'open', tags: ['needs-live-test', 'ui'] }),
      task('pub/b', { status: 'open', tags: ['ui'] }),
    ]);
    await m.app.start(null);
    m.app.setLang('en');
    made = m;
    m.app.setView('stats');
    const page = show(FilterBar, m);
    const toggle = (): HTMLInputElement | null => page.querySelector<HTMLInputElement>('.filters input[data-hide-acceptance]');
    expect(toggle()?.checked).toBe(false);
    expect(toggle()?.closest('label')?.textContent?.trim()).toBe('Hide acceptance lists');

    toggle()!.click();
    await settle();
    expect(m.app.filter.notTags).toEqual(['needs-live-test']);
    const chips = [...page.querySelectorAll('ul.active li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim());
    expect(chips[0]).toContain('without needs-live-test');
    expect(page.querySelector('details.more summary')?.textContent).toBe('More filters (1)');

    // Choosing the tag under "Tag" takes it out of the hidden ones: never chosen and hidden at once.
    const trigger = [...page.querySelectorAll<HTMLButtonElement>('details.more .trigger')].find(
      (b) => b.querySelector('.summary')?.textContent === 'Tag',
    );
    trigger!.click();
    await settle();
    const box = [...document.querySelectorAll<HTMLLabelElement>('.popup label')]
      .find((l) => l.textContent?.includes('needs-live-test'))
      ?.querySelector<HTMLInputElement>('input[type="checkbox"]');
    box!.click();
    await settle();
    expect(m.app.filter.fields.tag).toEqual(['needs-live-test']);
    expect(m.app.filter.notTags).toEqual([]);
    expect(toggle()?.checked).toBe(false);

    // And the switch takes it out of the chosen ones again.
    toggle()!.click();
    await settle();
    expect(m.app.filter.notTags).toEqual(['needs-live-test']);
    expect(m.app.filter.fields.tag).toBeUndefined();
  });

  it('offers "Without tag" in the fold with the tags the tasks have', async () => {
    const m = await started();
    const page = show(FilterBar, m);
    const names = [...page.querySelectorAll('details.more .more-body .trigger .summary')].map((el) => el.textContent);
    expect(names).toContain('Without tag');
  });

  it('leaves out what the side bar of its area holds, and does not count it on the fold', async () => {
    const m = await started();
    m.app.setView('list');
    m.app.filter = { ...m.app.filter, fields: { tag: ['ui'], scope: ['docs'] } };
    const page = show(FilterBar, m);
    const names = () => [...page.querySelectorAll('.trigger .summary')].map((el) => el.textContent);
    const texts = () => page.querySelector('.filters')!.textContent;
    expect(names()).not.toContain('Tag');
    expect(names().some((n) => n?.includes('ui'))).toBe(false);
    expect(page.querySelector('[data-saved-filters]')).toBeNull();
    expect(texts()).not.toContain('Area');
    expect(page.querySelector('details.more summary')?.textContent).toBe('More filters (1)');
    // What is on is still named, whatever holds its control.
    expect(page.querySelector('ul.active')?.textContent).toContain('ui');
    // The side bar of the area Review holds the areas, and neither the tags nor the saved filters.
    m.app.setView('stats');
    await settle();
    expect(texts()).not.toContain('Area');
    expect(page.querySelector('[data-saved-filters]')).not.toBeNull();
    // Another area has no such side bar: there the bar has them all.
    m.app.setView('calendar');
    await settle();
    expect(page.querySelector('[data-saved-filters]')).not.toBeNull();
    expect(texts()).toContain('Area');
    expect(page.querySelector('details.more summary')?.textContent).toBe('More filters (2)');
  });
});

describe('ViewFilter', () => {
  it('shows the bar unfolded at first and says how many tasks are counted', async () => {
    const m = await started();
    const page = show(ViewFilter, m);
    const fold = page.querySelector<HTMLButtonElement>('button.fold');
    expect(fold?.getAttribute('aria-expanded')).toBe('true');
    expect(fold?.dataset['hint']).toBeTruthy();
    expect(page.querySelector('input[type="search"]')).not.toBeNull();
    expect(page.querySelector('[data-testid="stats-filter-count"]')?.textContent).toBe('3 of 3 open tasks are counted');
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    await settle();
    expect(page.querySelector('[data-testid="stats-filter-count"]')?.textContent).toBe('1 of 3 open tasks are counted');
    // Unfolded, the chips are the bar's: the strip of the other views would name them twice.
    expect(page.querySelector('[data-testid="filter-note"]')).toBeNull();
    expect(page.querySelectorAll('ul.active').length).toBe(1);
  });

  it('folded is one line and the strip that names what is on; the state is remembered and belongs to the layout', async () => {
    const m = await started();
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    const page = show(ViewFilter, m);
    page.querySelector<HTMLButtonElement>('button.fold')!.click();
    await settle();
    expect(page.querySelector('button.fold')?.getAttribute('aria-expanded')).toBe('false');
    expect(page.querySelector('input[type="search"]')).toBeNull();
    expect(page.querySelector('[data-testid="stats-filter-count"]')?.textContent).toBe('1 of 3 open tasks are counted');
    expect(page.querySelector('[data-testid="filter-note"]')).not.toBeNull();
    expect(m.prefs.get('tasks-desktop.stats-filter')).toBe('closed');
    expect(m.app.layoutChanged('stats')).toBe(true);

    // The next start of the page reads it back.
    const next = make({ token: 't', prefs: m.prefs });
    expect(next.app.statsFilterOpen).toBe(false);
    next.app.stop();

    m.app.resetLayout('stats');
    await settle();
    expect(m.app.statsFilterOpen).toBe(true);
    expect(page.querySelector('input[type="search"]')).not.toBeNull();
    expect(m.app.layoutChanged('stats')).toBe(false);
  });
});

describe('FilterBar, the places of the snippets of the view', () => {
  const mark = (name: string) =>
    createRawSnippet(() => ({ render: () => `<i data-slot="${name}"></i>` }));

  it('closes the row with the saved filters, and puts moreExtras in .more-body between the ranges and the dates; moreOn counts in the title of the fold', async () => {
    const m = await started(undefined, true);
    m.app.setView('stats');
    const page = show(FilterBar, m, { moreExtras: mark('more'), moreOn: 2 });
    const filters = page.querySelector('.filters')!;
    // The saved filters close the row in every view.
    expect(filters.lastElementChild?.hasAttribute('data-saved-filters')).toBe(true);
    // The snippet of the fold is not in the strip.
    expect(filters.querySelector('[data-slot="more"]')).toBeNull();
    const body = page.querySelector('.more-body')!;
    const kids = [...body.children];
    const slot = kids.findIndex((el) => el.getAttribute('data-slot') === 'more');
    expect(slot).toBeGreaterThan(-1);
    // After it comes the first date pick; no date pick is before it and no range pick after it. Before it stand the
    // field choices and the ranges, whatever of them the vault has.
    // The ranges are before it (the vault has prio and effort), the dates after it.
    expect(kids[slot - 1]?.querySelector('[data-range]')).not.toBeNull();
    expect(kids[slot + 1]?.querySelector('[data-date]')).not.toBeNull();
    expect(kids.slice(0, slot).some((el) => el.querySelector('[data-date]'))).toBe(false);
    expect(kids.slice(slot + 1).some((el) => el.querySelector('[data-range]'))).toBe(false);
    expect(slot).toBeGreaterThan(0);
    expect(page.querySelector('details.more summary')?.textContent).toBe('More filters (2)');
  });

  it('shows no count in the title of the fold when nothing in it is on', async () => {
    const m = await started();
    const page = show(FilterBar, m, { moreExtras: mark('more') });
    expect(page.querySelector('details.more summary')?.textContent).not.toMatch(/\(\d+\)/);
  });
});

describe('ViewFilter: the words for a screen reader', () => {
  it('points aria-controls only at a body that exists, folded or unfolded', async () => {
    const m = await started();
    const page = show(ViewFilter, m);
    const fold = page.querySelector<HTMLButtonElement>('button.fold')!;
    // Unfolded: the body is there and is what the button controls.
    const id = fold.getAttribute('aria-controls');
    expect(id).toBe('stats-filter-body');
    expect(page.querySelector(`#${id}`)).not.toBeNull();
    fold.click();
    await settle();
    // Folded: there is no body, so nothing is controlled (a dangling id says nothing true).
    expect(fold.hasAttribute('aria-controls')).toBe(false);
    expect(page.querySelector('#stats-filter-body')).toBeNull();
  });

  it('names the region after its view, in the words of the page, and keeps the visible word in the button', async () => {
    const m = await started();
    const labels = new Map<string, string>();
    for (const view of ['stats', 'plan', 'calendar', 'taskcalendar', 'timeline']) {
      const page = show(ViewFilter, m, view === 'stats' ? {} : { view });
      labels.set(view, page.querySelector('section.filter')!.getAttribute('aria-label') ?? '');
      expect(page.querySelector('button.fold')?.textContent).toContain('Filter');
      void unmount(mounted!);
      mounted = undefined;
      page.remove();
    }
    expect([...labels.values()].every((l) => l !== '' && l !== 'Filter')).toBe(true);
    expect(new Set(labels.values()).size).toBe(5);
    expect(labels.get('timeline')).toBe('Filter of the timeline');
    m.app.setLang('de');
    const page = show(ViewFilter, m, { view: 'plan' });
    expect(page.querySelector('section.filter')?.getAttribute('aria-label')).toBe('Filter des Plans');
  });
});

describe('ViewFilter in the other views', () => {
  it('comes folded in the plan, with the strip, and unfolds into the bar; the state is per view and remembered', async () => {
    const m = await started();
    m.app.filter = { ...m.app.filter, statuses: ['doing'] };
    const page = show(ViewFilter, m, { view: 'plan' });
    expect(page.querySelector('button.fold')?.getAttribute('aria-expanded')).toBe('false');
    expect(page.querySelector('input[type="search"]')).toBeNull();
    expect(page.querySelector('[data-testid="filter-note"]')).not.toBeNull();
    expect(page.querySelector('[data-testid="plan-filter-count"]')?.textContent).toBe(
      '1 of 3 tasks: the filter narrows the stages below and nothing else',
    );
    expect(m.app.layoutChanged('plan')).toBe(false);

    page.querySelector<HTMLButtonElement>('button.fold')!.click();
    await settle();
    expect(page.querySelector('input[type="search"]')).not.toBeNull();
    expect(page.querySelector('[data-testid="filter-note"]')).toBeNull();
    expect(m.prefs.get('tasks-desktop.filter-open')).toBe('["plan"]');
    expect(m.app.filterOpen('plan')).toBe(true);
    // Another view has its own state, and the statistics keep theirs.
    expect(m.app.filterOpen('timeline')).toBe(false);
    expect(m.app.statsFilterOpen).toBe(true);
    expect(m.app.layoutChanged('plan')).toBe(true);

    const next = make({ token: 't', prefs: m.prefs });
    expect(next.app.filterOpen('plan')).toBe(true);
    expect(next.app.filterOpen('calendar')).toBe(false);
    next.app.stop();

    m.app.resetLayout('plan');
    await settle();
    expect(m.app.filterOpen('plan')).toBe(false);
    expect(page.querySelector('input[type="search"]')).toBeNull();
  });

  it('names the count of a calendar or the timeline, and reads a damaged remembered state as folded', async () => {
    const m = await started(new Map([['tasks-desktop.filter-open', '["timeline","nonsense",3]']]));
    expect(m.app.filterOpen('timeline')).toBe(true);
    expect(m.app.filterOpen('calendar')).toBe(false);
    const page = show(ViewFilter, m, { view: 'timeline' });
    expect(page.querySelector('[data-testid="timeline-filter-count"]')?.textContent).toBe('3 of 3 tasks shown');
    const broken = make({ token: 't', prefs: new Map([['tasks-desktop.filter-open', '{not json']]) });
    expect(broken.app.filterOpenViews).toEqual([]);
    broken.app.stop();
  });
});
