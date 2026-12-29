// The page Look up (the area Documents): the commands of the engine, its public documents and, later, a folder of Markdown the
// person chooses. This file is the pure part: it takes the text of `tasks --help` apart into one entry per command and cuts a
// Markdown document into sections, so that a search finds a command or a section and not a whole 140 kB file. It reads no
// file (lookupData.ts brings the text) and draws nothing (views/LookupView.svelte).
//
// The command list is not kept by hand: the engine has no list of its commands as data, only the text of `tasks --help`,
// and tools/gen-reference.py freezes that text (ui/src/reference/commands.txt) at the commit of engine.lock; the test of
// this page fails when the copy is older than the pin.

import type { DocEntry } from 'appkit-ui/docs';

/** One thing the page can show. */
export interface LookupItem extends DocEntry {
  /** The source it belongs to (`LookupSource.id`). */
  source: string;
  /** A command of the engine (shown as code, copied as a command) or a section of a document (Markdown). */
  kind: 'command' | 'doc';
  /** What the copy button of a command puts on the clipboard (`tasks list`); only for a command. */
  copy?: string;
  /** The file of a section read from a chosen folder, relative to it; shown beside the title. */
  where?: string;
}

/** A group of items in the outline of the page. */
export interface LookupSource {
  id: string;
  /** Said by the page in its own language; for a document this is the file name. */
  label: string;
  items: LookupItem[];
}

/** The text of `tasks --help` taken apart. */
export interface ParsedHelp {
  /** The usage lines above the list of commands. */
  usage: string;
  commands: { name: string; text: string }[];
  /** The global options below the list. */
  globals: string;
}

/** The name of a command from its first line: the words before the first argument (`learn next`, not `learn next [<area>]`). */
export function commandName(line: string): string {
  const words: string[] = [];
  for (const word of line.trim().split(/\s+/)) {
    if (/^[[<(-]/.test(word) || words.length === 3) break;
    words.push(word);
  }
  return words.join(' ');
}

/** The engine's `tasks --help` as usage, one entry per command, and the global options. */
export function parseHelp(help: string): ParsedHelp {
  const lines = help.replace(/\r\n?/g, '\n').split('\n');
  const from = lines.findIndex((l) => l.trim() === 'commands:');
  const to = lines.findIndex((l, i) => i > from && l.startsWith('global options:'));
  if (from < 0 || to < 0) return { usage: help.trim(), commands: [], globals: '' };
  const commands: { name: string; text: string }[] = [];
  let current: string[] | null = null;
  const close = (): void => {
    if (current === null) return;
    const text = current.join('\n').replace(/\s+$/, '');
    commands.push({ name: commandName(current[0] ?? ''), text });
    current = null;
  };
  for (const line of lines.slice(from + 1, to)) {
    // an entry starts at indent 2; what is indented more belongs to the entry above, a blank line ends nothing
    if (/^ {2}\S/.test(line)) {
      close();
      current = [line.slice(2)];
    } else if (current !== null && line.trim() !== '') {
      current.push(line.startsWith('  ') ? line.slice(2) : line);
    }
  }
  close();
  return {
    usage: lines.slice(0, from).join('\n').trim(),
    commands: commands.filter((c) => c.name !== ''),
    globals: lines.slice(to).join('\n').trim(),
  };
}

/** The items of the commands: usage first, then each command by its name, then the global options. */
export function commandItems(help: string, labels: { usage: string; globals: string }, source = 'commands'): LookupItem[] {
  const parsed = parseHelp(help);
  const items: LookupItem[] = [];
  if (parsed.usage !== '') items.push({ id: `${source}:usage`, source, kind: 'doc', title: labels.usage, text: '```\n' + parsed.usage + '\n```' });
  const seen = new Map<string, number>();
  for (const c of parsed.commands) {
    const n = (seen.get(c.name) ?? 0) + 1;
    seen.set(c.name, n);
    items.push({ id: `${source}:${c.name}${n > 1 ? `~${n}` : ''}`, source, kind: 'command', title: `tasks ${c.name}`, text: c.text, copy: `tasks ${c.name}` });
  }
  if (parsed.globals !== '') items.push({ id: `${source}:globals`, source, kind: 'doc', title: labels.globals, text: '```\n' + parsed.globals + '\n```' });
  return items;
}

/** The text of a heading line without Markdown marks, for a title. */
function headingTitle(line: string): string {
  return line
    .replace(/^#+\s*/, '')
    .replace(/[`*_]/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .trim();
}

/**
 * A Markdown document cut at its headings of level 2 and 3 (a `#` inside a code fence is no heading): the text before the
 * first one is the section of the document's own title. A heading with nothing under it is joined to the next section's text,
 * so a title that only introduces its subsections is not an empty entry.
 */
export function sections(markdown: string, source: string, docTitle: string): LookupItem[] {
  const out: LookupItem[] = [];
  let title = docTitle;
  let body: string[] = [];
  let fence: { char: string; len: number } | null = null;
  const ids = new Map<string, number>();
  const flush = (): void => {
    const text = body.join('\n').trim();
    // only a heading line in it, or nothing: the next section carries it on
    if (text === '' || (body.filter((l) => l.trim() !== '').length <= 1 && /^#{2,3}\s/.test(text))) return;
    const base = `${source}:${title}`;
    const n = (ids.get(base) ?? 0) + 1;
    ids.set(base, n);
    out.push({ id: n > 1 ? `${base}~${n}` : base, source, kind: 'doc', title, text });
    body = [];
  };
  for (const line of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const mark = /^\s*(```+|~~~+)(.*)$/.exec(line);
    if (mark) {
      const run = mark[1]!;
      if (fence === null) fence = { char: run[0]!, len: run.length };
      // a closing fence has the same character, is at least as long and has no text behind it
      else if (run[0] === fence.char && run.length >= fence.len && mark[2]!.trim() === '') fence = null;
    }
    if (fence === null && !mark && /^#{2,3}\s+\S/.test(line)) {
      flush();
      title = headingTitle(line);
    }
    body.push(line);
  }
  flush();
  return out;
}

/** The sources of the page in the order of its outline. */
export function lookupSources(parts: { id: string; label: string; items: LookupItem[] }[]): LookupSource[] {
  return parts.filter((p) => p.items.length > 0);
}

/** The title of a Markdown document: its first level-1 heading, else `fallback`. */
export function documentTitle(markdown: string, fallback: string): string {
  const m = /^#\s+(.+)$/m.exec(markdown);
  return m ? headingTitle(m[0]) : fallback;
}
