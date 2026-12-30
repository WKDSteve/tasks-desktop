// The compressed parts of the single file, for the tests of what the page does while one is unpacked or when it is damaged.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { FILE } from './page';

/** From now on (`now`), or from the next page on before its script runs (`before`), nothing is unpacked until the test calls `__go`; with `only`, no other part than this one is held. */
export async function holdUnpacking(page: Page, from: 'now' | 'before' = 'now', only: string | null = null): Promise<void> {
  const hold = (part: string | null) => {
    const w = window as unknown as { DecompressionStream: typeof DecompressionStream; __go: () => void };
    const Own = w.DecompressionStream;
    const gate = new Promise<void>((resolve) => (w.__go = resolve));
    w.DecompressionStream = class {
      constructor(format: CompressionFormat) {
        const own = new Own(format);
        // a part is unpacked in one piece: it is known by its size
        const held = (chunk: Uint8Array) => part === null || chunk.byteLength === atob((document.getElementById(part)?.textContent ?? '').replace(/\s+/g, '')).length;
        const wait = new TransformStream<Uint8Array, Uint8Array>({ transform: async (chunk, c) => (held(chunk) && (await gate), c.enqueue(chunk)) });
        // a damaged part fails at the readable side, where the page waits for it
        void wait.readable.pipeTo(own.writable as WritableStream<Uint8Array>).catch(() => undefined);
        return { readable: own.readable, writable: wait.writable };
      }
    } as unknown as typeof DecompressionStream;
  };
  if (from === 'before') await page.addInitScript(hold, only);
  else await page.evaluate(hold, only);
}

/** The file with one of its parts cut in the middle, as another file. */
export function cutFile(part: string, path: string): string {
  const html = readFileSync(FILE, 'utf8');
  const open = `<script id="${part}" type="application/octet-stream">`;
  const from = html.indexOf(open) + open.length;
  const to = html.indexOf('</script>', from);
  expect(from, `the page has the part ${part}`).toBeGreaterThan(open.length);
  const text = html.slice(from, to).replace(/\s+/g, '');
  writeFileSync(path, html.slice(0, from) + text.slice(0, Math.floor(text.length / 8) * 4) + html.slice(to));
  return pathToFileURL(path).href;
}
