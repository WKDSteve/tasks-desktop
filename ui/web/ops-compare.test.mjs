// The writes of the web engine are those of nvim on the same commit, byte for byte: the answer of every request of ops,
// and every file of the vault after it. The Lua 5.4 float trap (0.5 * 2 is "1.0", not "1") would show here, where a
// number made by arithmetic is written into a file.
//
//   TASKS_WEB_COMPARE=1 node --experimental-strip-types --test web/ops-compare.test.mjs        (from ui/; needs nvim)
//
// The pinned commits are written from the git objects into a temporary folder the test removes again, the same way
// web/engine.test.mjs does it. Without TASKS_WEB_COMPARE=1 the comparison is skipped (the run needs Neovim).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LuaFactory } from 'wasmoon';
import { FolderMount } from 'appkit-web/folder-files';
import { EngineVm, isDir } from 'appkit-web/lua-vm';
import { ENGINE_DOOR, ENGINE_ENV } from '../src/web/engine.ts';
import { bundle, checkout, gitFiles, readLock, shimText } from './engine-bundle.mjs';
import { nvimEnv } from './nvim-env.mjs';
import { testDir } from './tmp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixture = resolve(here, '..', '..', 'e2e', 'fixture', 'vault');
// As the page carries it.
const SHIM = shimText();
const COMPARE = process.env.TASKS_WEB_COMPARE === '1';
const TODAY = '2026-10-29';

const mask = (text) =>
  text.trim().replace(/"generated_at":"[^"]*"/g, '"generated_at":"*"').replace(/"time":"\d\d:\d\d"/g, '"time":"*"').replace(/"engine":\{[^}]*\}/g, '"engine":{*}');

function materialize(repo, commit, prefixes, target) {
  for (const [path, content] of gitFiles(repo, commit, prefixes)) {
    const file = join(target, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  return target;
}

/** Every file below `dir` as relative path -> hex of its bytes. */
function filesOnDisk(dir) {
  const out = {};
  const walk = (d) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).replaceAll('\\', '/')] = readFileSync(p).toString('hex');
    }
  };
  walk(dir);
  return out;
}

function filesInVm(fs, root) {
  const out = {};
  const walk = (abs, rel) => {
    for (const name of fs.readdir(abs)) {
      if (name === '.' || name === '..') continue;
      const child = `${abs}/${name}`;
      if (isDir(fs.stat(child).mode)) walk(child, `${rel}${name}/`);
      else out[`${rel}${name}`] = Buffer.from(fs.readFile(child)).toString('hex');
    }
  };
  walk(root, '');
  return out;
}

test('every kind of write answers and writes as nvim does on the same commit', { skip: !COMPARE && 'set TASKS_WEB_COMPARE=1 (needs nvim)' }, async (t) => {
  const lock = readLock();
  const dir = testDir(t, 'ops-compare');
  const engineDir = materialize(checkout('TASKS_ENGINE_DIR', 'tasks.nvim'), lock.commit, ['lua/', 'scripts/'], join(dir, 'tasks.nvim'));
  const libDir = materialize(checkout('LIB_NVIM_DIR', 'lib.nvim'), lock.lib_commit, ['lua/'], join(dir, 'lib.nvim'));
  // the vault is called "vault" on both sides: the id in every document is the name of the folder
  const nvimVault = join(dir, 'nvim', 'vault');
  cpSync(fixture, nvimVault, { recursive: true });
  // a folder task as well, so that the move of a folder is compared
  mkdirSync(join(nvimVault, 'lib.nvim', 'ROADMAP', 'tasks', 'fold'), { recursive: true });
  const foldText = '---\ntitle: Fold task\nstatus: open\nkind: feature\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nBody of the folder task\n';
  writeFileSync(join(nvimVault, 'lib.nvim', 'ROADMAP', 'tasks', 'fold', 'fold.md'), foldText);

  // a task whose numbers are written as decimals: Lua 5.4 reads "2.0" as a float and would write it back as "2.0"
  writeFileSync(
    join(nvimVault, 'lib.nvim', 'ROADMAP', 'tasks', 'floaty.md'),
    '---\ntitle: Floaty\nstatus: open\nkind: feature\nprio: 2.0\nvalue: 3.0\norder: 4.0\ncreated: 2026-01-01\nupdated: 2026-01-01\n---\n\nBody\n',
  );

  const nvim = (method, params) => {
    const args = ['--headless', '-u', 'NONE', '-l', join(engineDir, 'scripts', 'tasks.lua'), 'call', method];
    if (params) args.push(`--params=${params}`);
    args.push(`--today=${TODAY}`, `--vault=${nvimVault}`);
    try {
      return execFileSync('nvim', args, { encoding: 'utf8', env: nvimEnv(dir, { LIB_NVIM_DIR: libDir }) });
    } catch (err) {
      return String(err.stdout ?? err);
    }
  };

  const web = await EngineVm.create({ door: ENGINE_DOOR, env: ENGINE_ENV, factory: new LuaFactory(), bundle: bundle(), shim: SHIM });
  const vault = new FolderMount(web.fs, '/vault');
  vault.load(new Map(Object.entries(filesOnDisk(nvimVault)).map(([p, hex]) => [p, Uint8Array.from(Buffer.from(hex, 'hex'))])));

  const ops = (...list) => JSON.stringify({ client_op_id: 'cmp', ops: list });
  const confirm = (id) => {
    const here = JSON.parse(web.call('done_preview', JSON.stringify({ params: { id } }), { root: '/vault', today: TODAY }).text).confirm;
    const there = JSON.parse(nvim('done_preview', JSON.stringify({ id }))).confirm;
    assert.equal(here, there, `the token to finish ${id}`);
    return here;
  };
  /** The key of a question of a self check: both engines must name it alike. */
  const questionKey = (id, text) => {
    const params = { paths: [id], all: true };
    const here = JSON.parse(web.call('learn_questions', JSON.stringify({ params }), { root: '/vault', today: TODAY }).text);
    const there = JSON.parse(nvim('learn_questions', JSON.stringify(params)));
    const key = here.items.find((q) => q.text === text)?.key;
    assert.ok(key, `the question ${text} of ${id}`);
    assert.equal(key, there.items.find((q) => q.text === text)?.key);
    return key;
  };
  const steps = [
    ['new with fields', () => ops({ op: 'new', area: 'lib.nvim', title: 'Compare new', fields: { prio: 2, effort: '0.5d', value: 4 }, body: 'Body text.\n' })],
    ['new between two tasks (a fraction of order)', () => ops({ op: 'new', area: 'lib.nvim', title: 'In between', fields: { order: 2.5 } })],
    ['set on a task with decimal numbers', () => ops({ op: 'set', id: 'lib.nvim/floaty', patch: { effort: 'S' } })],
    ['reorder next to a task with a decimal order', () => ops({ op: 'reorder', id: 'lib.nvim/order-a', before: 'lib.nvim/floaty' })],
    ['set', () => ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 2, effort: 'M', tags: ['x', 'y'] } })],
    ['set to the same values', () => ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 2 } })],
    ['append_note', () => ops({ op: 'append_note', id: 'lib.nvim/beta', text: 'a note' })],
    ['set_body', () => ops({ op: 'set_body', id: 'lib.nvim/delta', body: 'New body\n\nSecond paragraph\n' })],
    ['reorder after a task', () => ops({ op: 'reorder', id: 'lib.nvim/order-a', after: 'lib.nvim/alpha' })],
    ['reorder in the working order (basis)', () => ops({ op: 'reorder', id: 'lib.nvim/order-a', before: 'lib.nvim/alpha', basis: 'work_order' })],
    ['reorder with a basis nobody knows', () => ops({ op: 'reorder', id: 'lib.nvim/order-a', before: 'lib.nvim/alpha', basis: 'mine' })],
    ['tick_step', () => ops({ op: 'tick_step', id: 'lib.nvim/alpha', n: 2, done: true })],
    ['move_area', () => ops({ op: 'move_area', id: 'lib.nvim/gamma', to_area: 'nvim-config' })],
    ['plan_new', () => ops({ op: 'plan_new', area: 'lib.nvim', title: 'A compared plan' })],
    ['node_set learned', () => ops({ op: 'node_set', id: 'lib.nvim/lua-lernen', point: 'meta', state: 'learned' })],
    ['node_set seen with a reason', () => ops({ op: 'node_set', id: 'lib.nvim/lua-lernen', point: 'cc', state: 'seen', reason: 'nur überflogen' })],
    ['node_set with a note', () => ops({ op: 'node_set', id: 'lib.nvim/lua-lernen', point: 'meta', note: 'erst __index\nund __newindex' })],
    // the questions of the self check: put in, one taken out again (what is left is read back and compared)
    ['path_questions (add)', () => ops({ op: 'path_questions', id: 'lib.nvim/lua-lernen', add: ['Was ist eine Metatable?', 'Wozu dient __index?'] }), 'changed'],
    ['path_questions (remove)', () => ops({ op: 'path_questions', id: 'lib.nvim/lua-lernen', remove: ['Wozu dient __index?'] }), 'changed'],
    // a question answered, and the answer of the day replaced: one line in the series of the answers, the path untouched
    ['question_answer (known)', () => ops({ op: 'question_answer', id: 'lib.nvim/lua-lernen', key: questionKey('lib.nvim/lua-lernen', 'Was ist eine Metatable?'), known: true }), 'changed'],
    ['question_answer (changed the same day)', () => ops({ op: 'question_answer', id: 'lib.nvim/lua-lernen', key: questionKey('lib.nvim/lua-lernen', 'Was ist eine Metatable?'), known: false }), 'changed'],
    // XP and rewards in one write: the levels are named by their number as text, which the shim must not read as a list
    ['path_levels', () => ops({ op: 'path_levels', id: 'lib.nvim/lua-lernen', levels: { list: [{ threshold: 20, unit: 'xp' }, { threshold: 60, unit: 'xp' }] } }), 'changed'],
    ['path_xp (points and rewards)', () => ops({ op: 'path_xp', id: 'lib.nvim/lua-lernen', points: { meta: 40, cc: 20 }, rewards: { 1: 'Tee', 2: 'Kino' } }), 'changed'],
    ['path_xp (taken away)', () => ops({ op: 'path_xp', id: 'lib.nvim/lua-lernen', points: { cc: '' }, rewards: { 1: '' } }), 'changed'],
    ['node_set on a parent (refused)', () => ops({ op: 'node_set', id: 'lib.nvim/lua-lernen', point: 'syntax', state: 'learned' })],
    // the head of a path (the form of the path view): a list, a text, an icon, a key removed again, a refused project
    ['path_set (title, status, areas, links, icon)', () => ops({ op: 'path_set', id: 'lib.nvim/lua-lernen', patch: { title: 'Lua richtig lernen', status: 'parked', areas: ['lib.nvim', 'nvim-config'], links: ['https://www.lua.org'], icon: '🌙' } })],
    ['path_set (tags)', () => ops({ op: 'path_set', id: 'lib.nvim/lua-lernen', patch: { tags: ['on-workstation', 'rust'] } })],
    ['path_set (keys removed with null)', () => ops({ op: 'path_set', id: 'lib.nvim/lua-lernen', patch: { links: null, icon: null, areas: null } })],
    ['path_set with a project that does not exist (refused)', () => ops({ op: 'path_set', id: 'lib.nvim/lua-lernen', patch: { project: 'lib.nvim/no-such-project' } })],
    ['project_new from the learning template', () => ops({ op: 'project_new', area: 'lib.nvim', title: 'A compared curriculum', template: 'learning' })],
    ['promote', () => ops({ op: 'promote', container: 'lib.nvim/lua-lernen', point: 'wiki' })],
    ['unpromote', () => ops({ op: 'unpromote', container: 'lib.nvim/lua-lernen', point: 'wiki' })],
    ['a wrong id and a good change in one request', () => ops({ op: 'set', id: 'lib.nvim/nope', patch: { prio: 1 } }, { op: 'set', id: 'lib.nvim/epsilon', patch: { prio: 1 } })],
    ['a stale if_match', () => ops({ op: 'set', id: 'lib.nvim/alpha', patch: { prio: 3 }, if_match: 'sha256:0000000000000000' })],
    ['a dry run', () => JSON.stringify({ client_op_id: 'cmp', dry_run: true, ops: [{ op: 'new', area: 'lib.nvim', title: 'Dry' }] })],
    // nvim names the machine it runs on (`finished_on`), a browser knows none (ops.test.mjs): both are told one here
    ['done of a file task', () => ops({ op: 'done', id: 'lib.nvim/beta', confirm: confirm('lib.nvim/beta'), finished_on: 'compare-box' })],
    ['done of a folder task', () => ops({ op: 'done', id: 'lib.nvim/fold', confirm: confirm('lib.nvim/fold'), finished_on: 'compare-box' })],
    ['reopen', () => ops({ op: 'reopen', id: 'lib.nvim/done-here' })],
    ['a request the engine refuses as a whole', () => JSON.stringify({ client_op_id: 'cmp', schema: 99, ops: [{ op: 'set', id: 'lib.nvim/alpha', patch: {} }] })],
    // the contacts: a file of their own per person, the notes as the section of the language, the taken id gets -2
    ['contact_new with fields and notes', () => ops({ op: 'contact_new', area: 'lib.nvim', name: 'Rick Beispiel', fields: { org: 'Beispiel GmbH', role: 'Support', emails: ['rick@example.org'], phones: ['+43 1 2345678'], tz: 'Europe/Vienna', tags: ['t2', 'kunde'] }, body: '\n## Notes\nLikes tea.\n', lang: 'en' })],
    ['contact_new with the same name', () => ops({ op: 'contact_new', area: 'lib.nvim', name: 'Rick Beispiel' })],
    ['contact_set (a key changed, one removed)', () => ops({ op: 'contact_set', id: 'lib.nvim/rick-beispiel', patch: { role: 'Lead', org: null } })],
    ['contact_set refused (no mail address, and the answer names none)', () => ops({ op: 'contact_set', id: 'lib.nvim/rick-beispiel', patch: { emails: ['nope'] } })],
  ];
  /**
   * The bytes of a file (hex). A line of the answers to the self checks names the second it was written in (`at`), and
   * the two engines write one after the other: only that is left out.
   */
  const bytes = (path, hex) =>
    hex !== undefined && /\/answers-\d{4}-\d{2}\.jsonl$/.test(path)
      ? Buffer.from(hex, 'hex').toString('utf8').replace(/"at":(?:"[^"]*"|\d+)/g, '"at":0')
      : hex;
  const compare = (name, request) => {
    const here = web.call('ops', request, { root: '/vault', today: TODAY });
    const there = nvim('ops', request);
    assert.equal(mask(here.text), mask(there), `${name}: the answer differs`);
    const left = filesInVm(web.fs, '/vault');
    const right = filesOnDisk(nvimVault);
    const differ = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter((p) => bytes(p, left[p]) !== bytes(p, right[p]));
    assert.deepEqual(differ, [], `${name}: files that differ between the web engine and nvim`);
    return JSON.parse(here.text);
  };
  for (const [name, build, outcome] of steps) {
    const answer = compare(name, build());
    // two refusals are equal too: where it says so, the change was made
    if (outcome) assert.equal(answer.results[0].outcome, outcome, name);
  }
  // the types of the calendar entries: each change on the version the one before left, the last one with what counts otherwise
  let etag = '';
  for (const [op, id, patch, outcome] of [
    ['time_category_set', 'club_life', { label: { de: 'Verein', en: 'Club' }, counts_as: 'none', colour: 3 }, 'created'],
    ['time_type_set', 'club', { label: { de: 'Verein', en: 'Club' }, category: 'club_life', mark: 'V' }, 'created'],
    ['time_category_set', 'club_life', { counts_as: 'work' }, 'changed'],
    ['time_type_remove', 'club', undefined, 'removed'],
  ]) {
    const [entry] = compare(`${op} ${id}`, ops({ op, id, ...(patch ? { patch } : {}), if_match: etag })).results;
    assert.equal(entry.outcome, outcome, `${op} ${id}: ${JSON.stringify(entry)}`);
    etag = entry.etag_after;
  }
  // a positive check: the contacts were written (a comparison of two refusals would pass too)
  assert.ok(filesOnDisk(nvimVault)['lib.nvim/CONTACTS/rick-beispiel.md'], 'the first contact is a file');
  assert.ok(filesOnDisk(nvimVault)['lib.nvim/CONTACTS/rick-beispiel-2.md'], 'the second one has the id -2');
  assert.match(web.call('contacts', null, { root: '/vault', today: TODAY }).text, /"total":2/);
  // the contacts as the page reads them: the list and one contact, the same on both sides
  assert.equal(mask(web.call('contacts', null, { root: '/vault', today: TODAY }).text), mask(nvim('contacts')), 'contacts');
  assert.equal(
    mask(web.call('contact', JSON.stringify({ params: { id: 'lib.nvim/rick-beispiel' } }), { root: '/vault', today: TODAY }).text),
    mask(nvim('contact', JSON.stringify({ id: 'lib.nvim/rick-beispiel' }))),
    'contact',
  );
  compare('contact_delete', ops({ op: 'contact_delete', id: 'lib.nvim/rick-beispiel-2' }));
  // what the page reads after all these writes: the same documents on both sides (numbers written as "2.0" are read as 2)
  for (const method of ['snapshot', 'list', 'order', 'check']) {
    assert.equal(mask(web.call(method, null, { root: '/vault', today: TODAY }).text), mask(nvim(method)), `${method} after the writes`);
  }
  web.close();
});
