// @vitest-environment jsdom
// The vault's own types of the calendar entries (`time-types.json`) in a DOM: name, mark and colour place in the hour grid
// and the legend, what is offered and what stays named, an absence of the vault in Worktime, and the note about a file that
// does not hold. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem, TimeTypes } from '../lib/contract';
import { formOf } from '../lib/timeEntries';
import { FALLBACK_BOOK } from '../lib/timeTypes';
import CalendarView from './CalendarView.svelte';
import OfficeDouble from './OfficeDouble.svelte';
import TimeEntryDialog from './TimeEntryDialog.svelte';
import WorktimeView from './WorktimeView.svelte';

type Made = ReturnType<typeof make>;

/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops', 'time_stats', 'time_type_list'];

const own = (name: string, category: string, de: string, more: object = {}) => ({ name, category, counts_as_work: false, reduces_target: false, label: { de, en: de }, custom: true as const, ...more });
const LISTS: Partial<TimeTypes> = {
  time_types: [...FALLBACK_BOOK.types, own('club', 'volunteering', 'Verein', { mark: 'V' }), own('choir', 'volunteering', 'Chor', { mark: 'CH', hidden: true }), own('parental', 'family', 'Elternzeit')],
  time_categories: [
    ...FALLBACK_BOOK.categories,
    { name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 7, custom: true },
    { name: 'family', label: { de: 'Familie', en: 'Family' }, counts_as: 'absence', colour: 7, custom: true },
  ],
};

function entry(n: number, start: string, end: string, type: string, title = ''): TimeEntryItem {
  return { id: `Zeit/${TODAY}#${n}`, day: `Zeit/${TODAY}`, area: 'Zeit', date: TODAY, all_day: false, start, end, minutes: 60, type, title, tags: [], edited: false, etag: 'sha256:0123456789abcdef' } as TimeEntryItem;
}
const ITEMS = [entry(1, '09:00', '10:00', 'club', 'Board'), entry(2, '11:00', '12:00', 'gone')];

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

async function start(rest: Partial<TimeTypes> = LISTS, items = ITEMS, caps = CAPS): Promise<Made> {
  const m = make({ token: 't', now: NOW });
  made = m;
  m.hub.capabilities = caps;
  m.hub.typesRest = rest;
  m.hub.timeItems = items;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  return m;
}
async function draw(m: Made, view: typeof CalendarView | typeof WorktimeView | typeof TimeEntryDialog): Promise<HTMLElement> {
  const root = document.createElement('div');
  document.body.append(root);
  // The calendar has its choice of the type in the side bar.
  mounted =
    view === CalendarView
      ? mount(OfficeDouble, { target: root, props: { app: m.app, view, name: 'calendar', sections: ['show'] } })
      : mount(view, { target: root, props: { app: m.app } });
  await settle();
  return root;
}
async function week(m: Made): Promise<HTMLElement> {
  const root = await draw(m, CalendarView);
  root.querySelector<HTMLElement>(`td[data-day="${TODAY}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
  await until(() => root.querySelector('[data-timegrid]') !== null);
  await settle();
  return root;
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('types of the vault in the calendar', () => {
  it('draws an entry with the mark of the definition, the colour of the place and the name', async () => {
    const root = await week(await start());
    const block = root.querySelector<HTMLElement>(`.entry[data-time-entry="Zeit/${TODAY}#1"]`)!;
    expect(block.classList.contains('tc-place-7')).toBe(true);
    expect(block.textContent).toContain('V ');
    expect(block.title).toContain('Verein');
  });

  it('keeps an entry of a type nobody lists any more: neutral, with its word, in the grid and the legend', async () => {
    const root = await week(await start());
    const block = root.querySelector<HTMLElement>(`.entry[data-time-entry="Zeit/${TODAY}#2"]`)!;
    expect(block.classList.contains('tc-unknown')).toBe(true);
    expect(block.textContent).toContain('Unbekannt: gone');
    expect(block.getAttribute('aria-label')).toContain('Unbekannt: gone');
    expect(root.querySelector('[data-time-legend-unknown]')?.textContent).toContain('Unbekannt: gone');
  });

  it('names every type in the legend, also when two categories have one colour', async () => {
    const root = await week(await start());
    const legend = root.querySelector('[data-time-legend]')!;
    expect(legend.querySelectorAll('.tc-place-7')).toHaveLength(2);
    expect(legend.textContent).toContain('Ehrenamt:');
    expect(legend.textContent).toContain('Familie:');
    expect(legend.querySelector('[data-time-legend-type="club"]')?.textContent).toMatch(/V\s+Verein/);
    expect(legend.querySelector('[data-time-legend-type="parental"]')?.textContent).toContain('Elternzeit');
  });

  it('offers a hidden type only while an entry of it is on view', async () => {
    const options = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLOptionElement>('[data-calendar-time-type] optgroup[label="Ehrenamt"] option')].map((o) => o.value);
    const without = await week(await start());
    expect(options(without)).toEqual(['club']);
    expect(without.querySelector('[data-time-legend-type="choir"]')).toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    made!.app.stop();
    const root = await week(await start(LISTS, [entry(1, '09:00', '10:00', 'choir')]));
    expect(options(root)).toEqual(['club', 'choir']);
    expect(root.querySelector('[data-time-legend-type="choir"]')).not.toBeNull();
  });
});

describe('types of the vault in the form', () => {
  const offered = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLOptionElement>('[data-time-type] option')].map((o) => o.value);

  it('asks for the types itself, offers no hidden one and keeps that of the entry', async () => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.open = false;
    };
    const m = await start();
    const root = await draw(m, TimeEntryDialog);
    expect(m.hub.typesAsked).toBe(0);
    m.app.openTimeEntry(formOf(entry(1, '09:00', '10:00', 'club')), entry(1, '09:00', '10:00', 'club'));
    await until(() => offered(root).includes('parental'));
    expect(m.hub.typesAsked).toBeGreaterThan(0);
    expect(offered(root)).not.toContain('choir');
    m.app.openTimeEntry(formOf(entry(1, '09:00', '10:00', 'choir')), entry(1, '09:00', '10:00', 'choir'));
    await until(() => offered(root).includes('choir'));
  });
});

describe('types of the vault in Worktime', () => {
  it('counts a day of an absence of the vault as absent, one of another category not', async () => {
    const m = await start();
    m.hub.statsDays = new Map([
      ['2026-11-17', { by_type: [{ type: 'parental', minutes: 0, days: 1, count: 1 }], all_day: [{ id: 'Zeit/2026-11-17#1', area: 'Zeit', type: 'parental', title: '' }] }],
      ['2026-11-18', { by_type: [{ type: 'club', minutes: 60, days: 0, count: 1 }] }],
    ]);
    const root = await draw(m, WorktimeView);
    await until(() => root.querySelector('[data-worktime-absent]') !== null);
    expect(root.querySelector('[data-worktime-absent]')?.textContent).toBe('· Tage abwesend: 1');
    expect(root.querySelector('td[data-day="2026-11-17"]')?.getAttribute('aria-label')).toContain('Elternzeit');
  });
});

describe('a time-types.json that does not hold', () => {
  const note = (root: HTMLElement): HTMLElement | null => root.querySelector<HTMLElement>('[data-time-types-note]');

  it('says nothing while it holds, and asks nothing of an engine without the list', async () => {
    const root = await draw(await start(), WorktimeView);
    expect(made!.hub.typesAsked).toBeGreaterThan(0);
    expect(note(root)).toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    made!.app.stop();
    const m = await start({ incomplete: ['x'] }, ITEMS, CAPS.filter((c) => c !== 'time_type_list'));
    expect(note(await draw(m, WorktimeView))).toBeNull();
    expect(m.hub.typesAsked).toBe(0);
  });

  it('shows the built-in types and says why, in Worktime and in the calendar, until it is mended', async () => {
    const m = await start({ incomplete: ['time-types.json: not JSON'] });
    const root = await draw(m, WorktimeView);
    await until(() => note(root) !== null);
    expect(note(root)!.dataset.timeTypesNote).toBe('broken');
    expect(note(root)!.getAttribute('role')).toBe('status');
    expect(note(root)!.textContent).toContain('nur die eingebauten Typen');
    expect(note(root)!.textContent).toContain('not JSON');
    expect(root.querySelector('[data-time-legend-type="meeting"]')).not.toBeNull();
    m.hub.typesRest = LISTS;
    m.app.timeTick += 1;
    await until(() => note(root) === null);
    expect(root.querySelector('[data-time-legend-type="club"]')).not.toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    m.hub.typesRest = { incomplete: ['time-types.json: not JSON'] };
    const calendar = await draw(m, CalendarView);
    await until(() => note(calendar) !== null);
  });

  it('names what is left out, five lines and the number of the rest', async () => {
    const root = await draw(await start({ ...LISTS, notes: Array.from({ length: 7 }, (_, i) => `type ${i + 1}: wrong`) }), WorktimeView);
    await until(() => note(root) !== null);
    expect(note(root)!.dataset.timeTypesNote).toBe('notes');
    const lines = [...note(root)!.querySelectorAll('li')].map((x) => x.textContent);
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe('type 1: wrong');
    expect(lines[5]).toBe('und 2 weitere');
  });
});
