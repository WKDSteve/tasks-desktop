// The single-file page joins the lines of the paragraphs of its documents to pack them smaller (web/text-parts.mjs):
// every document of the project has to read the same, by the reader that draws it.
import { MAX_SOURCE, parseMarkdown } from 'appkit-ui/markdown';
import { expect, it } from 'vitest';
// @ts-expect-error a plain module of the build, without types
import { AS_SOURCE, unwrap } from '../../web/text-parts.mjs';

const files = import.meta.glob(['../../../README.md', '../../../docs/*.md'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
// What is read: the reader gives a text a node per source line, so neighbours are joined; a line break is a space, and
// which source line a block began at is not part of it.
type Node = { t?: string; text?: string };
const joined = (_key: string, value: unknown): unknown => {
  if (!Array.isArray(value)) return value;
  const out: unknown[] = [];
  for (const node of value as Node[]) {
    const before = out.at(-1) as Node | undefined;
    if (node?.t === 'text' && before?.t === 'text') before.text = `${before.text} ${node.text}`;
    else out.push(node?.t === 'text' ? { ...node } : node);
  }
  return out;
};
const read = (text: string) => JSON.stringify(parseMarkdown(text), joined).replace(/\\n| +/g, ' ').replace(/ +/g, ' ').replace(/"line":\d+,?/g, '');

it('reads every document the same after its lines are joined', () => {
  expect(AS_SOURCE).toBe(MAX_SOURCE);
  expect(Object.keys(files).length).toBeGreaterThan(5);
  for (const [name, text] of Object.entries(files)) expect(read(unwrap(text)), name).toBe(read(text));
});
