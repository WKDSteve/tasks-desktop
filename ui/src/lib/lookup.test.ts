// The page Look up, the pure part: `tasks --help` taken apart, a document cut at its headings, and the frozen copy of the
// engine's text (ui/src/reference, tools/gen-reference.py) names the commands the page is for.

import { describe, expect, it } from 'vitest';
import { commandItems, commandName, documentTitle, parseHelp, sections } from './lookup';
import { LOOKUP_KEYS, lookupText } from './lookupTexts';
import helpText from '../reference/commands.txt?raw';
import { placeholders } from './chunkTexts';

const HELP = `usage: tasks <command> [args]
       nvim -l scripts/tasks.lua <command>

commands:
  list [<area>] [--status=a,b]
       [--kind=k]
  learn next [<area>] [--n=N]
                                          the next points of the paths
  path-new <area> <title>
  path-new <area> --from=<draft.md>

  export [--top=N]           all-areas overview

global options: --vault=<dir>
                --today=YYYY-MM-DD
`;

describe('commandName', () => {
  it('stops at the first argument', () => {
    expect(commandName('list [<area>] [--x]')).toBe('list');
    expect(commandName('learn next [<area>]')).toBe('learn next');
    expect(commandName('path <area>/<slug> [--machine=x]')).toBe('path');
    expect(commandName('export [--top=N]           all-areas overview')).toBe('export');
  });
});

describe('parseHelp', () => {
  const parsed = parseHelp(HELP);
  it('makes one entry per command, a continuation line belongs to the entry above', () => {
    expect(parsed.commands.map((c) => c.name)).toEqual(['list', 'learn next', 'path-new', 'path-new', 'export']);
    expect(parsed.commands[0]!.text).toBe('list [<area>] [--status=a,b]\n     [--kind=k]');
    expect(parsed.commands[1]!.text).toContain('the next points of the paths');
  });
  it('keeps the usage and the global options apart', () => {
    expect(parsed.usage.startsWith('usage: tasks <command>')).toBe(true);
    expect(parsed.globals).toContain('--today=YYYY-MM-DD');
  });
  it('gives the text back whole when it has no list of commands', () => {
    expect(parseHelp('nothing here').commands).toEqual([]);
  });
});

describe('commandItems', () => {
  it('gives each command an id of its own, also for one named twice, and a command to copy', () => {
    const items = commandItems(HELP, { usage: 'Usage', globals: 'Global options' });
    expect(items.map((i) => i.id)).toEqual([
      'commands:usage',
      'commands:list',
      'commands:learn next',
      'commands:path-new',
      'commands:path-new~2',
      'commands:export',
      'commands:globals',
    ]);
    expect(items.find((i) => i.id === 'commands:learn next')!.copy).toBe('tasks learn next');
    expect(items[0]!.kind).toBe('doc');
  });
});

describe('sections', () => {
  const md = '# Title\n\nintro\n\n## One\n\nbody one\n\n```\n## not a heading\n```\n\n### Two\n\nbody two\n\n## Empty\n\n## Last\n\nend\n';
  it('cuts at level 2 and 3 headings and not inside a fence', () => {
    const out = sections(md, 'doc', 'Title');
    expect(out.map((s) => s.title)).toEqual(['Title', 'One', 'Two', 'Last']);
    expect(out[1]!.text).toContain('## not a heading');
  });
  it('lets a heading with nothing under it go to the next section', () => {
    const last = sections(md, 'doc', 'Title').at(-1)!;
    expect(last.text).toContain('## Empty');
    expect(last.text).toContain('end');
  });
  it('closes a fence only with the same character, at least as long and nothing behind it', () => {
    const long = '## A\n\n````\n```\n## inside\n```\n````\n\n## B\n\nb\n';
    expect(sections(long, 'd', 'T').map((s) => s.title)).toEqual(['A', 'B']);
    const text = '## A\n\n```\n```js\n## inside\n```\n\n## B\n\nb\n';
    expect(sections(text, 'd', 'T').map((s) => s.title)).toEqual(['A', 'B']);
    const tilde = '## A\n\n~~~\n```\n## inside\n~~~\n\n## B\n\nb\n';
    expect(sections(tilde, 'd', 'T').map((s) => s.title)).toEqual(['A', 'B']);
  });
  it('names two sections of one title apart', () => {
    const out = sections('## A\n\nx\n\n## A\n\ny\n', 'd', 'T');
    expect(out.map((s) => s.id)).toEqual(['d:A', 'd:A~2']);
  });
});

describe('documentTitle', () => {
  it('takes the first level-one heading', () => {
    expect(documentTitle('text\n# The `Title`\n', 'x')).toBe('The Title');
    expect(documentTitle('no heading', 'x')).toBe('x');
  });
});

describe('the frozen copy of the engine text (that it is the pin of engine.lock: web/reference.test.mjs)', () => {
  it('lists the commands the page is for', () => {
    const names = parseHelp(helpText).commands.map((c) => c.name);
    expect(names.length).toBeGreaterThan(50);
    expect(names).toEqual(expect.arrayContaining(['list', 'new', 'set', 'done', 'claim']));
  });
});

describe('the words of the page', () => {
  it('name the same placeholders in both languages', () => {
    for (const key of LOOKUP_KEYS) {
      expect(placeholders(lookupText('de', key, {}))).toEqual(placeholders(lookupText('en', key, {})));
    }
  });
});
