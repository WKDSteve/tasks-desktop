// The build step of the dictionaries (pack-words.mjs): what the packed code of each real dictionary file holds is, key by
// key and in both languages, the text of the source; and a file that is not in the expected form fails.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAst, transformWithOxc } from 'vite';
import { packBoth, packFirst, packSecond, WEB_DICTIONARIES } from './pack-words.mjs';

const source = async (file) => {
  const path = fileURLToPath(new URL(`../${file}`, import.meta.url));
  return (await transformWithOxc(readFileSync(path, 'utf8'), path)).code;
};
const url = (code) => `data:text/javascript;base64,${Buffer.from(code, 'utf8').toString('base64')}`;
const load = (code) => import(url(code));
/** The two objects of a file with both languages, whatever it exports; what it imports is a function that does nothing. */
const both = (code) => {
  const [en, de] = /^const EN\b/m.test(code) ? ['EN', 'DE'] : ['en', 'de'];
  const names = [...code.matchAll(/^import \{([^}]*)\} from .*$/gm)].flatMap((m) => m[1].split(',').map((one) => one.trim().split(' as ').at(-1))).filter(Boolean);
  const stubs = names.map((name) => `const ${name} = () => ({});`).join('\n');
  return load(`${stubs}\n${code.replace(/^import .*$/gm, '')}\nexport { ${en} as __en, ${de} as __de };`);
};

test('a pair of files holds, packed, the texts of its sources', async () => {
  for (const { first, second } of WEB_DICTIONARIES.pairs) {
    const [enCode, deCode] = [await source(first[0]), await source(second[0])];
    const en = packFirst(enCode, first[0], first[1], parseAst);
    const from = './first';
    const de = packSecond(deCode, second[0], second[1], parseAst, en.keys, from);
    const packedEn = (await load(en.code)).default;
    const packedDe = (await load(de.replace(JSON.stringify(from), JSON.stringify(url(en.code))))).default;
    const plainEn = (await load(enCode)).default;
    const plainDe = (await load(deCode)).default;
    assert.deepEqual(packedEn, plainEn, first[0]);
    assert.deepEqual(Object.keys(packedEn), Object.keys(plainEn), first[0]);
    assert.deepEqual(packedDe, plainDe, second[0]);
    // the point of the step: a key is in the two files once
    const key = en.keys[en.keys.length - 1];
    assert.equal(de.includes(key), false, `${second[0]} still names ${key}`);
  }
});

test('a file with both languages holds, packed, the texts of its source', async () => {
  for (const file of WEB_DICTIONARIES.both) {
    const code = await source(file);
    const text = packBoth(code, file, parseAst);
    const packed = await both(text);
    const plain = await both(code);
    assert.deepEqual(packed.__en, plain.__en, file);
    assert.deepEqual(packed.__de, plain.__de, file);
    assert.deepEqual(Object.keys(packed.__en), Object.keys(plain.__en), file);
    // the point of the step: fewer bytes than as written
    assert.ok(text.length < code.length, `${file} did not get smaller`);
  }
});

test('a file that is not in the expected form fails instead of being guessed', () => {
  const pack = (code) => () => packBoth(code, 'x.ts', parseAst);
  assert.throws(pack("const en = { 'a': 'b' };"), /no top-level `const de/);
  assert.throws(pack("const de = { 'a': 'b' };\nconst en = { 'a': 'c' };"), /written before/);
  assert.throws(pack("const EN = { 'a': 'b' };"), /no top-level `const DE/);
  assert.throws(pack("const DE = { 'a': 'b' };\nconst EN = { 'a': 'c' };"), /written before/);
  assert.throws(pack("const en = { 'a': 'b', 'c': 'd' };\nconst de = { 'a': 'x' };"), /lacks 1 key/);
  assert.throws(pack("const en = { 'a': 'b' };\nconst de = { 'a': 'x', 'c': 'y' };"), /does not/);
  assert.throws(pack("const en = { 'a': 'b', 'a': 'c' };\nconst de = { 'a': 'x' };"), /twice/);
  assert.throws(pack("const en = { 'a': 'b' + 'c' };\nconst de = { 'a': 'x' };"), /not a plain string/);
  assert.throws(pack("const en = { '1': 'b' };\nconst de = { '1': 'x' };"), /cannot be packed/);
});

test('a text may hold any character, the first separator too', async () => {
  const code = "const en = { 'a.b': 'x~y|z', 'a.c': '^`#'.slice(0) };\n";
  assert.throws(() => packBoth(`${code}const de = { 'a.b': 'q', 'a.c': 'r' };`, 'x.ts', parseAst), /not a plain string/);
  const plain = "const en = { 'a.b': 'x~y', 'a.c': 'a|b' };\nconst de = { 'a.b': '~|', 'a.c': 'r' };";
  const packed = await both(packBoth(plain, 'x.ts', parseAst));
  assert.deepEqual(packed.__en, { 'a.b': 'x~y', 'a.c': 'a|b' });
  assert.deepEqual(packed.__de, { 'a.b': '~|', 'a.c': 'r' });
});
