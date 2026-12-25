// gzip -> bytes in plain code (RFC 1951, RFC 1952), for a browser without `DecompressionStream`. The page carries its
// engine and its long texts gzip-compressed (web/pack.mjs), and without this such a browser would lose them.
//
// One member, as the packer writes it. A damaged or cut input is an error, never a shorter text: the sum and the size at
// the end of the file are checked, and so is every read and every copy. `limit` bounds what may come out.

/** The base length and the number of extra bits of the length symbols 257 to 285. */
const LENGTH_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LENGTH_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
/** The same for the distance symbols 0 to 29. */
const DIST_BASE = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
/** The order in which a block gives the lengths of the code length codes. */
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
const MAX_BITS = 15;

const bad = (why: string): never => {
  throw new Error(`gzip: ${why}`);
};

/**
 * A Huffman code as a table: the next `bits` bits of the input give the symbol and how many of them it took
 * (`symbol << 4 | length`); 0 stands for no symbol. A table and not a walk bit by bit: the engine's sources are 2.4 MB,
 * and the page waits for them.
 */
interface Code {
  bits: number;
  table: Uint16Array;
}

function codeOf(lengths: ArrayLike<number>): Code {
  const counts = new Uint16Array(MAX_BITS + 1);
  let bits = 1;
  for (let i = 0; i < lengths.length; i++) {
    counts[lengths[i]!]!++;
    if (lengths[i]! > bits) bits = lengths[i]!;
  }
  counts[0] = 0;
  const next = new Uint16Array(MAX_BITS + 1);
  let code = 0;
  for (let n = 1; n <= MAX_BITS; n++) {
    code = (code + counts[n - 1]!) << 1;
    if (code + counts[n]! > 1 << n) bad('a code has more symbols than room');
    next[n] = code;
  }
  const table = new Uint16Array(1 << bits);
  for (let sym = 0; sym < lengths.length; sym++) {
    const n = lengths[sym]!;
    if (n === 0) continue;
    // a code stands in the input with its first bit lowest: the index is the code turned round
    let index = 0;
    for (let k = 0, c = next[n]!++; k < n; k++, c >>= 1) index = (index << 1) | (c & 1);
    for (; index < table.length; index += 1 << n) table[index] = (sym << 4) | n;
  }
  return { bits, table };
}

let fixed: { literals: Code; distances: Code } | null = null;
function fixedCodes(): { literals: Code; distances: Code } {
  fixed ??= {
    literals: codeOf(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))),
    distances: codeOf(new Array<number>(30).fill(5)),
  };
  return fixed;
}

let table: Uint32Array | null = null;
/** The CRC-32 of gzip. */
export function crc32(bytes: Uint8Array): number {
  table ??= Uint32Array.from({ length: 256 }, (_, i) => {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
    return c;
  });
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]!) & 255]! ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** Where the compressed data starts: after the fixed header and the optional fields its flags name. */
function dataStart(input: Uint8Array): number {
  if (input.length < 18 || input[0] !== 0x1f || input[1] !== 0x8b) bad('this is not a gzip file');
  const flags = input[3]!;
  if (input[2] !== 8 || flags & 0xe0) bad('an unknown method or flag');
  let at = 10;
  if (flags & 4) at += 2 + (input[at]! | (input[at + 1]! << 8));
  for (const flag of [8, 16]) {
    if (!(flags & flag)) continue;
    while (at < input.length && input[at] !== 0) at++;
    at++;
  }
  if (flags & 2) at += 2;
  return at;
}

/** The bytes of a gzip file of one member; more than `limit` bytes, a damaged or a cut file are an error. */
export function gunzipBytes(input: Uint8Array, limit: number): Uint8Array<ArrayBuffer> {
  let at = dataStart(input);
  const end = input.length - 8;
  const tail = new DataView(input.buffer, input.byteOffset + end, 8);
  // The size stands at the end: the room is made once, and nothing may be written past it.
  const size = tail.getUint32(4, true);
  if (size > limit) bad(`more than ${limit} bytes unpacked`);
  const out = new Uint8Array(size);
  let made = 0;
  let hold = 0;
  let held = 0;

  const bits = (n: number): number => {
    while (held < n) {
      if (at >= end) bad('the data ends too early');
      hold |= input[at++]! << held;
      held += 8;
    }
    const value = hold & ((1 << n) - 1);
    hold >>>= n;
    held -= n;
    return value;
  };
  const symbol = (code: Code): number => {
    // the last symbols may be shorter than a look into the table: what is missing counts as zeros, and is not used
    while (held < code.bits && at < end) {
      hold |= input[at++]! << held;
      held += 8;
    }
    const entry = code.table[hold & (code.table.length - 1)]!;
    const n = entry & 15;
    if (n > held) bad('the data ends too early');
    if (n === 0) bad('a code that stands for nothing');
    hold >>>= n;
    held -= n;
    return entry >> 4;
  };
  const block = (literals: Code, distances: Code): void => {
    for (;;) {
      const sym = symbol(literals);
      if (sym === 256) return;
      if (sym < 256) {
        if (made >= size) bad('more data than the file says');
        out[made++] = sym;
        continue;
      }
      if (sym > 285) bad('an unknown length');
      const length = LENGTH_BASE[sym - 257]! + bits(LENGTH_EXTRA[sym - 257]!);
      const d = symbol(distances);
      if (d > 29) bad('an unknown distance');
      const distance = DIST_BASE[d]! + bits(DIST_EXTRA[d]!);
      if (distance > made) bad('a copy from before the start');
      if (length > size - made) bad('more data than the file says');
      for (let i = 0; i < length; i++, made++) out[made] = out[made - distance]!;
    }
  };
  const ownCodes = (): { literals: Code; distances: Code } => {
    const literals = bits(5) + 257;
    const distances = bits(5) + 1;
    const given = bits(4) + 4;
    if (literals > 286 || distances > 30) bad('too many codes');
    const lengths = new Uint8Array(19);
    for (let i = 0; i < given; i++) lengths[ORDER[i]!] = bits(3);
    const lengthCode = codeOf(lengths);
    const all = new Uint8Array(literals + distances);
    for (let i = 0; i < all.length; ) {
      const sym = symbol(lengthCode);
      if (sym < 16) {
        all[i++] = sym;
        continue;
      }
      if (sym === 16 && i === 0) bad('a repeat of nothing');
      const value = sym === 16 ? all[i - 1]! : 0;
      const times = sym === 16 ? 3 + bits(2) : sym === 17 ? 3 + bits(3) : 11 + bits(7);
      if (i + times > all.length) bad('too many code lengths');
      all.fill(value, i, i + times);
      i += times;
    }
    if (all[256] === 0) bad('a block without an end');
    return { literals: codeOf(all.subarray(0, literals)), distances: codeOf(all.subarray(literals)) };
  };

  for (let last = 0; !last; ) {
    last = bits(1);
    const kind = bits(2);
    if (kind === 0) {
      // the rest of this byte is unused; whole bytes read ahead go back
      at -= held >> 3;
      hold = 0;
      held = 0;
      if (at + 4 > end) bad('the data ends too early');
      const length = input[at]! | (input[at + 1]! << 8);
      if ((length ^ 0xffff) !== (input[at + 2]! | (input[at + 3]! << 8))) bad('a stored block with a wrong length');
      at += 4;
      if (at + length > end) bad('the data ends too early');
      if (length > size - made) bad('more data than the file says');
      out.set(input.subarray(at, at + length), made);
      at += length;
      made += length;
    } else if (kind === 3) {
      bad('an unknown kind of block');
    } else {
      const { literals, distances } = kind === 1 ? fixedCodes() : ownCodes();
      block(literals, distances);
    }
  }
  if (at - (held >> 3) !== end) bad('data after the end');
  if (made !== size) bad('less data than the file says');
  if (crc32(out) !== tail.getUint32(0, true)) bad('the sum does not match');
  return out;
}
