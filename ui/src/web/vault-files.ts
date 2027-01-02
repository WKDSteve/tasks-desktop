// The files of a vault in the web variant: which files of the folder the person picked count, and what is read apart from
// the rest (the series of the figures, the claims). Reading a folder, its copy in the engine's VM and the look at it are
// the kit's (appkit-web/folder-files); this names what is the tasks page's own: the selection of the vault
// (`vaultSelection`), the budgets of the series and the claims, the marker file and the areas.
//
// The folder is the user's, but its names and sizes are untrusted input: a name with a separator, a NUL or a dot
// segment never becomes a path, a file over the cap is skipped and reported, and a folder over the budget is refused
// as a whole -- a vault read only in part would show wrong data without a word.

import type { DirHandleLike, FileHandleLike } from 'appkit-web/folder';
import {
  DEFAULT_LIMITS as KIT_LIMITS,
  folderStamps,
  plainDir,
  readFolder,
  safeName,
  stampText,
  type FolderLimits,
  type FolderSelection,
  type LoadedFolder,
  type SkippedFile,
} from 'appkit-web/folder-files';

export interface LoadLimits extends FolderLimits {
  /** The largest file of the series of the figures (`isSeriesPath`) that is read and written. */
  maxSeriesFileBytes: number;
  /** All files of the series together; the newest months are read first. */
  maxSeriesBytes: number;
}

export const DEFAULT_LIMITS: Readonly<LoadLimits> = {
  ...KIT_LIMITS,
  maxSeriesFileBytes: 1024 * 1024,
  maxSeriesBytes: 8 * 1024 * 1024,
};

/**
 * The folder of the VM where a file the page sends (an attachment, a board) waits for the engine (`upload_dir` of
 * `ops`): outside the vault, so it is never taken for a file of the vault; emptied after every request.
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

export interface LoadedVault extends LoadedFolder {
  /**
   * The files of the series of the figures that are there and were not read (or its folder, when it could not be
   * listed). Apart from `skipped`: a series that is missing costs the history, never the writes of the tasks.
   */
  seriesLeft: SkippedFile[];
  /** Where the claims are. They are in `files` under the paths they have, so the engine judges them by its own rules. */
  claims: ClaimsPlace;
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
 * An attachment whose bytes the VM holds whole: the boards of the drawing surface (`assets/boards/`, the strokes and
 * their SVG), whose version the engine compares when one is saved again (`board_save` with `if_match`), and the chapters
 * of a recording (`<name>.chapters.vtt`), which it reads and writes on the version read. Every other
 * attachment is a stub: the VM needs its name, never its bytes.
 */
export function loadsWhole(path: string): boolean {
  return /(^|\/)assets\/(?:boards\/[^/]+\.(?:ink\.json|svg)|(?:[^/]+\/)*[^/]+\.chapters\.vtt)$/i.test(path);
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

/** The name of a path's last part, and of the folder it is in (`''` at the root). */
function namesOf(path: string): { name: string; parent: string } {
  const segments = path.split('/');
  return { name: segments.at(-1) as string, parent: segments.at(-2) ?? '' };
}

/**
 * What the page reads of the folder: the task files and the named files at the root, and below the `assets/` of an item
 * everything, of which the VM holds a stub (its name, not its bytes) unless it is a text, a board or the chapters of a
 * recording. A board or chapters larger than a text (`maxFileBytes`) are a stub too. The series and the claims are not
 * in it: they are read apart.
 */
export function vaultSelection(maxFileBytes: number = DEFAULT_LIMITS.maxFileBytes): FolderSelection {
  return {
    dir(path, siblings) {
      const { name, parent } = namesOf(path);
      if (path === TELEMETRY_DIR || !plainDir(path)) return false;
      if (name !== 'assets' || parent === '') return true;
      // Without the neighbours (the write-back) the place alone counts: the engine makes the `assets/` of an item.
      return !siblings || itemAssets(name, parent, siblings) ? 'all' : true;
    },
    file: (path) => wantedFile(namesOf(path).name, !path.includes('/')),
    stub: (path, size) => isAssetPath(path) && !wantedFile(namesOf(path).name, false) && !(loadsWhole(path) && size <= maxFileBytes),
  };
}

const READS = vaultSelection();

/** What the page writes: what it reads, a month of the series, and a claim of the folder itself (never a git folder). */
export const VAULT_WRITES: FolderSelection = {
  dir: (path) => {
    const [top, area, more] = path.split('/');
    if (top === TELEMETRY_DIR) return path === TELEMETRY_DIR || path === SERIES_DIR;
    if (top === CLAIMS_DIR) return area === undefined || (more === undefined && CLAIM_AREA.test(area));
    return READS.dir(path);
  },
  file: (path) => {
    const top = path.split('/', 1)[0];
    if (top === TELEMETRY_DIR) return isSeriesPath(path);
    return top === CLAIMS_DIR ? isClaimPath(path) : READS.file(path);
  },
};

/** The folder of the finished tasks of an area. */
const BACKLOG_DIR = 'Backlog';

/** Whether `path` is the `Backlog/` of an area (`<area>/Backlog`). */
function isBacklog(path: string): boolean {
  const segments = path.split('/');
  return segments.length === 2 && segments[1] === BACKLOG_DIR;
}

/**
 * How many task files the `Backlog/` folders of the areas hold: with many of them the page reads them after its first
 * picture. It lists names only (no content, no size) and stops at `stopAbove` (the answer is then `stopAbove + 1`).
 */
export async function backlogCount(root: DirHandleLike, stopAbove: number = DEFAULT_LIMITS.maxFiles): Promise<number> {
  let count = 0;
  const walk = async (dir: DirHandleLike): Promise<boolean> => {
    for await (const entry of dir.values()) {
      if (entry.kind === 'file') {
        if (entry.name.toLowerCase().endsWith('.md') && ++count > stopAbove) return true;
      } else if (safeName(entry.name) && (await walk(entry))) return true;
    }
    return false;
  };
  for await (const area of root.values()) {
    if (area.kind !== 'directory' || !areaName(area.name)) continue;
    for await (const entry of area.values()) {
      if (entry.kind === 'directory' && entry.name === BACKLOG_DIR && (await walk(entry))) return count;
    }
  }
  return count;
}

/**
 * Read the vault in `root` into memory. Throws `FolderLimitError` when it is over a budget. `leaveBacklog`: without the
 * `Backlog/` of the areas (the finished tasks); what is read then is not the whole vault and must not be written from.
 */
export async function readVaultFolder(
  root: DirHandleLike,
  limits: Partial<LoadLimits> = {},
  { leaveBacklog = false }: { leaveBacklog?: boolean } = {},
): Promise<LoadedVault> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const whole = vaultSelection(lim.maxFileBytes);
  const selection: FolderSelection = leaveBacklog
    ? { ...whole, dir: (path, siblings) => (isBacklog(path) ? false : whole.dir(path, siblings)) }
    : whole;
  const out: LoadedVault = { ...(await readFolder(root, selection, lim)), seriesLeft: [], claims: 'folder' };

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

/**
 * What the folder looks like from outside: every file `readVaultFolder` would take -> its size and time (or
 * `unreadable`). It reads no content, so asking often is cheap; `signatureOf` of the kit makes one short text of it.
 */
export async function vaultStamps(root: DirHandleLike, limits: Partial<LoadLimits> = {}): Promise<Map<string, string>> {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const stamps = await folderStamps(root, vaultSelection(lim.maxFileBytes), lim);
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
