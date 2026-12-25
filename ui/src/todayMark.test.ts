// Today in a grid of days is drawn with a colour. A screen reader has no colour: wherever a view marks today for the
// eye, the same element says `aria-current="date"`. Read from the sources, since every grid of days is its own view.
import { describe, expect, it } from 'vitest';

const views = import.meta.glob<string>('./views/*.svelte', { query: '?raw', import: 'default', eager: true });

/** What follows each mark of today for the eye, up to the next attribute. */
function afterToday(source: string): string[] {
  return [...source.matchAll(/class:today=\{[^}]*\}\s*([^\s=]*)=?(\{[^}]*\})?/g)].map((m) => `${m[1] ?? ''}=${m[2] ?? ''}`);
}

describe('today in a grid of days', () => {
  it('is said to a screen reader wherever it is drawn', () => {
    const silent: string[] = [];
    let marked = 0;
    for (const [name, source] of Object.entries(views)) {
      for (const next of afterToday(source)) {
        marked += 1;
        if (!/^aria-current=\{[^}]*'date'[^}]*\}$/.test(next)) silent.push(`${name}: ${next}`);
      }
    }
    expect(silent).toEqual([]);
    // The search itself has to find the grids, or the line above says nothing.
    expect(marked).toBeGreaterThanOrEqual(7);
  });
});
