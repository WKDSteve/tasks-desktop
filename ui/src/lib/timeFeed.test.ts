import { describe, expect, it } from 'vitest';
import { parseTimeFeed } from './timeFeed';

describe('the calendar address as the hub answers it', () => {
  it('reads one that is on, and one that is off', () => {
    const on = { kind: 'hub.time_feed', feed: { back: 30, ahead: 90, titles: 'busy' }, keyring: true, error: null, asked: '2026-03-02T08:00:00Z' };
    expect(parseTimeFeed(on)).toEqual({
      feed: { back: 30, ahead: 90, titles: 'busy' },
      keyring: true,
      error: null,
      asked: '2026-03-02T08:00:00Z',
      address: null,
      netAddress: null,
      net: null,
      chosen: [],
    });
    expect(parseTimeFeed({ kind: 'hub.time_feed', feed: null, keyring: false })).toMatchObject({ feed: null, keyring: false });
  });

  it('reads where in the local network it answers, and drops a choice without an address', () => {
    const net = { at: '192.168.1.5', choices: [{ address: '192.168.1.5', name: 'WLAN' }, { name: 'x' }, null], error: 'gone', elsewhere: true };
    const doc = { kind: 'hub.time_feed', feed: null, net, net_address: 'http://192.168.1.5:20001/feed/1.ics' };
    expect(parseTimeFeed(doc)).toMatchObject({
      net: { at: '192.168.1.5', choices: [{ address: '192.168.1.5', name: 'WLAN' }], error: 'gone', elsewhere: true, listening: false },
      netAddress: 'http://192.168.1.5:20001/feed/1.ics',
    });
  });

  it('takes a word it does not know as busy, and nothing but this document', () => {
    expect(parseTimeFeed({ kind: 'hub.time_feed', feed: { back: 1, ahead: 2, titles: 'all' } })?.feed?.titles).toBe('busy');
    expect(parseTimeFeed({ kind: 'hub.time_export', feed: null })).toBeNull();
    expect(parseTimeFeed(null)).toBeNull();
  });
});
