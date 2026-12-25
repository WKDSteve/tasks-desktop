// `DecompressionStream` for a browser that has none: the parts of the engine (appkit-web/lua-client) and the long texts
// of the page (text-parts.ts) are unpacked through it. Where the browser has its own, nothing is touched.

import { gunzipBytes } from './inflate.ts';

/** More than any part of the page unpacks to (the engine's sources are 2.4 MB): a wrong size ends here. */
export const UNPACK_LIMIT = 64 * 1024 * 1024;

/** The one format the page uses. The input is gathered and unpacked at its end: every part is in memory anyway. */
class GzipStream {
  readonly readable: ReadableStream<Uint8Array<ArrayBuffer>>;
  readonly writable: WritableStream<Uint8Array>;

  constructor(format: string) {
    if (format !== 'gzip') throw new TypeError(`unsupported format: ${format}`);
    const chunks: Uint8Array[] = [];
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array<ArrayBuffer>>({
      transform: (chunk) => void chunks.push(chunk),
      flush: (controller) => {
        const all = new Uint8Array(chunks.reduce((sum, c) => sum + c.length, 0));
        let at = 0;
        for (const chunk of chunks) {
          all.set(chunk, at);
          at += chunk.length;
        }
        controller.enqueue(gunzipBytes(all, UNPACK_LIMIT));
      },
    });
    this.readable = readable;
    this.writable = writable;
  }
}

/** Give `scope` a `DecompressionStream` when it has none; tells whether it did. */
export function ensureDecompression(scope: { DecompressionStream?: unknown }): boolean {
  if (typeof scope.DecompressionStream === 'function') return false;
  scope.DecompressionStream = GzipStream;
  return true;
}
