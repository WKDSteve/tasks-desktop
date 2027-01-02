<script lang="ts">
  // The form of a calendar entry that is no meeting (`app.timeDraft`): a new one (`time_add`) or one of the calendar
  // (`time_set` with what changed, on the version of its day file; another day moves it). The engine judges every field
  // (a time that is none, a reason of a type that has none) and its refusal is said by the write; the page only lays the
  // form out. An imported entry changed here counts as changed by hand: an import of its day leaves it.
  // A note there is reads as Markdown (its links open their target, `lib/noteLinks.ts`); one press makes it the field.
  import { tick } from 'svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import LeaveAsk from 'appkit-ui/LeaveAsk.svelte';
  import type { RefInline } from 'appkit-ui/markdown';
  import ImageViewer from './ImageViewer.svelte';
  import Lazy from './Lazy.svelte';
  import type { App } from '../lib/app.svelte';
  import type { PathDocument, Paths, TimeAsset, TimeEntryItem } from '../lib/contract';
  import { kindOfFile, type AssetKind } from '../lib/capture';
  import { timeAttachTexts, type TimeAttachKey } from '../lib/timeAttachTexts';
  import { areaLabel } from '../lib/filter';
  import { floating } from '../lib/floating';
  import { growField } from '../lib/growField';
  import { translate, type Key } from '../lib/i18n';
  import { calendarGrid } from '../lib/calendarGrid.svelte';
  import { stepOf } from '../lib/gridStep';
  import { givePictureBack, pictureOf } from '../lib/pictures';
  import { askFor, type RecordingAsk } from '../lib/recordingAsk';
  import { timeAssetPlace, type TimeAssetPlace } from '../lib/timeAssets';
  import { noteLines, noteRefs, type NoteTarget } from '../lib/noteLinks';
  import { openEnd } from '../lib/timeEnd';
  import {
    clockOf,
    endFollowingStart,
    layoutEntries,
    minutesOf,
    nextStart,
    previousEnd,
    STUDY_TYPE,
    TIME_REASONS,
    type Joint,
    type TimeEntryForm,
  } from '../lib/timeEntries';
  import { labelText } from '../lib/paths';
  import { markHidden } from '../lib/text';
  import { groupLabel, offeredGroups, typeLabel } from '../lib/timeTypes';
  import { wallTime } from 'appkit-ui/zones';
  import { loadMarkdown } from './markdownLoader';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const ta = (key: TimeAttachKey, params: Record<string, string | number> = {}) => timeAttachTexts.text(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let form = $state<TimeEntryForm | null>(null);
  let busy = $state(false);
  const draft = $derived(app.timeDraft);
  const entry = $derived(draft?.entry ?? null);
  /** The type the form opened with stays in the list, hidden or not. */
  const keptTypes = $derived(new Set(draft === null ? [] : [draft.form.type]));
  // The types of the vault, for a form opened before any view asked for the entries. A refusal leaves the lists there are.
  $effect(() => {
    void app.timeTick;
    if (draft === null || !app.canTimeTypes) return;
    const abort = new AbortController();
    app.timeTypes(abort.signal).catch(() => undefined);
    return () => abort.abort();
  });
  const editable = $derived(app.canEditTime && !app.locked);

  const areas = $derived(
    [...app.allAreaNames]
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name, title: name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );

  $effect(() => {
    if (!dialog) return;
    if (draft !== null && !dialog.open) {
      form = { ...draft.form };
      replacedType = null;
      provisional = null;
      asked = null;
      busy = false;
      writesNote = draft.form.note.trim() === '';
      leavingTo = null;
      dialog.showModal();
    }
    if (draft === null && dialog.open) dialog.close();
  });

  /** The end after the beginning (the engine says the same; here the button waits for it). */
  const badTime = $derived(
    form !== null && !form.allDay && form.open !== true && form.openStart !== true && ((minutesOf(form.start) ?? 0) >= (minutesOf(form.end === '00:00' ? '24:00' : form.end) ?? 0)),
  );
  const projectBad = $derived((form?.project ?? '') !== '' && !/^[0-9A-Za-z_.-]{1,60}$/.test(form?.project ?? ''));
  const canSave = $derived(editable && form !== null && form.area !== '' && form.date !== '' && !badTime && !projectBad && !busy && !app.saving);

  // "End open": with the capability `time_open_entries` (way B, Stefan's decision of 2026-12-16) the entry keeps its
  // beginning and no end, the engine counts it up to now; a second press gives it an end again. Without it (way A) the
  // beginning and a step of the grid, a plain range until "end now" sets the end, said under the field so that the
  // press is seen even when the end was that already. "End now" is offered on the day of the entry once now is after
  // its beginning, and takes the minute of the click (it closes an open entry).
  // "Start now" and "end now" (Stefan's wish of 2026-12-16): always there for a timed entry, each sets the time of its
  // field to the minute of the click and nothing else (the day stays); a span that is none then says so like a typed
  // one (`badTime`), the button stays.
  const nowClock = (): string => wallTime(app.nowMs()).slice(11, 16);
  /** Way A: the end "end open" put in, said under the field until the form changes it. */
  let provisional = $state<string | null>(null);
  function endOpen(): void {
    if (!form) return;
    const end = openEnd(form.start, stepOf(calendarGrid(app)));
    if (app.canOpenTime) {
      form.open = form.open !== true;
      // an entry is open at one side only
      if (form.open) form.openStart = false;
      if (!form.open && end !== null && (form.end === '' || badTime)) form.end = end;
      return;
    }
    if (end === null) return;
    form.end = end;
    provisional = end;
  }
  function endAtNow(): void {
    if (!form) return;
    const now = nowClock();
    // nothing ends at 00:00: the field would read it as the end of the day (24:00), so it stays empty and the span says so
    form.end = now === '00:00' ? '' : now;
    form.open = false;
    provisional = null;
  }
  function startAtNow(): void {
    if (!form) return;
    form.start = nowClock();
    form.openStart = false;
  }
  // "Beginning open" (capability `time_open_start`, Stefan's wish of 2026-12-18): only the end is known. The entry counts no
  // minute until its beginning is set; a second press asks for one again (none is made up).
  function startOpen(): void {
    if (!form) return;
    form.openStart = form.openStart !== true;
    if (form.openStart) form.open = false;
    provisional = null;
  }

  // "Join the one before" and "up to the next one" (Stefan's wish of 2026-12-16, a minute apart since 2026-12-28): the
  // beginning a minute after the end of the entry before it, the end a minute before the entry that begins next. The
  // neighbours are the entries of the day the page already shows (the calendar hands them over; a day it did not show,
  // or a form opened elsewhere, asks for its day once): display, the engine still judges the span.
  // A neighbour is one of the same calendar: study time joins study time.
  const study = $derived(form?.study === true);
  /** The day the neighbours are of, and its calendar. */
  const place = $derived(form === null || form.date === '' ? '' : `${study ? 'study ' : ''}${form.date}`);
  let asked = $state<{ place: string; items: readonly TimeEntryItem[] } | null>(null);
  let unread = $state<string | null>(null);
  const handed = $derived(
    draft?.near !== null && draft?.near !== undefined && form !== null && (draft.near.study === true) === study && draft.near.days.includes(form.date) ? draft.near.items : null,
  );
  $effect(() => {
    const date = form !== null && !form.allDay ? form.date : '';
    const of = place;
    if (date === '' || handed !== null || asked?.place === of || !app.canTimeEntries) return;
    const abort = new AbortController();
    (study ? app.studyEntriesIn(date, date, abort.signal) : app.timeEntriesIn(date, date, abort.signal)).then(
      (read) => {
        if (!abort.signal.aborted) asked = { place: of, items: read.items };
      },
      () => {
        // the day could not be read: the buttons say so instead of waiting for ever
        if (!abort.signal.aborted) unread = of;
      },
    );
    return () => abort.abort();
  });
  const dayItems = $derived(handed ?? (asked !== null && asked.place === place ? asked.items : null));
  // The projects to suggest, from the entries the form already has of its day; the token is free, the engine checks no list.
  const projectChoices = $derived([...new Set((dayItems ?? []).map((e) => e.project).filter((p): p is string => p !== undefined && p !== ''))].sort());
  const placed = $derived(form !== null && dayItems !== null ? (layoutEntries(dayItems, [form.date]).timed.get(form.date) ?? []) : null);
  type Reason = 'none' | 'open' | 'open_start' | 'start' | 'wait' | 'failed';
  /** The beginning the neighbours are looked for from; an open one is none. */
  const from = $derived(form === null || form.openStart === true ? null : minutesOf(form.start));
  const waiting = $derived<{ why: 'wait' | 'failed' }>({ why: unread !== null && unread === place ? 'failed' : 'wait' });
  const before = $derived<Joint | { why: 'wait' | 'failed' }>(placed === null || form === null ? waiting : previousEnd(placed, entry?.id ?? null, from));
  const after = $derived<Joint | { why: 'wait' | 'failed' }>(placed === null || form === null ? waiting : nextStart(placed, entry?.id ?? null, from));
  const joinHint = (side: 'start_prev' | 'end_next', joint: Joint | { why: 'wait' | 'failed' }): string =>
    'at' in joint ? t(`hint.form.time.${side}` as Key) : t(`hint.form.time.${side}.${joint.why as Reason}` as Key);
  function startAtPrevious(): void {
    if (!form || !('at' in before)) return;
    const next = clockOf(before.at);
    // an end that already runs up to the next entry stays (else the order of the two buttons would matter)
    const joined = 'at' in after && form.end === clockOf(after.at);
    if (!joined) form.end = endFollowingStart(form.start, next, form.end, '00:00');
    form.start = next;
  }
  function endAtNext(): void {
    if (!form || !('at' in after)) return;
    form.end = clockOf(after.at);
    form.open = false;
    provisional = null;
  }

  // The calendar an entry is of: the work time or the private study time (capability `time_study`). An event of another
  // calendar is taken over into the work time, where its key is looked for.
  const canChoose = $derived(app.canStudyTime && !draft?.origin);
  // The type the switch itself replaced ("work" by the type of study time): going back puts it back, unless the person
  // chose a type in between (`onchange` of the field), also the very one the switch had set.
  let replacedType = $state<string | null>(null);
  function toCalendar(next: boolean): void {
    if (!form) return;
    form.study = next;
    if (next && form.type === 'work') {
      // the type a new entry of the work time starts with says "work": not of study time
      replacedType = form.type;
      form.type = STUDY_TYPE;
    } else if (!next && replacedType !== null && form.type === STUDY_TYPE) {
      form.type = replacedType;
      replacedType = null;
    } else if (!next) {
      replacedType = null;
    }
  }

  // The learning path the time was spent on, and, if wanted, one point of it (capability `time_path`). The paths are read
  // when the form opens, the points of one when it is chosen. Only a point with a key can be named; a path that is no
  // longer listed (finished, gone) stays as it is written until another is chosen.
  let paths = $state.raw<Paths | null>(null);
  let pathDoc = $state.raw<PathDocument | null>(null);
  let pathsFailed = $state(false);
  const pathId = $derived((form?.path ?? '').split('#')[0] ?? '');
  const pointKey = $derived((form?.path ?? '').slice(pathId.length + 1));
  $effect(() => {
    if (draft === null || !app.canPathTime) return;
    const abort = new AbortController();
    pathsFailed = false;
    app.paths(abort.signal).then(
      (read) => {
        if (!abort.signal.aborted) paths = read;
      },
      () => {
        if (!abort.signal.aborted) pathsFailed = true;
      },
    );
    return () => abort.abort();
  });
  $effect(() => {
    const id = pathId;
    pathDoc = null;
    if (draft === null || id === '' || !app.canPathTime) return;
    const abort = new AbortController();
    app.path(id, abort.signal).then(
      (read) => {
        if (!abort.signal.aborted) pathDoc = read;
      },
      // a path that is gone has no points to offer; the one written stays in the choice
      () => undefined,
    );
    return () => abort.abort();
  });
  const pathItems = $derived(paths?.items ?? []);
  const points = $derived((pathDoc?.nodes ?? []).flatMap((n) => (n.key ? [{ key: n.key, label: `${'· '.repeat(n.depth)}${markHidden(labelText(n))}` }] : [])));

  // The note: read as Markdown until the person asks for the field; an empty one is the field at once.
  let writesNote = $state(true);
  let noteField: HTMLTextAreaElement | undefined = $state();
  let markdown = $state(loadMarkdown.loaded());
  $effect(() => {
    if (markdown || form === null || writesNote) return;
    loadMarkdown().then(
      (module) => (markdown = module),
      // the reader did not come: the note stays as it is written
      () => undefined,
    );
  });
  /** Whether the page can show the target of a link; one it cannot is no link. */
  function opens(target: NoteTarget): boolean {
    if (target.kind === 'meeting') return app.canMeetings;
    if (target.kind === 'contact') return app.canContacts;
    if (target.kind === 'report') return app.canReports;
    if (target.kind === 'path') return app.can('paths');
    if (target.kind === 'plan') return app.snapshot?.plans?.some((p) => p.id === target.id) === true;
    if (target.kind === 'project') return app.snapshot?.projects?.some((p) => p.id === target.id) === true;
    return true;
  }
  // the links count from the folder of the day file the note is in
  const links = $derived(noteRefs(entry?.area ?? form?.area ?? '', opens));
  const noteBlocks = $derived(markdown && form !== null && !writesNote ? markdown.parseMarkdown(noteLines(form.note), { refs: links.refs }) : []);
  async function writeNote(): Promise<void> {
    writesNote = true;
    await tick();
    noteField?.focus();
  }

  // A task, a meeting and a contact open over the form, which stays. Any other target is a view: the form closes for it,
  // and asks first when it holds something not saved.
  let leavingTo = $state<NoteTarget | null>(null);
  const changed = (): boolean => form !== null && draft !== null && JSON.stringify($state.snapshot(form)) !== JSON.stringify({ ...draft.form });
  function onNoteLink(ref: RefInline): void {
    const target = links.target(ref.href);
    if (target === null) return;
    if (target.kind === 'task') {
      if (!target.done && app.tasks.some((x) => x.id === target.id)) app.peek(target.id);
      // finished since the note was written, or its file in the Backlog
      else void app.openFinishedTask(target.id);
    } else if (target.kind === 'meeting') app.openMeeting(target.id);
    else if (target.kind === 'contact') app.openContact(target.id);
    else if (changed()) leavingTo = target;
    else goTo(target);
  }
  function goTo(target: NoteTarget): void {
    leavingTo = null;
    app.closeTimeEntry();
    if (target.kind === 'report') app.openReport(target.id);
    else if (target.kind === 'path') app.openPath(target.id);
    else if (target.kind === 'plan') app.openPlan(target.id);
    else if (target.kind === 'project') app.openProject(target.id);
  }

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!form || !canSave) return;
    busy = true;
    const done = await app.saveTimeEntry($state.snapshot(form) as TimeEntryForm, entry, draft?.origin ?? null);
    busy = false;
    if (done) app.closeTimeEntry();
  }

  async function remove(): Promise<void> {
    if (!entry || !editable || busy) return;
    busy = true;
    const done = await app.removeTimeEntry(entry);
    busy = false;
    if (done) app.closeTimeEntry();
  }

  // Attachments of an existing entry (capability `time_assets`): the engine binds them to the entry's stable key, so
  // they survive a move or an import. A new entry has no id yet; files are attached once it is saved (`time_attach`
  // through the upload route, `time_detach` to take one off). The phone has none of this (PC only).
  const canAttach = $derived(app.can('time_assets'));
  const canAddAttachment = $derived(canAttach && entry !== null && editable && app.can('time_attach'));
  const canRemoveAttachment = $derived(canAttach && entry !== null && editable && app.can('time_detach'));
  let liveAssets = $state<TimeAsset[]>([]);
  let dragOver = $state(false);
  let fileInput = $state<HTMLInputElement | undefined>();
  $effect(() => {
    // the entry the dialog shows changed: start the list from what the read gave
    liveAssets = entry?.assets ? [...entry.assets] : [];
  });

  // Opening one: a picture in the viewer, a recording in the player, as the files of a task. A file neither shows (a
  // PDF, a transcript) is its name alone, as there. The web variant reads no file of an entry, so it offers no button.
  const placeOf = (asset: TimeAsset): TimeAssetPlace | null =>
    import.meta.env.MODE === 'web' || entry === null ? null : timeAssetPlace(entry.id, asset);
  let viewing = $state<{ url: string; alt: string } | null>(null);
  let playing = $state<RecordingAsk | null>(null);
  /** The day whose recording was last played: the player stays for it after it was shut. */
  let played = $state<string | null>(null);
  /** The file that could not be shown, said in the list. */
  let unshown = $state<string | null>(null);
  /** The picture asked for last: an answer of one before it is dropped. */
  let wanted = 0;
  function closeImage(): void {
    wanted += 1;
    const shown = viewing;
    viewing = null;
    if (shown) givePictureBack(shown.url);
  }
  async function openAsset(asset: TimeAsset, place: TimeAssetPlace): Promise<void> {
    closeImage();
    unshown = null;
    if (place.opens === 'recording') {
      played = place.owner;
      playing = askFor(playing, place.file, 0);
      return;
    }
    const ask = wanted;
    const answer = await app.asset('time', place.owner, place.file);
    const url = answer !== null && answer !== 'same' ? await pictureOf(answer.blob, place.file) : null;
    if (ask !== wanted) {
      if (url) givePictureBack(url);
    } else if (url === null) unshown = markHidden(asset.name);
    else viewing = { url, alt: markHidden(asset.name) };
  }
  // Another entry, or the form shut: what was open of this one goes with it.
  $effect(() => {
    void draft;
    return () => {
      closeImage();
      playing = null;
      unshown = null;
    };
  });
  async function refreshAssets(): Promise<void> {
    if (entry === null || form === null) return;
    const read = await (study
      ? app.studyEntriesIn(form.date, form.date)
      : app.timeEntriesIn(form.date, form.date)
    ).catch(() => null);
    if (read === null) return;
    const now = read.items.find((e) => e.id === entry.id);
    liveAssets = now?.assets ? [...now.assets] : [];
  }
  async function attachFiles(files: readonly File[], pasted: boolean): Promise<void> {
    if (entry === null || !canAddAttachment) return;
    for (const file of files) {
      // A pasted picture is a screenshot; a chosen or dropped file takes the folder of its type (the engine's default
      // is `screenshot` when none fits).
      const kind: AssetKind | undefined = pasted ? 'screenshot' : kindOfFile(file);
      await app.attachFileAsset(entry.id, file, kind);
    }
    await refreshAssets();
  }
  function onPick(e: Event): void {
    const input = e.currentTarget as HTMLInputElement;
    const files = input.files ? [...input.files] : [];
    input.value = '';
    if (files.length > 0) void attachFiles(files, false);
  }
  function onDrop(e: DragEvent): void {
    e.preventDefault();
    dragOver = false;
    const files = e.dataTransfer?.files ? [...e.dataTransfer.files] : [];
    if (files.length > 0) void attachFiles(files, false);
  }
  function onPaste(e: ClipboardEvent): void {
    // A screenshot pasted anywhere in the dialog; text pasted into the note is left to the field.
    const images = e.clipboardData?.files ? [...e.clipboardData.files].filter((f) => f.type.startsWith('image/')) : [];
    if (images.length > 0 && canAddAttachment) {
      e.preventDefault();
      void attachFiles(images, true);
    }
  }
  async function removeAsset(asset: TimeAsset): Promise<void> {
    if (entry === null || !canRemoveAttachment) return;
    unshown = null;
    await app.write([{ op: 'time_detach', id: entry.id, name: asset.name, kind: asset.kind }], { undoable: false });
    await refreshAssets();
  }
  const assetKindLabel = (kind: TimeAsset['kind']): string => ta(`time.attach.kind.${kind}` as TimeAttachKey);
</script>

<dialog
  bind:this={dialog}
  class="time-entry"
  use:floating={{ kind: 'time-entry', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop={{ closeable: () => !busy }}
  aria-labelledby="time-entry-title"
  onclose={() => app.closeTimeEntry()}
  onpaste={onPaste}
  data-time-dialog
>
  {#if form}
    <form onsubmit={save}>
      <h2 id="time-entry-title">{t('time.form.heading')}</h2>
      {#if draft?.origin}<p class="muted" data-time-origin>{t('time.source', { source: draft.origin.source })}</p>{/if}
      {#if entry && (entry.source || entry.edited)}
        <p class="muted" data-time-origin>
          {#if entry.source}{t('time.source', { source: entry.source })}{/if}{#if entry.edited} · {t('time.edited')}{/if}
        </p>
      {/if}
      {#if !editable}<p class="muted">{t('time.form.read_only')}</p>{/if}
      <fieldset disabled={!editable}>
        {#if canChoose}
          <label data-hint={t('hint.form.time.calendar')}>
            <span>{t('time.form.calendar')}</span>
            <select value={study ? 'study' : 'work'} onchange={(e) => toCalendar(e.currentTarget.value === 'study')} aria-describedby="time-entry-study" data-time-calendar>
              <option value="work">{t('time.form.calendar.work')}</option>
              <option value="study">{t('time.study')}</option>
            </select>
          </label>
          <p id="time-entry-study" class="note" role="status" data-time-study-note>{study ? t('time.form.calendar.note') : ''}</p>
        {/if}
        <div class="row">
          <label data-hint={t('hint.form.time.area')}>
            <span>{t('time.form.area')}</span>
            <select bind:value={form.area} required data-time-area>
              {#each areas as a (a.value)}<option value={a.value} title={a.title}>{a.label}</option>{/each}
            </select>
          </label>
          <label data-hint={t('hint.form.time.date')}>
            <span>{t('time.form.date')}</span>
            <input type="date" bind:value={form.date} required data-time-date />
          </label>
        </div>
        <label class="check" data-hint={t('hint.form.time.all_day')}>
          <input type="checkbox" bind:checked={form.allDay} data-time-allday />
          <span>{t('time.form.all_day')}</span>
        </label>
        {#if !form.allDay}
          <div class="row">
            <label data-hint={t('hint.form.time.start')}>
              <span>{t('time.form.start')}</span>
              {#if form.openStart}
                <output class="open-end" data-time-start-is-open>{t('time.form.end_is_open')}</output>
              {:else}
                <input
                  type="time"
                  bind:value={() => form?.start ?? '', (v) => {
                    if (!form) return;
                    form.end = endFollowingStart(form.start, v, form.end, '00:00');
                    form.start = v;
                  }}
                  required
                  data-time-start
                />
              {/if}
            </label>
            <label data-hint={t('hint.form.time.end')}>
              <span>{t('time.form.end')}</span>
              {#if form.open}
                <output class="open-end" data-time-end-is-open>{t('time.form.end_is_open')}</output>
              {:else}
                <input
                  type="time"
                  bind:value={() => form?.end ?? '', (v) => {
                    if (!form) return;
                    form.end = v;
                    provisional = null;
                  }}
                  required
                  aria-describedby="time-entry-bad time-entry-provisional"
                  data-time-end
                />
              {/if}
            </label>
          </div>
          {#if editable}
            <div class="row ends">
              <button
                type="button"
                onclick={startAtPrevious}
                aria-disabled={'at' in before ? undefined : 'true'}
                data-hint={joinHint('start_prev', before)}
                data-time-start-prev>{t('time.form.start_prev')}</button
              >
              <button type="button" onclick={startAtNow} data-hint={t('hint.form.time.start_now')} data-time-start-now>{t('time.form.start_now')}</button>
              {#if app.canOpenStart}
                <button type="button" onclick={startOpen} aria-pressed={form.openStart === true} data-hint={t('hint.form.time.start_open')} data-time-start-open>{t('time.form.start_open')}</button>
              {/if}
              <button type="button" onclick={endAtNow} data-hint={t('hint.form.time.end_now')} data-time-end-now>{t('time.form.end_now')}</button>
              <button
                type="button"
                onclick={endOpen}
                aria-pressed={app.canOpenTime ? form.open === true : undefined}
                data-hint={t(app.canOpenTime ? 'hint.form.time.end_open.live' : 'hint.form.time.end_open')}
                data-time-end-open>{t('time.form.end_open')}</button
              >
              <button
                type="button"
                onclick={endAtNext}
                aria-disabled={'at' in after ? undefined : 'true'}
                data-hint={joinHint('end_next', after)}
                data-time-end-next>{t('time.form.end_next')}</button
              >
            </div>
          {/if}
          <p id="time-entry-bad" class="bad" class:hidden={!badTime} role="status">{t('time.form.bad_time')}</p>
          <!-- way A: the end "end open" put in, said in words (the field may have held it already) -->
          <p id="time-entry-provisional" class="note" role="status" data-time-end-provisional>
            {provisional === null || form.open === true ? '' : t('time.form.end_open_set', { end: provisional })}
          </p>
          <!-- way B: an open entry counts up to now on its own day only; on a day gone by it counts nothing, check reports it -->
          <p class="note" role="status" data-time-open-past>{form.open === true && form.date < app.today ? t('time.form.open_past') : ''}</p>
          <p class="note" role="status" data-time-open-start-note>{form.openStart === true ? t('time.form.open_start_note') : ''}</p>
        {/if}
        <div class="row">
          <label data-hint={t('hint.form.time.type')}>
            <span>{t('time.form.type')}</span>
            <select bind:value={form.type} onchange={() => (replacedType = null)} data-time-type>
              <!-- a type the engine does not know is kept and listed: named here, or the field would be empty -->
              {#if entry && typeLabel(app.timeBook, entry.type, app.lang) === null}
                <option value={entry.type}>{t('time.type.unknown')}: {entry.type}</option>
              {/if}
              {#each offeredGroups(app.timeBook, keptTypes) as group (group.category ?? '')}
                <optgroup label={groupLabel(app.timeBook, group.category, app.lang, (x) => t(`time.group.${x}` as Key))}>
                  {#each group.types as info (info.name)}<option value={info.name}>{typeLabel(app.timeBook, info.name, app.lang)}</option>{/each}
                </optgroup>
              {/each}
            </select>
          </label>
          {#if form.type === 'absence'}
            <label data-hint={t('hint.form.time.reason')}>
              <span>{t('time.form.reason')}</span>
              <select bind:value={form.reason} data-time-reason>
                <option value="">{t('time.form.reason.none')}</option>
                {#each TIME_REASONS as reason (reason)}<option value={reason}>{t(`time.reason.${reason}` as Key)}</option>{/each}
              </select>
            </label>
          {/if}
        </div>
        {#if app.canPathTime}
          <div class="row">
            <label data-hint={t('hint.form.time.path')}>
              <span>{t('time.form.path')}</span>
              <select
                value={pathId}
                onchange={(e) => {
                  if (form) form.path = e.currentTarget.value;
                }}
                data-time-path
              >
                <option value="">{t('time.form.path.none')}</option>
                {#if pathId !== '' && !pathItems.some((p) => p.id === pathId)}<option value={pathId}>{pathId}</option>{/if}
                {#each pathItems as p (p.id)}<option value={p.id}>{markHidden(p.title)}</option>{/each}
              </select>
            </label>
            {#if pathId !== '' && (points.length > 0 || pointKey !== '')}
              <label data-hint={t('hint.form.time.point')}>
                <span>{t('time.form.point')}</span>
                <select
                  value={pointKey}
                  onchange={(e) => {
                    if (form) form.path = e.currentTarget.value === '' ? pathId : `${pathId}#${e.currentTarget.value}`;
                  }}
                  data-time-point
                >
                  <option value="">{t('time.form.point.whole')}</option>
                  {#if pointKey !== '' && !points.some((p) => p.key === pointKey)}<option value={pointKey}>{pointKey}</option>{/if}
                  {#each points as p (p.key)}<option value={p.key}>{p.label}</option>{/each}
                </select>
              </label>
            {/if}
          </div>
          {#if pathsFailed}<p class="note" role="status">{t('time.form.path.failed')}</p>{/if}
        {/if}
        {#if app.can('time_projects')}
          <label data-hint={t('hint.form.time.project')}>
            <span>{t('time.form.project')}</span>
            <input
              type="text"
              list="time-entry-projects"
              autocomplete="off"
              spellcheck="false"
              value={form.project ?? ''}
              oninput={(e) => {
                if (form) form.project = e.currentTarget.value;
              }}
              aria-invalid={projectBad ? 'true' : undefined}
              aria-describedby="time-entry-project-bad"
              data-time-project
            />
            <datalist id="time-entry-projects">
              {#each projectChoices as p (p)}<option value={p}></option>{/each}
            </datalist>
          </label>
          <p id="time-entry-project-bad" class="bad" class:hidden={!projectBad} role="status">{t('time.form.project.bad')}</p>
        {/if}
        {#if app.can('time_cases')}
          <div class="row">
            <label data-hint={t('hint.form.time.case_kind')}>
              <span>{t('time.form.case_kind')}</span>
              <select
                value={form.caseKind ?? ''}
                onchange={(e) => {
                  if (!form) return;
                  const v = e.currentTarget.value;
                  form.caseKind = v === '' ? undefined : (v as 'sap' | 'cs');
                  if (form.caseKind === undefined) form.caseFlow = undefined;
                }}
                data-time-case-kind
              >
                <option value="">{t('time.form.case.none')}</option>
                <option value="sap">SAP</option>
                <option value="cs">CS</option>
              </select>
            </label>
            {#if (form.caseKind ?? '') !== ''}
              <label data-hint={t('hint.form.time.case_flow')}>
                <span>{t('time.form.case_flow')}</span>
                <select
                  value={form.caseFlow ?? ''}
                  onchange={(e) => {
                    if (form) form.caseFlow = e.currentTarget.value === '' ? undefined : (e.currentTarget.value as 'handover' | 'fts');
                  }}
                  data-time-case-flow
                >
                  <option value="">{t('time.form.case.none')}</option>
                  <option value="handover">{t('time.case_flow.handover')}</option>
                  <option value="fts">{t('time.case_flow.fts')}</option>
                </select>
              </label>
            {/if}
          </div>
        {/if}
        <label data-hint={t('hint.form.time.title')}>
          <span>{t('time.form.title')}</span>
          <!-- svelte-ignore a11y_autofocus -->
          <input type="text" bind:value={form.title} maxlength="300" spellcheck="true" autofocus data-time-title />
        </label>
        <label data-hint={t('hint.form.time.tags')}>
          <span>{t('time.form.tags')}</span>
          <input type="text" bind:value={form.tags} autocomplete="off" spellcheck="false" data-time-tags />
        </label>
        {#if writesNote}
          <label data-hint={t('hint.form.time.note')}>
            <span>{t('time.form.note')}</span>
            <textarea bind:this={noteField} bind:value={form.note} use:growField rows="3" maxlength="2000" spellcheck="true" data-time-note></textarea>
          </label>
        {:else}
          <div class="read-note" role="group" aria-labelledby="time-entry-note">
            <div class="note-head">
              <span id="time-entry-note">{t('time.form.note')}</span>
              {#if editable}<button type="button" onclick={() => void writeNote()} data-time-note-edit>{t('time.form.note.edit')}</button>{/if}
            </div>
            <div class="prose" class:plain={!markdown} data-time-note-text>
              {#if markdown}<Blocks blocks={noteBlocks} headingBase={2} onref={onNoteLink} />{:else}{markHidden(form.note)}{/if}
            </div>
          </div>
        {/if}
      </fieldset>
      {#if canAttach}
        <fieldset class="attachments" data-time-attachments>
          <span class="legend">{ta('time.attach.heading')}</span>
          {#if entry === null}
            <p class="note" data-time-attach-save-first>{ta('time.attach.save_first')}</p>
          {:else}
            {#if liveAssets.length === 0}
              <p class="note" data-time-attach-none>{ta('time.attach.none')}</p>
            {:else}
              <ul class="assets" data-time-attach-list>
                {#each liveAssets as asset (asset.kind + '/' + asset.name)}
                  {@const place = placeOf(asset)}
                  <li>
                    <span class="kind">{assetKindLabel(asset.kind)}</span>
                    {#if place !== null}
                      <button type="button" class="name open" aria-haspopup="dialog" aria-label={ta('time.attach.open_one', { name: markHidden(asset.name) })} onclick={() => void openAsset(asset, place)} data-time-attach-open>{markHidden(asset.name)}</button>
                    {:else}
                      <span class="name">{markHidden(asset.name)}</span>
                    {/if}
                    {#if canRemoveAttachment}
                      <button type="button" class="link danger" onclick={() => void removeAsset(asset)} aria-label={ta('time.attach.remove_one', { name: asset.name })} data-time-attach-remove>{ta('time.attach.remove')}</button>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
            {#if unshown !== null}<p class="bad" role="alert" data-time-attach-unshown>{ta('time.attach.open_failed', { name: unshown })}</p>{/if}
            {#if canAddAttachment}
              <!-- svelte-ignore a11y_no_static_element_interactions -->
              <div class="dropzone" class:over={dragOver} ondragover={(e) => { e.preventDefault(); dragOver = true; }} ondragleave={() => (dragOver = false)} ondrop={onDrop}>
                <button type="button" onclick={() => fileInput?.click()} disabled={app.uploading !== null} data-time-attach-add>{ta('time.attach.add')}</button>
                <p class="hint">{app.uploading === entry?.id ? ta('time.attach.busy') : ta('time.attach.hint')}</p>
                <input bind:this={fileInput} type="file" multiple hidden onchange={onPick} data-time-attach-input />
              </div>
            {/if}
          {/if}
        </fieldset>
      {/if}
      {#if leavingTo !== null}
        {@const target = leavingTo}
        <LeaveAsk confirm={t('leave.confirm')} discard={t('leave.discard')} keep={t('leave.keep')} ondiscard={() => goTo(target)} onkeep={() => (leavingTo = null)} />
      {/if}
      <div class="buttons">
        {#if entry && editable}
          <button type="button" class="danger" onclick={() => void remove()} disabled={busy} data-time-remove>{t('time.form.remove')}</button>
        {/if}
        <span class="grow"></span>
        <button type="button" onclick={() => dialog?.close()} data-time-cancel>{t('time.form.cancel')}</button>
        {#if editable}
          <button type="submit" class="primary" disabled={!canSave} data-time-save>{t('time.form.save')}</button>
        {/if}
      </div>
    </form>
  {/if}
  {#if played !== null}
    <!-- In the dialog: what lies outside a modal one cannot be reached. -->
    <Lazy
      {app}
      load={() => import('./RecordingPlayer.svelte')}
      extra={{ kind: 'time' as const, owner: played, place: playing, onclose: () => (playing = null) }}
    />
  {/if}
</dialog>
<ImageViewer image={viewing} close={closeImage} label={{ close: t('image.close'), view: t('image.view'), window: t('image.window') }} />

<style>
  dialog {
    width: min(34rem, calc(100vw - 2rem));
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.2rem;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.6rem;
    font-size: 1.1rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  label.check {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
  }
  .row > label {
    flex: 1 1 10rem;
  }
  input,
  select,
  textarea {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    font: inherit;
    min-width: 0;
  }
  /* as tall as its text (`growField` where the browser does not do it), up to a limit beyond which it scrolls */
  textarea {
    min-block-size: 4.5em;
    max-block-size: 50vh;
  }
  @supports (field-sizing: content) {
    textarea {
      field-sizing: content;
    }
  }
  .read-note {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .note-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 0.5rem;
  }
  .prose {
    border-inline-start: 3px solid var(--line);
    padding-inline-start: 0.6rem;
    overflow-wrap: anywhere;
  }
  .prose.plain {
    white-space: pre-wrap;
  }
  /* the look of the page's buttons, not the browser's: in dark the browser's face (#6b6b6b) under the text is 4.34, below 4.5 */
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    cursor: pointer;
  }
  button:disabled,
  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0 0 0.5rem;
  }
  .bad {
    color: var(--bad);
    margin: 0;
    font-size: 0.85rem;
  }
  /* the space of the message stays, so no button moves under the pointer */
  .bad.hidden {
    visibility: hidden;
  }
  .attachments {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .attachments .legend {
    font-weight: 600;
  }
  .assets {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .assets li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .assets .kind {
    color: var(--muted);
    font-size: 0.85em;
    min-width: 5rem;
  }
  .assets .name {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .assets .open {
    border: 0;
    padding: 0;
    background: none;
    color: var(--accent);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .assets .open:hover {
    text-decoration: underline;
  }
  .assets .link.danger {
    color: var(--bad);
  }
  .dropzone {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding: 0.5rem;
    border: 1px dashed var(--border);
    border-radius: var(--radius);
  }
  .dropzone.over {
    border-color: var(--line);
    background: var(--surface-2);
  }
  .dropzone .hint {
    color: var(--muted);
    margin: 0;
    font-size: 0.9em;
  }
  .note {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  /* "end open" pressed: the end field says "open" in its place (way B) */
  .ends button[aria-pressed='true'] {
    border-color: var(--accent);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .open-end {
    display: block;
    border: 1px dashed var(--line);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    color: var(--muted);
    font-style: italic;
  }
  .buttons {
    display: flex;
    gap: 0.5rem;
    margin-top: 0.8rem;
  }
  .grow {
    flex: 1;
  }
  .danger {
    color: var(--bad);
  }
</style>
