// A vault out of a repository on GitHub, read by the page itself: for a machine without a clone and without the app. The
// result is a folder like the one of the picker (`appkit-web/github-folder`), in memory and read only.
//
// This is the one part of the page that speaks to the network, and only to api.github.com (the policy of the file names
// that address and no other, web/pack.mjs). Nothing here runs before the person pressed "GitHub" and typed a token; the
// token stays in this object and ends with the page.

import { FolderLimitError } from 'appkit-web/folder-files';
import type { DirHandleLike } from 'appkit-web/folder';
import { github } from 'appkit-web/github';
import { githubFolder } from 'appkit-web/github-folder';
import { areasIn, isSeriesPath, MARKER_FILE, vaultSelection } from './vault-files.ts';

/** Whether the reader of a vault could take `path`; it looks at the neighbours of a folder itself. */
export function inVault(path: string): boolean {
  if (isSeriesPath(path)) return true;
  const select = vaultSelection();
  const parts = path.split('/');
  for (let i = 1; i < parts.length; i += 1) {
    const enter = select.dir(parts.slice(0, i).join('/'));
    if (!enter) return false;
    if (enter === 'all') return true;
  }
  return select.file(path);
}

/** Why a repository was not taken; `kind` is a word of the picker of the kit, which shows `message` with it. */
export class NotTaken extends Error {
  readonly kind = 'refused';
  readonly why: 'no_vault' | 'too_large';

  constructor(why: 'no_vault' | 'too_large', message: string) {
    super(message);
    this.why = why;
  }
}

export class GithubVault {
  #token: string | null = null;
  private readonly fetch: typeof globalThis.fetch;

  /** `fetch`: the one of the page; a test passes its own. */
  constructor(fetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, init)) {
    this.fetch = fetch;
  }

  /** The token the person typed: for this page, until it is closed or loaded again. */
  use(token: string): void {
    this.#token = token;
  }

  /** The client the picker asks with, or null while there is no token. */
  client(signal?: AbortSignal): ReturnType<typeof github> | null {
    return this.#token === null ? null : github({ token: this.#token, fetch: this.fetch, ...(signal ? { signal } : {}) });
  }

  /** The repository as a vault folder. `say` gives the words for why it was not taken. */
  async folder(repo: string, branch: string, signal: AbortSignal, say: (why: NotTaken['why']) => string): Promise<DirHandleLike> {
    const loading = this.client(signal);
    // Pictures come later, when the picker and its signal are gone.
    const later = this.client();
    if (!loading || !later) throw Object.assign(new Error('no token'), { kind: 'signed_out' });
    const paths: string[] = [];
    const select = vaultSelection();
    const gh = { ...loading, blobs: loading.blobs, blobBytes: later.blobBytes };
    let read;
    try {
      read = await githubFolder(gh, repo, branch, {
        keep: (path) => {
          const keep = inVault(path);
          if (keep) paths.push(path);
          return keep;
        },
        load: (path, size) => !select.stub?.(path, size),
      });
    } catch (error) {
      if (error instanceof FolderLimitError) throw new NotTaken('too_large', say('too_large'));
      throw error;
    }
    signal.throwIfAborted();
    if (!paths.includes(MARKER_FILE) && areasIn(paths).length === 0) throw new NotTaken('no_vault', say('no_vault'));
    return read.folder;
  }
}
