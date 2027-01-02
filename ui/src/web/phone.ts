// The vault of the phone app out of a repository on GitHub, without a computer: the part the page of tasks-mobile loads
// when this way is used (mobile/, built by web/phone-pack.mjs into `vault/` beside the page). It asks api.github.com
// with the token the shell keeps (appkit-web/github), holds a copy in the app's own storage (appkit-web/working-copy)
// and answers the routes of the hub over the engine in a worker, as the web variant does (`createBrowserHub`).
//
// Read only: nothing is written to GitHub, and every write to the hub of this part is refused.
//
// The data classes come before the download: only the areas that are released are fetched. Where the repository has an
// `areas.json`, that file decides and the person can only leave areas out; without one every area is closed until the
// person releases it. An `areas.json` that cannot be used releases nothing. What lies outside of an area (meetings,
// contacts, lists) is not fetched.
//
// The page knows this file only by its shape (`PHONE_VAULT_VERSION`, `openPhoneVault`, `PhoneVault`; the other side is
// `src/lib/phoneVault.ts` of tasks-mobile): a change of it is a new version.

import type { DirHandleLike, WritableDirHandle } from 'appkit-web/folder';
import { github, tokenTemplateUrl, type GitHubClient } from 'appkit-web/github';
import { WorkerClient, type PortLike } from 'appkit-web/lua-client';
import type { EngineBundle } from 'appkit-web/lua-vm';
import { workingCopy, type CopyInfo, type WorkingCopy } from 'appkit-web/working-copy';
import { NO_CLASSES, readClasses, type AreaClasses } from './classes.ts';
import { createBrowserHub } from './client.ts';
import { engineInit } from './engine.ts';
import type { DataClass, WebHub } from './hub.ts';
import { areasIn, ROOT_FILES } from './vault-files.ts';
import { localDay, VaultSession } from './vault-session.ts';

export const PHONE_VAULT_VERSION = 1;

/** Where the vault lies in the engine's file system. */
const ROOT = '/vault';
/** The folder of this part in the storage of the app; in it the copy (with its `files`) and what was released. */
const STORE_DIR = 'github-vault';
const COPY_DIR = 'copy';
const FILES_DIR = 'files';
const RELEASE_FILE = 'release.json';
const CLASSES_FILE = 'areas.json';
/** A vault that never goes to a phone, whoever owns the copy of it. */
const REFUSED_REPO = /(?:^|\/)tricentis-vault(?:\.git)?$/i;

/** Why a repository was not loaded; the page has the words. */
export type Refusal = 'refused-repo' | 'no-areas' | 'bad-classes' | 'all-closed' | 'nothing-chosen';

export class VaultRefused extends Error {
  readonly code: Refusal;
  constructor(code: Refusal) {
    super(code);
    this.name = 'VaultRefused';
    this.code = code;
  }
}

/** What a branch holds that can be loaded. Areas the file keeps closed are only counted, never named. */
export interface Found {
  areas: Array<{ name: string; files: number }>;
  closed: number;
  /** Who releases: the `areas.json` of the repository, or the person. */
  by: 'file' | 'person';
}

export interface LoadedInfo extends CopyInfo {
  areas: string[];
}

/** Where the token rests: the shell. */
export interface TokenStore {
  load(): Promise<string | null>;
  save(token: string): Promise<void>;
  forget(): Promise<void>;
}

export interface PhoneVaultHost {
  tokens: TokenStore;
  /** The storage of the app; its private file system when not given. */
  root?: () => Promise<WritableDirHandle>;
  client?: (token: string, signal?: AbortSignal) => GitHubClient;
  /** The engine in its worker, started on the first read. */
  engine?: () => Promise<Pick<WorkerClient, 'mount' | 'call' | 'pendingFiles' | 'accept'>>;
}

export interface PhoneVault {
  /** GitHub's prefilled page for a token that can only read. */
  readonly templateUrl: string;
  info(): Promise<LoadedInfo | null>;
  viewer(): Promise<{ login: string; expiresAt: number | null } | null>;
  saveToken(token: string): Promise<{ login: string; expiresAt: number | null }>;
  github(signal?: AbortSignal): Promise<GitHubClient | null>;
  look(repo: string, branch: string): Promise<Found>;
  load(repo: string, branch: string, areas: readonly string[]): Promise<void>;
  pull(): Promise<{ taken: string[]; conflicts: string[] }>;
  forget(): Promise<void>;
  /** The routes of the hub over what is loaded. */
  fetch: typeof fetch;
}

interface Release {
  repo: string;
  branch: string;
  areas: string[];
}

interface Store {
  dir: WritableDirHandle;
  copyDir: WritableDirHandle;
  copy: WorkingCopy;
}

const storage = async (): Promise<WritableDirHandle> =>
  (await navigator.storage.getDirectory()) as unknown as WritableDirHandle;

const released = (shown: DataClass): boolean => shown === 'public' || shown === 'internal';

function releaseOf(text: string): Release | null {
  try {
    const { repo, branch, areas } = JSON.parse(text) as Record<string, unknown>;
    if (typeof repo !== 'string' || typeof branch !== 'string' || !Array.isArray(areas)) return null;
    return areas.every((a) => typeof a === 'string') ? { repo, branch, areas: areas as string[] } : null;
  } catch {
    return null;
  }
}

let workerAddress: unknown = null;

/** `address` as the page's Trusted Types take it; the policy of this part lets through nothing else. */
function trusted(address: string): unknown {
  interface Policy {
    createScriptURL(url: string): unknown;
  }
  const types = (globalThis as { trustedTypes?: { createPolicy(name: string, rules: Policy): Policy } }).trustedTypes;
  if (!types) return address;
  const only = (url: string): string => {
    if (url !== address) throw new TypeError('not the worker of this app');
    return url;
  };
  return types.createPolicy('tasks-phone-vault', { createScriptURL: only }).createScriptURL(address);
}

/** The worker beside this file, from the one address the policy of this part lets through. */
async function startEngine(): Promise<WorkerClient> {
  const at = (name: string) => new URL(name, import.meta.url);
  const part = async (name: string): Promise<Response> => {
    const response = await fetch(at(name));
    if (!response.ok) throw new Error(`the part ${name} of the app is missing`);
    return response;
  };
  const [wasm, bundle, shim] = await Promise.all([
    part('engine.wasm').then((r) => r.arrayBuffer()),
    part('engine.json').then((r) => r.json() as Promise<EngineBundle>),
    part('shim.txt').then((r) => r.text()),
  ]);
  const address = at('worker.js').href;
  // A policy can be made once per page; a second start of the engine takes the address of the first.
  workerAddress ??= trusted(address);
  const url = workerAddress;
  const client = new WorkerClient(new Worker(url as string) as unknown as PortLike);
  await client.init(engineInit({ wasm, bundle, shim }));
  return client;
}

class Vault implements PhoneVault {
  readonly templateUrl = tokenTemplateUrl({ name: 'tasks mobile', write: false });
  private readonly host: PhoneVaultHost;
  private made: Promise<Store> | null = null;
  private opened: Promise<{ hub: WebHub; session: VaultSession }> | null = null;
  private engine: ReturnType<NonNullable<PhoneVaultHost['engine']>> | null = null;
  /** The areas that may come in; what the copy keeps and what the hub shows both ask it. */
  private areas: ReadonlySet<string> = new Set();
  private classes: AreaClasses = NO_CLASSES;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(host: PhoneVaultHost) {
    this.host = host;
  }

  /** One change of the copy at a time; a read waits for the one under way. */
  private serial<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.tail.then(run, run);
    this.tail = mine.catch(() => {});
    return mine;
  }

  private readonly keeps = (path: string): boolean => {
    const cut = path.indexOf('/');
    if (cut < 0) return ROOT_FILES.has(path);
    return path.toLowerCase().endsWith('.md') && this.areas.has(path.slice(0, cut));
  };

  private store(): Promise<Store> {
    this.made ??= (async () => {
      const dir = await (await (this.host.root ?? storage)()).getDirectoryHandle(STORE_DIR, { create: true });
      const copyDir = await dir.getDirectoryHandle(COPY_DIR, { create: true });
      const copy = workingCopy({ root: copyDir, keep: this.keeps });
      const kept = await this.readRelease(dir);
      if (kept) this.areas = new Set(kept.areas);
      await this.readOwnClasses(copy).catch(() => {});
      return { dir, copyDir, copy };
    })();
    // a storage that could not be opened is asked again the next time
    this.made.catch(() => (this.made = null));
    return this.made;
  }

  private async readRelease(dir: WritableDirHandle): Promise<Release | null> {
    try {
      const file = await (await dir.getFileHandle(RELEASE_FILE)).getFile();
      return releaseOf(new TextDecoder().decode(await file.arrayBuffer()));
    } catch {
      return null;
    }
  }

  private async writeRelease(dir: WritableDirHandle, release: Release): Promise<void> {
    const out = await (await dir.getFileHandle(RELEASE_FILE, { create: true })).createWritable();
    await out.write(new TextEncoder().encode(JSON.stringify(release)));
    await out.close();
  }

  /** The `areas.json` that came with the copy: an area it does not release is not shown, whatever was chosen. */
  private async readOwnClasses(copy: WorkingCopy): Promise<void> {
    const bytes = (await copy.info()) === null ? null : await copy.read(CLASSES_FILE);
    this.classes = bytes === null ? NO_CLASSES : readClasses(bytes);
  }

  /** The class an area is shown with. Without a file the release of the person stands for `internal`. */
  private classOf(area: string): DataClass {
    if (!this.areas.has(area) || this.classes.problem !== null) return 'unclassified';
    return this.classes === NO_CLASSES ? 'internal' : this.classes.shown(area);
  }

  async github(signal?: AbortSignal): Promise<GitHubClient | null> {
    const token = await this.host.tokens.load();
    return token === null ? null : this.clientFor(token, signal);
  }

  private clientFor(token: string, signal?: AbortSignal): GitHubClient {
    return this.host.client ? this.host.client(token, signal) : github(signal ? { token, signal } : { token });
  }

  private async signedIn(): Promise<GitHubClient> {
    const client = await this.github();
    if (client === null) throw Object.assign(new Error('no token'), { kind: 'unauthorized' });
    return client;
  }

  async viewer(): Promise<{ login: string; expiresAt: number | null } | null> {
    const client = await this.github();
    if (client === null) return null;
    try {
      return await client.viewer();
    } catch (error) {
      if ((error as { kind?: unknown }).kind === 'unauthorized') return null;
      throw error;
    }
  }

  /** Keep a token GitHub takes: one it refuses does not replace the one that is there. */
  async saveToken(token: string): Promise<{ login: string; expiresAt: number | null }> {
    const viewer = await this.clientFor(token).viewer();
    await this.host.tokens.save(token);
    return viewer;
  }

  async info(): Promise<LoadedInfo | null> {
    const { dir, copy } = await this.store();
    const [info, release] = await Promise.all([copy.info(), this.readRelease(dir)]);
    // A load that was cut short leaves a release beside the copy of before: that is nothing to show.
    if (info?.source.kind !== 'github' || release?.repo !== info.source.repo || release.branch !== info.source.branch) return null;
    return { ...info, areas: [...release.areas] };
  }

  async look(repo: string, branch: string): Promise<Found> {
    return (await this.find(await this.signedIn(), repo, branch)).found;
  }

  private async find(client: GitHubClient, repo: string, branch: string): Promise<{ found: Found; allowed: ReadonlySet<string> }> {
    if (REFUSED_REPO.test(repo)) throw new VaultRefused('refused-repo');
    const head = await client.head(repo, branch);
    const files = await client.tree(repo, head.tree, (path) => path === CLASSES_FILE || path.toLowerCase().endsWith('.md'));
    const names = areasIn(files.map((f) => f.path));
    if (names.length === 0) throw new VaultRefused('no-areas');
    const file = files.find((f) => f.path === CLASSES_FILE);
    let open = names;
    if (file) {
      const classes = readClasses(await client.blobBytes(repo, file.sha));
      if (classes.problem !== null) throw new VaultRefused('bad-classes');
      open = names.filter((name) => released(classes.shown(name)));
      if (open.length === 0) throw new VaultRefused('all-closed');
    }
    const count = new Map(open.map((name) => [name, 0]));
    for (const { path } of files) {
      const area = path.slice(0, Math.max(0, path.indexOf('/')));
      const n = count.get(area);
      if (n !== undefined) count.set(area, n + 1);
    }
    return {
      found: { areas: [...count].map(([name, n]) => ({ name, files: n })), closed: names.length - open.length, by: file ? 'file' : 'person' },
      allowed: new Set(open),
    };
  }

  load(repo: string, branch: string, areas: readonly string[]): Promise<void> {
    return this.serial(async () => {
      const client = await this.signedIn();
      const { allowed } = await this.find(client, repo, branch);
      await this.fill(client, repo, branch, areas.filter((name) => allowed.has(name)));
    });
  }

  private async fill(client: GitHubClient, repo: string, branch: string, areas: string[]): Promise<void> {
    if (areas.length === 0) throw new VaultRefused('nothing-chosen');
    const { dir, copy } = await this.store();
    const before = this.areas;
    this.areas = new Set(areas);
    try {
      await copy.loadFromGitHub(client, repo, branch);
    } catch (error) {
      this.areas = before;
      throw error;
    }
    await this.writeRelease(dir, { repo, branch, areas });
    await this.settle(copy);
  }

  /** After the files changed: the classes they say, and the engine reads them again. */
  private async settle(copy: WorkingCopy): Promise<void> {
    this.classes = NO_CLASSES;
    await this.readOwnClasses(copy);
    const open = this.opened;
    if (open === null) return;
    try {
      const { hub, session } = await open;
      await session.reload();
      hub.notify({ classes: true });
    } catch {
      // started over by the next read
      this.opened = null;
    }
  }

  /**
   * Get what changed on GitHub. The classes are asked first: an area that is closed now goes, with its files. The phone
   * changes nothing, so where both differ (a pull cut short) GitHub is right.
   */
  pull(): Promise<{ taken: string[]; conflicts: string[] }> {
    return this.serial(async () => {
      const info = await this.info();
      if (info?.source.kind !== 'github') throw Object.assign(new Error('nothing loaded'), { kind: 'empty' });
      const { repo, branch } = info.source;
      const client = await this.signedIn();
      const { copy } = await this.store();
      let allowed: ReadonlySet<string>;
      try {
        ({ allowed } = await this.find(client, repo, branch));
      } catch (error) {
        // Nothing of it is released any more: nothing of it stays.
        if (error instanceof VaultRefused) await this.drop();
        throw error;
      }
      const still = info.areas.filter((name) => allowed.has(name));
      if (still.length < info.areas.length) {
        if (still.length === 0) {
          await this.drop();
          throw new VaultRefused('all-closed');
        }
        await this.fill(client, repo, branch, still);
        return { taken: info.areas.filter((name) => !allowed.has(name)), conflicts: [] };
      }
      const { taken, conflicts } = await copy.pull(client);
      for (const path of conflicts) await copy.resolve(path, 'theirs');
      await this.settle(copy);
      return { taken: [...taken, ...conflicts], conflicts: [] };
    });
  }

  private async drop(): Promise<void> {
    const { dir, copy } = await this.store();
    this.areas = new Set();
    this.classes = NO_CLASSES;
    this.opened = null;
    await copy.forget();
    await dir.removeEntry(RELEASE_FILE).catch((error: unknown) => {
      if ((error as { name?: unknown }).name !== 'NotFoundError') throw error;
    });
  }

  /** Delete the copy and the token from the phone. Both are tried; the first failure is thrown. */
  forget(): Promise<void> {
    return this.serial(async () => {
      const results = await Promise.allSettled([this.host.tokens.forget(), this.drop()]);
      for (const r of results) if (r.status === 'rejected') throw r.reason;
    });
  }

  private open(): Promise<{ hub: WebHub; session: VaultSession }> {
    this.opened ??= (async () => {
      const { copyDir } = await this.store();
      this.engine ??= (this.host.engine ?? startEngine)();
      this.engine.catch(() => (this.engine = null));
      const client = (await this.engine) as WorkerClient;
      const handle = (await copyDir.getDirectoryHandle(FILES_DIR)) as DirHandleLike;
      const session = new VaultSession({ client, handle, readOnly: true, root: ROOT, today: () => localDay(new Date()) });
      await session.load();
      const hub = createBrowserHub(client, {
        root: ROOT,
        version: `phone-${PHONE_VAULT_VERSION}`,
        build: null,
        pinned: { engine: null, lib: null },
        classes: (area) => this.classOf(area),
        idle: () => session.idle(),
        unreadSeries: () => session.unreadSeries(),
        claims: () => session.claimsPlace(),
      });
      return { hub, session };
    })();
    const mine = this.opened;
    mine.catch(() => {
      if (this.opened === mine) this.opened = null;
    });
    return mine;
  }

  readonly fetch: typeof fetch = async (input, init) => {
    await this.tail;
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // The level the hub tells a phone it has: here it is always "read".
    if (new URL(href, 'http://phone.invalid').pathname === '/api/tasks/device') {
      return new Response(JSON.stringify({ kind: 'tasks.device', level: 'read' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const { hub } = await this.open();
    return hub.fetch(input, init);
  };
}

export function openPhoneVault(host: PhoneVaultHost): PhoneVault {
  return new Vault(host);
}
