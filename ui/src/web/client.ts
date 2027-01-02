// The hub of the page over the engine in the worker: `createBrowserHub` joins the kit's client (appkit-web/lua-client) to
// the hub of the web variant (hub.ts), the routes of the Rust hub answered over the vault that was mounted.

import type { WorkerClient } from 'appkit-web/lua-client';
import { createWebHub, type DataClass, type HubDeps, type WebHub } from './hub.ts';

export interface BrowserHubOptions {
  /** Where the vault lies in the VM, as given to `mount`. */
  root: string;
  version: string;
  build: string | null;
  pinned: { engine: string | null; lib: string | null };
  classes?: (area: string) => DataClass;
  rescan?: () => Promise<void>;
  /** The write path (`VaultSession.ops`). Without it the hub answers every write with a refusal. */
  ops?: HubDeps['ops'];
  /** Resolves when no write or re-read is under way (`VaultSession.idle`): a read waits for it. */
  idle?: HubDeps['idle'];
  /** The image files of the folder (`VaultSession.asset`). Without it every asset is missing. */
  asset?: HubDeps['asset'];
  /** The recordings of the folder (`VaultSession.recording`). Without it every recording is missing. */
  recording?: HubDeps['recording'];
  /** The months of the history the last read left out (`VaultSession.unreadSeries`). */
  unreadSeries?: HubDeps['unreadSeries'];
  /** A request that takes files of the page (`VaultSession.upload`). Without it the page takes no files. */
  upload?: HubDeps['upload'];
  /** The other folders used before, as targets of "Make it a task" (web/other-folders.ts). */
  otherVaults?: HubDeps['otherVaults'];
  /** The calendars of other programs, as files the person chose (web/calendar-files.ts). */
  calendars?: HubDeps['calendars'];
  /** Where the claims of the folder are (`VaultSession.claimsPlace`). */
  claims?: HubDeps['claims'];
  /** Today's date in the person's time zone. */
  today?: HubDeps['today'];
}

/** The hub of the page: the routes of the Rust hub over the engine in the worker. */
export function createBrowserHub(client: Pick<WorkerClient, 'call'>, opts: BrowserHubOptions): WebHub {
  return createWebHub({
    call: (method, request) => client.call(method, request, { root: opts.root }),
    version: opts.version,
    build: opts.build,
    pinned: opts.pinned,
    classes: opts.classes,
    rescan: opts.rescan,
    ops: opts.ops,
    idle: opts.idle,
    asset: opts.asset,
    recording: opts.recording,
    unreadSeries: opts.unreadSeries,
    upload: opts.upload,
    otherVaults: opts.otherVaults,
    calendars: opts.calendars,
    claims: opts.claims,
    today: opts.today,
  });
}
