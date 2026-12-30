// @vitest-environment jsdom
// The private study time in the calendar (capability `time_study`), in a DOM: a layer that is off and not even read until
// the person switches it on, kept per vault; its entries with a colour and a mark of their own and their hours never
// among the work; the filter that shows all further training together; the form with the calendar, the learning path and
// its point; and a move, which leaves an entry in its calendar with its path. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeSum } from '../lib/contract';
import { emptyForm, emptyStudyForm, formOf, type TimeNear, type TimeOrigin } from '../lib/timeEntries';
import CalendarView from './CalendarView.svelte';
import OfficeDouble from './OfficeDouble.svelte';
import TimeEntryDialog from './TimeEntryDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const TIME = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops'];
const CAPS = [...TIME, 'time_study', 'time_path', 'paths', 'path'];
const ETAG = 'sha256:0123456789abcdef';

function entry(calendar: 'TIME' | 'STUDY', n: number, start: string | null, end: string | null, more: Partial<TimeEntryItem> = {}): TimeEntryItem {
  const day = calendar === 'TIME' ? `Zeit/${TODAY}` : `Zeit/STUDY/${TODAY}`;
  return {
    id: `${day}#${n}`,
    day,
    area: 'Zeit',
    date: TODAY,
    all_day: start === null,
    ...(start !== null ? { start, end } : {}),
    minutes: 60,
    type: 'work',
    title: `${calendar} ${n}`,
    tags: [],
    edited: false,
    etag: ETAG,
    ...more,
  } as TimeEntryItem;
}

const WORK = [entry('TIME', 1, '09:00', '10:00'), entry('TIME', 2, '10:00', '11:00', { type: 'training' }), entry('TIME', 3, '11:00', '12:00', { type: 'online_training' })];
const WORK_SUMS: TimeSum[] = [
  { date: TODAY, type: 'work', minutes: 60, days: 0, count: 1 },
  { date: TODAY, type: 'training', minutes: 60, days: 0, count: 1 },
  { date: TODAY, type: 'online_training', minutes: 60, days: 0, count: 1 },
];
const STUDY = [
  entry('STUDY', 1, '18:00', '19:30', { type: 'training', minutes: 90, path: 'pub/os#fork' }),
  entry('STUDY', 2, null, null, { type: 'note', minutes: 0, title: 'Reading day' }),
];
const STUDY_SUMS: TimeSum[] = [{ date: TODAY, type: 'training', minutes: 90, days: 0, count: 1 }];
const WORK_IDS = WORK.map((e) => e.id);
const STUDY_ID = STUDY[0]!.id;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) await settle();
  expect(ok()).toBe(true);
}

async function start(caps: string[], prefs?: Map<string, string>): Promise<Made> {
  const m = make({ token: 't', now: NOW, ...(prefs ? { prefs } : {}) });
  made = m;
  m.hub.capabilities = caps;
  m.hub.timeItems = WORK;
  m.hub.timeSums = WORK_SUMS;
  m.hub.studyItems = STUDY;
  m.hub.studySums = STUDY_SUMS;
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [{ id: 'pub/os', title: 'Operating systems' }, { id: 'pub/shell', title: 'Shell' }], incomplete: [] };
  m.hub.pathDocs.set('pub/os', {
    nodes: [
      { index: 0, depth: 0, label: 'Processes', key: 'proc' },
      { index: 1, depth: 1, label: 'fork', key: 'fork' },
      { index: 2, depth: 1, label: 'without a key' },
    ],
  });
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  return m;
}

function draw(component: typeof CalendarView | typeof TimeEntryDialog, m: Made): HTMLElement {
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OfficeDouble, { target: root, props: { app: m.app, view: component, name: 'calendar', sections: ['month', 'show', 'people'] } });
  return root;
}

function stop(): void {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
}
afterEach(stop);

async function show(caps: string[] = CAPS, prefs?: Map<string, string>): Promise<{ m: Made; root: HTMLElement }> {
  const m = await start(caps, prefs);
  const root = draw(CalendarView, m);
  await settle();
  return { m, root };
}

const press = (el: Element, key: string, mods: KeyboardEventInit = {}): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods }));

async function week(caps: string[] = CAPS, prefs?: Map<string, string>): Promise<{ m: Made; root: HTMLElement }> {
  const shown = await show(caps, prefs);
  press(shown.root.querySelector(`td[data-day="${TODAY}"]`)!, 'w');
  await until(() => shown.root.querySelector('[data-timegrid]') !== null);
  await settle();
  return shown;
}

const box = (root: HTMLElement): HTMLInputElement => root.querySelector<HTMLInputElement>('[data-calendar-study]')!;
const ids = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-time-entry]')].map((e) => e.dataset.timeEntry!).toSorted();
const asked = (m: Made): number => m.hub.timeQueries.filter((q) => q.calendar === 'study').length;
const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops).filter((op) => String(op.op).startsWith('time_'));

async function choose(root: HTMLElement, name: string, value: string): Promise<void> {
  const select = root.querySelector<HTMLSelectElement>(`[${name}]`)!;
  select.value = value;
  expect(select.value).toBe(value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}

describe('the layer of the private study time', () => {
  it('is off until it is switched on: nothing of it is read and the calendar is as it was', async () => {
    const { m, root } = await week();
    expect(box(root).checked).toBe(false);
    expect(asked(m)).toBe(0);
    expect(ids(root)).toEqual(WORK_IDS);
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 3:00 h');
    expect(root.querySelector('[data-time-legend-study]')).toBeNull();
  });

  it('switched on it stands beside the work with its own colour and mark, its hours named apart from it', async () => {
    const { root } = await week();
    box(root).click();
    await settle();
    expect(ids(root)).toEqual([...WORK_IDS, ...STUDY.map((e) => e.id)].toSorted());
    const el = root.querySelector<HTMLElement>(`.entry[data-time-entry="${STUDY_ID}"]`)!;
    expect(el.classList.contains('tc-study')).toBe(true);
    expect(el.classList.contains('tc-work_time')).toBe(false);
    expect(el.textContent).toContain('LZ ');
    expect(el.getAttribute('aria-label')).toMatch(/^Lernzeit · /);
    expect(root.querySelector(`.entry[data-time-entry="${WORK_IDS[1]}"]`)!.classList.contains('tc-work_time')).toBe(true);
    // the work of the day is the same as without the layer
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 3:00 h · Lernzeit: 1:30 h');
    expect(root.querySelector('[data-time-legend-study]')!.textContent).toContain('zählt nicht als Arbeitszeit');
    box(root).click();
    await settle();
    expect(ids(root)).toEqual(WORK_IDS);
  });

  it('does not need the layer of the work time', async () => {
    const { root } = await week();
    box(root).click();
    root.querySelector<HTMLInputElement>('[data-calendar-time]')!.click();
    await settle();
    expect(ids(root)).toEqual(STUDY.map((e) => e.id).toSorted());
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Lernzeit: 1:30 h');
  });

  it('names its hours in the month in a line of their own, with its mark', async () => {
    const { root } = await show();
    expect(root.querySelector('[data-study-sum]')).toBeNull();
    box(root).click();
    await settle();
    expect(root.querySelector(`[data-time-sum="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 3:00 h');
    const line = root.querySelector<HTMLElement>(`[data-study-sum="${TODAY}"]`)!;
    expect(line.textContent!.replace(/\s+/g, ' ').trim()).toBe('LZ Lernzeit: 1:30 h');
    expect(line.classList.contains('tc-study')).toBe(true);
    // the day-long one is a chip that says what it is
    expect(root.querySelector(`[data-time-entry="${STUDY[1]!.id}"]`)!.textContent).toContain('Lernzeit, ');
  });

  it('remembers the switch', async () => {
    const prefs = new Map<string, string>();
    const { root } = await week(CAPS, prefs);
    box(root).click();
    await settle();
    expect([...prefs.entries()].filter(([k]) => k.startsWith('tasks-desktop.calendar-study')).map(([, v]) => v)).toEqual(['on']);
    stop();
    const again = await week(CAPS, prefs);
    expect(box(again.root).checked).toBe(true);
    expect(ids(again.root)).toContain(STUDY_ID);
  });

  it('is not offered by an engine without it, whatever was remembered', async () => {
    const { m, root } = await week(TIME, new Map([['tasks-desktop.calendar-study', 'on']]));
    expect(box(root)).toBeNull();
    expect(root.querySelector('[data-study-new]')).toBeNull();
    expect([...root.querySelectorAll<HTMLOptionElement>('[data-calendar-time-type] option')].map((o) => o.value)).not.toContain('+learning');
    expect(asked(m)).toBe(0);
  });

  it('the filter shows both types of further training and the study time together, and leaves the switch as it was', async () => {
    const { m, root } = await week();
    await choose(root, 'data-calendar-time-type', '+learning');
    expect(ids(root)).toEqual([WORK_IDS[1]!, WORK_IDS[2]!, ...STUDY.map((e) => e.id)].toSorted());
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toBe('Arbeitszeit: 2:00 h · Lernzeit: 1:30 h');
    expect([box(root).checked, box(root).disabled]).toEqual([true, true]);
    await choose(root, 'data-calendar-time-type', '');
    expect([box(root).checked, box(root).disabled]).toEqual([false, false]);
    expect(m.app.studyShown).toBe(false);
    expect(ids(root)).toEqual(WORK_IDS);
  });

  it('the types of its answer are not taken for those of the work time', async () => {
    const { m, root } = await week();
    box(root).click();
    await settle();
    expect(m.app.timeBook.types.find((x) => x.name === 'training')?.counts_as_work).toBe(true);
  });

  it('an entry moved by a day stays study time and keeps its learning path', async () => {
    const { m, root } = await week();
    box(root).click();
    await settle();
    press(root.querySelector(`.entry[data-time-entry="${STUDY_ID}"]`)!, 'ArrowRight', { shiftKey: true });
    await settle();
    const ops = sent(m);
    expect(ops.map((op) => op.op)).toEqual(['time_add', 'time_remove']);
    expect(ops[0]).toMatchObject({ area: 'Zeit', date: '2026-11-21', calendar: 'study', entry: { type: 'training', path: 'pub/os#fork' } });
    expect(ops[1]).toEqual({ op: 'time_remove', id: STUDY_ID, if_match: ETAG });
  });

  it('opens a form of the study time with its button, and an entry of it with its neighbours only', async () => {
    const { m, root } = await week();
    root.querySelector<HTMLButtonElement>('[data-study-new]')!.click();
    expect(m.app.timeDraft?.form).toMatchObject({ study: true, type: 'training' });
    box(root).click();
    await settle();
    root.querySelector<HTMLElement>(`.entry[data-time-entry="${STUDY_ID}"]`)!.click();
    expect(m.app.timeDraft?.form).toMatchObject({ study: true, path: 'pub/os#fork' });
    expect(m.app.timeDraft?.near?.study).toBe(true);
    expect(m.app.timeDraft?.near?.items.map((e) => e.id)).toEqual(STUDY.map((e) => e.id));
    root.querySelector<HTMLElement>(`.entry[data-time-entry="${WORK_IDS[0]}"]`)!.click();
    expect(m.app.timeDraft?.form.study).toBeUndefined();
    expect(m.app.timeDraft?.near?.items.map((e) => e.id)).toEqual(WORK_IDS);
  });
});

describe('the form with the calendar and the learning path', () => {
  async function form(editing: TimeEntryItem | null, caps: string[] = CAPS, more: { study?: boolean; near?: TimeNear; origin?: TimeOrigin } = {}): Promise<{ m: Made; root: HTMLElement }> {
    const m = await start(caps);
    const fresh = more.study ? emptyStudyForm('Zeit', TODAY) : emptyForm('Zeit', TODAY);
    m.app.openTimeEntry(editing ? formOf(editing) : fresh, editing, more.near ?? null, more.origin ?? null);
    const root = draw(TimeEntryDialog, m);
    await settle();
    return { m, root };
  }
  const save = async (root: HTMLElement): Promise<void> => {
    root.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
  };
  const value = (root: HTMLElement, name: string): string => root.querySelector<HTMLSelectElement>(`[${name}]`)!.value;
  const options = (root: HTMLElement, name: string): string[] => [...root.querySelectorAll<HTMLOptionElement>(`[${name}] option`)].map((o) => o.value);

  it('enters study time on a point of a path; the layer goes on so that it is seen', async () => {
    const { m, root } = await form(null);
    expect(value(root, 'data-time-calendar')).toBe('work');
    expect(root.querySelector('[data-time-point]')).toBeNull();
    await choose(root, 'data-time-calendar', 'study');
    expect(value(root, 'data-time-type')).toBe('training');
    expect(root.querySelector('[data-time-study-note]')!.textContent).toContain('nicht als Arbeitszeit');
    expect(options(root, 'data-time-path')).toEqual(['', 'pub/os', 'pub/shell']);
    await choose(root, 'data-time-path', 'pub/os');
    // a point without a key cannot be named
    expect(options(root, 'data-time-point')).toEqual(['', 'proc', 'fork']);
    await choose(root, 'data-time-point', 'fork');
    expect(m.app.studyShown).toBe(false);
    await save(root);
    expect(sent(m)).toEqual([
      { op: 'time_add', area: 'Zeit', date: TODAY, calendar: 'study', entry: expect.objectContaining({ type: 'training', path: 'pub/os#fork', start: '09:00', end: '10:00' }) },
    ]);
    expect(m.app.studyShown).toBe(true);
  });

  it('the type the switch replaced comes back with the calendar, a type the person chose stays', async () => {
    // a new entry: work -> study -> work leaves "work"
    const fresh = await form(null);
    await choose(fresh.root, 'data-time-calendar', 'study');
    expect(value(fresh.root, 'data-time-type')).toBe('training');
    await choose(fresh.root, 'data-time-calendar', 'work');
    expect(value(fresh.root, 'data-time-type')).toBe('work');
    // a type chosen in the study time stays, also the very one the switch had set
    await choose(fresh.root, 'data-time-calendar', 'study');
    await choose(fresh.root, 'data-time-type', 'training');
    await choose(fresh.root, 'data-time-calendar', 'work');
    expect(value(fresh.root, 'data-time-type')).toBe('training');
    // an entry that exists, of the work time
    const item = { ...WORK[0]!, type: 'work' } as TimeEntryItem;
    const old = await form(item);
    await choose(old.root, 'data-time-calendar', 'study');
    expect(value(old.root, 'data-time-type')).toBe('training');
    await choose(old.root, 'data-time-calendar', 'work');
    expect(value(old.root, 'data-time-type')).toBe('work');
    await choose(old.root, 'data-time-calendar', 'study');
    await choose(old.root, 'data-time-type', 'training');
    await choose(old.root, 'data-time-calendar', 'work');
    expect(value(old.root, 'data-time-type')).toBe('training');
  });

  it('work time is written as before, without a calendar, and leaves the layer off', async () => {
    const { m, root } = await form(null);
    await save(root);
    const ops = sent(m);
    expect(ops).toHaveLength(1);
    expect(ops[0]).not.toHaveProperty('calendar');
    expect(ops[0]).not.toHaveProperty('entry.path');
    expect(m.app.studyShown).toBe(false);
  });

  it('a path taken away is a patch with null, another path drops the point', async () => {
    const { m, root } = await form(STUDY[0]!);
    expect([value(root, 'data-time-calendar'), value(root, 'data-time-path'), value(root, 'data-time-point')]).toEqual(['study', 'pub/os', 'fork']);
    await choose(root, 'data-time-path', 'pub/shell');
    expect([value(root, 'data-time-path'), root.querySelector('[data-time-point]')]).toEqual(['pub/shell', null]);
    await choose(root, 'data-time-path', '');
    await save(root);
    expect(sent(m)).toEqual([{ op: 'time_set', id: STUDY_ID, patch: { path: null }, if_match: ETAG }]);
  });

  it('the other calendar is another file: added there, taken from its own, in one write', async () => {
    const { m, root } = await form(WORK[1]!);
    await choose(root, 'data-time-calendar', 'study');
    await save(root);
    const ops = sent(m);
    expect(ops[0]).toMatchObject({ op: 'time_add', area: 'Zeit', date: TODAY, calendar: 'study', entry: { type: 'training', title: 'TIME 2' } });
    expect(ops[1]).toEqual({ op: 'time_remove', id: WORK_IDS[1], if_match: ETAG });
  });

  it('a path that is no longer listed stays as it is written', async () => {
    const { m, root } = await form({ ...STUDY[0]!, path: 'pub/gone#p1' } as TimeEntryItem);
    expect([value(root, 'data-time-path'), value(root, 'data-time-point')]).toEqual(['pub/gone', 'p1']);
    await save(root);
    expect(sent(m)).toEqual([]);
  });

  it('joins the neighbours of its own calendar and asks for them when it is changed', async () => {
    const { m, root } = await form(null, CAPS, { near: { days: [TODAY], items: WORK } });
    expect(m.hub.timeQueries).toHaveLength(0);
    await choose(root, 'data-time-calendar', 'study');
    expect(m.hub.timeQueries).toEqual([{ since: TODAY, until: TODAY, calendar: 'study' }]);
    root.querySelector<HTMLButtonElement>('[data-time-end-next]')!.click();
    await settle();
    expect(root.querySelector<HTMLInputElement>('[data-time-end]')!.value).toBe('17:59');
  });

  it('offers neither to an engine without them, and no calendar for an event taken over', async () => {
    const plain = await form(null, TIME);
    expect(plain.root.querySelector('[data-time-calendar]')).toBeNull();
    expect(plain.root.querySelector('[data-time-path]')).toBeNull();
    expect(plain.m.hub.pathCalls).toEqual([]);
    stop();
    const taken = await form(null, CAPS, { origin: { source: 'cal', key: 'k', date: TODAY } as TimeOrigin });
    expect(taken.root.querySelector('[data-time-calendar]')).toBeNull();
    expect(taken.root.querySelector('[data-time-path]')).not.toBeNull();
  });
});

describe('a day file changed outside the hub (`event: time`)', () => {
  it('reads the work time and the study time of the days again', async () => {
    const { m } = await show();
    m.app.setStudyShown(true);
    await settle();
    const asked = m.hub.timeQueries.length;
    (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'time', data: '{"seq":1}' });
    await settle();
    expect(m.hub.timeQueries.slice(asked).map((q) => q.calendar ?? 'work').toSorted()).toEqual(['study', 'work']);
  });
});
