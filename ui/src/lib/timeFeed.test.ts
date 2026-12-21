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
    });
    expect(parseTimeFeed({ kind: 'hub.time_feed', feed: null, keyring: false })).toMatchObject({ feed: null, keyring: false });
  });

  it('takes a word it does not know as busy, and nothing but this document', () => {
    expect(parseTimeFeed({ kind: 'hub.time_feed', feed: { back: 1, ahead: 2, titles: 'all' } })?.feed?.titles).toBe('busy');
    expect(parseTimeFeed({ kind: 'hub.time_export', feed: null })).toBeNull();
    expect(parseTimeFeed(null)).toBeNull();
  });
});
