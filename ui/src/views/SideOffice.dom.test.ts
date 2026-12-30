// @vitest-environment jsdom
// The side bar of the area Office beside its views: the small month says and sets where a calendar stands, the choices
// narrow the view beside them, and the view says so.
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { App } from '../lib/app.svelte';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import type { SideId } from '../lib/sideBar';
import CalendarView from './CalendarView.svelte';
import MeetingsView from './MeetingsView.svelte';
import OfficeDouble from './OfficeDouble.svelte';
import TaskCalendarView from './TaskCalendarView.svelte';
import WorktimeView from './WorktimeView.svelte';

const TODAY = '2026-11-22';
let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  await tick();
  flushSync();
}
async function show(view: unknown, name: App['view'], sections: readonly SideId[]) {
  const m = (made = make({ token: 't', now: new Date(`${TODAY}T12:00:00`).getTime() }));
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'meetings', 'meeting', 'time_entries', 'time_stats'];
  m.hub.doc = snapshot([task('pub/due', { title: 'Due', due: TODAY })]);
  await m.app.start(null);
  m.app.setLang('en');
  mounted = mount(OfficeDouble, { target: document.body, props: { app: m.app, view: view as Component<{ app: App }>, name, sections } });
  await settle();
  return m;
}
const day = (date: string) => document.querySelector<HTMLButtonElement>(`[data-small-day="${date}"]`)!;
const month = () => document.querySelector<HTMLElement>('[data-small-month]')!.dataset['smallMonth'];
const turn = (n: 0 | 1) => document.querySelectorAll<HTMLButtonElement>('.turn')[n]!.click();
const press = async (el: Element, key: string) => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await settle();
};

it('a day pressed in the small month is where the calendar goes; turning the small month moves nothing else', async () => {
  await show(CalendarView, 'calendar', ['month']);
  const heading = () => document.querySelector('[data-calendar-heading]')!.textContent;
  const before = heading();
  expect(month()).toBe('2026-11');
  expect(day(TODAY).getAttribute('aria-current')).toBe('date');
  turn(1);
  await settle();
  expect([month(), heading()]).toEqual(['2026-12', before]);
  day('2026-12-09').click();
  await settle();
  expect(heading()).toContain('December');
  expect(document.querySelector('td[data-day="2026-12-09"]')?.getAttribute('tabindex')).toBe('0');
  expect(day('2026-12-09').closest('td')?.getAttribute('aria-selected')).toBe('true');
  // and the calendar's own way back takes the small month along
  [...document.querySelectorAll<HTMLButtonElement>('.nav button')].find((b) => b.textContent === 'Today')!.click();
  await settle();
  expect([month(), heading()]).toEqual(['2026-11', before]);
});

it('one stop for Tab, and the arrows go over the days and into the next month', async () => {
  await show(CalendarView, 'calendar', ['month']);
  const stops = () => [...document.querySelectorAll<HTMLElement>('[data-small-day][tabindex="0"]')].map((el) => el.dataset['smallDay']);
  expect(stops()).toEqual([TODAY]);
  day(TODAY).focus();
  await press(day(TODAY), 'ArrowDown');
  await press(day('2026-11-29'), 'ArrowDown');
  expect(stops()).toEqual(['2026-12-06']);
  expect(document.activeElement).toBe(day('2026-12-06'));
  expect(month()).toBe('2026-12');
});

it('the task calendar and the worktime go to the pressed day as well', async () => {
  await show(TaskCalendarView, 'taskcalendar', ['month']);
  turn(0);
  await settle();
  day('2026-10-07').click();
  await settle();
  expect(document.querySelector('[data-taskcal-heading]')!.textContent).toContain('October');
  void unmount(mounted!);
  made!.app.stop();
  document.body.replaceChildren();

  await show(WorktimeView, 'worktime', ['month']);
  day('2026-11-04').click();
  await settle();
  const marked = [...document.querySelectorAll<HTMLElement>('td.on [data-small-day]')].map((el) => el.dataset['smallDay']);
  expect(marked).toContain('2026-11-04');
});

it('the calendar says which layer is off and whom it is narrowed to, and shows everything again; leaving puts it back', async () => {
  const m = await show(CalendarView, 'calendar', ['show', 'people']);
  const line = () => document.querySelector('[data-calendar-shown]');
  expect(line()).toBeNull();
  const people = document.querySelector<HTMLSelectElement>('[data-calendar-people]')!;
  people.value = 'with';
  people.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  expect(line()!.textContent).toContain('Showing: Participants: ');
  document.querySelector<HTMLInputElement>('[data-calendar-meetings]')!.click();
  await settle();
  expect(line()!.textContent).toContain('Not shown: Meetings');
  line()!.querySelector('button')!.click();
  await settle();
  expect(line()).toBeNull();
  expect(document.querySelector<HTMLInputElement>('[data-calendar-meetings]')!.checked).toBe(true);
  expect(m.app.view).toBe('calendar');
});

it('the choices beside the meetings narrow the list, and the view says so', async () => {
  const m = await show(MeetingsView, 'meetings', ['narrow']);
  await vi.waitFor(() => expect(m.hub.meetingQueries.length).toBeGreaterThan(0));
  document.querySelector<HTMLInputElement>('[data-office-choice="online"]')!.click();
  await settle();
  const line = document.querySelector('[data-meetings-shown]')!;
  expect(line.textContent).toContain('Showing: ');
  line.querySelector('button')!.click();
  await settle();
  expect(document.querySelector('[data-meetings-shown]')).toBeNull();
  expect(document.querySelector<HTMLInputElement>('[data-office-choice="online"]')!.checked).toBe(false);
});
