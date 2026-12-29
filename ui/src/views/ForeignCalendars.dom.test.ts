// @vitest-environment jsdom
// The calendars of other programs in a DOM: their events in the hour grid, the row of whole days and the month, a switch
// per source that is remembered, what could not be read said with its calendar, the details with an https link only, the
// dialog that adds a file or a link and asks before it takes one away, and nothing of it without the capability.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { CalendarSource, ForeignEvent, ForeignSource } from '../lib/foreignCalendars';
import type { TimeEntryItem } from '../lib/contract';
import CalendarView from './CalendarView.svelte';
import TimeEntryDialog from './TimeEntryDialog.svelte';
import WorktimeView from './WorktimeView.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';
const CAPS = ['meetings', 'meeting', 'meeting_ops', 'time_entries', 'time_ops', 'time_stats', 'time_read_ics'];

const source = (id: string, name: string, more: Partial<CalendarSource> = {}): CalendarSource => ({ id, name, kind: 'file', path: `C:\\${name}.ics`, hint: null, readAt: null, error: null, icon: 'general', released: false, ...more });
function event(id: string, key: string, more: Partial<ForeignEvent> = {}): ForeignEvent {
  return { id: `${id}/${key}`, source: id, sourceName: id === 'a1' ? 'Outlook' : 'Club', key, date: TODAY, all_day: false, start: '09:00', end: '10:00', minutes: 60, type: 'work', title: `Event ${key}`, tags: [], link: null, ...more };
}
const reading = (id: string, name: string, events: ForeignEvent[], more: Partial<ForeignSource> = {}): ForeignSource => ({ id, name, error: null, readAt: new Date('2026-11-20T09:55:00').toISOString(), messages: [], events, ...more });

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
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const TWO: ForeignSource[] = [
  reading('a1', 'Outlook', [event('a1', 'one', { link: 'https://teams.example.com/l/1' }), event('a1', 'two', { start: '09:30', end: '11:00' }), event('a1', 'free', { all_day: true, title: 'Fair' })]),
  reading('b2', 'Club', [event('b2', 'run', { start: '18:00', end: '19:00' })]),
];

async function show(View: typeof CalendarView | typeof WorktimeView = CalendarView, sources = TWO, caps = CAPS, before?: (m: Made) => void, mode?: 'web'): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW, ...(mode ? { mode } : {}) });
  made = m;
  m.hub.capabilities = caps;
  m.hub.doc = snapshot([]);
  m.hub.calendarsDoc = { keyring: true, reader: true, sources: sources.map((s) => source(s.id, s.name)) };
  m.hub.calendarRead = sources;
  before?.(m);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(View, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}
async function week(...args: Parameters<typeof show>): ReturnType<typeof show> {
  const shown = await show(...args);
  shown.root.querySelector(`td[data-day="${TODAY}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
  await until(() => shown.root.querySelector('[data-timegrid]') !== null);
  await settle();
  return shown;
}
const one = <T extends HTMLElement = HTMLElement>(root: HTMLElement, what: string): T => root.querySelector<T>(what)!;
const events = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-foreign-event]')].map((e) => e.dataset.foreignEvent!);
async function click(root: HTMLElement, what: string): Promise<void> {
  one(root, what).click();
  await settle();
}
async function type(root: HTMLElement, field: string, value: string): Promise<void> {
  const input = one<HTMLInputElement>(root, `[data-foreign-field="${field}"]`);
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  await settle();
}

describe('the events of other calendars in the calendar', () => {
  it('stand in a lane of their own, side by side where they overlap, whole days above, each with its calendar in its name', async () => {
    const { m, root } = await week();
    const col = one(root, `[data-col="${TODAY}"]`);
    expect(col.style.getPropertyValue('--foreign')).toBe('40%');
    expect(events(col)).toEqual(['a1/one', 'a1/two', 'b2/run']);
    expect(one(col, '[data-foreign-event="a1/one"]').style.width).toContain('/ 2');
    expect(events(one(root, `[data-allday="${TODAY}"]`))).toEqual(['a1/free']);
    expect(one(col, '[data-foreign-event="b2/run"]').getAttribute('aria-label')).toBe('Event run, 18:00 bis 19:00, Quelle: Club');
    // the week on view was asked, in the zone of this page
    expect(m.hub.calendarAsked.at(-1)).toMatchObject({ from: '2026-11-16', to: '2026-11-22', tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
    // nothing was written
    expect(m.hub.sent).toEqual([]);
  });

  it('stand in the month behind the own tasks and meetings, and count in "+n more"', async () => {
    const many = [reading('a1', 'Outlook', Array.from({ length: 6 }, (_, i) => event('a1', `e${i}`, { start: `1${i}:00`, end: `1${i}:30` })))];
    const { root } = await show(CalendarView, many);
    const cell = one(root, `td[data-day="${TODAY}"]`);
    expect(events(cell)).toEqual(['a1/e0', 'a1/e1', 'a1/e2', 'a1/e3']);
    expect(one(cell, '.more').textContent).toContain('2');
    await click(cell, '.more');
    expect(events(cell)).toHaveLength(6);
  });

  it('go and come with the switch of their source, which is remembered', async () => {
    const { m, root } = await week();
    await click(root, '[data-foreign-show="a1"]');
    expect(events(root)).toEqual(['b2/run']);
    expect(m.app.env.prefs.getItem('tasks-desktop.calendars-hidden')).toBe('["a1"]');
    await click(root, '[data-foreign-show="b2"]');
    expect(events(root)).toEqual([]);
    const asked = m.hub.calendarAsked.length;
    await click(root, '[data-foreign-show="b2"]');
    expect(events(root)).toEqual(['b2/run']);
    // hidden at the start: nothing is asked for it
    expect(m.hub.calendarAsked.length).toBe(asked + 1);
  });

  it('follow the switch and the days on view after a change of the view, there and back', async () => {
    // one app, as in the page: the state the first view made outlives it (a `$derived` of that view would be dead)
    const warned: string[] = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => void warned.push(args.join(' ')));
    try {
      let { m, root } = await week();
      const change = async (View: typeof CalendarView | typeof WorktimeView): Promise<void> => {
        await unmount(mounted!);
        root.remove();
        root = document.createElement('div');
        document.body.append(root);
        mounted = mount(View, { target: root, props: { app: m.app } });
        await settle();
      };
      await change(WorktimeView);
      await click(root, `td[data-day="${TODAY}"]`);
      await until(() => root.querySelector('[data-worktime-plan] [data-timegrid]') !== null);
      await settle();
      const plan = (): string[] => events(one(root, '[data-worktime-plan] [data-timegrid]')).toSorted();
      expect(plan()).toEqual(['a1/free', 'a1/one', 'a1/two', 'b2/run']);
      await click(root, '[data-foreign-show="a1"]');
      expect(plan()).toEqual(['b2/run']);
      // another reading: the events of the day shown now, not those read before
      const next = '2026-11-21';
      m.hub.calendarRead = [TWO[0]!, reading('b2', 'Club', [event('b2', 'later', { date: next })])];
      await click(root, '[data-worktime-plan-next]');
      await until(() => root.querySelector(`[data-worktime-plan="${next}"] [data-timegrid]`) !== null);
      await click(root, '[data-foreign-again]');
      expect(plan()).toEqual(['b2/later']);

      await change(CalendarView);
      expect(events(one(root, `td[data-day="${next}"]`))).toEqual(['b2/later']);
      await click(root, '[data-foreign-show="b2"]');
      expect(events(root)).toEqual([]);
      await click(root, '[data-foreign-show="a1"]');
      expect(events(one(root, `td[data-day="${TODAY}"]`)).toSorted()).toEqual(['a1/free', 'a1/one', 'a1/two']);
      expect(warned.filter((w) => w.includes('derived_inert'))).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('are not asked while every source is hidden', async () => {
    const { m, root } = await show(CalendarView, TWO, CAPS, (x) => x.app.env.prefs.setItem('tasks-desktop.calendars-hidden', '["a1","b2"]'));
    expect(one<HTMLInputElement>(root, '[data-foreign-show="a1"]').checked).toBe(false);
    expect(m.hub.calendarAsked).toEqual([]);
    expect(events(root)).toEqual([]);
  });

  it('say what could not be read, with the age of what is still shown, and what was left out', async () => {
    const { root } = await week(CalendarView, [reading('a1', 'Outlook', [event('a1', 'one')], { error: 'no answer', messages: ['event 3: left out'] }), TWO[1]!]);
    expect(one(root, '[data-foreign-error="a1"]').textContent).toMatch(/Outlook: no answer Du siehst, was .+ gelesen wurde\./);
    expect(one(root, '[data-foreign-messages="a1"]').textContent).toContain('event 3: left out');
    expect(root.querySelector('[data-foreign-error="b2"]')).toBeNull();
    expect(one(root, '[data-foreign-age="b2"]').textContent).toMatch(/^Stand /);
  });

  it('keep what was shown when a reading fails, say so, and are read anew by the button', async () => {
    const { m, root } = await week();
    m.hub.calendarFails = true;
    await click(root, '[data-foreign-again]');
    expect(root.querySelector('[data-foreign-failed]')).not.toBeNull();
    expect(events(root)).toContain('a1/one');
    expect(m.hub.calendarAsked.at(-1)!.refresh).toBe(true);
    m.hub.calendarFails = false;
    await click(root, '[data-foreign-again]');
    expect(root.querySelector('[data-foreign-failed]')).toBeNull();
  });

  it('are nowhere without the capability', async () => {
    const { m, root } = await show(CalendarView, TWO, CAPS.filter((c) => c !== 'time_read_ics'));
    expect(root.querySelector('[data-foreign]')).toBeNull();
    expect(m.hub.calendarAsked).toEqual([]);
  });

  it('stand in the day plan of Worktime as well', async () => {
    const { root } = await show(WorktimeView);
    await until(() => root.querySelector(`[data-day="${TODAY}"]`) !== null);
    if (root.querySelector('[data-worktime-plan]') === null) await click(root, `[data-day="${TODAY}"]`);
    await until(() => root.querySelector('[data-timegrid]') !== null);
    await settle();
    expect(events(one(root, `[data-col="${TODAY}"]`))).toEqual(['a1/one', 'a1/two', 'b2/run']);
  });
});

describe('the symbol and the link of an event', () => {
  const icon = (el: HTMLElement): string | undefined => el.querySelector<SVGElement>('[data-source-icon]')?.dataset.sourceIcon;
  const marked = (m: Made): void => {
    m.hub.calendarsDoc = { keyring: true, reader: true, sources: [source('a1', 'Outlook', { icon: 'outlook' }), source('b2', 'Club')] };
  };

  it('stands before every event, in the grid, the whole days and the month, and has a name of its own in the details', async () => {
    const { root } = await show(CalendarView, TWO, CAPS, marked);
    for (const id of ['a1/one', 'a1/free']) expect(icon(one(root, `[data-foreign-event="${id}"]`)), id).toBe('outlook');
    root.querySelector(`td[data-day="${TODAY}"]`)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true, cancelable: true }));
    await until(() => root.querySelector('[data-timegrid]') !== null);
    for (const id of ['a1/one', 'a1/free']) expect(icon(one(root, `[data-foreign-event="${id}"]`)), id).toBe('outlook');
    expect(icon(one(root, '[data-foreign-event="b2/run"]'))).toBe('general');
    await click(root, '[data-foreign-event="a1/one"]');
    const named = one(root, '[data-foreign-dialog] [data-source-icon]');
    expect([named.getAttribute('role'), named.getAttribute('aria-label')]).toEqual(['img', 'Quelle: Outlook']);
  });

  it('is chosen per source, and set back when the hub does not take it', async () => {
    const { m, root } = await show();
    await click(root, '[data-foreign-manage]');
    const field = one<HTMLSelectElement>(root, '[data-foreign-icon="b2"]');
    const pick = async (value: string): Promise<void> => {
      field.value = value;
      field.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    };
    await pick('zoom');
    expect(m.hub.calendarOrders).toEqual([{ set: 'b2', icon: 'zoom' }]);
    expect(icon(one(root, '[data-foreign-event="b2/run"]'))).toBe('zoom');
    m.hub.setCalendars = () => Promise.reject(new Error('no'));
    await pick('google');
    expect(field.value).toBe('zoom');
    expect(root.querySelector('[data-foreign-refused]')).not.toBeNull();
  });

  it('is released to paired phones per source, off at first, and set back when the hub does not take it', async () => {
    const { m, root } = await show();
    await click(root, '[data-foreign-manage]');
    const box = one<HTMLInputElement>(root, '[data-foreign-phones="b2"]');
    expect([box.checked, one<HTMLInputElement>(root, '[data-foreign-phones="a1"]').checked]).toEqual([false, false]);
    const press = async (): Promise<void> => {
      box.click();
      await settle();
    };
    await press();
    await press();
    await press();
    expect(m.hub.calendarOrders).toEqual(['devices', 'private', 'devices'].map((c) => ({ set: 'b2', class: c })));
    m.hub.setCalendars = () => Promise.reject(new Error('no'));
    await press();
    expect(box.checked).toBe(true);
    expect(root.querySelector('[data-foreign-refused]')).not.toBeNull();
  });

  it('has the link beside it, named with its target; an event without one has none', async () => {
    const { root } = await week();
    const links = [...root.querySelectorAll<HTMLAnchorElement>('[data-foreign-out]')];
    expect(links.map((a) => a.dataset.foreignOut)).toEqual(['a1/one']);
    expect([links[0]!.href, links[0]!.rel, links[0]!.target]).toEqual(['https://teams.example.com/l/1', 'noopener noreferrer', '_blank']);
    expect(links[0]!.getAttribute('aria-label')).toBe('Event one bei teams.example.com öffnen');
    expect(links[0]!.dataset.hint).toContain('teams.example.com');
    // no link within a button
    expect(links[0]!.closest('button')).toBeNull();
  });

  it('is not on an entry taken over', async () => {
    const own = { id: `Zeit/${TODAY}#1`, day: `Zeit/${TODAY}`, area: 'Zeit', date: TODAY, all_day: false, start: '09:00', end: '10:00', minutes: 60, type: 'work', title: 'Event one', tags: [], source: 'ics.outlook', key: 'one', edited: false, etag: 't-1' } as unknown as TimeEntryItem;
    const { root } = await week(CalendarView, TWO, CAPS, (m) => {
      marked(m);
      m.hub.timeItems = [own];
    });
    expect(one(root, '[data-time-entry]').querySelector('[data-source-icon]')).toBeNull();
  });
});

describe('the details of an event', () => {
  it('open with a click, name the calendar and link only to an https address', async () => {
    const { root } = await week();
    await click(root, '[data-foreign-event="a1/one"]');
    const dialog = one<HTMLDialogElement>(root, '[data-foreign-dialog]');
    expect(dialog.open).toBe(true);
    expect(one(dialog, '[data-foreign-from]').textContent).toBe('Outlook');
    const link = one<HTMLAnchorElement>(dialog, '[data-foreign-link]');
    expect([link.href, link.rel, link.target]).toEqual(['https://teams.example.com/l/1', 'noopener noreferrer', '_blank']);
    expect(link.dataset.hint).toContain('teams.example.com');
    await click(dialog, '[data-foreign-details-close]');
    expect(dialog.open).toBe(false);
    await click(root, '[data-foreign-event="b2/run"]');
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('[data-foreign-link]')).toBeNull();
  });
});

describe('an event taken over as an entry', () => {
  const OWN = { id: `Zeit/${TODAY}#1`, day: `Zeit/${TODAY}`, area: 'Zeit', date: TODAY, all_day: false, start: '09:00', end: '10:00', minutes: 60, type: 'work', title: 'Event one', tags: [], source: 'ics.outlook', key: 'one', edited: false, etag: 't-1' } as unknown as TimeEntryItem;
  const chip = (root: HTMLElement, id: string): HTMLElement => one(root, `[data-foreign-event="${id}"]`);
  const button = (root: HTMLElement): HTMLElement => one(root, '[data-foreign-take]');
  const pressT = async (el: HTMLElement, more: KeyboardEventInit = {}): Promise<void> => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true, cancelable: true, ...more }));
    await settle();
  };

  it('opens the form filled, writes only when it is saved, and keeps the name of the event', async () => {
    const { m, root } = await week();
    await click(root, '[data-foreign-event="a1/one"]');
    expect(button(root).getAttribute('aria-disabled')).toBeNull();
    await click(root, '[data-foreign-take]');
    expect(one<HTMLDialogElement>(root, '[data-foreign-dialog]').open).toBe(false);
    expect(m.app.timeDraft).toMatchObject({ entry: null, form: { date: TODAY, start: '09:00', end: '10:00', title: 'Event one', allDay: false }, origin: { source: 'ics.outlook', key: 'one', date: TODAY } });
    expect(m.hub.sent).toEqual([]);

    const form = mount(TimeEntryDialog, { target: root, props: { app: m.app } });
    await settle();
    expect(one(root, '[data-time-origin]').textContent).toContain('ics.outlook');
    m.app.timeDraft!.form.area = 'Zeit';
    one(root, '[data-time-dialog] form').dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    await settle();
    void unmount(form);
    expect(m.hub.sent).toHaveLength(1);
    expect(m.hub.sent[0]!.ops).toEqual([expect.objectContaining({ op: 'time_add', date: TODAY, entry: { start: '09:00', end: '10:00', type: 'work', title: 'Event one', source: 'ics.outlook', key: 'one' } })]);
  });

  it('keeps no name of the event when it is saved for another day', async () => {
    const { m, root } = await week();
    await pressT(chip(root, 'a1/one'));
    const { form, origin } = m.app.timeDraft!;
    await m.app.saveTimeEntry({ ...form, area: 'Zeit', date: '2026-11-19' }, null, origin);
    expect(m.hub.sent[0]!.ops[0]).toEqual({ op: 'time_add', area: 'Zeit', date: '2026-11-19', entry: { start: '09:00', end: '10:00', type: 'work', title: 'Event one' } });
  });

  it('goes by the key t on the event as well, not as the end of a chord of the page', async () => {
    const { m, root } = await week();
    chip(root, 'a1/one').dispatchEvent(new KeyboardEvent('keydown', { key: 'g', bubbles: true, cancelable: true }));
    await pressT(chip(root, 'a1/one'));
    await pressT(chip(root, 'a1/one'), { ctrlKey: true });
    expect(m.app.timeDraft).toBeNull();
    await pressT(chip(root, 'a1/one'));
    expect(m.app.timeDraft?.origin?.key).toBe('one');
  });

  it('is refused for a whole day, with the reason where the keyboard reaches it', async () => {
    const { m, root } = await week();
    await pressT(chip(root, 'a1/free'));
    expect(m.app.timeDraft).toBeNull();
    expect(one<HTMLDialogElement>(root, '[data-foreign-dialog]').open).toBe(true);
    expect(button(root).getAttribute('aria-disabled')).toBe('true');
    expect((button(root) as HTMLButtonElement).disabled).toBe(false);
    expect(button(root).dataset.hint).toContain('ganztägig');
    expect(one(root, '[data-foreign-why]').textContent).toBe(button(root).dataset.hint);
    await click(root, '[data-foreign-take]');
    expect(m.app.timeDraft).toBeNull();
  });

  it('is not offered twice: drawn as taken, said, and refused', async () => {
    const { m, root } = await week(CalendarView, TWO, CAPS, (x) => (x.hub.timeItems = [OWN]));
    expect(chip(root, 'a1/one').classList.contains('taken')).toBe(true);
    expect(chip(root, 'a1/one').getAttribute('aria-label')).toContain('schon einer deiner Einträge');
    expect(chip(root, 'a1/two').classList.contains('taken')).toBe(false);
    await pressT(chip(root, 'a1/one'));
    expect(m.app.timeDraft).toBeNull();
    expect(button(root).dataset.hint).toContain('schon einer deiner Einträge');
    await click(root, '[data-foreign-take]');
    expect(m.app.timeDraft).toBeNull();
  });

  it('waits for the entries of the day, and says when they cannot be read', async () => {
    const { m, root } = await week();
    m.hub.timeEntries = () => Promise.reject(new Error('no'));
    await click(root, '[data-foreign-event="a1/one"]');
    expect(button(root).getAttribute('aria-disabled')).toBe('true');
    expect(one(root, '[data-foreign-why]').textContent).toContain('ließen sich nicht lesen');
  });

  it('is not there where entries cannot be written', async () => {
    const { m, root } = await week(CalendarView, TWO, CAPS.filter((c) => c !== 'time_ops'));
    await click(root, '[data-foreign-event="a1/one"]');
    expect(root.querySelector('[data-foreign-take]')).toBeNull();
    expect(chip(root, 'a1/one').getAttribute('aria-keyshortcuts')).toBeNull();
    expect(m.app.timeDraft).toBeNull();
  });
});

describe('the dialog of the sources', () => {
  async function dialog(): Promise<{ m: Made; root: HTMLElement; box: HTMLDialogElement }> {
    const shown = await show();
    await click(shown.root, '[data-foreign-manage]');
    const box = one<HTMLDialogElement>(shown.root, '[data-foreign-sources]');
    expect(box.open).toBe(true);
    return { ...shown, box };
  }

  it('adds a file, says a wrong field first and takes the focus there', async () => {
    const { m, box } = await dialog();
    await click(box, '[data-foreign-add]');
    expect(document.activeElement).toBe(one(box, '[data-foreign-field="name"]'));
    await type(box, 'name', ' Team ');
    await type(box, 'path', 'team.ics');
    await click(box, '[data-foreign-add]');
    expect(document.activeElement).toBe(one(box, '[data-foreign-field="path"]'));
    expect(one(box, '[data-foreign-problem]').getAttribute('role')).toBe('alert');
    expect(m.hub.calendarOrders).toEqual([]);
    await type(box, 'path', 'C:\\cal\\team.ics');
    const asked = m.hub.calendarAsked.length;
    await click(box, '[data-foreign-add]');
    expect(m.hub.calendarOrders).toEqual([{ name: 'Team', path: 'C:\\cal\\team.ics', icon: 'general' }]);
    expect(one(box, '[data-foreign-added]').textContent).toContain('Team');
    expect(box.querySelectorAll('[data-foreign-source]')).toHaveLength(3);
    expect(m.hub.calendarAsked.length).toBe(asked + 1);
  });

  it('adds a link, which is gone from the page afterwards', async () => {
    const { m, root, box } = await dialog();
    await click(box, '[data-foreign-kind="link"]');
    expect(one<HTMLInputElement>(box, '[data-foreign-field="link"]').autocomplete).toBe('off');
    await type(box, 'name', 'Team');
    await type(box, 'link', 'webcal://calendar.example.org/secret.ics');
    await click(box, '[data-foreign-add]');
    expect(m.hub.calendarOrders).toEqual([{ name: 'Team', link: 'webcal://calendar.example.org/secret.ics', icon: 'general' }]);
    expect(one<HTMLInputElement>(box, '[data-foreign-field="link"]').value).toBe('');
    // typed and not added: gone when the dialog is closed
    await type(box, 'link', 'https://calendar.example.org/other.ics');
    await click(box, '[data-foreign-close]');
    await click(root, '[data-foreign-manage]');
    expect(one<HTMLInputElement>(box, '[data-foreign-field="link"]').value).toBe('');
  });

  it('shows what the hub refuses and keeps the fields', async () => {
    const { box } = await dialog();
    await type(box, 'name', 'FAILS');
    await type(box, 'path', 'C:\\cal\\team.ics');
    await click(box, '[data-foreign-add]');
    expect(one(box, '[data-foreign-refused]').textContent).toContain('8 calendar sources');
    expect(one<HTMLInputElement>(box, '[data-foreign-field="path"]').value).toBe('C:\\cal\\team.ics');
  });

  it('asks before it takes one away, and its events are gone at once', async () => {
    const { m, root, box } = await dialog();
    await click(box, '[data-foreign-remove="a1"]');
    expect(document.activeElement).toBe(one(box, '[data-foreign-keep]'));
    await click(box, '[data-foreign-keep]');
    expect(m.hub.calendarOrders).toEqual([]);
    expect(document.activeElement).toBe(one(box, '[data-foreign-remove="a1"]'));
    await click(box, '[data-foreign-remove="a1"]');
    m.hub.calendarFails = true;
    await click(box, '[data-foreign-sure]');
    expect(m.hub.calendarOrders).toEqual([{ remove: 'a1' }]);
    expect(events(root)).toEqual(['b2/run']);
  });

  it('offers no link on a system without a keyring', async () => {
    const { m, root } = await show(CalendarView, [], CAPS, (x) => (x.hub.calendarsDoc = { keyring: false, reader: true, sources: [] }));
    await click(root, '[data-foreign-manage]');
    expect(one<HTMLInputElement>(root, '[data-foreign-kind="link"]').disabled).toBe(true);
    expect(root.querySelector('[data-foreign-no-keyring]')).not.toBeNull();
    expect(root.querySelector('[data-foreign-none]')).not.toBeNull();
    expect(m.hub.calendarAsked).toEqual([]);
  });
});

describe('an event taken over as a meeting', () => {
  const MEET = [...CAPS, 'meeting_source'];
  const button = (root: HTMLElement): HTMLElement => one(root, '[data-foreign-meet]');
  const exists = { kind: 'tasks.result', ok: false, dry_run: true, results: [{ n: 1, op: 'meeting_new', ok: false, error: { code: 'exists', message: 'taken', retryable: false, details: { id: 'lib.nvim/MEETINGS/one', source: 'one' } } }] };

  it('opens the form of a new meeting, filled, and writes nothing by itself', async () => {
    const { m, root } = await week(CalendarView, TWO, MEET);
    await click(root, '[data-foreign-event="a1/one"]');
    expect(button(root).textContent).toBe('Als Meeting übernehmen …');
    await click(root, '[data-foreign-meet]');
    expect(one<HTMLDialogElement>(root, '[data-foreign-dialog]').open).toBe(false);
    expect(m.app.meetingDraft).toMatchObject({ title: 'Event one', date: TODAY, time: '09:00', endMode: 'duration', duration: '60m', online: 'https://teams.example.com/l/1', source: 'one' });
    expect(m.hub.sent.length).toBeGreaterThan(0);
    expect(m.hub.sent.every((r) => r.dry_run === true)).toBe(true);
    // what is asked and what is made carry the key of the event
    expect(m.hub.sent[0]!.ops[0]).toMatchObject({ op: 'meeting_new', fields: { source: 'one', date: TODAY } });
  });

  it('opens the meeting that was made from it before', async () => {
    const { m, root } = await week(CalendarView, TWO, MEET);
    m.hub.next_ops = exists as never;
    await click(root, '[data-foreign-event="a1/one"]');
    expect(button(root).textContent).toBe('Meeting öffnen');
    await click(root, '[data-foreign-meet]');
    expect(m.app.meetingOpen).toBe('lib.nvim/MEETINGS/one');
    expect(m.app.meetingDraft).toBeNull();
  });

  it('is not offered by an engine that does not know where a meeting is from', async () => {
    const { m, root } = await week();
    await click(root, '[data-foreign-event="a1/one"]');
    expect(root.querySelector('[data-foreign-meet]')).toBeNull();
    expect(m.hub.sent).toEqual([]);
  });
});

// The web variant: no hub, a file chosen in the browser (web/calendar-files.ts).
describe('the calendars of a page without a hub', () => {
  const PICK = (m: Made): void => {
    m.hub.calendarsDoc = { ...m.hub.calendarsDoc!, keyring: false, pick: true };
  };
  const FILE = [...CAPS, 'calendar_files'];
  const at = (days: number): string => new Date(NOW - days * 86_400_000).toISOString();

  it('are offered only where the browser can keep a file', async () => {
    const { m, root } = await show(CalendarView, TWO, CAPS, PICK, 'web');
    expect(m.app.canCalendars).toBe(false);
    expect(root.querySelector('[data-foreign]')).toBeNull();
  });

  it('are added with a name and the choice of the browser, without a path or a link', async () => {
    const { m, root } = await show(CalendarView, [], FILE, PICK, 'web');
    await click(root, '[data-foreign-manage]');
    expect(root.querySelector('[data-foreign-kind]')).toBeNull();
    expect(root.querySelector('[data-foreign-field="path"]')).toBeNull();
    expect(root.querySelector('[data-foreign-no-keyring]')).toBeNull();
    expect(one(root, '[data-foreign-add]').textContent).toBe('Datei wählen …');
    // without a name the choice is not opened
    await click(root, '[data-foreign-add]');
    expect(m.hub.calendarOrders).toEqual([]);
    expect(one(root, '[data-foreign-problem]').textContent).toContain('1 bis 60');
    await type(root, 'name', 'Outlook');
    await click(root, '[data-foreign-add]');
    expect(m.hub.calendarOrders).toEqual([{ name: 'Outlook', pick: true, icon: 'general' }]);
    expect(one(root, '[data-foreign-source]').textContent).toContain('chosen.ics');
    // no phone is paired with a page without a hub
    expect(root.querySelector('[data-foreign-phones]')).toBeNull();
  });

  it('say in the language of the page why a file was not taken, and nothing when the choice was closed', async () => {
    const { m, root } = await show(CalendarView, [], FILE, PICK, 'web');
    m.hub.calendarRefusals = { Inside: 'in_vault', Closed: 'cancelled', Other: 'not_saved' };
    await click(root, '[data-foreign-manage]');
    await type(root, 'name', 'Inside');
    await click(root, '[data-foreign-add]');
    expect(one(root, '[data-foreign-refused]').textContent).toContain('im geöffneten Ordner');
    await type(root, 'name', 'Closed');
    await click(root, '[data-foreign-add]');
    expect(root.querySelector('[data-foreign-refused]')).toBeNull();
    expect(one<HTMLInputElement>(root, '[data-foreign-field="name"]').value).toBe('Closed');
    await type(root, 'name', 'Other');
    await click(root, '[data-foreign-add]');
    expect(one(root, '[data-foreign-refused]').textContent).toBe('said by the hub');
  });

  it('show how old the file is, and mark one of a week or more', async () => {
    const { root } = await show(CalendarView, [reading('a1', 'Outlook', [], { readAt: null, fileAt: at(1) }), reading('b2', 'Club', [], { readAt: null, fileAt: at(17) })], FILE, PICK, 'web');
    const fresh = one(root, '[data-foreign-file-age="a1"]');
    expect(fresh.textContent).toContain('Datei vom 19.11.2026');
    expect(fresh.classList.contains('warn')).toBe(false);
    const old = one(root, '[data-foreign-file-age="b2"]');
    expect(old.textContent).toContain('17 Tage alt');
    expect(old.classList.contains('warn')).toBe(true);
  });

  it('say that the browser wants to be asked, and "Read again" asks', async () => {
    const { m, root } = await show(CalendarView, [reading('a1', 'Outlook', [], { readAt: null, access: true, error: 'the browser wants to be asked' })], FILE, PICK, 'web');
    expect(one(root, '[data-foreign-access="a1"]').textContent).toContain('Neu lesen');
    expect(root.querySelector('[data-foreign-error]')).toBeNull();
    await click(root, '[data-foreign-again]');
    expect(m.hub.calendarAsked.at(-1)?.refresh).toBe(true);
  });
});
