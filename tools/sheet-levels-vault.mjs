#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/path-levels.sheet.lua (`prepare` of the app `levels-hub` in .testing.lua):
// a copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus a learning path with a
// badge below its assets/badges/, one point already learned (60 XP) and one point promoted to a task with `xp: 10`;
// the plain path of TESTS/sheets/learning-paths.sheet.lua (five open leaves); and the path of
// TESTS/sheets/path-marks.sheet.lua (an optional group of books, a reading point with five links, an exercise that
// needs a result). The finished task
// lib.nvim/shipped-bug carries a due day and the day it was begun (TESTS/sheets/task-calendar.sheet.lua), and two
// tasks finished days ago stand in its timeline; two day
// files of calendar entries in the year of the run (TESTS/sheets/worktime.sheet.lua).
// Nothing of a real vault is read or written.
//
//   node tools/sheet-levels-vault.mjs <folder of the run>

import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const AREA = 'lib.nvim';
export const PATH_SLUG = 'levels-sheet';
export const TASK_SLUG = 'levels-sheet-task';
export const POINTS_SLUG = 'points-sheet';
export const MARKS_SLUG = 'marks-sheet';

/** The day `n` days before today on this machine, as the files write it. */
function daysAgo(n) {
  const now = new Date();
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - n);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = join(run, 'vault');
  cpSync(join(repo, 'e2e', 'fixture', 'vault'), vault, { recursive: true });
  // The dates of a finished task the engine sends (`finished_dates`, `started`): due on the last day of 2025, begun
  // on 28 December, finished on the 30th. Only in this copy: the fixture itself is shared by the browser tests.
  const shipped = join(vault, AREA, 'Backlog', 'TASKS', '2025-12-30_shipped-bug.md');
  writeFileSync(shipped, readFileSync(shipped, 'utf8').replace('created: 2026-01-01\n', 'created: 2026-01-01\ndue: 2025-12-31\nstarted: 2025-12-28\n'));
  // Two finished tasks for the timeline "actual", which reaches a year back from today: with fixed days they would leave
  // it one day. Both finished 10 days ago and made 20 days before today, one begun two days before its end.
  for (const [slug, begun] of [['lately-begun', true], ['lately-made', false]]) {
    writeFileSync(
      join(vault, AREA, 'Backlog', 'TASKS', `${daysAgo(10)}_${slug}.md`),
      ['---', `title: Sheet ${slug}`, 'status: done', `created: ${daysAgo(20)}`, ...(begun ? [`started: ${daysAgo(12)}`] : []), `updated: ${daysAgo(10)}`, '---', '', 'Finished.', ''].join('\n'),
    );
  }
  const roadmap = join(vault, AREA, 'ROADMAP');
  const dir = join(roadmap, 'paths', PATH_SLUG);
  mkdirSync(join(dir, 'assets', 'badges'), { recursive: true });
  writeFileSync(
    join(dir, 'assets', 'badges', 'star.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7" fill="gold"/></svg>\n',
  );
  writeFileSync(
    join(dir, `${PATH_SLUG}.md`),
    [
      '---',
      'title: Levels sheet',
      'status: doing',
      '---',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Levels sheet {#root}',
      '  - [x] First point {xp=60} {#first}',
      `  - [ ] Task point → ${AREA}/${TASK_SLUG} {#t}`,
      '',
    ].join('\n'),
  );
  // The path of TESTS/sheets/learning-paths.sheet.lua: one leaf for each thing that sheet does to a point.
  writeFileSync(
    join(roadmap, 'paths', `${POINTS_SLUG}.md`),
    [
      '---',
      'title: Points sheet',
      'status: doing',
      '---',
      '',
      'A path of the test sheet learning-paths.',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Points sheet {#root}',
      '  - [ ] Tick point {#tick}',
      '  - [ ] Drop point {#drop}',
      '  - [ ] Block point {#block}',
      '  - [ ] Outside point {#outside}',
      '  - [ ] Promote point {#promo}',
      '',
    ].join('\n'),
  );
  // The path of TESTS/sheets/path-marks.sheet.lua: what the view draws of a point beyond its mark.
  writeFileSync(
    join(roadmap, 'paths', `${MARKS_SLUG}.md`),
    [
      '---',
      'title: Marks sheet',
      'status: doing',
      '---',
      '',
      '## Lernpunkte',
      '',
      '- [ ] Marks sheet {#root}',
      '  - [ ] Plain point {#plain}',
      '  - [ ] Exercise point {#exercise}',
      '    > **Aufgabe:** Create three files.',
      '    > **Nachweis:** Paste the output of `ls -l`.',
      '    > **Ergebnis:**',
      // an optional group below a parent that is not optional: its count leaves the group out (optional_node_progress)
      '  - [ ] Chapter {#chapter}',
      '    - [x] Required one {#req-one}',
      '    - [x] Required two {#req-two}',
      '    - [ ] Chapter extras {optional} {#extras}',
      '      - [ ] Extra one {#extra-one}',
      '- [ ] Books {optional} {#books}',
      '  - [ ] Read: [Ch. 1](https://example.org/book#c1) · [Ch. 2](https://example.org/book#c2) · [p. 10](book.pdf#page=10) · [p. 20](book.pdf#page=20) · [p. 30](book.pdf#page=30) {#reading}',
      '',
    ].join('\n'),
  );
  // The book the reading point names by page (a file beside the path; the page names it, it opens none).
  writeFileSync(join(roadmap, 'paths', 'book.pdf'), '%PDF-1.4\n%%EOF\n');
  mkdirSync(join(roadmap, 'tasks'), { recursive: true });
  writeFileSync(
    join(roadmap, 'tasks', `${TASK_SLUG}.md`),
    ['---', 'title: Levels sheet task', 'status: open', 'xp: 10', '---', '', 'Promoted from a point.', ''].join('\n'),
  );
  // The calendar entries of TESTS/sheets/worktime.sheet.lua and worktime-plan-span.sheet.lua, in the year of the run (the
  // view opens on this year):
  // 5 January 7:30 h of work, 6 January a day of vacation.
  const year = new Date().getFullYear();
  const time = join(vault, AREA, 'TIME');
  mkdirSync(time, { recursive: true });
  writeFileSync(
    join(time, `${year}-01-05.md`),
    ['---', `date: ${year}-01-05`, '---', '', '- 09:00-12:30 work: Sheet case 1', '- 13:00-17:00 work: Sheet case 2', ''].join('\n'),
  );
  writeFileSync(
    join(time, `${year}-01-06.md`),
    ['---', `date: ${year}-01-06`, '---', '', '- all-day absence/vacation: Sheet holiday', ''].join('\n'),
  );
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-levels-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
