<script lang="ts">
  // The tab Lists: quick lists of short entries, several per vault (a folder `_list-<slug>/` each), the one shown chosen
  // in the side bar (SideLists). A line typed and Enter adds an entry at the top (a `#word` becomes a tag, the engine's rule); a picture pasted
  // into the field becomes an entry with that picture. The filter (words, tag, days, state) is the engine's
  // (`tasks.checklist`); the page shows what comes back and exports it (Markdown, CSV, the printer, a PNG where the page
  // can draw one). An entry opens in place (`ChecklistItem`): its text, tags, attachments, the way to a task.
  import { tick, untrack } from 'svelte';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import Info from 'appkit-ui/Info.svelte';
  import { Incomplete, invalidAttrs } from '../lib/incomplete.svelte';
  import type { App } from '../lib/app.svelte';
  import type { ChecklistDocument, Checklists } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { listsSide } from '../lib/listsSide.svelte';
  import { isListsKey, listsText, type ListsKey } from '../lib/listsTexts';
  import {
    addOps,
    bulkOps,
    checklistAll,
    checklistQuery,
    dropOp,
    filtering,
    idsBetween,
    nestOp,
    NO_CHECKLIST_FILTER,
    OPS_PER_REQUEST,
    pastedImage,
    pastedName,
    stepOp,
    type BulkAction,
    type ChecklistFilter,
  } from '../lib/checklistApp';
  import type { Op } from '../lib/api';
  import { checklistCsv, checklistFileName, checklistMarkdown, checklistSheet, type ChecklistWords } from '../lib/checklistExport';
  import { csvSeparatorFor } from '../lib/export';
  import { MARKDOWN_COPIES } from '../lib/copyAs';
  import type { CopyFormat } from 'appkit-ui/copy';
  import { markHidden } from '../lib/text';
  import ChecklistItem from './ChecklistItem.svelte';
  import { tooltip } from 'appkit-ui/tooltip';

  let { app }: { app: App } = $props();
  const t = (key: Key | ListsKey, params: Record<string, string | number> = {}) =>
    isListsKey(key) ? listsText(app.lang, key, params) : translate(app.lang, key, params);

  type ListInfo = Checklists['items'][number];
  let lists = $state<ListInfo[]>([]);
  let phase = $state<'loading' | 'ready' | 'failed'>('loading');
  let doc = $state<ChecklistDocument | null>(null);
  /** Whether the export menu of the list is open: its hint is gone then. */
  let exportOpen = $state(false);
  /** The entries shown: the first page of the filter, and the pages "Show more" read after it. */
  let entries = $state<ChecklistDocument['items']>([]);
  let nextOffset = $state<number | undefined>(undefined);
  /**
   * The filter shows all: the open entries are the list, the done ones a part of their own below it ("Done", folded
   * until it is opened), each read from the engine with its own state and pages.
   */
  let doneEntries = $state<ChecklistDocument['items']>([]);
  let doneNext = $state<number | undefined>(undefined);
  let doneMatching = $state(0);
  let doneOpen = $state(false);
  let filter = $state<ChecklistFilter>({ ...NO_CHECKLIST_FILTER });
  /** The words of the search as they are asked: a pause in typing, not every key, reads the list again. */
  let asked = $state('');
  let openEntry = $state<string | null>(null);
  /**
   * The open entry, once the filter no longer lets it through (a tag deleted, a word of the search typed away while it
   * saves itself): kept in sight at its place, with what its own writes made, until it is closed. `done`: in the part
   * "Done".
   */
  let kept = $state<{ entry: ChecklistDocument['items'][number]; at: number; done: boolean } | null>(null);
  let line = $state('');
  let adding = $state(false);
  let form = $state<'new' | 'rename' | null>(null);
  let formTitle = $state('');
  /** The forms sent without what they need say so at the field; a button is locked only while a write is on its way. */
  const incomplete = new Incomplete<'form' | 'add'>();
  let addBox: HTMLFormElement | undefined = $state();
  let formInput: HTMLInputElement | undefined = $state();
  let note = $state('');
  /** The entry being dragged by its grip, and where it would land now. */
  /** The type of the data of a dragged entry: no text another program or field would take as text. */
  const ENTRY_DRAG = 'application/x-tasks-checklist-entry';
  let dragged = $state<string | null>(null);
  let dropAt = $state<{ id: string; place: 'before' | 'after' } | null>(null);

  const current = $derived(
    app.checklistOpen !== null && lists.some((l) => l.id === app.checklistOpen) ? app.checklistOpen : (lists[0]?.id ?? null),
  );
  const currentList = $derived(lists.find((l) => l.id === current) ?? null);
  const canWrite = $derived(!app.readOnly && !app.locked);
  /** The entries can be put in an order of one's own: the engine keeps it (`entry_order`), and the page may write. */
  const movable = $derived(canWrite && app.can('entry_order'));
  /** The engine pins favorites on top (`entry_favorite`) and moves an entry into another list (`entry_relist`). */
  const favorable = $derived(app.can('entry_favorite'));
  /** The engine nests an entry under another (`entry_nest`): the grip's arrows left and right, two buttons. */
  const nestable = $derived(app.can('entry_nest'));
  const relistable = $derived(app.can('entry_relist'));

  // ── choosing several entries ───────────────────────────────────────────
  /** Entries are chosen for one step on all of them (the bar above the list), and which, in the order shown. */
  let selecting = $state(false);
  let selected = $state<string[]>([]);
  const chosen = $derived(new Set(selected));
  /** The entry clicked last: Shift+click chooses the run from it. */
  let lastChosen: string | null = null;
  /** A delete of chosen entries with attachments asks first (Undo does not bring those back). */
  let bulkAsk = $state<{ n: number; withFiles: number } | null>(null);
  let bulkTo = $state('');
  let bulkBusy = $state(false);
  /** The entries on the page in the order shown: the list, then the part "Done" while it is open. */
  /** The entries of the list and of the part "Done" as drawn: with the open entry kept outside the filter at its place. */
  const keeping = $derived(kept !== null && kept.entry.id === openEntry ? kept : null);
  const withKept = (list: typeof entries, done: boolean) =>
    keeping && keeping.done === done && !list.some((e) => e.id === keeping.entry.id) ? list.toSpliced(Math.min(keeping.at, list.length), 0, keeping.entry) : list;
  const listEntries = $derived(withKept(entries, false));
  const doneListEntries = $derived(withKept(doneEntries, true));
  const shownEntries = $derived(doneOpen ? [...listEntries, ...doneListEntries] : listEntries);
  const otherLists = $derived(lists.filter((l) => l.id !== current));
  const bulkOff = $derived(!canWrite || bulkBusy || chosen.size === 0);

  function pick(id: string, range: boolean): void {
    const on = !chosen.has(id);
    const set = new Set(selected);
    for (const one of range ? idsBetween(shownEntries, lastChosen, id) : [id]) {
      if (on) set.add(one);
      else set.delete(one);
    }
    selected = shownEntries.map((e) => e.id).filter((one) => set.has(one));
    lastChosen = id;
  }

  function endSelecting(): void {
    selecting = false;
    selected = [];
    bulkAsk = null;
    lastChosen = null;
  }

  // An entry that is not shown any more (deleted, moved away, filtered out, its part folded) is not chosen any more.
  $effect(() => {
    const shown = new Set(shownEntries.map((e) => e.id));
    untrack(() => {
      if (selected.some((one) => !shown.has(one))) selected = selected.filter((one) => shown.has(one));
    });
  });
  // The list to move into: the first other list, until one is chosen.
  $effect(() => {
    const ids = otherLists.map((l) => l.id);
    untrack(() => {
      if (!ids.includes(bulkTo)) bulkTo = ids[0] ?? '';
    });
  });

  /** Do `action` to every chosen entry, at most `OPS_PER_REQUEST` per request; one request can be undone in one step. */
  async function bulk(action: BulkAction, confirmed = false): Promise<void> {
    if (bulkOff) return;
    note = '';
    const withFiles = action.kind === 'delete' ? shownEntries.filter((e) => chosen.has(e.id) && (e.assets ?? []).length > 0).length : 0;
    if (withFiles > 0 && !confirmed) {
      bulkAsk = { n: chosen.size, withFiles };
      return;
    }
    bulkAsk = null;
    const requests = bulkOps(shownEntries, chosen, action);
    if (requests.length === 0) {
      note = t('lists.bulk.nothing');
      return;
    }
    const total = requests.reduce((n, ops) => n + ops.length, 0);
    let ok = 0;
    bulkBusy = true;
    try {
      for (const ops of requests) {
        const result = await app.write(ops, { undoable: withFiles === 0 && requests.length === 1 });
        if (!result) break;
        ok += result.results.filter((r) => r.ok).length;
      }
    } finally {
      bulkBusy = false;
    }
    if (ok < total) note = t('lists.bulk.partly', { ok, n: total });
    if (action.kind === 'delete' || action.kind === 'relist') selected = [];
  }

  /**
   * A move sent and not yet seen in the list read again after it: another step waits for that (it would be reckoned on
   * the old order and the old version). `focus`: the grip of the entry gets the focus back once the list is there.
   * `after`: the read of the entries begun last when the write was answered; only a read begun after it has the new
   * order (one begun before, for a change on disk, can come back while the write is read again, with the old order).
   */
  let pendingMove: { id: string; focus: boolean; after: number | null } | null = null;

  /**
   * Send a move the engine judges (a place, `entry_move`, or a level, `entry_set` with `parent`); the list is read again
   * after it (the order and the tree are the engine's).
   */
  async function move(op: Op | null, focus: boolean): Promise<void> {
    if (op === null || (op.op !== 'entry_move' && !(op.op === 'entry_set' && op.parent !== undefined))) return;
    if (pendingMove !== null) {
      app.say('error', 'write.busy');
      return;
    }
    if (app.refusesKeyWrite()) return;
    pendingMove = { id: op.id, focus, after: null };
    // A move the engine refused moved nothing: no place is said, and the next step is not held back. The answer is
    // told before the list is read again (`onAnswer`), so the read after it finds nothing pending.
    const result = await app.write([op], {
      onAnswer: (answer) => {
        if (answer.results.some((r) => !r.ok)) pendingMove = null;
        else if (pendingMove !== null) pendingMove.after = generation;
        return false;
      },
    });
    if (!result) pendingMove = null;
  }

  const sameQuestion = (a: ChecklistFilter, b: ChecklistFilter) =>
    a.q.trim() === b.q.trim() && a.tag === b.tag && a.since === b.since && a.until === b.until && a.state === b.state;

  /** A write of an entry kept outside the filter: it shows the version that write made (title, tags, text). */
  type Saved = { on: string; etag: string; title: string; tags: string[]; text: string };
  /**
   * The last write of the open entry: an entry kept outside the filter after it (the list read again) shows it, laid
   * only over the version that write stood on (a newer one from elsewhere is not covered by an older write).
   */
  let lastSaved: { id: string; saved: Saved } | null = null;
  function withSaved(entry: ChecklistDocument['items'][number]): ChecklistDocument['items'][number] {
    if (lastSaved?.id !== entry.id || lastSaved.saved.on !== entry.etag) return entry;
    const { etag, title, tags, text } = lastSaved.saved;
    return { ...entry, etag, title, tags, text };
  }
  function keepSaved(id: string, saved: Saved): void {
    lastSaved = { id, saved };
    if (kept?.entry.id === id) kept = { ...kept, entry: withSaved(kept.entry) };
  }

  /** The list came again after a move: the place is said (a status message) and the grip has the focus again. */
  async function settleMove(): Promise<void> {
    const moved = pendingMove;
    pendingMove = null;
    if (!moved) return;
    await tick();
    const at = entries.findIndex((e) => e.id === moved.id);
    const entry = entries[at];
    if (!entry) return;
    note = t('lists.moved', { title: markHidden(entry.title), n: at + 1, total: entries.length });
    if (moved.focus) document.querySelector<HTMLElement>(`[data-entry="${CSS.escape(moved.id)}"] [data-entry-grip]`)?.focus();
  }

  /** The entry row under a drag event, and whether the drop lands before or after it (the upper or lower half). */
  function dropPlace(event: DragEvent): { id: string; place: 'before' | 'after' } | null {
    const row = (event.target as Element | null)?.closest<HTMLElement>('[data-entry]');
    const id = row?.dataset.entry;
    if (!row || !id || id === dragged) return null;
    const box = row.getBoundingClientRect();
    return { id, place: event.clientY < box.top + box.height / 2 ? 'before' : 'after' };
  }

  // The lists, read again when a write, a new snapshot or a change on disk of a list came.
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.outsideTick;
    const abort = new AbortController();
    app.env.hub
      .checklists(abort.signal)
      .then((answer) => {
        if (abort.signal.aborted) return;
        lists = answer.items;
        phase = 'ready';
      })
      .catch(() => {
        if (!abort.signal.aborted) phase = 'failed';
      });
    return () => abort.abort();
  });

  // The words of the search are asked a moment after the last key.
  $effect(() => {
    const words = filter.q;
    const timer = setTimeout(() => (asked = words), 250);
    return () => clearTimeout(timer);
  });

  // The entries of the list shown through the filter, read again after a write or a change on disk. The words of the
  // search are read as `asked` only (a pause in typing), never as `filter.q`: each key would read the list again.
  let generation = 0;
  /** The pages of "Done" read after the first to find an entry just ticked, at most. */
  const SEEK_PAGES = 4;
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.outsideTick;
    const id = current;
    const { tag, since, until, state } = filter;
    // All: the open ones are the list, the done ones their part below it (two questions, each with its own pages).
    const split = state === 'all';
    const query: ChecklistFilter = { q: asked, tag, since, until, state: split ? 'open' : state };
    const mine = ++generation;
    loadingMore = false;
    if (id === null) {
      doc = null;
      entries = [];
      nextOffset = undefined;
      doneEntries = [];
      doneNext = undefined;
      doneMatching = 0;
      return;
    }
    const abort = new AbortController();
    const hub = app.env.hub;
    Promise.all([
      hub.checklist(checklistQuery(id, query), abort.signal),
      split ? hub.checklist(checklistQuery(id, { ...query, state: 'done' }), abort.signal) : Promise.resolve(null),
    ])
      .then(async ([answer, done]) => {
        if (abort.signal.aborted || mine !== generation) return;
        // The two questions are not one answer: an entry ticked or opened again between them is in both. The list has
        // it, as its own question says: it is taken out of the part "Done" and out of the part's count.
        const inList = new Set(answer.items.map((e) => e.id));
        let doneItems = (done?.items ?? []).filter((e) => !inList.has(e.id));
        let doneNow = done?.next_offset;
        let twice = (done?.items.length ?? 0) - doneItems.length;
        const wasInList = new Set(entries.map((e) => e.id));
        // The open entry or a chosen one left the list of the same question, and the list lost no entry (ticked, here or
        // elsewhere): when its place in "Done" is behind the first page, the next pages are read until it is there, so
        // it stays in sight. Only when fewer open ones match than before: a page of the list read by "Show more" is not
        // in the answer, its entries did not leave.
        const left = [...wasInList].filter((e) => (e === openEntry || chosen.has(e)) && !inList.has(e));
        const ticked =
          done !== null &&
          doc !== null &&
          doc.list.id === answer.list.id &&
          answer.total >= doc.total &&
          answer.matching < doc.matching &&
          shownSplit &&
          shownQuery !== null &&
          sameQuestion(shownQuery, query);
        const missing = () => left.some((e) => !doneItems.some((d) => d.id === e));
        try {
          // A few pages at most in one go: a list with many done entries is not read whole for it (its button reads on).
          for (let page = 0; ticked && doneNow !== undefined && missing() && page < SEEK_PAGES; page += 1) {
            const next = await hub.checklist(checklistQuery(id, { ...query, state: 'done' }, { offset: doneNow }), abort.signal);
            if (abort.signal.aborted || mine !== generation) return;
            const seen = new Set(doneItems.map((e) => e.id));
            const fresh = next.items.filter((e) => !seen.has(e.id));
            doneItems = [...doneItems, ...fresh.filter((e) => !inList.has(e.id))];
            twice += fresh.filter((e) => inList.has(e.id)).length;
            doneNow = next.next_offset;
          }
        } catch {
          if (abort.signal.aborted || mine !== generation) return;
          // The pages after the first could not be read: the part shows what came, its button reads on.
        }
        // The open entry or a chosen one went from the list into the part "Done" (ticked, here or elsewhere): the part
        // opens, so the entry stays in sight (open, and what is being typed into it goes on being saved there) and stays
        // chosen for the next step on the chosen ones. Only on that move: a part folded by hand stays folded.
        const came = doneItems.some((e) => wasInList.has(e.id) && (e.id === openEntry || chosen.has(e.id)));
        // The open entry the filter no longer lets through stays in sight, at its place, until it is closed: only when
        // the same question was read again (a filter changed by hand hides it, as it says) and the list lost no entry
        // (one deleted or moved away, here or elsewhere, goes). Counted, not by id: when one is added elsewhere as the open
        // one goes, it stays in sight until it is closed (its next write is refused and says so).
        const stays = openEntry !== null && (inList.has(openEntry) || doneItems.some((e) => e.id === openEntry));
        const again =
          doc !== null &&
          doc.list.id === answer.list.id &&
          answer.total >= doc.total &&
          shownQuery !== null &&
          shownSplit === split &&
          sameQuestion(shownQuery, query);
        if (openEntry === null || stays || !again) kept = null;
        else if (keeping === null) {
          const inListAt = listEntries.findIndex((e) => e.id === openEntry);
          const inDone = doneListEntries.findIndex((e) => e.id === openEntry);
          const at = inListAt >= 0 ? inListAt : inDone;
          const was = inListAt >= 0 ? listEntries[inListAt] : doneListEntries[inDone];
          kept = was ? { entry: withSaved(was), at, done: inListAt < 0 } : null;
        }
        doc = answer;
        entries = answer.items;
        nextOffset = answer.next_offset;
        doneEntries = doneItems;
        doneNext = doneNow;
        doneMatching = Math.max(0, (done?.matching ?? 0) - twice);
        if (came) doneOpen = true;
        shownQuery = query;
        shownSplit = split;
        if (pendingMove !== null && pendingMove.after !== null && mine > pendingMove.after) void settleMove();
      })
      .catch(() => {
        if (!abort.signal.aborted) {
          doc = null;
          entries = [];
          doneEntries = [];
          doneMatching = 0;
        }
      });
    return () => abort.abort();
  });

  // The menu's "New list" opens the form here.
  $effect(() => {
    if (!app.checklistAsk) return;
    untrack(() => {
      app.checklistAsk = false;
      openForm('new');
    });
  });

  /** The query the entries shown were read with: "Show more" reads the next page of that one, not of the filter now. */
  let shownQuery = $state<ChecklistFilter | null>(null);
  /** The entries shown were read as the open ones of "all", with the done ones in their part below. */
  let shownSplit = $state(false);
  /** The entries shown were narrowed by words, a tag or days (the state aside). */
  const narrowed = $derived(shownQuery !== null && filtering({ ...shownQuery, state: 'all' }));
  let loadingMore = $state(false);

  /** The next page of what is shown. An answer that comes after the list or the filter changed is dropped. */
  async function more(): Promise<void> {
    if (current === null || nextOffset === undefined || shownQuery === null || loadingMore) return;
    const mine = generation;
    const id = current;
    loadingMore = true;
    try {
      const answer = await app.env.hub.checklist(checklistQuery(id, shownQuery, { offset: nextOffset }));
      if (mine !== generation) return;
      const seen = new Set(entries.map((e) => e.id));
      entries = [...entries, ...answer.items.filter((e) => !seen.has(e.id))];
      nextOffset = answer.next_offset;
    } catch {
      if (mine === generation) note = t('lists.failed');
    } finally {
      if (mine === generation) loadingMore = false;
    }
  }

  /** The next page of the part "Done", read with the same query as the list. */
  async function moreDone(): Promise<void> {
    if (current === null || doneNext === undefined || shownQuery === null || !shownSplit || loadingMore) return;
    const mine = generation;
    const id = current;
    loadingMore = true;
    try {
      const answer = await app.env.hub.checklist(checklistQuery(id, { ...shownQuery, state: 'done' }, { offset: doneNext }));
      if (mine !== generation) return;
      const seen = new Set(doneEntries.map((e) => e.id));
      const fresh = answer.items.filter((e) => !seen.has(e.id));
      // One that is in the list as well (opened again since the list was read) stays there only.
      const open = new Set(entries.map((e) => e.id));
      doneEntries = [...doneEntries, ...fresh.filter((e) => !open.has(e.id))];
      doneMatching = Math.max(0, doneMatching - fresh.filter((e) => open.has(e.id)).length);
      doneNext = answer.next_offset;
    } catch {
      if (mine === generation) note = t('lists.failed');
    } finally {
      if (mine === generation) loadingMore = false;
    }
  }

  // The side bar shows the lists and which one is open; a press there chooses.
  const side = untrack(() => listsSide(app));
  $effect(() => {
    side.items = phase === 'ready' ? lists : null;
    side.shown = current;
  });
  $effect(() => {
    side.choose = choose;
    return () => (side.choose = null);
  });

  function choose(id: string): void {
    app.checklistOpen = id;
    openEntry = null;
    filter = { ...NO_CHECKLIST_FILTER };
    selected = [];
    lastChosen = null;
    bulkAsk = null;
  }

  function openForm(kind: 'new' | 'rename'): void {
    form = kind;
    incomplete.reset('form');
    formTitle = kind === 'rename' ? (currentList?.title ?? '') : '';
    queueMicrotask(() => formInput?.focus());
  }

  async function submitForm(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    const title = formTitle.trim();
    if (form === null) return;
    if (title === '') return void incomplete.show(event.currentTarget as HTMLFormElement, 'form');
    incomplete.reset('form');
    if (form === 'rename' && current !== null) {
      await app.write([{ op: 'checklist_set', id: current, title }]);
    } else {
      const result = await app.write([{ op: 'checklist_new', title }]);
      const made = result?.results[0];
      if (made?.ok && made.id) app.checklistOpen = made.id;
    }
    form = null;
  }

  /** The entries of the list shown that are ticked, when "Delete the done ones" asked about attachments first. */
  let clearing = $state<{ ids: string[]; withFiles: number } | null>(null);

  /**
   * Delete every ticked entry of the list shown, all pages of them, in one step. When one of them has attachments the
   * view asks first: those cannot be brought back with Undo (the others can).
   */
  async function clearDone(confirmed = false): Promise<void> {
    if (current === null || !canWrite) return;
    note = '';
    let ids: string[];
    let withFiles: number;
    if (confirmed && clearing) {
      ({ ids, withFiles } = clearing);
    } else {
      try {
        const { items } = await checklistAll(app, current, { ...NO_CHECKLIST_FILTER, state: 'done' });
        ids = items.map((e) => e.id);
        withFiles = items.filter((e) => (e.assets ?? []).length > 0).length;
        if (ids.length === 0) return;
        if (withFiles > 0) {
          clearing = { ids, withFiles };
          return;
        }
      } catch {
        note = t('lists.failed');
        return;
      }
    }
    clearing = null;
    for (let at = 0; at < ids.length; at += OPS_PER_REQUEST) {
      const ops = ids.slice(at, at + OPS_PER_REQUEST).map((id) => ({ op: 'entry_delete' as const, id }));
      const result = await app.write(ops, { undoable: withFiles === 0 && ids.length <= OPS_PER_REQUEST });
      if (!result) return;
    }
  }

  async function deleteList(): Promise<void> {
    if (current === null || (currentList?.total ?? 0) > 0) return;
    const result = await app.write([{ op: 'checklist_delete', id: current }]);
    if (result?.results[0]?.ok) app.checklistOpen = null;
  }

  /** Add the typed line; with `picture`, the new entry gets it attached. A vault without a list gets its first one. */
  async function add(title: string, picture: File | null = null): Promise<void> {
    if (adding) return;
    if (title.trim() === '') return void incomplete.show(addBox, 'add');
    incomplete.reset('add');
    adding = true;
    try {
      const { ops, list } = addOps(current, title, t('lists.first'), app.lang);
      const result = await app.write(ops);
      const made = result?.results.at(-1);
      if (!made?.ok || !made.id) return;
      line = '';
      app.checklistOpen = list;
      if (picture) await app.attachFile(made.id, picture, 'image');
    } finally {
      adding = false;
    }
  }

  function submitLine(event: SubmitEvent): void {
    event.preventDefault();
    void add(line);
  }

  /** A picture pasted into the field: an entry with that picture (the line typed so far is its title). */
  function pasteLine(event: ClipboardEvent): void {
    const image = pastedImage(event.clipboardData);
    if (image === null || !canWrite) return;
    event.preventDefault();
    const at = new Date();
    const title = line.trim() !== '' ? line : t('lists.pasted', { time: at.toLocaleString(app.lang) });
    void add(title, new File([image], pastedName(image, at), { type: image.type }));
  }

  // ── export ─────────────────────────────────────────────────────────────
  function words(): ChecklistWords {
    const parts = [
      asked.trim() !== '' ? `"${asked.trim()}"` : '',
      filter.tag !== '' ? `#${filter.tag}` : '',
      filter.since !== '' || filter.until !== '' ? `${filter.since || '…'} – ${filter.until || '…'}` : '',
      filter.state !== 'all' ? t(`lists.state.${filter.state}`) : '',
    ].filter((p) => p !== '');
    return {
      title: t('lists.col.title'),
      made: t('lists.col.made'),
      done: t('lists.col.done'),
      tags: t('lists.col.tags'),
      text: t('lists.col.text'),
      filter: parts.length > 0 ? t('lists.sheet.filter', { filter: parts.join(', ') }) : '',
    };
  }

  /**
   * The entries the filter shows, saved as a file, printed, as a picture, or onto the clipboard (`how` 'copy': the
   * Markdown in `as`, as the other exports copy it, `lib/copyAs.ts`; CSV as it is).
   */
  async function exportAs(kind: 'markdown' | 'csv' | 'print' | 'png', how: 'save' | 'copy' = 'save', as: CopyFormat = 'raw'): Promise<void> {
    if (current === null || currentList === null) return;
    note = '';
    try {
      const { items } = await checklistAll(app, current, { ...filter, q: asked });
      if (items.length === 0) {
        note = t('lists.export.empty');
        return;
      }
      const w = words();
      const day = app.today;
      if (kind === 'markdown' || kind === 'csv') {
        const text =
          kind === 'markdown'
            ? checklistMarkdown(currentList.title, items, w)
            : checklistCsv(items, w, csvSeparatorFor(app.env.preferredLanguages[0]));
        if (how === 'copy') {
          const result = await app.clip(text, kind === 'markdown' ? as : 'raw');
          note =
            result === 'copied'
              ? t('lists.export.copied', { n: items.length })
              : result === 'text'
                ? t('lists.export.copied_text', { n: items.length })
                : t('lists.export.copy_failed');
          return;
        }
        const saved = app.env.out.save(
          checklistFileName(current, day, kind === 'markdown' ? 'md' : 'csv'),
          text,
          kind === 'markdown' ? 'text/markdown;charset=utf-8' : 'text/csv;charset=utf-8',
        );
        note = saved ? t('lists.export.done', { n: items.length }) : t('lists.export.failed');
        return;
      }
      const sheet = checklistSheet(currentList.title, items, w);
      if (kind === 'print') {
        if (!app.env.out.print(sheet)) note = t('lists.export.failed');
        return;
      }
      const result = await app.env.out.png?.(sheet, checklistFileName(current, day, 'png'));
      note =
        result === 'saved'
          ? t('lists.export.done', { n: items.length })
          : result === 'too_long'
            ? t('lists.export.too_long')
            : t('lists.export.failed');
    } catch {
      note = t('lists.export.failed');
    }
  }
</script>

<section class="lists" aria-label={t('nav.lists')} data-lists>
  <header class="head">
    <h2>{t('lists.title')}</h2>
    <Info hint={t('lists.intro')} label={t('hint.about', { what: t('nav.lists') })} />
    <!-- Chosen in the side bar, which may be folded away: the list shown is named here. -->
    {#if currentList}<h3 data-lists-shown={currentList.id}>{t('lists.option', { title: markHidden(currentList.title), open: currentList.open })}</h3>{/if}
    <span class="tools">
      {#if currentList}
        <button type="button" data-lists-rename data-hint={t('lists.rename.hint')} disabled={!canWrite} onclick={() => openForm('rename')}
          >{t('lists.rename')}</button
        >
        <button
          type="button"
          aria-pressed={selecting}
          data-hint={t('lists.select.hint')}
          disabled={!canWrite && !selecting}
          onclick={() => (selecting ? endSelecting() : (selecting = true))}
          data-lists-select>{t(selecting ? 'lists.select.end' : 'lists.select')}</button
        >
        <button
          type="button"
          data-lists-clear-done
          data-hint={t('lists.clear_done.hint')}
          disabled={!canWrite || currentList.total - currentList.open === 0}
          onclick={() => void clearDone()}>{t('lists.clear_done')}</button
        >
        <button
          type="button"
          data-lists-delete
          data-hint={t('lists.delete.hint')}
          disabled={!canWrite || currentList.total > 0}
          onclick={() => void deleteList()}>{t('lists.delete')}</button
        >
        <details class="export" data-lists-export bind:open={exportOpen} ontoggle={(e) => e.currentTarget.open && void app.preloadCopy().catch(() => undefined)}>
          <!-- No hint while it is open: it would lie over the entries and catch their clicks (ChoiceMenu.svelte). -->
          <summary use:tooltip={exportOpen ? '' : t('lists.export.hint')}>{t('lists.export')}</summary>
          <div class="menu" role="group" aria-label={t('lists.export')}>
            <button type="button" data-export="markdown" onclick={() => void exportAs('markdown')}>{t('lists.export.markdown')}</button>
            <button type="button" data-export="csv" onclick={() => void exportAs('csv')}>{t('lists.export.csv')}</button>
            {#each MARKDOWN_COPIES as copy (copy.as)}
              <button type="button" data-export="copy-{copy.as}" onclick={() => void exportAs('markdown', 'copy', copy.as)}
                >{t('export.copy', { format: t(copy.format) })}</button
              >
            {/each}
            <button type="button" data-export="copy-csv" onclick={() => void exportAs('csv', 'copy')}>{t('export.copy', { format: 'CSV' })}</button>
            <button type="button" data-export="print" onclick={() => void exportAs('print')}>{t('lists.export.print')}</button>
            {#if app.canPng}
              <button type="button" data-export="png" onclick={() => void exportAs('png')}>{t('lists.export.png')}</button>
            {/if}
          </div>
        </details>
      {/if}
    </span>
  </header>

  {#if form}
    <form class="listform" onsubmit={(e) => void submitForm(e)} data-lists-form={form} novalidate>
      <label class="field" data-hint={t('lists.name.hint')}>
        <span>{t(form === 'new' ? 'lists.new.name' : 'lists.rename.name')}</span>
        <input bind:this={formInput} bind:value={formTitle} maxlength="300" required spellcheck="true" {...invalidAttrs(incomplete.missing('form', formTitle), 'lists-form-error')} />
      </label>
      <FieldError id="lists-form-error" text={incomplete.missing('form', formTitle) ? t('form.name_required') : null} />
      <!-- Locked while the engine cannot be written to (`canWrite`); an empty name is said at the field instead. -->
      <button type="submit" disabled={!canWrite}>{t(form === 'new' ? 'lists.new.make' : 'lists.rename.save')}</button>
      <button type="button" onclick={() => (form = null)}>{t('lists.new.cancel')}</button>
    </form>
  {/if}

  {#if clearing}
    <p class="ask" role="alert" data-lists-clear-ask>
      {t('lists.clear_done.ask', { n: clearing.ids.length, m: clearing.withFiles })}
      <button type="button" class="bad" onclick={() => void clearDone(true)} data-lists-clear-yes>{t('lists.clear_done.yes')}</button>
      <button type="button" onclick={() => (clearing = null)}>{t('lists.clear_done.no')}</button>
    </p>
  {/if}
  {#if note !== ''}<p class="note" role="status" data-lists-note>{note}</p>{/if}

  {#if phase === 'loading'}
    <p class="none" role="status">{t('lists.loading')}</p>
  {:else if phase === 'failed'}
    <p class="none" role="alert">{t('lists.failed')}</p>
  {:else}
    <!-- A form: Enter in the field sends it, also with an input method (the browser holds the Enter that ends a
         composition back from the form). -->
    <form class="add" onsubmit={submitLine} data-lists-add bind:this={addBox} novalidate>
      <label class="field grow" data-hint={t('lists.add.hint')}>
        <span>{t('lists.add')}</span>
        <input
          bind:value={line}
          maxlength="300"
          spellcheck="true"
          autocomplete="off"
          disabled={!canWrite}
          onpaste={pasteLine}
          data-lists-line
          {...invalidAttrs(incomplete.missing('add', line), 'lists-add-error')}
        />
      </label>
      <FieldError id="lists-add-error" text={incomplete.missing('add', line) ? t('form.line_required') : null} />
      <!-- Locked while the line is on its way (`adding`) or the vault cannot be written to; an empty line is said at the field. -->
      <button type="submit" disabled={!canWrite || adding}>{t('lists.add.button')}</button>
    </form>

    {#if lists.length === 0}
      <p class="none" data-lists-none>{t('lists.none', { title: t('lists.first') })}</p>
    {:else}
      <div class="bar" role="group" aria-label={t('lists.filters')}>
        <label class="field" data-hint={t('lists.search.hint')}>
          <span>{t('lists.search')}</span>
          <input type="search" spellcheck="false" bind:value={filter.q} data-lists-search />
        </label>
        <label class="field" data-hint={t('lists.tag.hint')}>
          <span>{t('lists.tag')}</span>
          <select bind:value={filter.tag} data-lists-tag>
            <option value="">{t('lists.tag.all')}</option>
            {#each doc?.tags ?? [] as tg (tg.tag)}<option value={tg.tag}>{t('lists.tag.option', { tag: markHidden(tg.tag), n: tg.count })}</option>{/each}
          </select>
        </label>
        <label class="field" data-hint={t('lists.since.hint')}>
          <span>{t('lists.since')}</span>
          <input type="date" bind:value={filter.since} data-lists-since />
        </label>
        <label class="field" data-hint={t('lists.until.hint')}>
          <span>{t('lists.until')}</span>
          <input type="date" bind:value={filter.until} data-lists-until />
        </label>
        <label class="field" data-hint={t('lists.state.hint')}>
          <span>{t('lists.state')}</span>
          <select bind:value={filter.state} data-lists-state>
            <option value="all">{t('lists.state.all')}</option>
            <option value="open">{t('lists.state.open')}</option>
            <option value="done">{t('lists.state.done')}</option>
          </select>
        </label>
        {#if filtering(filter)}
          <button type="button" onclick={() => (filter = { ...NO_CHECKLIST_FILTER })} data-lists-reset>{t('lists.reset')}</button>
        {/if}
      </div>

      {#if doc}
        <p class="note" data-lists-count>{t('lists.count', { n: doc.matching + doneMatching, total: doc.total })}</p>
        <!-- The bar only when there is something to choose: an entry of the list, or of the part "Done" while it is open. -->
        {#if selecting && shownEntries.length > 0}
          <div class="bulk" role="group" aria-label={t('lists.select.bar')} data-lists-bulk>
            <span role="status" data-lists-selected>{t('lists.select.count', { n: chosen.size })}</span>
            <button type="button" onclick={() => (selected = shownEntries.map((e) => e.id))} data-bulk-all>{t('lists.select.all')}</button>
            <button type="button" disabled={chosen.size === 0} onclick={() => (selected = [])} data-bulk-none>{t('lists.select.none')}</button>
            <button type="button" class="bad" disabled={bulkOff} onclick={() => void bulk({ kind: 'delete' })} data-bulk="delete"
              >{t('lists.bulk.delete')}</button
            >
            <button type="button" disabled={bulkOff} onclick={() => void bulk({ kind: 'done', done: true })} data-bulk="done">{t('lists.bulk.done')}</button>
            <button type="button" disabled={bulkOff} onclick={() => void bulk({ kind: 'done', done: false })} data-bulk="open">{t('lists.bulk.open')}</button>
            {#if favorable}
              <button type="button" disabled={bulkOff} onclick={() => void bulk({ kind: 'favorite', favorite: true })} data-bulk="pin"
                >{t('lists.bulk.pin')}</button
              >
              <button type="button" disabled={bulkOff} onclick={() => void bulk({ kind: 'favorite', favorite: false })} data-bulk="unpin"
                >{t('lists.bulk.unpin')}</button
              >
            {/if}
            {#if relistable && otherLists.length > 0}
              <label class="field">
                <span>{t('lists.bulk.to')}</span>
                <select bind:value={bulkTo} data-hint={t('lists.bulk.to.hint')} data-bulk-to>
                  {#each otherLists as l (l.id)}<option value={l.id}>{markHidden(l.title)}</option>{/each}
                </select>
              </label>
              <!-- Locked while nothing is chosen or a write is on its way (`bulkOff`), and with no target: the target is the
                   first other list until one is chosen (the effect above), so the select has no empty choice and there is no
                   incomplete form to say at a field. -->
              <button type="button" disabled={bulkOff || bulkTo === ''} onclick={() => void bulk({ kind: 'relist', list: bulkTo })} data-bulk="relist"
                >{t('lists.bulk.move')}</button
              >
            {/if}
          </div>
          {#if bulkAsk}
            <p class="ask" role="alert" data-bulk-ask>
              {t('lists.bulk.ask', { n: bulkAsk.n, m: bulkAsk.withFiles })}
              <button type="button" class="bad" onclick={() => void bulk({ kind: 'delete' }, true)} data-bulk-yes>{t('lists.bulk.yes')}</button>
              <button type="button" onclick={() => (bulkAsk = null)}>{t('lists.bulk.no')}</button>
            </p>
          {/if}
        {/if}
        {#if listEntries.length === 0 && doneMatching === 0 && doneListEntries.length === 0}
          <p class="none" data-lists-empty>{t(doc.total === 0 ? 'lists.empty' : 'lists.empty_filtered')}</p>
        {:else}
          {#if listEntries.length === 0}
            <!-- No open entry: all are done, or (with words, a tag or days) none of the open ones matches. -->
            <p class="none" data-lists-all-done>{t(narrowed ? 'lists.empty_filtered' : 'lists.all_done')}</p>
          {:else}
          <ul
            class="entries"
            ondragstart={(event) => {
              // Only the row itself, made draggable while its grip is held: a picture, a link or a selected text of
              // an open entry is dragged as the browser drags it, not as a move of the entry.
              const row = event.target as HTMLElement | null;
              const id = row?.matches?.('li[data-entry][draggable="true"]') ? row.dataset.entry : undefined;
              if (!movable || !id) return;
              dragged = id;
              event.dataTransfer?.setData(ENTRY_DRAG, id);
              if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
            }}
            ondragleave={(event) => {
              // Out of the list: no line where nothing would land.
              if (dragged !== null && !(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node | null)) dropAt = null;
            }}
            ondragover={(event) => {
              if (dragged === null) return;
              event.preventDefault();
              dropAt = dropPlace(event);
            }}
            ondrop={(event) => {
              if (dragged === null) return;
              event.preventDefault();
              const at = dropPlace(event);
              if (at) void move(dropOp(entries, dragged, at.id, at.place), false);
              dragged = null;
              dropAt = null;
            }}
            ondragend={() => {
              dragged = null;
              dropAt = null;
            }}
          >
            {#each listEntries as e (e.id)}
              {@const outside = keeping?.entry.id === e.id}
              <ChecklistItem
                {app}
                entry={e}
                open={openEntry === e.id}
                {canWrite}
                ontoggle={() => (openEntry = openEntry === e.id ? null : e.id)}
                movable={movable && !outside}
                {outside}
                onsaved={(saved) => keepSaved(e.id, saved)}
                onstep={(delta) => void move(stepOp(entries, e.id, delta), true)}
                onnest={nestable ? (way) => void move(nestOp(entries, e.id, way), true) : undefined}
                depth={e.depth ?? 0}
                drop={dropAt?.id === e.id ? dropAt.place : null}
                {selecting}
                selected={chosen.has(e.id)}
                onselect={(range) => pick(e.id, range)}
                {favorable}
              />
            {/each}
          </ul>
          {#if nextOffset !== undefined}
            <button type="button" disabled={loadingMore} onclick={() => void more()} data-lists-more>{t('lists.more')}</button>
          {/if}
          {/if}
          {#if shownSplit && (doneMatching > 0 || doneListEntries.length > 0)}
            <!-- The done entries, gathered below the list: folded until opened, their entries drawn only when open. -->
            <details class="done-part" bind:open={doneOpen} data-lists-done>
              <summary data-lists-done-toggle>{t('lists.done_part', { n: doneMatching })}</summary>
              {#if doneOpen}
                <ul class="entries" aria-label={t('lists.done_part.list')}>
                  {#each doneListEntries as e (e.id)}
                    <ChecklistItem
                      {app}
                      entry={e}
                      open={openEntry === e.id}
                      {canWrite}
                      ontoggle={() => (openEntry = openEntry === e.id ? null : e.id)}
                      outside={keeping?.entry.id === e.id}
                      onsaved={(saved) => keepSaved(e.id, saved)}
                      {selecting}
                      selected={chosen.has(e.id)}
                      onselect={(range) => pick(e.id, range)}
                      {favorable}
                    />
                  {/each}
                </ul>
                {#if doneNext !== undefined}
                  <button type="button" disabled={loadingMore} onclick={() => void moreDone()} data-lists-done-more>{t('lists.more')}</button>
                {/if}
              {/if}
            </details>
          {/if}
        {/if}
      {/if}
    {/if}
  {/if}
</section>

<style>
  .lists {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    padding: 0.5rem 0.75rem;
    max-width: 64rem;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.5rem;
  }
  .head h2 {
    margin: 0;
    font-size: 1.1rem;
  }
  .head h3 {
    margin: 0;
    font-size: 1rem;
    font-weight: 400;
    overflow-wrap: anywhere;
  }
  .tools {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin-inline-start: auto;
  }
  .field {
    display: inline-flex;
    flex-direction: column;
    gap: 0.15rem;
    font-size: 0.85rem;
  }
  .field span {
    color: var(--muted);
  }
  .grow {
    flex: 1 1 18rem;
  }
  .grow input {
    width: 100%;
  }
  .add,
  .listform,
  .bar,
  .bulk {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.5rem;
  }
  button {
    cursor: pointer;
    padding: 0.2rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
  }
  button:disabled {
    cursor: default;
    color: var(--muted);
  }
  .export {
    position: relative;
  }
  .export summary {
    cursor: pointer;
    padding: 0.2rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    list-style: none;
  }
  .export .menu {
    position: absolute;
    inset-inline-end: 0;
    z-index: 5;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    padding: 0.3rem;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    min-width: 12rem;
  }
  .entries {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .done-part {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    border-block-start: 1px solid var(--border);
    padding-block-start: 0.4rem;
  }
  .done-part summary {
    cursor: pointer;
    color: var(--muted);
    min-block-size: 24px;
    inline-size: fit-content;
  }
  .ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    margin: 0;
  }
  .bad {
    border-color: var(--bad);
  }
  .note,
  .none {
    margin: 0;
    color: var(--muted);
    font-size: 0.9rem;
  }
</style>
