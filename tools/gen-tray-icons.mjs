// Draws the pre-made tray symbols of the shell (crates/tasks-app/icons/tray/tray-0.png .. tray-9.png, tray-more.png)
// once, here, with a 5x7 pixel font: the shell draws nothing at run time, it only picks a file (huelle-tray-mit-badge).
// Run: node tools/gen-tray-icons.mjs   (rewrites the files; the test of crates/tasks-app checks they are there and PNGs)
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SIZE = 32;
const FONT = {
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  more: ['00000', '00100', '00100', '11111', '00100', '00100', '00000'], // a plus: "9+"
};

function crc32(buf) {
  let c;
  let crc = 0xffffffff;
  for (const b of buf) {
    c = (crc ^ b) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
function png(rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(SIZE, 0);
  ihdr.writeUInt32BE(SIZE, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const rows = Buffer.alloc((SIZE * 4 + 1) * SIZE);
  for (let y = 0; y < SIZE; y++) {
    rows[y * (SIZE * 4 + 1)] = 0;
    rgba.copy(rows, y * (SIZE * 4 + 1) + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(rows)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 0 is a quiet grey disc; anything waiting is a red one: the number is read, the colour only says "something is there".
function draw(name) {
  const waiting = name !== '0';
  const disc = waiting ? [0xc6, 0x28, 0x28] : [0x6b, 0x72, 0x80];
  const px = Buffer.alloc(SIZE * SIZE * 4);
  const c = (SIZE - 1) / 2;
  const glyph = FONT[name];
  const scale = 3;
  const gx = Math.floor((SIZE - 5 * scale) / 2);
  const gy = Math.floor((SIZE - 7 * scale) / 2);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const d = Math.hypot(x - c, y - c);
      const i = (y * SIZE + x) * 4;
      if (d > 15.5) continue;
      let rgb = disc;
      const fx = Math.floor((x - gx) / scale);
      const fy = Math.floor((y - gy) / scale);
      if (fx >= 0 && fx < 5 && fy >= 0 && fy < 7 && glyph[fy][fx] === '1') rgb = [0xff, 0xff, 0xff];
      px[i] = rgb[0];
      px[i + 1] = rgb[1];
      px[i + 2] = rgb[2];
      px[i + 3] = d > 14.5 ? 0x80 : 0xff;
    }
  }
  return png(px);
}

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'crates', 'tasks-app', 'icons', 'tray');
mkdirSync(out, { recursive: true });
for (const name of Object.keys(FONT)) writeFileSync(join(out, `tray-${name}.png`), draw(name));
console.log(`wrote ${Object.keys(FONT).length} icons to ${out}`);
