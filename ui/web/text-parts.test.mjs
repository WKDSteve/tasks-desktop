// The long texts beside the script of the single-file page: which modules become parts, how they are read again, and the
// unpacking of a browser without `DecompressionStream` against Node's zlib, with damaged and cut input.
//
//   node --experimental-strip-types --test web/text-parts.test.mjs        (from ui/)

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { constants, crc32 as nodeCrc, gunzipSync, gzipSync } from 'node:zlib';
import { packPart } from 'appkit-web/pack';
import { ensureDecompression } from '../src/web/gzip-stream.ts';
import { crc32, gunzipBytes } from '../src/web/inflate.ts';
import { putStyle } from '../src/web/page-style.ts';
import { textParts, unpackText } from '../src/web/text-parts.ts';
import { TEXT_PART_IDS, textOf, unwrap } from './text-parts.mjs';

const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
const LIMIT = 16 * 1024 * 1024;
const readme = readFileSync(resolve(root, 'README.md'));
// the same every run: a failure can be looked at again
let seed = 7;
const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) >>> 8;
const noise = (n) => Uint8Array.from({ length: n }, () => random() & 255);

/** Run `body` in a browser without `DecompressionStream`. */
async function without(body) {
  const own = globalThis.DecompressionStream;
  delete globalThis.DecompressionStream;
  try {
    return await body();
  } finally {
    globalThis.DecompressionStream = own;
  }
}

test('unpacks what zlib packs: every kind of block, empty, long runs, noise', () => {
  const inputs = { empty: Buffer.alloc(0), one: Buffer.from('a'), readme, run: Buffer.alloc(300_000, 'ab'), noise: noise(200_000), umlauts: Buffer.from('äöü €😀 '.repeat(5000)) };
  for (const [name, input] of Object.entries(inputs)) {
    for (const options of [{ level: 0 }, { level: 1 }, { level: 9 }, { strategy: constants.Z_FIXED }, { strategy: constants.Z_HUFFMAN_ONLY }]) {
      const got = gunzipBytes(gzipSync(input, options), LIMIT);
      assert.ok(Buffer.from(got).equals(Buffer.from(input)), `${name} ${JSON.stringify(options)}`);
    }
  }
  assert.equal(crc32(readme), nodeCrc(readme));
});

test('a header with a name and more fields is read past', () => {
  const plain = gzipSync('text');
  const head = Buffer.from(plain.subarray(0, 10));
  head[3] = 4 | 8 | 16 | 2;
  const fields = Buffer.concat([Buffer.from([3, 0, 1, 2, 3]), Buffer.from('name\0a comment\0'), Buffer.from([0, 0])]);
  assert.equal(Buffer.from(gunzipBytes(Buffer.concat([head, fields, plain.subarray(10)]), LIMIT)).toString(), 'text');
});

test('a cut file is an error at every length', () => {
  const packed = gzipSync(readme.subarray(0, 3000), { level: 9 });
  for (let n = 0; n < packed.length; n++) assert.throws(() => gunzipBytes(packed.subarray(0, n), LIMIT), /gzip: /, `cut to ${n}`);
  assert.throws(() => gunzipBytes(Buffer.concat([packed, Buffer.from('x')]), LIMIT), /gzip: /, 'something behind it');
});

test('a damaged file never gives another text', () => {
  const input = readme.subarray(0, 3000);
  for (const options of [{ level: 9 }, { level: 0 }, { strategy: constants.Z_FIXED }]) {
    const packed = gzipSync(input, options);
    for (let at = 0; at < packed.length; at++) {
      const broken = Buffer.from(packed);
      broken[at] ^= 1 << (random() % 8);
      let got = null;
      try {
        got = gunzipBytes(broken, LIMIT);
      } catch (error) {
        assert.match(error.message, /^gzip: /, `byte ${at}: an error of its own, not a crash`);
      }
      // a bit of the time or the system in the header, or an unused bit, changes nothing
      if (got !== null) assert.ok(Buffer.from(got).equals(input), `byte ${at}`);
    }
  }
});

test('more than the limit is refused before the room is made', () => {
  const packed = gzipSync(Buffer.alloc(100_000));
  assert.throws(() => gunzipBytes(packed, 99_999), /more than 99999 bytes/);
  assert.equal(gunzipBytes(packed, 100_000).length, 100_000);
  // a file that lies about its size: too small is found while writing, too large at the end
  const small = Buffer.from(packed);
  small.writeUInt32LE(10, small.length - 4);
  assert.throws(() => gunzipBytes(small, LIMIT), /more data than/);
  const large = Buffer.from(packed);
  large.writeUInt32LE(0xffffffff, large.length - 4);
  assert.throws(() => gunzipBytes(large, LIMIT), /more than/);
});

test('a browser that has its own DecompressionStream keeps it', () => {
  const own = class {};
  const scope = { DecompressionStream: own };
  assert.equal(ensureDecompression(scope), false);
  assert.equal(scope.DecompressionStream, own);
  const bare = {};
  assert.equal(ensureDecompression(bare), true);
  assert.throws(() => new bare.DecompressionStream('deflate'), TypeError);
});

test('a text comes back with and without DecompressionStream; damaged, cut and too large ones do not', async () => {
  const good = packPart(readme);
  const bytes = Buffer.from(good, 'base64');
  const damaged = Buffer.from(bytes);
  damaged[bytes.length >> 1] ^= 0xff;
  const check = async () => {
    assert.equal(await unpackText(good), readme.toString('utf8'));
    await assert.rejects(unpackText(damaged.toString('base64')));
    await assert.rejects(unpackText(bytes.subarray(0, bytes.length >> 1).toString('base64')));
    await assert.rejects(unpackText('no base64 at all!'));
    await assert.rejects(unpackText(packPart(Buffer.from([0xff, 0xfe, 0x41]))), 'not UTF-8');
    await assert.rejects(unpackText(good, 1000), /more than 1000 bytes/);
  };
  await check();
  await without(check);
});

test('a part is unpacked once, and what is not there is an error that names it', async () => {
  let reads = 0;
  const page = { 'text-docs': packPart(Buffer.from(JSON.stringify({ 'README.md': '# One', empty: '' }))) };
  const text = textParts((id) => (reads++, page[id] ?? null));
  assert.deepEqual(await Promise.all([text('text-docs', 'README.md'), text('text-docs', 'empty')]), ['# One', '']);
  assert.equal(reads, 1);
  await assert.rejects(text('text-docs', 'constructor'), /has no "constructor"/);
  await assert.rejects(text('text-emoji-de', 'de'), /lacks its part "text-emoji-de"/);
});

test('only the long texts leave the script', () => {
  const at = (path) => resolve(root, path);
  assert.deepEqual(TEXT_PART_IDS, ['text-words-en', 'text-words-de', 'text-docs', 'text-reference', 'text-emoji-en', 'text-emoji-de', 'text-hints-en', 'text-hints-de', 'text-views-en', 'text-views-de', 'text-chunk-words']);
  const part = (path) => {
    const text = textOf(at(path));
    return text && [text.part, text.name];
  };
  assert.deepEqual(part('README.md?raw'), ['text-docs', 'README.md']);
  assert.deepEqual(part('docs/RELEASING.md?raw'), ['text-docs', 'docs/RELEASING.md']);
  assert.deepEqual(part('ui/src/reference/commands.txt?raw'), ['text-reference', 'commands.txt']);
  assert.deepEqual(part('ui/src/reference/docs/COMMANDS.md?raw'), ['text-reference', 'docs/COMMANDS.md']);
  assert.deepEqual(part('ui/node_modules/appkit-ui/src/emoji-data/de.json'), ['text-emoji-de', 'de']);
  assert.deepEqual(part('ui/src/lib/i18n-hints-de.ts'), ['text-hints-de', 'de']);
  assert.deepEqual(part('ui/src/lib/i18n-hints-en.ts'), ['text-hints-en', 'en']);
  assert.deepEqual(part('ui/src/lib/i18n-views-en.ts'), ['text-views-en', 'en']);
  assert.deepEqual(part('ui/src/lib/i18n-views-de.ts'), ['text-views-de', 'de']);
  assert.deepEqual(part('ui/src/lib/i18n-en.ts'), ['text-words-en', 'en']);
  assert.deepEqual(part('ui/src/lib/i18n-de.ts'), ['text-words-de', 'de']);
  // the words of the views leave their files, the files stay (view-words.test.mjs)
  for (const path of ['ui/src/lib/i18n.ts', 'ui/src/lib/listsTexts.ts', 'ui/src/lib/docTexts.ts', 'ui/package.json', 'README.md', 'ui/README.md?raw', 'docs/a.md?url']) assert.equal(part(path), null, path);
});

test('the fallback is Node\'s own result for the largest part of the kind the page has', () => {
  const large = Buffer.concat(Array.from({ length: 40 }, () => readme));
  const packed = gzipSync(large, { level: 9 });
  assert.ok(Buffer.from(gunzipBytes(packed, LIMIT)).equals(gunzipSync(packed)));
});

test('the style of the page: put at the end of the head, and an error when it is missing, cut or empty', async () => {
  const css = '.a{color:var(--text)}/* ü */';
  const page = () => {
    const head = [];
    return { head: { append: (el) => void head.push(el) }, createElement: (tag) => ({ tag }), put: head };
  };
  const doc = page();
  await putStyle(doc, (id) => (id === 'page-style' ? packPart(css) : null));
  assert.deepEqual(doc.put, [{ tag: 'style', textContent: css }]);
  const packed = packPart(readme).replace(/\s+/g, '');
  for (const [name, part] of Object.entries({ missing: null, blank: ' \n', empty: packPart(''), cut: packed.slice(0, 4000), noise: 'AAAA' })) {
    const broken = page();
    await assert.rejects(putStyle(broken, () => part), name);
    assert.deepEqual(broken.put, [], `${name}: nothing half done`);
  }
});

test('the lines of a paragraph of a document are joined, and nothing else', () => {
  const joined = (text) => unwrap(text);
  assert.equal(joined('One line\r\nand the next\n**bold** too.\n\nAnother.'), 'One line and the next **bold** too.\n\nAnother.');
  assert.equal(joined('- an item\n  goes on\n- the next\n1. one\n2) two'), '- an item goes on\n- the next\n1. one\n2) two');
  const kept = [
    '# Title\ntext',
    'text\n# Title',
    'Title\n=====',
    'Title\n---',
    '| a |\n| - |\n| 1 |\nafter a table',
    '```sh\none\ntwo\n```\nafter the fence',
    '~~~\n```\nstill code\nmore\n~~~',
    'a hard break  \nnext',
    'a hard break\\\nnext',
    'text\n\n    code\n    more code',
    '> quoted\n> on two lines',
    'text\n> a quote',
    'text\n<br>\nmore',
    '[a]: https://example.org/a\nnot part of it',
  ];
  for (const text of kept) assert.equal(joined(text), text);
});
