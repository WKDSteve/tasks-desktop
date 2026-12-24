// The folder the person chooses on the page Look up: what the walk reads, what it never opens and what it leaves out, each with
// its report. A fake tree stands in for the browser's folder handle.

import { folderOfFiles } from 'appkit-web/folder-input';
import { describe, expect, it } from 'vitest';
import { FOLDER_DEPTH, FOLDER_FILE_BYTES, FOLDER_FILES, FOLDER_TOTAL_BYTES, isSkipped, readFolder, type DirLike, type FileLike } from './lookupFolder';

type Tree = { [name: string]: string | { size: number; text?: string } | 'unreadable' | Tree };

function dir(name: string, tree: Tree): DirLike {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const [n, v] of Object.entries(tree)) {
        if (typeof v === 'object' && !('size' in v)) yield dir(n, v as Tree);
        else yield file(n, v as string | { size: number; text?: string } | 'unreadable');
      }
    },
  };
}

function file(name: string, v: string | { size: number; text?: string } | 'unreadable'): FileLike {
  return {
    kind: 'file',
    name,
    async getFile() {
      if (v === 'unreadable') throw new Error('gone');
      if (typeof v === 'string') return { size: v.length, text: async () => v };
      return { size: v.size, text: async () => v.text ?? 'x'.repeat(8) };
    },
  };
}

describe('readFolder', () => {
  it('reads the Markdown files, cut into sections, sorted by path, and says where each one came from', async () => {
    const read = await readFolder(
      dir('notes', {
        'b.md': '# B\n\n## Two\n\nbody\n',
        a: { 'z.markdown': '# Z\n\ntext\n', 'skip.txt': 'not markdown' },
        'A.MD': '# A\n\n## One\n\nbody\n',
      }),
    );
    expect(read.files).toBe(3);
    expect(read.items.map((i) => `${i.where}|${i.title}`)).toEqual(['A.MD|A', 'A.MD|One', 'a/z.markdown|Z', 'b.md|B', 'b.md|Two']);
    expect(read.items.every((i) => i.source === 'folder' && i.kind === 'doc')).toBe(true);
    expect(new Set(read.items.map((i) => i.id)).size).toBe(read.items.length);
    expect(read.partial).toBe(false);
  });

  it('reads the folder of an input (Firefox, Safari) like a chosen one: its files give bytes, no text', async () => {
    const picked = (path: string, text: string) => {
      const bytes = new TextEncoder().encode(text);
      return { name: path.split('/').pop()!, size: bytes.byteLength, webkitRelativePath: path, arrayBuffer: async () => bytes.buffer as ArrayBuffer };
    };
    const files = [
      picked('cheats/sub/umlaut.md', '\ufeff# Bücher\n\ntext\n'),
      picked('cheats/.git/x.md', '# hidden\n'),
      picked('cheats/node_modules/y.md', '# module\n'),
      picked('cheats/notes.txt', 'no markdown'),
      picked('cheats/big.md', 'x'.repeat(FOLDER_FILE_BYTES + 1)),
    ];
    const read = await readFolder(folderOfFiles(files) as DirLike);
    expect(read.name).toBe('cheats');
    expect(read.files).toBe(1);
    expect(read.items.map((i) => [i.where, i.title])).toEqual([['sub/umlaut.md', 'Bücher']]);
    expect(read.left).toEqual({ large: 1, unreadable: 0, depth: 0, count: 0, total: 0 });
  });

  it('never opens a hidden folder, a hidden file or node_modules', async () => {
    expect(isSkipped('.git')).toBe(true);
    expect(isSkipped('node_modules')).toBe(true);
    expect(isSkipped('notes')).toBe(false);
    const read = await readFolder(dir('r', { '.git': { 'x.md': '# X\n\nsecret\n' }, node_modules: { 'y.md': '# Y\n\nz\n' }, '.hidden.md': '# H\n\nh\n', 'ok.md': '# Ok\n\nfine\n' }));
    expect(read.items.map((i) => i.where)).toEqual(['ok.md']);
  });

  it('leaves out a file that is too large and one that cannot be read, and counts them', async () => {
    const read = await readFolder(dir('r', { 'big.md': { size: FOLDER_FILE_BYTES + 1 }, 'bad.md': 'unreadable', 'ok.md': '# Ok\n\nfine\n' }));
    expect(read.files).toBe(1);
    expect(read.left).toMatchObject({ large: 1, unreadable: 1 });
  });

  it('does not go below the depth limit and counts the folders it left', async () => {
    let tree: Tree = { 'deep.md': '# Deep\n\nx\n' };
    for (let i = 0; i < FOLDER_DEPTH + 2; i += 1) tree = { [`d${i}`]: tree };
    const read = await readFolder(dir('r', tree));
    expect(read.files).toBe(0);
    expect(read.left.depth).toBe(1);
  });

  it('stops at the count of files and says it stopped early', async () => {
    const tree: Tree = {};
    for (let i = 0; i < FOLDER_FILES + 5; i += 1) tree[`f${String(i).padStart(5, '0')}.md`] = `# F${i}\n\nx\n`;
    const read = await readFolder(dir('r', tree));
    expect(read.files).toBe(FOLDER_FILES);
    expect(read.partial).toBe(true);
    expect(read.left.count).toBe(1);
  });

  it('stops at the total of text and says it stopped early', async () => {
    const each = FOLDER_FILE_BYTES;
    const n = Math.ceil(FOLDER_TOTAL_BYTES / each) + 1;
    const tree: Tree = {};
    for (let i = 0; i < n; i += 1) tree[`f${String(i).padStart(3, '0')}.md`] = { size: each };
    const read = await readFolder(dir('r', tree));
    expect(read.partial).toBe(true);
    expect(read.left.total).toBe(1);
    expect(read.files).toBe(Math.floor(FOLDER_TOTAL_BYTES / each));
  });

  it('ends between two files when asked to, with what it has', async () => {
    const stop = new AbortController();
    const tree: Tree = { 'a.md': '# A\n\nx\n', 'b.md': '# B\n\ny\n' };
    const handle = dir('r', tree);
    const first = handle.values.bind(handle);
    handle.values = async function* () {
      for await (const e of first()) {
        yield e;
        stop.abort();
      }
    };
    const read = await readFolder(handle, stop.signal);
    expect(read.partial).toBe(true);
    expect(read.files).toBeLessThan(2);
  });

  it('says a folder that cannot be listed is unreadable and goes on', async () => {
    const broken: DirLike = {
      kind: 'directory',
      name: 'broken',
      // eslint-disable-next-line require-yield
      async *values() {
        throw new Error('placeholder of a sync client');
      },
    };
    const root = dir('r', { 'ok.md': '# Ok\n\nfine\n' });
    const first = root.values.bind(root);
    root.values = async function* () {
      yield broken;
      yield* first();
    };
    const read = await readFolder(root);
    expect(read.left.unreadable).toBe(1);
    expect(read.files).toBe(1);
  });
});
