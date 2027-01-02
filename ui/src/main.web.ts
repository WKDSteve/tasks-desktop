// The page of the web variant: one HTML file opened from disk, the engine in a worker, the vault a folder the person
// chose. No server and no pairing; the hub is `web/hub.ts`, which answers the routes of the Rust hub in the page.
//
// Order of events: the way in (WebEntry) is drawn at once while the engine starts in the background; the folder is read
// into the engine when it is chosen; then the app takes the place of the way in.

import { pickReadOnlyFolder } from './web/folder';
import { CheckoutFolder, type SnapshotDir } from './web/snapshots';
import { mount, unmount } from 'svelte';
import './app.css';
import App from './App.svelte';
import { Hub, type OpsRequest } from './lib/api';
import { Work } from './lib/work.svelte';
import { App as AppState, type Env } from './lib/app.svelte';
import { indexedDbStore } from './lib/cache';
import { browserNotifier } from './lib/deskNotice';
import { copyText, printSheet, saveText } from './lib/exportDom';
import { detectLang, isLoaded, loadLang, loadStartLang, translate, type Key, type Lang } from './lib/i18n';
import { logo } from './lib/logo';
import { trackHistory } from './lib/trackHistory.svelte';
import { missingLearnView } from './lib/learnViews';
import { takeLateAddress, wasReloaded } from './lib/lateAddress';
import { openStartAddress } from './lib/startAddress';
import { followTaskRoute } from './lib/followRoute.svelte';
import { installTooltips } from 'appkit-ui/tooltip';
import { reportClosingBeforeKeys } from './lib/dialogClose';
import { loadParts, startBlobWorker, WorkerClient, type EngineParts } from 'appkit-web/lua-client';
import { createBrowserHub } from './web/client';
import { engineInit } from './web/engine';
import { ensureDecompression } from './web/gzip-stream';
import { PAGE_STYLE, putStyle, sayNoStyle } from './web/page-style';
import { pageTrust } from './web/trusted-types';
import { pageCache } from './web/page-cache';
import { forgetList } from './web/scoped-cache';
import { CalendarFiles, CALENDARS_DB, canPickFile, forgetCalendars, type FilePickerWindow, type FolderOfFile } from './web/calendar-files';
import { Entry, type VaultSource } from './web/entry';
import { GithubVault } from './web/github-vault';
import { entryTexts } from './web/entry-texts';
import { HANDLES_DB, idbKeyValue, RecentFolders, type DirHandle, type PickerWindow } from './web/folder';
import { otherFoldersFor, type FolderEngine } from './web/other-folders';
import type { WritableDirHandle } from 'appkit-web/folder';
import { guardUnload, localDay, VaultSession } from './web/vault-session';
import { SwappableEngine } from './web/engine-swap';
import { FolderVaults, forgetVaultPrefs, takeSwitch, vaultOpened, vaultPrefs } from './web/vault-switch';
import type { WebHub } from './web/hub';
import WebEntry from './web/WebEntry.svelte';
import { dialogAsk, HANDOFF_CHANNEL, startHandoff, type OpsResult } from './web/handoff';
import { timeSuppliers } from './web/suppliers';
import { watchFolder, type Watcher } from 'appkit-web/watch';

/** Where the vault lies in the engine's file system. */
const ROOT = '/vault';
/** The code the page trades for its session: the web hub takes any (there is no server to pair with). */
const CODE = 'web';

// The shell may name no file, so the icon of the tab comes in here, as a data: URL.
document.head.append(Object.assign(document.createElement('link'), { rel: 'icon', href: logo }));

const target = document.getElementById('app') as HTMLElement;
const lang = detectLang(navigator.languages);

// What the page keeps in the browser is decided by the data classes of the folder (`areas.json`, web/classes.ts, wired in
// web/page-cache.ts). The app is made only after the folder and its classes were read (Entry.open, then `begin`), so
// there is no moment in which it keeps a list under classes it does not know; a folder the browser could not remember
// has no name to keep a list under and keeps none.
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
  };
}
/** The tab's session storage: it holds a word, not a secret (there is no server), and a tab that is reloaded keeps it. */
function tabStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try {
    return window.sessionStorage;
  } catch {
    // Blocked by the browser: the page works, it just does not remember the tab's session across a reload.
    return memoryStorage();
  }
}

/** Under Trusted Types `Worker` takes the value of the page's policy, not the plain string of the address. */
const workerUrl = (blob: Blob, urls: Pick<typeof URL, 'createObjectURL'>): string => pageTrust().workerUrl(blob, urls);

// Before the first part is unpacked: a browser without `DecompressionStream` gets one (web/gzip-stream.ts).
ensureDecompression(globalThis);
// The style is unpacked before the engine: nothing is drawn without it.
const styled = putStyle(document, (id) => document.getElementById(id)?.textContent ?? null);
styled.catch(() => {});
// So are the words of the way in; when those of the browser's language are damaged, the other language stands in.
const worded = loadStartLang(lang).catch(() => {});
/** The language the page speaks where `asked` is wanted: the other one while the words of `asked` are damaged. */
const spoken = (asked: Lang): Lang => {
  const other = asked === 'de' ? 'en' : 'de';
  return !isLoaded(asked) && isLoaded(other) ? other : asked;
};

// The engine starts while the person is still choosing a folder.
const started: Promise<{ client: WorkerClient; parts: EngineParts; close(): void }> = (async () => {
  const parts = await loadParts((id) => document.getElementById(id)?.textContent ?? null);
  const worker = startBlobWorker(parts.worker, { Blob, URL, Worker }, workerUrl);
  const client = new WorkerClient(worker);
  await client.init(engineInit(parts));
  const close = () => {
    client.close();
    worker.terminate();
  };
  return { client, parts, close };
})();
// A failed start is told where the person looks; this keeps it from being an unhandled rejection too.
started.catch(() => {});

/**
 * Another folder read into an engine of its own ("Make it a task" into another folder, web/other-folders.ts): a worker
 * of its own from the same parts, the folder read into it as a session of its own. `close` ends the worker and lets go of
 * the address of its script; the page never keeps it longer than one look or one write.
 */
async function openFolderEngine(handle: DirHandle): Promise<FolderEngine> {
  const parts = await loadParts((id) => document.getElementById(id)?.textContent ?? null);
  let url: string | null = null;
  const worker = startBlobWorker(parts.worker, {
    Blob,
    URL: { createObjectURL: (blob: Blob) => (url = URL.createObjectURL(blob)) },
    Worker,
  }, workerUrl);
  const client = new WorkerClient(worker);
  const close = () => {
    client.close();
    worker.terminate();
    if (url !== null) URL.revokeObjectURL(url);
    url = null;
  };
  try {
    await client.init(engineInit(parts));
    const session = new VaultSession({
      client,
      handle: handle as unknown as WritableDirHandle,
      root: ROOT,
      checkVault: true,
      today: () => localDay(new Date()),
    });
    await session.load();
    return {
      call: (method, request) => client.call(method, request, { root: ROOT }),
      ops: (request) => session.ops(request),
      upload: (files, request) => session.upload(files, request),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}

/**
 * With more finished tasks than this the page draws its first picture without them and reads the whole vault behind it,
 * into a second engine (`VaultSession.complete`): an engine that takes in a big vault answers nothing else for tens of
 * seconds.
 */
const PARTIAL_ABOVE = 1500;

/** An engine of its own, for the whole vault of a page that started without its finished tasks. */
async function spareEngine(): Promise<{ client: WorkerClient; close(): void }> {
  const parts = await loadParts((id) => document.getElementById(id)?.textContent ?? null);
  const worker = startBlobWorker(parts.worker, { Blob, URL, Worker }, workerUrl);
  const client = new WorkerClient(worker);
  const close = () => {
    client.close();
    worker.terminate();
  };
  try {
    await client.init(engineInit(parts));
  } catch (error) {
    close();
    throw error;
  }
  return { client, close };
}

// The vault the person opened: the folder, its copy in the engine and what the page knows of the files on disk.
let vault: VaultSession | null = null;
// The signature of the folder as the page knows it (taken before it was read): where the look at the folder starts.
let signature = '';
// The look at the folder (appkit-web/watch). The session tells it the state of the folder after a write of its own, so
// that the page's own files are not taken for a change from outside.
let watcher: Watcher | null = null;
// The hub of the page, once the app runs: the session tells it when the data classes changed.
let hub: WebHub | null = null;

// The folders used before: the start page lists them, the menu "Project" switches between them.
const recent = new RecentFolders(idbKeyValue(window.indexedDB, HANDLES_DB));
/** The calendar files chosen before (web/calendar-files.ts). */
const calendarHandles = idbKeyValue(window.indexedDB, CALENDARS_DB);
/** The page at the way in again, without the fragment: neither the view nor a task of this folder goes along. */
const toEntry = () => window.location.assign(`${window.location.pathname}${window.location.search}`);

const entry = new Entry({
  win: window as unknown as PickerWindow,
  recent,
  open: async (handle, readOnly) => {
    const { client } = await started;
    const opened = new VaultSession({
      client,
      handle,
      readOnly,
      checkVault: true,
      root: ROOT,
      partialAbove: PARTIAL_ABOVE,
      today: () => localDay(new Date()),
      onSignature: (known) => watcher?.accept(known),
      // The decisions of `areas.json` changed (or it could not be read): the app asks for the areas again.
      onClasses: () => hub?.notify({ classes: true }),
    });
    const mounted = await opened.load();
    signature = opened.knownSignature();
    vault = opened;
    return mounted;
  },
  now: () => Date.now(),
  // A folder that is forgotten takes its list and its preferences with it (both are kept per folder, by its id).
  forgotten: async (id) => {
    try {
      forgetVaultPrefs(window.localStorage, id);
    } catch {
      // storage blocked: nothing was kept under the id either
    }
    await forgetList(indexedDbStore(window.indexedDB), id);
    await forgetCalendars(calendarHandles, id);
  },
  // The vault the menu switched to (the page before put its id into the tab).
  pending: () => takeSwitch(tabStorage()),
});
// A write is several calls on several files; closing the page in the middle of one cannot be taken back.
guardUnload(window, () => vault?.isWriting ?? false);

// The words of the way in come before it is drawn.
await worded;
try {
  await styled;
} catch (cause) {
  sayNoStyle(target, translate(lang, 'web.entry.no_style'));
  throw new Error(`the part "${PAGE_STYLE}" of the page is damaged`, { cause });
}
const entryUi = mount(WebEntry, { target, props: { entry, lang: spoken(lang), github: new GithubVault() } });

let began = false;
entry.subscribe((state) => {
  if (state.step === 'open' && !began) {
    began = true;
    void begin(state.folder, state.name, state.readOnly, state.from);
  }
});
void entry.start();

async function begin(folder: string | null, name: string, readOnly: boolean, from: VaultSource): Promise<void> {
  const { client, parts, close } = await started;
  const session = vault as VaultSession;
  const lock = parts.bundle.engine;
  // The engine the page asks: `client`, until one that has read the vault beside it takes its place.
  const engine = new SwappableEngine({ client, close });

  const web = createBrowserHub(engine, {
    root: ROOT,
    // The class of each area, from the `areas.json` of the folder as the session read it last.
    classes: (area) => session.classOf(area),
    claims: () => session.claimsPlace(),
    version: __WEB_VERSION__,
    build: __WEB_BUILD__,
    pinned: { engine: lock.commit ?? null, lib: lock.lib_commit ?? null },
    // The app asks to read again when the window gets the focus back: the same look as the timer's.
    rescan: async () => {
      await watcher?.check();
    },
    // Changes go through the engine into the folder (nothing is written when the folder moved on since it was read),
    // and a read waits for a write that is under way.
    // A folder read through an input (Firefox, Safari) has no handle: the hub answers `read_only` to every change.
    ops: readOnly ? undefined : (request) => session.ops(request),
    idle: () => session.idle(),
    // The images of a container are read from the folder, one at a time (the VM holds only the text files).
    // `head`: only the first bytes of a larger file (a report's, the look whether an attachment is there)
    asset: (path, maxBytes, head) => session.asset(path, maxBytes, head),
    recording: (path) => session.recording(path),
    // The history says which of its months could not be read.
    unreadSeries: () => session.unreadSeries(),
    // A file of the page (an attachment, a board): into the engine's upload folder, through the engine into the folder.
    upload: readOnly ? undefined : (files, request) => session.upload(files, request),
    // The calendars of other programs: files the person chose, kept as handles. A folder read through an input has no
    // handle to tell whether a file is inside of it, so there it is not offered.
    calendars:
      readOnly || !canPickFile(window as unknown as FilePickerWindow)
        ? undefined
        : new CalendarFiles({
            win: window as unknown as FilePickerWindow,
            kv: calendarHandles,
            folder,
            vault: session.folderHandle as unknown as FolderOfFile,
            newId: () => crypto.randomUUID(),
          }),
    // The other folders used before, as targets of "Make it a task" of an entry: only where this one is written (a
    // folder read through an input, as in Firefox and Safari, makes no task anywhere).
    otherVaults: otherFoldersFor(readOnly, { recent, active: folder, open: openFolderEngine }),
    today: () => localDay(new Date()),
  });
  hub = web;
  /**
   * Let `run` read the vault into an engine of its own and swap it in for the one in use, which goes on answering
   * meanwhile. The engine that was not taken over is ended.
   */
  async function besides<T>(run: (next: WorkerClient, hooks: { warm(): Promise<unknown>; swapped(): void }) => Promise<T>): Promise<T> {
    const spare = await spareEngine();
    let taken = false;
    try {
      return await run(spare.client, {
        warm: () => spare.client.call('snapshot', null, { root: ROOT, today: localDay(new Date()) }),
        swapped: () => {
          taken = true;
          engine.swap(spare);
        },
      });
    } finally {
      if (!taken) spare.close();
    }
  }

  // A static copy of the files cannot be looked at again; to see changes the person chooses the folder again.
  const startWatcher = () => {
    if (readOnly) return;
    watcher = watchFolder(signature, {
      signature: () => session.signature(),
      onChange: async () => {
        // A big vault holds an engine up for tens of seconds. When that way fails, or the page writes all the time, it is
        // read into the engine in use: that one also takes back the data classes of a folder that cannot be read.
        const beside = session.isLarge ? await besides((next, hooks) => session.reloadInto(next, hooks)).catch(() => null) : null;
        const { finished } = beside ?? (await session.reload());
        web.notify({ finished });
      },
      onError: () => {},
      setTimer: (fn, ms) => window.setInterval(fn, ms),
      clearTimer: (timer) => window.clearInterval(timer as number),
      onFocus: (listener) => {
        const visible = () => {
          if (document.visibilityState === 'visible') listener();
        };
        window.addEventListener('focus', listener);
        document.addEventListener('visibilitychange', visible);
        return () => {
          window.removeEventListener('focus', listener);
          document.removeEventListener('visibilitychange', visible);
        };
      },
    });
  };
  // A partial vault has nothing to compare the folder with yet: its watcher starts once everything is read.
  if (!session.isPartial) startWatcher();

  const work = new Work();
  const fetchFn = work.watch(web.fetch);
  // casedesk-web and this page talk on one channel of the origin (web/handoff.ts, web/suppliers.ts); a page from disk
  // opened read-only has no writable engine and fetches nothing.
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel(HANDOFF_CHANNEL) : null;
  const env: Env = {
    hub: new Hub(fetchFn),
    // The list of this folder, in IndexedDB, while its areas are released.
    cache: pageCache(indexedDbStore(window.indexedDB), folder, (area) => session.classOf(area)),
    session: tabStorage(),
    // Filter, order, view and the named lists are kept per vault (web/vault-switch.ts), the rest is the person's.
    prefs: vaultPrefs(window.localStorage, folder),
    preferredLanguages: navigator.languages,
    now: () => Date.now(),
    fetchFn,
    work,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    reload: () => window.location.reload(),
    notify: browserNotifier(window),
    // Another vault is another folder: the page starts again at the way in (a folder used before is one click). The
    // fragment goes, so that neither the view nor a task of this folder is taken into the next one.
    chooseFolder: toEntry,
    // The folders used before, of which this is one: a click in the menu reads another. A folder read through an input
    // is not remembered, and there is no list to switch in.
    ...(channel === null || readOnly
      ? {}
      : {
          timeSuppliers: timeSuppliers({
            channel,
            newId: () => `tw-${crypto.randomUUID()}`,
            setTimer: (fn, ms) => window.setTimeout(fn, ms),
            clearTimer: (timer) => window.clearTimeout(timer as number),
          }),
        }),
    ...(readOnly
      ? {}
      : {
          folderVaults: new FolderVaults({
            recent,
            active: folder,
            tab: tabStorage(),
            reload: toEntry,
            writing: () => session.isWriting,
          }),
        }),
    // The same file in a new window, at the task. The new window has its own engine: it asks for the folder again (a
    // folder used before is one click) and then shows the task.
    openWindow: (route) => window.open(`${window.location.pathname}${window.location.search}${route}`, '_blank') !== null,
    // Known here, not asked of the hub: nothing that needs the machine is shown, not even until an answer comes.
    mode: 'web',
    snapshots: new CheckoutFolder(async () => {
      const picked = await pickReadOnlyFolder(window);
      return picked.kind === 'picked' ? (picked.handle as unknown as SnapshotDir) : null;
    }),
    readOnly,
    ...(from === 'github'
      ? {
          readOnlyWords: (lang: Lang) => ({
            banner: entryTexts.text(spoken(lang), 'web.readonly.github'),
            refused: entryTexts.text(spoken(lang), 'write.read_only_github'),
          }),
        }
      : {}),
    out: {
      save: (name, text, type) => saveText(document, name, text, type),
      copy: (text) => copyText(navigator.clipboard, text),
      // the kit's writer of a rich text, loaded with the copy (it comes with the Markdown parser)
      copyAs: async (payload) => (await import('appkit-ui/copy')).writeCopy(navigator.clipboard, payload),
      print: (sheet) => printSheet(document, window, sheet),
      png: (sheet, name) => work.during('picture', async () => (await import('./lib/pngExport')).savePng(document, sheet, name)),
    },
  };
  const state = new AppState(env);
  // The language the person chose may not be the browser's one of the way in.
  await loadLang(state.lang).catch(() => {});
  void state.loadFolderVaults();
  // What hangs on the vault besides its files (the calendars shown with it) is told here.
  vaultOpened({ folder, name });
  // The place the address names now, not when the script started: a link opened in the window while the folder was not
  // open yet counts. From here to `trackHistory` nothing else runs, so no change of the address falls in between. The
  // fragment of a window of one task (`#task=<id>`) stays in the address while the window shows that task alone: there
  // is no code to hide here, and a reload of that window opens the task again (once the folder is open). It leaves the
  // address when the window lets go of the task (followRoute.svelte.ts).
  takeLateAddress(window, wasReloaded(performance));
  openStartAddress(state, window.location);
  reportClosingBeforeKeys(document);
  installTooltips(document, window, { regionLabel: () => translate(state.lang, 'hint.region') });
  void unmount(entryUi);
  target.replaceChildren();
  mount(App, { target, props: { app: state, code: CODE } });
  // the explanations come once the page is drawn, out of their part (web/text-parts.mjs): until then no popup opens
  state.loadHints();
  trackHistory(state, window);
  followTaskRoute(state, window);
  // casedesk-web, another page from disk in this browser, hands in follow-up tasks of a case and entries of a checklist
  // (web/handoff.ts): read only after the person allowed it, written only after a yes to the change itself.
  if (channel !== null) {
    const words = (key: string, params?: Record<string, string>) => translate(state.lang, key as Key, params ?? {});
    startHandoff({
      channel,
      vault: name,
      readOnly,
      call: async (method, params) => {
        await session.idle();
        const answer = await engine.call(method, JSON.stringify({ params }), { root: ROOT });
        const doc = JSON.parse(answer.text) as Record<string, unknown>;
        if (answer.code !== null) throw new Error(String(doc['message'] ?? answer.code));
        return doc;
      },
      ops: (request) => env.hub.ops(request as unknown as OpsRequest) as unknown as Promise<OpsResult>,
      fresh: async () => {
        await watcher?.check();
      },
      ask: dialogAsk(document, words, name),
      words,
    });
  }
  if (session.isPartial) {
    const say = (key: Parameters<typeof entryTexts.text>[1], kind: 'ok' | 'error') => {
      state.toast = { kind, text: entryTexts.text(spoken(state.lang), key) };
    };
    say('web.loading.rest', 'ok');
    void besides((next, hooks) => session.complete(next, hooks))
      .then(
        () => {
          signature = session.knownSignature();
          // The lists and figures are asked again, and what shows finished tasks: there were none until now.
          web.notify({ finished: true });
          say('web.loading.done', 'ok');
        },
        () => say('web.loading.failed', 'error'),
      )
      .finally(startWatcher);
  }
  // A link to a view of the tab Learning plans not built yet, pasted into the open page: the history leaves it.
  window.addEventListener('hashchange', () => {
    const missing = missingLearnView(window.location.hash);
    if (missing !== null) state.openMissingLearnView(missing);
  });
}
