// The style of the single-file page. It lies in the file as a gzip part (web/pack.mjs), like the long texts, and is put
// into the page before anything is drawn; the head holds the ground and the colour of the text, so the page has its
// colours from its first picture on and nothing is seen without a style.

import { unpackText } from './text-parts.ts';

/** The id of the part (`STYLE_PART_ID` in web/pack.mjs). */
export const PAGE_STYLE = 'page-style';

/** Unpacks the style and puts it at the end of the head. A part that is missing, empty or damaged is an error. */
export async function putStyle(doc: Document, read: (id: string) => string | null): Promise<void> {
  const packed = read(PAGE_STYLE);
  if (packed === null || !/\S/.test(packed)) throw new Error(`the page lacks its part "${PAGE_STYLE}"`);
  const css = await unpackText(packed);
  if (!/\S/.test(css)) throw new Error(`the part "${PAGE_STYLE}" is empty`);
  const style = doc.createElement('style');
  style.textContent = css;
  doc.head.append(style);
}

/** Without its style the page draws nothing but this: what is wrong and what helps, in the colours of the head. */
export function sayNoStyle(target: HTMLElement, words: string): void {
  const said = target.ownerDocument.createElement('p');
  said.setAttribute('role', 'alert');
  said.style.cssText = 'margin:2rem;font:1rem/1.5 system-ui,sans-serif';
  said.textContent = words;
  target.replaceChildren(said);
}
