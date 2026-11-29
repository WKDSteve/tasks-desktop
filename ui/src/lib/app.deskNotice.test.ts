import { describe, expect, it } from 'vitest';
import { make, snapshot } from './appDouble';
import type { NoticePermission, Notifier } from './deskNotice';
import { task } from './fixtures';

/** A moment of the local day of 2026-11-28 in ms. */
const at = (hh: number, mm: number): number => new Date(2026, 10, 28, hh, mm, 0).getTime();

/** A notifier that records what it was asked and answers the permission it is given. */
function fakeNotifier(permission: NoticePermission, answer: NoticePermission = permission) {
  const shown: { title: string; body: string; tag: string; click: () => void }[] = [];
  let asked = 0;
  let current = permission;
  const notifier: Notifier = {
    permission: () => current,
    request: async () => {
      asked += 1;
      current = answer;
      return answer;
    },
    show: (title, body, tag, click) => void shown.push({ title, body, tag, click }),
  };
  return { notifier, shown, asked: () => asked };
}

async function ready(opts: { now: number; permission?: NoticePermission; answer?: NoticePermission; prefs?: Map<string, string> }) {
  const n = fakeNotifier(opts.permission ?? 'granted', opts.answer);
  // `now` of the double is read at every call from this object: a test moves the clock by setting `clock.now`.
  const clock = { token: 't', now: opts.now, notify: n.notifier, ...(opts.prefs ? { prefs: opts.prefs } : {}) };
  const m = make(clock);
  m.hub.doc = snapshot([
    task('pub/call', { title: 'Call Anna', remind: '2026-11-28', remind_at: '11:00' } as never),
    task('pub/day', { title: 'Look at the CI', remind: '2026-11-20' } as never),
    task('pub/later', { title: 'Next week', remind: '2026-12-05' } as never),
  ]);
  await m.app.start(null);
  m.app.stop();
  return { ...m, n, clock };
}

describe('the system notice for a due reminder', () => {
  it('is off until it is switched on, and tells nothing then', async () => {
    const { app, n } = await ready({ now: at(11, 5) });
    expect(app.deskNotice).toBe(false);
    app.tellDueReminders();
    expect(n.shown).toEqual([]);
  });

  it('asks the browser for the permission when it is switched on, and tells what is due at once', async () => {
    const { app, n } = await ready({ now: at(11, 5), permission: 'default', answer: 'granted' });
    await app.setDeskNotice(true);
    expect(n.asked()).toBe(1);
    expect(app.deskNotice).toBe(true);
    expect(n.shown.map((s) => s.tag).sort()).toEqual([`at|pub/call`, `day|2026-11-28`]);
    const own = n.shown.find((s) => s.tag === 'at|pub/call')!;
    expect(own.title).toBe('Call Anna');
    const day = n.shown.find((s) => s.tag.startsWith('day|'))!;
    expect(day.title).toBe('Fällige Erinnerungen: 1');
    expect(day.body).toBe('Look at the CI');
  });

  it('tells each reminder once, also across a page that is opened again', async () => {
    const prefs = new Map<string, string>();
    const first = await ready({ now: at(11, 5), prefs });
    await first.app.setDeskNotice(true);
    first.app.tellDueReminders();
    expect(first.n.shown).toHaveLength(2);
    // The page is opened again with the same prefs: the day is remembered.
    const again = await ready({ now: at(11, 40), prefs });
    expect(again.app.deskNotice).toBe(true);
    again.app.tellDueReminders();
    expect(again.n.shown).toEqual([]);
  });

  it('does not tell twice when a second tab of the page has told it meanwhile (the prefs are shared)', async () => {
    const prefs = new Map([['tasks-desktop.desk-notice', 'on']]);
    // Both tabs look early in the morning: nothing is due yet for either.
    const a = await ready({ now: at(7, 0), prefs });
    const b = await ready({ now: at(7, 0), prefs });
    a.app.tellDueReminders();
    b.app.tellDueReminders();
    expect([a.n.shown.length, b.n.shown.length]).toEqual([0, 0]);
    // The reminders come due: the first tab to look tells them, the second finds them told.
    a.clock.now = at(11, 5);
    b.clock.now = at(11, 5);
    a.app.tellDueReminders();
    expect(a.n.shown).toHaveLength(2);
    b.app.tellDueReminders();
    expect(b.n.shown).toEqual([]);
  });

  it('tells a reminder with a time at its minute and not before', async () => {
    const early = await ready({ now: at(9, 0) });
    await early.app.setDeskNotice(true);
    expect(early.n.shown.map((s) => s.tag)).toEqual([`day|2026-11-28`]);
  });

  it('stays off and says why when the browser refuses, and when there is no way to show one', async () => {
    const refused = await ready({ now: at(11, 5), permission: 'default', answer: 'denied' });
    await refused.app.setDeskNotice(true);
    expect(refused.app.deskNotice).toBe(false);
    expect(refused.app.toast).toMatchObject({ kind: 'error' });
    expect(refused.n.shown).toEqual([]);

    const none = make({ token: 't' });
    await none.app.setDeskNotice(true);
    expect(none.app.deskNotice).toBe(false);
    expect(none.app.deskNoticePermission).toBe('unsupported');
    expect(none.app.toast).toMatchObject({ kind: 'error' });
  });

  it('is off after a start when the permission was taken away since', async () => {
    const prefs = new Map([['tasks-desktop.desk-notice', 'on']]);
    const { app } = await ready({ now: at(11, 5), permission: 'denied', prefs });
    expect(app.deskNotice).toBe(false);
  });

  it('opens the reminders when a notice is clicked', async () => {
    const { app, n } = await ready({ now: at(11, 5) });
    await app.setDeskNotice(true);
    n.shown[0]!.click();
    expect(app.view).toBe('reminders');
  });
});

describe('the system notice when the list is read', () => {
  it('tells a reminder that came with a fresh list at once, not at the next beat of the clock', async () => {
    const prefs = new Map([['tasks-desktop.desk-notice', 'on']]);
    const n = fakeNotifier('granted');
    const m = make({ token: 't', now: at(11, 5), notify: n.notifier, prefs });
    m.hub.doc = snapshot([task('pub/later', { title: 'Next week', remind: '2026-12-05' } as never)]);
    await m.app.start(null);
    m.app.stop();
    expect(m.app.deskNotice).toBe(true);
    expect(n.shown).toEqual([]);
    // The list read again holds a reminder that is due: told by the read itself (no clock, no focus in this test).
    m.hub.doc = snapshot([task('pub/call', { title: 'Call Anna', remind: '2026-11-28', remind_at: '11:00' } as never)], 'rev:2');
    await m.app.refresh();
    expect(n.shown.map((s) => s.tag)).toEqual(['at|pub/call']);
    // A fresh list once more (another revision, the same reminder): told once a day, not at every read.
    m.hub.doc = snapshot([task('pub/call', { title: 'Call Anna', remind: '2026-11-28', remind_at: '11:00' } as never)], 'rev:3');
    await m.app.refresh();
    expect(n.shown).toHaveLength(1);
  });
});
