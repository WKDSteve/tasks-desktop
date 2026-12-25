// The compressed parts of the single file, for the tests of what the page does while one is unpacked or when it is damaged.

import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { FILE } from './page';

/** From now on (`now`), or from the next page on before its script runs (`before`), nothing is unpacked until the test calls `__go`. */
export async function holdUnpacking(page: Page, from: 'now' | 'before' = 'now'): Promise<void> {
  const hold = () => {
    const w = window as unknown as { DecompressionStream: typeof DecompressionStream; __go: () => void };
    const Own = w.DecompressionStream;
    const gate = new Promise<void>((resolve) => (w.__go = resolve));
    w.DecompressionStream = class {
      constructor(format: CompressionFormat) {
        const own = new Own(format);
        const wait = new TransformStream({ transform: async (chunk, c) => (await gate, c.enqueue(chunk)) });
        return { readable: own.readable.pipeThrough(wait), writable: own.writable };
      }
    } as unknown as typeof DecompressionStream;
  };
  if (from === 'before') await page.addInitScript(hold);
  else await page.evaluate(hold);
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
