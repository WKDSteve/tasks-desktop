<script lang="ts">
  import ClaimPlace from './ClaimPlace.svelte';
  import { machineRows } from '../lib/machines';
  import ClaimTag from './ClaimTag.svelte';
  import { agentJob, claimClass, shownStatus } from '../lib/claims';
  import { contextTarget } from 'appkit-ui/contextmenu';
  import { tagTarget } from '../lib/context';
  import { ownTags } from '../lib/tagging';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { formatNumber, hintOf, labelOf, translate, type Key } from '../lib/i18n';
  import { areaLabel } from '../lib/filter';
  import { openBlankTab } from '../lib/agentDashboard';
  import { loadMarkdown } from './markdownLoader';
  import { hasFence, loadHighlight } from './highlightLoader';
  import { editableBody, hasHidden, markHidden, MAX_BODY_EDIT } from '../lib/text';
  import { REMIND_CHOICES } from '../lib/remind';
  import { REPEAT_FROMS } from '../lib/next';
  import { discardAsk, intervalsOf, pathOfRef, roundOf, waitsFor } from '../lib/routine';
  import { shownTask } from '../lib/drafts';
  import { classChange as classChangeOf } from '../lib/bulk';
  import { copyText } from '../lib/exportDom';
  import { kindOfFile } from '../lib/capture';
  import { loadAttachBar, loadBoardFiles } from './attachLoader';
  import Lazy from './Lazy.svelte';
  import { askFor, type RecordingAsk } from '../lib/recordingAsk';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import { Incomplete, invalidAttrs } from '../lib/incomplete.svelte';
  import PickField from './PickField.svelte';
  import TouchesPick from './TouchesPick.svelte';
  import { touchesOf, touchesToWrite, touchOptions } from '../lib/touches';
  import { phaseOptions, planOptions, projectOptions } from '../lib/picker';
  import {
    badLink,
    badTag,
    isWebLink,
    listEditable,
    oneLine,
    parseList,
    parseTags,
    severityApplies,
    tagsChanged,
    tagsText,
    categoriesShown,
    categoriesToWrite,
    categoryDerived,
    stepTitle,
  } from '../lib/fields';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import { parseSheets } from '../lib/sheets';
  import { AssetImages } from '../lib/assetImages.svelte';
  import { shownIcon } from '../lib/icons';
  import { lacksAlt } from '../lib/images';
  import { hasLearnSection } from '../lib/paths';
  import AssetImg from './AssetImg.svelte';
  import ImageViewer from './ImageViewer.svelte';
  import ItemIcon from './ItemIcon.svelte';
  import CopyAs from './CopyAs.svelte';
  import DetailSection from './DetailSection.svelte';

  let { app, docked = false }: { app: App; docked?: boolean } = $props();
  // The detail can stand twice at once (the float and the side): each has its own list of the reasons.
  const uid = $props.id();
  const waitsList = `waits-keys-${uid}`;

  const t = (key: Key, params: Record<string, string | number> = {}) =>
    translate(app.lang, key, params);

  const task = $derived(app.selected);
  const detail = $derived(app.detail);
  const body = $derived(detail.state === 'ok' ? detail.doc.body : '');
  let raw = $state(false);
  // The images below `assets/` of a task in its folder form: one store per task, given back when another is shown.
  const assetOwner = $derived(task?.folder ? task.id : null);
  let images = $state<AssetImages | null>(null);
  $effect(() => {
    const id = assetOwner;
    if (id === null) {
      images = null;
      return;
    }
    const store = new AssetImages((kind, owner, file, held) => app.asset(kind, owner, file, held), 'task', id, { recheckOnFront: true });
    images = store;
    return () => store.dispose();
  });
  // A new version of the task: an image that was missing is read again (put into its folder after it was shown).
  $effect(() => {
    const store = images;
    const etag = task?.etag;
    untrack(() => store?.refresh(etag));
  });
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
  // An image of the text, larger (a click on it).
  let viewing = $state<{ url: string; alt: string } | null>(null);
  const openImage = (_src: string, url: string, alt: string) => (viewing = { url, alt });
  const imageSource = $derived(images?.source(t('image.missing'), openImage));
  // The Markdown reader is a chunk of its own (`markdownLoader.ts`), fetched when the page is idle after its start; a
  // detail opened before it has come shows the text as written and draws it once the reader is there.
  let markdown = $state(loadMarkdown.loaded());
  $effect(() => {
    if (markdown || raw || body === '') return;
    loadMarkdown().then(
      (module) => (markdown = module),
      // The chunk did not come: the text stays as written, the next detail asks again.
      () => undefined,
    );
  });
  const blocks = $derived(raw || !markdown ? [] : markdown.parseMarkdown(body, { assets: images !== null, recordings: assetOwner !== null }));
  // The colours of a code block: the highlighter of the kit, loaded when the text has one.
  let highlighter = $state(loadHighlight.loaded());
  $effect(() => {
    if (highlighter || raw || !hasFence(body)) return;
    loadHighlight().then(
      (module) => (highlighter = module),
      () => undefined,
    );
  });
  const icon = $derived(
    task ? shownIcon({ kind: 'task', id: task.id, icon: task.icon, point: task.point, category: task.category }, app.pathIcons, app.categoryIcons) : null,
  );
  // A task of a learning point takes the icon of its path when it has none of its own: the paths are read once.
  $effect(() => {
    if (task?.point && !task.icon) app.wantPathIcons();
  });
  // The test sheets that name the task, as the last report of testing.nvim wrote them into its body (name, id, state).
  // Nothing is run from here.
  const sheets = $derived(parseSheets(body));
  // A Map, not an object: the state is text of the task, and `constructor` must not find a member of every object.
  const SHEET_STATES = new Map<string, Key>([
    ['red', 'detail.sheet.red'],
    ['stale', 'detail.sheet.stale'],
    ['never', 'detail.sheet.never'],
    ['inbox', 'detail.sheet.inbox'],
    ['manual', 'detail.sheet.manual'],
    ['green', 'detail.sheet.green'],
  ]);
  /** The state of a sheet in words; a state this page does not know is shown as written. */
  function sheetState(state: string | undefined): string {
    if (state === undefined) return t('detail.sheet.unknown');
    const key = SHEET_STATES.get(state);
    return key ? t(key) : state;
  }
  const byId = $derived(new Map(app.tasks.map((x) => [x.id, x] as const)));


  const unknown = '?';
  function show(value: string | number | undefined): string {
    return value === undefined ? unknown : String(value);
  }
  function statusOf(id: string): string {
    return labelOf(app.lang, 'status', byId.get(id)?.status);
  }
  /** Write a text field of the task when what was typed differs from what the file has; an empty text takes the key away. */
  function changeText(key: 'summary' | 'plan' | 'phase' | 'project', current: string | undefined, typed: string): void {
    if (!task) return;
    const next = typed.trim();
    if (next === (current ?? '')) return;
    void app.editField(task.id, key, next === '' ? null : next);
  }
  // The plan, the phase and the project are chosen from the engine's lists (its snapshot), not typed.
  const plans = $derived(app.snapshot?.plans ?? []);
  const NO_VALUE = 'none';
  const NEW_PLAN = 'new-plan';
  const planActions = $derived([
    { id: NO_VALUE, label: t('pick.plan.none') },
    ...(app.can('plan_new') && !app.readOnly ? [{ id: NEW_PLAN, label: t('pick.plan.new') }] : []),
  ]);
  /**
   * Another plan for the task: a phase of the old plan that the new one does not have goes in the same write (a phase
   * names a stage of its plan). Whether the plan takes the task is the engine's to say; its refusal is told.
   */
  function choosePlan(id: string, current: { plan?: string; phase?: string } | undefined, next: string | null): void {
    if ((current?.plan ?? null) === next) return;
    const phases = phaseOptions(plans.find((p) => p.id === next), app.tasks).map((o) => o.value);
    const patch: Record<string, string | null> = { plan: next };
    if (current?.phase && !phases.includes(current.phase)) patch.phase = null;
    void app.editFields(id, patch);
  }
  function planAction(id: string, current: { plan?: string; phase?: string; area: string }, action: string): void {
    if (action === NO_VALUE) choosePlan(id, current, null);
    else if (action === NEW_PLAN) {
      // The new plan is made in the task's area and given to the task once it is there; the phase then offers its own.
      app.openPlanWizard('plan', '', { area: current.area, then: (planId) => choosePlan(id, current, planId) });
    }
  }
  /** Write a list field (`after`, `refs`) when the typed list differs from the one the file has. */
  function changeList(key: 'after' | 'refs' | 'links' | 'code', current: readonly string[], typed: string): void {
    if (!task || !tagsChanged(current, typed)) return;
    const list = parseList(typed);
    if (key === 'links') {
      const notLink = badLink(list);
      if (notLink !== null) {
        app.tell('error', 'field.links_invalid', { link: notLink });
        return;
      }
    }
    void app.editField(task.id, key, list.length === 0 ? null : list);
  }
  /** The links the page may draw: http(s) only, whatever the file holds. */
  const webLinks = $derived((task?.links ?? []).filter(isWebLink));
  const steps = $derived(detail.state === 'ok' ? (detail.doc.steps ?? []) : []);
  const questions = $derived(detail.state === 'ok' ? (detail.doc.questions ?? []) : []);
  // A routine's finished rounds, newest first, as the engine found them in the Backlog (capability `rounds`).
  const rounds = $derived(detail.state === 'ok' ? detail.doc.rounds : undefined);

  // The line for the notes: kept while the task stays selected, emptied only when the engine wrote it.
  let note = $state('');
  // The line for a new step: as the note, emptied only when the engine wrote it.
  let newStep = $state('');
  // The reason for dropping the task: kept like the note, emptied only when the engine wrote it.
  let reason = $state('');
  // The step, the note and the reason say at their field when they are sent empty, with the focus there
  // (lib/incomplete.svelte.ts); their buttons are locked only while a write is on its way (`app.locked`).
  const incomplete = new Incomplete<'step' | 'note' | 'reason'>();
  const stepMissing = $derived(incomplete.missing('step', newStep));
  const noteMissing = $derived(incomplete.missing('note', note));
  const reasonMissing = $derived(incomplete.missing('reason', reason));
  // Discarding a routine ends it: it is asked once more, with the interval, before anything is written.
  let endingRoutine = $state(false);
  /** The question before discarding a routine: a ladder names its intervals and the round it is at. */
  const endRoutineAsk = $derived.by(() => {
    if (!task) return '';
    const ask = discardAsk(task);
    return t(ask.key, ask.params);
  });

  /** The link of the attached screenshot on the clipboard (the page may write it, never read it). */
  async function copyLink(link: string): Promise<void> {
    const ok = await copyText(navigator.clipboard, link);
    app.tell(ok ? 'ok' : 'error', ok ? 'attach.copied' : 'attach.copy_failed');
  }
  // The area the task is to move to and what the engine said a move there would do (a dry run, nothing written).
  let moveTo = $state('');
  let movePreview = $state<Awaited<ReturnType<App['previewMove']>> | null>(null);
  // The id as a value of its own: a refresh gives `task` a new object with the same id, and the draft must stay.
  const taskId = $derived(task?.id);
  // The text of the task being edited: a draft that stays until it is written or given up, and goes with the task.
  let editing = $state(false);
  let draft = $state('');
  // The version of the file the draft was started from: a change in between is a conflict, not overwritten.
  let draftEtag = $state<string | undefined>(undefined);
  // The text the draft started from: Escape gives up a draft that is as it was, never one that holds typing.
  let draftStart = '';
  $effect(() => {
    const id = taskId;
    const kept = untrack(() => app.takeDetailTexts(id));
    note = kept?.note ?? '';
    newStep = kept?.newStep ?? '';
    reason = kept?.reason ?? '';
    incomplete.reset();
    endingRoutine = false;
    moveTo = '';
    movePreview = null;
    editing = kept !== null && kept.edit !== null;
    draft = kept?.edit?.draft ?? '';
    draftStart = kept?.edit?.start ?? '';
    draftEtag = kept?.edit?.etag;
    // Another task, or another place (docked, float): what is typed and not written is kept for this one.
    return app.offerDetailTexts(() =>
      id === undefined ? null : { id, note, newStep, reason, edit: editing ? { draft, start: draftStart, etag: draftEtag } : null },
    );
  });
  function editBody(): void {
    if (detail.state !== 'ok') return;
    draft = detail.doc.body.trim();
    draftStart = draft;
    draftEtag = detail.doc.task.etag;
    editing = true;
  }
  async function saveBody(): Promise<void> {
    if (!task || detail.state !== 'ok') return;
    const id = task.id;
    if (!(await app.setBody(id, draft, draftEtag))) return;
    if (id === taskId) editing = false;
    else app.dropDetailText(id, 'edit');
  }
  // The data class of an area is what decides where its tasks may be kept: a move across classes is told.
  const classChange = $derived.by(() => {
    if (!task || moveTo === '') return null;
    const of = (name: string) => app.hubAreas.find((a) => a.name === name)?.data_class;
    return classChangeOf(of(task.area), of(moveTo));
  });
  async function checkMove(): Promise<void> {
    if (!task || moveTo === '') return;
    const id = task.id;
    const target = moveTo;
    const answer = await app.previewMove(id, target);
    // The person may have chosen another task or area meanwhile: a late answer is not shown for it.
    if (task?.id === id && moveTo === target) movePreview = answer;
  }
  async function doMove(): Promise<void> {
    if (!task || detail.state !== 'ok' || moveTo === '') return;
    if (await app.moveArea(task.id, moveTo, detail.doc.task.etag)) {
      moveTo = '';
      movePreview = null;
    }
  }
  /** `endRoutine` comes from the question's own button only: Enter in the box asks, a second Enter does not answer. */
  async function discard(endRoutine = false, root?: Element | null): Promise<void> {
    if (!task || detail.state !== 'ok') return;
    if (reason.trim() === '') return incomplete.show(root, 'reason');
    if (task.repeat && !endRoutine) {
      endingRoutine = true;
      return;
    }
    endingRoutine = false;
    const id = task.id;
    if (await app.discard(id, reason, detail.doc.task.etag, { endRoutine })) {
      if (id !== taskId) return app.dropDetailText(id, 'reason');
      reason = '';
      incomplete.reset('reason');
    }
  }
  /** `root` is the group of the field: an empty field is said there, and nothing is sent. */
  async function addStep(root: Element | null): Promise<void> {
    if (!task || detail.state !== 'ok') return;
    if (newStep.trim() === '') return incomplete.show(root, 'step');
    const id = task.id;
    if (await app.addSteps(id, [newStep.trim()], detail.doc.task.etag)) {
      // Another task was chosen meanwhile: its line is not this one's.
      if (id !== taskId) return app.dropDetailText(id, 'newStep');
      newStep = '';
      incomplete.reset('step');
    }
  }

  async function addNote(root: Element | null): Promise<void> {
    if (!task || detail.state !== 'ok') return;
    if (note.trim() === '') return incomplete.show(root, 'note');
    const id = task.id;
    if (await app.addNote(id, note, detail.doc.task.etag)) {
      if (id !== taskId) return app.dropDetailText(id, 'note');
      note = '';
      incomplete.reset('note');
    }
  }

  // A write makes the text fields read-only and disables the choices while it is under way, and draws the fields anew
  // when it has ended (the {#key} below): the field that had the focus loses it to the page, whose single keys (those
  // of the inbox, j and k under the float, c) would then act on what is typed next. The field the person is in is
  // followed as the focus moves (`data-field`), not taken when the write starts: one clicked or tabbed into meanwhile
  // is the one that gets the focus back. A field left for another control or for the page is not followed any more.
  /**
   * A date field writes when it is left, or on Enter: while a date is typed the browser passes through dates nobody
   * meant (the year 2027 is 0002, 0020, 0202 on its way, each one a valid date and a `change`). A `change` without a
   * key pressed since the field got the focus is the browser's calendar (or its clear button): that one writes at once.
   */
  const typedDates = new Set<string>();
  async function setDate(field: HTMLInputElement, id: string, key: 'due' | 'start'): Promise<void> {
    typedDates.delete(key);
    const before = app.tasks.find((x) => x.id === id);
    if (!before) return;
    const value = field.value;
    if (value === (shownTask(before, app.draftOf(id))[key] ?? '')) return;
    // A date the engine refused does not stay in the field: the fields are drawn anew after every write ({#key} below).
    await app.editField(id, key, value === '' ? null : value);
  }
  function onDateKey(event: KeyboardEvent, id: string, key: 'due' | 'start'): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!event.repeat) void setDate(event.currentTarget as HTMLInputElement, id, key);
      return;
    }
    if (event.key !== 'Tab' && event.key !== 'Shift' && event.key !== 'Escape') typedDates.add(key);
  }

  let root = $state<HTMLElement | undefined>();
  // Where the focus goes when Save or Discard of a draft is pressed and has nothing left to do (the button is disabled).
  let draftStatus = $state<HTMLElement | null>(null);
  const afterDraft = (): void => void tick().then(() => draftStatus?.focus());
  let followed: string | null = null;
  const fieldOf = (target: EventTarget | null): string | null =>
    target instanceof HTMLElement ? (target.dataset['field'] ?? null) : null;
  function focusIn(e: FocusEvent): void {
    followed = fieldOf(e.target);
  }
  function focusOut(e: FocusEvent): void {
    const left = e.target;
    const field = fieldOf(left);
    if (!(left instanceof HTMLElement) || field === null) return;
    const to = e.relatedTarget;
    if (to !== null) {
      // To another control: one outside the detail ends it. A field of the detail is followed at once: Tab writes the
      // field it leaves (change), and the write disables the choice it goes to before the focus lands there, so that
      // field never sees a focusin. Its focusin says the rest (a control that is no field: nothing is followed).
      if (!(to instanceof Node) || !root?.contains(to)) followed = null;
      else followed = fieldOf(to) ?? followed;
      return;
    }
    // To nowhere: a click on the page, or the field was taken away (drawn anew, disabled). Only the first is the
    // person's; the window losing the focus leaves the field the active element and is neither.
    queueMicrotask(() => {
      const gone = !left.isConnected || (left as HTMLInputElement).disabled;
      if (!gone && document.activeElement !== left && followed === field) followed = null;
    });
  }
  $effect(() => {
    // After a write has ended, and after the text of the task was read again (the lines below the fields).
    void app.writes;
    void detail.state;
    if (app.saving || !root || followed === null) return;
    const active = document.activeElement;
    if (active !== null && active !== document.body) return;
    const field = root.querySelector<HTMLElement>(`[data-field="${followed}"]`);
    if (field && !(field as HTMLInputElement).disabled) field.focus();
  });
  /**
   * Ctrl+S (Cmd+S) saves what is being edited in the detail: in the editor of the text, the text (in both modes); else,
   * with the option to save fields with a button, the draft of the task. The field being typed in is left first: its
   * `change` puts what was typed into the draft before the draft is written.
   */
  function saveKey(e: KeyboardEvent): void {
    if (!task || e.key.toLowerCase() !== 's' || !(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (editing && e.target instanceof HTMLElement && e.target.closest('.body-edit')) {
      e.preventDefault();
      // The focus stays in the editor while the text is written (it is only read only meanwhile, not disabled, which
      // would put the focus on the page: a second Ctrl+S would be the browser's, a refusal would leave the keys of
      // the page under the fingers); the editor closes when it was written.
      if (!app.locked) void saveBody();
      return;
    }
    if (app.saveMode !== 'manual') return;
    e.preventDefault();
    // Only a field of the draft is left (so that what was typed is in it); the text, a note or a reason being typed
    // keeps the focus, and is not saved by this key.
    const active = document.activeElement;
    const field = active instanceof HTMLElement && root?.contains(active) ? active.dataset['field'] : undefined;
    if (field) (active as HTMLElement).blur();
    if (app.saving) return;
    const id = task.id;
    void app.saveDraft(id).then(async () => {
      // Back into the field the key was pressed in (the fields were drawn anew): typing goes on there, not into the
      // single keys of the page.
      await tick();
      if (field && app.selectedId === id) root?.querySelector<HTMLElement>(`[data-field="${field}"]`)?.focus();
    });
  }
  // On the detail itself, not the page: a Ctrl+S elsewhere is the browser's (or nothing).
  $effect(() => {
    const at = root;
    if (!at) return;
    at.addEventListener('keydown', saveKey);
    return () => at.removeEventListener('keydown', saveKey);
  });

  /** A file is held over the card. */
  let dropping = $state(false);

  /** Only a file from outside: a card of the board that is dragged is none of this card's business. */
  function holdsFile(event: DragEvent): boolean {
    return app.canAttach && !app.locked && task !== null && (event.dataTransfer?.types.includes('Files') ?? false);
  }

  function onFileOver(event: DragEvent): void {
    if (!holdsFile(event)) return;
    event.preventDefault();
    dropping = true;
  }

  function onFileLeave(event: DragEvent): void {
    // Over a child of the card it is still over the card.
    if (!(event.relatedTarget instanceof Node && root?.contains(event.relatedTarget))) dropping = false;
  }

  function onFileDrop(event: DragEvent): void {
    dropping = false;
    if (!holdsFile(event) || !task) return;
    event.preventDefault();
    const files = event.dataTransfer?.files;
    if (files?.length !== 1) {
      app.tell('error', 'attach.one_file');
      return;
    }
    const file = files[0];
    if (file) void app.attachFile(task.id, file, kindOfFile(file));
  }
  /**
   * The link to the run of an agent: a plain click opens the dashboard signed in (the hub fetches a one-time ticket for
   * it); a click with a key held or the middle button is the browser's own, and opens the address as it is.
   */
  function openJob(event: MouseEvent, job: string): void {
    if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void app.openAgentJob(job, openBlankTab);
  }
</script>

<!-- Docked it stands in the panel of the frame, which is the landmark with its name. -->
<svelte:element
  this={docked ? 'div' : 'aside'}
  class="detail"
  data-task-detail
  class:docked
  role={docked ? 'group' : 'complementary'}
  class:dropping
  aria-label={docked ? undefined : t('detail.label')}
  bind:this={root}
  onfocusin={focusIn}
  onfocusout={focusOut}
  ondragover={onFileOver}
  ondragleave={onFileLeave}
  ondrop={onFileDrop}
>
  <!-- Only this part scrolls: the footer below it stays where it is in every host of the card. -->
  <div class="detail-body">
  {#if !task}
    <p class="muted">{t('detail.none')}</p>
  {:else}
    <!-- The icon stands beside the heading, not in it: the heading is the title alone (its name, the tests). -->
    <div class="title-line"><ItemIcon {app} shown={icon} size={20} /><h2 class="task-title">{markHidden(task.title)}</h2></div>
    {#if task.cover && images}
      <div class="cover">
        <AssetImg
          {images}
          file={task.cover}
          alt={t('image.cover_of', { title: task.title })}
          missing={t('image.missing')}
          onopen={(url, alt) => (viewing = { url, alt })}
        />
      </div>
    {/if}
    <p class="id" translate="no"><code translate="no">{task.id}</code></p>

    {#if task.problems.length > 0 || !task.valid}
      <div class="problems" role="alert">
        <h3>{t('detail.problems')}</h3>
        <ul>
          {#each task.problems as problem, i (i)}
            <li><code translate="no">{problem.code}</code> {markHidden(problem.msg)}</li>
          {/each}
        </ul>
      </div>
    {/if}

    {#if task.summary}<p>{markHidden(task.summary)}</p>{/if}

    {@const shown = shownTask(task, app.draftOf(task.id))}
    {@const cats = categoriesShown(app.ranges.categories, shown.category as string[] | undefined, shown.kind ?? '', shown.tags ?? [])}
    {@const pending = Object.keys(app.draftOf(task.id)).length}
    {#if app.saveMode === 'manual'}
      <!-- The fields are held until saved: what is held, and the two ways out of it. -->
      <div class="draft" role="group" aria-label={t('draft.label')}>
        <span class="muted" role="status" tabindex="-1" bind:this={draftStatus}>{pending > 0 ? t('draft.pending', { n: pending }) : t('draft.none')}</span>
        <button
          type="button"
          class="primary"
          data-hint={t('hint.ui.draft.save')}
          disabled={pending === 0 || app.locked}
          onclick={() => void app.saveDraft(task.id).then(afterDraft)}>{t('draft.save')}</button
        >
        <button
          type="button"
          class="quiet"
          data-hint={t('hint.ui.draft.discard')}
          disabled={pending === 0 || app.locked}
          onclick={() => {
            app.discardDraft(task.id);
            afterDraft();
          }}
          >{t('draft.discard')}</button
        >
      </div>
    {/if}
    <DetailSection {app} id="fields" label={t('detail.sec.fields')}>
    <!-- The fields with a text of their own each take a whole line (a title, a summary is seldom short); the choices
         from a few values share the lines between them, each at a width its values fit in. -->
    <div class="edit" role="group" aria-label={t('detail.edit')}>
      {#key `${task.id}:${app.writes}`}
      <label class="line" data-hint={t('hint.form.task.title_edit')}>
        <span>{t('field.title')}</span>
        <input spellcheck="true"
          type="text"
          value={shown.title}
          data-field="title"
          maxlength="300"
          readonly={app.locked}
          onchange={(e) => {
            const next = e.currentTarget.value.trim();
            if (next === shown.title) return;
            if (next === '') {
              app.tell('error', 'field.title_empty');
              e.currentTarget.value = shown.title;
              return;
            }
            void app.editField(shown.id, 'title', next);
          }}
        />
      </label>
      <label class="line" data-hint={hintOf(app.lang, 'hint.field', 'summary')}>
        <span>{t('field.summary')}</span>
        <!-- Several lines to read and write in; the engine keeps the summary as one line, so Enter writes it (as in a
             field of one line, the focus stays in it) and a line break that was pasted becomes a space. -->
        <textarea spellcheck="true"
          class="summary"
          rows="3"
          value={shown.summary ?? ''}
          data-field="summary"
          maxlength="1000"
          readonly={app.locked}
          onkeydown={(e) => {
            if (e.key === 'Enter' && !e.isComposing) {
              e.preventDefault();
              if (!app.saving) changeText('summary', shown.summary, oneLine(e.currentTarget.value));
            }
          }}
          onchange={(e) => changeText('summary', shown.summary, oneLine(e.currentTarget.value))}
        ></textarea>
      </label>
      <div class="picks">
        <label data-hint={hintOf(app.lang, 'hint.field', 'status')}>
          <span>{t('field.status')}</span>
          <select
            value={shown.status ?? ''}
            data-field="status"
            disabled={app.locked}
            onchange={(e) => void app.editField(shown.id, 'status', e.currentTarget.value)}
          >
            <!-- A status the file has and the engine does not name (an older engine) is shown as it is. -->
            {#if shown.status && !app.ranges.statuses.includes(shown.status)}
              <option value={shown.status}>{labelOf(app.lang, 'status', shown.status)}</option>
            {/if}
            {#each app.ranges.statuses as s (s)}
              <option value={s}>{labelOf(app.lang, 'status', s)}</option>
            {/each}
          </select>
        </label>
        <label data-hint={hintOf(app.lang, 'hint.field', 'prio')}>
          <span>{t('field.prio')}</span>
          <select
            value={shown.prio === undefined ? '' : String(shown.prio)}
            data-field="prio"
            disabled={app.locked}
            onchange={(e) =>
              void app.editField(
                shown.id,
                'prio',
                e.currentTarget.value === '' ? null : Number(e.currentTarget.value),
              )}
          >
            <option value="">{t('field.none')}</option>
            {#if shown.prio !== undefined && !app.ranges.prios.includes(shown.prio)}
              <option value={String(shown.prio)}>{shown.prio}</option>
            {/if}
            {#each app.ranges.prios as p (p)}
              <option value={String(p)}>{p}</option>
            {/each}
          </select>
        </label>
        <label data-hint={hintOf(app.lang, 'hint.field', 'actor')}>
          <span>{t('field.actor')}</span>
          <select
            value={shown.actor ?? ''}
            data-field="actor"
            disabled={app.locked}
            onchange={(e) =>
              void app.editField(shown.id, 'actor', e.currentTarget.value === '' ? null : e.currentTarget.value)}
          >
            <option value="">{t('field.none')}</option>
            {#if shown.actor && !app.ranges.actors.includes(shown.actor)}
              <option value={shown.actor}>{labelOf(app.lang, 'actor', shown.actor)}</option>
            {/if}
            {#each app.ranges.actors as a (a)}
              <option value={a}>{labelOf(app.lang, 'actor', a)}</option>
            {/each}
          </select>
        </label>
        <label data-hint={hintOf(app.lang, 'hint.field', 'kind')}>
          <span>{t('field.kind')}</span>
          <select
            value={shown.kind ?? ''}
            data-field="kind"
            disabled={app.locked}
            onchange={(e) =>
              void app.editField(shown.id, 'kind', e.currentTarget.value === '' ? null : e.currentTarget.value)}
          >
            <option value="">{t('field.none')}</option>
            {#each app.ranges.kinds as k (k)}
              <option value={k}>{k}</option>
            {/each}
          </select>
        </label>
        <label data-hint={hintOf(app.lang, 'hint.field', 'effort')}>
          <span>{t('field.effort')}</span>
          <select
            value={shown.effort ?? ''}
            data-field="effort"
            disabled={app.locked}
            onchange={(e) =>
              void app.editField(shown.id, 'effort', e.currentTarget.value === '' ? null : e.currentTarget.value)}
          >
            <option value="">{t('field.none')}</option>
            {#if shown.effort && !app.ranges.efforts.includes(shown.effort)}
              <option value={shown.effort}>{shown.effort}</option>
            {/if}
            {#each app.ranges.efforts as size (size)}
              <option value={size}>{size}</option>
            {/each}
          </select>
        </label>
        <label data-hint={hintOf(app.lang, 'hint.field', 'value')}>
          <span>{t('field.value')}</span>
          <select
            value={shown.value === undefined ? '' : String(shown.value)}
            data-field="value"
            disabled={app.locked}
            onchange={(e) =>
              void app.editField(
                shown.id,
                'value',
                e.currentTarget.value === '' ? null : Number(e.currentTarget.value),
              )}
          >
            <option value="">{t('field.none')}</option>
            {#each app.ranges.values as v (v)}
              <option value={String(v)}>{v}</option>
            {/each}
          </select>
        </label>
        <label data-hint={t('hint.form.remind')}>
          <span>{t('remind.field')}</span>
          <select
            value={shown.remind ?? ''}
            data-field="remind"
            disabled={app.locked}
            onchange={(e) => {
              const value = e.currentTarget.value;
              if (value !== (shown.remind ?? '')) void app.editField(shown.id, 'remind', value === '' ? null : value);
            }}
          >
            <option value="">{t('remind.none')}</option>
            {#if shown.remind && !(REMIND_CHOICES as readonly string[]).includes(shown.remind)}
              <option value={shown.remind}>{shown.remind}</option>
            {/if}
            {#each REMIND_CHOICES as choice (choice)}
              <option value={choice}
                >{choice === '+0d' ? t('remind.today') : t('remind.in', { n: choice.slice(1, -1) })}</option
              >
            {/each}
          </select>
        </label>
        <label data-hint={t('hint.form.remind_at')}>
          <span>{t('remind.at')}</span>
          <!-- A time needs a day (the engine refuses `remind_at` alone); no day, no time shown: taking the day away
               takes the time with it. -->
          <input
            type="time"
            value={shown.remind ? (shown.remind_at ?? '') : ''}
            data-field="remind_at"
            disabled={app.locked || !shown.remind}
            onchange={(e) => {
              const value = e.currentTarget.value;
              if (value !== (shown.remind_at ?? '')) void app.editField(shown.id, 'remind_at', value === '' ? null : value);
            }}
          />
        </label>
        {#if app.can('waits_for')}
          <label data-hint={t('hint.field.waits_for')}>
            <span>{t('field.waits_for')}</span>
            <!-- A reason parks the task, an empty field takes the reason away; the engine judges the word. -->
            <input
              type="text"
              value={shown.waits_for ?? ''}
              data-field="waits_for"
              list={waitsList}
              spellcheck="false"
              autocomplete="off"
              disabled={app.locked}
              onchange={(e) => {
                const value = e.currentTarget.value.trim();
                if (value !== (shown.waits_for ?? '')) void app.editField(shown.id, 'waits_for', value === '' ? null : value);
              }}
            />
            <datalist id={waitsList}>
              {#each app.waits?.keys ?? [] as entry (entry.key)}
                <option value={entry.key}></option>
              {/each}
            </datalist>
          </label>
        {/if}
        <!-- The model the task recommends: a word of the family (`sonnet`, `local`, …), free, since the engine takes any
             word and only says when it does not know one. -->
        {#if app.can('task_model')}
          <label data-hint={hintOf(app.lang, 'hint.field', 'model')}>
            <span>{t('field.model')}</span>
            <input
              type="text"
              value={shown.model ?? ''}
              data-field="model"
              list="task-models"
              spellcheck="false"
              autocomplete="off"
              autocapitalize="off"
              disabled={app.locked}
              onchange={(e) => {
                const value = e.currentTarget.value.trim();
                if (value !== (shown.model ?? '')) void app.editField(shown.id, 'model', value === '' ? null : value);
              }}
            />
            <datalist id="task-models">
              {#each ['fable', 'opus', 'sonnet', 'haiku', 'local'] as family (family)}
                <option value={family}></option>
              {/each}
            </datalist>
          </label>
        {/if}
        {#each ['due', 'start'] as const as key (key)}
          <label data-hint={hintOf(app.lang, 'hint.field', key)}>
            <span>{t(`field.${key}`)}</span>
            <input
              type="date"
              value={shown[key] ?? ''}
              data-field={key}
              disabled={app.locked}
              onfocus={() => typedDates.delete(key)}
              onkeydown={(e) => onDateKey(e, shown.id, key)}
              onchange={(e) => {
                if (!typedDates.has(key)) void setDate(e.currentTarget, shown.id, key);
              }}
              onblur={(e) => void setDate(e.currentTarget, shown.id, key)}
            />
          </label>
        {/each}
        {#if app.can('repeat') || shown.repeat || shown.repeat_from}
          <!-- A routine: the engine judges the interval (`8w`) and refuses anything else with a reason; an empty field
               ends the routine. Where the next round counts from is only asked of a routine (or shown to be taken
               away where a file carries it without one). -->
          <label data-hint={t('hint.field.repeat')}>
            <!-- A ladder (`1w,4w,12w`) says the round the task is at (`repeat_step`). -->
            <span
              >{t('field.repeat')}{#if roundOf(shown)} <small data-repeat-round>({t('repeat.round', roundOf(shown) ?? { step: 1, of: 1 })})</small>{/if}</span
            >
            <input
              type="text"
              value={shown.repeat ?? ''}
              data-field="repeat"
              placeholder="8w"
              spellcheck="false"
              autocomplete="off"
              disabled={app.locked}
              onchange={(e) => {
                const value = e.currentTarget.value.trim();
                if (value !== (shown.repeat ?? '')) void app.editField(shown.id, 'repeat', value === '' ? null : value);
              }}
            />
          </label>
          {#if shown.repeat || shown.repeat_from}
            <label data-hint={t('hint.field.repeat_from')}>
              <span>{t('field.repeat_from')}</span>
              <select
                value={shown.repeat_from ?? ''}
                data-field="repeat_from"
                disabled={app.locked}
                onchange={(e) => {
                  const value = e.currentTarget.value;
                  if (value !== (shown.repeat_from ?? '')) void app.editField(shown.id, 'repeat_from', value === '' ? null : value);
                }}
              >
                <!-- No word is the engine's default, `done`; a file that names it anyway shows it as it is. -->
                <option value="">{t('repeat.from.default')}</option>
                {#each REPEAT_FROMS.filter((from) => from !== 'done' || shown.repeat_from === 'done') as from (from)}
                  <option value={from}>{t(`repeat.from.${from}`)}</option>
                {/each}
              </select>
            </label>
          {/if}
        {/if}
        <label data-hint={hintOf(app.lang, 'hint.field', 'severity')}>
          <span>
            {t('field.severity')}{#if !severityApplies(shown.kind ?? '', cats) && !shown.severity} <small>({t('field.severity_only')})</small>{/if}
          </span>
          <select
            value={shown.severity ?? ''}
            data-field="severity"
            disabled={app.locked || (!severityApplies(shown.kind ?? '', cats) && !shown.severity)}
            onchange={(e) => void app.editField(shown.id, 'severity', e.currentTarget.value === '' ? null : e.currentTarget.value)}
          >
            <option value="">{t('field.none')}</option>
            {#each app.ranges.severities as v (v)}
              <option value={v}>{labelOf(app.lang, 'severity', v)}</option>
            {/each}
          </select>
        </label>
      </div>
      <!-- The categories and the scopes: several each. The categories of the entry are the effective ones (a bug is
           always in `bug`, a tag spelled like a category counts for it), so those cannot be taken away here; the
           engine's answer is what the boxes show next. -->
      <fieldset class="cats" data-field="category" data-hint={hintOf(app.lang, 'hint.field', 'category')}>
        <legend>{t('field.category')}</legend>
        <div class="checks">
          {#each app.ranges.categories as c (c)}
            {@const derived = categoryDerived(c, shown.kind ?? '', shown.tags ?? [])}
            <label class="check" data-hint={derived ? t('hint.ui.detail.category_derived') : undefined}>
              <input
                type="checkbox"
                checked={cats.includes(c)}
                disabled={app.locked || derived}
                onchange={(e) => {
                  const ticked = app.ranges.categories.filter((x) => (x === c ? e.currentTarget.checked : cats.includes(x)));
                  const next = categoriesToWrite(app.ranges.categories, ticked, shown.kind ?? '', shown.tags ?? []);
                  void app.editField(shown.id, 'category', next.length === 0 ? null : next);
                }}
              />
              <span>{labelOf(app.lang, 'category', c)}</span>
            </label>
          {/each}
        </div>
      </fieldset>
      {#if app.ranges.scopes.length > 0}
        <fieldset class="cats" data-field="scope" data-hint={hintOf(app.lang, 'hint.field', 'scope')}>
          <legend>{t('field.scope')}</legend>
          <div class="checks">
            {#each app.ranges.scopes as c (c)}
              <label class="check">
                <input
                  type="checkbox"
                  checked={(shown.scope ?? []).includes(c as never)}
                  disabled={app.locked}
                  onchange={(e) => {
                    const have = (shown.scope ?? []) as string[];
                    const next = app.ranges.scopes.filter((x) => (x === c ? e.currentTarget.checked : have.includes(x)));
                    void app.editField(shown.id, 'scope', next.length === 0 ? null : next);
                  }}
                />
                <span>{labelOf(app.lang, 'scope', c)}</span>
              </label>
            {/each}
          </div>
        </fieldset>
      {/if}
      <!-- The plan, its phase and the project: chosen from the lists of the engine, a line each, as the title. -->
      <PickField
        label={t('field.plan')}
        hint={hintOf(app.lang, 'hint.field', 'plan')}
        name="plan"
        value={shown.plan}
        options={planOptions(plans, shown.area)}
        actions={planActions}
        placeholder={t('pick.plan.none')}
        searchLabel={t('pick.plan.search')}
        emptyLabel={t('pick.empty')}
        disabled={app.locked}
        onpick={(v) => choosePlan(shown.id, shown, v)}
        onaction={(a) => planAction(shown.id, shown, a)}
      />
      <PickField
        label={t('field.phase')}
        hint={hintOf(app.lang, 'hint.field', 'phase')}
        name="phase"
        value={shown.phase}
        options={phaseOptions(plans.find((p) => p.id === shown.plan), app.tasks)}
        actions={[{ id: NO_VALUE, label: t('pick.phase.none') }]}
        placeholder={shown.plan ? t('pick.phase.none') : t('pick.phase.no_plan')}
        searchLabel={t('pick.phase.search')}
        emptyLabel={t('pick.empty')}
        disabled={app.locked || (!shown.plan && !shown.phase)}
        onpick={(v) => changeText('phase', shown.phase, v)}
        onaction={() => changeText('phase', shown.phase, '')}
      />
      {#if app.can('projects') || shown.project}
        <PickField
          label={t('field.project')}
          hint={hintOf(app.lang, 'hint.field', 'project')}
          name="project"
          value={shown.project}
          options={projectOptions(app.projects, shown.area)}
          actions={[{ id: NO_VALUE, label: t('pick.project.none') }]}
          placeholder={t('pick.project.none')}
          searchLabel={t('pick.project.search')}
          emptyLabel={t('pick.empty')}
          disabled={app.locked}
          onpick={(v) => changeText('project', shown.project, v)}
          onaction={() => changeText('project', shown.project, '')}
        />
      {/if}
      {/key}
      <!-- The other plans the task plays into (capability `touches`): several, never a membership. Each change writes the
           whole list (`set`); none chosen takes the key out. Outside the blocks drawn anew with every write: the choice
           stays open for the next plan. -->
      {#if app.can('touches')}
        {#key task.id}
          <!-- Not disabled while a write is on its way: that would take the focus from the box just ticked and close the
               choice. A tick then is refused with the toast `write.busy` (the boxes go back to what is being written). -->
          <fieldset class="cats touches" data-field="touches" disabled={app.readOnly}>
            <TouchesPick
              label={t('field.touches')}
              hint={hintOf(app.lang, 'hint.field', 'touches')}
              options={touchOptions(plans, shown)}
              selected={touchesOf(shown)}
              onpick={(next) => (app.refusesKeyWrite() ? null : app.editField(shown.id, 'touches', touchesToWrite(next)))}
              clearLabel={t('kit.select.clear', { label: t('field.touches') })}
              resetLabel={t('touches.reset')}
              searchLabel={t('touches.search')}
            />
          </fieldset>
        {/key}
      {/if}
      {#key `${task.id}:${app.writes}`}
      <label class="line" data-hint={hintOf(app.lang, 'hint.field', 'tags')}>
        <span>{t('field.tags')} <small>({t('field.tags_hint')})</small></span>
        <input spellcheck="false"
          type="text"
          value={tagsText(shown.tags)}
          data-field="tags"
          readonly={app.locked}
          disabled={!listEditable(shown.tags)}
          title={listEditable(shown.tags) ? undefined : t('field.list_plain')}
          onchange={(e) => {
            const text = e.currentTarget.value;
            if (tagsChanged(shown.tags, text)) {
              const tags = parseTags(text);
              const bad = badTag(tags);
              if (bad !== null) {
                // The engine would refuse it: say so and keep what was typed.
                app.tell('error', 'field.tags_invalid', { tag: bad });
                return;
              }
              void app.editField(shown.id, 'tags', tags.length === 0 ? null : tags);
            }
          }}
        />
      </label>
      <!-- The tags as chips: a press shows every task with that tag; the "+" opens the choice of the tags there are. -->
      <div class="tag-chips" role="group" aria-label={t('tags.chips')}>
        {#each ownTags(shown) as tag (tag)}
          <button type="button" class="tag-chip" data-tag={tag} data-hint={t('hint.ui.tags.show')} aria-label={t('tags.show', { tag })} use:contextTarget={tagTarget(tag)} onclick={() => app.showTag(tag)}>{tag}</button>
        {/each}
        {#if app.can('ops')}
          <button type="button" class="tag-plus" aria-label={t('tags.plus')} data-hint={t('hint.ui.tags.plus')} disabled={app.locked || !listEditable(shown.tags)} onclick={() => app.openTagging(shown.id, 'add', true)}>+</button>
        {/if}
      </div>
      <label class="line" data-hint={hintOf(app.lang, 'hint.field', 'after')}>
        <span>{t('field.after')} <small>({t('field.tags_hint')})</small></span>
        <input spellcheck="false"
          type="text"
          value={tagsText(shown.after)}
          data-field="after"
          readonly={app.locked}
          disabled={!listEditable(shown.after)}
          title={listEditable(shown.after) ? undefined : t('field.list_plain')}
          onchange={(e) => changeList('after', shown.after, e.currentTarget.value)}
        />
      </label>
      <label class="line" data-hint={hintOf(app.lang, 'hint.field', 'refs')}>
        <span>{t('field.refs')} <small>({t('field.tags_hint')})</small></span>
        <input spellcheck="false"
          type="text"
          value={tagsText(shown.refs)}
          data-field="refs"
          readonly={app.locked}
          disabled={!listEditable(shown.refs)}
          title={listEditable(shown.refs) ? undefined : t('field.list_plain')}
          onchange={(e) => changeList('refs', shown.refs, e.currentTarget.value)}
        />
      </label>
      <label class="line" data-hint={hintOf(app.lang, 'hint.field', 'links')}>
        <span>{t('field.links')} <small>({t('field.tags_hint')})</small></span>
        <input spellcheck="false"
          type="text"
          value={tagsText(shown.links)}
          data-field="links"
          readonly={app.locked}
          disabled={!listEditable(shown.links)}
          title={listEditable(shown.links) ? undefined : t('field.list_plain')}
          placeholder="https://"
          onchange={(e) => changeList('links', shown.links ?? [], e.currentTarget.value)}
        />
      </label>
      <!-- outside the label: a link inside it would become part of the accessible name of the field -->
      {#if webLinks.length > 0}
        <div class="weblinks">
          {#each webLinks as link (link)}
            <a href={link} target="_blank" rel="noopener noreferrer">{link}</a>
          {/each}
        </div>
      {/if}
      {#if app.can('code_places')}
        <!-- the places in code the task is about (`code:`); the engine checks each one and resolves it for "Betrifft" -->
        <label class="line" data-hint={hintOf(app.lang, 'hint.field', 'code')}>
          <span>{t('field.code')} <small>({t('field.tags_hint')})</small></span>
          <input spellcheck="false"
            type="text"
            value={tagsText(shown.code ?? [])}
            data-field="code"
            readonly={app.locked}
            disabled={!listEditable(shown.code ?? [])}
            title={listEditable(shown.code ?? []) ? undefined : t('field.list_plain')}
            placeholder="lua/x.lua#M.read, appkit:crates/a/src/b.rs"
            onchange={(e) => changeList('code', shown.code ?? [], e.currentTarget.value)}
          />
        </label>
      {/if}
      {/key}
    </div>
    <!-- outside the block that is drawn again with every write: the section asks the engine only when the task or its
         places change, and keeps what it shows meanwhile -->
    {#if app.can('code_places') && (task.code?.length ?? 0) > 0}
      <Lazy {app} load={() => import('./CodePlaces.svelte')} words={false} extra={{ task }} />
    {/if}
    <!-- The files in the folders of sync services the task names (`cloud_refs`). -->
    {#if (task.cloud_refs?.length ?? 0) > 0}
      <Lazy {app} load={() => import('./CloudRefs.svelte')} words={false} extra={{ task }} />
    {/if}
    <h4>{t('detail.props')}</h4>
    <dl>
      <dt>{t('prop.status')}</dt>
      <!-- What it shows (a valid claim makes it doing) and, when the file says another, that too: a form writes the file's. -->
      <dd data-testid="detail-status">
        {labelOf(app.lang, 'status', shownStatus(task))}{#if shownStatus(task) !== task.status}
          <span class="muted">({t('detail.status_file', { status: labelOf(app.lang, 'status', task.status) })})</span>{/if}
      </dd>
      {#snippet claimsAge()}
        <!-- A free task is only as free as the claims of the other machines are known. -->
        {@const fresh = app.claimsFresh.text(app.lang)}
        {#if fresh !== ''}<span class="muted" data-testid="claims-fresh">{fresh}</span>{/if}
      {/snippet}
      {#snippet claimToggle()}
        <!-- Take the task under this browser's name, or give back its own claim (App.toggleClaim names a foreign one). -->
        {#if app.canClaim && task.status !== 'done'}
          {@const own = claimClass(task, app.claimName) === 'own'}
          <button type="button" class="claim-toggle" data-testid="detail-claim-toggle" data-hint={t('hint.ui.rowact.claim')} disabled={app.locked} onclick={() => void app.toggleClaim(task.id)}
            >{t(own ? 'claim.give_back' : 'claim.take')}</button
          >
          {#if own}
            <button type="button" class="claim-toggle" data-testid="detail-claim-renew" data-hint={t('hint.ui.detail.claim_renew')} disabled={app.locked} onclick={() => void app.renewClaim(task.id)}
              >{t('claim.renew')}</button
            >
          {/if}
        {/if}
      {/snippet}
      {#if task.claim && (!task.claim.expired || agentJob(task.claim.by) !== null)}
        {@const job = agentJob(task.claim.by)}
        {@const jobUrl = job === null ? null : app.agentJobUrl(job)}
        <dt>{t('prop.claim')}</dt>
        <dd data-testid="detail-claim">
          <ClaimTag {task} lang={app.lang} me={app.claimName} />
          <ClaimPlace claim={task.claim} lang={app.lang} copy={(text) => app.copyText(text)} />
          {#if job !== null && jobUrl !== null}
            <!-- The run of the agent in ai-desktop, where it can be followed: only while ai-desktop runs and the AI
                 functions are on. A link like any other of the page, in a tab of its own. -->
            <a
              class="agent-job"
              href={jobUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-hint={t('hint.ui.detail.agent_job', { job })}
              onclick={(e) => openJob(e, job)}>{t('agent.open_job')}</a
            >
          {/if}
          {@render claimToggle()}
          {#if app.claimsNote}<span class="muted" data-testid="claims-note">{t(`note.${app.claimsNote}`)}</span>{/if}
          {@render claimsAge()}
        </dd>
      {:else if app.canClaim && task.status !== 'done'}
        <dt>{t('prop.claim')}</dt>
        <dd>
          {@render claimToggle()}
          {@render claimsAge()}
        </dd>
      {:else if app.claimsNote && app.claimsNote !== 'claims_read_only' && task.status !== 'done'}
        <!-- Not a word would read as "free". -->
        <dt>{t('prop.claim')}</dt>
        <dd class="muted" data-testid="claims-note">{t(`note.${app.claimsNote}`)}</dd>
      {/if}
      <dt data-hint={hintOf(app.lang, 'hint.field', 'state')}>{t('prop.state')}</dt>
      <dd>{task.readiness ? labelOf(app.lang, 'state', task.readiness.state) : unknown}</dd>
      <dt>{t('prop.area')}</dt>
      <dd>{app.shortAreas ? areaLabel(task.area, app.allAreaNames) : task.area}</dd>
      <dt data-hint={hintOf(app.lang, 'hint.field', 'prio')}>{t('prop.prio')}</dt>
      <dd>{task.prio === undefined ? unknown : `P${task.prio}`}</dd>
      <dt data-hint={hintOf(app.lang, 'hint.field', 'effort')}>{t('prop.effort')}</dt>
      <dd>{show(task.effort)}</dd>
      <dt data-hint={hintOf(app.lang, 'hint.field', 'value')}>{t('prop.value')}</dt>
      <dd>{show(task.value)}</dd>
      {#if task.model}
        <dt data-hint={hintOf(app.lang, 'hint.field', 'model')}>{t('prop.model')}</dt>
        <dd data-testid="prop-model">{task.model}</dd>
      {/if}
      <dt data-hint={hintOf(app.lang, 'hint.field', 'roi')}>{t('prop.roi')}</dt>
      <dd>{task.roi === undefined ? unknown : formatNumber(app.lang, task.roi)}</dd>
      <dt data-hint={hintOf(app.lang, 'hint.field', 'actor')}>{t('prop.actor')}</dt>
      <dd>{labelOf(app.lang, 'actor', task.actor)}</dd>
      {#if task.plan}
        <dt data-hint={hintOf(app.lang, 'hint.field', 'plan')}>{t('prop.plan')}</dt>
        <dd>{task.plan}{task.phase ? ` · ${task.phase}` : ''}</dd>
      {/if}
      {#if app.can('touches') && task.touches}
        <dt data-hint={hintOf(app.lang, 'hint.field', 'touches')}>{t('field.touches')}</dt>
        <dd data-field="touches">{task.touches.map((id) => plans.find((p) => p.id === id)?.title ?? id).join(', ')}</dd>
      {/if}
      <dt>{t('prop.updated')}</dt>
      <dd>{show(task.updated)}</dd>
      {#each machineRows(task, (capability) => app.can(capability)) as row (row.id)}
        <dt>{t(row.label)}</dt>
        <dd data-testid="detail-machines-{row.id}">
          <span translate="no">{row.names}</span>{#if row.note}{' '}<span class="muted">{t(row.note)}</span>{/if}
        </dd>
      {/each}
    </dl>

    {#if app.findingsFor(task.id).length > 0}
      <h4>{t('check.section')}</h4>
      <ul class="findings">
        {#each app.findingsFor(task.id) as f, i (i)}
          <li><code translate="no">{f.code}</code> {markHidden(f.message)}</li>
        {/each}
      </ul>
    {/if}
    </DetailSection>

    {#if detail.state === 'loading'}
      <p class="muted">{t('detail.loading')}</p>
    {:else if detail.state === 'failed'}
      <p class="bad" role="alert">{t('detail.failed')}</p>
    {:else if detail.state === 'ok'}
      {#if questions.length > 0}
    <DetailSection {app} id="questions" label={t('detail.sec.questions')}>
        <div class="questions">
          {#each questions as q (q.n)}
            <section class="question" class:answered={q.answered} aria-label={q.title}>
              <h4>{markHidden(q.title)}</h4>
              {#if q.text}<p class="muted">{markHidden(q.text)}</p>{/if}
              <ul class="plain options">
                {#each q.options as option (option.n)}
                  <li>
                    {#if app.can('answer')}
                      <!-- The button shows what the file says: a click asks the engine and the task is read again. -->
                      <button
                        type="button"
                        class="option"
                        class:chosen={option.chosen}
                        class:recommended={option.recommended}
                        aria-pressed={option.chosen}
                        disabled={app.locked || app.detailBehind(task.id)}
                        onclick={() => void app.answerQuestion(task.id, q.key ?? `#${q.n}`, option.chosen ? null : option.n, detail.doc.task.etag)}
                      >
                        <span aria-hidden="true">{option.chosen ? '◉' : '○'}</span>
                        {markHidden(option.text)}
                        {#if option.recommended}<span class="badge">{t('question.recommended')}</span>{/if}
                      </button>
                    {:else}
                      <span class="option" class:chosen={option.chosen}>
                        <span aria-hidden="true">{option.chosen ? '◉' : '○'}</span>
                        {markHidden(option.text)}
                        {#if option.recommended}<span class="badge">{t('question.recommended')}</span>{/if}
                      </span>
                    {/if}
                  </li>
                {/each}
              </ul>
            </section>
          {/each}
        </div>
    </DetailSection>
      {/if}
      {#if steps.length > 0 || app.can('add_steps') || rounds || (task.repeat && app.can('rounds')) || (app.can('task_tree') && hasLearnSection(body))}
    <DetailSection {app} id="steps" label={t('detail.sec.steps')} count={steps.length > 0 ? `${steps.filter((x) => x.ticked && !x.dropped).length}/${steps.filter((x) => !x.dropped).length}` : undefined}>
      {#if steps.length > 0}
        <!-- The steps of the task are its subtasks (concept of the project level, D4): "3/5" as on its row. -->
        <ul class="plain">
          {#each steps as step, i (i)}
            <li class:dropped={step.dropped}>
              {#if step.dropped || !app.can('tick_step')}
                <span aria-hidden="true">{step.ticked ? '☑' : step.dropped ? '⊘' : '☐'}</span>
                <span class="sr-only"
                  >{t(step.ticked ? 'step.done' : step.dropped ? 'step.dropped' : 'step.open')}</span
                >
                {markHidden(step.text)}
              {:else}
                <!-- The box shows what the file says: a click asks the engine and the list is read again
                     (no optimistic display), so the click itself changes nothing on the page. -->
                <label class="step" data-hint={t('hint.form.detail.step_tick')}>
                  <input
                    type="checkbox"
                    checked={step.ticked}
                    disabled={app.locked}
                    onclick={(e) => {
                      e.preventDefault();
                      void app.tickStep(task.id, step.n, !step.ticked, detail.doc.task.etag);
                    }}
                  />
                  {markHidden(step.text)}
                </label>
                <button
                  type="button"
                  class="to-task"
                  disabled={app.locked}
                  aria-label={t('detail.step_to_task', { text: step.text })}
                  data-hint={t('hint.ui.detail.to_task')}
                  onclick={() => app.openCapture(stepTitle(step.text), task.area)}>{t('detail.to_task')}</button
                >
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if app.can('add_steps')}
        <div class="note" role="group" aria-label={t('detail.step_label')}>
          <label data-hint={t('hint.form.detail.step')}>
            <span>{t('detail.step_label')} <small>({t('detail.step_hint')})</small></span>
            <input spellcheck="true"
              type="text"
              bind:value={newStep}
              data-field="new-step"
              maxlength="1000"
              readonly={app.locked}
              {...invalidAttrs(stepMissing, `${uid}-step-error`)}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (!app.saving) void addStep(e.currentTarget.closest('.note'));
                }
              }}
            />
          </label>
          <FieldError id="{uid}-step-error" text={stepMissing ? t('form.step_required') : null} />
          <!-- Locked only while a write is on its way: an empty step is said at the field. -->
          <button type="button" disabled={app.locked} onclick={(e) => void addStep(e.currentTarget.closest('.note'))}
            >{t('detail.step_button')}</button
          >
        </div>
      {/if}
      {#if rounds || (task.repeat && app.can('rounds'))}
        <!-- The history of a routine: one line per finished round (when, which round, how it ended, with what). -->
        <h4>{t('detail.rounds')}</h4>
        {#if !rounds || rounds.length === 0}
          <p class="muted">{t('rounds.none')}</p>
        {:else}
          <ul class="rounds">
            {#each rounds as r (r.id)}
              <!-- The separators are expressions: Svelte drops the blanks at the edges of an {#if}. -->
              <li data-round={r.id}>
                {r.done ? t('rounds.done', { date: r.done }) : t('rounds.undated')}{#if r.due}{' · '}{t('rounds.due', { date: r.due })}{/if}{#if r.status}{' · '}{t(
                    `status.${r.status}` as Key,
                  )}{/if}{#if r.commits && r.commits.length > 0}{' · '}<code translate="no">{r.commits.map(markHidden).join(', ')}</code
                  >{:else if r.done_in}{' · '}<code translate="no">{markHidden(r.done_in)}</code>{/if}
              </li>
            {/each}
          </ul>
          {#if detail.doc.rounds_truncated}<p class="muted">{t('rounds.more')}</p>{/if}
        {/if}
      {/if}
    <!-- The learning tree of the file, only for a task whose text has the section: the engine reads it and judges every
         write, and the section stays away when it finds no tree. -->
    {#if app.can('task_tree') && hasLearnSection(body)}
      <Lazy {app} load={() => import('./TaskLearnTree.svelte')} extra={{ task }} />
    {/if}
    </DetailSection>
      {/if}
    <DetailSection {app} id="notes" label={t('detail.sec.notes')}>
      <h4>
        {t('detail.body')}
        <!-- The label names what the button will do, so it is a plain button, not a pressed one (both at once contradict). -->
        <button type="button" class="switch" data-hint={t('hint.ui.detail.view_raw')} onclick={() => (raw = !raw)}
          >{raw ? t('detail.view_rendered') : t('detail.view_raw')}</button
        >
        {#if app.can('set_body') && editableBody(detail.doc.body, detail.doc.body_truncated) && !editing}
          <button type="button" class="switch" data-hint={t('hint.ui.detail.edit_body')} disabled={app.locked} onclick={editBody}>{t('detail.edit_body')}</button>
        {/if}
      </h4>
      {#if body.trim() !== '' && !editing}
        <!-- The body as the file holds it (without the blank lines around it), in the format chosen (rich text, the links written out, as it is). -->
        <p class="copy-body"><CopyAs {app} name="body" text={() => body.trim()} /></p>
      {/if}
      {#if hasHidden(body)}<p class="warn">{t('detail.invisible')}</p>{/if}
      <!-- The body is untrusted: it is read into a tree and drawn as
           elements; it never becomes an HTML string. -->
      {#if editing}
        <label class="body-edit" data-hint={t('hint.form.detail.body')}>
          <span class="muted">{t('detail.body_label')} <small>({t('detail.body_hint')})</small></span>
          <textarea spellcheck="true"
            bind:value={draft}
            rows="14"
            maxlength={MAX_BODY_EDIT}
            readonly={app.locked}
            onkeydown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                // Not the float's Escape either: it would close the float with the draft in it.
                e.preventDefault();
                if (draft === draftStart) editing = false;
              }
            }}
          ></textarea>
        </label>
        {#if lacksAlt(draft)}<p class="warn" role="note" data-alt-missing>{t('image.alt_missing')}</p>{/if}
        <div class="edit-actions">
          <button type="button" disabled={app.locked} onclick={() => void saveBody()}>{t('detail.body_save')}</button>
          <button type="button" disabled={app.locked} onclick={() => (editing = false)}>{t('detail.body_cancel')}</button>
        </div>
      {:else if raw || !markdown}
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <pre class="body" tabindex="0" translate="yes">{markHidden(body)}</pre>
      {:else}
        <!-- A long text scrolls in its box: the box takes the focus, so the keyboard can scroll it (as the plain text). -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
        <div class="body prose" tabindex="0"><Blocks {blocks} headingBase={2} images={imageSource} highlight={highlighter?.highlight} onrecording={play} /></div>
      {/if}
      {#if detail.doc.body_truncated}<p class="muted">{t('detail.body_truncated')}</p>{/if}
      {#if app.can('append_note')}
        <!-- No <form> element: the page's own tests take a form in the text of a task for injected markup. -->
        <div class="note" role="group" aria-label={t('detail.note_label')}>
          <label data-hint={t('hint.form.detail.note')}>
            <span>{t('detail.note_label')} <small>({t('detail.note_hint')})</small></span>
            <input spellcheck="true"
              type="text"
              bind:value={note}
              data-field="note"
              maxlength="1000"
              readonly={app.locked}
              {...invalidAttrs(noteMissing, `${uid}-note-error`)}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  // Read-only while a write is under way (it keeps the focus): Enter then writes nothing a second time.
                  if (!app.saving) void addNote(e.currentTarget.closest('.note'));
                }
              }}
            />
          </label>
          <FieldError id="{uid}-note-error" text={noteMissing ? t('form.note_required') : null} />
          <!-- Both locked only while a write is on its way: an empty note is said at the field. -->
          <button type="button" disabled={app.locked} onclick={(e) => void addNote(e.currentTarget.closest('.note'))}
            >{t('detail.note_button')}</button
          >
          <button
            type="button"
            disabled={app.locked}
            data-hint={t('hint.ui.detail.to_task')}
            onclick={(e) => {
              if (note.trim() === '') void incomplete.show(e.currentTarget.closest('.note'), 'note');
              else app.openCapture(note.trim(), task.area);
            }}>{t('detail.note_to_task')}</button
          >
        </div>
      {/if}
    </DetailSection>
      {#if task.status !== 'done' && (app.can('move_area') || (app.can('append_note') && app.can('ops') && task.status !== 'parked'))}
    <DetailSection {app} id="actions" label={t('detail.sec.actions')}>
      {#if app.can('move_area')}
        <div class="note" role="group" aria-label={t('move.label')}>
          <label data-hint={t('hint.form.move_area')}>
            <span>{t('move.label')}</span>
            <select
              bind:value={moveTo}
              data-field="move"
              disabled={app.locked}
              onchange={() => {
                movePreview = null;
              }}
            >
              <option value="">{t('field.none')}</option>
              {#each app.allAreaNames.filter((a) => a !== task.area) as area (area)}
                <option value={area}>{area}</option>
              {/each}
            </select>
          </label>
          {#if movePreview?.kind === 'ok' && movePreview.move.conflicts.length === 0}
            <button type="button" disabled={app.locked} onclick={() => void doMove()}
              >{t('move.confirm', { id: movePreview.move.new_id })}</button
            >
          {:else}
            <button type="button" data-hint={t('hint.ui.detail.move_check')} disabled={app.locked || moveTo === ''} onclick={() => void checkMove()}
              >{t('move.check')}</button
            >
          {/if}
        </div>
        {#if movePreview?.kind === 'ok'}
          <p class="muted" role="status">
            {#if movePreview.move.conflicts.length > 0}
              {#each movePreview.move.conflicts as c, i (i)}{markHidden(c.message)} {/each}
            {:else}
              {t('move.rewrites', { n: movePreview.move.references.length })}
            {/if}
            {#if classChange}
              {t('move.class_differs', classChange)}
            {/if}
          </p>
        {:else if movePreview?.kind === 'refused'}
          <p class="bad" role="alert">{markHidden(movePreview.message)}</p>
        {:else if movePreview?.kind === 'unknown'}
          <p class="bad" role="alert">{t('move.unknown')}</p>
        {/if}
      {/if}
      {#if app.can('append_note') && app.can('ops') && task.status !== 'parked'}
        <div class="note" role="group" aria-label={t('discard.label')}>
          <label data-hint={t('hint.form.detail.discard')}>
            <span
              >{t('discard.label')} <small>({t('discard.hint')}{#if task.repeat}; {t('discard.routine')}{/if})</small></span
            >
            <input spellcheck="true"
              type="text"
              bind:value={reason}
              data-field="reason"
              maxlength="900"
              readonly={app.locked}
              {...invalidAttrs(reasonMissing, `${uid}-reason-error`)}
              onkeydown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (!app.saving) void discard(false, e.currentTarget.closest('.note'));
                }
              }}
            />
          </label>
          <FieldError id="{uid}-reason-error" text={reasonMissing ? t('form.reason_required') : null} />
          {#if endingRoutine}
            <span class="ask" role="group" aria-label={endRoutineAsk}>
              <span class="warn" role="alert">{endRoutineAsk}</span>
              <button type="button" disabled={app.locked} onclick={(e) => void discard(true, e.currentTarget.closest('.note'))}>{t('discard.routine.yes')}</button>
              <button type="button" onclick={() => (endingRoutine = false)}>{t('discard.routine.no')}</button>
            </span>
          {:else}
            <!-- Locked only while a write is on its way: an empty reason is said at the field. -->
            <button type="button" disabled={app.locked} onclick={(e) => void discard(false, e.currentTarget.closest('.note'))}
              >{t('discard.button')}</button
            >
          {/if}
        </div>
      {/if}
    </DetailSection>
      {/if}
    {/if}

    <DetailSection {app} id="attachments" label={t('detail.sec.attachments')}>
    <h4>{t('detail.file')}</h4>
    <p><code class="file" translate="no">{task.file}</code></p>
    <p>
      {#if app.machineActions}
        <button type="button" class="open-editor" data-hint={t('hint.ui.detail.open_editor')} onclick={() => void app.openInEditor(task.id)}
          >{t('editor.button')}</button
        >
      {/if}
      {#if app.can('plan_for')}
        <button type="button" class="open-editor" data-hint={t('hint.ui.detail.graph')} onclick={() => app.openGraph(task.id)}>{t('graph.button')}</button>
      {/if}
      {#if app.aiFeatures}
        <!-- The AI functions of a task: only where ai-desktop is found and "Show AI functions" is on, a button like the
             ones beside it (WEB-29). Off with its reason while several tasks are marked. -->
        <span class="ai-actions" data-testid="ai-actions">
          <button
            type="button"
            class="open-editor"
            data-hint={app.agentBlocked ? t(app.agentBlocked) : t('hint.ui.detail.agent')}
            disabled={app.agentBlocked !== null}
            onclick={() => app.openAgent(task.id)}>{t('agent.button')}</button
          >
          {#if task.status === 'decision'}
            <!-- A task that waits for a decision: an agent prepares it, the person decides in the questions. -->
            <button
              type="button"
              class="open-editor"
              data-hint={t('hint.ui.detail.decision')}
              onclick={() => app.startAnswer(task.id, 'prepare-decision', task.title)}>{t('answer.decision')}</button
            >
          {/if}
        </span>
      {/if}
      {#if app.canAttach}
        <Lazy {app} load={loadAttachBar} words={false} extra={{ id: task.id }} />
      {/if}
      <!-- Last in the row: its buttons come late (the chunk, then the hub's answer about the places) and only for a task
           that names a place in code; before the buttons that attach they pushed those aside after a click was aimed. -->
      {#if app.machineActions}<Lazy {app} load={() => import('./DocmapButtons.svelte')} words={false} extra={{ task, text: body }} />{/if}
    </p>
    {#if !__WEB_PAGE__ && app.machineActions && task.commits && task.commits.length > 0}
      <!-- Per task: what the button said, and an answer still on its way, belong to the task it was pressed at. -->
      {#key task.id}
        <p><Lazy {app} load={() => import('./TestingCommits.svelte')} words={false} extra={{ commits: task.commits }} /></p>
      {/key}
    {/if}
    {#if app.canAttach && detail.state === 'ok' && detail.id === task.id && (detail.doc.assets ?? []).some((f) => f.startsWith('assets/boards/'))}
      <!-- The boards of a task in its folder form, as the engine lists its files (capability `task_assets`) -->
      <Lazy {app} load={loadBoardFiles} words={false} extra={{ owner: 'task' as const, id: task.id, assets: detail.doc.assets ?? [] }} />
    {/if}
    {#if app.attached && app.attached.id === task.id}
      {@const link = app.attached.link}
      <p class="attached">
        <label>
          <span>{t('attach.link')}</span>
          <input type="text" readonly value={link} onfocus={(e) => e.currentTarget.select()} />
        </label>
        <button type="button" class="open-editor" onclick={() => void copyLink(link)}>{t('attach.copy')}</button>
      </p>
    {/if}

    </DetailSection>

    {#if task.blocked_by.length > 0 || waitsFor(task) || task.after.length > 0 || sheets.length > 0 || app.canMeetings}
    <DetailSection {app} id="connections" label={t('detail.sec.connections')}>
    {#if task.blocked_by.length > 0}
      <h4>{t('detail.waits_on')}</h4>
      <ul class="plain">
        {#each task.blocked_by as id, i (`${id}:${i}`)}
          <li>
            {#if byId.has(id)}
              <button type="button" class="link" onclick={() => app.reveal(id)}><code translate="no">{id}</code></button>
            {:else}
              <!-- Not in the list (finished, or a task the page may not show): nothing to reveal, so no button. -->
              <code translate="no">{id}</code>
            {/if}
            <span class="muted">{statusOf(id)}</span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if waitsFor(task)}
      {@const after = waitsFor(task) ?? ''}
      <!-- A routine that waits for a finish (`repeat_after`, no due date yet): a task of the list is revealed; anything
           else it can wait for is a learning path or a point of one (an open task is always in the list), shown in the
           view of the paths. -->
      <h4>{t('detail.repeat_after')}</h4>
      <p data-repeat-after>
        {#if byId.has(after)}
          <button type="button" class="link" onclick={() => app.reveal(after)}><code translate="no">{after}</code></button>
          <span class="muted">{statusOf(after)}</span>
        {:else if app.can('paths')}
          <button type="button" class="link" onclick={() => app.openPath(pathOfRef(after))}><code translate="no">{after}</code></button>
        {:else}
          <code translate="no">{after}</code>
        {/if}
        <br /><span class="muted">{t('detail.repeat_after_hint', { every: intervalsOf(task.repeat)[0] ?? '' })}</span>
      </p>
    {/if}
    {#if task.after.length > 0}
      <h4>{t('detail.after')}</h4>
      <ul class="plain">
        {#each task.after as id, i (`${id}:${i}`)}
          <li><code translate="no">{id}</code> <span class="muted">{statusOf(id)}</span></li>
        {/each}
      </ul>
    {/if}
      {#if sheets.length > 0}
        <h4>{t('detail.sheets')}</h4>
        <ul class="sheets" data-testid="detail-sheets">
          {#each sheets as sheet, i (i)}
            <li>
              <span class="sheet-title">{markHidden(sheet.title)}</span>
              {#if sheet.id}<code translate="no">{sheet.id}</code>{/if}
              <span class="muted">{sheetState(sheet.state)}</span>
            </li>
          {/each}
        </ul>
        {#if app.mode === 'web'}<p class="muted">{t('detail.sheets_run')}</p>{/if}
      {/if}
    <!-- The meetings of the task: loaded once an engine that has meetings is there (most vaults have none yet). Below the
         buttons of the file, since the chunk and the list come late: above them they would push the buttons down. -->
    {#if app.canMeetings}<Lazy {app} load={() => import('./TaskMeetings.svelte')} extra={{ task }} />{/if}
    </DetailSection>
    {/if}
  {/if}
  </div>
  {#if task}
    <!-- The step that ends the task: larger than the other buttons, in a footer of its own at the lower edge of the
         card (the text scrolls above it, not under it), last in the order of the keyboard. -->
    <div class="finish-row">
      <button type="button" class="finish" data-hint={t('hint.ui.detail.finish')} disabled={app.locked} onclick={() => void app.startFinish(task.id)}
        ><span class="finish-icon" aria-hidden="true">✓</span> {t('done.button')}</button
      >
    </div>
  {/if}
  {#if assetOwner !== null}
    <Lazy
      {app}
      load={() => import('./RecordingPlayer.svelte')}
      when={playerWanted}
      extra={{ kind: 'task' as const, owner: assetOwner, place: playing, onclose: () => (playing = null) }}
    />
  {/if}
  <ImageViewer image={viewing} close={() => (viewing = null)} label={{ close: t('image.close'), view: t('image.view'), window: t('image.window') }} />
</svelte:element>

<style>
  /* The tags of the task as chips under their field: a press shows every task with that tag. */
  .tag-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    margin: 0.2rem 0 0.5rem;
  }
  .tag-chip,
  .tag-plus {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: 999px;
    font: inherit;
    font-size: 0.8rem;
    padding: 0 0.55rem;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .tag-plus {
    background: none;
    min-width: 1.6rem;
  }
  .tag-plus:disabled {
    cursor: default;
    opacity: 0.55;
  }
  .cats {
    border: 0;
    padding: 0;
    margin: 0 0 0.7rem;
  }
  .cats legend {
    padding: 0;
    margin-bottom: 0.2rem;
  }
  .checks {
    display: flex;
    flex-wrap: wrap;
    gap: 0.2rem 0.9rem;
  }
  label.check {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  /* One field per line for the texts, then the choices in columns that fit their values: nothing is cut to share a
     line with its neighbour. */
  .draft {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    margin: 0.5rem 0;
    padding: 0.4rem 0.6rem;
    border: 1px solid var(--border);
    border-left: 3px solid var(--accent);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .draft [role='status'] {
    flex: 1 1 auto;
  }
  .edit {
    display: grid;
    gap: 0.6rem;
    margin: 0.5rem 0 0.75rem;
  }
  .picks {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    gap: 0.6rem;
    align-items: end;
  }
  .edit label {
    display: grid;
    gap: 0.15rem;
    min-width: 0;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .edit select,
  .edit input,
  .edit textarea {
    min-width: 0;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.5rem;
    font-size: 1rem;
  }
  .edit textarea.summary {
    font: inherit;
    font-size: 1rem;
    @supports (resize: vertical) {
      resize: vertical;
    }
  }
  .sheets {
    margin: 0;
    padding-left: 1.2em;
  }
  .sheets li > * + * {
    margin-left: 0.4em;
  }
  .findings {
    margin: 0 0 0.6rem;
    padding-left: 1.1rem;
    font-size: 0.85rem;
  }
  .attached {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: end;
  }
  .attached label {
    display: grid;
    gap: 0.2rem;
    flex: 1 1 14rem;
  }
  .detail.dropping {
    outline: 2px dashed var(--accent);
    outline-offset: -2px;
  }
  .open-editor {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.7rem;
    cursor: pointer;
  }
  .weblinks {
    display: flex;
    flex-wrap: wrap;
    gap: 0.1rem 0.8rem;
    font-size: 0.85em;
    overflow-wrap: anywhere;
  }
  /* The footer of the card: outside the part that scrolls, so nothing runs under the button. */
  .finish-row {
    flex: none;
    display: flex;
    justify-content: flex-end;
    padding: 0.5rem 1rem 1rem;
  }
  .finish {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    min-width: 9rem;
    min-height: 2.75rem;
    padding: 0.5rem 1.4rem;
    font-size: 1.05rem;
    font-weight: 600;
    background: var(--surface-2);
    color: var(--text);
    border: 2px solid var(--accent);
    border-radius: var(--radius);
    box-shadow: var(--shadow-sm);
    cursor: pointer;
  }
  .finish:hover:not(:disabled) {
    background: var(--accent-soft);
  }
  .finish-icon {
    color: var(--ok);
    font-size: 1.2em;
    line-height: 1;
  }
  .finish:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .edit :disabled {
    opacity: 0.6;
    cursor: default;
  }
  .detail {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    min-height: 0;
    /* A tall form must not stretch the row of the page it stands in (the board's columns would grow with it). */
    align-self: start;
    /* Less the bar, the tabs, the padding of the page and the status bar: the whole detail is in sight where it stands
       in the page (the inbox, a window of its own). */
    max-height: calc(100vh - 8.5rem);
  }
  /* The panel of the frame has the border and the height. */
  .detail.docked {
    block-size: 100%;
    max-height: none;
    border: 0;
    border-radius: 0;
  }
  .detail :global(h4) {
    margin: 0.75rem 0 0.3rem;
    font-size: 0.95rem;
  }
  .detail-body {
    flex: 1 1 auto;
    min-height: 0;
    overflow: auto;
    padding: 1rem;
  }
  /* On paper there is nothing to scroll: the whole task is printed. */
  @media print {
    .detail {
      max-height: none;
      overflow: visible;
    }
    .detail-body {
      overflow: visible;
    }
  }
  .task-title {
    font-size: 1.25rem;
  }
  .title-line {
    display: flex;
    align-items: center;
  }
  .cover {
    margin: 0 0 0.75rem;
  }
  .cover :global(.picture) {
    max-height: 12rem;
    border-radius: var(--radius);
  }
  .id {
    margin: -0.25rem 0 0.75rem;
    color: var(--muted);
  }
  dl {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.2rem 1rem;
    margin: 0 0 1rem;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
  }
  .plain {
    list-style: none;
    padding: 0;
    margin: 0 0 1rem;
  }
  .plain li {
    padding: 0.1rem 0;
  }
  .plain li:has(.to-task) {
    display: flex;
    justify-content: space-between;
    gap: 0.6rem;
    align-items: baseline;
  }
  .to-task {
    flex: none;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.4rem;
    font-size: 0.8rem;
    cursor: pointer;
  }
  .step {
    display: flex;
    gap: 0.4rem;
    align-items: baseline;
    cursor: pointer;
  }
  /* Its own class: `.edit` is the group of the fields above, a wrapping row whose wide fields have a flex basis, and a
     column rule on the same name turned that basis into a height (every wide field 14rem tall). */
  .body-edit {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .body-edit textarea {
    width: 100%;
    box-sizing: border-box;
    font: inherit;
    font-family: var(--mono, monospace);
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.5rem;
    @supports (resize: vertical) {
      resize: vertical;
    }
  }
  .edit-actions {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.5rem;
  }
  .note {
    display: flex;
    gap: 0.6rem;
    align-items: end;
    flex-wrap: wrap;
    margin: 0.75rem 0 1rem;
  }
  .note label {
    flex: 1 1 14rem;
    display: grid;
    gap: 0.15rem;
    font-size: 0.8rem;
    color: var(--muted);
  }
  .note input,
  .note button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.5rem;
    font-size: 1rem;
  }
  .note button {
    cursor: pointer;
  }
  /* What is missing stands on a line of its own below the field and its buttons. */
  .note > :global(.field-error) {
    flex-basis: 100%;
    order: 1;
  }
  .note :disabled {
    opacity: 0.6;
    cursor: default;
  }
  .question {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.4rem 0.6rem;
    margin-bottom: 0.5rem;
  }
  .question h4 {
    margin: 0 0 0.2rem;
    font-size: 0.9rem;
  }
  .question.answered {
    opacity: 0.85;
  }
  .options {
    display: grid;
    gap: 0.25rem;
  }
  .option {
    display: inline-flex;
    align-items: baseline;
    gap: 0.4rem;
    width: 100%;
    text-align: left;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
    font: inherit;
  }
  button.option {
    cursor: pointer;
  }
  button.option:hover:not(:disabled) {
    border-color: var(--accent);
  }
  .option.chosen {
    border-color: var(--accent);
    background: var(--accent-soft);
  }
  .option.recommended:not(.chosen) {
    border-style: dashed;
  }
  .badge {
    margin-left: auto;
    font-size: 0.7rem;
    color: var(--accent);
    border: 1px solid var(--accent);
    border-radius: var(--radius-pill);
    padding: 0 0.4rem;
    white-space: nowrap;
  }
  .dropped {
    text-decoration: line-through;
    color: var(--muted);
  }
  .muted {
    color: var(--muted);
  }
  .bad {
    color: var(--bad);
  }
  .warn {
    color: var(--warn);
  }
  .problems {
    border: 1px solid var(--bad);
    border-radius: var(--radius);
    padding: 0.5rem 0.75rem;
    margin-bottom: 1rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
  }
  .body {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    background: var(--surface-2);
    border-radius: var(--radius);
    padding: 0.75rem;
    max-height: 24rem;
    overflow: auto;
  }
  .switch {
    margin-left: 0.5rem;
    background: none;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.4rem;
    cursor: pointer;
    font-size: 0.75rem;
    text-transform: none;
    letter-spacing: 0;
    color: var(--muted);
  }
  .prose {
    white-space: normal;
  }
  .file {
    overflow-wrap: anywhere;
  }
</style>
