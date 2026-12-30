// The long texts of the single-file page: the words of the page, the documents, the reference of the engine, the names
// of the emojis, the explanations of the popups and the words of the views that load on demand lie beside the script as
// gzip parts (web/text-parts.mjs puts them there) and are unpacked when something first asks for them. A part is unpacked
// once. A part that is missing or damaged is an error for the one who asked (the page Look up, the documentation and the
// picker of emojis each say so; without the explanations no popup opens, without the words of the views `Lazy` offers to
// load the page again, without the words of one language the page speaks the other); the rest of the page does not need
// it.

import { base64Bytes } from 'appkit-web/lua-client';
import { ensureDecompression } from './gzip-stream.ts';

/** More than the largest of these parts unpacks to (0.5 MB). */
export const TEXT_LIMIT = 8 * 1024 * 1024;

/** gzip and base64 -> text; more than `limit` bytes, a damaged or a cut part are an error. */
export async function unpackText(base64: string, limit = TEXT_LIMIT): Promise<string> {
  ensureDecompression(globalThis);
  const packed = base64Bytes(base64) as Uint8Array<ArrayBuffer>;
  const source = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start(controller) {
      controller.enqueue(packed);
      controller.close();
    },
  });
  const reader = source.pipeThrough(new DecompressionStream('gzip')).getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    size += value.byteLength;
    if (size > limit) {
      void reader.cancel().catch(() => {});
      throw new Error(`more than ${limit} bytes unpacked`);
    }
    text += decoder.decode(value, { stream: true });
  }
}

/** Reads the texts out of the parts `read` gives (the text of an element of the page, or null). */
export function textParts(read: (id: string) => string | null): (part: string, name: string) => Promise<unknown> {
  const opened = new Map<string, Promise<Map<string, unknown>>>();
  const open = async (id: string): Promise<Map<string, unknown>> => {
    const packed = read(id);
    if (packed === null || !/\S/.test(packed)) throw new Error(`the page lacks its part "${id}"`);
    return new Map(Object.entries(JSON.parse(await unpackText(packed)) as Record<string, unknown>));
  };
  return async (part, name) => {
    let texts = opened.get(part);
    if (texts === undefined) {
      texts = open(part);
      opened.set(part, texts);
    }
    const found = (await texts).get(name);
    if (found === undefined) throw new Error(`the part "${part}" has no "${name}"`);
    return found;
  };
}

/** One text of the page: what a module that web/text-parts.mjs took out of the script gives instead of its content. */
export const pageText = textParts((id) => document.getElementById(id)?.textContent ?? null);
