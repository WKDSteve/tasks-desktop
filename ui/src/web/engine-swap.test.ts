import { describe, expect, test } from 'vitest';
import { SwappableEngine } from './engine-swap';

function engine(name: string) {
  const held: Array<() => void> = [];
  const made = {
    closed: 0,
    held,
    close: () => void (made.closed += 1),
    client: {
      call: () => new Promise<{ text: string; code: null }>((resolve) => held.push(() => resolve({ text: name, code: null }))),
    },
  };
  return made;
}

describe('the engine of the page can be swapped', () => {
  test('a question goes to the engine of its time, and the old one ends after it answered', async () => {
    const first = engine('first');
    const next = engine('next');
    const swappable = new SwappableEngine(first);
    const before = swappable.call('snapshot', null);
    swappable.swap(next);
    expect(first.closed).toBe(0);
    const after = swappable.call('snapshot', null);
    first.held[0]!();
    next.held[0]!();
    expect((await before).text).toBe('first');
    expect((await after).text).toBe('next');
    expect(first.closed).toBe(1);
    expect(next.closed).toBe(0);
  });

  test('an engine that answers nothing at the moment ends at once', () => {
    const first = engine('first');
    new SwappableEngine(first).swap(engine('next'));
    expect(first.closed).toBe(1);
  });
});
