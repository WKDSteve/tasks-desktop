// The folder of Markdown the person chooses on the page Look up (cheat sheets, use cases, workflows of their own): read once
// from a folder handle of the browser (`showDirectoryPicker`; Firefox and Safari hand over the files of a folder input,
// `appkit-web/folder-input` makes a folder of them), kept in the memory of the page and nowhere else. Nothing is
// uploaded, stored or written; a reload forgets it. The page names no folder of its own: any folder will do, and none is
// built into the app (a public repository ships only its own public documents, see lookup.ts).
//
// The walk is bounded, because a chosen folder may be a whole repository or a disk: a depth, a count of files, a size per
// file and a total, each with its own report, so the page can say what it left out and why. A folder or file whose name
// starts with a dot, and `node_modules`, is never opened. A name is not trusted: it is only shown as text.

import { documentTitle, sections, type LookupItem } from './lookup';

/** The folders a walk goes down at most (the chosen folder is depth 0). */
export const FOLDER_DEPTH = 8;
/** The Markdown files read at most. */
export const FOLDER_FILES = 1500;
/** The size of one file read at most; a larger one is left out. */
export const FOLDER_FILE_BYTES = 512 * 1024;
/** The text read at most in all. */
export const FOLDER_TOTAL_BYTES = 16 * 1024 * 1024;

/** What the walk needs of a file: a `File` of the browser gives its text, one of a folder input its bytes. */
type Content = { size: number; text(): Promise<string> } | { size: number; arrayBuffer(): Promise<ArrayBuffer> };

/** What the walk needs of a file handle (the browser's `FileSystemFileHandle`). */
export interface FileLike {
  kind: 'file';
  name: string;
  getFile(): Promise<Content>;
}

/** What the walk needs of a folder handle (the browser's `FileSystemDirectoryHandle`). */
export interface DirLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileLike | DirLike>;
}

/** What the walk found and what it left out. */
export interface FolderRead {
  name: string;
  /** The Markdown files read. */
  files: number;
  items: LookupItem[];
  /** What was left out, by reason (a count each). */
  left: { large: number; unreadable: number; depth: number; count: number; total: number };
  /** The walk stopped before the end (the count or the total was reached, or the person ended it). */
  partial: boolean;
}

const MARKDOWN = /\.(md|markdown)$/i;

/** Whether a name is one the walk never opens. */
export function isSkipped(name: string): boolean {
  return name.startsWith('.') || name === 'node_modules';
}

/** The text of a file, UTF-8 without its mark at the start, as `File.text()` reads it. */
const textOf = async (file: Content): Promise<string> => ('text' in file ? file.text() : new TextDecoder().decode(await file.arrayBuffer()));

/** The path as one text: names joined by `/`. */
const join = (parent: string, name: string): string => (parent === '' ? name : `${parent}/${name}`);

/**
 * The Markdown files of `root` cut into sections, each section an item of the source `folder`. Files are read in the order
 * the browser lists them, sorted by path afterwards so the list does not depend on it. `signal` ends the walk between two files.
 */
export async function readFolder(root: DirLike, signal?: AbortSignal): Promise<FolderRead> {
  const left = { large: 0, unreadable: 0, depth: 0, count: 0, total: 0 };
  const found: { path: string; text: string }[] = [];
  let bytes = 0;
  let partial = false;

  const walk = async (dir: DirLike, path: string, depth: number): Promise<void> => {
    let entries: (FileLike | DirLike)[] = [];
    try {
      for await (const entry of dir.values()) entries.push(entry);
    } catch {
      left.unreadable += 1;
      return;
    }
    entries = entries.filter((e) => !isSkipped(e.name)).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (signal?.aborted || partial) {
        partial = true;
        return;
      }
      if (entry.kind === 'directory') {
        if (depth >= FOLDER_DEPTH) left.depth += 1;
        else await walk(entry, join(path, entry.name), depth + 1);
        continue;
      }
      if (!MARKDOWN.test(entry.name)) continue;
      if (found.length >= FOLDER_FILES) {
        left.count += 1;
        partial = true;
        return;
      }
      try {
        const file = await entry.getFile();
        if (file.size > FOLDER_FILE_BYTES) {
          left.large += 1;
          continue;
        }
        if (bytes + file.size > FOLDER_TOTAL_BYTES) {
          left.total += 1;
          partial = true;
          return;
        }
        const text = await textOf(file);
        bytes += file.size;
        found.push({ path: join(path, entry.name), text });
      } catch {
        left.unreadable += 1;
      }
    }
  };

  await walk(root, '', 0);
  found.sort((a, b) => a.path.localeCompare(b.path));
  const items = found.flatMap((f) => {
    const title = documentTitle(f.text, f.path.split('/').pop() ?? f.path);
    return sections(f.text, 'folder', title).map((s) => ({ ...s, id: `folder:${f.path}:${s.id.slice('folder:'.length)}`, where: f.path }));
  });
  return { name: root.name, files: found.length, items, left, partial };
}
