#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/exercise-float.sheet.lua (`prepare` of the app `exercise-hub` in
// .testing.lua): a copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus one learning
// path with an exercise point (task, "done when", proof, an empty result) whose texts are long enough to wrap in a
// narrow window. Nothing of a real vault is read or written.
//
//   node tools/sheet-exercise-vault.mjs <folder of the run>

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const AREA = 'lib.nvim';
export const SLUG = 'sheet-exercise';

const PATH = `---
title: Sheet exercise
status: doing
---

A learning path of the test sheet exercise-float.

## Lernpunkte

- [ ] Stage one {#stage}
  - [ ] Üben: Verzeichnis anzeigen sheet {#ls}
    > **Aufgabe:** Lege im Übungsordner \`~/cli-uebung\` drei Dateien mit verschiedenen Größen an und zeige den Ordner mit \`ls -l\` und mit \`ls -lh\` an.
    > **Fertig, wenn:** Du kannst jede Spalte der Ausgabe von \`ls -l\` benennen und sagen, warum die Größen bei \`-h\` anders aussehen.
    > **Nachweis:** Füge die Ausgabe von \`ls -lh ~/cli-uebung\` ein.
    > **Ergebnis:**
`;

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = join(run, 'vault');
  cpSync(join(repo, 'e2e', 'fixture', 'vault'), vault, { recursive: true });
  const dir = join(vault, AREA, 'ROADMAP', 'paths');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${SLUG}.md`), PATH);
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-exercise-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
