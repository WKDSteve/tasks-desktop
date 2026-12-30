// The build step that takes the words of the views out of the script (view-words.mjs): for each real file of words, what
// it gives with its words handed back is what its source gives; a file that is not in the expected form fails; and words
// that would run with the start of the page are found.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAst, transformWithOxc } from 'vite';
import { runAtStart, takeWords } from './view-words.mjs';

const lib = fileURLToPath(new URL('../src/lib/', import.meta.url));
const FILES = readdirSync(lib).filter((name) => /Texts\.ts$/.test(name));
const take = (code, ask = 'null') => takeWords(code, 'x.ts', parseAst, ask);
/** The two objects of a file, whatever it exports; what it imports is a function that does nothing. */
const both = (code) => {
  const [en, de] = /^const EN\b/m.test(code) ? ['EN', 'DE'] : ['en', 'de'];
  const names = [...code.matchAll(/^import \{([^}]*)\} from .*$/gm)].flatMap((m) => m[1].split(',').map((one) => one.trim().split(' as ').at(-1))).filter(Boolean);
  const stubs = names.map((name) => `const ${name} = () => ({});`).join('\n');
  const text = `${stubs}\n${code.replace(/^import .*$/gm, '')}\nexport { ${en} as __en, ${de} as __de };`;
  return import(`data:text/javascript;base64,${Buffer.from(text, 'utf8').toString('base64')}`);
};

test('every file of words gives the same without its words in the code', async () => {
  let taken = 0;
  for (const name of FILES) {
    const path = `${lib}${name}`;
    const code = (await transformWithOxc(readFileSync(path, 'utf8'), path)).code;
    const plain = takeWords(code, name, parseAst, 'null');
    if (plain === null) {
      assert.ok(['chunkTexts.ts', 'docTexts.ts'].includes(name), `${name} has no words to take out`);
      continue;
    }
    taken += 1;
    const [source, packed] = [await both(code), await both(takeWords(code, name, parseAst, JSON.stringify(plain.words)).code)];
    for (const one of ['__en', '__de']) {
      assert.deepEqual(packed[one], source[one], name);
      assert.deepEqual(Object.keys(packed[one]), Object.keys(source[one]), name);
    }
    const text = Object.values(plain.words.de).at(-1);
    assert.equal(plain.code.includes(JSON.stringify(text)), false, `${name} still holds "${text}"`);
  }
  assert.ok(taken > 30, `${taken} files`);
});

test('a file that is not in the expected form fails instead of being guessed', () => {
  const pack = (code) => () => take(code);
  assert.equal(take('export const x = 1;'), null);
  assert.throws(pack("const en = { 'a': 'b' };"), /no top-level `const de/);
  assert.throws(pack("const DE = { 'a': 'b' };"), /no top-level `const EN/);
  assert.throws(pack("const en = { 'a': 'b', 'c': 'd' };\nconst de = { 'a': 'x' };"), /one language only: c/);
  assert.throws(pack("const en = { 'a': 'b' };\nconst de = { 'a': 'x', 'c': 'y' };"), /one language only: c/);
  assert.throws(pack("const en = { 'a': 'b', 'a': 'c' };\nconst de = { 'a': 'x' };"), /twice/);
  assert.throws(pack("const en = { 'a': 'b' + 'c' };\nconst de = { 'a': 'x' };"), /not a plain string/);
  assert.throws(pack("const en = { ...x };\nconst de = { 'a': 'x' };"), /not `'key': 'text'`/);
  assert.throws(pack('const en = {};\nconst de = {};'), /is empty/);
});

test('either language may come first', async () => {
  const code = "const de = { 'a': 'x' };\nconst en = { 'a': 'b' };";
  const { words } = take(code);
  assert.deepEqual(words, { en: { a: 'b' }, de: { a: 'x' } });
  const packed = await both(take(code, JSON.stringify(words)).code);
  assert.deepEqual([packed.__en, packed.__de], [{ a: 'b' }, { a: 'x' }]);
});

test('words the start imports are found, those of a view that loads on demand are not', () => {
  const graph = { main: { isEntry: true, importedIds: ['a'] }, a: { importedIds: ['main', 'nowTexts.ts'] }, 'nowTexts.ts': { importedIds: [] }, view: { importedIds: ['laterTexts.ts'] }, 'laterTexts.ts': { importedIds: [] } };
  const find = (ids) => runAtStart(ids, (id) => graph[id] ?? null, (id) => id.endsWith('Texts.ts'));
  assert.deepEqual(find(Object.keys(graph)), ['nowTexts.ts']);
  assert.throws(() => find(['view']), /no entry/);
});
