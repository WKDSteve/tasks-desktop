// @vitest-environment jsdom
// The dialog "Calendar file" in a DOM: it starts with busy titles, says a wrong field before anything is sent and takes
// the focus there, keeps the target before it has the file written, shows the refusal of the hub, writes nothing while
// the target was refused, and forgets the target; the button of Worktime is there only where a hub can write.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import { NEW_TARGET, type TimeExportState } from '../lib/timeExport';
import { timeExportTexts } from '../lib/timeExportTexts';
import TimeExportDialog from './TimeExportDialog.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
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

const SET: TimeExportState = { target: { folder: 'C:\\Export', file: 'w.ics', back: 5, ahead: 6, titles: 'full', auto: true }, last: null, chosen: [] };

async function dialog(doc: TimeExportState | null = { target: null, last: null, chosen: [] }): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.timeExportDoc = doc;
  await m.app.start(null);
  await settle();
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimeExportDialog, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
  await settle();
  return { m, root };
}

const field = (root: HTMLElement, name: string) => root.querySelector<HTMLInputElement>(`form [data-time-export-field="${name}"], form [data-time-window-field="${name}"]`)!;
function type(root: HTMLElement, name: string, value: string): void {
  field(root, name).value = value;
  field(root, name).dispatchEvent(new Event('input', { bubbles: true }));
}
async function click(root: HTMLElement, name: string): Promise<void> {
  root.querySelector<HTMLButtonElement>(`[data-time-export-${name}]`)!.click();
  await settle();
}

describe('the dialog of the calendar file', () => {
  it('starts with busy titles and writes after the target is kept', async () => {
    const { m, root } = await dialog();
    expect(root.querySelector<HTMLInputElement>('[data-time-window-titles="busy"]')!.checked).toBe(true);
    expect(root.querySelector('[data-time-export-remove]')).toBeNull();
    type(root, 'folder', ' C:\\Export ');
    await click(root, 'write');
    expect(m.hub.timeExportOrders).toEqual([{ target: { ...NEW_TARGET, folder: 'C:\\Export' } }, { write: true }]);
    expect(root.querySelector('[data-time-export-written]')!.textContent).toContain(timeExportTexts.t(m.app.lang, 'time_export.open', { n: 1 }));
  });

  it('keeps without writing', async () => {
    const { m, root } = await dialog();
    type(root, 'folder', '/home/me/out');
    await click(root, 'save');
    expect(m.hub.timeExportOrders).toHaveLength(1);
    expect(root.querySelector('[data-time-export-written]')).toBeNull();
  });

  it('shows the target of the hub', async () => {
    const { root } = await dialog(SET);
    expect(field(root, 'folder').value).toBe('C:\\Export');
    expect(field(root, 'back').value).toBe('5');
    expect(root.querySelector<HTMLInputElement>('[data-time-window-titles="full"]')!.checked).toBe(true);
    expect(root.querySelector<HTMLInputElement>('[data-time-export-auto]')!.checked).toBe(true);
  });

  it('says a wrong field, goes there and sends nothing; an emptied number is no zero', async () => {
    const { m, root } = await dialog(SET);
    type(root, 'back', '');
    await click(root, 'write');
    expect(m.hub.timeExportOrders).toEqual([]);
    expect(document.activeElement).toBe(field(root, 'back'));
    expect(field(root, 'back').getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('[role="alert"]')!.textContent).toBe(timeExportTexts.t(m.app.lang, 'time_export.bad.back'));
  });

  it('shows why the hub refused the target, and has nothing written then', async () => {
    const { m, root } = await dialog();
    type(root, 'folder', 'C:\\gone');
    await click(root, 'write');
    expect(m.hub.timeExportOrders).toHaveLength(1);
    expect(root.querySelector('[data-time-export-failed]')!.textContent).toBe('the folder is not there');
  });

  it('shows a writing that failed as the hub says it', async () => {
    const { root } = await dialog({ ...SET, last: { at: '2026-03-02T08:00:00Z', error: 'the folder is not there', count: 0, open: 0, truncated: false } });
    expect(root.querySelector('[data-time-export-error]')!.textContent).toMatch(/the folder is not there/);
  });

  it('forgets the target', async () => {
    const { m, root } = await dialog(SET);
    await click(root, 'remove');
    expect(m.hub.timeExportOrders).toEqual([{ remove: true }]);
    expect(field(root, 'folder').value).toBe('');
    expect(root.querySelector('[data-time-export-remove]')).toBeNull();
  });

  it('offers nothing to press when the hub could not say where the file goes', async () => {
    const { m, root } = await dialog(null);
    expect(root.querySelector<HTMLButtonElement>('[data-time-export-write]')!.disabled).toBe(true);
    expect(root.querySelector('[data-time-export-state]')!.textContent).toContain(timeExportTexts.t(m.app.lang, 'time_export.unread'));
  });
});

describe('the address on this PC', () => {
  const shown = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-time-feed-address]')?.value ?? null;
  const press = async (root: HTMLElement, name: string): Promise<void> => {
    root.querySelector<HTMLButtonElement>(`[data-time-feed-${name}]`)!.click();
    await settle();
  };

  it('is off, goes on with busy titles, and is shown then', async () => {
    const { m, root } = await dialog();
    expect(root.querySelector('[data-time-feed-state]')!.textContent).toContain(timeExportTexts.t(m.app.lang, 'time_feed.off'));
    await press(root, 'on');
    expect(m.hub.timeFeedOrders).toEqual([{ on: { back: 30, ahead: 90, titles: 'busy' } }]);
    expect(shown(root)).toBe('http://127.0.0.1:41000/feed/1.ics');
    // what to do with it is said where it is shown
    expect(root.querySelector('[data-time-feed-outlook]')!.textContent).toBe(timeExportTexts.t(m.app.lang, 'time_feed.outlook'));
    await press(root, 'renew');
    expect(shown(root)).toBe('http://127.0.0.1:41000/feed/2.ics');
    await press(root, 'off');
    expect(shown(root)).toBeNull();
    expect(root.querySelector('[data-time-feed-on]')).not.toBeNull();
  });

  it('does not show the address of a feed that was on before it is asked for', async () => {
    const m = make({ token: 't' });
    made = m;
    m.hub.timeFeedDoc = { feed: { back: 1, ahead: 2, titles: 'full' }, keyring: true, error: 'the port is taken', asked: null, address: null, netAddress: null, net: null, chosen: [] };
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(TimeExportDialog, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
    await settle();
    expect(shown(root)).toBeNull();
    expect(root.querySelector('[data-time-feed-error]')!.textContent).toContain('the port is taken');
    expect(root.querySelector<HTMLInputElement>('[data-time-feed] [data-time-window-field="back"]')!.value).toBe('1');
    await press(root, 'show');
    expect(shown(root)).toMatch(/^http:/);
  });

  it('says a wrong window and sends nothing', async () => {
    const { m, root } = await dialog();
    const back = root.querySelector<HTMLInputElement>('[data-time-feed] [data-time-window-field="back"]')!;
    back.value = '400';
    back.dispatchEvent(new Event('input', { bubbles: true }));
    await press(root, 'on');
    expect(m.hub.timeFeedOrders).toEqual([]);
    expect(document.activeElement).toBe(back);
    expect(root.querySelector('[data-time-feed-problem]')).not.toBeNull();
  });

  it('has nothing to switch on without a keyring, and is not there without the route', async () => {
    const m = make({ token: 't' });
    made = m;
    m.hub.timeFeedDoc = { feed: null, keyring: false, error: null, asked: null, address: null, netAddress: null, net: null, chosen: [] };
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(TimeExportDialog, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
    await settle();
    expect(root.querySelector('[data-time-feed-on]')).toBeNull();
    await unmount(mounted);
    m.hub.timeFeedDoc = null;
    mounted = mount(TimeExportDialog, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
    await settle();
    expect(root.querySelector('[data-time-feed]')).toBeNull();
  });
});

describe('the choice of the calendar', () => {
  const withCalendars = async (): Promise<{ m: Made; root: HTMLElement }> => {
    const m = make({ token: 't' });
    made = m;
    m.hub.capabilities = ['time_entries', 'time_export_ics', 'time_export_calendars'];
    m.hub.timeExportDoc = SET;
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(TimeExportDialog, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
    await settle();
    return { m, root };
  };
  const pick = (root: HTMLElement, calendar: string): void => root.querySelector<HTMLInputElement>(`[data-calendar-choice="${calendar}"]`)!.click();
  const said = (root: HTMLElement, calendar: string): string => root.querySelector(`[data-calendar-state="${calendar}"]`)?.textContent ?? '';

  it('is there only where the engine writes the others', async () => {
    const { root } = await dialog();
    expect(root.querySelector('[data-calendar-choice]')).toBeNull();
  });

  it('begins with the work time as it is set, and every other calendar is off, busy and in a file of its own', async () => {
    const { m, root } = await withCalendars();
    expect(root.querySelector<HTMLInputElement>('[data-calendar-choice="work"]')!.checked).toBe(true);
    expect(field(root, 'folder').value).toBe('C:\\Export');
    expect(said(root, 'work')).toContain(timeExportTexts.t(m.app.lang, 'calendar.state.file'));
    for (const calendar of ['tasks', 'meetings', 'study']) {
      expect(said(root, calendar)).toBe('');
      pick(root, calendar);
      await settle();
      expect(field(root, 'folder').value).toBe('');
      expect(field(root, 'file').value).toBe(`${calendar}.ics`);
      expect(root.querySelector<HTMLInputElement>('form [data-time-window-titles="busy"]')!.checked).toBe(true);
      expect(root.querySelector('[data-time-feed-on]')).not.toBeNull();
    }
    expect(m.hub.timeExportOrders).toEqual([]);
    expect(m.hub.timeFeedOrders).toEqual([]);
  });

  it('sets up the calendar that is picked and says it beside its name', async () => {
    const { m, root } = await withCalendars();
    pick(root, 'tasks');
    await settle();
    type(root, 'folder', 'C:\\Export');
    await click(root, 'write');
    root.querySelector<HTMLButtonElement>('[data-time-feed-on]')!.click();
    await settle();
    expect(m.hub.timeExportCalendars).toEqual(['tasks', 'tasks']);
    expect(m.hub.timeFeedCalendars).toEqual(['tasks']);
    expect(said(root, 'tasks')).toContain(timeExportTexts.t(m.app.lang, 'calendar.state.file'));
    expect(said(root, 'tasks')).toContain(timeExportTexts.t(m.app.lang, 'calendar.state.address'));
    // the address of one calendar is not shown under another
    pick(root, 'study');
    await settle();
    expect(root.querySelector('[data-time-feed-address]')).toBeNull();
    expect(said(root, 'study')).toBe('');
    expect(m.hub.timeExportDoc).toEqual(SET);
  });

  it('leaves an order that is on its way with the calendar it was given for', async () => {
    const { m, root } = await withCalendars();
    pick(root, 'meetings');
    await settle();
    type(root, 'folder', 'C:\\Export');
    const set = m.hub.setTimeExport;
    let go: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (go = resolve));
    m.hub.setTimeExport = async (...order) => {
      if (m.hub.timeExportOrders.length === 0) await held;
      return set(...order);
    };
    root.querySelector<HTMLButtonElement>('[data-time-export-write]')!.click();
    await settle();
    pick(root, 'study');
    await settle();
    go();
    await settle();
    expect(m.hub.timeExportOrders.map((o) => Object.keys(o)[0])).toEqual(['target', 'write']);
    expect(m.hub.timeExportCalendars).toEqual(['meetings', 'meetings']);
    expect(field(root, 'file').value).toBe('study.ics');
    expect(said(root, 'meetings')).not.toBe('');
  });
});

describe('the button of Worktime', () => {
  it('is offered only with the capability of the engine, and never in the web variant', async () => {
    const m = make({ token: 't' });
    made = m;
    m.hub.capabilities = ['time_entries', 'time_stats'];
    await m.app.start(null);
    expect(m.app.canExportTime).toBe(false);
    m.app.stop();
    const n = make({ token: 't' });
    made = n;
    n.hub.capabilities = ['time_entries', 'time_stats', 'time_export_ics'];
    await n.app.start(null);
    expect(n.app.canExportTime).toBe(true);
    Object.defineProperty(n.app, 'mode', { value: 'web' });
    expect(n.app.canExportTime).toBe(false);
  });
});
