// @vitest-environment jsdom
// The view Worktime in a DOM: the hours of work per day as the engine sums them (`time_stats`), the absences marked,
// the window asked for each span, the keys over the days, the table, the plan of a day (the hour grid of one day, where
// a click makes a quarter hour and a drag the quarter hours it covers, in the form of the entry), and nothing of it
// without the capability. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeStatsPeriod } from '../lib/contract';
import WorktimeView from './WorktimeView.svelte';

type Made = ReturnType<typeof make>;

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['time_entries', 'time_ops', 'time_stats'];

const DAYS: Array<[string, Partial<TimeStatsPeriod>]> = [
  ['2026-11-19', { work: 480, by_type: [{ type: 'work', minutes: 480, days: 0, count: 3 }] }],
  [TODAY, { work: 135, by_type: [{ type: 'work', minutes: 135, days: 0, count: 2 }, { type: 'break', minutes: 30, days: 0, count: 1 }] }],
  ['2026-11-23', { work: 0, by_type: [{ type: 'absence', reason: 'vacation', minutes: 0, days: 1, count: 1 }], all_day: [{ id: 'Zeit/2026-11-23#1', area: 'Zeit', type: 'absence', reason: 'vacation', title: '' }] }],
];

const ITEM: TimeEntryItem = {
  id: `Zeit/${TODAY}#1`,
  day: `Zeit/${TODAY}`,
  area: 'Zeit',
  date: TODAY,
  all_day: false,
  start: '09:00',
  end: '10:15',
  minutes: 75,
  type: 'work',
  title: 'Case 1',
  tags: [],
  edited: false,
  etag: 'sha256:0123456789abcdef',
} as TimeEntryItem;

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
  for (let i = 0; i < 200 && !ok(); i += 1) await settle();
  expect(ok()).toBe(true);
}

async function show(caps: string[] = CAPS, prefs = new Map<string, string>(), now = NOW, items: TimeEntryItem[] = [ITEM], open = false): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now, prefs });
  made = m;
  m.hub.capabilities = caps;
  m.hub.statsDays = new Map(DAYS);
  m.hub.statsRest = { totals: [{ type: 'work', minutes: 615, days: 0, count: 5 }, { type: 'absence', reason: 'vacation', minutes: 0, days: 1, count: 1 }], ...(open ? { open: true as const } : {}) };
  m.hub.timeItems = items;
  m.hub.timeSums = [{ date: TODAY, type: 'work', minutes: 75, days: 0, count: 1 }];
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(WorktimeView, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const press = (el: Element, key: string): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const cell = (root: HTMLElement, day: string): HTMLElement => root.querySelector<HTMLElement>(`td[data-day="${day}"]`)!;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('Worktime: the month', () => {
  it('asks the engine for the month and shows its hours of work per day, the absence marked', async () => {
    const { m, root } = await show();
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    expect(cell(root, TODAY).querySelector('.hours')?.textContent).toBe('2:15');
    expect(cell(root, TODAY).getAttribute('aria-label')).toContain('2:15 h Arbeit');
    // the most work of the month is the darkest, a day without none
    expect(cell(root, '2026-11-19').classList.contains('level-4')).toBe(true);
    expect(cell(root, TODAY).classList.contains('level-2')).toBe(true);
    expect(cell(root, '2026-11-21').classList.contains('level-0')).toBe(true);
    const away = cell(root, '2026-11-23');
    expect(away.classList.contains('away')).toBe(true);
    expect(away.getAttribute('aria-label')).toContain('Urlaub');
    expect(away.getAttribute('aria-label')).toContain('keine Arbeit');
    expect(root.querySelector('[data-worktime-status]')?.textContent).toContain('Arbeit: 10:15 h');
    expect(root.querySelector('[data-worktime-absent]')?.textContent).toBe('· Tage abwesend: 1');
  });

  it('steps the month and asks again; the span week and year ask their windows, kept for the next visit', async () => {
    const prefs = new Map<string, string>();
    const { m, root } = await show(CAPS, prefs);
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-12-01', until: '2026-12-31' });
    const span = root.querySelector<HTMLSelectElement>('[data-worktime-span]')!;
    span.value = 'week';
    span.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-30', until: '2026-12-06' });
    span.value = 'year';
    span.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-01-01', until: '2026-12-31' });
    expect(root.querySelectorAll('[data-worktime-year] table.heat')).toHaveLength(12);
    expect(prefs.get('tasks-desktop.worktime')).toBe('year');
  });

  it('opens the year when it was left on the year', async () => {
    const { m, root } = await show(CAPS, new Map([['tasks-desktop.worktime', 'year']]));
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-01-01', until: '2026-12-31' });
    expect(root.querySelector('[data-worktime-year]')).not.toBeNull();
    expect(cell(root, '2026-11-19').classList.contains('level-4')).toBe(true);
  });

  it('counts the days with an absence once each, timed ones too, and a day file with bad lines once', async () => {
    const m = make({ token: 't', now: NOW });
    made = m;
    m.hub.capabilities = CAPS;
    m.hub.statsDays = new Map<string, Partial<TimeStatsPeriod>>([
      ['2026-11-23', { by_type: [{ type: 'absence', reason: 'vacation', minutes: 0, days: 1, count: 1 }, { type: 'absence', reason: 'holiday', minutes: 0, days: 1, count: 1 }], all_day: [{ id: 'Zeit/2026-11-23#1', area: 'Zeit', type: 'absence', reason: 'vacation', title: '' }, { id: 'Zeit/2026-11-23#2', area: 'Zeit', type: 'absence', reason: 'holiday', title: '' }] }],
      ['2026-11-24', { by_type: [{ type: 'absence', reason: 'sick', minutes: 240, days: 0, count: 1 }] }],
    ]);
    m.hub.statsRest = {
      // the same vacation in two areas: two day-long entries on one day
      totals: [{ type: 'absence', reason: 'vacation', minutes: 0, days: 2, count: 2 }, { type: 'absence', reason: 'holiday', minutes: 0, days: 1, count: 1 }, { type: 'absence', reason: 'sick', minutes: 240, days: 0, count: 1 }],
      problems: [
        { id: 'Zeit/2026-11-02', message: 'line 3' },
        { id: 'Zeit/2026-11-02', message: 'line 4' },
        { id: 'Zeit/2026-11-05', message: 'line 1' },
      ],
    } as never;
    m.hub.doc = snapshot([]);
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(WorktimeView, { target: root, props: { app: m.app } });
    await settle();
    expect(root.querySelector('[data-worktime-absent]')?.textContent).toBe('· Tage abwesend: 2');
    expect(root.querySelector('[data-worktime-problems]')?.textContent).toContain('2 Tagesdateien');
  });

  it('shows no figures of the month before while the next one is on its way', async () => {
    const { m, root } = await show();
    expect(root.querySelector('[data-worktime-status]')?.textContent).toContain('10:15');
    let release = (): void => undefined;
    m.hub.holdStats = new Promise<void>((r) => (release = r));
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    expect(root.querySelector('[data-worktime-heading]')?.textContent).toContain('Dezember');
    expect(root.querySelector('[data-worktime-status]')?.textContent).not.toContain('10:15');
    expect(root.querySelectorAll('[data-worktime-row]')).toHaveLength(0);
    m.hub.holdStats = null;
    release();
    await until(() => root.querySelectorAll('[data-worktime-row]').length === 31);
  });

  it('holds Home and End inside the period, and an arrow beyond it steps to the next period', async () => {
    const { m, root } = await show();
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    // December 2026 begins on a Tuesday: Home on the 3rd is the 1st, not a Monday of November
    cell(root, '2026-12-03').focus();
    press(cell(root, '2026-12-03'), 'Home');
    await settle();
    expect(document.activeElement).toBe(cell(root, '2026-12-01'));
    press(cell(root, '2026-12-01'), 'ArrowLeft');
    await until(() => document.activeElement === cell(root, '2026-11-30'));
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
  });

  it('closes the plan of a day when the period steps on', async () => {
    const { root } = await show();
    cell(root, TODAY).click();
    await until(() => root.querySelector('[data-worktime-plan]') !== null);
    [...root.querySelectorAll<HTMLButtonElement>('.nav button')].at(-1)!.click();
    await settle();
    expect(root.querySelector('[data-worktime-plan]')).toBeNull();
  });

  it('holds the same figures as a table', async () => {
    const { root } = await show();
    const row = root.querySelector(`[data-worktime-row="${TODAY}"]`)!;
    expect(row.querySelectorAll('td')[0]?.textContent).toBe('2:15');
    expect(row.querySelectorAll('td')[1]?.textContent).toContain('0:30');
    expect(root.querySelector('[data-worktime-row="2026-11-23"] td:last-child')?.textContent).toContain('Urlaub');
  });

  it('walks the days with the arrow keys and opens the plan of a day with Enter', async () => {
    const { root } = await show();
    const today = cell(root, TODAY);
    expect(today.tabIndex).toBe(0);
    press(today, 'ArrowLeft');
    await settle();
    expect(document.activeElement).toBe(cell(root, '2026-11-19'));
    expect(cell(root, '2026-11-19').tabIndex).toBe(0);
    press(cell(root, '2026-11-19'), 'ArrowDown');
    await settle();
    expect(document.activeElement).toBe(cell(root, '2026-11-26'));
    press(cell(root, '2026-11-26'), 'Enter');
    await until(() => root.querySelector('[data-worktime-plan="2026-11-26"] [data-timegrid="day"]') !== null);
  });
});

describe('Worktime: the plan of a day', () => {
  async function plan(caps?: string[]): Promise<{ m: Made; root: HTMLElement; col: HTMLElement }> {
    const shown = await show(caps);
    cell(shown.root, TODAY).click();
    await until(() => shown.root.querySelector(`[data-worktime-plan="${TODAY}"] [data-col="${TODAY}"]`) !== null);
    await until(() => shown.root.querySelector(`[data-time-entry="Zeit/${TODAY}#1"]`) !== null);
    return { ...shown, col: shown.root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)! };
  }
  /** A pointer at a minute of the day (the column starts at 0 in jsdom; 24 px a half hour). */
  const at = (minutes: number): number => (minutes * 24) / 30;
  function pointer(col: HTMLElement, kind: string, minutes: number): void {
    col.dispatchEvent(new MouseEvent(kind, { bubbles: true, button: 0, clientY: at(minutes) }));
  }

  it('shows the entries of the day and its sums by type', async () => {
    const { m, root } = await plan();
    expect(m.hub.timeQueries.at(-1)).toEqual({ since: TODAY, until: TODAY });
    expect(root.querySelector(`[data-time-sums="${TODAY}"]`)?.textContent).toContain('1:15');
  });

  it('makes the quarter hour a click falls in', async () => {
    const { m, col } = await plan();
    pointer(col, 'pointerdown', 14 * 60 + 20);
    pointer(col, 'pointerup', 14 * 60 + 20);
    expect(m.app.timeDraft?.entry).toBeNull();
    expect(m.app.timeDraft?.form).toMatchObject({ date: TODAY, start: '14:15', end: '14:30', type: 'work', allDay: false });
  });

  it('a new entry runs: open by its button and by a click at a time gone by, not later on or where a drag drew the end', async () => {
    const { m, root, col } = await plan([...CAPS, 'time_open_entries']);
    const now = Math.floor(new Date(NOW).getHours() * 60 + new Date(NOW).getMinutes());
    const press = (from: number, to: number): boolean => {
      for (const [kind, minutes] of [['pointerdown', from], ['pointermove', to], ['pointerup', to]] as const) pointer(col, kind, minutes);
      const open = m.app.timeDraft?.form.open === true;
      m.app.closeTimeEntry();
      return open;
    };
    expect([press(now - 60, now - 60), press(now + 60, now + 60), press(now - 180, now - 60)]).toEqual([true, false, false]);
    root.querySelector<HTMLButtonElement>('[data-worktime-new]')!.click();
    expect(m.app.timeDraft?.form).toMatchObject({ date: TODAY, open: true });
  });

  it('makes the quarter hours a drag covers, upwards too', async () => {
    const { m, col } = await plan();
    pointer(col, 'pointerdown', 16 * 60 + 50);
    pointer(col, 'pointermove', 15 * 60 + 5);
    pointer(col, 'pointerup', 15 * 60 + 5);
    expect(m.app.timeDraft?.form).toMatchObject({ date: TODAY, start: '15:00', end: '17:00' });
  });

  it('ends a drag to the end of the day at 00:00 of the field', async () => {
    const { m, col } = await plan();
    pointer(col, 'pointerdown', 23 * 60);
    pointer(col, 'pointermove', 24 * 60 + 30);
    pointer(col, 'pointerup', 24 * 60 + 30);
    expect(m.app.timeDraft?.form).toMatchObject({ start: '23:00', end: '00:00' });
  });

  it('makes nothing of a move sideways only', async () => {
    const { m, col } = await plan();
    col.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientX: 10, clientY: at(14 * 60) }));
    col.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientX: 90, clientY: at(14 * 60) }));
    expect(m.app.timeDraft).toBeNull();
  });

  it('opens an entry on a click on it, and closes the plan', async () => {
    const { m, root } = await plan();
    root.querySelector<HTMLElement>(`.entry[data-time-entry="Zeit/${TODAY}#1"]`)!.click();
    expect(m.app.timeDraft?.entry?.id).toBe(`Zeit/${TODAY}#1`);
    root.querySelector<HTMLButtonElement>('[data-worktime-plan-close]')!.click();
    await settle();
    expect(root.querySelector('[data-worktime-plan]')).toBeNull();
  });

  it('offers a new entry for the chosen day', async () => {
    const { m, root } = await plan();
    root.querySelector<HTMLButtonElement>('[data-worktime-new]')!.click();
    expect(m.app.timeDraft?.entry).toBeNull();
    expect(m.app.timeDraft?.form.date).toBe(TODAY);
  });
});

describe('Worktime: the plan steps through the days', () => {
  const planDay = (root: HTMLElement): string | null => root.querySelector('[data-worktime-plan]')?.getAttribute('data-worktime-plan') ?? null;
  const chosenDay = (root: HTMLElement): string | undefined => root.querySelector<HTMLElement>('td.chosen')?.dataset.day;
  const heading = (root: HTMLElement): string => root.querySelector('[data-worktime-heading]')?.textContent ?? '';
  function button(root: HTMLElement, what: string, shiftKey = false): void {
    root.querySelector<HTMLButtonElement>(`[data-worktime-plan-${what}]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
  }
  async function opened(span?: 'week'): Promise<{ m: Made; root: HTMLElement }> {
    const shown = await show(CAPS, span ? new Map([['tasks-desktop.worktime', span]]) : new Map());
    cell(shown.root, TODAY).click();
    await until(() => planDay(shown.root) === TODAY);
    return shown;
  }

  it('goes a day back and on inside the month: the heading of the plan and the chosen day follow, the month stays', async () => {
    const { root } = await opened();
    const month = heading(root);
    button(root, 'prev');
    await until(() => planDay(root) === '2026-11-19');
    expect(chosenDay(root)).toBe('2026-11-19');
    expect(root.querySelector('[data-worktime-plan] h3')?.textContent).toContain('19');
    button(root, 'next');
    button(root, 'next');
    await until(() => planDay(root) === '2026-11-21');
    expect(heading(root)).toBe(month);
  });

  it('takes the month along past its end, and the plan stays open', async () => {
    const { m, root } = await opened();
    for (let i = 0; i < 11; i += 1) {
      button(root, 'next');
      await settle();
    }
    await until(() => planDay(root) === '2026-12-01');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-12-01', until: '2026-12-31' });
    expect(chosenDay(root)).toBe('2026-12-01');
    button(root, 'prev');
    await until(() => planDay(root) === '2026-11-30');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
  });

  it('takes the week along past its end', async () => {
    const { m, root } = await opened('week');
    button(root, 'next');
    button(root, 'next');
    await until(() => planDay(root) === '2026-11-22');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-16', until: '2026-11-22' });
    button(root, 'next');
    await until(() => planDay(root) === '2026-11-23');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-11-23', until: '2026-11-29' });
    expect(chosenDay(root)).toBe('2026-11-23');
  });

  it('jumps by the span shown, with the pair of double arrows or Shift and a click, and Today comes back', async () => {
    const week = await opened('week');
    expect(week.root.querySelector('[data-worktime-plan-on]')?.getAttribute('aria-label')).toBe('Eine Woche weiter');
    button(week.root, 'on');
    await until(() => planDay(week.root) === '2026-11-27');
    button(week.root, 'back');
    button(week.root, 'back');
    await until(() => planDay(week.root) === '2026-11-13');
    void unmount(mounted!);
    mounted = undefined;
    week.m.app.stop();
    document.body.replaceChildren();

    const { m, root } = await opened();
    expect(root.querySelector('[data-worktime-plan-back]')?.getAttribute('aria-label')).toBe('Einen Monat zurück');
    button(root, 'next', true);
    await until(() => planDay(root) === '2026-12-20');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-12-01', until: '2026-12-31' });
    button(root, 'back');
    button(root, 'prev', true);
    await until(() => planDay(root) === '2026-10-20');
    button(root, 'today');
    await until(() => planDay(root) === TODAY);
    expect(chosenDay(root)).toBe(TODAY);
  });
});

describe('Worktime: the plan as a week and a month', () => {
  const planOf = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>('[data-worktime-plan]');
  const choose = (root: HTMLElement, span: 'day' | 'week' | 'month'): void => {
    const radio = root.querySelector<HTMLInputElement>(`[data-worktime-plan-span-choice="${span}"]`)!;
    radio.checked = true;
    radio.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const entry = (n: number, start: string, day = TODAY): TimeEntryItem => ({ ...ITEM, id: `Zeit/${day}#${n}`, day: `Zeit/${day}`, date: day, start, end: start.replace(/:\d\d$/, ':45'), title: `Entry ${n}` });
  async function opened(items: TimeEntryItem[] = [ITEM]): Promise<{ m: Made; root: HTMLElement }> {
    const shown = await show(CAPS, new Map(), NOW, items);
    cell(shown.root, TODAY).click();
    await until(() => planOf(shown.root)?.dataset.worktimePlan === TODAY);
    return shown;
  }

  it('shows the week of the day as seven columns with its entries, and steps by weeks with the choice kept', async () => {
    const { m, root } = await opened([ITEM, entry(2, '11:00', '2026-11-17')]);
    expect(planOf(root)?.dataset.worktimePlanSpan).toBe('day');
    choose(root, 'week');
    await until(() => root.querySelectorAll('[data-worktime-plan] [data-col]').length === 7);
    expect(m.hub.timeQueries.at(-1)).toEqual({ since: '2026-11-16', until: '2026-11-22' });
    await until(() => root.querySelector('[data-time-entry="Zeit/2026-11-17#2"]') !== null);
    expect(root.querySelector(`[data-time-entry="Zeit/${TODAY}#1"]`)).not.toBeNull();
    expect(planOf(root)?.querySelector('h3')?.textContent).toContain('Wochenplan');
    expect(root.querySelector('[data-worktime-plan-prev]')?.textContent).toContain('Woche davor');
    root.querySelector<HTMLButtonElement>('[data-worktime-plan-next]')!.click();
    await until(() => planOf(root)?.dataset.worktimePlan === '2026-11-27');
    expect(planOf(root)?.dataset.worktimePlanSpan).toBe('week');
    await until(() => m.hub.timeQueries.at(-1)?.since === '2026-11-23');
    expect(m.hub.timeQueries.at(-1)).toEqual({ since: '2026-11-23', until: '2026-11-29' });
    // past the month above, the view goes with the plan
    root.querySelector<HTMLButtonElement>('[data-worktime-plan-next]')!.click();
    await until(() => planOf(root)?.dataset.worktimePlan === '2026-12-04');
    expect(m.hub.statsQueries.at(-1)).toEqual({ since: '2026-12-01', until: '2026-12-31' });
  });

  it('shows the month of the day, a cell per day with its entries, and a day there opens its day plan', async () => {
    const { m, root } = await opened([ITEM, entry(2, '08:00', '2026-11-03')]);
    choose(root, 'month');
    await until(() => root.querySelector('[data-worktime-month]') !== null);
    await until(() => m.hub.timeQueries.at(-1)?.since === '2026-11-01');
    expect(m.hub.timeQueries.at(-1)).toEqual({ since: '2026-11-01', until: '2026-11-30' });
    expect(root.querySelectorAll('[data-month-cell]')).toHaveLength(30);
    await until(() => root.querySelector(`[data-month-cell="${TODAY}"] [data-time-entry="Zeit/${TODAY}#1"]`) !== null);
    expect(root.querySelector('[data-month-cell="2026-11-03"] [data-time-entry]')?.textContent).toContain('Entry 2');
    expect(planOf(root)?.querySelector('h3')?.textContent).toContain('Monatsplan');
    // an entry opens its form
    root.querySelector<HTMLButtonElement>(`[data-month-cell="${TODAY}"] [data-time-entry]`)!.click();
    expect(m.app.timeDraft?.entry?.id).toBe(`Zeit/${TODAY}#1`);
    // a month on, then a day of it opens the day plan
    root.querySelector<HTMLButtonElement>('[data-worktime-plan-next]')!.click();
    await until(() => planOf(root)?.dataset.worktimePlan === '2026-12-20');
    await until(() => root.querySelectorAll('[data-month-cell]').length === 31);
    root.querySelector<HTMLButtonElement>('[data-month-day="2026-12-08"]')!.click();
    await until(() => planOf(root)?.dataset.worktimePlan === '2026-12-08');
    expect(planOf(root)?.dataset.worktimePlanSpan).toBe('day');
    expect(root.querySelector('[data-worktime-month]')).toBeNull();
  });

  it('lists three entries of a full day and the rest as +n, which opens the day', async () => {
    const { root } = await opened([1, 2, 3, 4, 5].map((n) => entry(n, `${String(7 + n).padStart(2, '0')}:00`)));
    choose(root, 'month');
    await until(() => root.querySelector(`[data-month-more="${TODAY}"]`) !== null);
    const shownIds = [...root.querySelectorAll<HTMLElement>(`[data-month-cell="${TODAY}"] [data-time-entry]`)].map((e) => e.dataset.timeEntry);
    expect(shownIds).toEqual([`Zeit/${TODAY}#1`, `Zeit/${TODAY}#2`, `Zeit/${TODAY}#3`]);
    expect(root.querySelector(`[data-month-more="${TODAY}"]`)?.textContent).toBe('+2');
    root.querySelector<HTMLButtonElement>(`[data-month-more="${TODAY}"]`)!.click();
    await until(() => planOf(root)?.dataset.worktimePlanSpan === 'day');
    expect(planOf(root)?.dataset.worktimePlan).toBe(TODAY);
  });

  it('lists a fourth entry itself rather than as +1', async () => {
    const { root } = await opened([1, 2, 3, 4].map((n) => entry(n, `${String(7 + n).padStart(2, '0')}:00`)));
    choose(root, 'month');
    await until(() => root.querySelectorAll(`[data-month-cell="${TODAY}"] [data-time-entry]`).length === 4);
    expect(root.querySelector(`[data-month-more="${TODAY}"]`)).toBeNull();
  });

  it('goes over the days of the month with the arrow keys, one stop in the tab order', async () => {
    const { root } = await opened();
    choose(root, 'month');
    await until(() => root.querySelector('[data-month-day]') !== null);
    const stops = [...root.querySelectorAll<HTMLElement>('[data-worktime-month] button')].filter((b) => b.tabIndex === 0);
    expect(stops.map((b) => b.dataset.monthDay)).toEqual([TODAY]);
    const today = root.querySelector<HTMLElement>(`[data-month-day="${TODAY}"]`)!;
    today.focus();
    press(today, 'ArrowDown');
    await settle();
    expect((document.activeElement as HTMLElement).dataset.monthDay).toBe('2026-11-27');
    press(document.activeElement!, 'ArrowDown');
    await settle();
    expect((document.activeElement as HTMLElement).dataset.monthDay).toBe('2026-11-30');
  });

  it('a day chosen in the overview opens its day plan again', async () => {
    const { root } = await opened();
    choose(root, 'week');
    await until(() => planOf(root)?.dataset.worktimePlanSpan === 'week');
    cell(root, '2026-11-19').click();
    await until(() => planOf(root)?.dataset.worktimePlan === '2026-11-19');
    expect(planOf(root)?.dataset.worktimePlanSpan).toBe('day');
    expect(root.querySelector<HTMLInputElement>('[data-worktime-plan-span-choice="day"]')?.checked).toBe(true);
  });
});

describe('Worktime: without the engine', () => {
  it('says so and asks nothing without time_stats', async () => {
    const { m, root } = await show(['time_entries', 'time_ops']);
    expect(root.querySelector('[data-worktime-unsupported]')).not.toBeNull();
    expect(m.hub.statsQueries).toHaveLength(0);
  });

  it('makes nothing in the plan without time_ops', async () => {
    const { m, root } = await show(['time_entries', 'time_stats']);
    expect(root.querySelector('[data-worktime-new]')).toBeNull();
    cell(root, TODAY).click();
    await until(() => root.querySelector(`[data-col="${TODAY}"]`) !== null);
    const col = root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)!;
    col.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0, clientY: 100 }));
    col.dispatchEvent(new MouseEvent('pointerup', { bubbles: true, button: 0, clientY: 100 }));
    expect(m.app.timeDraft).toBeNull();
  });

  it('says when the figures could not be read', async () => {
    const m = make({ token: 't', now: NOW });
    made = m;
    m.hub.capabilities = CAPS;
    m.hub.statsError = new (await import('../lib/api')).ApiError(500, 'internal', 'down');
    m.hub.doc = snapshot([]);
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(WorktimeView, { target: root, props: { app: m.app } });
    await until(() => root.querySelector('[data-worktime-failed]') !== null);
  });
});

describe('Worktime: a new entry and a lunch break, first in the bar', () => {
  const lunchButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-worktime-lunch]');

  it('puts both before the steps of the period, so they come first by eye and by Tab', async () => {
    const { root } = await show();
    const add = root.querySelector('[data-worktime-add]')!;
    const nav = root.querySelector('.bar .nav')!;
    expect(add.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(add.querySelector('[data-worktime-new]')).not.toBeNull();
    expect(root.querySelector('.bar')!.querySelector('button')!.matches('[data-worktime-new]')).toBe(true);
  });

  it('writes half an hour of lunch break today from now, and the message takes it back', async () => {
    const { m, root } = await show();
    const button = lunchButton(root)!;
    expect(button.textContent?.trim()).toBe('Mittagspause (30 min)');
    expect(button.dataset.hint).toContain('10:00 bis 10:30');
    button.click();
    await until(() => m.hub.sent.length > 0);
    expect(m.hub.sent.at(-1)!.ops).toEqual([
      { op: 'time_add', area: m.app.timeArea, date: TODAY, entry: expect.objectContaining({ start: '10:00', end: '10:30', type: 'lunch_break' }) },
    ]);
    await until(() => m.app.toast?.undo !== undefined);
    expect(m.app.toast?.undo?.map((op) => op.op)).toEqual(['time_remove']);
  });

  it('ends at midnight from 23:30, and is not offered from 23:31 on, the minute ticking while the view is open', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { m, root } = await show(CAPS, new Map(), new Date(`${TODAY}T23:30:00`).getTime());
      expect(lunchButton(root)!.dataset.hint).toContain('23:30 bis 00:00');
      (m.app.env as { now: () => number }).now = () => new Date(`${TODAY}T23:31:00`).getTime();
      vi.advanceTimersByTime(60_000);
      await settle();
      expect(lunchButton(root)).toBeNull();
      expect(root.querySelector('[data-worktime-new]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('is not offered without time_ops, nor on a read-only hub', async () => {
    const { root } = await show(['time_entries', 'time_stats']);
    expect(lunchButton(root)).toBeNull();
    if (mounted) void unmount(mounted);
    made?.app.stop();
    document.body.replaceChildren();
    const m = make({ token: 't', now: NOW, readOnly: true });
    made = m;
    m.hub.capabilities = CAPS;
    m.hub.doc = snapshot([]);
    await m.app.start(null);
    const host = document.createElement('div');
    document.body.append(host);
    mounted = mount(WorktimeView, { target: host, props: { app: m.app } });
    await settle();
    expect(host.querySelector('[data-worktime-add]')).toBeNull();
    expect(lunchButton(host)).toBeNull();
  });
});

describe('Worktime: work from now', () => {
  const workButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-worktime-work]');
  const added = (m: Made) => m.hub.sent.at(-1)!.ops[0] as unknown as { op: string; area: string; date: string; entry: { start: string; end: string; type: string } };

  it('writes work today from now for one step of the grid, without the form, and the message takes it back', async () => {
    const { m, root } = await show();
    const button = workButton(root)!;
    expect(button.textContent?.trim()).toBe('Arbeit ab jetzt');
    expect(button.dataset.hint).toContain('10:00 bis 10:15');
    button.click();
    await until(() => m.hub.sent.length > 0);
    expect(added(m)).toEqual({ op: 'time_add', area: m.app.timeArea, date: TODAY, entry: expect.objectContaining({ start: '10:00', end: '10:15', type: 'work' }) });
    expect(m.app.timeDraft).toBeNull();
    await until(() => m.app.toast?.undo !== undefined);
    expect(m.app.toast?.undo?.map((op) => op.op)).toEqual(['time_remove']);
  });

  it('takes the step of the chosen grid', async () => {
    // kept for the vault the hub reads (`calendarGrid`), as a choice of an earlier visit
    const { m, root } = await show(CAPS, new Map([['tasks-desktop.grid', JSON.stringify([['main', 'hour']])]]));
    workButton(root)!.click();
    await until(() => m.hub.sent.length > 0);
    expect(added(m).entry).toEqual(expect.objectContaining({ start: '10:00', end: '11:00' }));
  });

  it('stops at midnight late in the day', async () => {
    const { m, root } = await show(CAPS, new Map(), new Date(`${TODAY}T23:55:00`).getTime());
    workButton(root)!.click();
    await until(() => m.hub.sent.length > 0);
    expect(added(m).entry.start).toBe('23:55');
    expect(['00:00', '24:00']).toContain(added(m).entry.end);
  });

  it('is not offered without time_ops', async () => {
    const { root } = await show(['time_entries', 'time_stats']);
    expect(workButton(root)).toBeNull();
  });
});

describe('Worktime: the quick buttons read now at the click', () => {
  const at = (clock: string) => new Date(`${TODAY}T${clock}`).getTime();
  const sentEntry = (m: Made) => (m.hub.sent.at(-1)!.ops[0] as unknown as { entry: { start: string; end: string } }).entry;

  it('writes the minute of the click, not the one of the last tick', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { m, root } = await show(CAPS, new Map(), at('10:00:30'));
      // forty seconds on, no tick yet: the minute is 10:01
      (m.app.env as { now: () => number }).now = () => at('10:01:10');
      root.querySelector<HTMLButtonElement>('[data-worktime-lunch]')!.click();
      await until(() => m.hub.sent.length === 1);
      expect(sentEntry(m)).toEqual(expect.objectContaining({ start: '10:01', end: '10:31' }));
      // the buttons stay while the write is on its way, disabled, so the one pressed keeps the focus
      expect(root.querySelector<HTMLButtonElement>('[data-worktime-work]')!.disabled).toBe(true);
      await until(() => root.querySelector<HTMLButtonElement>('[data-worktime-work]')!.disabled === false);
      root.querySelector<HTMLButtonElement>('[data-worktime-work]')!.click();
      await until(() => m.hub.sent.length === 2);
      expect(sentEntry(m)).toEqual(expect.objectContaining({ start: '10:01', end: '10:16' }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes no lunch break when the click comes after 23:30, though the button is still there', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { m, root } = await show(CAPS, new Map(), at('23:30:30'));
      (m.app.env as { now: () => number }).now = () => at('23:31:05');
      root.querySelector<HTMLButtonElement>('[data-worktime-lunch]')!.click();
      await settle();
      expect(m.hub.sent).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Worktime: end now', () => {
  const endButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-worktime-end]');
  const LATER: TimeEntryItem = { ...ITEM, id: `Zeit/${TODAY}#2`, start: '09:30', end: '11:00', minutes: 90, title: 'Case 2', etag: 'sha256:fedcba9876543210' };

  it('ends the entry running now at the minute of now, and the message takes it back', async () => {
    const { m, root } = await show();
    await until(() => endButton(root) !== null);
    const button = endButton(root)!;
    expect(button.textContent?.trim()).toBe('Ende jetzt');
    expect(button.dataset.hint).toContain('Case 1');
    expect(button.dataset.hint).toContain('10:00');
    button.click();
    await until(() => m.hub.sent.length > 0);
    expect(m.hub.sent.at(-1)!.ops).toEqual([{ op: 'time_set', id: ITEM.id, patch: { start: '09:00', end: '10:00' }, if_match: ITEM.etag }]);
    await until(() => m.app.toast?.undo !== undefined);
    expect(m.app.toast?.undo?.map((op) => op.op)).toEqual(['time_set']);
  });

  it('ends the one begun last of several running at once, and names it', async () => {
    const { m, root } = await show(CAPS, new Map(), NOW, [ITEM, LATER]);
    await until(() => endButton(root) !== null);
    expect(endButton(root)!.dataset.hint).toContain('Case 2');
    endButton(root)!.click();
    await until(() => m.hub.sent.length > 0);
    expect(m.hub.sent.at(-1)!.ops).toEqual([{ op: 'time_set', id: LATER.id, patch: { start: '09:30', end: '10:00' }, if_match: LATER.etag }]);
  });

  it('names the type of an entry without a title', async () => {
    const { root } = await show(CAPS, new Map(), NOW, [{ ...ITEM, title: '', type: 'travel' }]);
    await until(() => endButton(root) !== null);
    expect(endButton(root)!.dataset.hint).toMatch(/„(Reise|Fahrt|Unterwegs)[^“]*“/);
  });

  it('is always there: while nothing runs it sets the end of the entry of today begun last to now', async () => {
    const DONE = { ...ITEM, start: '08:00', end: '09:00' };
    const { m, root } = await show(CAPS, new Map(), NOW, [DONE]);
    await until(() => endButton(root)?.disabled === false);
    expect(endButton(root)!.dataset.hint).toContain('Nichts läuft');
    endButton(root)!.click();
    await until(() => m.hub.sent.length > 0);
    expect(m.hub.sent.at(-1)!.ops).toEqual([{ op: 'time_set', id: DONE.id, patch: { start: '08:00', end: '10:00' }, if_match: DONE.etag }]);
  });

  it('stays, disabled, when no entry of today has begun before now, and is not there without time_ops', async () => {
    const { root } = await show(CAPS, new Map(), NOW, [{ ...ITEM, start: '11:00', end: '12:00' }]);
    await settle();
    expect(endButton(root)).not.toBeNull();
    expect(endButton(root)!.disabled).toBe(true);
    expect(endButton(root)!.dataset.hint).toContain('kein Ende zu setzen');
    if (mounted) void unmount(mounted);
    made?.app.stop();
    document.body.replaceChildren();
    const other = await show(['time_entries', 'time_stats']);
    await settle();
    expect(endButton(other.root)).toBeNull();
  });

  it('reads now at the click, not at the last tick', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { m, root } = await show(CAPS, new Map(), new Date(`${TODAY}T10:00:30`).getTime());
      await until(() => endButton(root) !== null);
      (m.app.env as { now: () => number }).now = () => new Date(`${TODAY}T10:05:10`).getTime();
      endButton(root)!.click();
      await until(() => m.hub.sent.length > 0);
      expect(m.hub.sent.at(-1)!.ops).toEqual([{ op: 'time_set', id: ITEM.id, patch: { start: '09:00', end: '10:05' }, if_match: ITEM.etag }]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Worktime: an open entry (way B, capability time_open_entries)', () => {
  const OPEN_CAPS = [...CAPS, 'time_open_entries'];
  const OPEN: TimeEntryItem = { ...ITEM, end: undefined, open: true, minutes: 60 };

  it('work from now writes an open entry: a beginning and no end', async () => {
    const { m, root } = await show(OPEN_CAPS);
    const button = root.querySelector<HTMLButtonElement>('[data-worktime-work]')!;
    expect(button.dataset.hint).toContain('offene Arbeit');
    button.click();
    await until(() => m.hub.sent.length > 0);
    const op = m.hub.sent.at(-1)!.ops[0] as unknown as { entry: Record<string, unknown> };
    expect(op.entry).toEqual({ type: 'work', start: '10:00', open: true });
  });

  it('stands on the right in the plan of its day; only an ended entry beside it makes room', async () => {
    const at = (n: number, start: string, end: string): TimeEntryItem => ({ ...ITEM, id: `Zeit/${TODAY}#${n}`, start, end });
    const { root } = await show(OPEN_CAPS, new Map(), NOW, [OPEN, at(2, '08:30', '09:15'), at(3, '09:40', '10:00')]);
    cell(root, TODAY).click();
    const block = (id: string): HTMLElement => root.querySelector<HTMLElement>(`[data-worktime-plan] .entry[data-time-entry="${id}"]`)!;
    await until(() => block(OPEN.id) !== null);
    await settle();
    expect(block(OPEN.id).style.height).toBe('24px');
    expect(block(OPEN.id).style.left).toContain('100% - var(--foreign, 0%) - var(--open-lane)');
    expect(block(`Zeit/${TODAY}#2`).style.width).toBe('calc((var(--lane) - var(--open-lane)) / 1 - 2px)');
    // it runs over the third as well, but its line does not reach it
    expect(block(`Zeit/${TODAY}#3`).style.width).toBe('calc(var(--lane) / 1 - 2px)');
  });

  it('end now closes the open entry at the minute of now', async () => {
    const { m, root } = await show(OPEN_CAPS, new Map(), NOW, [OPEN]);
    await until(() => root.querySelector('[data-worktime-end]') !== null);
    root.querySelector<HTMLButtonElement>('[data-worktime-end]')!.click();
    await until(() => m.hub.sent.length > 0);
    expect(m.hub.sent.at(-1)!.ops).toEqual([{ op: 'time_set', id: OPEN.id, patch: { start: '09:00', end: '10:00' }, if_match: OPEN.etag }]);
  });

  it('of an open entry and a range that both hold now, ends the open one, though the range began later', async () => {
    const RANGE: TimeEntryItem = { ...ITEM, id: `Zeit/${TODAY}#2`, start: '09:30', end: '13:00', etag: 'sha256:fedcba9876543210' };
    const { m, root } = await show(OPEN_CAPS, new Map(), NOW, [OPEN, RANGE]);
    await until(() => root.querySelector<HTMLButtonElement>('[data-worktime-end]')?.disabled === false);
    root.querySelector<HTMLButtonElement>('[data-worktime-end]')!.click();
    await until(() => m.hub.sent.length > 0);
    expect(m.hub.sent.at(-1)!.ops).toEqual([{ op: 'time_set', id: OPEN.id, patch: { start: '09:00', end: '10:00' }, if_match: OPEN.etag }]);
  });

  it('an open entry begun this very minute runs, but its end waits for the next minute and says so', async () => {
    const { m, root } = await show(OPEN_CAPS, new Map(), NOW, [{ ...OPEN, start: '10:00', minutes: 0 }]);
    await until(() => root.querySelector('[data-worktime-end]') !== null && m.hub.timeQueries.length > 0);
    await settle();
    const button = root.querySelector<HTMLButtonElement>('[data-worktime-end]')!;
    expect(button.disabled).toBe(true);
    expect(button.dataset.hint).toContain('in dieser Minute begonnen');
    expect(button.dataset.hint).not.toContain('kein Ende zu setzen');
  });

  it('a hidden tab reads nothing every minute, and reads once when it is shown again', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    let state: DocumentVisibilityState = 'visible';
    const spy = vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => state);
    try {
      const { m } = await show(OPEN_CAPS, new Map(), NOW, [OPEN], true);
      await settle();
      state = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
      const before = m.hub.statsQueries.length;
      vi.advanceTimersByTime(180_000);
      await settle();
      expect(m.hub.statsQueries.length).toBe(before);
      state = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      await settle();
      expect(m.hub.statsQueries.length).toBeGreaterThan(before);
    } finally {
      spy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('reads the figures again every minute while they hold an open entry of today, and not without one', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { m } = await show(OPEN_CAPS, new Map(), NOW, [OPEN], true);
      const before = m.hub.statsQueries.length;
      vi.advanceTimersByTime(60_000);
      await settle();
      expect(m.hub.statsQueries.length).toBeGreaterThan(before);
      // the entry closed elsewhere: the next read holds no open one, and the reads stop
      const { open: _gone, ...closed } = m.hub.statsRest;
      void _gone;
      m.hub.statsRest = closed;
      vi.advanceTimersByTime(60_000);
      await settle();
      const settled = m.hub.statsQueries.length;
      vi.advanceTimersByTime(120_000);
      await settle();
      expect(m.hub.statsQueries.length).toBe(settled);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('Worktime: the length of the lunch break', () => {
  const lunchButton = (root: HTMLElement) => root.querySelector<HTMLButtonElement>('[data-worktime-lunch]');
  const field = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-worktime-lunch-length]')!;
  const type = (input: HTMLInputElement, value: string, event: 'input' | 'change') => {
    input.value = value;
    input.dispatchEvent(new Event(event, { bubbles: true }));
  };

  it('takes the minutes typed in, names them on the button, writes that long, and keeps them for the vault', async () => {
    const { m, root } = await show();
    expect(field(root).value).toBe('30');
    type(field(root), '45', 'input');
    await settle();
    expect(lunchButton(root)!.textContent?.trim()).toBe('Mittagspause (45 min)');
    expect(lunchButton(root)!.dataset.hint).toContain('45 Minuten');
    expect(lunchButton(root)!.dataset.hint).toContain('10:00 bis 10:45');
    lunchButton(root)!.click();
    await until(() => m.hub.sent.length > 0);
    expect((m.hub.sent.at(-1)!.ops[0] as unknown as { entry: { start: string; end: string } }).entry).toEqual(
      expect.objectContaining({ start: '10:00', end: '10:45', type: 'lunch_break' }),
    );
    expect(JSON.parse(m.prefs.get('tasks-desktop.lunch') ?? '[]')).toEqual([['main', 45]]);
  });

  it('reads the length kept for the vault on the next start', async () => {
    const { root } = await show(CAPS, new Map([['tasks-desktop.lunch', JSON.stringify([['main', 60]])]]));
    expect(field(root).value).toBe('60');
    expect(lunchButton(root)!.dataset.hint).toContain('10:00 bis 11:00');
  });

  it('keeps the last good length for minutes out of bounds or no number, and shows it again when the field is left', async () => {
    const { m, root } = await show();
    for (const bad of ['0', '241', '12.5', '', 'abc']) {
      type(field(root), bad, 'input');
      await settle();
      expect(lunchButton(root)!.textContent?.trim()).toBe('Mittagspause (30 min)');
    }
    type(field(root), '999', 'change');
    await settle();
    expect(field(root).value).toBe('30');
    expect(m.prefs.get('tasks-desktop.lunch')).toBeUndefined();
  });

  it('is offered only while the chosen length fits into the day', async () => {
    const prefs = new Map([['tasks-desktop.lunch', JSON.stringify([['main', 45]])]]);
    const late = await show(CAPS, prefs, new Date(`${TODAY}T23:15:00`).getTime());
    expect(lunchButton(late.root)!.dataset.hint).toContain('23:15 bis 00:00');
    if (mounted) void unmount(mounted);
    made?.app.stop();
    document.body.replaceChildren();
    const later = await show(CAPS, new Map(prefs), new Date(`${TODAY}T23:16:00`).getTime());
    expect(lunchButton(later.root)).toBeNull();
  });
});

describe('Worktime: the row of whole days in the plan of a day', () => {
  it('makes an all-day calendar entry of the day on a double click on an empty place (Stefan, 2026-12-14)', async () => {
    const { m, root } = await show();
    cell(root, TODAY).click();
    await until(() => root.querySelector(`[data-worktime-plan="${TODAY}"] ul[data-allday="${TODAY}"]`) !== null);
    const row = root.querySelector<HTMLElement>(`[data-worktime-plan="${TODAY}"] ul[data-allday="${TODAY}"]`)!;
    expect(row.dataset.hint).toMatch(/ganztägigen Kalendereintrag|all-day calendar entry/);
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    flushSync();
    expect(m.app.timeDraft?.entry).toBeNull();
    expect(m.app.timeDraft?.form).toEqual(expect.objectContaining({ date: TODAY, allDay: true, area: m.app.timeArea }));
  });

  it('makes nothing there without time_ops', async () => {
    const { m, root } = await show(['time_entries', 'time_stats']);
    cell(root, TODAY).click();
    await until(() => root.querySelector(`ul[data-allday="${TODAY}"]`) !== null);
    root.querySelector<HTMLElement>(`ul[data-allday="${TODAY}"]`)!.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    flushSync();
    expect(m.app.timeDraft).toBeNull();
  });
});

describe('Worktime: a day file changed outside the hub (`event: time`)', () => {
  it('reads the hours and the open plan again, with no new revision and no reload', async () => {
    const { m, root } = await show();
    cell(root, TODAY).click();
    await settle();
    const rev = m.app.snapshot?.rev;
    m.hub.statsDays = new Map([[TODAY, { work: 200, by_type: [{ type: 'work', minutes: 200, days: 0, count: 2 }] }]]);
    m.hub.timeItems = [{ ...ITEM, title: 'Written in an editor' }];
    (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'time', data: '{"seq":1}' });
    await until(() => cell(root, TODAY).querySelector('.hours')?.textContent === '3:20');
    await until(() => root.querySelector('[data-worktime-plan]')?.textContent?.includes('Written in an editor') === true);
    expect(m.app.snapshot?.rev).toBe(rev);
  });
});

describe('the week says the whole and the paid time', () => {
  it('shows both on each day and their sum under the row; a lunch break within the work is taken off', async () => {
    const at = (id: number, type: string, start: string, end: string, minutes: number): TimeEntryItem => ({
      ...ITEM,
      id: `Zeit/${TODAY}#${id}`,
      type,
      start,
      end,
      minutes,
    });
    const items = [at(1, 'work', '09:00', '17:25', 505), at(2, 'lunch_break', '12:00', '12:40', 40)];
    const { root } = await show(CAPS, new Map([['tasks-desktop.worktime', 'week']]), NOW, items);
    expect(cell(root, TODAY).querySelector('[data-worktime-whole]')?.textContent).toBe('8:25');
    expect(cell(root, TODAY).querySelector('[data-worktime-net]')?.textContent).toBe('bezahlt 7:45');
    expect(root.querySelector('[data-worktime-weeksum]')?.textContent).toBe('Woche: 8:25 h eingetragen · 7:45 h bezahlt');
    expect(cell(root, TODAY).getAttribute('aria-label')).toContain('7:45 h bezahlt');
  });
});
