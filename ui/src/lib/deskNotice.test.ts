import { describe, expect, it } from 'vitest';
import { browserNotifier, namedTitles, noticeKey, noticesDue, parseTold, stringifyTold } from './deskNotice';
import type { ReminderRow } from './reminders';

const TODAY = '2026-11-28';

function row(over: Partial<ReminderRow> & Pick<ReminderRow, 'id'>): ReminderRow {
  return { title: over.id, area: 'a', day: TODAY, to: [], finished: false, due: true, ...over };
}

/** A local moment of the day (the page reads the local clock). */
function at(hh: number, mm: number): Date {
  return new Date(2026, 10, 28, hh, mm, 0);
}

describe('noticesDue', () => {
  it('tells a reminder with a time once its minute has come, not before', () => {
    const rows = [row({ id: 'a/call', at: '11:00', title: 'Call' })];
    expect(noticesDue(rows, at(10, 59), TODAY, new Set())).toEqual([]);
    const due = noticesDue(rows, at(11, 0), TODAY, new Set());
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ kind: 'at', titles: ['Call'], tag: 'at|a/call' });
  });

  it('still tells a reminder with a time late in the day, and never twice', () => {
    const rows = [row({ id: 'a/call', at: '11:00' })];
    const first = noticesDue(rows, at(17, 39), TODAY, new Set());
    expect(first).toHaveLength(1);
    expect(noticesDue(rows, at(17, 40), TODAY, new Set(first[0]!.keys))).toEqual([]);
  });

  it('tells the reminders of a day without a time in one notice from 08:00 on', () => {
    const rows = [row({ id: 'a/one', title: 'One' }), row({ id: 'a/two', title: 'Two', day: '2026-11-20' })];
    expect(noticesDue(rows, at(7, 59), TODAY, new Set())).toEqual([]);
    const due = noticesDue(rows, at(8, 0), TODAY, new Set());
    expect(due).toHaveLength(1);
    expect(due[0]).toMatchObject({ kind: 'day', titles: ['One', 'Two'], tag: `day|${TODAY}` });
  });

  it('tells a reminder whose timed day has passed with the day ones, not on its own', () => {
    const rows = [row({ id: 'a/old', at: '09:00', day: '2026-11-20' })];
    expect(noticesDue(rows, at(8, 5), TODAY, new Set())[0]).toMatchObject({ kind: 'day', titles: ['a/old'] });
  });

  it('leaves out what is not due and what was told', () => {
    const rows = [row({ id: 'a/later', due: false }), row({ id: 'a/told' }), row({ id: 'a/new' })];
    const told = new Set([noticeKey(TODAY, { id: 'a/told' })]);
    expect(noticesDue(rows, at(9, 0), TODAY, told)[0]!.titles).toEqual(['a/new']);
  });

  it('tells a reminder that turns due later in the day as a notice of its own', () => {
    const first = noticesDue([row({ id: 'a/one' })], at(9, 0), TODAY, new Set());
    const told = new Set(first.flatMap((n) => n.keys));
    const later = noticesDue([row({ id: 'a/one' }), row({ id: 'a/two' })], at(10, 0), TODAY, told);
    expect(later).toHaveLength(1);
    expect(later[0]!.titles).toEqual(['a/two']);
  });

  it('takes a time that is none as a day without a time', () => {
    const rows = [row({ id: 'a/odd', at: '25:99' })];
    expect(noticesDue(rows, at(9, 0), TODAY, new Set())[0]).toMatchObject({ kind: 'day' });
  });
});

describe('namedTitles', () => {
  it('names three and counts the rest', () => {
    const notice = { tag: 't', kind: 'day' as const, titles: ['a', 'b', 'c', 'd', 'e'], keys: [] };
    expect(namedTitles(notice)).toEqual({ named: ['a', 'b', 'c'], more: 2 });
  });
});

describe('the record of what was told', () => {
  it('is kept for its own day only', () => {
    const text = stringifyTold(TODAY, new Set(['k2', 'k1']));
    expect([...parseTold(text, TODAY)]).toEqual(['k1', 'k2']);
    expect(parseTold(text, '2026-11-29').size).toBe(0);
  });

  it('reads nothing from a text that is no record', () => {
    for (const text of [null, '', 'x', '[]', '{"day":"2026-11-28"}', '{"day":"2026-11-28","keys":"k"}']) {
      expect(parseTold(text, TODAY).size).toBe(0);
    }
    expect([...parseTold('{"day":"2026-11-28","keys":["a",1,null]}', TODAY)]).toEqual(['a']);
  });
});

describe('browserNotifier', () => {
  it('is none where the browser has no Notification', () => {
    expect(browserNotifier({ focus: () => undefined })).toBeUndefined();
  });

  it('shows a notice with its tag and focuses the window on a click', () => {
    const shown: { title: string; options: NotificationOptions; self: { onclick: (() => void) | null; close(): void } }[] = [];
    class Fake {
      static permission: NotificationPermission = 'granted';
      static async requestPermission(): Promise<NotificationPermission> {
        return 'granted';
      }
      onclick: (() => void) | null = null;
      closed = false;
      constructor(
        public title: string,
        public options: NotificationOptions,
      ) {
        shown.push({ title, options, self: this });
      }
      close(): void {
        this.closed = true;
      }
    }
    let focused = 0;
    let clicked = 0;
    const notifier = browserNotifier({ focus: () => void (focused += 1), Notification: Fake as unknown as typeof Notification })!;
    expect(notifier.permission()).toBe('granted');
    notifier.show('T', 'B', 'tag-1', () => void (clicked += 1));
    expect(shown[0]).toMatchObject({ title: 'T', options: { body: 'B', tag: 'tag-1' } });
    shown[0]!.self.onclick!();
    expect([focused, clicked]).toEqual([1, 1]);
  });

  it('reads a permission it does not know as default, and survives a browser that throws', async () => {
    class Throwing {
      static permission = 'weird';
      static async requestPermission(): Promise<NotificationPermission> {
        throw new Error('no gesture');
      }
      constructor() {
        throw new Error('no service worker');
      }
    }
    const notifier = browserNotifier({ focus: () => undefined, Notification: Throwing as unknown as typeof Notification })!;
    expect(notifier.permission()).toBe('default');
    expect(await notifier.request()).toBe('default');
    expect(() => notifier.show('T', 'B', 'x', () => undefined)).not.toThrow();
  });
});
