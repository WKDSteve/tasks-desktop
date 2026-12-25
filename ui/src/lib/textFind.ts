// Find in a text that is drawn: where the words asked for stand in the text below an element, as ranges. The text of a
// block is one piece, whatever is bold, code or a link in it; two blocks (two paragraphs, two cells) never make a hit
// together. Any case, and any white space is one kind of space. It reads the page only, it changes nothing in it.

/** What ends a piece of text: no search can hold it. */
const BREAK = String.fromCharCode(0);
const BLOCKS = 'p,li,td,th,pre,blockquote,h1,h2,h3,h4,h5,h6';

/** `text` as it is compared, of the same length: a place in it is a place in `text`. */
export function fold(text: string): string {
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charAt(i);
    const low = c.toLowerCase();
    // a letter whose small form is longer (U+0130) stays: the places would no longer fit
    out += /\s/.test(c) ? ' ' : low.length === 1 ? low : c;
  }
  return out;
}

/** The words asked for as they are compared: without white space around them, one space between two. */
export const foldQuery = (query: string): string => fold(query.trim()).replace(/ +/g, ' ').replaceAll(BREAK, '');

/** The places of `needle` in `hay` (both folded), none within another; at most `max`. */
export function placesOf(hay: string, needle: string, max: number): number[] {
  const out: number[] = [];
  if (needle === '') return out;
  for (let at = hay.indexOf(needle); at >= 0 && out.length < max; at = hay.indexOf(needle, at + needle.length)) out.push(at);
  return out;
}

/** The hits of `query` in the text below `root`, in the order of the page; at most `max`. */
export function findRanges(root: HTMLElement, query: string, max = 1000): Range[] {
  const needle = foldQuery(query);
  if (needle === '') return [];
  const nodes: { node: Text; start: number }[] = [];
  let hay = '';
  let block: Element | null = null;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode() as Text | null; node; node = walk.nextNode() as Text | null) {
    const own = node.parentElement?.closest(BLOCKS) ?? null;
    if (own !== block) hay += BREAK;
    block = own;
    nodes.push({ node, start: hay.length });
    hay += fold(node.data);
  }
  let k = 0;
  /** The last text that begins at or before `at`; the places are asked for in rising order. */
  const nodeAt = (at: number): { node: Text; start: number } => {
    while (k + 1 < nodes.length && nodes[k + 1]!.start <= at) k += 1;
    return nodes[k]!;
  };
  return placesOf(hay, needle, max).map((at) => {
    const range = document.createRange();
    const first = nodeAt(at);
    range.setStart(first.node, at - first.start);
    const last = nodeAt(at + needle.length - 1);
    range.setEnd(last.node, at + needle.length - last.start);
    return range;
  });
}
