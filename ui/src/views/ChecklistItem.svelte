<script lang="ts">
  // One entry of a checklist (tab Lists): ticked or open, its title, tags and day; opened, its text (Markdown, with the
  // pictures of its folder), its tags, its attachments (the ways of a task's: a file, a picture, also pasted, a board, a
  // recording), the way to a task of an area, and the delete. What changes goes through `ops` on the version shown
  // (`if_match`); the rules (the tags, the text below the frontmatter, the move into a task) are the engine's.
  import { onDestroy, untrack } from 'svelte';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import MarkdownToolbar from 'appkit-ui/MarkdownToolbar.svelte';
  import { MD_FORMATS, type MdFormat } from 'appkit-ui/markdownEdit';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import { ApiError, type Op } from '../lib/api';
  import type { App, ChecklistHandover, ChecklistLeaving } from '../lib/app.svelte';
  import { AssetImages } from '../lib/assetImages.svelte';
  import { kindOfFile } from '../lib/capture';
  import { AUTOSAVE_MS, pastedImage, pastedName, tagsOfInput } from '../lib/checklistApp';
  import { dayOf } from '../lib/checklistExport';
  import type { ChecklistEntry } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { isAssetImage } from '../lib/images';
  import { isListsKey, listsText, type ListsKey } from '../lib/listsTexts';
  import { markHidden } from '../lib/text';
  import AssetImg from './AssetImg.svelte';
  import AttachBar from './AttachBar.svelte';
  import FieldError from 'appkit-ui/FieldError.svelte';

  let {
    app,
    entry,
    open,
    canWrite,
    ontoggle,
    movable = false,
    onstep,
    onnest,
    depth = 0,
    drop = null,
    selecting = false,
    selected = false,
    onselect,
    favorable = false,
    outside = false,
    onsaved,
  }: {
    app: App;
    entry: ChecklistEntry;
    open: boolean;
    canWrite: boolean;
    ontoggle: () => void;
    /** The entry can be moved (the engine keeps an order, `entry_order`): a grip to drag it, its arrow keys a place. */
    movable?: boolean;
    /** A place up (-1) or down (+1), from the keys of the grip. */
    onstep?: (delta: -1 | 1) => void;
    /** One level in (under the entry above it) or out, from the keys of the grip (capability `entry_nest`). */
    onnest?: (way: 'in' | 'out') => void;
    /** How deep it stands in the tree of the list (0 at the top): it is drawn that far in. */
    depth?: number;
    /** A dragged entry would land right before or after this one: the line that shows where. */
    drop?: 'before' | 'after' | null;
    /** The list chooses entries for one step on all of them: a box to choose this one. */
    selecting?: boolean;
    selected?: boolean;
    /** The box was clicked; `range` with Shift (a run of entries up to this one). */
    onselect?: (range: boolean) => void;
    /** The engine pins favorites on top of the list (`entry_favorite`): a star to pin this one. */
    favorable?: boolean;
    /** Open, it no longer matches the filter of the list: kept in sight until it is closed, with a mark that says so. */
    outside?: boolean;
    /** A write of the fields went through: the version it stood on (`on`) and the one it made, with what it wrote. */
    onsaved?: (saved: { on: string; etag: string; title: string; tags: string[]; text: string }) => void;
  } = $props();
  /** The grip is held: only then the row can be dragged (a drag from the fields would take the selection of a text). */
  let grabbed = $state(false);
  // Let go anywhere (beside the grip, a right click, a cancelled touch): the row is not draggable any more.
  $effect(() => {
    if (!grabbed) return;
    const release = (): void => {
      grabbed = false;
    };
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', release);
    return () => {
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
    };
  });
  /** The buttons Up and Down beside the grip are shown: a click on the grip, for a pointer that does not drag (WCAG 2.5.7). */
  let stepping = $state(false);
  const t = (key: Key | ListsKey, params: Record<string, string | number> = {}) =>
    isListsKey(key) ? listsText(app.lang, key, params) : translate(app.lang, key, params);

  let title = $state('');
  let tags = $state('');
  let text = $state('');
  let area = $state('');
  let asking = $state(false);
  /** The text field, for the formatting buttons above it. */
  let textField = $state<HTMLTextAreaElement>();
  /** The words of the formatting buttons (appkit-ui/MarkdownToolbar), in the language of the page. */
  const mdLabels = $derived(
    Object.fromEntries([['toolbar', t('md.toolbar')], ...MD_FORMATS.map((f) => [f, t(`md.${f}` as ListsKey)])]) as Record<MdFormat | 'toolbar', string>,
  );
  // ── saved by itself ─────────────────────────────────────────────────────
  // Title, tags and text are written a moment after the last change (`AUTOSAVE_MS`), when the focus leaves the form,
  // when the entry is closed and when it leaves the page. One write at a time: each goes on the version the one before
  // it made (`etag_after`), what is typed meanwhile goes into the next, and a write of the page under way is waited for
  // (`app.whenIdle`), never dropped. A pause is one write and so one step of Undo.

  /** The version the fields stand on: the one opened, then the one each write of these fields made. */
  let base = '';
  /** What the fields hold on `base`, as the engine keeps it (the title and the text trimmed, the tags as words). */
  let stored = $state.raw({ title: '', tags: '', text: '' });
  /** Versions this page wrote over: a read that is older than a write of the fields is not a change of someone else. */
  const passed = new Set<string>();
  /** saving: a write is on its way; saved: the last one went through; conflict: the entry changed elsewhere meanwhile. */
  let autosave = $state<'idle' | 'saving' | 'saved' | 'conflict' | 'failed'>('idle');
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** A pause is not over yet (`timer` runs): what was typed is not written. */
  let waiting = $state(false);
  /** The writes of the fields under way, and whether a change came meanwhile that the next one takes. */
  let running = $state.raw<Promise<void> | null>(null);
  let again = false;
  /** The entry is being deleted or made a task: nothing more is written to it. */
  let gone = false;
  /** A tick asked for while the fields are open: it goes with the next write, on the same chain of versions. */
  let doneWanted: boolean | null = null;
  /** The tick last sent, until the list shows the version that write made (`entry.done` is older until then). */
  let doneSent: boolean | null = null;
  /** The pin asked for while the fields are open, and the one last sent: the same way as the tick. */
  let favoriteWanted: boolean | null = null;
  let favoriteSent: boolean | null = null;
  /** A write whose outcome is not known (no answer): what it sent; a version that shows exactly that is the fields' own. */
  let maybe: { sentOn: string; values: { title: string; tags: string; text: string } } | null = null;
  /** The way back of the last pause written, offered beside "Saved" (one step per pause, no toast for each). */
  let lastUndo = $state<Op[] | null>(null);
  /** Why the last write failed (the engine's code): a draft of an entry that is gone is not kept. */
  let failedCode = '';
  /** The entry left the page: what its writes meet is told by the page's toast, its notice is gone. */
  let destroyed = false;
  /** The page's toast said the failure or conflict already (no answer came): the notice here is not said again. */
  let told = $state(false);
  /** Why the engine refused the last write (its message), shown with the failure. */
  let reason = $state('');

  const valuesOf = (t: string, g: string, x: string) => ({ title: t.trim(), tags: tagsOfInput(g).join(' '), text: x.trim() });
  const fields = () => valuesOf(title, tags, text);
  const titleMissing = $derived(open && title.trim() === '');
  /**
   * The fields take keys while a write of the page is under way (`canWrite` is false then): their own writes wait their
   * turn. Only a vault shown read only shuts them.
   */
  const editable = $derived(!app.readOnly);
  /** The fields take input: not while the page switches to another vault (it loads again; what is typed would be lost). */
  const typing = $derived(editable && !app.switchingVault);

  /** What of the fields differs from `stored` (an empty title is not sent: the old one stays). */
  function changes(): { patch: { title?: string; tags?: string[]; body?: string }; now: typeof stored } | null {
    const now = fields();
    const patch: { title?: string; tags?: string[]; body?: string } = {};
    if (now.title !== stored.title && now.title !== '') patch.title = now.title;
    if (now.tags !== stored.tags) patch.tags = tagsOfInput(tags);
    if (now.text !== stored.text) patch.body = text;
    return Object.keys(patch).length > 0 ? { patch, now } : null;
  }

  /** Something was typed that is not saved: the fields differ from `stored`, the empty title too. */
  function unsaved(): boolean {
    const now = fields();
    return now.title !== stored.title || now.tags !== stored.tags || now.text !== stored.text;
  }

  /** The fields as the entry is now; a field whose value is the same keeps what it shows (a blank typed at its end). */
  function adopt(): void {
    const theirs = valuesOf(entry.title, entry.tags.join(' '), entry.text);
    const now = fields();
    if (now.title !== theirs.title) title = entry.title;
    if (now.tags !== theirs.tags) tags = entry.tags.join(' ');
    if (now.text !== theirs.text) text = entry.text;
    base = entry.etag;
    stored = theirs;
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void flush(), AUTOSAVE_MS);
    waiting = true;
  }

  function stopTimer(): void {
    clearTimeout(timer);
    timer = undefined;
    waiting = false;
  }

  /** Write what is not saved now (the pause is over, the focus left, the entry closes). */
  function flush(): Promise<void> {
    stopTimer();
    if (!editable || gone || autosave === 'conflict') return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    if (changes() === null && doneWanted === null && favoriteWanted === null) return Promise.resolve();
    // A write that throws (not one the engine refused: `app.write` answers those) ends failed, with what was typed kept
    // in the fields; the chain, a handover and the switch of vault waiting for it go on.
    running = run()
      .catch(() => {
        failedCode = '';
        reason = '';
        told = false;
        autosave = 'failed';
      })
      .finally(() => {
        running = null;
        // A version read while the writes were on their way was not judged then.
        if (open) judge(entry.etag);
      });
    return running;
  }

  /** Title, tags and text of the entry as the list shows it now. */
  const theirsNow = () => valuesOf(entry.title, entry.tags.join(' '), entry.text);
  const same = (a: typeof stored, b: typeof stored) => a.title === b.title && a.tags === b.tags && a.text === b.text;

  async function run(): Promise<void> {
    const id = entry.id;
    // A refusal on a version that only differs from the fields' own by what they do not edit (an attachment made
    // meanwhile, its `updated`) is tried once more on that version.
    let retried = false;
    do {
      again = false;
      const change = changes();
      const done = doneWanted;
      const favorite = favoriteWanted;
      if (change === null && done === null && favorite === null) return;
      autosave = 'saving';
      told = false;
      reason = '';
      failedCode = '';
      // Checked again right before the write, in the same turn: another waiting write may have gone first.
      while (app.saving) await app.whenIdle();
      doneWanted = null;
      favoriteWanted = null;
      if (done !== null) doneSent = done;
      if (favorite !== null) favoriteSent = favorite;
      const sentOn = base;
      const values = change ? { ...change.now, title: change.patch.title ?? stored.title } : stored;
      // An answer says itself beside the fields: a success in the status line (with its Undo), a conflict or a failure
      // in the notice below them. No toast, so nothing is said twice, and no toast of another write is replaced at each
      // pause. What came without an answer, and a failure of an entry that left the page, is told by the page's toast
      // (`told`).
      const result = await app.write([{ op: 'entry_set', id, if_match: sentOn, ...change?.patch, ...(done === null ? {} : { done }), ...(favorite === null ? {} : { favorite }) }], {
        // An entry that left the page says a conflict only when no entry shown again takes it over (`onDestroy`): one
        // that does judges it on the version it shows.
        onAnswer: (r) => !destroyed || r.results.every((x) => x.ok || x.error?.code === 'conflict'),
      });
      const answer = result?.results[0];
      // The write after it read the list again: a version that shows what the fields stand on is no conflict.
      if (answer?.error?.code === 'conflict' && !retried && entry.etag !== sentOn && same(theirsNow(), stored)) {
        retried = true;
        base = entry.etag;
        lastUndo = null;
        doneWanted ??= done;
        favoriteWanted ??= favorite;
        doneSent = null;
        favoriteSent = null;
        again = true;
        continue;
      }
      if (answer?.ok) {
        passed.add(sentOn);
        if (typeof answer.etag_after === 'string') base = answer.etag_after;
        stored = values;
        maybe = null;
        lastUndo = result ? (app.undoOf(result) ?? null) : null;
        autosave = 'saved';
        if (typeof answer.etag_after === 'string') {
          onsaved?.({ on: sentOn, etag: answer.etag_after, title: values.title, tags: values.tags === '' ? [] : values.tags.split(' '), text: values.text });
        }
      } else {
        doneSent = null;
        favoriteSent = null;
        // No answer: it may have been written. The version that shows what was sent is then the fields' own.
        if (result === null && !app.lastWriteUnsent) maybe = { sentOn, values };
        // Without an answer the page's toast said what happened (no answer, refused as a whole, read only).
        // An entry that left the page has no notice of its own: the page's toast says it (and an entry hung in again
        // does not say it twice).
        told = (result === null && !app.lastWriteUnsent) || (destroyed && answer?.error?.code !== 'conflict');
        failedCode = answer?.error?.code ?? '';
        reason = answer?.error?.code === 'conflict' ? '' : (answer?.error?.message ?? '');
        autosave = answer?.error?.code === 'conflict' ? 'conflict' : 'failed';
        return;
      }
    } while (again);
  }

  // The fields take the entry each time it is opened. A new version of it (another device, a tick, Undo) is taken when
  // nothing unsaved is in them; with something typed the fields stay as they are and the conflict is said, nothing is
  // written over it unasked. The version a write of the fields made is theirs already.
  let wasOpen = false;
  $effect(() => {
    const etag = entry.etag;
    const opening = open && !wasOpen;
    const closing = !open && wasOpen;
    wasOpen = open;
    untrack(() => {
      if (closing) void flush();
      if (!open) return;
      // Opened again while its writes are on their way, or with a conflict or a failure said: the fields keep what was
      // typed (the list may not show the last write yet), and the chain goes on.
      if (opening && (running !== null || autosave === 'conflict' || autosave === 'failed')) return;
      // Left the page and shown again while its writes were on their way: what was typed, and the chain goes on where
      // those writes end (their version, a conflict or a failure they met).
      const leaving = opening ? app.checklistLeaving.get(entry.id) : undefined;
      if (leaving) {
        leaving.taken = true;
        title = leaving.title;
        tags = leaving.tags;
        text = leaving.text;
        asking = false;
        autosave = 'saving';
        running = leaving.done
          .then((end) => {
            base = end.base;
            stored = end.stored;
            for (const one of end.passed) passed.add(one);
            maybe = end.maybe;
            told = end.told;
            reason = end.reason;
            autosave = end.autosave;
            // A conflict the entry met while it was not on the page, on a version the list has passed since (a tick
            // made it go to the part "Done"): when the entry shows what the fields stand on, it is none, and the
            // typing goes on on top of that version.
            if (autosave === 'conflict' && entry.etag !== base && same(theirsNow(), stored)) {
              base = entry.etag;
              lastUndo = null;
              told = false;
              autosave = 'idle';
            }
            // Its draft is in these fields already.
            app.checklistDrafts.delete(entry.id);
          })
          // The handover refused (its writes threw): failed, with what was typed in the fields, not left on "Saving".
          .catch(() => {
            told = false;
            reason = '';
            autosave = 'failed';
          })
          .finally(() => {
            running = null;
            if (!open) return;
            judge(entry.etag);
            if (autosave !== 'conflict' && autosave !== 'failed' && unsaved()) schedule();
          });
        return;
      }
      // What could not be saved when the entry left the page comes back with it, the conflict judged anew.
      const draft = opening ? app.checklistDrafts.get(entry.id) : undefined;
      if (draft) {
        app.checklistDrafts.delete(entry.id);
        title = draft.title;
        tags = draft.tags;
        text = draft.text;
        base = draft.base;
        stored = draft.stored;
        autosave = 'idle';
        asking = false;
        judge(etag);
        return;
      }
      if (opening) {
        title = entry.title;
        tags = entry.tags.join(' ');
        text = entry.text;
        base = etag;
        stored = fields();
        autosave = 'idle';
        asking = false;
        return;
      }
      judge(etag);
    });
  });

  /** A version of the open entry that came: taken, or a conflict with what was typed, or the fields' own. */
  function judge(etag: string): void {
    if (running) return;
    // The list shows the last write of the fields: their tick is the entry's now.
    if (etag === base) {
      doneSent = null;
      favoriteSent = null;
    }
    if (etag === base || passed.has(etag) || autosave === 'conflict') return;
    const theirs = valuesOf(entry.title, entry.tags.join(' '), entry.text);
    if (maybe && theirs.title === maybe.values.title && theirs.tags === maybe.values.tags && theirs.text === maybe.values.text) {
      // The write whose answer did not come went through: this version is the fields' own.
      passed.add(maybe.sentOn);
      base = etag;
      stored = maybe.values;
      maybe = null;
      doneSent = null;
      favoriteSent = null;
      autosave = 'saved';
      if (unsaved()) schedule();
      return;
    }
    if (unsaved()) {
      // A version that shows what the fields stand on changed only what they do not edit (an attachment, its
      // `updated`, a tick): what was typed goes on on top of it. The Undo of the last pause names the old version.
      if (same(theirs, stored)) {
        base = etag;
        lastUndo = null;
        return;
      }
      stopTimer();
      told = false;
      autosave = 'conflict';
      return;
    }
    adopt();
    autosave = 'idle';
  }

  // A change of a field: written a moment after the last one.
  $effect(() => {
    const now = fields();
    if (!open || !typing) return;
    untrack(() => {
      if (autosave === 'conflict') return;
      if (now.title !== stored.title || now.tags !== stored.tags || now.text !== stored.text) schedule();
    });
  });

  // What is not saved yet is known to the page: it asks before it is closed or reloaded, and a switch of vault writes it
  // first (`app.saveChecklists`). An empty title is no change that could be saved.
  const pending = $derived(
    waiting || running !== null || autosave === 'conflict' || autosave === 'failed' || changes() !== null,
  );
  $effect(() => {
    const id = entry.id;
    const now = pending;
    untrack(() => {
      if (now) app.checklistPending.add(id);
      else app.checklistPending.delete(id);
    });
  });
  $effect(() => {
    const id = entry.id;
    app.checklistFlush.set(id, flush);
    return () => {
      if (app.checklistFlush.get(id) === flush) app.checklistFlush.delete(id);
    };
  });

  // An entry that leaves the page (another list, a filter) writes what was typed into it. What cannot be written (a
  // conflict, a failure) is kept by the page and comes back when the entry is opened again.
  onDestroy(() => {
    const id = entry.id;
    destroyed = true;
    const keep = (): void => {
      // An entry deleted (here or elsewhere) or made a task keeps no draft: there is nothing to write it to.
      if (!gone && failedCode !== 'not_found' && (autosave === 'conflict' || autosave === 'failed') && unsaved()) {
        app.checklistDrafts.set(id, { title, tags, text, base, stored });
      }
      // Its draft, if any, is what is not saved now; the entry itself is gone from the page, unless it was hung in again
      // meanwhile (then that one says what it holds).
      if (!app.checklistFlush.has(id)) app.checklistPending.delete(id);
    };
    if (autosave === 'conflict') {
      keep();
      return;
    }
    // Shown again before its writes end (a filter hides it and shows it again), the entry takes over from here.
    const typed = { title, tags, text };
    const done = flush().then((): ChecklistHandover => {
      // A conflict met on the way out: said here unless the entry was shown again and opened (that one judges it anew;
      // one shown again but closed does not look at it until it is opened).
      if (autosave === 'conflict' && !told && !leaving.taken) {
        app.say('error', 'write.conflict');
        told = true;
      }
      keep();
      return { base, stored, passed: [...passed], autosave, told, reason, maybe };
    });
    // Read by the continuation above only once the writes ended, after it is set here.
    const leaving: ChecklistLeaving = { ...typed, done };
    app.checklistLeaving.set(id, leaving);
    void done
      .finally(() => {
        if (app.checklistLeaving.get(id) === leaving) app.checklistLeaving.delete(id);
      })
      .catch(() => undefined);
  });

  /** "Undo" beside "Saved": the last pause written is taken back (the fields take the version that makes). */
  async function undoPause(): Promise<void> {
    const ops = lastUndo;
    if (ops === null) return;
    lastUndo = null;
    // The button goes with "Saved": the focus stays in the entry, in its text, not on the page's body.
    textField?.focus();
    if (running) await running;
    stopTimer();
    // The fields go back to where the pause began at once, what was typed since goes with it: the values of the Undo are
    // theirs, and what is typed from now on goes on from them. Should the Undo not go through, the fields come back.
    const before = { title, tags, text, stored };
    const back = ops.find((op) => op.op === 'entry_set' && op.id === entry.id);
    const to = back?.op === 'entry_set' ? back : undefined;
    title = to?.title ?? stored.title;
    tags = to?.tags?.join(' ') ?? stored.tags;
    text = to?.body ?? stored.text;
    stored = fields();
    autosave = 'idle';
    running = (async () => {
      while (app.saving) await app.whenIdle();
      const result = await app.write(ops, { undoable: false, saidAs: () => 'write.undone' });
      const answer = result?.results[0];
      if (answer?.ok) {
        passed.add(base);
        if (typeof answer.etag_after === 'string') base = answer.etag_after;
      } else {
        title = before.title;
        tags = before.tags;
        text = before.text;
        stored = before.stored;
      }
    })().finally(() => {
      running = null;
      if (!open) return;
      judge(entry.etag);
      if (autosave !== 'conflict' && unsaved()) schedule();
    });
    await running;
  }

  /** The conflict: what was typed is written over the version there is now. */
  function keepMine(): void {
    passed.add(base);
    base = entry.etag;
    // Compared with the version there is now: every field that differs from it is written, the title too.
    stored = valuesOf(entry.title, entry.tags.join(' '), entry.text);
    autosave = 'idle';
    void flush();
  }

  /** The conflict: the fields take the version there is now, what was typed goes. */
  function takeTheirs(): void {
    title = entry.title;
    tags = entry.tags.join(' ');
    text = entry.text;
    base = entry.etag;
    stored = fields();
    autosave = 'idle';
  }
  const areas = $derived(app.allAreaNames.toSorted());
  $effect(() => {
    if (area === '' && areas.length > 0) area = areas[0] ?? '';
  });
  // The areas of the other vaults of the hub (none in the web variant), read once when an entry is opened to be written.
  $effect(() => {
    if (open && canWrite) void app.loadPromoteTargets();
  });
  const others = $derived(app.promoteTargets?.vaults ?? []);
  /** The other folders of the web variant the browser wants to be asked for first: a button each asks inside the click. */
  const asks = $derived(others.filter((v) => v.access === 'prompt'));
  const hereLabel = $derived(
    app.vaultList?.vaults.find((v) => v.name === app.vaultList?.active)?.label ??
      app.folderVaultList?.find((v) => v.active)?.name ??
      t('entry.promote.here'),
  );
  /** Ask the browser for another folder (inside the click); a refusal is told. */
  async function allow(v: { name: string; label: string }): Promise<void> {
    if (!(await app.allowPromoteTarget(v.name))) {
      app.toast = { kind: 'error', text: t('entry.promote.allow.denied', { label: v.label }) };
    }
  }

  /** The label of the group of another vault: its name, or why it offers no area. */
  function groupLabel(v: { label: string; areas?: string[]; access?: 'prompt' }): string {
    if (v.areas) return v.label;
    return t(v.access === 'prompt' ? 'entry.promote.ask' : 'entry.promote.unreadable', { label: v.label });
  }
  /**
   * The vault and area of a choice of another vault: its value is `/<n>/<area>` (n: its place among the others). An
   * area of this vault never starts with `/` (an id is `<area>/<slug>`), so its value stays the name alone.
   */
  function across(value: string): { vault: string; area: string } | null {
    if (!value.startsWith('/')) return null;
    const [, n = '', ...rest] = value.split('/');
    const vault = others[Number(n)];
    return vault ? { vault: vault.name, area: rest.join('/') } : null;
  }

  // The pictures below `assets/` of an entry in its folder form, while it is open.
  let images = $state<AssetImages | null>(null);
  $effect(() => {
    const id = open && entry.folder ? entry.id : null;
    if (id === null) {
      images = null;
      return;
    }
    const store = new AssetImages((kind, of, file, held) => app.asset(kind, of, file, held), 'checklist', id, { recheckOnFront: true });
    images = store;
    return () => store.dispose();
  });
  $effect(() => {
    const store = images;
    const etag = entry.etag;
    const assets = entry.assets;
    untrack(() => store?.refresh(etag, assets));
  });
  const imageSource = $derived(images?.source(t('image.missing')));
  const blocks = $derived(open && entry.text !== '' ? parseMarkdown(entry.text, { assets: images !== null }) : []);
  const files = $derived(entry.assets ?? []);

  function toggleDone(): void {
    // Open, the tick goes on the chain of the fields' writes (with what was typed, if anything): a write on `entry.etag`
    // there would meet a version the fields just made.
    if (open && editable && autosave !== 'conflict') {
      // Ticked as it will be once the writes on their way are read: a second click takes the first back.
      const shown = doneSent ?? entry.done !== undefined;
      const wanted = !(doneWanted ?? shown);
      doneWanted = wanted === shown ? null : wanted;
      void flush();
      return;
    }
    void app.write([{ op: 'entry_set', id: entry.id, done: !entry.done, if_match: entry.etag }]);
  }

  /** The star: pinned on top of the list or back among the others; open, on the chain of the fields' writes. */
  function toggleFavorite(): void {
    if (open && editable && autosave !== 'conflict') {
      const shown = favoriteSent ?? entry.favorite === true;
      const wanted = !(favoriteWanted ?? shown);
      favoriteWanted = wanted === shown ? null : wanted;
      void flush();
      return;
    }
    void app.write([{ op: 'entry_set', id: entry.id, favorite: entry.favorite !== true, if_match: entry.etag }]);
  }

  /** Enter in a field: written at once. */
  function submit(event: SubmitEvent): void {
    event.preventDefault();
    void flush();
  }

  /** A picture pasted into the text: an attachment of the entry (the text stays as it is). */
  function pasteText(event: ClipboardEvent): void {
    const image = pastedImage(event.clipboardData);
    // `editable`, not `canWrite`: a pause of typing being written must not drop the picture (the upload does not wait
    // for writes, and the text of the entry, which its version is made of, stays as it is).
    if (image === null || !editable) return;
    event.preventDefault();
    void app.attachFile(entry.id, new File([image], pastedName(image, new Date()), { type: image.type }), kindOfFile(image));
  }

  /** The engine knows what an entry does with the entries below it and the points of its text (`entry_children`). */
  const childish = $derived(app.can('entry_children'));
  const hasChildren = $derived((entry.children ?? 0) > 0);
  /** What becomes of the entries below it when it is made a task. */
  let childrenWay = $state<'take' | 'keep'>('take');

  /** Point `n` (1-based) of the text made an entry nested under this one; what was typed is written first. */
  async function pointOut(n: number): Promise<void> {
    await flush();
    if (autosave === 'conflict' || autosave === 'failed') return;
    await app.write([{ op: 'entry_from_item', id: entry.id, item: n, if_match: base }]);
  }

  /** This entry put back into the text of the one above it as a point; it is gone (Undo makes it again). */
  async function pointIn(): Promise<void> {
    await flush();
    if (autosave === 'conflict' || autosave === 'failed') return;
    gone = true;
    const result = await app.write([{ op: 'entry_to_item', id: entry.id, if_match: base }]);
    if (!result?.results[0]?.ok) gone = false;
  }

  async function promote(): Promise<void> {
    if (area === '') return;
    if (hasChildren && across(area) !== null) {
      app.toast = { kind: 'error', text: t('entry.promote.children_across') };
      return;
    }
    // What was typed goes into the task: written first, the task is made of the version that write left.
    await flush();
    if (autosave === 'conflict' || autosave === 'failed') return;
    const to = across(area);
    if (to === null) {
      gone = true;
      const children = hasChildren && childish ? childrenWay : undefined;
      const result = await app.write([{ op: 'entry_promote', id: entry.id, area, if_match: base, lang: app.lang, children }], {
        undoable: false,
      });
      if (!result?.results[0]?.ok) gone = false;
      return;
    }
    const came = await app.promoteAcross(entry.id, base, to.vault, to.area);
    if (came === null) return;
    if (came instanceof ApiError) {
      const text =
        came.status === 409
          ? t('write.conflict')
          : came.status === 400 || came.status === 422
            ? t('write.invalid', { message: came.message })
            : t('write.failed', { code: came.code });
      app.toast = { kind: 'error', text };
    } else if (came.done) {
      app.toast = { kind: 'ok', text: t('entry.promoted_across', { vault: came.vault, id: came.task, moved: came.moved }) };
    } else {
      const words = { vault: came.vault, id: came.task, step: came.step, message: came.message };
      const key = came.entryGone
        ? 'entry.promote.gone'
        : came.step === 'entry_delete'
          ? 'entry.promote.half'
          : 'entry.promote.partly';
      app.toast = { kind: 'error', text: t(key, words) };
    }
  }

  function remove(): void {
    // Without attachments the engine gives the way back (Undo on the toast); with them it does not: asked first.
    if (files.length > 0 && !asking) {
      asking = true;
      return;
    }
    asking = false;
    void erase();
  }

  /** The delete waits for a write of the fields under way (it goes on the version that one made); what is typed goes. */
  async function erase(): Promise<void> {
    stopTimer();
    gone = true;
    await running;
    const result = await app.write([{ op: 'entry_delete', id: entry.id, if_match: base }], { undoable: files.length === 0 });
    if (!result?.results[0]?.ok) gone = false;
  }
</script>

<li
  class="entry"
  class:done={entry.done !== undefined}
  class:favorite={entry.favorite === true}
  class:selected={selecting && selected}
  class:drop-before={drop === 'before'}
  class:drop-after={drop === 'after'}
  data-entry={entry.id}
  data-entry-depth={depth}
  style:--depth={depth}
  draggable={movable && grabbed ? 'true' : undefined}
  ondragend={() => (grabbed = false)}
>
  <div class="row">
    {#if selecting}
      <input
        type="checkbox"
        class="choose"
        checked={selected}
        data-hint={t('lists.select.hint')}
        aria-label={t('lists.select.entry', { title: markHidden(entry.title) })}
        onclick={(e) => {
          e.preventDefault();
          onselect?.(e.shiftKey);
        }}
        data-entry-select
      />
    {/if}
    {#if movable}
      <button
        type="button"
        class="grip"
        aria-label={t('entry.move', { title: markHidden(entry.title) })}
        data-hint={t('entry.move.hint')}
        aria-expanded={stepping}
        aria-keyshortcuts={onnest ? 'ArrowUp ArrowDown ArrowRight ArrowLeft' : 'ArrowUp ArrowDown'}
        onpointerdown={() => (grabbed = true)}
        onclick={() => (stepping = !stepping)}
        onkeydown={(e) => {
          if (onnest && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
            e.preventDefault();
            onnest(e.key === 'ArrowRight' ? 'in' : 'out');
            return;
          }
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          onstep?.(e.key === 'ArrowUp' ? -1 : 1);
        }}
        data-entry-grip><span aria-hidden="true">⠿</span></button
      >
      {#if stepping}
        <button type="button" class="step" onclick={() => onstep?.(-1)} data-entry-up>{t('entry.move.up')}</button>
        <button type="button" class="step" onclick={() => onstep?.(1)} data-entry-down>{t('entry.move.down')}</button>
        {#if onnest}
          <button type="button" class="step" onclick={() => onnest('in')} data-entry-indent>{t('entry.move.in')}</button>
          {#if depth > 0}
            <button type="button" class="step" onclick={() => onnest('out')} data-entry-outdent>{t('entry.move.out')}</button>
          {/if}
        {/if}
      {/if}
    {/if}
    <input
      type="checkbox"
      checked={entry.done !== undefined}
      disabled={!canWrite}
      aria-label={t('lists.done', { title: markHidden(entry.title) })}
      data-hint={t('lists.done.hint')}
      onchange={toggleDone}
      data-entry-done
    />
    {#if favorable}
      <button
        type="button"
        class="star"
        aria-pressed={entry.favorite === true}
        aria-label={t('entry.favorite', { title: markHidden(entry.title) })}
        data-hint={t('entry.favorite.hint')}
        disabled={!canWrite}
        onclick={toggleFavorite}
        data-entry-favorite><span aria-hidden="true">{entry.favorite === true ? '★' : '☆'}</span></button
      >
    {/if}
    <button
      type="button"
      class="title"
      aria-expanded={open}
      aria-label={t('lists.open_entry', { title: markHidden(entry.title) })}
      onclick={ontoggle}
      data-entry-open>{markHidden(entry.title)}</button
    >
    {#each entry.tags as tag (tag)}<span class="tag" data-entry-tag={tag}>#{markHidden(tag)}</span>{/each}
    {#if hasChildren}<span class="children" data-entry-children>{t('entry.children', { open: entry.children_open ?? 0, n: entry.children ?? 0 })}</span>{/if}
    {#if outside && open}<span class="outside" role="status" data-entry-outside>{t('entry.outside')}</span>{/if}
    {#if files.length > 0}<span class="files" data-entry-files>📎 {t('lists.attachments', { n: files.length })}</span>{/if}
    <span class="day">{dayOf(entry.created)}{entry.done ? ` · ${t('entry.done_on', { day: entry.done })}` : ''}</span>
  </div>
  {#if open}
    <div class="detail" data-entry-detail>
      {#if blocks.length > 0}
        <div class="prose" data-entry-text><Blocks {blocks} headingBase={3} images={imageSource} /></div>
      {/if}
      <form class="edit" onsubmit={submit} onfocusout={(e) => {
          // Only when the focus leaves the form: a step from one field to the next (or to a button of the text) is no pause.
          if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) void flush();
        }}>
        <div class="field">
          <label class="field" data-hint={t('entry.title.hint')}>
            <span>{t('entry.title')}</span>
            <input
              bind:value={title}
              maxlength="300"
              required
              spellcheck="true"
              disabled={!typing}
              aria-invalid={titleMissing ? 'true' : undefined}
              aria-describedby={titleMissing ? `entry-title-error-${entry.id}` : undefined}
              data-entry-title
            />
          </label>
          <FieldError id="entry-title-error-{entry.id}" text={titleMissing ? t('entry.title.empty') : null} />
        </div>
        <label class="field" data-hint={t('entry.tags.hint')}>
          <span>{t('entry.tags')}</span>
          <input bind:value={tags} spellcheck="false" disabled={!typing} data-entry-tags />
        </label>
        <div class="field wide">
          <label for="entry-text-{entry.id}" data-hint={t('entry.text.hint')}>{t('entry.text')}</label>
          <MarkdownToolbar target={textField} labels={mdLabels} disabled={!typing} />
          <textarea
            id="entry-text-{entry.id}"
            bind:this={textField}
            data-hint={t('entry.text.hint')}
            bind:value={text}
            rows="6"
            maxlength="20000"
            spellcheck="true"
            disabled={!typing}
            onpaste={pasteText}
            data-entry-body
          ></textarea>
        </div>
        <p class="actions">
          <button type="button" onclick={ontoggle}>{t('entry.close')}</button>
          {#if editable}
            <span class="autosave" role="status" data-entry-autosave
              >{autosave === 'saving' ? t('entry.autosave.saving') : autosave === 'saved' ? t('entry.autosave.saved') : ''}</span
            >
            {#if autosave === 'saved' && lastUndo !== null}
              <button type="button" disabled={!canWrite} onclick={() => void undoPause()} data-entry-undo>{t('entry.autosave.undo')}</button>
            {/if}
          {/if}
        </p>
        {#if autosave === 'conflict'}
          <p class="actions" role={told ? undefined : 'alert'} data-entry-conflict>
            <span>{t('entry.autosave.conflict')}</span>
            <button type="button" onclick={keepMine} data-entry-keep-mine>{t('entry.autosave.mine')}</button>
            <button type="button" onclick={takeTheirs} data-entry-take-theirs>{t('entry.autosave.theirs')}</button>
          </p>
        {:else if autosave === 'failed'}
          <p class="actions" role={told ? undefined : 'alert'} data-entry-failed>
            <span>{t('entry.autosave.failed')}{reason === '' ? '' : ` (${reason})`}</span>
            <button type="button" onclick={() => void flush()} data-entry-retry>{t('entry.autosave.retry')}</button>
          </p>
        {/if}
      </form>

      <section class="files-of" aria-label={t('entry.files')}>
        <h3>{t('entry.files')}</h3>
        {#if files.length === 0}
          <p class="muted">{t('entry.no_files')}</p>
        {:else}
          <ul>
            {#each files as file (file)}
              <li data-entry-file={file}>
                {#if images && isAssetImage(file)}
                  <AssetImg {images} {file} alt={file} missing={t('image.missing')} size={96} />
                {/if}
                <code translate="no">{markHidden(file)}</code>
              </li>
            {/each}
          </ul>
        {/if}
        {#if editable}<AttachBar {app} id={entry.id} owner="checklist" />{/if}
      </section>

      {#if editable && childish && ((entry.points?.length ?? 0) > 0 || entry.parent !== undefined)}
        <div class="actions" role="group" aria-label={t('entry.points')} data-entry-points>
          {#each entry.points ?? [] as point, i (i)}
            <button type="button" disabled={!canWrite} onclick={() => void pointOut(i + 1)} data-entry-point={i + 1}
              >{t('entry.point.out', { point: markHidden(point) })}</button
            >
          {/each}
          {#if entry.parent !== undefined}
            <button
              type="button"
              disabled={!canWrite || hasChildren || files.length > 0}
              data-hint={t('entry.point.in.hint')}
              onclick={() => void pointIn()}
              data-entry-point-in>{t('entry.point.in')}</button
            >
          {/if}
        </div>
      {/if}

      <!-- Shown while a write is under way too (the buttons wait, disabled): it comes and goes with each pause of typing. -->
      {#if editable}
        <div class="actions" role="group" aria-label={t('entry.promote')}>
          <label class="field" data-hint={t('entry.promote.hint')}>
            <span>{t('entry.promote.area')}</span>
            <select bind:value={area} data-entry-area>
              {#if others.length === 0}
                {#each areas as a (a)}<option value={a}>{a}</option>{/each}
              {:else}
                <optgroup label={hereLabel} data-vault="">
                  {#each areas as a (a)}<option value={a}>{a}</option>{/each}
                </optgroup>
                {#each others as v, n (v.name)}
                  <optgroup
                    label={groupLabel(v)}
                    disabled={!v.areas}
                    data-vault={v.name}
                  >
                    {#each v.areas ?? [] as a (a)}<option value={`/${n}/${a}`}>{a}</option>{/each}
                  </optgroup>
                {/each}
              {/if}
            </select>
          </label>
          {#each asks as v (v.name)}
            <button
              type="button"
              data-hint={t('entry.promote.allow.hint', { label: v.label })}
              onclick={() => void allow(v)}
              data-entry-allow={v.name}>{t('entry.promote.allow', { label: v.label })}</button
            >
          {/each}
          {#if hasChildren && childish}
            <label class="field" data-hint={t('entry.promote.children.hint')}>
              <span>{t('entry.promote.children')}</span>
              <select bind:value={childrenWay} data-entry-children-way>
                <option value="take">{t('entry.promote.children.take')}</option>
                <option value="keep">{t('entry.promote.children.keep')}</option>
              </select>
            </label>
          {/if}
          <button type="button" disabled={!canWrite || area === ''} onclick={() => void promote()} data-entry-promote>{t('entry.promote.go')}</button>
          {#if asking}
            <span role="alert">{t('entry.delete_ask', { title: markHidden(entry.title) })}</span>
            <button type="button" class="bad" disabled={!canWrite} onclick={remove} data-entry-delete-yes>{t('entry.delete_yes')}</button>
            <button type="button" onclick={() => (asking = false)}>{t('entry.delete_no')}</button>
          {:else}
            <button type="button" class="bad" disabled={!canWrite} onclick={remove} data-entry-delete>{t('entry.delete')}</button>
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</li>

<style>
  /* As wide as the list, and wider with a text field dragged wider at its corner: the field stays in its tile. */
  .entry {
    /* a nested entry stands in by its depth in the tree of the list (`entry_nest`) */
    --indent: calc(var(--depth, 0) * 1.5rem);
    margin-inline-start: var(--indent);
    inline-size: fit-content;
    min-inline-size: calc(100% - var(--indent));
    box-sizing: border-box;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
    background: var(--surface);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .title {
    background: none;
    border: none;
    padding: 0;
    color: var(--text);
    font: inherit;
    text-align: start;
    cursor: pointer;
    flex: 1 1 12rem;
    /* A long word (an address) wraps: the tile follows a text field dragged wider, not the length of a title. */
    overflow-wrap: anywhere;
  }
  .done .title {
    text-decoration: line-through;
    color: var(--muted);
  }
  /* A favorite stands on top of the list: a bar at its start says so beside the filled star. */
  .favorite {
    border-inline-start: 3px solid var(--warn);
  }
  .selected {
    background: var(--surface-2);
    border-color: var(--accent);
  }
  .star {
    min-inline-size: 24px;
    min-block-size: 24px;
    padding: 0 0.2rem;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--muted);
    font-size: 1rem;
    line-height: 1;
    cursor: pointer;
  }
  .star[aria-pressed='true'] {
    color: var(--warn);
  }
  .star:hover,
  .star:focus-visible {
    border-color: var(--line);
  }
  @media (pointer: coarse) {
    .star,
    .choose {
      min-inline-size: 44px;
      min-block-size: 44px;
    }
  }
  .tag,
  .files,
  .day {
    font-size: 0.8rem;
    color: var(--muted);
  }
  .children {
    color: var(--muted);
    font-size: 0.8rem;
  }
  .outside {
    font-size: 0.8rem;
    color: var(--warn);
  }
  .tag {
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 0 0.4rem;
  }
  /* The text as it reads takes the width of the tile and adds none of its own: a long line of code or a wide table
     scrolls in itself (as the blocks draw it), only the text field dragged wider makes the tile wider. */
  .prose {
    inline-size: 0;
    min-inline-size: 100%;
  }
  .detail {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .edit {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: end;
  }
  .field {
    display: inline-flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: 0.85rem;
  }
  .grip {
    min-inline-size: 24px;
    min-block-size: 24px;
    padding: 0 0.2rem;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--radius);
    color: var(--muted);
    cursor: grab;
    touch-action: none;
  }
  .grip:hover,
  .grip:focus-visible {
    border-color: var(--line);
  }
  @media (pointer: coarse) {
    .grip {
      min-inline-size: 44px;
      min-block-size: 44px;
    }
  }
  .step {
    min-block-size: 24px;
    padding: 0 0.45rem;
    font-size: 0.85rem;
  }
  @media (pointer: coarse) {
    .step {
      min-block-size: 44px;
    }
  }
  .drop-before {
    box-shadow: inset 0 3px 0 var(--accent);
  }
  .drop-after {
    box-shadow: inset 0 -3px 0 var(--accent);
  }
  .field span,
  .field > label {
    color: var(--muted);
  }
  .wide {
    flex: 1 1 100%;
  }
  .wide textarea {
    width: 100%;
    font-family: var(--mono, monospace);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.4rem;
    margin: 0;
  }
  .autosave {
    color: var(--muted);
    font-size: 0.85rem;
    align-self: center;
  }
  .files-of h3 {
    font-size: 0.9rem;
    margin: 0 0 0.3rem;
  }
  .files-of ul {
    list-style: none;
    margin: 0 0 0.4rem;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .files-of li {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    font-size: 0.8rem;
  }
  .muted {
    color: var(--muted);
    margin: 0 0 0.4rem;
  }
  .bad {
    border-color: var(--bad);
  }
</style>
