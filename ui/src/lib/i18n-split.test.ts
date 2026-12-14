// The guard of the two chunks of words: every key in exactly one of them, the explanations that load after the first
// paint only there, the ones that stay in the start (with their reason, i18n-split.ts) only in the start, and German
// and English with the same keys in each chunk.
import { describe, expect, it } from 'vitest';
import de from './i18n-de';
import en from './i18n-en';
import hintsDe from './i18n-hints-de';
import hintsEn from './i18n-hints-en';
import { loadsLater, STAY_IN_START } from './i18n-split';

const keys = (o: object): string[] => Object.keys(o).toSorted();

describe('the words of the start and the explanations after it', () => {
  it('German and English have the same keys in each chunk', () => {
    expect(keys(de)).toEqual(keys(en));
    expect(keys(hintsDe)).toEqual(keys(hintsEn));
  });

  it('every key is in exactly one chunk', () => {
    const both = keys(en).filter((k) => Object.hasOwn(hintsEn, k));
    expect(both).toEqual([]);
  });

  it('the later chunk holds only explanations that may load later, the start none of them', () => {
    expect(keys(hintsEn).filter((k) => !loadsLater(k))).toEqual([]);
    expect(keys(en).filter((k) => loadsLater(k))).toEqual([]);
  });

  it('every hint kept in the start is there, with a reason', () => {
    for (const [key, why] of Object.entries(STAY_IN_START)) {
      expect(why.length, key).toBeGreaterThan(10);
      const found = key.endsWith('.') ? keys(en).some((k) => k.startsWith(key)) : Object.hasOwn(en, key);
      expect(found, key).toBe(true);
    }
  });
});
