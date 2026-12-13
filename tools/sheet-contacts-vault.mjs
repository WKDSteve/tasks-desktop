#!/usr/bin/env node
// The vault of the test sheet TESTS/sheets/contact-suggestions.sheet.lua (`prepare` of the app `contacts-hub` in
// .testing.lua): a copy of the synthetic fixture vault (e2e/fixture/vault) in the folder of the run, plus the contacts
// and meetings the participant field and the history of a contact are checked with:
//   - "Sheet Rick" (organisation, role, one address), named by a link in an older meeting and by his address in a newer
//   - "Sheet Twin" twice (the same name, two addresses): a name that is two contacts fills nothing
//   - "Sheet Same A" and "Sheet Same B" with the same address: a participant with that address is no contact, one that
//     links to A is A's
// Every address is of example.org. Nothing of a real vault is read or written. The config folder of the run (`cfg`,
// TASKS_DESKTOP_CONFIG_DIR of the app) gets the data classes of the areas (`areas.json`).
//
//   node tools/sheet-contacts-vault.mjs <folder of the run>

import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export const AREA = 'lib.nvim';

/** A contact file: the frontmatter of the engine (`contacts.lua`) and a line of text. */
function contact(name, fields) {
  const lines = ['---', `name: "${name}"`];
  if (fields.org) lines.push(`org: "${fields.org}"`);
  if (fields.role) lines.push(`role: ${fields.role}`);
  lines.push(`emails: [${fields.emails.join(', ')}]`, 'tags: [sheet]', '---', '', `${name}, a contact of a test sheet.`, '');
  return lines.join('\n');
}

/** A meeting that is over, with one participant line. */
function meeting(title, date, participant) {
  return [
    '---',
    `title: ${title}`,
    'status: done',
    `date: ${date}`,
    'time: "10:00"',
    'duration: 30m',
    '---',
    '',
    'A meeting of the test sheet contact-suggestions.',
    '',
    '## Teilnehmer',
    '',
    `- [x] ${participant}`,
    '',
  ].join('\n');
}

/** Write the vault below `run` (the folder of the run); returns its path. */
export function prepare(run) {
  const vault = join(run, 'vault');
  cpSync(join(repo, 'e2e', 'fixture', 'vault'), vault, { recursive: true });
  const people = join(vault, AREA, 'CONTACTS');
  mkdirSync(people, { recursive: true });
  const write = (slug, text) => writeFileSync(join(people, `${slug}.md`), text);
  write('sheet-rick', contact('Sheet Rick', { org: 'Sheet GmbH', role: 'Lead', emails: ['sheet.rick@example.org'] }));
  write('sheet-twin-a', contact('Sheet Twin', { emails: ['sheet.twin.a@example.org'] }));
  write('sheet-twin-b', contact('Sheet Twin', { emails: ['sheet.twin.b@example.org'] }));
  write('sheet-same-a', contact('Sheet Same A', { emails: ['sheet.same@example.org'] }));
  write('sheet-same-b', contact('Sheet Same B', { emails: ['sheet.same@example.org'] }));

  const meetings = join(vault, AREA, 'MEETINGS');
  mkdirSync(meetings, { recursive: true });
  const put = (slug, text) => writeFileSync(join(meetings, `${slug}.md`), text);
  put('sheet-link-old', meeting('Sheet link old', '2026-01-05', `[Sheet Rick](${AREA}/sheet-rick) (Lead)`));
  put('sheet-mail-new', meeting('Sheet mail new', '2026-02-10', 'Rick <sheet.rick@example.org>'));
  put('sheet-same-mail', meeting('Sheet same mail', '2026-02-11', 'Same <sheet.same@example.org>'));
  put('sheet-same-link', meeting('Sheet same link', '2026-02-12', `[Same](${AREA}/sheet-same-a) <sheet.same@example.org>`));

  // The data classes of the areas of the fixture vault, as the hub of the browser tests has them (ui/e2e/hub.ts): a
  // meeting of an area without a class is offered the public contacts only (225013f5). A new meeting takes the first
  // area (ALL), the contacts of the sheet are of lib.nvim: both internal.
  const config = join(run, 'cfg');
  mkdirSync(config, { recursive: true });
  const areas = { [AREA]: { class: 'internal' }, 'cascade.nvim': { class: 'public' }, ALL: { class: 'internal' }, 'nvim-config': { class: 'internal' } };
  writeFileSync(join(config, 'areas.json'), JSON.stringify({ schema: 1, areas }));
  return vault;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const run = process.argv[2];
  if (!run) {
    console.error('usage: node tools/sheet-contacts-vault.mjs <folder of the run>');
    process.exit(2);
  }
  prepare(run);
}
