// Takes the long texts out of the script of the single-file page (a Vite plugin, `vite build --mode web` only): the
// words of the page in both languages, the documents, the reference of the engine, the names of the emojis, the
// explanations of the popups and the words of the views that load on demand. Each of these modules becomes one line that
// asks src/web/text-parts.ts for its content, and the content goes into a part of the page (web/pack.mjs, gzip as
// base64). Of the files `src/lib/<name>Texts.ts` only the two dictionaries leave (web/view-words.mjs).
//
// All of them are modules the page loads with `import()`: the words of its language before it draws (`loadStartLang`),
// the explanations once it is drawn (`loadHints`), the rest when something is opened, so no caller changes. Words the
// start would import statically fail the build: a damaged part would take the whole page with it.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runAtStart, takeWords } from './view-words.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..').replaceAll('\\', '/');
const reader = `${root}/ui/src/web/text-parts.ts`;

/** The parts, in the order they stand in the page: the id and the files that belong to it (paths with `/`). */
export const TEXT_PARTS = [
  { id: 'text-words-en', name: (path) => (path === `${root}/ui/src/lib/i18n-en.ts` ? 'en' : null) },
  { id: 'text-words-de', name: (path) => (path === `${root}/ui/src/lib/i18n-de.ts` ? 'de' : null) },
  { id: 'text-docs', name: (path) => (path === `${root}/README.md` || /^docs\/[^/]+\.md$/.test(path.slice(root.length + 1)) ? path.slice(root.length + 1) : null) },
  { id: 'text-reference', name: (path) => (path.startsWith(`${root}/ui/src/reference/`) ? path.slice(`${root}/ui/src/reference/`.length) : null) },
  { id: 'text-emoji-en', name: (path) => (/\/emoji-data\/en\.json$/.test(path) ? 'en' : null) },
  { id: 'text-emoji-de', name: (path) => (/\/emoji-data\/de\.json$/.test(path) ? 'de' : null) },
  { id: 'text-hints-en', name: (path) => (path === `${root}/ui/src/lib/i18n-hints-en.ts` ? 'en' : null) },
  { id: 'text-hints-de', name: (path) => (path === `${root}/ui/src/lib/i18n-hints-de.ts` ? 'de' : null) },
  { id: 'text-views-en', name: (path) => (path === `${root}/ui/src/lib/i18n-views-en.ts` ? 'en' : null) },
  { id: 'text-views-de', name: (path) => (path === `${root}/ui/src/lib/i18n-views-de.ts` ? 'de' : null) },
];
/** The part with the words of the views, both languages of a file together. */
const VIEW_WORDS = 'text-chunk-words';
export const TEXT_PART_IDS = [...TEXT_PARTS.map((part) => part.id), VIEW_WORDS];

const FOLDER = 'text-parts';

const viewWordsOf = (id) => (id.startsWith(`${root}/ui/src/lib/`) ? (/\/(\w+Texts)\.ts$/.exec(id)?.[1] ?? null) : null);

/** The part and the name of the text a module is, or null: it stays in the script. */
export function textOf(id) {
  const [file, query] = id.replaceAll('\\', '/').split('?');
  if (query !== undefined && query !== 'raw') return null;
  if (query === undefined && !/\.(json|ts)$/.test(file)) return null;
  for (const part of TEXT_PARTS) {
    const name = part.name(file);
    if (name !== null) return { part: part.id, name, file };
  }
  return null;
}

// Above this the Markdown reader of the page shows a document as its source, line by line (`MAX_SOURCE` of
// appkit-ui/markdown; the test of the parts compares both sides), so its lines must stay.
export const AS_SOURCE = 256 * 1024;
// A line that begins a block of its own: a heading, a table, a quote, a fence, a list item, a rule or the underline of a
// heading, HTML, a link definition. It is never pulled up into the line before.
const BLOCK = /^(?:#|\||>|```|~~~|<|[-*+](?:\s|$)|\d+[.)]\s|[-=_*]{3,}|\[[^\]]*\]:)/;
// A line nothing is pulled up into: empty, a heading, a table, a fence, a rule, HTML, a link definition, a hard break.
const CLOSED = /^$|^\s*(?:#|\||```|~~~|<|[-=_*]{3,}\s*$|\[[^\]]*\]:)| {2}$|\\$|^ {4}/;

/**
 * The lines of a paragraph or list item of a document joined into one, which reads the same (a line break there is a
 * space) and packs smaller: the documents are wrapped at a fixed width, and the single-file page carries them all.
 * Code blocks, tables, headings and hard breaks stay as they are.
 */
export function unwrap(markdown) {
  if (markdown.length > AS_SOURCE) return markdown;
  const out = [];
  let fence = null;
  for (const line of markdown.replaceAll('\r\n', '\n').split('\n')) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    const text = line.replace(/^ {1,3}(?! )/, '');
    const before = out.at(-1);
    const joins = fence === null && mark === undefined && before !== undefined && !CLOSED.test(before) && !/^(?: {4}|\s*$)/.test(line) && !BLOCK.test(line.trimStart());
    if (joins) out[out.length - 1] = `${before} ${text.trimStart()}`;
    else out.push(line);
    if (mark !== undefined) fence = fence === null ? mark : fence === mark ? null : fence;
  }
  return out.join('\n');
}

/** What a module gives as its default. The dictionaries (`.ts`) import nothing at run time, so Node reads them itself. */
async function contentOf(file) {
  if (file.endsWith('.ts')) return (await import(`${pathToFileURL(file).href}?at=${statSync(file).mtimeMs}`)).default;
  const content = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(content);
  return textOf(`${file}?raw`)?.part === 'text-docs' ? unwrap(content) : content;
}

/** The plugin. The parts are written beside the script, `<dist>/text-parts/<id>.json`, for the packer. */
export function textPartsPlugin() {
  const found = new Map(TEXT_PART_IDS.map((id) => [id, new Map()]));
  return {
    name: 'tasks-text-parts',
    enforce: 'pre',
    async load(id) {
      const text = textOf(id);
      if (text === null) return null;
      this.addWatchFile(text.file);
      found.get(text.part).set(text.name, await contentOf(text.file));
      const call = `await pageText(${JSON.stringify(text.part)}, ${JSON.stringify(text.name)})`;
      return { code: `import { pageText } from ${JSON.stringify(reader)};\nexport default ${call};\n`, moduleType: 'js', map: null };
    },
    transform: {
      // behind Vite's own steps: the types are gone
      order: 'post',
      handler(code, id) {
        const name = viewWordsOf(id.replaceAll('\\', '/'));
        if (name === null) return null;
        const taken = takeWords(code, `${name}.ts`, (text) => this.parse(text), `pageText(${JSON.stringify(VIEW_WORDS)}, ${JSON.stringify(name)})`);
        if (taken === null) return null;
        found.get(VIEW_WORDS).set(name, taken.words);
        return { code: `import { pageText } from ${JSON.stringify(reader)};\n${taken.code}`, map: null };
      },
    },
    buildEnd(error) {
      if (error) return;
      const early = runAtStart(this.getModuleIds(), (id) => this.getModuleInfo(id), (id) => found.get(VIEW_WORDS).has(viewWordsOf(id.replaceAll('\\', '/'))));
      if (early.length > 0) this.error(`the start of the page imports words that lie in a part: ${early.join(', ')}`);
    },
    generateBundle() {
      for (const [id, texts] of found) {
        if (texts.size === 0) this.error(`no text went into the part "${id}": its files moved`);
        // sorted: the same commit gives the same page, in whatever order the modules were read
        const sorted = Object.fromEntries([...texts].sort(([a], [b]) => (a < b ? -1 : 1)));
        this.emitFile({ type: 'asset', fileName: `${FOLDER}/${id}.json`, source: JSON.stringify(sorted) });
      }
    },
  };
}

/** The parts a build left in `dist`: id -> bytes. */
export function readTextParts(dist) {
  const there = readdirSync(join(dist, FOLDER)).sort();
  const wanted = TEXT_PART_IDS.map((id) => `${id}.json`).sort();
  if (there.join() !== wanted.join()) throw new Error(`pack: the text parts are ${there.join(', ')}, expected ${wanted.join(', ')}`);
  return Object.fromEntries(TEXT_PART_IDS.map((id) => [id, readFileSync(join(dist, FOLDER, `${id}.json`))]));
}
