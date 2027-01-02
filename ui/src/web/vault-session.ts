// The vault the page works on: the folder the person chose, its copy in the engine's VM, and what the page knows about
// the files on disk (the baseline). This is where a write (`ops`) happens, start to end:
//
//   the engine changes the VM's copy  ->  the changes are written to the folder, unless the folder moved on since it was
//   read (then nothing is written)  ->  the VM and the baseline take the written state over, or the folder is read again.
//
// Everything that reads the folder or changes the VM runs one at a time (`exclusive`): a re-read from the watcher must
// never replace the VM between the engine's change and its write-back, and a read must never see half of a write.
// Whenever a write does not end as `written`, the folder is read again and the VM replaced by what is on disk, so the
// page never keeps a state that is not in the folder. If even that read fails, the session is `stale` and the next
// write reads first.
//
// The watcher compares the folder with what the page knows. What the page knows is the scan taken BEFORE the folder was
// read (a change that lands while it is read still differs from it), moved on after a write only for the files the write
// touched: a foreign change to any other file stays a difference, and the watcher reads again.
//
// The data classes (`areas.json`, web/classes.ts) are read with the folder and replaced together with the VM's copy, so the
// classes the page shows are always those of the files the engine works on. A read that fails leaves the classes as none:
// what cannot be read cannot release anything. `onClasses` tells the page whenever the decisions changed.
//
// The engine cannot see a file the reader skipped (over the size cap, unreadable, a name that is not plain). A write
// then would rebuild the generated index without it and could pick the name of the skipped file for a new one, so while
// anything is skipped the session does not write.
//
// The series of the figures (`_Telemetry/history`) is apart from that: a month that was not read (`seriesLeft`) stops
// only the request that writes the series (`history_record`), because the engine would start that month anew.

import { classesOfVault, NO_CLASSES, type AreaClasses } from './classes.ts';
import type { CallResult } from 'appkit-web/lua-vm';
import type { MountedVault } from './entry.ts';
import type { AssetRead, DataClass, OpsOutcome, RecordingFile } from './hub.ts';
import type { DirHandleLike, FileHandleLike, WritableDirHandle } from 'appkit-web/folder';
import { FolderLimitError, readFileAt, safeName, signatureOf, stampText, type FolderChanges, type SkippedFile } from 'appkit-web/folder-files';
import { makeBaseline, type Baseline, type Hash } from 'appkit-web/write-back';
import { assertVault, backlogCount, DEFAULT_LIMITS, isGitOrClaims, readVaultFolder, vaultStamps, type ClaimsPlace, type LoadedVault, type LoadLimits } from './vault-files.ts';
import { writeBack } from './write-back.ts';

/** What the session needs of the worker's client. */
export interface SessionClient {
  mount(root: string, files: Map<string, Uint8Array>): Promise<number>;
  call(method: string, request: string | null, opts: { root: string; today?: string }): Promise<CallResult>;
  pendingFiles(): Promise<{ changes: FolderChanges; files: Map<string, Uint8Array> }>;
  accept(changes: FolderChanges): Promise<void>;
  /** Files for the engine's `upload_dir` (an attachment, a board); `unstage` takes them away. Without them: no uploads. */
  stage?(files: Map<string, Uint8Array>): Promise<void>;
  unstage?(names: string[]): Promise<void>;
}

export interface SessionDeps {
  client: SessionClient;
  /** The folder the person chose, with the permission to write unless `readOnly`. */
  handle: DirHandleLike | WritableDirHandle;
  /**
   * The folder came through an input (no handle, Firefox and Safari): it is read, never written. `ops` then refuses
   * before the engine is asked, so the VM never holds a change the folder cannot take.
   */
  readOnly?: boolean;
  /** Where the vault lies in the VM. */
  root: string;
  /** Today's date (YYYY-MM-DD) in the person's time zone: the engine dates its changes with it. */
  today(): string;
  hash?: Hash;
  limits?: Partial<LoadLimits>;
  /**
   * Refuse a folder with no area on the first read (`NoAreasError`, before the engine sees it): it is nearly always the
   * wrong folder, and the page would show an empty vault without a word. The page sets it; the tests of the session
   * mechanics read flat folders and leave it off.
   */
  checkVault?: boolean;
  /**
   * The first read leaves the finished tasks (`Backlog/` of the areas) out when there are more than this many files in
   * them: the page draws its first picture from the rest and `complete` reads all of it. Without: everything at once.
   */
  partialAbove?: number;
  /**
   * Told what the page knows of the folder after a write, and after the session read the folder again by itself (a write
   * that did not go through): the watcher must not report the page's own work as a change from outside, and must report
   * everything else.
   */
  onSignature?(signature: string): void;
  /**
   * Told whenever the data classes the folder decides are not the ones the page had (a read found another `areas.json`, or
   * could not read it): what the page derived from the old ones (the areas it holds, its cache) is out of date.
   */
  onClasses?(classes: AreaClasses): void;
}

/** The date of `now` in the local time zone, `YYYY-MM-DD`. */
export function localDay(now: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}

/** The part of the `beforeunload` event the guard uses. */
export interface UnloadEvent {
  preventDefault(): void;
  returnValue: unknown;
}

/**
 * Ask the browser to confirm before the page is closed or left while `busy()` is true. A write is several calls on
 * several files; a page that goes away in the middle of one cannot take it back.
 */
export function guardUnload(
  win: { addEventListener(type: 'beforeunload', listener: (event: UnloadEvent) => void): void },
  busy: () => boolean,
): void {
  win.addEventListener('beforeunload', (event) => {
    if (!busy()) return;
    event.preventDefault();
    // Some browsers still want a value to show the prompt.
    event.returnValue = '';
  });
}

function describe(error: unknown): string {
  const text = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 160);
}

/** The first files of a list with the reason each was left out, and how many more there are. */
function named(list: readonly SkippedFile[]): string {
  const shown = list.slice(0, 3).map((s) => `${describe(s.path)} (${s.reason})`);
  return shown.join(', ') + (list.length > shown.length ? ` and ${list.length - shown.length} more` : '');
}

/** The changes without those in the git folder and `.claims` (what is left there is the engine's to clear, elsewhere). */
function withoutClaims(changes: FolderChanges): FolderChanges {
  const keep = (list: string[]) => list.filter((path) => !isGitOrClaims(path));
  return { added: keep(changes.added), modified: keep(changes.modified), removed: keep(changes.removed), removedDirs: keep(changes.removedDirs) };
}

const nothing = () => {};

/** The sizes and times of the finished tasks among those of the folder: what tells that they are others now. */
function finishedStamps(stamps: ReadonlyMap<string, string>): string {
  return signatureOf(new Map([...stamps].filter(([path]) => path.split('/')[1] === 'Backlog')));
}

/** What a read of the folder found out, besides the files. */
export interface Reread {
  /** The finished tasks are not those the session knew (also true when it cannot tell). */
  finished: boolean;
}

/** How often `reloadInto` starts over when the page writes under it. */
const RELOAD_TRIES = 3;

export class VaultSession {
  // Plain fields, no parameter properties: Node runs this file by stripping the types, without a build.
  private readonly deps: SessionDeps;
  private baseline: Baseline = new Map();
  // Sizes and times of the folder as the page knows them (null: the scan before the last read failed).
  private seen: Map<string, string> | null = null;
  private skipped: SkippedFile[] = [];
  private seriesLeft: SkippedFile[] = [];
  private claims: ClaimsPlace = 'unreadable';
  private classes: AreaClasses = NO_CLASSES;
  private stale = true;
  private tail: Promise<void> = Promise.resolve();
  private busy = 0;
  private writing = 0;
  // The engine the session works on: `complete` puts another one, holding the whole vault, in its place.
  private client: SessionClient;
  private partial = false;
  // The files of the last read taken over, and a count of what changed the engine: a read that ran beside counts on both.
  private size = 0;
  private generation = 0;
  // Set while `complete` reads the rest: a write waits for it.
  private completion: Promise<void> | null = null;

  constructor(deps: SessionDeps) {
    this.deps = deps;
    this.client = deps.client;
  }

  /** True while the engine holds the vault without its finished tasks. */
  get isPartial(): boolean {
    return this.partial;
  }

  /** The files of the folder as the page knows them (a copy; for tests and the status line). */
  known(): Baseline {
    return new Map(this.baseline);
  }

  /** True when the page's copy may not be what is on disk (a re-read failed): the next write reads first. */
  get isStale(): boolean {
    return this.stale;
  }

  /** True while a request of `ops` is waiting or being written: closing the page now could leave the folder half changed. */
  get isWriting(): boolean {
    return this.writing > 0;
  }

  /** The class an area is shown with: what `areas.json` of the folder says, `unclassified` for an area it does not name. */
  classOf(area: string): DataClass {
    return this.classes.shown(area);
  }

  /** Why the last `areas.json` could not be used (then no area is classified), or null. */
  get classesProblem(): string | null {
    return this.classes.problem;
  }

  private setClasses(next: AreaClasses): void {
    const changed = next.signature !== this.classes.signature;
    this.classes = next;
    if (!changed) return;
    try {
      this.deps.onClasses?.(next);
    } catch {
      // The page's reaction is its own; a read of the folder is not undone by it.
    }
  }

  /** The files the last read left out (too large, unreadable, a name that is not plain). Writes are off while any. */
  skippedFiles(): SkippedFile[] {
    return [...this.skipped];
  }

  /** The months of the history the last read left out: the history names them, and nothing is added to it while any. */
  unreadSeries(): SkippedFile[] {
    return [...this.seriesLeft];
  }

  /** The open folder itself, to tell whether a file is inside of it. */
  get folderHandle(): DirHandleLike {
    return this.deps.handle;
  }

  /** Where the claims of the folder are, as the last read found it. */
  claimsPlace(): ClaimsPlace {
    return this.claims;
  }

  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn);
    this.busy += 1;
    this.tail = run.then(nothing, nothing).then(() => {
      this.busy -= 1;
    });
    return run;
  }

  /** Resolves when nothing is being written or read again; reads of the engine wait for it. */
  async idle(): Promise<void> {
    while (this.busy > 0) await this.tail;
  }

  /**
   * An image file of the folder (`path` relative to the vault, checked by the hub), read from the folder itself: the VM
   * holds only the text files. `missing` when it is not there or cannot be read.
   */
  async asset(path: string, maxBytes: number, head = false): Promise<AssetRead> {
    try {
      return await readFileAt(this.deps.handle, path, maxBytes, head);
    } catch {
      return 'missing';
    }
  }

  /**
   * The recording at `path` as the folder holds it now, its bytes unread (`readFileAt` would take them all). Each part is
   * looked up by its exact name, as there. Null when it is not there.
   */
  async recording(path: string): Promise<RecordingFile | null> {
    const parts = path.split('/');
    if (!parts.every(safeName)) return null;
    let dir: DirHandleLike = this.deps.handle;
    for (const [i, part] of parts.entries()) {
      let found: FileHandleLike | DirHandleLike | undefined;
      for await (const entry of dir.values()) {
        if (entry.name === part) {
          found = entry;
          break;
        }
      }
      if (i === parts.length - 1) return found?.kind === 'file' ? found.getFile() : null;
      if (found?.kind !== 'directory') return null;
      dir = found;
    }
    return null;
  }

  /** The signature of the folder now (sizes and times, no content), for the watcher. */
  async signature(): Promise<string> {
    return signatureOf(await vaultStamps(this.deps.handle, this.deps.limits));
  }

  /**
   * The signature of the folder as the page knows it: where the watcher starts. Taken before the folder was read, so a
   * change that came in while it was read is not lost. Empty when that scan failed (the watcher then reads again).
   */
  knownSignature(): string {
    return this.seen ? signatureOf(this.seen) : '';
  }

  /** True when the folder holds so many files that reading it into the engine in use would hold the page up. */
  get isLarge(): boolean {
    const { partialAbove } = this.deps;
    return partialAbove !== undefined && this.size > partialAbove;
  }

  /** Read the folder and replace the VM's copy with it (see `checkVault` for a folder with no area). */
  load(): Promise<MountedVault> {
    return this.exclusive(() => this.read(true));
  }

  /** Read the folder again (the watcher saw a change from outside). */
  async reload(): Promise<Reread> {
    return this.exclusive(async () => {
      const known = this.seen;
      await this.read();
      return { finished: !known || !this.seen || finishedStamps(known) !== finishedStamps(this.seen) };
    });
  }

  /** `first`: the folder was just chosen, so it must look like a vault (a reload takes what is there). */
  private async read(first = false): Promise<MountedVault> {
    try {
      const { partialAbove, limits } = this.deps;
      // A folder that cannot be listed is the read's to report, not this look's.
      const most = limits?.maxFiles ?? DEFAULT_LIMITS.maxFiles;
      const finished = first && partialAbove !== undefined ? await backlogCount(this.deps.handle, most).catch(() => 0) : 0;
      const leaveBacklog = partialAbove !== undefined && finished > partialAbove;
      // Before the read, not after: what changes while the folder is read must differ from what the watcher compares to.
      // A partial read takes none: the watcher starts after `complete`.
      let before = leaveBacklog ? null : await vaultStamps(this.deps.handle, limits).catch(() => null);
      let vault = await readVaultFolder(this.deps.handle, limits, { leaveBacklog });
      let partial = leaveBacklog;
      // The budget holds for the whole vault: one that would fail behind the first picture is refused before it.
      if (partial && vault.files.size + finished > most) {
        throw new FolderLimitError('maxFiles', `the folder holds more than ${most} files to read`);
      }
      if (first && this.deps.checkVault) {
        try {
          assertVault(vault.files);
        } catch (error) {
          // Only finished tasks: the whole vault says whether it is one.
          if (!partial) throw error;
          before = await vaultStamps(this.deps.handle, limits).catch(() => null);
          vault = await readVaultFolder(this.deps.handle, limits);
          partial = false;
          assertVault(vault.files);
        }
      }
      const baseline = await makeBaseline(vault, this.deps.hash);
      const files = await this.client.mount(this.deps.root, vault.files);
      this.adopt(vault, baseline, before);
      this.partial = partial;
      return { files, skipped: vault.skipped };
    } catch (error) {
      this.stale = true;
      // The copy in the engine may or may not be the new one, and the folder's file was not taken over: release nothing.
      this.setClasses(NO_CLASSES);
      throw error;
    }
  }

  /** Take over what a read found, once the engine holds it. */
  private adopt(vault: LoadedVault, baseline: Baseline, before: Map<string, string> | null): void {
    this.generation += 1;
    this.size = vault.files.size;
    this.baseline = baseline;
    this.seen = before;
    this.skipped = vault.skipped;
    this.seriesLeft = vault.seriesLeft;
    // A folder that came through an input may hand over no hidden file at all: without one, no claim seen says nothing.
    const hidden = [...vault.files.keys()].some(isGitOrClaims);
    this.claims = this.deps.readOnly && vault.claims === 'folder' && !hidden ? 'unreadable' : vault.claims;
    this.stale = false;
    this.setClasses(classesOfVault(vault.files, vault.skipped));
  }

  /**
   * After a partial first read: read the whole vault into `next`, an engine of its own (the one in use stays free for the
   * page meanwhile), `warm` it, and work on it from then on; `swapped` is told in the same moment. Writes wait until this
   * ends. When it fails, the session is stale: the next write reads the whole folder into the engine in use.
   */
  complete(next: SessionClient, { warm, swapped }: { warm(): Promise<unknown>; swapped(): void }): Promise<void> {
    const run = (async () => {
      const { vault, baseline, before } = await this.readBeside(next, warm);
      await this.exclusive(async () => {
        this.client = next;
        this.adopt(vault, baseline, before);
        this.partial = false;
        swapped();
      });
    })();
    this.completion = run
      .catch(() => {
        this.stale = true;
      })
      .then(() => {
        this.completion = null;
      });
    return run;
  }

  /**
   * Read the folder again into `next`, an engine of its own, as `complete` does, and work on it from then on: the engine in
   * use goes on answering, and writes go on with it. A write under the read makes the read start over (what it read is
   * older than the folder); after a few of those the answer is null and nothing is swapped.
   */
  async reloadInto(next: SessionClient, { warm, swapped }: { warm(): Promise<unknown>; swapped(): void }): Promise<Reread | null> {
    for (let tries = 0; tries < RELOAD_TRIES; tries += 1) {
      await this.idle();
      const generation = this.generation;
      const { vault, baseline, before } = await this.readBeside(next, warm);
      const taken = await this.exclusive(async () => {
        if (this.generation !== generation) return null;
        const finished = !this.seen || !before || finishedStamps(this.seen) !== finishedStamps(before);
        this.client = next;
        this.adopt(vault, baseline, before);
        swapped();
        return { finished };
      });
      if (taken) return taken;
    }
    return null;
  }

  /** Read the whole folder into `next` and let it work through it (`warm`), without touching the session. */
  private async readBeside(next: SessionClient, warm: () => Promise<unknown>) {
    const before = await vaultStamps(this.deps.handle, this.deps.limits).catch(() => null);
    const vault = await readVaultFolder(this.deps.handle, this.deps.limits);
    const baseline = await makeBaseline(vault, this.deps.hash);
    await next.mount(this.deps.root, vault.files);
    await warm();
    return { vault, baseline, before };
  }

  /** Read again after a write that did not end as written; a failure is only remembered (`stale`). */
  private async recover(): Promise<string | null> {
    try {
      await this.read();
      // The watcher compares against this: the folder was just read, so what it held then is not news.
      if (this.seen) this.deps.onSignature?.(signatureOf(this.seen));
      return null;
    } catch (error) {
      return describe(error);
    }
  }

  /**
   * The files a write touched are what the baseline says now (just read back); every other file stays as the page saw it,
   * so a foreign change to one of those still differs from what the watcher compares to.
   */
  private moveOn(changes: FolderChanges): void {
    if (!this.seen) return;
    for (const path of changes.removed) this.seen.delete(path);
    for (const path of [...changes.added, ...changes.modified]) {
      const entry = this.baseline.get(path);
      if (entry) this.seen.set(path, stampText(entry.size, entry.lastModified));
      else this.seen.delete(path);
    }
    this.deps.onSignature?.(signatureOf(this.seen));
  }

  /**
   * One request of `ops` (already judged by the hub): the engine changes the VM, the changes go to the folder. A dry run
   * and a request that changed nothing never touch the folder.
   */
  async ops(request: string): Promise<OpsOutcome> {
    this.writing += 1;
    try {
      // Only when there is one: an await of nothing would let a re-read asked after this write go first.
      if (this.completion) await this.completion;
      return await this.exclusive(() => this.write(request));
    } finally {
      this.writing -= 1;
    }
  }

  /**
   * A request of `ops` that takes files the page sent (`attach` of an upload, `board_save`): the files go into the
   * upload folder of the VM (`UPLOAD_DIR`, named in the request as `upload_dir` by the hub, never by the page), the
   * engine copies them into the vault, the write-back writes them to the folder, and the upload folder is emptied
   * whatever came of it.
   */
  async upload(files: Map<string, Uint8Array>, request: string): Promise<OpsOutcome> {
    if (!this.client.stage || !this.client.unstage) {
      return { kind: 'failed', code: 'forbidden', message: 'this page takes no files' };
    }
    this.writing += 1;
    try {
      // Only when there is one: an await of nothing would let a re-read asked after this write go first.
      if (this.completion) await this.completion;
      return await this.exclusive(async () => {
        const client = this.client;
        if (!client.stage || !client.unstage) return { kind: 'failed', code: 'forbidden', message: 'this page takes no files' };
        try {
          await client.stage(files);
        } catch (error) {
          return { kind: 'failed', code: 'io', message: `the file could not be handed to the engine: ${describe(error)}` };
        }
        try {
          return await this.write(request);
        } finally {
          await client.unstage([...files.keys()]).catch(() => undefined);
        }
      });
    } finally {
      this.writing -= 1;
    }
  }

  private async write(request: string): Promise<OpsOutcome> {
    this.generation += 1;
    const { root } = this.deps;
    if (this.deps.readOnly) {
      return { kind: 'failed', code: 'forbidden', message: 'this folder was opened for reading only (the browser has no folder access to write to)' };
    }
    if (this.stale) {
      try {
        await this.read();
      } catch (error) {
        return { kind: 'failed', code: 'io', message: `the folder could not be read: ${describe(error)}` };
      }
    }
    // After the read above: it may have been the first one of the whole vault.
    const client = this.client;
    const asked = JSON.parse(request) as { dry_run?: unknown; ops?: unknown };
    const dry = asked.dry_run === true;
    const records = Array.isArray(asked.ops) && asked.ops.some((op) => (op as { op?: unknown } | null)?.op === 'history_record');
    if (records && this.seriesLeft.length > 0) {
      return {
        kind: 'failed',
        code: 'forbidden',
        message: `nothing was written: the page could not read ${named(this.seriesLeft)}, so it adds nothing to the history; write it in Neovim or the app`,
      };
    }
    if (!dry && this.skipped.length > 0) {
      return {
        kind: 'failed',
        code: 'forbidden',
        message: `nothing was written: the page could not read ${named(this.skipped)}, so it does not see the whole vault; change tasks in Neovim or the app`,
      };
    }

    let result: CallResult;
    try {
      result = await client.call('ops', request, { root, today: this.deps.today() });
    } catch (error) {
      // The engine may have changed the VM before it failed: the VM is replaced by the folder.
      await this.recover();
      return { kind: 'failed', code: 'io', message: `the engine could not carry out the request: ${describe(error)}` };
    }

    let pending: { changes: FolderChanges; files: Map<string, Uint8Array> };
    try {
      pending = await client.pendingFiles();
    } catch (error) {
      await this.recover();
      return { kind: 'failed', code: 'io', message: `the changes could not be read: ${describe(error)}` };
    }
    // Only the claims of the folder itself are written. In a clone the engine gives back the claim of a task it finishes
    // in its copy; the file in the git folder stays, and the engine clears such claims of finished tasks (`claim-orphan`).
    const changes = this.claims === 'folder' ? pending.changes : withoutClaims(pending.changes);
    const { files } = pending;
    const empty = !changes.added.length && !changes.modified.length && !changes.removed.length;

    if (result.code !== null) {
      // The engine refused the request as a whole. What it may have done in the VM before it refused is not the folder.
      if (!empty) await this.recover();
      return { kind: 'refused', result };
    }
    if (empty) return { kind: 'done', text: result.text };
    if (dry) {
      await this.recover();
      return { kind: 'failed', code: 'internal', message: 'a dry run changed the vault in memory; nothing was written' };
    }

    const outcome = await writeBack({ root: this.deps.handle as WritableDirHandle, baseline: this.baseline, changes, files, hash: this.deps.hash });
    if (outcome.status === 'written') {
      try {
        await client.accept(changes);
      } catch (error) {
        // The folder has the state; the VM is not told so. Read again rather than keep a VM that disagrees.
        this.stale = true;
        const why = await this.recover();
        if (why) return { kind: 'failed', code: 'io', message: `written, but the page could not read the folder again: ${why}` };
      }
      this.moveOn(changes);
      return { kind: 'done', text: result.text };
    }

    // Nothing, or not everything, was written: the VM holds a state the folder does not. The folder wins.
    const why = await this.recover();
    const readNote = why ? `; the folder could not be read again (${why}), read it by hand` : '';
    switch (outcome.status) {
      case 'conflict':
        return { kind: 'conflict', message: outcome.message + readNote };
      case 'refused':
        return { kind: 'failed', code: outcome.internal ? 'internal' : 'forbidden', message: outcome.message + readNote };
      case 'failed':
        return {
          kind: 'failed',
          code: outcome.undone ? 'io' : 'rollback_incomplete',
          message: outcome.message + readNote,
        };
    }
  }
}
