// The vault of TESTS/sheets/learning-paths-a11y.sheet.lua (app `uia-window` of .testing.lua): the vault of
// tools/sheet-levels-vault.mjs, and one task that waits for the path `points-sheet`. A desktop sheet works by accessible
// names alone; this task is ready and first on the start page, and its detail has a button to the path.
//
//   node tools/sheet-uia-vault.mjs <folder of the run>

import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREA, POINTS_SLUG, prepare as prepareLevels } from './sheet-levels-vault.mjs';

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = prepareLevels(run);
  writeFileSync(
    join(vault, AREA, 'ROADMAP', 'tasks', 'way-to-the-path.md'),
    [
      '---',
      'title: Way to the path',
      'status: open',
      'prio: 1',
      'effort: XS',
      'value: 5',
      'repeat: 1w',
      `repeat_after: ${AREA}/${POINTS_SLUG}`,
      '---',
      '',
      'Its detail links the path it waits for.',
      '',
    ].join('\n'),
  );
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-uia-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
