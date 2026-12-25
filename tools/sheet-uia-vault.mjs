// The vault of TESTS/sheets/learning-paths-a11y.sheet.lua (app `uia-window` of .testing.lua): the vault of
// tools/sheet-levels-vault.mjs, and one task that waits for the path `points-sheet`. A desktop sheet works by accessible
// names alone; this task is ready and first on the start page, and its detail has a button to the path. The path belongs
// to a learning project; a second learning project has no path yet.
//
//   node tools/sheet-uia-vault.mjs <folder of the run>

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREA, POINTS_SLUG, prepare as prepareLevels } from './sheet-levels-vault.mjs';

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = prepareLevels(run);
  const roadmap = join(vault, AREA, 'ROADMAP');
  mkdirSync(join(roadmap, 'projects'), { recursive: true });
  for (const [slug, title] of [['course-sheet', 'Course sheet'], ['bare-sheet', 'Bare sheet']]) {
    writeFileSync(
      join(roadmap, 'projects', `${slug}.md`),
      ['---', `title: ${title}`, 'status: doing', 'project_kind: learning', '---', '', 'A curriculum.', ''].join('\n'),
    );
  }
  const path = join(roadmap, 'paths', `${POINTS_SLUG}.md`);
  const text = readFileSync(path, 'utf8');
  writeFileSync(path, text.replace('status: doing\n', `status: doing\nproject: ${AREA}/course-sheet\n`));
  writeFileSync(
    join(roadmap, 'tasks', 'way-to-the-path.md'),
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
