// Takes the long texts out of the script of the single-file page (a Vite plugin, `vite build --mode web` only): the
// documents, the reference of the engine and the names of the emojis. Each of these modules becomes one line that asks
// src/web/text-parts.ts for its content, and the content goes into a part of the page (web/pack.mjs, gzip as base64).
//
// All of them are modules the page loads with `import()` when something is opened, so no caller changes. The words of
// the page itself (i18n) stay in the script, in both languages: the start draws with them.

import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..').replaceAll('\\', '/');
const reader = `${root}/ui/src/web/text-parts.ts`;

/** The parts, in the order they stand in the page: the id and the files that belong to it (paths with `/`). */
export const TEXT_PARTS = [
  { id: 'text-docs', name: (path) => (path === `${root}/README.md` || /^docs\/[^/]+\.md$/.test(path.slice(root.length + 1)) ? path.slice(root.length + 1) : null) },
  { id: 'text-reference', name: (path) => (path.startsWith(`${root}/ui/src/reference/`) ? path.slice(`${root}/ui/src/reference/`.length) : null) },
  { id: 'text-emoji-en', name: (path) => (/\/emoji-data\/en\.json$/.test(path) ? 'en' : null) },
  { id: 'text-emoji-de', name: (path) => (/\/emoji-data\/de\.json$/.test(path) ? 'de' : null) },
];
export const TEXT_PART_IDS = TEXT_PARTS.map((part) => part.id);

const FOLDER = 'text-parts';

/** The part and the name of the text a module is, or null: it stays in the script. */
export function textOf(id) {
  const [file, query] = id.replaceAll('\\', '/').split('?');
  if (query !== undefined && query !== 'raw') return null;
  if (query === undefined && !file.endsWith('.json')) return null;
  for (const part of TEXT_PARTS) {
    const name = part.name(file);
    if (name !== null) return { part: part.id, name, file };
  }
  return null;
}

/** The plugin. The parts are written beside the script, `<dist>/text-parts/<id>.json`, for the packer. */
export function textPartsPlugin() {
  const found = new Map(TEXT_PART_IDS.map((id) => [id, new Map()]));
  return {
    name: 'tasks-text-parts',
    enforce: 'pre',
    load(id) {
      const text = textOf(id);
      if (text === null) return null;
      this.addWatchFile(text.file);
      const content = readFileSync(text.file, 'utf8');
      found.get(text.part).set(text.name, text.file.endsWith('.json') ? JSON.parse(content) : content);
      const call = `await pageText(${JSON.stringify(text.part)}, ${JSON.stringify(text.name)})`;
      return { code: `import { pageText } from ${JSON.stringify(reader)};\nexport default ${call};\n`, moduleType: 'js', map: null };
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
