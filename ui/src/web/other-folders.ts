// The other folders of the web variant as targets of "Make it a task" (tab "Lists"): the folders used before, but the one
// read now, each a group of areas in the choice as the other vaults of the hub are (`promote_targets`).
//
// The page has one engine, over the folder it reads. Another folder is read into an engine of its own, in a worker of its
// own, only for as long as it is needed: to name its areas (once per page, kept while the page lives), and to make the
// task in it (read fresh, so the write goes on the folder as it is now). The worker is closed right after, so the page
// never keeps a second vault in memory. Nothing of this runs without the folder's permission: a folder that wants to be
// asked again (after a restart of the browser) is listed as such, and the click on "Allow access" asks for it.

import type { CallResult } from 'appkit-web/lua-vm';
import { promoteAcross, type Promoted, type SourceSide, type TargetSide } from './crossvault.ts';
import { grantAccess, LOOK_WAIT_MS, permissionOf, within, type DirHandle, type Recent, type RecentFolders } from './folder.ts';
import type { Access } from './vault-switch.ts';

/** Another folder read into an engine of its own (main.web.ts starts a worker for it); `close` ends the worker. */
export interface FolderEngine extends TargetSide {
  call(method: string, request: string | null): Promise<CallResult>;
  close(): void;
}

/** A group of the choice: `name` is the folder's id (what the page sends back), `label` the folder's name. */
export interface OtherTarget {
  name: string;
  label: string;
  areas?: string[];
  error?: string;
  /** The browser wants to be asked for the folder again: a click on "Allow access" asks (`allow`). */
  access?: 'prompt';
}

export interface OtherFoldersDeps {
  recent: Pick<RecentFolders, 'list'>;
  /** The id of the folder read now (`null`: one the browser could not remember). */
  active: string | null;
  /** Read the folder into a fresh engine of its own. */
  open(handle: DirHandle): Promise<FolderEngine>;
  /** The permission of a stored folder now, and asking for it again (folder.ts; replaced in tests). */
  permissionOf?(handle: DirHandle): Promise<Access>;
  grantAccess?(handle: DirHandle): Promise<Access>;
  /** How long the list of folders and the permission of one may take (`LOOK_WAIT_MS`). */
  waitMs?: number;
}

/** What came of `promote`: the flow's own result, or why it did not start. */
export type OtherPromoted = Promoted | { kind: 'unknown_vault' } | { kind: 'unavailable'; message: string };

function describe(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim().slice(0, 160);
}

/** The names of the areas in the engine's answer to `areas`. */
function areaNames(result: CallResult): string[] {
  if (result.code !== null) throw new Error(`the engine refused to name the areas (${result.code})`);
  const doc = JSON.parse(result.text) as { areas?: Array<{ name?: unknown }> };
  if (!Array.isArray(doc.areas)) throw new Error("the engine's answer holds no areas");
  return doc.areas.flatMap((a) => (typeof a.name === 'string' ? [a.name] : []));
}

export class OtherFolders {
  private readonly deps: OtherFoldersDeps;
  /** The areas of each folder read, by its id: kept while the page lives (a folder's areas seldom change). */
  private readonly areas = new Map<string, string[]>();

  constructor(deps: OtherFoldersDeps) {
    this.deps = deps;
  }

  private get wait(): number {
    return this.deps.waitMs ?? LOOK_WAIT_MS;
  }

  /** The folders used before but the one read now, the one used last first; none when the browser does not hand them out. */
  private async others(): Promise<Recent[]> {
    const all = await within<Recent[] | null>(this.deps.recent.list(), this.wait, null).catch(() => null);
    return (all ?? []).filter((r) => r.id !== this.deps.active);
  }

  private async accessOf(handle: DirHandle): Promise<Access> {
    const of = this.deps.permissionOf ?? permissionOf;
    try {
      return await within(of(handle), this.wait, 'prompt');
    } catch {
      return 'denied';
    }
  }

  /** The areas of `handle`'s folder, from an engine of its own that is closed again at once. */
  private async readAreas(handle: DirHandle): Promise<string[]> {
    const engine = await this.deps.open(handle);
    try {
      return areaNames(await engine.call('areas', null));
    } finally {
      engine.close();
    }
  }

  /**
   * The groups of the choice: per folder its areas, or why there are none (`access: 'prompt'`: the browser wants to be
   * asked first). The folders are read one after the other: one extra engine at a time.
   */
  async targets(): Promise<{ vaults: OtherTarget[] }> {
    const out: OtherTarget[] = [];
    for (const folder of await this.others()) {
      const shown = { name: folder.id, label: folder.name };
      const access = await this.accessOf(folder.handle);
      if (access === 'prompt') {
        out.push({ ...shown, access: 'prompt' });
        continue;
      }
      if (access !== 'granted') {
        out.push({ ...shown, error: access === 'gone' ? 'the folder is gone' : 'the browser gives no access to the folder' });
        continue;
      }
      let areas = this.areas.get(folder.id);
      if (areas === undefined) {
        try {
          areas = await this.readAreas(folder.handle);
          this.areas.set(folder.id, areas);
        } catch (error) {
          out.push({ ...shown, error: describe(error) });
          continue;
        }
      }
      out.push({ ...shown, areas });
    }
    return { vaults: out };
  }

  /**
   * Ask the browser for the folder `id` again. Called from the click on "Allow access": nothing waits before the question
   * but the look at the stored list and at the permission (as `FolderVaults.select`).
   */
  async allow(id: string): Promise<Access> {
    const folder = (await this.others()).find((f) => f.id === id);
    if (!folder) return 'gone';
    let access = await this.accessOf(folder.handle);
    try {
      if (access === 'prompt') access = await (this.deps.grantAccess ?? grantAccess)(folder.handle);
    } catch {
      access = 'denied';
    }
    return access;
  }

  /**
   * Make the entry `request.id` of the folder read now (`source`) a task of `request.area` in the folder `request.vault`
   * (its id). The folder is read fresh into an engine of its own for it, which is closed again whatever came of it. The
   * link in the entry names the folder by its name.
   */
  async promote(
    request: { id: string; ifMatch: string; vault: string; area: string },
    source: SourceSide,
    today: string,
  ): Promise<OtherPromoted & { label?: string }> {
    const folder = (await this.others()).find((f) => f.id === request.vault);
    if (!folder) return { kind: 'unknown_vault' };
    if ((await this.accessOf(folder.handle)) !== 'granted') {
      return { kind: 'unavailable', message: 'the browser gives no access to the other folder now: allow it first' };
    }
    let engine: FolderEngine;
    try {
      engine = await this.deps.open(folder.handle);
    } catch (error) {
      return { kind: 'unavailable', message: `the other folder cannot be read: ${describe(error)}` };
    }
    try {
      const came = await promoteAcross(source, engine, { ...request, vault: folder.name }, today);
      return { ...came, label: folder.name };
    } finally {
      engine.close();
    }
  }
}

/**
 * The other folders of a page, or none: a folder read through an input (Firefox and Safari, which have no folder picker,
 * and so keep no folder used before) makes no task anywhere, and offers no other folder.
 */
export function otherFoldersFor(readOnly: boolean, deps: OtherFoldersDeps): OtherFolders | undefined {
  return readOnly ? undefined : new OtherFolders(deps);
}
