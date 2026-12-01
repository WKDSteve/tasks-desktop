#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/reports.sheet.lua (`prepare` of the app `reports-hub` in .testing.lua): a
// copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus what the tab "Documents" reads:
// two reports of one area in two months, one of another area, and a reference work. The newest report names a task of
// the fixture vault, a rule of the rules-vault of the run (`RULES_VAULT` of the app, beside the vault), a typo of a task
// id, the older report, the reference work, a data file beside it, a commit of a repository `commit-links.json` names
// on GitHub and one it does not; beside it lie a JSON file, a picture, a PDF and an HTML file for the file view.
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
    'The task `lib.nvim/alpha` is open, kept by `RSH-01`; a typo `lib.nvim/alpah-reports-sheet` stays text.',
    '',
    `See [the older report](${OLDER}.md), [the status](../nachschlagewerke/${STATUS}.md) and`,
    '[the data](reports-sheet-spike-daten/a.csv). Landed in tasks.nvim@1a2b3c4, not yet in other.nvim@5e6f7a8.',
    '',
    `The status by its id: ${AREA}/ref/${STATUS}.`,
    '',
    '## Results',
    '',
    '| Step | Time |',
    '| --- | --- |',
    '| read | 12 ms |',
    '',
  ].join('\n'),
  [`${AREA}/ROADMAP/reports/reports-sheet-spike-daten/a.csv`]: 'step,ms\nread,12\n',
  // The file view (its kinds), in the folder named like the report (the engine lists it below the report): JSON
  // coloured, a picture, a PDF and an HTML file only into a new tab.
  [`${AREA}/ROADMAP/reports/${SPIKE}-dateien/m.json`]: '{ "step": "read", "ms": 12, "ok": true }\n',
  [`${AREA}/ROADMAP/reports/${SPIKE}-dateien/p.svg`]:
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#3877d9"/></svg>\n',
  [`${AREA}/ROADMAP/reports/${SPIKE}-dateien/paper.pdf`]: '%PDF-1.4\n%%EOF\n',
  [`${AREA}/ROADMAP/reports/${SPIKE}-dateien/page.html`]: '<!doctype html><title>x</title><p>A page.</p><script>document.title = "ran"</script>\n',
  [`${AREA}/ROADMAP/reports/${OLDER}.md`]: '# Reports sheet older\n\nThe older text of the reports sheet.\n',
  [`${AREA}/ROADMAP/nachschlagewerke/${STATUS}.md`]: '# Reports sheet status\n\nStand 2026-11-20\n\n## Änderungslog\n\n- 2026-11-20: begun.\n',
  ['cascade.nvim/ROADMAP/reports/2026-11-02_reports-sheet-other.md']: '# Reports sheet other area\n\nA report of another area.\n',
  // The README of a folder is no document (tasks.nvim 215698b): neither among the reports nor the reference works.
  [`${AREA}/ROADMAP/reports/README.md`]: '# Reports sheet readme\n\nThe index of the reports.\n',
  [`${AREA}/ROADMAP/nachschlagewerke/README.md`]: '# Reports sheet ref readme\n\nThe index of the reference works.\n',
  // The repositories on GitHub (tasks.nvim 326177f): a commit of tasks.nvim gets its address, one of other.nvim none.
  ['commit-links.json']: '{ "version": 1, "github": { "octo-org": ["tasks.nvim"] } }\n',
};

/** The rules-vault of the run (below `run`, beside the vault), by the path of each file in it. */
export const RULES = {
  'rulesets/sheet/_rules/RSH/RSH-01.md':
    '---\nid: RSH-01\nseverity: critical\n---\n\n#### `RSH-01` - Reports sheet rule\n\nThe text of the rule of the reports sheet.\n',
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
  for (const [path, text] of Object.entries(RULES)) {
    const file = join(run, 'rules-vault', path);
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
