// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { resolveFallbackFonts, SIGNS } from './fallbackFonts';

/** The sources the page is built from, by their path: its own and the kit's (as installed), without their tests. */
const OWN: Record<string, string> = import.meta.glob<string>(['/src/**/*.ts', '/src/**/*.svelte', '!/src/**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});
const KIT: Record<string, string> = import.meta.glob<string>(
  ['/node_modules/appkit-ui/src/**/*.ts', '/node_modules/appkit-ui/src/**/*.svelte', '!/node_modules/appkit-ui/src/**/*.test.ts'],
  { query: '?raw', import: 'default', eager: true },
);

describe('the fonts of the signs the page lacks', () => {
  it('knows every sign from U+2190 on that the page or the kit writes', () => {
    const missing = new Set<string>();
    for (const [file, text] of Object.entries({ ...OWN, ...KIT })) {
      for (const sign of text) {
        if ((sign.codePointAt(0) ?? 0) >= 0x2190 && !SIGNS.includes(sign)) missing.add(`${sign} (${file})`);
      }
    }
    expect([...missing], 'add them to SIGNS in lib/fallbackFonts.ts').toEqual([]);
  });

  it('finds the sources at all: a sign the list has is in a source', () => {
    // The positive test of the scan above: without it an empty walk would pass.
    expect(Object.keys(OWN).length).toBeGreaterThan(100);
    expect(Object.values(OWN).some((text) => text.includes('⚑'))).toBe(true);
    expect(Object.values(KIT).some((text) => text.includes('ⓘ'))).toBe(true);
  });

  it('lays out one sign in each idle moment, measured, hidden, and gone again', () => {
    const moments: (() => void)[] = [];
    const laid: string[] = [];
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      laid.push(`${this.textContent} ${this.style.visibility} ${this.getAttribute('aria-hidden')} ${this.isConnected}`);
      return new DOMRect();
    });
    resolveFallbackFonts(document, 'ⓘ⇄', (run) => moments.push(run));
    expect(laid).toEqual([]);
    moments.shift()?.();
    expect(laid).toEqual(['ⓘ hidden true true']);
    moments.shift()?.();
    expect(laid).toEqual(['ⓘ hidden true true', '⇄ hidden true true']);
    moments.shift()?.();
    expect(moments).toEqual([]);
    expect(document.body.childElementCount).toBe(0);
    measure.mockRestore();
  });

  it('takes an emoji as one sign, not as two halves', () => {
    const moments: (() => void)[] = [];
    const laid: string[] = [];
    const measure = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      laid.push(this.textContent ?? '');
      return new DOMRect();
    });
    resolveFallbackFonts(document, '📄', (run) => moments.push(run));
    while (moments.length > 0) moments.shift()?.();
    expect(laid).toEqual(['📄']);
    measure.mockRestore();
  });
});
