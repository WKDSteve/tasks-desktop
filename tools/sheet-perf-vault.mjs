#!/usr/bin/env node
// The vaults of the timing sheets TESTS/sheets/perf-small.sheet.lua and perf-large.sheet.lua (`prepare` of the apps
// `perf-hub-small` and `perf-hub-large` in .testing.lua): a made-up vault of a given size in the folder of the run, two
// small vaults beside it, and the settings of the hub that name all three (so the vault entries of the menu "Project"
// have something to list). Deterministic: the same size gives the same files, byte for byte. Nothing of a real vault is
// read or written; the sizes are counts only (the large one is about the size of a vault of several years: some 60
// areas, about 1500 open tasks and three times as many done ones).
//
//   node tools/sheet-perf-vault.mjs <folder of the run> <size>       size: small | large | <open>,<done>,<areas>

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The sizes the sheets name: open tasks, done tasks, areas. */
export const SIZES = {
  small: { open: 200, done: 600, areas: 6 },
  large: { open: 1500, done: 4500, areas: 60 },
};

/** The task the sheets open, draw a board on and change; it is in the first area. */
export const TARGET = 'perf-00/perf-target';
/** A second task of the first area, read while a board is saved. */
export const OTHER = 'perf-00/perf-other';
/** A third open task of the first area, moved before and after TARGET (reorder: both must stay in one group). */
export const TICK = 'perf-00/perf-tick';

/** A small random generator with a seed (mulberry32): the same vault on every machine. */
function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = (
  'board list view filter engine page hub vault task plan path meeting note link tag area status order search cache ' +
  'scan write read sheet test check build release window menu dialog form field button theme font colour picture ' +
  'export import share sync phone device stream event queue gate time date week month review fix bug feature idea'
).split(' ');
const STATUSES = ['open', 'open', 'open', 'open', 'doing', 'blocked', 'parked', 'decision'];
const KINDS = ['task', 'task', 'feature', 'bug'];
const EFFORTS = ['XS', 'S', 'S', 'M', 'M', 'L', 'XL'];
const ACTORS = ['cdx', 'cdx', 'me', 'pair'];

function pick(rnd, list) {
  return list[Math.floor(rnd() * list.length)];
}

function words(rnd, n) {
  return Array.from({ length: n }, () => pick(rnd, WORDS)).join(' ');
}

function day(rnd) {
  const d = new Date(Date.UTC(2025, 0, 1) + Math.floor(rnd() * 690) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function areaName(i) {
  return `perf-${String(i).padStart(2, '0')}`;
}

/**
 * How many of `total` tasks each of `areas` areas holds: a few large areas and many small ones, as in a vault that grew
 * over years (weights 1/(i+1)), every area at least one.
 */
export function spread(total, areas) {
  const weights = Array.from({ length: areas }, (_, i) => 1 / (i + 1));
  const sum = weights.reduce((a, b) => a + b, 0);
  const counts = weights.map((w) => Math.max(1, Math.floor((total * w) / sum)));
  let rest = total - counts.reduce((a, b) => a + b, 0);
  for (let i = 0; rest > 0; i = (i + 1) % areas, rest -= 1) counts[i] += 1;
  for (let i = areas - 1; rest < 0; i = i > 0 ? i - 1 : areas - 1) {
    if (counts[i] > 1) {
      counts[i] -= 1;
      rest += 1;
    }
  }
  return counts;
}

/** The body of a task: the three sections of a task of the vault, a few lines each, some with a plan. */
function body(rnd) {
  const lines = ['', words(rnd, 12) + '.', '', '## Kontext', '', words(rnd, 40) + '.', words(rnd, 30) + '.', ''];
  lines.push('## Akzeptanz', '');
  const checks = 2 + Math.floor(rnd() * 4);
  for (let i = 0; i < checks; i++) lines.push(`- [${rnd() < 0.3 ? 'x' : ' '}] ${words(rnd, 9)}`);
  lines.push('', '## Notizen', '', words(rnd, 50) + '.', '');
  return lines.join('\n');
}

function task(rnd, title, fields) {
  const front = ['---', `title: ${title}`];
  for (const [k, v] of Object.entries(fields)) front.push(`${k}: ${v}`);
  front.push('---');
  return front.join('\n') + '\n' + body(rnd);
}

/** Write a vault of `size` below `folder`; returns how many task files it wrote. */
export function writeVault(folder, size, seed = 1) {
  const rnd = random(seed);
  const open = spread(size.open, size.areas);
  const done = spread(size.done, size.areas);
  let files = 0;
  const ids = [];
  for (let a = 0; a < size.areas; a++) {
    const area = areaName(a);
    const tasks = join(folder, area, 'ROADMAP', 'tasks');
    const backlog = join(folder, area, 'Backlog', 'TASKS');
    mkdirSync(tasks, { recursive: true });
    mkdirSync(backlog, { recursive: true });
    writeFileSync(join(folder, area, 'Backlog', 'README.md'), `# ${area} backlog\n`);
    for (let i = 0; i < open[a]; i++) {
      const slug = `t${String(i).padStart(4, '0')}-${pick(rnd, WORDS)}-${pick(rnd, WORDS)}`;
      const fields = {
        status: pick(rnd, STATUSES),
        kind: pick(rnd, KINDS),
        prio: 1 + Math.floor(rnd() * 3),
        effort: pick(rnd, EFFORTS),
        actor: pick(rnd, ACTORS),
        tags: `[${pick(rnd, WORDS)}, ${pick(rnd, WORDS)}]`,
        created: day(rnd),
        updated: day(rnd),
      };
      // Some tasks come after another one of the vault, as in a real one: the engine follows the links.
      if (ids.length > 0 && rnd() < 0.15) fields.after = pick(rnd, ids);
      writeFileSync(join(tasks, `${slug}.md`), task(rnd, `${words(rnd, 5)} ${i}`, fields));
      ids.push(`${area}/${slug}`);
      files += 1;
    }
    for (let i = 0; i < done[a]; i++) {
      const finished = day(rnd);
      const slug = `d${String(i).padStart(4, '0')}-${pick(rnd, WORDS)}`;
      const fields = { status: 'done', kind: pick(rnd, KINDS), created: day(rnd), updated: finished, done: finished };
      writeFileSync(join(backlog, `${finished}_${slug}.md`), task(rnd, `${words(rnd, 5)} done ${i}`, fields));
      files += 1;
    }
  }
  // The tasks the sheets act on, in the first area: plain open tasks.
  const first = join(folder, areaName(0), 'ROADMAP', 'tasks');
  for (const [id, title] of [
    [TARGET, 'Perf target'],
    [OTHER, 'Perf other'],
    [TICK, 'Perf tick'],
  ]) {
    const slug = id.split('/')[1];
    writeFileSync(join(first, `${slug}.md`), task(rnd, title, { status: 'open', kind: 'task', created: '2026-01-01', updated: '2026-01-01' }));
    files += 1;
  }
  return files;
}

/** The size a word of the command line names. */
export function parseSize(text) {
  if (Object.hasOwn(SIZES, text)) return SIZES[text];
  const m = /^(\d+),(\d+),(\d+)$/.exec(text ?? '');
  if (!m) return null;
  const [open, done, areas] = m.slice(1).map(Number);
  if (areas < 1 || areas > 99 || open < areas || open > 20_000 || done > 50_000) return null;
  return { open, done, areas };
}

/**
 * Write everything the app needs below `run`: `vault` (the size asked for, read at the start), `vault-b` and `vault-c`
 * (small ones, so the menu lists three vaults), and `cfg/config.json` naming the two others. Returns the paths.
 */
export function prepare(run, size) {
  const vault = join(run, 'vault');
  writeVault(vault, size, 1);
  const others = ['vault-b', 'vault-c'].map((name, i) => {
    const path = join(run, name);
    writeVault(path, { open: 20, done: 10, areas: 2 }, 2 + i);
    return { name: name.replace('vault-', 'other-'), path: path.replaceAll('\\', '/') };
  });
  mkdirSync(join(run, 'cfg'), { recursive: true });
  writeFileSync(join(run, 'cfg', 'config.json'), JSON.stringify({ vaults: others }, null, 2) + '\n');
  return { vault, others };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [run, word] = process.argv.slice(2);
  const size = parseSize(word);
  if (!run || !size) {
    console.error('usage: node tools/sheet-perf-vault.mjs <folder of the run> small|large|<open>,<done>,<areas>');
    process.exit(2);
  }
  const started = Date.now();
  prepare(resolve(run), size);
  console.log(`perf vault: ${size.open} open, ${size.done} done, ${size.areas} areas in ${Date.now() - started} ms`);
}

// Keep the folder of this script in reach of an importer that wants the repository (as the other sheet vaults do).
export const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
