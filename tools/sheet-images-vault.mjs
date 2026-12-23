#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/images-looks.sheet.lua (`prepare` of the app `images-hub` in .testing.lua): a
// copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus a task in folder form with the
// pictures a person judges by eye (a raster picture of a real size, a drawing, a picture that is missing, an icon and a
// cover), and a learning path with a drawing at a point, a cover and two badges, one reached. The pictures are drawn
// here, with no file of a real vault and nothing from the network. Nothing of a real vault is read or written.
//
//   node tools/sheet-images-vault.mjs <folder of the run>

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const AREA = 'lib.nvim';
export const TASK_SLUG = 'images-look';
export const PATH_SLUG = 'images-look-path';

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** A PNG of `width` by `height`: `pixel(x, y)` gives [r, g, b, a]. */
export function png(width, height, pixel) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 4 + 1);
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      raw.set([r, g, b, a], row + 1 + x * 4);
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** A picture with sharp stripes and a gradient: blurred or stretched, it shows at once. */
const photo = (w, h) => png(w, h, (x, y) => ((x + y) % 40 < 4 ? [255, 255, 255, 255] : [Math.round((x / w) * 200), 90 + Math.round((y / h) * 120), 160, 255]));
/** A disc on a transparent ground (the star of a badge). */
const disc = (n) =>
  png(n, n, (x, y) => ((x - n / 2) ** 2 + (y - n / 2) ** 2 < (n / 2 - 2) ** 2 ? [230, 180, 30, 255] : [0, 0, 0, 0]));

const DRAWING =
  '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="140" viewBox="0 0 320 140"><rect width="320" height="140" fill="#fff8e0" stroke="#333"/>' +
  '<circle cx="70" cy="70" r="40" fill="#2a7"/><rect x="130" y="40" width="80" height="60" fill="#37c"/><text x="225" y="76" font-size="20" fill="#222">Drawing</text></svg>\n';
/** The icon: a square with rounded corners and a tick, as a raster picture (an SVG is only ever a background, never the img of an icon). */
const icon = (n) =>
  png(n, n, (x, y) => {
    const inside = x > 1 && y > 1 && x < n - 2 && y < n - 2;
    const tick = Math.abs(x - (n * 0.3 + (y - n * 0.55))) < 2 && y > n * 0.55 && y < n * 0.8;
    const tick2 = Math.abs(x - (n * 0.45 - (y - n * 0.8) * 1.1)) < 2 && y < n * 0.8 && y > n * 0.3;
    return inside ? (tick || tick2 ? [255, 255, 255, 255] : [50, 110, 200, 255]) : [0, 0, 0, 0];
  });

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = join(run, 'vault');
  cpSync(join(repo, 'e2e', 'fixture', 'vault'), vault, { recursive: true });
  const roadmap = join(vault, AREA, 'ROADMAP');

  const task = join(roadmap, 'tasks', TASK_SLUG);
  mkdirSync(join(task, 'assets', 'images'), { recursive: true });
  writeFileSync(join(task, 'assets', 'images', 'photo.png'), photo(640, 360));
  writeFileSync(join(task, 'assets', 'images', 'cover.png'), photo(1200, 240));
  writeFileSync(join(task, 'assets', 'images', 'drawing.svg'), DRAWING);
  writeFileSync(join(task, 'assets', 'images', 'icon.png'), icon(32));
  writeFileSync(
    join(task, `${TASK_SLUG}.md`),
    [
      '---',
      'title: Images look',
      'status: open',
      'icon: assets/images/icon.png',
      'cover: assets/images/cover.png',
      'created: 2026-11-20',
      'updated: 2026-11-20',
      '---',
      '',
      'A task with the pictures a person looks at.',
      '',
      'A raster picture, wider than the column allows:',
      '',
      '![A photo](assets/images/photo.png)',
      '',
      'A drawing of its own size:',
      '',
      '![A drawing](assets/images/drawing.svg)',
      '',
      'And one that is gone:',
      '',
      '![Gone picture](assets/images/gone.png)',
      '',
    ].join('\n'),
  );

  const path = join(roadmap, 'paths', PATH_SLUG);
  mkdirSync(join(path, 'assets', 'badges'), { recursive: true });
  writeFileSync(join(path, 'assets', 'cover.png'), photo(1200, 240));
  writeFileSync(join(path, 'assets', 'point.svg'), DRAWING);
  writeFileSync(join(path, 'assets', 'badges', 'star.png'), disc(64));
  writeFileSync(
    join(path, `${PATH_SLUG}.md`),
    [
      '---',
      'title: Images look path',
      'status: doing',
      'cover: assets/cover.png',
      '---',
      '',
      'A path with a cover, a drawing at a point and two badges, one of them reached.',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Images look path {#root}',
      '  - [x] ![A drawing at a point](assets/point.svg) {xp=10} {#svg}',
      '  - [ ] ![Missing drawing](assets/none.svg) {xp=10} {#none}',
      '',
      '## Level',
      '',
      '- [ ] 10 XP · Badge assets/badges/star.png · Belohnung: ice cream',
      '- [ ] 20 XP · Badge assets/badges/star.png · Belohnung: cake',
      '',
    ].join('\n'),
  );
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-images-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
