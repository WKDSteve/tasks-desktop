// The signs of the page that its font may not have (arrows, marks, emoji). For such a sign the browser looks for a font
// of the system that has it, the first time it lays it out: tens of milliseconds a sign on Windows, where Chrome tries
// one font after the other (`FontCache::FallbackFontForCharacter` in a trace: 20-35 ms for each of ⓘ ⇄ ⤓ ✥ ▾ in the
// first switch to the list, 2026-12-15). That search came in the layout of the first view that shows the sign; here
// it is done while the page is idle after its start, one sign at a time, so that none of it is a long task.
//
// `fallbackFonts.test.ts` fails on a sign of the sources (the page's and the kit's) that is not here.

import { whenIdle } from '../views/loader';

/** Every sign from U+2190 on that the page or the kit writes, in the order of their code points. */
export const SIGNS = '←↑→↓↔↗↷↺↻⇄⇅⇧⇹−≡≥⊘⋯⌀⌖⌘⏰⏸ⓘ─▣▤▫▲▸▼▾◆◇◉○◌●◐◷★☆☐☑♪⚐⚑⚠⚡✎✓✕✥❝⟦⟧⟳⠿⤓⧉🎁🐞📄📎📚🔒🔥🧪';

/**
 * Lays out each sign once, in an element nobody sees, each in its own idle moment: the browser finds the font for it
 * then, and the view that shows it later finds it found. The element is in the body, in the page's font; it is hidden
 * (no box drawn, not read out) and gone again in the same moment.
 */
export function resolveFallbackFonts(doc: Document, signs: string = SIGNS, idle: (run: () => void) => void = whenIdle): void {
  const queue = [...signs];
  const next = (): void => {
    const sign = queue.shift();
    if (sign === undefined || doc.body === null) return;
    const probe = doc.createElement('span');
    probe.setAttribute('aria-hidden', 'true');
    probe.style.cssText = 'position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;white-space:pre';
    probe.textContent = sign;
    doc.body.append(probe);
    // Reading the size lays the sign out now, while the page is idle.
    probe.getBoundingClientRect();
    probe.remove();
    idle(next);
  };
  idle(next);
}
