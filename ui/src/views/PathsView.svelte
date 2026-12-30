<script lang="ts">
  // The learning paths (concept "Lernplan" 11.3): the open paths of the vault with their progress, and one path as a
  // tree of learning points. A click on the mark of a point ticks it as learned (or sets it open again); seen, does not
  // apply and blocked are chosen from the point's menu and ask for a reason first. A point has a note, a link that opens
  // in a new tab without a referrer, and can be promoted to a task of its own, which then owns its state. Every figure
  // and every rule is the engine's (`tasks.paths`, `tasks.path`, `node_set`, `promote`; WEB-13): the page shows the
  // list the engine wrote and sends what the person chose, nothing else (lib/paths.ts).
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import type { PathDocument, PathEntry, PathNode, PathOptional, PathProgress, Result } from '../lib/contract';
  import Info from 'appkit-ui/Info.svelte';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import { hostOf, parseMarkdown } from 'appkit-ui/markdown';
  import ChoiceMenu, { type Choice } from 'appkit-ui/ChoiceMenu.svelte';
  import AssetImg from './AssetImg.svelte';
  import ImageViewer from './ImageViewer.svelte';
  import ListContent from './ListContent.svelte';
  import { documentRoute } from '../lib/route';
  import ItemIcon from './ItemIcon.svelte';
  import PointLinks from './PointLinks.svelte';
  import Lazy from './Lazy.svelte';
  import { askFor, type RecordingAsk } from '../lib/recordingAsk';
  import { dayIn, dueNotes, learnTimeText, pointHours } from '../lib/learnTimeTexts';
  import { dueOf } from '../lib/learnTime';
  import PathSessions from './PathSessions.svelte';
  import LearnScopeNote from './LearnScopeNote.svelte';
  import { scopeOf } from '../lib/learnScope';
  import { pathGroups } from '../lib/pathGroups';
  import { groupWord, type GroupWord } from './pathGroupWords';
  import { planWord, type PlanWord } from './pathPlanWords';
  import { AssetImages } from '../lib/assetImages.svelte';
  import { shownIcon } from '../lib/icons';
  import { markHidden } from '../lib/text';
  import CopyAs from './CopyAs.svelte';
  import { pathDraftText } from '../lib/pathDraftTexts';
  import { pathSafetyText, type PathSafetyKey } from '../lib/pathSafetyTexts';
  import { hasBlock, needsResult, type ExerciseAction } from '../lib/exercise';
  import { exerciseWord, type ExerciseWord } from './pathExerciseWords';
  import {
    clickedState,
    cleanNote,
    cleanReason,
    closesSafety,
    indicesOf,
    isMarkable,
    labelText,
    MENU_STATES,
    needsReason,
    noteOp,
    openableLink,
    optionalFigures,
    optionalRoots,
    parentIndices,
    pointIds,
    pointLinks,
    pointRef,
    parseXp,
    progressParts,
    pathProse,
    promoteOp,
    unpromoteOp,
    REASON_MAX,
    resultOp,
    rewardOp,
    stateOp,
    taskXpOp,
    visiblePoints,
    xpOp,
    xpPercent,
    type PointState,
  } from '../lib/paths';

  type EditKind = 'reason' | 'note' | 'xp' | 'task_xp';
  let { app }: { app: App } = $props();
  const uid = $props.id();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  // The words of the safety question come with the chunk of the view (lib/pathSafetyTexts.ts).
  const ts = (key: PathSafetyKey, params: Record<string, string | number> = {}) => pathSafetyText(app.lang, key, params);
  // The words of the task float come with its chunk (views/pathExerciseWords.ts).
  const tx = (key: ExerciseWord, params: Record<string, string | number> = {}) => exerciseWord(app.lang, key, params);

  // The words of the learning projects above the list come with this chunk, too (views/pathGroupWords.ts).
  const tg = (key: GroupWord, params: Record<string, string | number> = {}) => groupWord(app.lang, key, params);
  const tp = (key: PlanWord, params: Record<string, string | number> = {}) => planWord(app.lang, key, params);

  const MARKS: Record<PathNode['derived'], string> = { open: ' ', learned: '✓', seen: '~', dropped: '–', blocked: '!', partial: '◐' };

  // The list of the paths: read when the view opens and after every write (a write may promote, finish or tick).
  let list = $state<PathEntry[] | null>(null);
  let listProblem = $state(false);
  // The open path: its document as the engine wrote it, read again after every write.
  let doc = $state<PathDocument | null>(null);
  let docProblem = $state(false);
  let reading = $state(false);
  // Said under the tree when the engine refused a change because the file moved on (it was read again then).
  let conflict = $state(false);
  // The folded points of the open path, by their name (`pointIds`: a point added above does not move the fold to
  // another point); a new path starts unfolded.
  let folded = $state<ReadonlySet<string>>(new Set());
  // The point whose reason or note is being written (by its name, so that a read after a change elsewhere keeps the
  // field and what is typed), with what is typed.
  let editing = $state<{ id: string; kind: EditKind; state?: PointState; missing: boolean } | null>(null);
  // The point whose task float is open (by its name, so that a read after a change keeps it).
  let exercising = $state<string | null>(null);
  // Counts the openings: the same point opened again gets a float of its own, not the one that is just closing.
  let exerciseTurn = $state(0);
  // The form of the levels of the open path (loaded when first opened; PathLevels.svelte).
  let editingLevels = $state(false);
  let editingHead = $state(false);
  let askingQuestions = $state(false);
  let askingXp = $state(false);
  // What is typed into the open field (apart from `editing`, so that closing the field never leaves a binding on nothing).
  let draft = $state('');
  let root: HTMLElement | undefined = $state();

  const usable = $derived(app.can('paths') && app.can('path'));
  const writesNotes = $derived(app.can('node_note'));
  // XP, levels and rewards: an engine that counts them (capability `xp`), and the person did not turn them off.
  const game = $derived(app.gamification && app.can('xp'));
  const chosen = $derived(app.pathChoice);
  const ids = $derived(doc ? pointIds(doc.nodes) : new Map<number, string>());
  const foldedIndices = $derived(indicesOf(ids, folded));
  const optionalStarts = $derived(doc ? optionalRoots(doc.nodes) : new Set<number>());
  const shown = $derived(doc && doc.path.id === chosen ? visiblePoints(doc.nodes, foldedIndices) : []);
  // A change is sent only on the tree as it is now: not while a write is on its way, and not while the path is read
  // again (after a write the tree on screen still has the version and the states from before it; sent on that, the
  // next tick would be refused as a conflict, or set a state the point already has).
  const busy = $derived(app.saving || reading);
  const idOf = (node: PathNode): string => ids.get(node.index) ?? `#${node.index}`;
  const exerciseNode = $derived(exercising === null ? undefined : doc?.nodes.find((n) => idOf(n) === exercising));
  const editingOf = (node: PathNode, kind: EditKind): boolean => editing?.kind === kind && editing.id === idOf(node);
  /** A leaf whose XP are its own to set here (a point whose task carries `xp:` takes the task's). */
  const ownsXp = (node: PathNode): boolean => node.children === 0 && node.xp_from !== 'task';
  // The images below `assets/` of the open path (its points, its cover, its badges): one store per path in its folder
  // form, given back when another path is opened or the view goes.
  const assetOwner = $derived(doc && doc.path.id === chosen && doc.path.folder ? doc.path.id : null);
  let images = $state<AssetImages | null>(null);
  // The text of the path above its tree (untrusted): the reader of the app draws it as text, an image only from the
  // folder of the path.
  const prose = $derived(doc ? pathProse(doc.body) : { text: '', cut: true });
  const proseBlocks = $derived(prose.text === '' ? [] : parseMarkdown(prose.text, { assets: images !== null, recordings: assetOwner !== null }));
  const imageSource = $derived(images?.source(t('image.missing')));
  // A place of a recording in the text (`[05:12](assets/videos/x.webm#t=312)`) opens the player of the page there;
  // the player is a chunk of its own, loaded when the first one is opened.
  let playing = $state<RecordingAsk | null>(null);
  let playerWanted = $state(false);
  function play(file: string, start: number): void {
    playerWanted = true;
    playing = askFor(playing, file, start);
  }
  // Another owner: its recordings are not this one's.
  $effect(() => {
    void assetOwner;
    untrack(() => (playing = null));
  });
  $effect(() => {
    const id = assetOwner;
    if (id === null) {
      images = null;
      return;
    }
    const store = new AssetImages((kind, owner, file, held) => app.asset(kind, owner, file, held), 'path', id, { recheckOnFront: true });
    images = store;
    return () => store.dispose();
  });
  // The path read again: an image that was missing, or one put into its folder since, is read again.
  $effect(() => {
    const store = images;
    const etag = doc?.path.etag;
    const assets = doc?.path.assets;
    untrack(() => store?.refresh(etag, assets));
  });
  // An image of the path, larger (a click on it).
  let viewing = $state<{ url: string; alt: string } | null>(null);
  const view = (url: string, alt: string) => (viewing = { url, alt });
  // The badges of the levels that have one, in file order: the gallery, the reached ones apart from the others.
  const badges = $derived((doc?.levels ?? []).filter((level) => level.badge?.startsWith('assets/badges/')));
  /** The text of a label as shown: the link's text, with the characters that hide or reorder text made visible. */
  const shownLabel = (node: PathNode): string => markHidden(labelText(node));

  // Each question has a number: an answer that comes after another was asked is dropped.
  let askedList = 0;
  let askedPath = 0;
  async function readList(): Promise<void> {
    const mine = ++askedList;
    try {
      const answer = await app.paths();
      if (mine !== askedList) return;
      list = answer.items;
      app.rememberPaths(answer.items);
      listProblem = false;
    } catch {
      if (mine !== askedList) return;
      listProblem = true;
    }
  }
  async function readPath(id: string): Promise<void> {
    const mine = ++askedPath;
    reading = true;
    try {
      const answer = await app.path(id);
      if (mine !== askedPath) return;
      if (doc?.path.id !== answer.path.id) {
        folded = new Set();
        editing = null;
        editingLevels = false;
        editingHead = false;
        askingQuestions = false;
        askingXp = false;
      }
      const before = doc;
      keepExercise(before, answer);
      doc = answer;
      docProblem = false;
      keepEditing(before, answer);
      sayLevel(answer);
    } catch {
      if (mine !== askedPath) return;
      // A failed read again of the path on screen (busy, a time limit) keeps the tree and the float with what is typed
      // in it; it is said above the tree. Only a path that was never read shows the failure in its place.
      if (doc?.path.id !== id) doc = null;
      docProblem = true;
    } finally {
      if (mine === askedPath) reading = false;
    }
  }

  // Read when the view opens, after every write (app.writes) and when the hub tells of a change (the snapshot's rev).
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    if (!usable) return;
    untrack(() => void readList());
  });
  // The paths of the areas the area filter of the page shows (lib/learnScope.ts).
  const scope = $derived(scopeOf(app));
  const shownList = $derived(list === null ? null : scope.keep(list));
  // The same paths under their learning projects (lib/pathGroups.ts); without one, a single group without a head.
  const groups = $derived(list === null || shownList === null ? [] : pathGroups(app.projects, list, shownList, scope.has));
  const headed = $derived(groups.some((g) => g.project !== null));
  /** Whether the list and with it the tree of the chosen path are drawn (the branches of the markup below). */
  const treeDrawn = $derived(groups.length > 0);
  // Nothing chosen yet (or the chosen one is gone): the first path shown, so the view never stands empty beside a list.
  // A path chosen on purpose (`App.openPath` from the catalogue, a link, the history) stays, also when the filter hides
  // it from the list: it is shown beside the list of the others.
  let unasked = '';
  // Narrow: the path chosen is shown in place of the list, the first one that nobody chose is not.
  let open = $state(false);
  $effect(() => {
    const first = groups.find((g) => g.paths.length > 0)?.paths[0];
    if (first && !list?.some((p) => p.id === app.pathChoice)) {
      unasked = first.id;
      untrack(() => (app.pathChoice = first.id));
    }
  });
  $effect(() => {
    open = chosen !== '' && chosen !== unasked;
  });
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    const id = chosen;
    if (!usable || id === '') return;
    untrack(() => void readPath(id));
  });

  /**
   * The open field after the path was read again: it stays with what is typed while its point is there and can still
   * take it; a point that went (or was promoted, or no longer has a mark of its own, or whose name without a key may
   * now stand for another point: `sameKeylessPoint`) closes it, and that is said.
   */
  function keepEditing(before: PathDocument | null, read: PathDocument): void {
    if (!editing) return;
    const id = editing.id;
    const names = pointIds(read.nodes);
    const node = read.nodes.find((n) => names.get(n.index) === id);
    const fits =
      node !== undefined &&
      sameKeylessPoint(id, before, read) &&
      (editing.kind === 'reason'
        ? isMarkable(node)
        : editing.kind === 'xp'
          ? ownsXp(node)
          : editing.kind === 'task_xp'
            ? node.promoted !== undefined && promotedTask(node.promoted) !== undefined
            : node.promoted === undefined);
    if (fits) return;
    editing = null;
    app.tell('error', 'paths.conflict');
  }

  /**
   * Whether the name `id` from `pointIds` still stands for the same point after the path was read again. A point
   * without a key is named `label:<n>:<label>`, the n-th point without a key under that label. That name still stands
   * for the same point only while the points of that label up to it are the same ones: each with the same parent and
   * the same points before and after it (by their names). When one of them came, went or moved, the name may now stand
   * for another point; a point of the label that comes later in the path (not right after it) changes nothing. A name
   * by key, or a path read for the first time or another path, is always the same point here.
   */
  function sameKeylessPoint(id: string, before: PathDocument | null, read: PathDocument): boolean {
    const named = /^label:(\d+):(.*)$/s.exec(id);
    if (named === null || before === null || before.path.id !== read.path.id) return true;
    const upTo = Number(named[1]) + 1;
    const label = named[2]!;
    const places = (nodes: readonly PathNode[]): string[] => {
      const names = pointIds(nodes);
      const name = (node: PathNode | undefined) => (node === undefined ? '' : (names.get(node.index) ?? ''));
      return nodes
        .flatMap((node, at) =>
          (node.key === undefined || node.key === '') && node.label.trim() === label
            ? [[name(nodes.find((n) => n.index === node.parent)), name(nodes[at - 1]), name(nodes[at + 1])].join('\u0000')]
            : [],
        )
        .slice(0, upTo);
    };
    const was = places(before.nodes);
    const is = places(read.nodes);
    return is.length === upTo && is.every((place, at) => place === was[at]);
  }

  /**
   * The task float after the path was read again: while its point keeps its name (`sameKeylessPoint`) it stays; when
   * the name may now stand for another point, the float closes and says so instead of writing into the wrong one.
   */
  function keepExercise(before: PathDocument | null, read: PathDocument): void {
    const id = exercising;
    if (id === null || sameKeylessPoint(id, before, read)) return;
    exercising = null;
    exerciseOpener = null;
    app.tell('error', 'paths.conflict');
  }

  /**
   * The point another view asked to be shown (`app.pathPoint`, "Open in the path"): its parents are unfolded, it is
   * scrolled to and takes the focus; then it is forgotten. A point the path no longer has is forgotten all the same.
   */
  function showAskedPoint(read: PathDocument): void {
    const asked = app.pathPoint;
    if (asked === null || read.path.id !== app.pathChoice) return;
    app.pathPoint = null;
    const node = read.nodes.find((n) => pointRef(n) === asked);
    if (!node) return;
    const names = pointIds(read.nodes);
    const open = new Set(folded);
    for (let at = node.parent; at !== undefined; at = read.nodes.find((n) => n.index === at)?.parent) {
      const name = names.get(at);
      if (name !== undefined) open.delete(name);
    }
    folded = open;
    void tick().then(() => {
      root?.querySelector<HTMLElement>(`li[data-index="${node.index}"]`)?.scrollIntoView({ block: 'center' });
      void focusPoint(node);
    });
  }

  // A point asked for while its path is shown, or once it is read and drawn: the tree stands beside the list of the
  // paths, so a path read before that list came has no point to focus yet (the asked one would be forgotten unfocused).
  // A list that came and is empty (the area filter hides every path) draws no tree: the wish is dropped, so that a
  // change of the filter much later does not jump to the point (decided by Stefan, 2026-11-29). Only a list not read
  // yet is waited for.
  $effect(() => {
    const read = doc;
    if (app.pathPoint === null) return;
    if (shownList !== null && groups.length === 0) {
      untrack(() => (app.pathPoint = null));
      return;
    }
    if (read === null || !treeDrawn) return;
    untrack(() => showAskedPoint(read));
  });

  /** Whether a change must wait (a write on its way, or the path being read again): then it is said, not sent. */
  function refused(): boolean {
    if (!busy) return false;
    app.tell('error', app.saving ? 'write.busy' : 'paths.busy_reading');
    return true;
  }

  /** The focus goes back to the point's menu (or its mark) when its field closes: never to the page. */
  async function focusPoint(node: PathNode): Promise<void> {
    await tick();
    const item = root?.querySelector<HTMLElement>(`li[data-index="${node.index}"]`);
    (item?.querySelector<HTMLElement>('[data-choice="point"] summary') ?? item?.querySelector<HTMLElement>('button.mark'))?.focus();
  }
  function closeField(node: PathNode): void {
    editing = null;
    void focusPoint(node);
  }

  function choose(id: string): void {
    unasked = '';
    open = true;
    if (id === app.pathChoice) return;
    conflict = false;
    editing = null;
    editingLevels = false;
    editingHead = false;
    askingQuestions = false;
    askingXp = false;
    confirming = null;
    app.pathChoice = id;
  }

  /**
   * Send one operation; a refusal because the file moved on is said here. The path is read again either way: every
   * write counts `app.writes` up, which the effect above reads.
   */
  async function send(op: Parameters<App['write']>[0][number], undoWith?: Parameters<App['write']>[0]): Promise<Result | null> {
    conflict = false;
    return app.write([op], {
      ...(undoWith ? { undoWith } : {}),
      onAnswer: (answer) => {
        const failed = answer.results.find((r) => !r.ok);
        if (failed?.error?.code === 'conflict') {
          conflict = true;
          return true;
        }
        return false;
      },
    });
  }

  // The point under `{safety}` whose closing waits for the person's yes (by its name), with what will be sent.
  let confirming = $state<{ id: string; state: PointState; reason?: string } | null>(null);
  function setState(node: PathNode, state: PointState, reason?: string): void {
    if (!doc) return;
    if (closesSafety(node, state)) {
      confirming = { id: idOf(node), state, ...(reason !== undefined ? { reason } : {}) };
      void focusField(`safety-no-${node.index}`);
      return;
    }
    void send(stateOp(doc.path.id, doc.path.etag, node, state, reason));
  }
  function confirmSafety(node: PathNode): void {
    if (!doc || !confirming || confirming.id !== idOf(node) || refused()) return;
    const { state, reason } = confirming;
    confirming = null;
    void focusPoint(node);
    void send(stateOp(doc.path.id, doc.path.etag, node, state, reason, true));
  }
  function cancelSafety(node: PathNode): void {
    confirming = null;
    void focusPoint(node);
  }
  function clickMark(node: PathNode): void {
    // The mark is never `disabled` (a disabled button drops the focus to the page): a click while busy is refused here.
    if (!node.state || refused()) return;
    const next = clickedState(node.state);
    // A point whose proof is not written yet is not learned with a tick: the engine would refuse it, the float asks. The
    // engine says which (`needs_result`, capability `path_needs_result`); an engine before it is asked early from the
    // note (lib/exercise.ts), the engine still refuses what it does not take.
    const needs = app.can('path_needs_result') ? node.needs_result === true : needsResult(node.note);
    if (next === 'learned' && needs) {
      openExercise(node);
      return;
    }
    setState(node, next);
  }
  // What had the focus when the float opened (the title, the mark or the menu of the point): it gets it back.
  let exerciseOpener: HTMLElement | null = null;
  function openExercise(node: PathNode): void {
    const had = document.activeElement;
    exerciseOpener = had instanceof HTMLElement && had !== document.body ? had : null;
    exercising = idOf(node);
    exerciseTurn += 1;
  }
  /** The float closes: the focus goes back to what opened it, else to the point's menu or mark, never to the page. */
  async function closeExercise(): Promise<void> {
    const node = exerciseNode;
    const opener = exerciseOpener;
    exercising = null;
    exerciseOpener = null;
    await tick();
    if (opener?.isConnected) opener.focus();
    else if (node) await focusPoint(node);
  }
  /**
   * Writes what the float asked for: the result (the `**Ergebnis:**` line of the exercise block) and the state in ONE
   * `node_set` (capability `node_result`): the engine writes the proof first, so a point is learned with it or not at all.
   * Returns the reason in words when something was refused.
   */
  async function writeResult(node: PathNode, action: ExerciseAction): Promise<string | null> {
    if (!doc) return t('paths.conflict');
    if (refused()) return t(app.saving ? 'write.busy' : 'paths.busy_reading');
    let reason: string | null = null;
    const run = async (op: Parameters<App['write']>[0][number]): Promise<boolean> => {
      conflict = false;
      const written = await app.write([op], {
        onAnswer: (answer) => {
          const failed = answer.results.find((r) => !r.ok);
          if (!failed) return false;
          if (failed.error?.code === 'conflict') {
            conflict = true;
            reason = t('paths.conflict');
            return true;
          }
          if (failed.error?.code === 'invalid_argument') {
            const message = failed.error.message ?? '';
            reason = /needs a result/.test(message) ? tx('ex.needs_result') : tx('ex.refused', { message });
            return true;
          }
          return false;
        },
      });
      return written !== null && written.results.every((r) => r.ok);
    };
    const { id, etag } = doc.path;
    // A point under `{safety}` is closed only after the question in the list: the result is written now, the state then.
    const asks = action.state !== undefined && closesSafety(node, action.state);
    const state = asks ? undefined : action.state;
    if (action.result !== undefined || state !== undefined) {
      const op = action.result !== undefined ? resultOp(id, etag, node, action.result, state) : stateOp(id, etag, node, state!);
      if (!(await run(op))) return reason ?? t('write.failed', { code: 'failed' });
    }
    if (asks && action.state !== undefined) {
      confirming = { id: idOf(node), state: action.state };
      exercising = null;
      exerciseOpener = null;
      void focusField(`safety-no-${node.index}`);
    }
    return null;
  }
  function pick(node: PathNode, state: PointState): void {
    if (!needsReason(state)) {
      if (!refused()) setState(node, state);
      return;
    }
    draft = '';
    editing = { id: idOf(node), kind: 'reason', state, missing: false };
    void focusField(`reason-${node.index}`);
  }
  /** The field that just opened takes the focus (the menu gave it back to its own button before it ran the choice). */
  async function focusField(id: string): Promise<void> {
    await tick();
    document.getElementById(id)?.focus();
  }
  function saveReason(node: PathNode): void {
    if (!editing || editing.kind !== 'reason' || !editing.state) return;
    const reason = cleanReason(draft);
    if (reason === null) {
      editing = { ...editing, missing: true };
      return;
    }
    // Refused while busy: the field stays open with what is typed.
    if (refused()) return;
    const state = editing.state;
    closeField(node);
    setState(node, state, reason);
  }
  function editNote(node: PathNode): void {
    draft = node.note ?? '';
    editing = { id: idOf(node), kind: 'note', missing: false };
    void focusField(`note-${node.index}`);
  }
  function saveNote(node: PathNode): void {
    if (!doc || !editing || editing.kind !== 'note') return;
    const note = cleanNote(draft);
    if (note === (node.note ?? '')) {
      closeField(node);
      return;
    }
    if (refused()) return;
    closeField(node);
    void send(noteOp(doc.path.id, doc.path.etag, node, note));
  }
  function editXp(node: PathNode): void {
    const own = node.xp_from === 'point' ? node.xp : undefined;
    draft = String(own ?? node.xp_suggest ?? '');
    editing = { id: idOf(node), kind: 'xp', missing: false };
    void focusField(`xp-${node.index}`);
  }
  function saveXp(node: PathNode): void {
    if (!doc || !editing || editing.kind !== 'xp') return;
    const xp = parseXp(draft);
    if (xp === null) {
      editing = { ...editing, missing: true };
      return;
    }
    const own = node.xp_from === 'point' ? node.xp : undefined;
    // nothing changes: the field closes without a write
    if ((xp === 'clear' && own === undefined) || xp === own) {
      closeField(node);
      return;
    }
    if (refused()) return;
    closeField(node);
    void send(xpOp(doc.path.id, doc.path.etag, node, xp));
  }
  function editTaskXp(node: PathNode): void {
    draft = String(node.xp ?? '');
    editing = { id: idOf(node), kind: 'task_xp', missing: false };
    void focusField(`task-xp-${node.index}`);
  }
  /** The XP of the task a point was promoted to: `xp:` of the task (`set`), which the point then counts. */
  function saveTaskXp(node: PathNode): void {
    if (!editing || editing.kind !== 'task_xp' || node.promoted === undefined) return;
    const xp = parseXp(draft);
    if (xp === null) {
      editing = { ...editing, missing: true };
      return;
    }
    const task = promotedTask(node.promoted);
    if (!task) {
      closeField(node);
      app.tell('error', 'paths.conflict');
      return;
    }
    if ((xp === 'clear' && task.xp === undefined) || xp === task.xp) {
      closeField(node);
      return;
    }
    if (refused()) return;
    closeField(node);
    void send(taskXpOp(task.id, task.etag, xp));
  }
  /** The form of the levels closes (Save, Cancel): the focus goes back to the button that opened it, never to the page. */
  async function closeLevels(): Promise<void> {
    editingLevels = false;
    await tick();
    root?.querySelector<HTMLElement>('[data-levels-open]')?.focus();
  }
  async function closeHead(): Promise<void> {
    editingHead = false;
    await tick();
    root?.querySelector<HTMLElement>('[data-head-open]')?.focus();
  }
  async function closeQuestions(): Promise<void> {
    askingQuestions = false;
    await tick();
    // With enough questions now there is no button to go back to.
    (root?.querySelector<HTMLElement>('[data-questions-open]') ?? root?.querySelector<HTMLElement>('[data-head-open]'))?.focus();
  }
  async function closeXp(): Promise<void> {
    askingXp = false;
    await tick();
    root?.querySelector<HTMLElement>('[data-xp-open]')?.focus();
  }
  /** XP and rewards are shown and written, there is a point to value, and a program here that can propose some. */
  const canAskXp = $derived(app.aiFeatures && !app.readOnly && game && app.can('path_xp') && (doc?.nodes.length ?? 0) > 0);
  /** Fewer questions in the self check than a path should have, and a program here that can propose some. */
  const canAskQuestions = $derived.by(() => {
    const check = doc?.self_check;
    return app.aiFeatures && !app.readOnly && app.can('path_questions') && !!check && check.questions.length < check.min && (doc?.nodes.length ?? 0) > 0;
  });
  /** The levels (or the head) as the form holds them: true when the engine wrote them (the form closes then). */
  async function sendLevels(op: Parameters<App['write']>[0][number]): Promise<boolean> {
    const result = await send(op);
    return result !== null && result.results.every((r) => r.ok);
  }
  function grant(ref: string): void {
    if (!doc || refused()) return;
    void send(rewardOp(doc.path.id, doc.path.etag, ref, true));
  }
  /**
   * A level reached since the path was looked at last is said once, in one line, with its reward when it has one that
   * is not granted yet. The first look only notes the level; with the switch off the level is noted, not said.
   */
  function sayLevel(read: PathDocument): void {
    const state = read.path.level;
    if (!state) return;
    if (!app.levelNews(read.path.id, state.level) || !app.gamification || state.level <= 0) return;
    const title = markHidden(read.path.title);
    const reward = read.levels?.find((l) => l.ref === String(state.level) && l.reward && !l.given)?.reward;
    if (reward) app.tell('ok', 'paths.level.news_reward', { n: state.level, title, reward: markHidden(reward) });
    else app.tell('ok', 'paths.level.news', { n: state.level, title });
  }
  function levelText(state: NonNullable<PathEntry['level']>): string {
    const head =
      state.level > 0
        ? state.name
          ? t('paths.level_named', { n: state.level, name: markHidden(state.name) })
          : t('paths.level', { n: state.level })
        : t('paths.level.none');
    const next = state.next;
    if (!next) return head;
    if (next.missing_xp !== undefined) return `${head} · ${t('paths.level.next_xp', { n: next.missing_xp, level: next.number })}`;
    if (next.missing_percent !== undefined) return `${head} · ${t('paths.level.next_percent', { n: next.missing_percent, level: next.number })}`;
    return head;
  }
  async function promote(node: PathNode): Promise<void> {
    if (!doc || refused()) return;
    const result = await send(promoteOp(doc.path.id, doc.path.etag, node));
    const made = result?.results[0];
    // The task is in the list now (the write read it again): open it.
    if (made?.ok && typeof made.id === 'string') app.reveal(made.id);
  }

  /** The promotion of a point taken back; the engine says no (with its reason, on the toast) while the task holds work. */
  async function unpromote(node: PathNode): Promise<void> {
    if (!doc || refused()) return;
    // Taking it back removes the task file; a new promotion makes a fresh task. That is a way back only for a task that
    // has nothing of its own (no priority, value, dates, blockers, commits): else the toast offers none, rather than one
    // that loses what the person set.
    const made = node.promoted ? promotedTask(node.promoted) : undefined;
    const plain = made !== undefined && !holdsOwn(made);
    await send(unpromoteOp(doc.path.id, doc.path.etag, node), plain ? [promoteOp(doc.path.id, undefined, node)] : undefined);
  }
  /** What a promotion never sets, so what a new promotion could not give back. */
  function holdsOwn(task: NonNullable<ReturnType<typeof promotedTask>>): boolean {
    return (
      task.prio !== undefined ||
      task.value !== undefined ||
      task.severity !== undefined ||
      task.waits_for !== undefined ||
      task.due !== undefined ||
      task.start !== undefined ||
      (task.commits?.length ?? 0) > 0 ||
      task.blocked_by.length > 0 ||
      task.after.length > 0 ||
      task.refs.length > 0
    );
  }

  function choicesOf(node: PathNode): Choice[] {
    const out: Choice[] = [];
    if (isMarkable(node)) {
      if (node.state !== 'open') out.push({ id: 'open', label: t('paths.menu.open'), onselect: () => pick(node, 'open') });
      for (const state of MENU_STATES) {
        if (state === node.state && !needsReason(state)) continue;
        out.push({ id: state, label: t(`paths.menu.${state}` as Key), onselect: () => pick(node, state) });
      }
    }
    // A point with a link has no title to click (the link opens): its task opens from the menu.
    if (node.children === 0 && openableLink(node.link)) out.push({ id: 'exercise', label: tx('ex.open', { label: shownLabel(node) }), onselect: () => openExercise(node) });
    if (node.promoted === undefined) {
      const reason = writesNotes ? undefined : t('paths.note.read_only');
      out.push({
        id: 'note',
        label: t(node.note ? 'paths.note.edit' : 'paths.note.add'),
        ...(reason ? { reason } : {}),
        onselect: () => editNote(node),
      });
      out.push({ id: 'promote', label: t('paths.promote_of', { label: shownLabel(node) }), onselect: () => void promote(node) });
    }
    if (node.promoted !== undefined) out.push({ id: 'unpromote', label: t('paths.menu.unpromote'), onselect: () => void unpromote(node) });
    if (game && ownsXp(node)) out.push({ id: 'xp', label: t('paths.menu.xp'), onselect: () => editXp(node) });
    if (game && node.promoted !== undefined && promotedTask(node.promoted))
      out.push({ id: 'task_xp', label: t('paths.menu.task_xp'), onselect: () => editTaskXp(node) });
    return out;
  }

  function stateWord(state: PathNode['derived']): string {
    return t(`paths.state.${state}` as Key);
  }
  function progressText(progress: PathProgress): string {
    const text = t('paths.progress', { learned: progress.learned, seen: progress.seen, dropped: progress.dropped, open: progress.open });
    return progress.blocked > 0 ? `${text} (${t('paths.blocked', { n: progress.blocked })})` : text;
  }
  /** The optional points apart from the progress (capability `optional_points`), their XP only with XP shown. */
  function optionalText(optional: PathOptional): string {
    const figures = optionalFigures(optional);
    const text = t('paths.optional', { learned: figures.learned, of: figures.of });
    return game && figures.xp !== undefined ? `${text} · ${t('paths.optional.xp', { n: figures.xp })}` : text;
  }
  /** The task a promoted point names, as the list of open tasks has it (absent: finished, or not in this vault). */
  function promotedTask(id: string) {
    return app.tasks.find((task) => task.id === id);
  }
  function toggleFold(node: PathNode): void {
    const id = idOf(node);
    const next = new Set(folded);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    folded = next;
  }
</script>

{#snippet pathItem(entry: PathEntry)}
  <li>
    <button
      type="button"
      class="pick"
      class:chosen={entry.id === chosen}
      aria-current={entry.id === chosen ? 'true' : undefined}
      data-path={entry.id}
      onclick={() => choose(entry.id)}
    >
      <span class="name"
        ><ItemIcon {app} shown={shownIcon({ kind: 'path', id: entry.id, icon: entry.icon })} />{markHidden(entry.title)}</span
      >
      <span class="sub"
        >{markHidden(entry.area)} · {progressText(entry.progress)}{#if game && entry.xp}{` · ${t('paths.xp', {
            earned: entry.xp.earned,
            possible: entry.xp.possible,
          })}`}{/if}{#if entry.optional}{` · ${optionalText(entry.optional)}`}{/if}{#if game && entry.level && entry.level.level > 0}{` · ${t('paths.level', { n: entry.level.level })}`}{/if}</span
      >
    </button>
  </li>
{/snippet}

<section class="paths" aria-label={t('nav.paths')} bind:this={root}>
  {#if app.docAlone}
    <h2 class="sr-only">{t('paths.title')}</h2>
  {:else}
  <header class="intro">
    <div class="head">
      <h2>{t('paths.title')}</h2>
      <Info hint={t('paths.intro')} label={t('hint.about', { what: t('nav.paths') })} />
      {#if app.canPathDraft}
        <button type="button" class="from-draft" title={pathDraftText(app.lang, 'pathdraft.open_hint')} onclick={() => app.openPathDraft()} data-path-from-draft>
          {pathDraftText(app.lang, 'pathdraft.open')}
        </button>
      {/if}
    </div>
  </header>
  {/if}

  {#if !usable}
    <p class="none">{t('paths.no_engine')}</p>
  {:else if listProblem && list === null}
    <p class="none" role="alert">{t('paths.failed')} <button type="button" onclick={() => void readList()}>{t('paths.retry')}</button></p>
  {:else if list === null}
    <p class="none" role="status">{t('paths.loading')}</p>
  {:else if list.length === 0 && groups.length === 0}
    <p class="none">{t('paths.none')}</p>
  {:else if groups.length === 0}
    <LearnScopeNote {app} {scope} />
  {:else}
    <ListContent
      {app}
      bind:open
      title={doc && doc.path.id === chosen ? markHidden(doc.path.title) : ''}
      route={documentRoute('paths', { path: chosen })}
    >
      {#snippet list()}
      <nav class="list" aria-label={t('paths.list')}>
        <ul>
          {#if headed}
            {#each groups as group (group.project?.id ?? '')}
              {@const project = group.project}
              <li class="group" data-path-group={project?.id ?? ''}>
                <details open>
                  <summary>
                    {#if project}
                      <span class="name"
                        ><ItemIcon {app} shown={shownIcon({ kind: 'project', id: project.id, icon: project.icon })} />{markHidden(project.title)}</span
                      >
                      <span class="sub"
                        >{project.rollup.paths_total
                          ? tg('progress', {
                              done: project.rollup.paths_done ?? 0,
                              total: project.rollup.paths_total,
                              percent: project.rollup.paths_percent ?? 0,
                            })
                          : tg('empty')}</span
                      >
                    {:else}
                      <span class="name">{tg('rest')}</span>
                    {/if}
                  </summary>
                  {#if group.paths.length > 0}
                    <ul>
                      {#each group.paths as entry (entry.id)}
                        {@render pathItem(entry)}
                      {/each}
                    </ul>
                  {/if}
                  {#if project && app.can('projects')}
                    <button
                      type="button"
                      class="link project-page"
                      aria-label={tg('page_of', { title: markHidden(project.title) })}
                      onclick={() => app.openProject(project.id)}>{tg('page')}</button
                    >
                  {/if}
                </details>
              </li>
            {/each}
          {:else}
            {#each shownList ?? [] as entry (entry.id)}
              {@render pathItem(entry)}
            {/each}
          {/if}
        </ul>
      </nav>
      {/snippet}

      {#snippet content()}
      <div class="path">
        {#if docProblem && !doc}
          <p class="none" role="alert">{t('paths.path_failed')} <button type="button" onclick={() => void readPath(chosen)}>{t('paths.retry')}</button></p>
        {:else if !doc || doc.path.id !== chosen}
          <p class="none" role="status">{chosen === '' ? t('paths.choose') : t('paths.reading')}</p>
        {:else}
          {#if docProblem}
            <p class="none" role="alert" data-path-reread-failed>{t('paths.path_failed')} <button type="button" onclick={() => void readPath(chosen)}>{t('paths.retry')}</button></p>
          {/if}
          {@const progress = doc.progress}
          {@const title = markHidden(doc.path.title)}
          <h3>{title}</h3>
          {#if doc.path.plan || doc.path.phase}
            {@const inPlan = doc.path.plan !== undefined}
            {@const id = doc.path.plan ?? doc.path.project ?? ''}
            {@const host = (inPlan ? app.snapshot?.plans : app.projects)?.find((h) => h.id === id)}
            {@const hostTitle = markHidden(host?.title ?? id)}
            <!-- a finished plan is not in the snapshot: its id stands there as text -->
            <p class="part-of" data-path-plan={id}>
              {tp(inPlan ? 'plan' : 'project')}
              {#if host}<button
                  type="button"
                  class="link"
                  aria-label={tp(inPlan ? 'open_plan' : 'open_project', { title: hostTitle })}
                  onclick={() => (inPlan ? app.openPlan(id) : app.openProject(id))}>{hostTitle}</button
                >{:else}<span translate="no">{hostTitle}</span>{/if}{#if doc.path.phase}{` · ${tp('phase', { phase: markHidden(doc.path.phase) })}`}{/if}
            </p>
          {/if}
          {#if doc.path.cover && images}
            <div class="cover">
              <AssetImg {images} file={doc.path.cover} alt={t('image.cover_of', { title: doc.path.title })} missing={t('image.missing')} onopen={view} />
            </div>
          {/if}
          {#if app.can('path_due') && doc.path.due}
            {@const due = dueOf(doc.path)!}
            {@const said = dueNotes(app.lang, due)}
            <p class="due-day" class:past={said.past} data-path-due>
              {[learnTimeText(app.lang, 'learntime.due', { day: dayIn(app.lang, due.day) }), ...said.notes].join(' · ')}
            </p>
          {/if}
          {#if doc.path.summary}<p class="summary">{markHidden(doc.path.summary)}</p>{/if}
          {#if proseBlocks.length > 0}
            <div class="prose path-text" data-path-text><Blocks blocks={proseBlocks} headingBase={2} images={imageSource} onrecording={play} /></div>
            {@const source = prose.text}
            <p class="copy-text"><CopyAs {app} name="path" text={() => source} /></p>
          {/if}
          {#if doc.body_truncated && !prose.cut}<p class="text-cut" role="note" data-path-text-cut>{t('paths.text_cut')}</p>{/if}
          <div class="progress" role="img" aria-label={t('paths.progress_of', { title }) + ': ' + progressText(progress)} data-progress>
            {#each progressParts(progress) as part (part.kind)}
              <span class="part {part.kind}" style:flex-grow={part.n} data-part={part.kind}></span>
            {/each}
          </div>
          <p class="figures" aria-hidden="true">{progressText(progress)}</p>
          {#if doc.path.optional}<p class="figures optional-figures" data-optional>{optionalText(doc.path.optional)}</p>{/if}
          {#if optionalStarts.size > 0}<span hidden id="{uid}-optional-meaning">{t('paths.optional.badge_title')}</span>{/if}
          {#if game && doc.xp}
            {@const xp = doc.xp}
            <div class="xp" role="img" aria-label={t('paths.xp_of', { title, earned: xp.earned, possible: xp.possible })} data-xp>
              <span class="fill" style:width="{xpPercent(xp)}%"></span>
            </div>
            <p class="figures" aria-hidden="true">
              {t('paths.xp', { earned: xp.earned, possible: xp.possible })}{#if xp.missing > 0}{` · ${t('paths.xp.missing', { n: xp.missing })}`}{/if}
            </p>
          {/if}
          {#if game && doc.path.level}
            <p class="level" data-level={doc.path.level.level}
              >{#if doc.path.level.badge?.startsWith('assets/badges/') && images}<AssetImg
                  {images}
                  file={doc.path.level.badge}
                  alt={t('paths.badge_of', { n: doc.path.level.level })}
                  size={32}
                  cls="badge"
                />{/if}{levelText(doc.path.level)}</p
            >
            {#if badges.length > 0 && images}
              <ul class="badges" aria-label={t('paths.badges')} data-badges>
                {#each badges as level (level.ref)}
                  <li class:reached={level.reached} data-badge={level.ref}>
                    <AssetImg
                      {images}
                      file={level.badge ?? ''}
                      alt={t('paths.badge_of', { n: level.number ?? 0 })}
                      missing={t('image.missing')}
                      size={48}
                      onopen={view}
                    />
                  </li>
                {/each}
              </ul>
            {/if}
            {#each doc.path.level.open_rewards as reward (reward.ref)}
              {@const text = markHidden(reward.reward)}
              <p class="reward" data-reward={reward.ref}>
                <span>{t('paths.reward.open', { reward: text })}</span>
                <button type="button" aria-label={t('paths.reward.grant_of', { reward: text })} aria-disabled={busy ? 'true' : undefined} onclick={() => grant(reward.ref)}
                  >{t('paths.reward.grant')}</button
                >
              </p>
            {/each}
          {/if}
          {#if doc.schedule && doc.schedule.length > 0}
            <details class="schedule" data-path-schedule>
              <summary>{learnTimeText(app.lang, 'learntime.sessions')} ({doc.schedule.length})</summary>
              <PathSessions {app} {title} list={doc.schedule} />
            </details>
          {/if}
          {#if app.can('path_set')}
            {#if editingHead}
              <section class="head-edit" aria-label={t('paths.head.form')}>
                <h4>{t('paths.head.title')}</h4>
                <Lazy
                  {app}
                  load={() => import('./PathHead.svelte')}
                  extra={{ doc, busy, send: sendLevels, onclose: () => void closeHead() }}
                  onfailed={() => (editingHead = false)}
                />
              </section>
            {:else}
              <p class="head-open">
                <button type="button" data-head-open onclick={() => (editingHead = true)}>{t('paths.head.edit')}</button>
              </p>
            {/if}
          {/if}
          {#if game && app.can('path_levels')}
            {#if editingLevels}
              <section class="levels-edit" aria-label={t('paths.levels.form')}>
                <h4>{t('paths.levels.title')}</h4>
                <Lazy
                  {app}
                  load={() => import('./PathLevels.svelte')}
                  extra={{ doc, busy, send: sendLevels, onclose: () => void closeLevels() }}
                  onfailed={() => (editingLevels = false)}
                />
              </section>
            {:else}
              <p class="levels-open">
                <button type="button" data-levels-open onclick={() => (editingLevels = true)}
                  >{t(doc.levels && doc.levels.length > 0 ? 'paths.levels.edit' : 'paths.levels.add_first')}</button
                >
              </p>
            {/if}
          {/if}
          {#if askingXp}
            <section class="levels-edit" aria-label={t('paths.ask_xp.title')}>
              <h4>{t('paths.ask_xp.title')}</h4>
              <Lazy
                {app}
                load={() => import('./PathXp.svelte')}
                extra={{ doc, busy, send: sendLevels, onclose: () => void closeXp() }}
                onfailed={() => (askingXp = false)}
              />
            </section>
          {:else if canAskXp}
            <p class="levels-open">
              <button type="button" data-xp-open onclick={() => (askingXp = true)}>{t('paths.ask_xp.open')}</button>
            </p>
          {/if}
          {#if askingQuestions}
            <section class="levels-edit" aria-label={t('paths.questions.title')}>
              <h4>{t('paths.questions.title')}</h4>
              <Lazy
                {app}
                load={() => import('./PathQuestions.svelte')}
                extra={{ doc, busy, send: sendLevels, onclose: () => void closeQuestions() }}
                onfailed={() => (askingQuestions = false)}
              />
            </section>
          {:else if canAskQuestions}
            <p class="levels-open">
              <button type="button" data-questions-open onclick={() => (askingQuestions = true)}>{t('paths.questions.open')}</button>
            </p>
          {/if}
          {#if doc.tree_problems.length > 0}
            <!-- What the engine found in the tree, each with its line, its point and its text (untrusted: drawn as text). -->
            <details class="problems" data-tree-problems>
              <summary>{t(doc.tree_problems.length === 1 ? 'paths.problems_one' : 'paths.problems', { n: doc.tree_problems.length })}</summary>
              <ul>
                {#each doc.tree_problems as problem, i (i)}
                  <li data-problem={problem.code}>
                    <span class="where"
                      >{t('paths.problem.line', { line: problem.line })}{#if problem.key}{' · '}<bdi data-problem-key>{t('paths.problem.key', { key: markHidden(problem.key) })}</bdi>{/if}</span
                    >
                    <bdi class="what">{markHidden(problem.message)}</bdi>
                  </li>
                {/each}
              </ul>
            </details>
          {/if}
          {#if conflict}
            <p class="conflict" role="alert">{t('paths.conflict')}</p>
          {/if}

          <div class="tools">
            <button type="button" onclick={() => (folded = new Set(parentIndices(doc!.nodes).map((i) => ids.get(i) ?? `#${i}`)))}
              >{t('paths.fold_all')}</button
            >
            <button type="button" onclick={() => (folded = new Set())} disabled={foldedIndices.size === 0}>{t('paths.unfold_all')}</button>
            {#if busy}<span class="busy" role="status">{app.saving ? t('paths.saving') : t('paths.reading')}</span>{/if}
          </div>

          {#if exerciseNode}
            {@const node = exerciseNode}
            {#key exerciseTurn}
              <Lazy
                {app}
                load={() => import('./PathExercise.svelte')}
                extra={{
                  owner: assetOwner,
                  point: idOf(node),
                  label: shownLabel(node),
                  note: node.note,
                  pointState: node.state,
                  stateWord: stateWord(node.derived),
                  marking: isMarkable(node) && node.state !== undefined,
                  writable: writesNotes,
                  busy,
                  act: (action: ExerciseAction) => writeResult(node, action),
                  onclose: () => void closeExercise(),
                }}
                onfailed={() => (exercising = null)}
              />
            {/key}
          {/if}

          <ul class="tree" aria-label={t('paths.tree', { title })}>
            {#each shown as node (node.index)}
              {@const label = shownLabel(node)}
              {@const inner = pointLinks(node)}
              {@const rowText = inner ? (inner.text !== '' ? markHidden(inner.text) : t('paths.links.count', { n: inner.links.length })) : label}
              <!-- The engine's `link` is the first link of the label: a label with links inside shows them all below it. -->
              {@const link = inner ? null : openableLink(node.link)}
              {@const host = link ? hostOf(link) : null}
              {@const parent = node.children > 0}
              {@const isFolded = foldedIndices.has(node.index)}
              <li
                class="point"
                class:optional={node.optional === true}
                style:--depth={node.depth}
                data-point={node.key ?? `#${node.index}`}
                data-index={node.index}
                data-state={node.derived}
              >
                <div class="row">
                  {#if parent}
                    <button
                      type="button"
                      class="fold"
                      aria-expanded={!isFolded}
                      aria-label={t(isFolded ? 'paths.unfold' : 'paths.fold', { label })}
                      onclick={() => toggleFold(node)}><span aria-hidden="true">{isFolded ? '▸' : '▾'}</span></button
                    >
                  {:else}
                    <span class="fold-space" aria-hidden="true"></span>
                  {/if}

                  {#if isMarkable(node) && node.state}
                    <button
                      type="button"
                      class="mark {node.derived}"
                      aria-label={t('paths.mark', {
                        label,
                        state: stateWord(node.derived),
                        next: t(clickedState(node.state) === 'learned' ? 'paths.next.learned' : 'paths.next.open'),
                      })}
                      aria-disabled={busy ? 'true' : undefined}
                      onclick={() => clickMark(node)}><span aria-hidden="true">{MARKS[node.derived]}</span></button
                    >
                  {:else}
                    <!-- A parent has no mark of its own, a promoted point is the task's: the state is shown, not set. -->
                    <span class="mark shown {node.derived}" class:parent title={stateWord(node.derived)}>
                      <span aria-hidden="true">{MARKS[node.derived]}</span><span class="sr-only">{stateWord(node.derived)}</span>
                    </span>
                  {/if}

                  <span class="label">
                    {#if link}
                      <a href={link} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" aria-label={t('paths.link_of', { label })}>{label}</a
                      >{#if host}<span class="host">{` (${markHidden(host)})`}</span>{/if}
                    {:else if !parent}
                      <button type="button" class="link title-open" aria-haspopup="dialog" aria-label={inner ? label : undefined} onclick={() => openExercise(node)}
                        >{rowText}</button
                      >
                    {:else}
                      {rowText}
                    {/if}
                    {#if parent}<span class="count">{progressText(node.progress)}</span
                      >{#if node.optional_progress}<span class="count optional-count" data-optional-count
                          >{` · ${optionalText({ progress: node.optional_progress })}`}</span
                        >{/if}{/if}
                  </span>
                  {#if optionalStarts.has(node.index)}
                    <!-- a button as the kit's Info button: the hint popup shows the meaning (hover, focus, a tap), and it is the
                         badge's one description for a screen reader -->
                    <button
                      type="button"
                      class="optional-point"
                      data-hint={t('paths.optional.badge_title')}
                      data-hint-own
                      aria-describedby="{uid}-optional-meaning"
                      data-optional-point>{t('paths.optional.badge')}</button
                    >
                  {/if}
                  {#if node.safety && !parent}
                    <span class="safety-point"><span aria-hidden="true">⚠</span> {ts('paths.safety.badge')}</span>
                  {/if}
                  {#if node.h || node.done_h !== undefined}
                    <span class="hours-point" data-hours>{pointHours(app.lang, node)}</span>
                  {/if}
                  {#if game && !parent && node.xp !== undefined}
                    <span class="xp-point" data-xp={node.xp}>{t(node.xp_from === 'task' ? 'paths.xp.from_task' : 'paths.xp.point', { n: node.xp })}</span>
                  {/if}

                  {#if node.promoted}
                    {@const task = promotedTask(node.promoted)}
                    <span class="promoted">
                      {#if task}
                        <button type="button" class="link" aria-label={t('paths.promoted.open', { id: node.promoted })} onclick={() => app.reveal(node.promoted!)}
                          >{t('paths.promoted', { id: node.promoted })}</button
                        >
                        <span class="status">{t(`status.${task.status}` as Key)}</span>
                      {:else}
                        <span>{t('paths.promoted', { id: node.promoted })}</span>
                        <span class="status">{node.closed ? `${t('paths.promoted.finished')} · ${stateWord(node.derived)}` : stateWord(node.derived)}</span>
                      {/if}
                    </span>
                  {/if}

                  {#if choicesOf(node).length > 0}
                    <ChoiceMenu
                      label={t('paths.more', { label })}
                      short={t('paths.menu')}
                      choices={choicesOf(node)}
                      disabled={busy}
                      name="point"
                      onblocked={(choice) => {
                        if (choice.reason) app.tell('error', 'paths.note.read_only');
                      }}
                    />
                  {/if}
                </div>

                {#if inner}
                  <div class="links"><PointLinks {app} links={inner.links} {label} from={{ kind: 'path', id: doc.path.id, point: node.index, etag: doc.path.etag }} /></div>
                {/if}

                {#if node.image && images}
                  <div class="point-image">
                    <AssetImg {images} file={node.image} alt={labelText(node)} missing={t('image.missing')} onopen={view} />
                  </div>
                {/if}
                {#if node.reason}
                  <p class="reason">{t(node.state === 'blocked' ? 'paths.key' : 'paths.reason', { reason: markHidden(node.reason) })}</p>
                {/if}
                {#if node.note && !editingOf(node, 'note') && !hasBlock(node.note)}
                  <p class="note" aria-label={t('paths.note_of', { label })}>{markHidden(node.note)}</p>
                {/if}

                {#if confirming && confirming.id === idOf(node)}
                  {@const closing = confirming.state === 'seen' ? 'seen' : 'learned'}
                  <div class="edit safety-ask" role="group" aria-labelledby="safety-ask-{node.index}">
                    <p id="safety-ask-{node.index}">
                      <span aria-hidden="true">⚠</span>
                      {ts('paths.safety.ask', { label, state: ts(`paths.safety.state.${closing}`) })}
                    </p>
                    <span class="buttons">
                      <button type="button" class="primary" aria-disabled={busy ? 'true' : undefined} onclick={() => confirmSafety(node)}
                        >{ts('paths.safety.yes')}</button
                      >
                      <button
                        type="button"
                        id="safety-no-{node.index}"
                        onclick={() => cancelSafety(node)}
                        onkeydown={(e) => {
                          if (e.key === 'Escape') cancelSafety(node);
                        }}>{ts('paths.safety.no')}</button
                      >
                    </span>
                  </div>
                {/if}
                {#if editing && editingOf(node, 'reason') && editing.state}
                  <form
                    class="edit"
                    data-hint={t('hint.form.paths.reason')}
                    onsubmit={(e) => {
                      e.preventDefault();
                      saveReason(node);
                    }}
                  >
                    <label for="reason-{node.index}">{t(`paths.reason.${editing.state}` as Key)}</label>
                    <input spellcheck="true"
                      id="reason-{node.index}"
                      type="text"
                      aria-required="true"
                      maxlength={REASON_MAX}
                      bind:value={draft}
                      aria-invalid={editing.missing ? 'true' : undefined}
                      aria-describedby={editing.missing ? `reason-missing-${node.index}` : undefined}
                      onkeydown={(e) => {
                        if (e.key === 'Escape') closeField(node);
                      }}
                    />
                    {#if editing.missing}<span id="reason-missing-{node.index}" class="missing" role="alert">{t('paths.reason.required')}</span>{/if}
                    <span class="buttons">
                      <button type="submit" class="primary">{t('paths.reason.save')}</button>
                      <button type="button" onclick={() => closeField(node)}>{t('paths.reason.cancel')}</button>
                    </span>
                  </form>
                {:else if editingOf(node, 'note')}
                  <form
                    class="edit"
                    data-hint={t('hint.form.paths.note')}
                    onsubmit={(e) => {
                      e.preventDefault();
                      saveNote(node);
                    }}
                  >
                    <label for="note-{node.index}">{t('paths.note_of', { label })}</label>
                    <textarea spellcheck="true"
                      id="note-{node.index}"
                      rows="3"
                      bind:value={draft}
                      onkeydown={(e) => {
                        if (e.key === 'Escape') closeField(node);
                      }}
                    ></textarea>
                    <span class="buttons">
                      <button type="submit" class="primary">{t('paths.note.save')}</button>
                      <button type="button" onclick={() => closeField(node)}>{t('paths.note.cancel')}</button>
                    </span>
                  </form>
                {:else if editing && editingOf(node, 'task_xp')}
                  <form
                    class="edit"
                    data-hint={t('hint.form.paths.task_xp')}
                    onsubmit={(e) => {
                      e.preventDefault();
                      saveTaskXp(node);
                    }}
                  >
                    <label for="task-xp-{node.index}">{t('paths.task_xp.label', { id: node.promoted ?? '' })}</label>
                    <input spellcheck="false"
                      id="task-xp-{node.index}"
                      type="text"
                      inputmode="numeric"
                      maxlength="6"
                      bind:value={draft}
                      aria-invalid={editing.missing ? 'true' : undefined}
                      aria-describedby={editing.missing ? `task-xp-invalid-${node.index}` : undefined}
                      onkeydown={(e) => {
                        if (e.key === 'Escape') closeField(node);
                      }}
                    />
                    {#if editing.missing}<span id="task-xp-invalid-{node.index}" class="missing" role="alert">{t('paths.xp.invalid')}</span>{/if}
                    <span class="buttons">
                      <button type="submit" class="primary">{t('paths.xp.save')}</button>
                      <button type="button" onclick={() => closeField(node)}>{t('paths.xp.cancel')}</button>
                    </span>
                  </form>
                {:else if editing && editingOf(node, 'xp')}
                  <form
                    class="edit"
                    data-hint={t('hint.form.paths.xp')}
                    onsubmit={(e) => {
                      e.preventDefault();
                      saveXp(node);
                    }}
                  >
                    <label for="xp-{node.index}">{t('paths.xp.label', { label })}</label>
                    <input spellcheck="false"
                      id="xp-{node.index}"
                      type="text"
                      inputmode="numeric"
                      maxlength="6"
                      bind:value={draft}
                      aria-invalid={editing.missing ? 'true' : undefined}
                      aria-describedby={editing.missing ? `xp-invalid-${node.index}` : undefined}
                      onkeydown={(e) => {
                        if (e.key === 'Escape') closeField(node);
                      }}
                    />
                    {#if editing.missing}<span id="xp-invalid-{node.index}" class="missing" role="alert">{t('paths.xp.invalid')}</span>{/if}
                    <span class="buttons">
                      <button type="submit" class="primary">{t('paths.xp.save')}</button>
                      <button type="button" onclick={() => closeField(node)}>{t('paths.xp.cancel')}</button>
                    </span>
                  </form>
                {/if}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
      {/snippet}
    </ListContent>
  {/if}
  {#if assetOwner !== null}
    <Lazy
      {app}
      load={() => import('./RecordingPlayer.svelte')}
      when={playerWanted}
      extra={{ kind: 'path' as const, owner: assetOwner, place: playing, onclose: () => (playing = null) }}
    />
  {/if}
  <ImageViewer image={viewing} close={() => (viewing = null)} label={{ close: t('image.close'), view: t('image.view'), window: t('image.window') }} />
</section>

<style>
  .paths {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .intro .head,
  .tools {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  h2,
  h3 {
    margin: 0;
  }
  .cover :global(.picture) {
    max-height: 10rem;
    border-radius: var(--radius);
  }
  .point-image {
    margin: 0.2rem 0 0.3rem calc(var(--depth, 0) * 1.2rem + 3rem);
  }
  .point-image :global(.picture) {
    max-height: 16rem;
  }
  .level {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  .levels-open,
  .head-open,
  .levels-edit h4,
  .head-edit h4 {
    margin: 0;
  }
  .levels-edit,
  .head-edit {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    border-top: 1px solid var(--border);
    padding-top: 0.4rem;
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: 0.4rem;
    list-style: none;
    padding: 0;
    margin: 0.3rem 0;
  }
  .badges li:not(.reached) {
    opacity: 0.4;
    filter: grayscale(1);
  }
  .none,
  .summary,
  .figures,
  .count,
  .sub,
  .status,
  .text-cut,
  .busy,
  .host {
    color: var(--muted);
  }
  .point.optional .label {
    color: var(--muted);
  }
  .optional-point {
    flex: none;
    background: none;
    font: inherit;
    cursor: help;
    color: var(--muted);
    font-size: 0.85em;
    border: 1px solid var(--line);
    border-radius: 0.6em;
    padding: 0 0.4em;
  }
  .safety-point {
    color: var(--warn);
    font-weight: 600;
    font-size: 0.9em;
  }
  button:not(.link):not(.pick):not(.optional-point) {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    min-height: 2rem;
    cursor: pointer;
  }
  button:disabled,
  button[aria-disabled='true'] {
    cursor: default;
    opacity: 0.6;
  }
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .list li + li {
    margin-top: 0.3rem;
  }
  .list li.group + li.group {
    margin-top: 0.8rem;
  }
  .group summary {
    cursor: pointer;
    padding-block: 0.2rem;
  }
  .group summary .name {
    font-weight: 600;
  }
  .group summary .sub {
    display: block;
    font-size: 0.85em;
  }
  .group ul {
    margin: 0.3rem 0 0;
    padding-inline-start: 0.8rem;
  }
  .project-page {
    margin: 0.3rem 0 0 0.8rem;
    font-size: 0.85em;
  }
  .pick {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.15rem;
    width: 100%;
    text-align: left;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.45rem 0.6rem;
    font: inherit;
    cursor: pointer;
  }
  .pick.chosen {
    border-color: var(--accent);
    box-shadow: inset 3px 0 0 var(--accent);
  }
  .pick .name {
    font-weight: 600;
  }
  .pick .sub {
    font-size: 0.85em;
  }
  .path {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .progress {
    display: flex;
    height: 0.7rem;
    border-radius: var(--radius-pill);
    overflow: hidden;
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .part {
    flex-basis: 0;
  }
  .part.learned {
    background: var(--ok);
  }
  .part.seen {
    background: var(--accent);
  }
  .part.dropped {
    background: var(--muted);
  }
  .part.open {
    background: var(--surface);
  }
  .figures,
  .problems,
  .conflict,
  .summary,
  .due-day,
  .level,
  .reward {
    margin: 0;
  }
  .due-day.past {
    color: var(--warn);
  }
  .xp {
    height: 0.45rem;
    border-radius: var(--radius-pill);
    overflow: hidden;
    background: var(--surface);
    border: 1px solid var(--border);
  }
  .xp .fill {
    display: block;
    height: 100%;
    background: var(--accent);
  }
  .level {
    font-weight: 600;
  }
  .reward {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .schedule summary {
    cursor: pointer;
  }
  .hours-point,
  .xp-point {
    flex: none;
    color: var(--muted);
    font-size: 0.85em;
  }
  .conflict {
    color: var(--bad);
  }
  .problems {
    color: var(--warn);
  }
  .problems summary {
    cursor: pointer;
  }
  .problems ul {
    overflow-wrap: anywhere;
    margin: 0.3rem 0 0;
    padding-inline-start: 1.2rem;
    color: var(--text);
  }
  .problems .where {
    color: var(--muted);
    margin-inline-end: 0.4rem;
  }
  .point {
    padding-left: calc(var(--depth) * 1.4rem);
    border-bottom: 1px solid var(--border);
    padding-block: 0.2rem;
  }
  .row {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.4rem;
    min-height: 2.2rem;
  }
  /* The menu of a point: there for the pointer over its row, for the focus inside the row and while it is open; else
     only its place is kept (opacity, not display), so nothing moves when it shows. A touch screen has no pointer to rest
     on a row, and a device with a finger and a mouse may be used with the finger: always there. */
  .row > :global([data-choice='point']) {
    opacity: 0;
  }
  .row:hover > :global([data-choice='point']),
  .row:focus-within > :global([data-choice='point']),
  .row > :global([data-choice='point'][open]) {
    opacity: 1;
  }
  @media (hover: none), (any-pointer: coarse) {
    .row > :global([data-choice='point']) {
      opacity: 1;
    }
  }
  .fold,
  .fold-space,
  .mark {
    flex: none;
    width: 2rem;
    height: 2rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 0;
    font-weight: 700;
  }
  button.fold {
    border-color: transparent;
    background: none;
  }
  .mark.shown {
    border: 1px dashed var(--border);
    border-radius: var(--radius);
  }
  .mark.learned {
    color: var(--ok);
  }
  .mark.blocked {
    color: var(--bad);
  }
  .mark.seen,
  .mark.partial {
    color: var(--accent);
  }
  .mark.dropped {
    color: var(--muted);
  }
  .label {
    flex: 1 1 12rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .point[data-state='dropped'] .label {
    text-decoration: line-through;
  }
  .title-open {
    font: inherit;
    text-align: start;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
    text-decoration: underline dotted;
    text-underline-offset: 0.2em;
  }
  .label a {
    color: var(--accent);
  }
  .count {
    margin-left: 0.4rem;
    font-size: 0.85em;
  }
  /* the optional points below a parent, apart from its count (capability `optional_node_progress`) */
  .optional-count {
    margin-left: 0;
    color: var(--muted);
  }
  .promoted {
    display: inline-flex;
    gap: 0.4rem;
    align-items: baseline;
  }
  .reason,
  .note,
  .links {
    margin: 0 0 0.2rem calc(4.4rem + 0.8rem);
  }
  .reason {
    color: var(--muted);
    font-size: 0.9em;
  }
  .note {
    white-space: pre-wrap;
    border-left: 3px solid var(--border);
    padding-left: 0.5rem;
  }
  .edit {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    margin: 0.2rem 0 0.4rem calc(4.4rem + 0.8rem);
    max-width: 40rem;
  }
  .edit input,
  .edit textarea {
    font: inherit;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.4rem;
  }
  .missing {
    color: var(--bad);
  }
  .buttons {
    display: flex;
    gap: 0.4rem;
  }
  @media (pointer: coarse) {
    .fold,
    .fold-space,
    .mark,
    button:not(.link):not(.pick):not(.optional-point) {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
    .optional-point {
      min-height: 1.5rem;
    }
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    white-space: nowrap;
    @supports (clip: rect(0 0 0 0)) {
      clip: rect(0 0 0 0);
    }
  }
</style>
