// The files of a vault folder in the web variant: read from a folder the user picked (File System Access API) into
// plain bytes, put into the in-memory file system of the engine's VM, and compared with that state later to find what
// the engine changed (the list the write-back of step 8 walks).
//
// The folder is the user's, but its names and sizes are untrusted input: a name with a separator, a NUL or a dot
// segment never becomes a path, a file over the cap is skipped and reported, and a folder over the budget is refused
// as a whole -- a vault read only in part would show wrong data without a word.

import { isDir, isFile, mkdirTree, removeTree, type MemFs } from './engine.ts';

/** The part of a `FileSystemFileHandle` the reader uses. */
export interface FileHandleLike {
  kind: 'file';
  name: string;
  getFile(): Promise<{
    size: number;
    lastModified?: number;
    arrayBuffer(): Promise<ArrayBuffer>;
    /** A part of the file (a `Blob` has it); without it the whole file is read and cut. */
    slice?(start: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> };
  }>;
}

/** The part of a `FileSystemDirectoryHandle` the reader uses. */
export interface DirHandleLike {
  kind: 'directory';
  name: string;
  values(): AsyncIterable<FileHandleLike | DirHandleLike>;
}

export interface LoadLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
  maxDepth: number;
  /** The largest file of the series of the figures (`isSeriesPath`) that is read and written. */
  maxSeriesFileBytes: number;
  /** All files of the series together; the newest months are read first. */
  maxSeriesBytes: number;
}

export const DEFAULT_LIMITS: Readonly<LoadLimits> = {
  maxFiles: 20_000,
  maxFileBytes: 4 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxDepth: 32,
  maxSeriesFileBytes: 1024 * 1024,
  maxSeriesBytes: 8 * 1024 * 1024,
};

/**
 * The folder of the VM where a file the page sends (an attachment, a board) waits for the engine (`upload_dir` of
 * `ops`): outside the vault, so it is never taken for a file of the vault; emptied after every request. Here and not in
 * `uploads.ts`: the worker is built of this module (web/worker-source.mjs), not of that one.
 */
export const UPLOAD_DIR = '/home/web/upload';

/** The marker file of a vault (tasks.nvim `vault_marker.lua`): layout version, extra areas, defaults. */
export const MARKER_FILE = 'tasks-vault.json';

/**
 * Files at the root of the vault that are read besides the task files (data classes, vault marker, area groups, the
 * repositories on GitHub whose commits a report links: tasks.nvim `commit_links`, the vault's own types of the calendar
 * entries: `time_types`).
 */
export const ROOT_FILES: ReadonlySet<string> = new Set(['areas.json', MARKER_FILE, 'area-groups.json', 'commit-links.json', 'time-types.json']);

const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules']);

export interface Skipped {
  path: string;
  reason: 'name' | 'too-large' | 'unreadable';
}

/** What the folder said about a file when it was read: the write-back compares the file on disk with it. */
export interface FileStamp {
  /** The size of the bytes that were read. */
  size: number;
  /** `File.lastModified` of the file those bytes came from; undefined when the handle does not tell. */
  lastModified: number | undefined;
}

export interface LoadedVault {
  /** Path relative to the vault folder, `/` separated -> bytes. */
  files: Map<string, Uint8Array>;
  /** The stamp each file of `files` had when it was read. */
  stamps: Map<string, FileStamp>;
  skipped: Skipped[];
  /**
   * The files of the series of the figures that are there and were not read (or its folder, when it could not be
   * listed). Apart from `skipped`: a series that is missing costs the history, never the writes of the tasks.
   */
  seriesLeft: Skipped[];
  /** Where the claims are. They are in `files` under the paths they have, so the engine judges them by its own rules. */
  claims: ClaimsPlace;
  totalBytes: number;
}

/** The folder is over a budget (files, total bytes, depth): nothing is returned, because a part would mislead. */
export class VaultLimitError extends Error {
  readonly limit: keyof LoadLimits;

  constructor(limit: keyof LoadLimits, message: string) {
    super(message);
    this.name = 'VaultLimitError';
    this.limit = limit;
  }
}

/**
 * Files as the record the worker messages carry (relative path -> bytes). The paths come from the folder the person
 * picked, so a key can be `__proto__`: on a plain `{}` that assignment sets the prototype and the file is lost (or
 * worse, an object of the folder's making becomes the prototype). Without a prototype the key is an ordinary own
 * property, and it survives the structured clone of `postMessage` as one.
 */
export function filesRecord(entries: Iterable<readonly [string, Uint8Array]>): Record<string, Uint8Array> {
  const record: Record<string, Uint8Array> = Object.create(null);
  for (const [path, bytes] of entries) record[path] = bytes;
  return record;
}

/**
 * A name that may become one segment of a path inside the VM. A name that is no well-formed text (half a surrogate
 * pair) would come back from the VM as another one, and a file named `__proto__` would not come back at all (Emscripten
 * keeps the entries of a folder in a plain object): it would read as removed, and the write-back would remove it.
 */
export function safeName(name: unknown): name is string {
  return (
    typeof name === 'string' &&
    name !== '' &&
    name !== '.' &&
    name !== '..' &&
    name !== '__proto__' &&
    name.length <= 255 &&
    !/[/\\\0]/.test(name) &&
    name.isWellFormed()
  );
}

// What Windows takes for a device whatever the extension ("nul.md", "COM1.txt", "con .md"), also with the superscript
// digits it reads as digits.
const DEVICE = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])[ ]*(?:\.|$)/i;

/**
 * A name a new file or folder may get: one every system the vault may be synced to can hold. On Windows a device name
 * is no file (the write succeeds and the text is gone), a dot or a blank at the end is dropped (the file would have
 * another name than the page thinks), and ":" names a stream of another file.
 */
export function portableName(name: unknown): name is string {
  // eslint-disable-next-line no-control-regex
  return safeName(name) && !/[\u0000-\u001f\u007f<>:"|?*]/.test(name) && !/[. ]$/.test(name) && !DEVICE.test(name);
}

/** Whether the reader takes this file: a task file (`.md`) anywhere, a few named files at the root. */
export function wantedFile(name: string, atRoot: boolean): boolean {
  if (name.toLowerCase().endsWith('.md')) return true;
  return atRoot && ROOT_FILES.has(name);
}

/**
 * Whether `path` (relative to the vault) is an attachment: a file below an `assets/` folder of an item (a folder task,
 * a meeting, an entry of a checklist), never the vault's own root.
 */
export function isAssetPath(path: string): boolean {
  const segments = path.split('/');
  return segments.slice(1, -1).includes('assets');
}

/**
 * Whether a folder of the reader holds attachments: an `assets/` folder whose parent is an item in its folder form
 * (`<slug>/<slug>.md` beside it). An `assets/` of anything else (the pictures of a documentation folder) is not read:
 * its files would count against the budget and cost a look each.
 */
export function itemAssets(name: string, parent: string, siblings: readonly { kind: string; name: string }[]): boolean {
  return name === 'assets' && parent !== '' && siblings.some((e) => e.kind === 'file' && e.name === `${parent}.md`);
}

/** The folder of the engine's telemetry at the root of the vault. The page reads nothing in it but the series below. */
const TELEMETRY_DIR = '_Telemetry';
/** The folder of the series of the figures (tasks.nvim `history.DIR`). */
export const SERIES_DIR = `${TELEMETRY_DIR}/history`;
/** A month of the figures of the overview (tasks.nvim `history`) or of the learning figures (`learn_history`). */
const SERIES_FILE = /^(?:learn-)?([0-9]{4}-(?:0[1-9]|1[0-2]))\.jsonl$/;

/** Whether `path` is a file of the series of the figures: exactly the names the engine writes, right in their folder. */
export function isSeriesPath(path: string): boolean {
  return path.startsWith(`${SERIES_DIR}/`) && SERIES_FILE.test(path.slice(SERIES_DIR.length + 1));
}

/** The folder of the claims (tasks.nvim `claims.DIR`): at the root of a vault without git, else in the git folder. */
export const CLAIMS_DIR = '.claims';
const GIT = '.git';
/** The claims of a clone: in its git folder, which all its worktrees share. The page reads them and writes nothing there. */
export const CLONE_CLAIMS_DIR = `${GIT}/${CLAIMS_DIR}`;
/** What the engine puts beside the claims when it makes their folder. */
const CLAIMS_IGNORE = '.gitignore';
/** A claim holds a name, two times, a note and a place: far below this. */
const MAX_CLAIM_BYTES = 64 * 1024;
const MAX_CLAIMS = 5000;

/**
 * Where the claims of the folder are, seen from the page:
 * - `folder`      a vault without git: in `.claims` of the folder itself, read and written
 * - `clone`       the main checkout of a clone: in its git folder, read only
 * - `elsewhere`   a linked worktree (`.git` is a file): in the git folder of the clone, outside the folder
 * - `unreadable`  they are there and could not (all) be read
 */
export type ClaimsPlace = 'folder' | 'clone' | 'elsewhere' | 'unreadable';

/** A file of one area's claims, `<area>/<slug>.json` (names as the engine makes them). */
const CLAIM_FILE = /^[a-z0-9][a-z0-9-]*\.json$/;
const CLAIM_AREA = /^\w[\w.-]*$/;

/** Whether `path` is a file of the claims the page may write: only those of the folder itself, never of a git folder. */
export function isClaimPath(path: string): boolean {
  if (path === `${CLAIMS_DIR}/${CLAIMS_IGNORE}`) return true;
  const [dir, area, file, more] = path.split('/');
  return dir === CLAIMS_DIR && more === undefined && CLAIM_AREA.test(area ?? '') && CLAIM_FILE.test(file ?? '');
}

/** Whether `path` lies in a git folder or the folder of the claims at the root (what `claims` says is not written). */
export function isGitOrClaims(path: string): boolean {
  const top = path.split('/', 1)[0];
  return top === GIT || top === CLAIMS_DIR;
}

/**
 * The files of the claims and where they are. A clone gives those of its git folder and, as the engine does, the ones an
 * older tasks.nvim left in the checkout; the engine picks the one that counts. Throws nothing: a folder that cannot be
 * listed is `unreadable`.
 */
async function claimFiles(root: DirHandleLike): Promise<{ place: ClaimsPlace; files: Array<{ path: string; handle: FileHandleLike }> }> {
  const files: Array<{ path: string; handle: FileHandleLike }> = [];
  async function collect(dir: DirHandleLike, prefix: string): Promise<void> {
    for await (const area of dir.values()) {
      if (area.kind === 'file') {
        if (area.name === CLAIMS_IGNORE) files.push({ path: `${prefix}/${area.name}`, handle: area });
        continue;
      }
      if (!safeName(area.name) || !CLAIM_AREA.test(area.name)) continue;
      for await (const file of area.values()) {
        if (file.kind === 'file' && CLAIM_FILE.test(file.name)) files.push({ path: `${prefix}/${area.name}/${file.name}`, handle: file });
      }
    }
  }
  try {
    let git: FileHandleLike | DirHandleLike | undefined;
    let own: DirHandleLike | undefined;
    for await (const entry of root.values()) {
      if (entry.name === GIT) git = entry;
      else if (entry.name === CLAIMS_DIR && entry.kind === 'directory') own = entry;
    }
    if (git?.kind === 'file') return { place: 'elsewhere', files: [] };
    if (git) {
      for await (const entry of git.values()) {
        if (entry.name === CLAIMS_DIR && entry.kind === 'directory') await collect(entry, CLONE_CLAIMS_DIR);
      }
    }
    if (own) await collect(own, CLAIMS_DIR);
    if (files.length > MAX_CLAIMS) return { place: 'unreadable', files: files.slice(0, MAX_CLAIMS) };
    return { place: git ? 'clone' : 'folder', files };
  } catch {
    return { place: 'unreadable', files };
  }
}

/**
 * Whether the reader takes the file at `path`: a task file or a root file (`wantedFile`), an attachment, or a month of
 * the series of the figures, the one thing it takes below `_Telemetry/`.
 */
export function wantedPath(path: string): boolean {
  if (path.startsWith(`${TELEMETRY_DIR}/`)) return isSeriesPath(path);
  const segments = path.split('/');
  const name = segments[segments.length - 1] as string;
  return wantedFile(name, segments.length === 1) || isAssetPath(path);
}

/**
 * An attachment whose bytes the VM holds whole: the boards of the drawing surface (`assets/boards/`, the strokes and
 * their SVG), whose version the engine compares when one is saved again (`board_save` with `if_match`). Every other
 * attachment is a placeholder (`placeholderOf`): the VM needs its name, never its bytes.
 */
export function loadsWhole(path: string): boolean {
  return /(^|\/)assets\/boards\/[^/]+\.(?:ink\.json|svg)$/i.test(path) && !path.toLowerCase().endsWith('.md');
}

/** The first bytes of a placeholder: a NUL, so no text file of a vault is ever taken for one. */
const PLACEHOLDER_HEAD = '\u0000tasks-web-asset/1\n';

/**
 * What the VM holds in place of the attachment at `path`: a few bytes that name it. The engine lists, moves and removes
 * attachments by name only; the write-back turns a placeholder the engine moved or removed into a move or a removal of
 * the real file, and never writes a placeholder's bytes into the folder.
 */
export function placeholderOf(path: string): Uint8Array {
  return new TextEncoder().encode(`${PLACEHOLDER_HEAD}${path}\n`);
}

/** The path a placeholder stands for; null for any other bytes. */
export function placeholderPath(bytes: Uint8Array): string | null {
  const head = new TextEncoder().encode(PLACEHOLDER_HEAD);
  if (bytes.byteLength <= head.byteLength + 1 || bytes[bytes.byteLength - 1] !== 0x0a) return null;
  for (let i = 0; i < head.byteLength; i++) if (bytes[i] !== head[i]) return null;
  return new TextDecoder().decode(bytes.subarray(head.byteLength, bytes.byteLength - 1));
}

/**
 * The bytes of the file at `path` (relative to `root`, `/` separated) as the folder holds it now: each part is looked
 * up by its exact name among the entries of its folder, a folder for every part but the last, a file for that one.
 * `missing` when a part is not there or not of its kind (or a name is not one a path may hold), `too_large` over
 * `maxBytes`; with `head` a larger file gives its first `maxBytes` instead (`truncated`, cut at the end of a character).
 * The page's image files and the files of a report are read this way, one at a time, never into the VM.
 */
export async function readFileAt(
  root: DirHandleLike,
  path: string,
  maxBytes: number,
  head = false,
): Promise<{ bytes: Uint8Array; truncated?: true } | 'missing' | 'too_large'> {
  const parts = path.split('/');
  if (!parts.every(safeName)) return 'missing';
  let dir: DirHandleLike = root;
  for (const [i, part] of parts.entries()) {
    let found: FileHandleLike | DirHandleLike | undefined;
    for await (const entry of dir.values()) {
      if (entry.name === part) {
        found = entry;
        break;
      }
    }
    if (!found) return 'missing';
    if (i < parts.length - 1) {
      if (found.kind !== 'directory') return 'missing';
      dir = found;
      continue;
    }
    if (found.kind !== 'file') return 'missing';
    const file = await found.getFile();
    if (file.size > maxBytes) {
      if (!head) return 'too_large';
      // Only the first `maxBytes`, the bytes of a character the cut split dropped (`cut_at_character` of the hub).
      const part = file.slice ? await file.slice(0, maxBytes).arrayBuffer() : (await file.arrayBuffer()).slice(0, maxBytes);
      return { bytes: cutAtCharacter(new Uint8Array(part)), truncated: true };
    }
    return { bytes: new Uint8Array(await file.arrayBuffer()) };
  }
  return 'missing';
}

/**
 * The bytes without a character the end cut in two (`cut_at_character` of the hub): when the bytes are UTF-8 up to an
 * incomplete sequence at the end, that sequence goes. A text that is no UTF-8 elsewhere stays as it is, like the hub's.
 */
export function cutAtCharacter(bytes: Uint8Array): Uint8Array {
  const strict = new TextDecoder('utf-8', { fatal: true });
  const valid = (part: Uint8Array): boolean => {
    try {
      strict.decode(part);
      return true;
    } catch {
      return false;
    }
  };
  if (valid(bytes)) return bytes;
  // Walk back over at most three continuation bytes to the start of the last sequence.
  let start = bytes.length - 1;
  while (start >= 0 && bytes.length - start <= 4 && ((bytes[start] as number) & 0xc0) === 0x80) start -= 1;
  if (start < 0 || !valid(bytes.subarray(0, start))) return bytes;
  const lead = bytes[start] as number;
  const need = lead >= 0xf0 && lead <= 0xf4 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc2 && lead < 0xe0 ? 2 : 1;
  return need > 1 && bytes.length - start < need ? bytes.subarray(0, start) : bytes;
}

/** Whether the reader enters this folder: hidden folders (`.git`, `.obsidian`, ...) and `node_modules` are left out. */
export function wantedDir(name: string): boolean {
  return !name.startsWith('.') && !SKIPPED_DIRS.has(name);
}

/**
 * The files of the series of the figures below `root`, the newest month first (what does not fit the budget is then the
 * oldest). None when the vault keeps no series; throws when a folder on the way cannot be listed.
 */
async function seriesFiles(root: DirHandleLike): Promise<Array<{ path: string; handle: FileHandleLike }>> {
  let dir = root;
  for (const name of SERIES_DIR.split('/')) {
    let next: DirHandleLike | undefined;
    for await (const entry of dir.values()) if (entry.kind === 'directory' && entry.name === name) next = entry;
    if (!next) return [];
    dir = next;
  }
  const found: Array<{ path: string; handle: FileHandleLike; month: string }> = [];
  for await (const entry of dir.values()) {
    const month = entry.kind === 'file' ? SERIES_FILE.exec(entry.name)?.[1] : undefined;
    if (entry.kind === 'file' && month !== undefined) found.push({ path: `${SERIES_DIR}/${entry.name}`, handle: entry, month });
  }
  return found.sort((a, b) => (a.month !== b.month ? (a.month < b.month ? 1 : -1) : a.path < b.path ? -1 : 1));
}

/** Read the vault in `root` into memory. Throws `VaultLimitError` when it is over a budget. */
export async function readVaultFolder(root: DirHandleLike, limits: Partial<LoadLimits> = {}): Promise<LoadedVault> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const out: LoadedVault = { files: new Map(), stamps: new Map(), skipped: [], seriesLeft: [], claims: 'folder', totalBytes: 0 };

  // `assets`: the walk is below the `assets/` folder of an item, where every file is an attachment.
  async function walk(dir: DirHandleLike, prefix: string, depth: number, assets = false): Promise<void> {
    if (depth > lim.maxDepth) {
      throw new VaultLimitError('maxDepth', `the folder is nested deeper than ${lim.maxDepth} levels (at ${prefix})`);
    }
    const entries: Array<FileHandleLike | DirHandleLike> = [];
    for await (const entry of dir.values()) entries.push(entry);
    // The same order on every machine: the engine's documents must not depend on the order a file system lists.
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const path = prefix + entry.name;
      if (!safeName(entry.name)) {
        out.skipped.push({ path, reason: 'name' });
        continue;
      }
      if (entry.kind === 'directory') {
        if (path !== TELEMETRY_DIR && wantedDir(entry.name)) await walk(entry, `${path}/`, depth + 1, assets || itemAssets(entry.name, depth === 0 ? '' : dir.name, entries));
      } else if (entry.kind === 'file' && (wantedFile(entry.name, depth === 0) || assets)) {
        await take(entry, path, assets);
      }
    }
  }

  async function take(handle: FileHandleLike, path: string, asset: boolean): Promise<void> {
    if (out.files.size >= lim.maxFiles) {
      throw new VaultLimitError('maxFiles', `the folder holds more than ${lim.maxFiles} files to read`);
    }
    let bytes: Uint8Array;
    let lastModified: number | undefined;
    // An attachment is a placeholder with the stamp of the real file (its size and time): the content is not read. A
    // board is read whole (its version is compared), unless it is larger than a text: then it is a placeholder too.
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (asset && !wantedFile(name, false)) {
      try {
        const file = await handle.getFile();
        if (loadsWhole(path) && file.size <= lim.maxFileBytes) {
          bytes = new Uint8Array(await file.arrayBuffer());
          if (bytes.byteLength <= lim.maxFileBytes) {
            out.totalBytes += bytes.byteLength;
            out.files.set(path, bytes);
            out.stamps.set(path, { size: bytes.byteLength, lastModified: file.lastModified });
            return;
          }
        }
        bytes = placeholderOf(path);
        out.totalBytes += bytes.byteLength;
        out.files.set(path, bytes);
        out.stamps.set(path, { size: file.size, lastModified: file.lastModified });
      } catch {
        out.skipped.push({ path, reason: 'unreadable' });
      }
      return;
    }
    try {
      const file = await handle.getFile();
      if (file.size > lim.maxFileBytes) {
        out.skipped.push({ path, reason: 'too-large' });
        return;
      }
      lastModified = file.lastModified;
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      out.skipped.push({ path, reason: 'unreadable' });
      return;
    }
    // The size the handle announced is not the size that came: check what is in hand.
    if (bytes.byteLength > lim.maxFileBytes) {
      out.skipped.push({ path, reason: 'too-large' });
      return;
    }
    out.totalBytes += bytes.byteLength;
    if (out.totalBytes > lim.maxTotalBytes) {
      throw new VaultLimitError('maxTotalBytes', `the files to read are larger than ${lim.maxTotalBytes} bytes together`);
    }
    out.files.set(path, bytes);
    out.stamps.set(path, { size: bytes.byteLength, lastModified });
  }

  /**
   * The series of the figures, after everything else and within limits of its own: whatever is wrong with it is noted in
   * `seriesLeft`, and never a reason to refuse the folder or its writes.
   */
  async function takeSeries(): Promise<void> {
    let list: Awaited<ReturnType<typeof seriesFiles>>;
    try {
      list = await seriesFiles(root);
    } catch {
      out.seriesLeft.push({ path: SERIES_DIR, reason: 'unreadable' });
      return;
    }
    let total = 0;
    let full = false;
    for (const { path, handle } of list) {
      full ||= out.files.size >= lim.maxFiles;
      if (full) {
        out.seriesLeft.push({ path, reason: 'too-large' });
        continue;
      }
      try {
        const file = await handle.getFile();
        const bytes = file.size > lim.maxSeriesFileBytes ? null : new Uint8Array(await file.arrayBuffer());
        // The size the handle announced is not the size that came, as for any other file.
        if (bytes === null || bytes.byteLength > lim.maxSeriesFileBytes) {
          out.seriesLeft.push({ path, reason: 'too-large' });
          continue;
        }
        if (total + bytes.byteLength > lim.maxSeriesBytes) {
          // every older month stays out too: a gap in the middle of the line would be harder to see than a late start
          full = true;
          out.seriesLeft.push({ path, reason: 'too-large' });
          continue;
        }
        total += bytes.byteLength;
        out.files.set(path, bytes);
        out.stamps.set(path, { size: bytes.byteLength, lastModified: file.lastModified });
      } catch {
        out.seriesLeft.push({ path, reason: 'unreadable' });
      }
    }
    out.totalBytes += total;
  }

  /** The claims, within limits of their own. One that cannot be read is told by `claims`, never a reason to refuse. */
  async function takeClaims(): Promise<void> {
    const { place, files } = await claimFiles(root);
    out.claims = place;
    for (const { path, handle } of files) {
      try {
        const file = await handle.getFile();
        const bytes = file.size > MAX_CLAIM_BYTES ? null : new Uint8Array(await file.arrayBuffer());
        if (bytes === null || bytes.byteLength > MAX_CLAIM_BYTES) {
          out.claims = 'unreadable';
          continue;
        }
        out.totalBytes += bytes.byteLength;
        out.files.set(path, bytes);
        out.stamps.set(path, { size: bytes.byteLength, lastModified: file.lastModified });
      } catch {
        out.claims = 'unreadable';
      }
    }
  }

  await walk(root, '', 0);
  await takeSeries();
  await takeClaims();
  return out;
}

/** Folders that are never areas (tasks.nvim `vault.SKIP`). */
const NOT_AREAS: ReadonlySet<string> = new Set(['TEMPLATES', 'TOOLS']);

/** Whether `name` may be an area, as tasks.nvim `vault.valid_area` and `is_area_dir` say (no hidden, no `_` folder). */
function areaName(name: string): boolean {
  return /^[A-Za-z0-9][\w.-]*$/.test(name) && !name.includes('..') && !NOT_AREAS.has(name);
}

/**
 * The areas the read files show below `prefix` (`''` for the folder itself): the folders that hold `ROADMAP/` or
 * `Backlog/` with a file in it. Only the files the reader took are seen, so an area with no task file at all is missed;
 * that is what the engine sees in the page too. Sorted, a name once.
 */
export function areasIn(paths: Iterable<string>, prefix = ''): string[] {
  const found = new Set<string>();
  for (const path of paths) {
    if (!path.startsWith(prefix)) continue;
    const parts = path.slice(prefix.length).split('/');
    if (parts.length >= 3 && areaName(parts[0]!) && (parts[1] === 'ROADMAP' || parts[1] === 'Backlog')) found.add(parts[0]!);
  }
  return [...found].sort();
}

/**
 * The folder right below the root that looks like the vault when the root does not: the one with the most areas (by
 * name on a tie), or null. The usual slips are a folder one level too high, or a copy that put the vault into a folder
 * of its own.
 */
export function vaultBelow(paths: Iterable<string>): string | null {
  const list = [...paths];
  const tops = new Set<string>();
  for (const path of list) {
    const slash = path.indexOf('/');
    if (slash > 0) tops.add(path.slice(0, slash));
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const top of [...tops].sort()) {
    const count = list.includes(`${top}/${MARKER_FILE}`) ? Infinity : areasIn(list, `${top}/`).length;
    if (count > bestCount) {
      best = top;
      bestCount = count;
    }
  }
  return best;
}

/**
 * The folder holds no area: the page would show an empty vault that looks like a working one. `below` names a folder
 * inside it that looks like the vault, if there is one.
 */
export class NoAreasError extends Error {
  readonly below: string | null;

  constructor(below: string | null) {
    super(below ? `no area in this folder; "${below}" inside it looks like the vault` : 'no area in this folder');
    this.name = 'NoAreasError';
    this.below = below;
  }
}

/**
 * Refuse a folder that is no vault: no marker file at its root and no area. The engine would read it without a word and
 * every view would be empty.
 */
export function assertVault(files: ReadonlyMap<string, Uint8Array>): void {
  if (files.has(MARKER_FILE)) return;
  const paths = [...files.keys()];
  if (areasIn(paths).length > 0) return;
  throw new NoAreasError(vaultBelow(paths));
}

/** A 53-bit hash of a text (cyrb53): a signature to compare, not a secret. */
function hash53(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * What the folder looks like from outside: the files `readVaultFolder` would take, each with its size and the time it
 * was changed, as one short text. It reads no content, so asking often is cheap; the same text twice means the same
 * files. A folder over a budget is the reader's to refuse, here it only makes a signature of what it saw.
 */
export async function vaultSignature(root: DirHandleLike, limits: Partial<LoadLimits> = {}): Promise<string> {
  return signatureOf(await vaultStamps(root, limits));
}

/** What a signature is made of: every file the reader would take -> its size and time (or `unreadable`). */
export type VaultStamps = Map<string, string>;

/** One file as a stamp: its size and the time it was changed (empty when the handle does not tell). */
export function stampText(size: number, lastModified: number | undefined): string {
  return `${size}\0${lastModified ?? ''}`;
}

/** The stamps of the folder now (sizes and times, no content). */
export async function vaultStamps(root: DirHandleLike, limits: Partial<LoadLimits> = {}): Promise<VaultStamps> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const stamps: VaultStamps = new Map();

  async function walk(dir: DirHandleLike, prefix: string, depth: number, assets = false): Promise<void> {
    if (depth > lim.maxDepth || stamps.size > lim.maxFiles) return;
    const entries: Array<FileHandleLike | DirHandleLike> = [];
    for await (const entry of dir.values()) entries.push(entry);
    for (const entry of entries) {
      if (!safeName(entry.name)) continue;
      const path = prefix + entry.name;
      if (entry.kind === 'directory') {
        if (path !== TELEMETRY_DIR && wantedDir(entry.name)) await walk(entry, `${path}/`, depth + 1, assets || itemAssets(entry.name, depth === 0 ? '' : dir.name, entries));
      } else if (entry.kind === 'file' && (wantedFile(entry.name, depth === 0) || assets)) {
        try {
          const file = await entry.getFile();
          stamps.set(path, stampText(file.size, file.lastModified));
        } catch {
          stamps.set(path, 'unreadable');
        }
      }
    }
  }

  await walk(root, '', 0);
  // The series too, also a file the reader leaves out: when it is mended, the page reads it.
  try {
    for (const { path, handle } of await seriesFiles(root)) {
      if (stamps.size > lim.maxFiles) break;
      try {
        const file = await handle.getFile();
        stamps.set(path, stampText(file.size, file.lastModified));
      } catch {
        stamps.set(path, 'unreadable');
      }
    }
  } catch {
    stamps.set(SERIES_DIR, 'unreadable');
  }
  // The claims: somebody takes a task or gives it back without a change of its file.
  const claims = await claimFiles(root);
  if (claims.place === 'unreadable') stamps.set(CLAIMS_DIR, 'unreadable');
  for (const { path, handle } of claims.files) {
    try {
      const file = await handle.getFile();
      stamps.set(path, stampText(file.size, file.lastModified));
    } catch {
      stamps.set(path, 'unreadable');
    }
  }
  return stamps;
}

/** The signature of a set of stamps: the same files with the same sizes and times give the same text. */
export function signatureOf(stamps: VaultStamps): string {
  // The order a file system lists in is not the same twice; the signature must not depend on it.
  const lines = [...stamps].map(([path, stamp]) => `${path}\0${stamp}`).sort();
  return `${lines.length}:${hash53(lines.join('\n'))}`;
}

export interface VaultChanges {
  /** Paths relative to the vault root, sorted. */
  added: string[];
  modified: string[];
  removed: string[];
  /**
   * Folders the engine got rid of (renamed or removed) that held files of the loaded state: the folder of a folder task
   * that moved. Paths relative to the vault root, sorted.
   */
  removedDirs: string[];
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * A vault in the VM's file system and the state it was loaded in. `changes()` says what the engine did since:
 * the files to write back, create or delete in the folder on disk.
 */
export class VaultMount {
  // Plain fields, no parameter properties: Node runs this file by stripping the types, without a build.
  readonly fs: MemFs;
  readonly root: string;
  private loaded = new Map<string, Uint8Array>();

  constructor(fs: MemFs, root: string) {
    if (!root.startsWith('/') || root === '/' || root.endsWith('/')) {
      throw new Error(`the vault root must be an absolute folder inside the VM, got ${JSON.stringify(root)}`);
    }
    this.fs = fs;
    this.root = root;
  }

  /** Replace whatever the root holds with `files` (relative path -> bytes) and remember it as the loaded state. */
  load(files: Map<string, Uint8Array>): void {
    if (this.exists(this.root)) removeTree(this.fs, this.root);
    mkdirTree(this.fs, this.root);
    this.loaded = new Map();
    for (const [rel, bytes] of files) {
      const abs = `${this.root}/${rel}`;
      const dir = abs.slice(0, abs.lastIndexOf('/'));
      mkdirTree(this.fs, dir);
      this.fs.writeFile(abs, bytes);
      // A copy: the caller's array and the VM must never be the one place both sides compare against.
      this.loaded.set(rel, bytes.slice());
    }
  }

  /** What the engine changed since the last `load` or `accept`. */
  changes(): VaultChanges {
    const now = this.current();
    const added: string[] = [];
    const modified: string[] = [];
    const removed: string[] = [];
    for (const [rel, bytes] of now) {
      const before = this.loaded.get(rel);
      if (!before) added.push(rel);
      else if (!sameBytes(before, bytes)) modified.push(rel);
    }
    for (const rel of this.loaded.keys()) if (!now.has(rel)) removed.push(rel);
    // A folder the loaded files lay in that is not in the VM any more. Folders the engine left alone stay, also empty.
    const dirs = new Set<string>();
    for (const rel of this.loaded.keys()) {
      for (let at = rel.lastIndexOf('/'); at > 0; at = rel.lastIndexOf('/', at - 1)) dirs.add(rel.slice(0, at));
    }
    const removedDirs = [...dirs].filter((dir) => !this.isFolder(`${this.root}/${dir}`));
    return { added: added.sort(), modified: modified.sort(), removed: removed.sort(), removedDirs: removedDirs.sort() };
  }

  private isFolder(path: string): boolean {
    try {
      return isDir(this.fs.stat(path).mode);
    } catch {
      return false;
    }
  }

  /** The current bytes of a file in the VM (to write it back), or undefined when there is none. */
  read(rel: string): Uint8Array | undefined {
    const abs = `${this.root}/${rel}`;
    try {
      return isFile(this.fs.stat(abs).mode) ? this.fs.readFile(abs) : undefined;
    } catch {
      return undefined;
    }
  }

  /**
   * The current state is now the loaded one: call it after the changes are written to the folder on disk. With
   * `only`, just those files are taken over (the ones that were written) and any other change stays pending.
   */
  accept(only?: VaultChanges): void {
    if (!only) {
      this.loaded = this.current();
      return;
    }
    for (const rel of [...only.added, ...only.modified]) {
      const bytes = this.read(rel);
      if (bytes) this.loaded.set(rel, bytes.slice());
      else this.loaded.delete(rel);
    }
    for (const rel of only.removed) this.loaded.delete(rel);
  }

  private exists(path: string): boolean {
    try {
      this.fs.stat(path);
      return true;
    } catch {
      return false;
    }
  }

  private current(): Map<string, Uint8Array> {
    const out = new Map<string, Uint8Array>();
    const walk = (abs: string, rel: string) => {
      for (const name of this.fs.readdir(abs)) {
        if (name === '.' || name === '..') continue;
        const child = `${abs}/${name}`;
        const relChild = rel + name;
        if (isDir(this.fs.stat(child).mode)) walk(child, `${relChild}/`);
        else out.set(relChild, this.fs.readFile(child).slice());
      }
    };
    if (this.exists(this.root)) walk(this.root, '');
    return out;
  }
}
