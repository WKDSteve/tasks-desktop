#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/reports.sheet.lua (`prepare` of the app `reports-hub` in .testing.lua): a
// copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus what the tab "Documents" reads:
// two reports of one area in two months, one of another area, and a reference work. The newest report names a task of
// the fixture vault, a typo of a task id, the older report, the reference work, a data file beside it and a commit.
// Nothing of a real vault is read or written.
//
//   node tools/sheet-reports-vault.mjs <folder of the run>

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const AREA = 'lib.nvim';
export const SPIKE = '2026-11-17_reports-sheet-spike';
export const OLDER = '2026-10-30_reports-sheet-older';
export const STATUS = 'reports-sheet-status';

/** The files below the vault, by their path. */
export const FILES = {
  [`${AREA}/ROADMAP/reports/${SPIKE}.md`]: [
    '# Reports sheet spike',
    '',
    'The task `lib.nvim/alpha` is open; a typo `lib.nvim/alpah-reports-sheet` stays text.',
    '',
    `See [the older report](${OLDER}.md), [the status](../nachschlagewerke/${STATUS}.md) and`,
    '[the data](reports-sheet-spike-daten/a.csv). Landed in tasks.nvim@1a2b3c4.',
    '',
    '## Results',
    '',
    '| Step | Time |',
    '| --- | --- |',
    '| read | 12 ms |',
    '',
  ].join('\n'),
  [`${AREA}/ROADMAP/reports/reports-sheet-spike-daten/a.csv`]: 'step,ms\nread,12\n',
  [`${AREA}/ROADMAP/reports/${OLDER}.md`]: '# Reports sheet older\n\nThe older text of the reports sheet.\n',
  [`${AREA}/ROADMAP/nachschlagewerke/${STATUS}.md`]: '# Reports sheet status\n\nStand 2026-11-20\n\n## Änderungslog\n\n- 2026-11-20: begun.\n',
  ['cascade.nvim/ROADMAP/reports/2026-11-02_reports-sheet-other.md']: '# Reports sheet other area\n\nA report of another area.\n',
};

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = join(run, 'vault');
  cpSync(join(repo, 'e2e', 'fixture', 'vault'), vault, { recursive: true });
  for (const [path, text] of Object.entries(FILES)) {
    const file = join(vault, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-reports-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
