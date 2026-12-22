// @vitest-environment jsdom
// Options, "Calendar address": the local network is a word of its own. It is offered only once the address is on, a
// choice alone opens nothing, the button does; it can be taken back; and the dialog of Worktime does not offer it.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import type { TimeFeedState } from '../lib/timeFeed';
import CalendarAddressDialog from './CalendarAddressDialog.svelte';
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

async function show(change: Partial<TimeFeedState> = {}, component: typeof CalendarAddressDialog = CalendarAddressDialog): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.timeFeedDoc = { ...m.hub.timeFeedDoc!, ...change };
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(component, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
  await settle();
  return { m, root };
}

const press = async (root: HTMLElement, selector: string): Promise<void> => {
  root.querySelector<HTMLElement>(selector)!.click();
  await settle();
};
const net = (root: HTMLElement) => root.querySelector<HTMLInputElement>('[data-time-feed-address="net"]')?.value ?? null;
const feed = { back: 30, ahead: 90, titles: 'busy' } as const;

describe('the calendar address in the local network', () => {
  it('is not offered before the address is on, and nothing is chosen then', async () => {
    const { m, root } = await show();
    expect(root.querySelector('[data-time-feed-net-choice]')).toBeNull();
    await press(root, '[data-time-feed-on]');
    expect(root.querySelector<HTMLInputElement>('[data-time-feed-net-choice=""]')!.checked).toBe(true);
    expect(net(root)).toBeNull();
    expect(m.hub.timeFeedOrders).toHaveLength(1);
  });

  it('opens with the button, not with the choice, and closes again', async () => {
    const { m, root } = await show({ feed });
    expect(root.querySelector<HTMLButtonElement>('[data-time-feed-net-save]')!.disabled).toBe(true);
    await press(root, '[data-time-feed-net-choice="192.168.1.5"]');
    expect(m.hub.timeFeedOrders).toEqual([]);
    await press(root, '[data-time-feed-net-save]');
    expect(m.hub.timeFeedOrders).toEqual([{ net: '192.168.1.5' }]);
    expect(net(root)).toMatch(/^http:\/\/192\.168\.1\.5:/);
    expect(root.querySelector('[data-time-feed-net-on]')!.textContent).toContain('192.168.1.5');
    await press(root, '[data-time-feed-net-choice=""]');
    await press(root, '[data-time-feed-net-save]');
    expect(m.hub.timeFeedOrders.at(-1)).toEqual({ net: null });
    expect(net(root)).toBeNull();
  });

  it('keeps an address this PC does not have now as the choice, and says why it does not answer', async () => {
    const { root } = await show({ feed, net: { at: '10.0.0.7', choices: [], error: 'this PC does not have it', elsewhere: false, listening: false } });
    expect(root.querySelector<HTMLInputElement>('[data-time-feed-net-choice="10.0.0.7"]')!.checked).toBe(true);
    expect(root.querySelector('[data-time-feed-net-error]')!.textContent).toContain('this PC does not have it');
  });

  it('says that it was chosen in another network, and is opened to this one with the button alone', async () => {
    const { m, root } = await show({
      feed,
      net: { at: '192.168.1.5', choices: [{ address: '192.168.1.5', name: 'WLAN' }], error: 'not chosen here', elsewhere: true, listening: false },
    });
    expect(root.querySelector('[data-time-feed-net-elsewhere]')!.textContent).toContain('192.168.1.5');
    expect(root.querySelector('[data-time-feed-net-error]')).toBeNull();
    await press(root, '[data-time-feed-net-save]');
    expect(m.hub.timeFeedOrders).toEqual([{ net: '192.168.1.5' }]);
    expect(root.querySelector('[data-time-feed-net-elsewhere]')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-time-feed-net-save]')!.disabled).toBe(true);
  });

  it('is not said to answer while its listener holds no port', async () => {
    const { root } = await show({ feed, net: { at: '192.168.1.5', choices: [{ address: '192.168.1.5', name: 'WLAN' }], error: null, elsewhere: false, listening: false } });
    expect(root.querySelector('[data-time-feed-net-on]')).toBeNull();
    expect(root.querySelector('[data-time-feed-net-wait]')).not.toBeNull();
  });

  it('is not offered by a hub that answers on this PC only, nor in the dialog of Worktime', async () => {
    const { root } = await show({ feed, net: null });
    expect(root.querySelector('[data-time-feed]')).not.toBeNull();
    expect(root.querySelector('[data-time-feed-net]')).toBeNull();
    await unmount(mounted!);
    made!.app.stop();
    const other = await show({ feed }, TimeExportDialog);
    expect(other.root.querySelector('[data-time-feed]')).not.toBeNull();
    expect(other.root.querySelector('[data-time-feed-net]')).toBeNull();
  });

  it('is opened for one calendar, and the others stay on this PC', async () => {
    const m = make({ token: 't' });
    made = m;
    m.hub.capabilities = ['time_entries', 'time_export_ics', 'time_export_calendars'];
    m.hub.timeFeedDoc = { ...m.hub.timeFeedDoc!, feed };
    await m.app.start(null);
    const root = document.createElement('div');
    document.body.append(root);
    mounted = mount(CalendarAddressDialog, { target: root, props: { app: m.app, open: true, onclose: () => undefined } });
    await settle();
    await press(root, '[data-calendar-choice="meetings"]');
    expect(root.querySelector('[data-time-feed-net-choice]')).toBeNull();
    await press(root, '[data-time-feed-on]');
    await press(root, '[data-time-feed-net-choice="192.168.1.5"]');
    await press(root, '[data-time-feed-net-save]');
    expect(m.hub.timeFeedCalendars).toEqual(['meetings', 'meetings']);
    expect(net(root)).toMatch(/^http:\/\/192\.168\.1\.5:/);
    await press(root, '[data-calendar-choice="work"]');
    expect(root.querySelector<HTMLInputElement>('[data-time-feed-net-choice=""]')!.checked).toBe(true);
    expect(net(root)).toBeNull();
  });
});
