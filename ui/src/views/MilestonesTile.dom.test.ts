// @vitest-environment jsdom
// The tile "Milestones" of the statistics and the dialog of one milestone: what the engine says of each is shown, the
// state in a word and a mark of its own and not by colour alone, in the order they are read in; an engine without the
// capability has no tile; a milestone opens its members, and a member that is a fault is said as one.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError } from '../lib/api';
import { make } from '../lib/appDouble';
import MilestonesTile from './MilestonesTile.svelte';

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
  for (let i = 0; i < 4; i += 1) {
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

async function show(items: unknown[], prepare: (m: Made) => void = () => undefined): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'milestones', 'milestone'];
  m.hub.milestoneItems = items;
  prepare(m);
  await m.app.start(null);
  m.app.setLang('en');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(MilestonesTile, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const rows = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-milestone]')];

describe('the tile of the milestones', () => {
  it('shows each milestone with its state as a word and a mark of its own, overdue first and reached last', async () => {
    const { root } = await show([
      entry('a/reached', { title: 'Reached one', status: 'done', reached: '2026-11-30', complete: true, progress: { members: 1, members_done: 1, done: 4, total: 4 } }),
      entry('a/open', { title: 'Open one', due: '2027-02-01' }),
      entry('a/late', { title: 'Late one', due: '2026-10-01', overdue: true }),
      entry('a/parked', { title: 'Parked one', status: 'parked' }),
    ]);
    expect(rows(root).map((li) => li.dataset['milestone'])).toEqual(['a/late', 'a/open', 'a/parked', 'a/reached']);
    expect(rows(root).map((li) => li.dataset['state'])).toEqual(['overdue', 'open', 'parked', 'reached']);
    const whens = rows(root).map((li) => li.querySelector('[data-milestone-when]')!.textContent!.trim());
    expect(whens).toEqual(['overdue, due on 2026-10-01', 'open, due on 2027-02-01', 'parked, no day set', 'reached on 2026-11-30']);
    // not by colour alone: the marks differ from state to state, and they are not what a screen reader is told
    const marks = rows(root).map((li) => li.querySelector('.mark')!);
    expect(new Set(marks.map((mark) => mark.textContent)).size).toBe(4);
    expect(marks.every((mark) => mark.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(root.querySelector('h3')!.textContent).toContain('3 open, 1 reached');
  });

  it('says the progress the engine counted, as a number and as a named bar', async () => {
    const { root } = await show([entry('a/m', { title: 'First release', progress: { members: 3, members_done: 1, done: 2, total: 3 } })]);
    const bar = root.querySelector('progress')!;
    expect(bar.getAttribute('value')).toBe('66');
    expect(bar.getAttribute('aria-label')).toBe('First release: 66 % done');
    expect(root.querySelector('[data-milestone-progress]')!.textContent).toBe('2 of 3 done');
  });

  it('is not there for an engine without milestones, and asks nothing of it', async () => {
    const { m, root } = await show([entry('a/m')], (made) => {
      made.hub.capabilities = (made.hub.capabilities ?? []).filter((c) => c !== 'milestones');
    });
    expect(root.querySelector('[data-milestones]')).toBeNull();
    expect(m.hub.milestonesQueries).toEqual([]);
  });

  it('says so when a vault has none, and says a failure with a way to ask again', async () => {
    const none = await show([]);
    expect(none.root.querySelector('[data-milestones-empty]')!.textContent).toBe('No milestones here yet.');
    if (mounted) void unmount(mounted);
    mounted = undefined;
    none.m.app.stop();
    document.body.replaceChildren();

    const { m, root } = await show([entry('a/m')], (made) => {
      made.hub.milestonesError = new ApiError(500, 'engine', 'no answer');
    });
    expect(root.querySelector('[role="alert"]')!.textContent).toContain('could not be read');
    expect(rows(root)).toEqual([]);
    m.hub.milestonesError = null;
    root.querySelector<HTMLElement>('[role="alert"] button')!.click();
    await settle();
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(rows(root).map((li) => li.dataset['milestone'])).toEqual(['a/m']);
  });

  it('keeps the milestones of the areas the filter names when it names several', async () => {
    const { m, root } = await show([entry('alpha/m1'), entry('beta/m2'), entry('gamma/m3')]);
    m.app.filter = { ...m.app.filter, areas: ['alpha', 'gamma'] };
    await settle();
    expect(rows(root).map((li) => li.dataset['milestone'])).toEqual(['alpha/m1', 'gamma/m3']);
  });
});

describe('the dialog of one milestone', () => {
  const doc = {
    kind: 'tasks.milestone',
    schema: 1,
    milestone: entry('a/m', { title: 'First release', due: '2027-02-01', summary: 'What ships first.', progress: { members: 3, members_done: 1, done: 3, total: 6 } }),
    body: '',
    body_truncated: false,
    members: [
      { id: 'a/t1', kind: 'task', state: 'done', title: 'Write it', done: 1, total: 1 },
      { id: 'a/p1', kind: 'plan', state: 'open', title: 'The plan', done: 2, total: 4 },
      { id: 'a/gone', kind: 'unknown', done: 0, total: 0 },
    ],
    history: ['2026-11-21 reached', '2026-11-22 opened again: a/p1 is open'],
    overlaps: [{ id: 'a/t1', via: 'a/p1' }],
  };

  it('opens from the tile and names the members, what each counts, a fault as a fault, and the history', async () => {
    const { m, root } = await show([doc.milestone], (made) => made.hub.milestoneDocs.set('a/m', doc));
    const dialog = root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!;
    expect(dialog.hasAttribute('open')).toBe(false);
    rows(root)[0]!.querySelector<HTMLElement>('button')!.click();
    await settle();
    expect(m.hub.milestoneCalls).toEqual(['a/m']);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.querySelector('h2')!.textContent).toBe('First release');
    expect(dialog.querySelector('[data-milestone-state]')!.textContent).toContain('open');
    const members = [...dialog.querySelectorAll<HTMLElement>('[data-member]')];
    expect(members.map((li) => li.dataset['memberState'])).toEqual(['done', 'open', 'fault']);
    expect(members[0]!.textContent).toContain('already part of a/p1');
    expect(members[1]!.textContent).toContain('2 of 4 done');
    expect(members[2]!.textContent).toContain('Not found');
    expect(members[2]!.textContent).toContain('does not count');
    // a plan has a page to go to; a finished task and a fault are text
    expect(members.map((li) => li.querySelector('button') !== null)).toEqual([false, true, false]);
    expect([...dialog.querySelectorAll('.history li')].map((li) => li.textContent)).toEqual(doc.history);

    dialog.querySelector<HTMLElement>('[data-milestone-close]')!.click();
    await settle();
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('shows a member the file names twice twice, and does not break on it', async () => {
    // a file written by hand may name a member twice: the engine passes `includes` on as it stands
    const twice = { ...doc, members: [doc.members[0], doc.members[1], doc.members[0]] };
    const { root } = await show([doc.milestone], (made) => made.hub.milestoneDocs.set('a/m', twice));
    rows(root)[0]!.querySelector<HTMLElement>('button')!.click();
    await settle();
    const dialog = root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!;
    expect([...dialog.querySelectorAll<HTMLElement>('[data-member]')].map((li) => li.dataset['member'])).toEqual(['a/t1', 'a/p1', 'a/t1']);
    expect(dialog.querySelector('h2')!.textContent).toBe('First release');
  });

  it('leads to the page of a member and closes', async () => {
    const { m, root } = await show([doc.milestone], (made) => made.hub.milestoneDocs.set('a/m', doc));
    rows(root)[0]!.querySelector<HTMLElement>('button')!.click();
    await settle();
    const dialog = root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!;
    dialog.querySelector<HTMLElement>('[data-member="a/p1"] button')!.click();
    await settle();
    expect(m.app.view).toBe('plan');
    expect(m.app.planChoice).toBe('a/p1');
    expect(dialog.hasAttribute('open')).toBe(false);
  });

  it('says so when the milestone cannot be read', async () => {
    const { root } = await show([doc.milestone]);
    rows(root)[0]!.querySelector<HTMLElement>('button')!.click();
    await settle();
    const dialog = root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!;
    expect(dialog.querySelector('[role="alert"]')!.textContent).toBe('This milestone could not be read.');
  });
});
