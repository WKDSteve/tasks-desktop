import { describe, expect, it } from 'vitest';
import type { Decision, Decisions } from './contract';
import { after, changeChoice, olderOpen, queueOf, split } from './decisions';

const one = (id: string, over: Partial<Decision> = {}): Decision =>
  ({ id, area: 'lib', decided: '2026-01-10T10:00:00+01:00', weight: 'normal', status: 'open', options: [], ...over }) as Decision;

describe('the queue of the decisions', () => {
  const items = [
    one('new', { decided: '2026-01-12T10:00:00+01:00' }),
    one('old'),
    one('important', { decided: '2026-01-11T10:00:00+01:00', weight: 'important' }),
    one('done', { status: 'ok' }),
  ];
  it('takes the unanswered, the important first, then the oldest', () => {
    expect(queueOf(items, false).map((d) => d.id)).toEqual(['important', 'old', 'new']);
  });
  it('puts the answered ones behind when they are asked for', () => {
    expect(queueOf(items, true).map((d) => d.id)).toEqual(['important', 'old', 'new', 'done']);
  });
  it('counts the open ones a period leaves out, per area', () => {
    const doc = { items: [one('a'), one('b', { status: 'ok' })], open_count: 5, open_by_area: { lib: 2, ai: 3 } } as unknown as Decisions;
    expect(olderOpen(doc, '')).toBe(4);
    expect(olderOpen(doc, 'lib')).toBe(1);
    expect(olderOpen(doc, 'other')).toBe(0);
  });
  it('goes round, and nowhere in an empty queue', () => {
    const queue = queueOf(items, false);
    expect(after(queue, 'new')).toBe('important');
    expect(after(queue, 'important', -1)).toBe('new');
    expect(after(queue, 'gone')).toBe('important');
    expect(after([], 'x')).toBeNull();
  });
});

describe('an answer', () => {
  it('sends the picked option, the words, both, or nothing', () => {
    expect(changeChoice(2, ' ')).toEqual({ option: 2 });
    expect(changeChoice(2, ' both ')).toEqual({ option: 2, text: 'both' });
    expect(changeChoice(null, 'mine')).toEqual({ other: 'mine' });
    expect(changeChoice(null, '  ')).toBeNull();
  });
  it('shows the choice of the session apart from the others', () => {
    const d = one('x', { options: [{ n: 1, text: 'a', ai: false, chosen: true }, { n: 2, text: 'b', ai: true, chosen: false }] });
    expect(split(d).taken?.n).toBe(2);
    expect(split(d).others.map((o) => o.n)).toEqual([1]);
  });
});
