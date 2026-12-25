// @vitest-environment jsdom
// The milestones on the days of the timeline and the calendar: a row of their own in the timeline and a mark in the
// cell of a day, each on the target day and on the day it was reached, with the state as a shape and in words (not by
// colour alone); the filter of the areas keeps them like the tasks; a mark opens the milestone; an engine without the
// capability shows none.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { addDays } from '../lib/calendar';
import { task } from '../lib/fixtures';
import CalendarView from './CalendarView.svelte';
import TimelineView from './TimelineView.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

const entry = (id: string, rest: Record<string, unknown> = {}) => ({
  id,
  area: id.split('/')[0],
  slug: id.split('/')[1],
  title: id,
  status: 'doing',
  close: 'auto',
  includes: [],
  progress: { members: 2, members_done: 1, done: 1, total: 3 },
  complete: false,
  overdue: false,
  summary: '',
  file: `${id}.md`,
  valid: true,
  problems: [],
  ...rest,
});

type View = typeof TimelineView | typeof CalendarView;

async function show(view: View, items: (today: string) => unknown[], capable = true): Promise<{ m: Made; root: HTMLElement; today: string }> {
  const m = make({ token: 't', now: Date.now() });
  made = m;
  const today = m.app.today;
  if (capable) m.hub.capabilities = [...(m.hub.capabilities ?? []), 'milestones', 'milestone'];
  m.hub.milestoneItems = items(today);
  m.hub.doc = snapshot([
    task('pub/first', { title: 'First', start: addDays(today, -3), due: addDays(today, 6), etag: 'e1' }),
    task('other/second', { title: 'Second', start: today, due: addDays(today, 2), etag: 'e1' }),
  ]);
  await m.app.start(null);
  m.app.setLang('en');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(view as typeof TimelineView, { target: root, props: { app: m.app } });
  await settle();
  return { m, root, today };
}

const marks = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('[data-milestone-mark]')];
const said = (el: HTMLElement) => `${el.dataset['kind']} ${el.dataset['state']} ${el.querySelector('.sign')!.textContent}`;

const some = (today: string) => [
  entry('pub/release', { title: 'Release', due: addDays(today, 2) }),
  entry('pub/late', { title: 'Late', due: addDays(today, -1), overdue: true }),
  entry('pub/done', { title: 'Done', status: 'done', due: addDays(today, 1), reached: addDays(today, 3) }),
  entry('other/theirs', { title: 'Theirs', status: 'planning', due: addDays(today, 4) }),
  entry('pub/undated', { title: 'Undated' }),
];

describe('the row of the milestones in the timeline', () => {
  it('has each on its target day and on the day it was reached, with a shape and words for the state', async () => {
    const { m, root } = await show(TimelineView, some);
    // the widest days: every mark has room of its own
    m.app.setTimelinePrefs({ ...m.app.timelinePrefs, zoom: 'week' });
    await settle();
    const row = root.querySelector<HTMLElement>('[data-timeline-milestones]')!;
    expect(row.querySelector('.label')!.textContent).toContain('Milestones');
    expect(row.querySelector('.label')!.textContent).toContain('(5)');
    expect(marks(row).map((el) => `${el.dataset['milestoneMark']} ${said(el)}`)).toEqual([
      'pub/late due overdue ◇!',
      'pub/done due reached ◇',
      'pub/release due open ◇',
      'pub/done reached reached ◆',
      'other/theirs due planning ◌',
    ]);
    // the state is in the name a screen reader gets, the shape itself is hidden from it
    const late = marks(row)[0]!;
    expect(late.getAttribute('aria-label')).toMatch(/^Milestone Late: overdue, due on /);
    expect(late.querySelector('.sign')!.getAttribute('aria-hidden')).toBe('true');
    expect(marks(row)[3]!.getAttribute('aria-label')).toMatch(/^Milestone Done: reached on /);
    expect(marks(row)[1]!.getAttribute('aria-label')).toMatch(/^Milestone Done: target day .*, reached on /);
    // the diamonds of the meetings are another thing
    expect(row.querySelector('.diamond')).toBeNull();
  });

  it('keeps the milestones of the areas of the filter, like the tasks', async () => {
    const { m, root } = await show(TimelineView, some);
    // one area is asked of the engine (the hub of the tests answers with all of them)
    m.app.filter = { ...m.app.filter, areas: ['other'] };
    await settle();
    expect(m.hub.milestonesQueries.at(-1)).toEqual({ area: 'other' });
    // several are the page's choice among all
    m.app.filter = { ...m.app.filter, areas: ['other', 'third'] };
    await settle();
    expect(m.hub.milestonesQueries.at(-1)).toEqual({});
    expect(marks(root).map((el) => el.dataset['milestoneMark'])).toEqual(['other/theirs']);
  });

  it('opens the milestone', async () => {
    const { m, root, today } = await show(TimelineView, some);
    m.hub.milestoneDocs.set('pub/release', { milestone: some(today)[0], body: '', members: [], history: [], overlaps: [] });
    m.app.setTimelinePrefs({ ...m.app.timelinePrefs, zoom: 'week' });
    await settle();
    marks(root).find((el) => el.dataset['milestoneMark'] === 'pub/release')!.click();
    await settle();
    expect(m.hub.milestoneCalls).toEqual(['pub/release']);
    expect(root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!.querySelector('h2')!.textContent).toBe('Release');
  });

  it('puts marks that would lie on each other together, and the one of them opens the list', async () => {
    const { m, root, today } = await show(TimelineView, (day) => [entry('pub/a', { title: 'Alpha', due: addDays(day, 1) }), entry('pub/b', { title: 'Beta', due: addDays(day, 1) }), entry('pub/c', { title: 'Gamma', due: addDays(day, 5) })]);
    const several = [...root.querySelectorAll<HTMLElement>('[data-milestone-several]')];
    expect(several.map((el) => el.dataset['milestoneSeveral'])).toEqual(['2']);
    expect(several[0]!.getAttribute('aria-label')).toMatch(/^2 milestones on /);
    expect(several[0]!.textContent!.trim()).toBe('◇ 2×');
    several[0]!.click();
    await settle();
    const list = root.querySelector<HTMLDialogElement>('[data-milestone-list]')!;
    expect(list.open).toBe(true);
    expect(marks(list).map((el) => el.getAttribute('aria-label')!.replace(/ due on .*/, ''))).toEqual(['Milestone Alpha: open,', 'Milestone Beta: open,']);
    m.hub.milestoneDocs.set('pub/b', { milestone: entry('pub/b', { title: 'Beta', due: today }), body: '', members: [], history: [], overlaps: [] });
    marks(list)[1]!.click();
    await settle();
    expect(list.open).toBe(false);
    expect(root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!.querySelector('h2')!.textContent).toBe('Beta');
  });

  it('says how many of the marks put together are overdue, in the sign and in words', async () => {
    const { root } = await show(TimelineView, (day) => [entry('pub/a', { status: 'planning', due: addDays(day, -1) }), entry('pub/b', { overdue: true, due: addDays(day, -1) })]);
    const several = root.querySelector<HTMLElement>('[data-milestone-several]')!;
    expect(several.textContent!.trim()).toBe('◇! 2×');
    expect(several.getAttribute('aria-label')).toMatch(/^2 milestones on .*, 1 overdue$/);
  });

  it('has no row without milestones, and none with an engine that does not know them', async () => {
    const none = await show(TimelineView, () => []);
    expect(none.root.querySelector('[data-timeline-milestones]')).toBeNull();
    expect(none.root.querySelector('[data-timeline]') ?? none.root.querySelector('.scroll')).not.toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    none.m.app.stop();
    const old = await show(TimelineView, some, false);
    expect(old.root.querySelector('[data-timeline-milestones]')).toBeNull();
    expect(old.m.hub.milestonesQueries).toEqual([]);
  });
});

describe('the milestones in the calendar', () => {
  it('stand in the cell of their day, with the title, the shape and the state in words', async () => {
    const { root, today } = await show(CalendarView, (day) => [entry('pub/release', { title: 'Release', due: day }), entry('pub/late', { title: 'Late', due: day, overdue: true })]);
    const cell = root.querySelector<HTMLElement>(`td[data-day="${today}"]`)!;
    expect(marks(cell).map((el) => `${el.textContent!.trim()} | ${el.getAttribute('aria-label')!.replace(/ due on .*/, '')}`)).toEqual(['◇!Late | Milestone Late: overdue,', '◇Release | Milestone Release: open,']);
    expect(marks(root)).toHaveLength(2);
  });

  it('follow the filter of the areas and open the milestone', async () => {
    const both = (day: string) => [entry('pub/release', { title: 'Release', due: day }), entry('other/theirs', { title: 'Theirs', due: day })];
    const { m, root, today } = await show(CalendarView, both);
    expect(marks(root).map((el) => el.dataset['milestoneMark'])).toEqual(['pub/release', 'other/theirs']);
    m.app.filter = { ...m.app.filter, areas: ['pub', 'third'] };
    await settle();
    expect(marks(root).map((el) => el.dataset['milestoneMark'])).toEqual(['pub/release']);
    m.hub.milestoneDocs.set('pub/release', { milestone: both(today)[0], body: '', members: [], history: [], overlaps: [] });
    marks(root)[0]!.click();
    await settle();
    expect(root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!.querySelector('h2')!.textContent).toBe('Release');
  });
});
