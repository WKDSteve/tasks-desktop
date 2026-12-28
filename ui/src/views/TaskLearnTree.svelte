<script lang="ts">
  // The section "Lernpunkte" of the detail of a task: the learning tree of its own file, `## Lernpunkte` (a point
  // promoted from a path brings its subtree there, and the task can promote on). The engine reads it (`task_tree`) and
  // judges every write (`node_set`, `promote` with the task as the container); the page draws the points and sends what
  // the person chose. The marks, the menu, the reason, the note and the words are those of the view of the learning
  // paths (lib/paths.ts, ChoiceMenu, the keys `paths.*`); what only a path has (XP, levels, images, a point under
  // `{safety}` that is to be closed) stays there. Loaded only for a task whose text has the section (`Detail.svelte`,
  // a chunk of its own; its few words stand here, not in the language files).
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import type { PathNode, PathProgress, TaskTree } from '../lib/contract';
  import { markHidden } from '../lib/text';
  import ChoiceMenu, { type Choice } from 'appkit-ui/ChoiceMenu.svelte';
  import PointLinks from './PointLinks.svelte';
  import {
    clickedState,
    cleanNote,
    cleanReason,
    isMarkable,
    labelText,
    pointLinks,
    MENU_STATES,
    needsReason,
    noteOp,
    openableLink,
    promoteOp,
    REASON_MAX,
    stateOp,
    type PointState,
  } from '../lib/paths';

  let { app, task }: { app: App; task: { id: string; title?: string } } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const words = $derived(
    app.lang === 'de'
      ? { title: 'Lernpunkte', failed: 'Die Lernpunkte konnten nicht gelesen werden.' }
      : { title: 'Learning points', failed: 'The learning points could not be read.' },
  );
  const MARKS: Record<PathNode['derived'], string> = { open: ' ', learned: '✓', seen: '~', dropped: '–', blocked: '!', partial: '◐' };

  let doc = $state<TaskTree | null>(null);
  let failed = $state(false);
  // Each question has a number: an answer that comes after another was asked is dropped.
  let asked = 0;
  async function read(id: string): Promise<void> {
    const mine = ++asked;
    try {
      const answer = await app.taskTree(id);
      if (mine !== asked) return;
      doc = answer;
      // A form stays only while its point is where it was (a read may have moved the points: a promotion, a write of
      // another program), else its text would land at another point.
      if (editing && !answer.nodes.some((n) => n.index === editing!.index && pointId(n) === editing!.point)) editing = null;
      failed = false;
    } catch {
      if (mine !== asked) return;
      // The tree on screen stays (a short fault is no reason to lose a form); the page says it could not read.
      failed = true;
    }
  }
  // Read when the section opens, after every write (app.writes) and when the hub tells of a change (the snapshot's rev).
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    const id = task.id;
    untrack(() => void read(id));
  });

  type Editing = { kind: 'reason'; index: number; point: string; state: PointState } | { kind: 'note'; index: number; point: string };
  /** What names a point besides its place: its key, else its text (the place alone moves when points are added above). */
  const pointId = (node: PathNode): string => node.key ?? `#${node.label}`;
  let editing = $state<Editing | null>(null);
  let draft = $state('');
  let problem = $state('');
  const busy = $derived(app.saving || app.locked);

  const shown = (node: PathNode): string => markHidden(labelText(node));
  const stateWord = (state: PathNode['derived']): string => t(`paths.state.${state}` as Key);
  const progressText = (p: PathProgress): string => t('paths.progress', { learned: p.learned, seen: p.seen, dropped: p.dropped, open: p.open });

  async function send(op: Parameters<App['write']>[0][number]): Promise<void> {
    if (busy) return;
    await app.write([op]);
  }
  function clickMark(node: PathNode): void {
    if (!doc || !node.state || busy) return;
    void send(stateOp(task.id, doc.etag, node, clickedState(node.state)));
  }
  function pick(node: PathNode, state: PointState): void {
    if (!doc) return;
    if (needsReason(state)) {
      editing = { kind: 'reason', index: node.index, point: pointId(node), state };
      draft = '';
      problem = '';
      return;
    }
    void send(stateOp(task.id, doc.etag, node, state));
  }
  function editNote(node: PathNode): void {
    editing = { kind: 'note', index: node.index, point: pointId(node) };
    draft = node.note ?? '';
    problem = '';
  }
  function saveReason(node: PathNode, state: PointState): void {
    if (!doc) return;
    const reason = cleanReason(draft);
    if (reason === null) {
      problem = t('paths.reason.required');
      return;
    }
    editing = null;
    void send(stateOp(task.id, doc.etag, node, state, reason));
  }
  function saveNote(node: PathNode): void {
    if (!doc) return;
    editing = null;
    void send(noteOp(task.id, doc.etag, node, cleanNote(draft)));
  }
  function choicesOf(node: PathNode): Choice[] {
    const out: Choice[] = [];
    if (isMarkable(node)) {
      if (node.state !== 'open') out.push({ id: 'open', label: t('paths.menu.open'), onselect: () => pick(node, 'open') });
      for (const state of MENU_STATES) {
        if (state === node.state && !needsReason(state)) continue;
        // A point under `{safety}` is closed in the view of the learning paths, where the warning is asked first.
        if (node.safety && (state === 'learned' || state === 'seen')) continue;
        out.push({ id: state, label: t(`paths.menu.${state}` as Key), onselect: () => pick(node, state) });
      }
    }
    if (node.promoted === undefined) {
      out.push({ id: 'note', label: t(node.note ? 'paths.note.edit' : 'paths.note.add'), onselect: () => editNote(node) });
      out.push({
        id: 'promote',
        label: t('paths.promote_of', { label: shown(node) }),
        onselect: () => {
          if (doc) void send(promoteOp(task.id, doc.etag, node));
        },
      });
    }
    return out;
  }
  const reasonWord = (state: PointState): string => t(`paths.reason.${state === 'learned' || state === 'open' ? 'seen' : state}` as Key);
  const focusOnOpen = (el: HTMLElement) => el.focus();
</script>

{#if !(doc !== null && !doc.has_tree)}
<section class="learn" data-task-tree aria-labelledby="task-learn-title">
  <h3 id="task-learn-title">{words.title}</h3>
  {#if failed}
    <p class="warn" role="alert">{words.failed}</p>
  {/if}
  {#if doc === null}
    {#if !failed}<p class="muted">{t('paths.loading')}</p>{/if}
  {:else if doc.has_tree}
    <p class="muted" data-progress>{progressText(doc.progress)}</p>
    {#if doc.tree_problems.length > 0}
      <p class="warn" role="note" data-tree-problems>{t(doc.tree_problems.length === 1 ? 'paths.problems_one' : 'paths.problems', { n: doc.tree_problems.length })}</p>
    {/if}
    <ul class="tree" aria-label={t('paths.tree', { title: markHidden(task.title ?? task.id) })}>
      {#each doc.nodes as node (node.index)}
        {@const label = shown(node)}
        {@const inner = pointLinks(node)}
        <!-- The engine's `link` is the first link of the label: a label with links inside shows them all below it. -->
        {@const link = inner ? null : openableLink(node.link)}
        {@const parent = node.children > 0}
        <li class="point" style:--depth={node.depth} data-point={node.key ?? `#${node.index}`} data-state={node.derived}>
          <div class="row">
            {#if isMarkable(node) && node.state && !node.safety}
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
              <!-- A parent has no mark of its own, a promoted point is its task's, a point under `{safety}` is closed in the paths view. -->
              <span class="mark shown {node.derived}" title={stateWord(node.derived)}>
                <span aria-hidden="true">{MARKS[node.derived]}</span><span class="sr-only">{stateWord(node.derived)}</span>
              </span>
            {/if}
            <span class="label">
              {#if link}<a href={link} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer" aria-label={t('paths.link_of', { label })}>{label}</a
                >{:else if inner}{inner.text !== '' ? markHidden(inner.text) : t('paths.links.count', { n: inner.links.length })}{:else}{label}{/if}
              {#if parent}<span class="count">{progressText(node.progress)}</span>{/if}
            </span>
            {#if node.promoted}
              {@const made = app.tasks.find((x) => x.id === node.promoted)}
              {#if made}
                <button type="button" class="link" aria-label={t('paths.promoted.open', { id: node.promoted })} onclick={() => app.reveal(node.promoted!)}
                  >{t('paths.promoted', { id: node.promoted })}</button
                >
                <span class="count">{t(`status.${made.status}` as Key)}</span>
              {:else}
                <!-- A task that is finished (or not in this vault) is not in the list: nothing to open. -->
                <span>{t('paths.promoted', { id: node.promoted })}</span>
                <span class="count">{node.closed ? `${t('paths.promoted.finished')} · ${stateWord(node.derived)}` : stateWord(node.derived)}</span>
              {/if}
            {/if}
            {#if choicesOf(node).length > 0}
              <ChoiceMenu label={t('paths.more', { label })} short={t('paths.menu')} choices={choicesOf(node)} disabled={busy} name="task-point" onblocked={() => {}} />
            {/if}
          </div>
          {#if inner}
            <div class="links"><PointLinks {app} links={inner.links} {label} from={{ kind: 'task', id: task.id, point: node.index, etag: doc.etag }} /></div>
          {/if}
          {#if node.reason}
            <p class="reason">{t(node.state === 'blocked' ? 'paths.key' : 'paths.reason', { reason: markHidden(node.reason) })}</p>
          {/if}
          {#if node.note && !(editing?.kind === 'note' && editing.index === node.index)}
            <p class="note" aria-label={t('paths.note_of', { label })}>{markHidden(node.note)}</p>
          {/if}
          {#if editing?.kind === 'reason' && editing.index === node.index}
            {@const state = editing.state}
            <div class="edit" role="group" aria-label={label}>
              <label data-hint={t('hint.form.paths.reason')}>
                {reasonWord(state)}
                <input
                  type="text"
                  spellcheck="true"
                  maxlength={REASON_MAX}
                  bind:value={draft}
                  use:focusOnOpen
                  onkeydown={(e) => {
                    if (e.key === 'Enter') saveReason(node, state);
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      editing = null;
                    }
                  }}
                />
              </label>
              {#if problem}<p class="warn" role="alert">{problem}</p>{/if}
              <button type="button" onclick={() => saveReason(node, state)}>{t('paths.reason.save')}</button>
              <button type="button" onclick={() => (editing = null)}>{t('paths.reason.cancel')}</button>
            </div>
          {/if}
          {#if editing?.kind === 'note' && editing.index === node.index}
            <div class="edit" role="group" aria-label={label}>
              <label data-hint={t('hint.form.paths.note')}>
                {t('paths.note_of', { label })}
                <textarea
                  spellcheck="true"
                  rows="3"
                  bind:value={draft}
                  use:focusOnOpen
                  onkeydown={(e) => {
                    if (e.key === 'Escape') {
                      e.stopPropagation();
                      editing = null;
                    }
                  }}
                ></textarea>
              </label>
              <button type="button" onclick={() => saveNote(node)}>{t('paths.note.save')}</button>
              <button type="button" onclick={() => (editing = null)}>{t('paths.note.cancel')}</button>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
{/if}

<style>
  .learn {
    margin-top: 0.8rem;
  }
  .tree {
    list-style: none;
    margin: 0;
    padding: 0;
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
  .label {
    overflow-wrap: anywhere;
  }
  .count,
  .reason,
  .note {
    color: var(--muted);
  }
  .reason,
  .note,
  .links,
  .edit {
    margin: 0.2rem 0 0.2rem 2.4rem;
  }
  .edit {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 0.4rem;
  }
  .edit label {
    display: grid;
    gap: 0.2rem;
  }
  .warn {
    color: var(--warn);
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
  @media (pointer: coarse) {
    .mark,
    button:not(.link) {
      min-width: 2.75rem;
      min-height: 2.75rem;
    }
  }
</style>
