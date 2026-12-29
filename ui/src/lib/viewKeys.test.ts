// The overview of the keys shows the sentences of the views, not a list of its own.
import { describe, expect, it } from 'vitest';
import { keymap } from './keymap';
import { VIEW_KEYS } from './viewKeys';

const SOURCES = import.meta.glob<string>(['../views/*.svelte', '../App.svelte'], { query: '?raw', import: 'default', eager: true });
const views = Object.entries(SOURCES).filter(([file]) => !file.endsWith('/KeysHelp.svelte'));

describe('the keys of a view', () => {
  it('are a sentence some view shows itself, or one that is only here (`keys.*`)', () => {
    const lines = Object.values(VIEW_KEYS).flat();
    expect(lines.length).toBeGreaterThan(10);
    for (const key of lines) {
      const shown = views.some(([, source]) => source.includes(`'${key}'`));
      expect(shown, key).toBe(!key.startsWith('keys.'));
    }
  });

  it('are known for every view with a sentence of keys in it, and for each that takes a letter of its own', () => {
    for (const view of ['list', 'board', 'abnahme', 'calendar', 'timeline', 'meetings', 'contacts', 'tree'] as const) expect(VIEW_KEYS[view], view).toBeDefined();
    // The keys that go to a view are the table of the page, never part of a sentence.
    expect(Object.keys(keymap.chord.targets).length).toBeGreaterThan(5);
  });
});
