#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/stats-tiles.sheet.lua (`prepare` of the app `stats-hub` in .testing.lua): a
// copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus what the statistics need to
// show all they can: more tags than get a stack of their own (`TOP` of ui/src/lib/stats.ts is 10), three plans in two
// projects, and tasks with an effort and a severity. Nothing of a real vault is read or written.
//
// The task number k carries the first k tags (at most all of them), so the tag number j is on TASKS + 1 - j tasks: the
// order of the stacks is certain, and the last tags are the ones that fall into "further".
//
//   node tools/sheet-stats-vault.mjs <folder of the run>

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const TASKS = 16;
export const TAGS = Array.from({ length: 12 }, (_, i) => `sheet-tag-${String(i + 1).padStart(2, '0')}`);
const PLANS = [
  { slug: 'stats-sheet-ground', project: 'stats-sheet-house' },
  { slug: 'stats-sheet-walls-and-a-name-that-is-long-enough-to-wrap', project: 'stats-sheet-house' },
  { slug: 'stats-sheet-garden', project: 'stats-sheet-outside' },
];
const PROJECTS = ['stats-sheet-house', 'stats-sheet-outside'];
const AREAS = ['lib.nvim', 'cascade.nvim'];
const EFFORTS = ['XS', 'S', 'M', 'L'];
const SEVERITIES = ['low', 'medium', 'high', 'critical'];
const STATUSES = ['open', 'open', 'doing', 'open', 'decision'];

const front = (fields) => `---\n${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('\n')}\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n`;

/** The files below the vault, by their path. */
export function files() {
  const out = {};
  for (const slug of PROJECTS) out[`lib.nvim/ROADMAP/projects/${slug}.md`] = `${front({ title: slug, status: 'doing', areas: '[lib.nvim, cascade.nvim]' })}\nA project of the statistics sheet.\n`;
  for (const { slug, project } of PLANS)
    out[`lib.nvim/ROADMAP/plans/${slug}.md`] =
      `${front({ title: slug, status: 'doing', areas: '[lib.nvim, cascade.nvim]', project: `lib.nvim/${project}`, phase_order: '[build, test]' })}\nA plan of the statistics sheet.\n`;
  for (let k = 1; k <= TASKS; k++) {
    const slug = `stats-sheet-${String(k).padStart(2, '0')}`;
    out[`${AREAS[k % AREAS.length]}/ROADMAP/tasks/${slug}.md`] = `${front({
      title: `Statistics sheet ${k}`,
      status: STATUSES[k % STATUSES.length],
      kind: 'bug',
      severity: SEVERITIES[k % SEVERITIES.length],
      effort: EFFORTS[k % EFFORTS.length],
      tags: `[${TAGS.slice(0, k).join(', ')}]`,
      plan: `lib.nvim/${PLANS[k % PLANS.length].slug}`,
      phase: k % 2 === 0 ? 'build' : 'test',
    })}\nA task of the statistics sheet.\n`;
  }
  return out;
}

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = join(run, 'vault');
  cpSync(join(repo, 'e2e', 'fixture', 'vault'), vault, { recursive: true });
  for (const [path, text] of Object.entries(files())) {
    const file = join(vault, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-stats-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
