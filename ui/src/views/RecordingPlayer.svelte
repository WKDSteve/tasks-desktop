<script lang="ts">
  // The player of a container's recordings: the window of the kit (`VideoFloat`), fed by this page. It reads the
  // recording from the hub in parts with the session (`lib/recordingRead.ts`), holds the one blob address of it and
  // gives it back when the window closes or turns to another recording. Loaded when a recording is first opened: a
  // page nobody plays anything on never gets this chunk.
  import VideoFloat from 'appkit-ui/VideoFloat.svelte';
  import { sourceHolder } from 'appkit-ui/video-source';
  import { stampLink, videoFloatLabels } from 'appkit-ui/video-time';
  import { tick, untrack } from 'svelte';
  import type { AssetOwner } from '../lib/api';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { ChapterDraft } from '../lib/chapterDraft.svelte';
  import { chapterDraftKey } from '../lib/chapterDraftKey';
  import { chaptersFor, type RecordingChapters } from '../lib/chapters';
  import type { Chapter } from '../lib/contract';
  import { readRecording, RecordingError } from '../lib/recordingRead';
  import { isSound, recordingName, type RecordingAsk } from '../lib/recordings';
  import { insertAtPlace, writePlaceIn } from '../lib/writePlace';
  import ChapterForm from './ChapterForm.svelte';

  let {
    app,
    kind,
    owner,
    place,
    onclose,
  }: {
    app: App;
    /** The container the recording belongs to. */
    kind: AssetOwner;
    owner: string;
    /** The place asked for; null: nothing is played and the window is shut. */
    place: RecordingAsk | null;
    onclose: () => void;
  } = $props();

  const t = (key: Key, params?: Record<string, string | number>) => translate(app.lang, key, params);
  const labels = $derived(videoFloatLabels((key) => t(key as Key)));

  const holder = sourceHolder();
  let src = $state<string | null>(null);
  let progress = $state<number | null>(null);
  let problem = $state<string | null>(null);
  /** The recording `src` is the address of (or is read for). */
  let held: string | null = null;
  /** The ask that was last answered: the same place asked again is led to once more. */
  let answered = 0;
  let player: { leadTo(seconds: number): void } | undefined = $state();

  const file = $derived(place?.file ?? null);
  /**
   * A recording of a calendar entry: the engine knows no chapters of it, and the note of the entry plays no link to a
   * place in it, so neither is offered.
   */
  const ofTime = $derived(kind === 'time');

  // Another recording (or none): what was held is given back, a read under way is ended, the new one is read.
  $effect(() => {
    const wanted = file;
    const from = `${kind}\n${owner}`;
    untrack(() => void turnTo(wanted, from));
  });
  $effect(() => () => holder.close());

  async function turnTo(wanted: string | null, from: string): Promise<void> {
    const key = wanted === null ? null : `${from}\n${wanted}`;
    if (key === held) return;
    held = key;
    src = null;
    progress = null;
    problem = null;
    if (wanted === null) {
      holder.close();
      return;
    }
    const answer = await holder.open(
      (signal, heard) => readRecording((headers, s) => app.media(kind, owner, wanted, headers, s), signal, heard),
      (done, total) => (progress = total ? done / total : null),
    );
    if (answer === 'gone') return;
    if (answer === 'too_large') problem = t('recording.too_large', { file: wanted });
    else if ('url' in answer) src = answer.url;
    else problem = t(`recording.${answer.failed instanceof RecordingError ? answer.failed.problem : 'failed'}` as Key, { file: wanted });
  }

  // takt, the player of the family, on the PC of the hub: offered for a film while it is installed there (it takes no
  // sound alone). A paired phone gets no answer, so no button; the web variant has no hub and is built without it.
  let takt = $state(false);
  $effect(() => {
    const wanted = file;
    takt = false;
    if (import.meta.env.MODE === 'web' || wanted === null || isSound(wanted)) return;
    const stop = new AbortController();
    untrack(
      () =>
        void app.taktAvailable(stop.signal).then((there) => {
          if (!stop.signal.aborted) takt = there;
        }),
    );
    return () => stop.abort();
  });
  /** takt takes over at the second the page is at, and the page stops playing: two sounds at once help nobody. */
  async function openInTakt(event: MouseEvent): Promise<void> {
    const wanted = file;
    const view = (event.currentTarget as HTMLElement).closest('[data-video-float]')?.querySelector('video');
    if (wanted === null || !view) return;
    if (await app.openInTakt(kind, owner, wanted, Math.max(0, Math.floor(view.currentTime * 1000)))) view.pause();
  }

  // The chapters of the recording, as the engine reads them (capability `chapters`). They are asked with every
  // recording opened, and again after every write of the page (its own, and an undo): a chapters file is no task, so
  // nothing else tells the page when it changed. An engine without them, a read that fails or a recording the answer
  // does not name: the player has no chapters, offers no change of them, and plays all the same.
  let read = $state<RecordingChapters | null>(null);
  /** What the newest read came to; null: it is on its way, and none was done before. */
  let answer = $state<'read' | 'failed' | null>(null);
  /** They were read, and reading them again failed: what is shown may be old, so no change begins on it. */
  const stale = $derived(answer === 'failed' && read !== null);
  let asked: AbortController | null = null;
  /** The newest read: one that was overtaken is done when that one is. */
  let latest: Promise<void> = Promise.resolve();
  const readChapters = (): Promise<void> => (latest = askChapters());
  async function askChapters(): Promise<void> {
    asked?.abort();
    const wanted = file;
    if (wanted === null || ofTime || !app.can('chapters')) return;
    const stop = new AbortController();
    asked = stop;
    try {
      const doc = await app.chapters(owner, stop.signal);
      if (!stop.signal.aborted) {
        read = chaptersFor(doc, wanted);
        answer = 'read';
        await compare();
      }
    } catch {
      // what was read before stands, and the player says that it may be old
      if (!stop.signal.aborted) answer = 'failed';
    }
    if (asked !== stop) await latest;
  }
  // derived: `app` is a prop too, and reading it in an effect would follow every new set of props
  const vault = $derived(app.chapterVault);
  $effect(() => {
    void file;
    void owner;
    void vault;
    untrack(() => {
      read = null;
      answer = null;
      void readChapters();
    });
    return () => asked?.abort();
  });
  let writesSeen = untrack(() => app.writes);
  $effect(() => {
    const writes = app.writes;
    untrack(() => {
      if (writes === writesSeen) return;
      writesSeen = writes;
      void readChapters();
    });
  });

  // Changing them: one draft for each recording, kept by the page (`App.chapterDrafts`), so a window closed by mistake,
  // the meeting or the task it stands in closed, or another recording opened loses nothing that was typed.
  const drafts = $derived(app.chapterDrafts);
  const draftKey = $derived(file === null ? null : chapterDraftKey(app.chapterVault, kind, owner, file));
  const draft = $derived(draftKey === null ? undefined : drafts.get(draftKey));
  const changeable = $derived(read !== null && !app.readOnly);
  // A draft is shown whatever became of its recording: what cannot be seen could be neither saved nor thrown away, and
  // the page would go on asking before it is left.
  const unread = $derived(answer === 'failed' || (answer === 'read' && read === null));
  let form: { focusRow(key: number, field?: 'at' | 'title'): Promise<void> } | undefined = $state();
  let editButton: HTMLButtonElement | undefined = $state();

  function editing(): ChapterDraft | null {
    if (draft) return draft;
    if (draftKey === null || read === null || stale) return null;
    const made = new ChapterDraft(read.written, read.etag);
    drafts.set(draftKey, made);
    return made;
  }
  /** The draft of this recording and what was just read: one without a word typed into it goes with the file. */
  async function compare(): Promise<void> {
    if (!draft || draftKey === null) return;
    if (read === null) {
      if (!draft.changed && !draft.sending) await endEdit(draftKey);
      return;
    }
    const field = document.activeElement?.closest<HTMLElement>('[data-chapter-form] [data-field]');
    const at = field ? draft.rows.findIndex((r) => String(r.key) === field.closest<HTMLElement>('[data-chapter-row]')?.dataset['chapterRow']) : -1;
    if (!draft.seen(read.written, read.etag) || at < 0) return;
    // the field with the focus went with its row: the one in its place takes it
    const next = draft.rows[at] ?? draft.rows.at(-1);
    if (next) await form?.focusRow(next.key, field?.dataset['field'] === 'at' ? 'at' : 'title');
  }
  async function edit(): Promise<void> {
    const first = editing()?.rows[0];
    await tick();
    if (first) await form?.focusRow(first.key);
  }
  async function chapterHere(seconds: number): Promise<void> {
    const key = editing()?.add(seconds);
    await tick();
    if (key !== undefined) await form?.focusRow(key);
  }
  /**
   * The form goes, and with it the button that had the focus: it stays in the player ("Edit chapters", or "Chapter here"
   * while the recording has none), else it fell to the page, and the keys of the player with it. Who went on elsewhere
   * while the write was on its way keeps the place.
   */
  async function endEdit(key: string): Promise<void> {
    const view = anchor?.nextElementSibling;
    const at = document.activeElement;
    const here = at === null || at === document.body || at.closest('[data-chapter-form]') !== null;
    drafts.delete(key);
    await tick();
    if (key !== draftKey || !here) return;
    const next = editButton ?? view?.querySelector<HTMLElement>('[data-video-chapter-here]') ?? view;
    if (next instanceof HTMLElement) next.focus();
  }

  /**
   * Writes the draft on the version it was made from. Refused because the file is another one by now, the draft stays,
   * says so and is of the new version from then on: the list above it shows what is there, and saving again replaces it.
   */
  async function saveChapters(list: Chapter[]): Promise<void> {
    const key = draftKey;
    const asset = file;
    const sent = draft;
    if (key === null || asset === null || !sent) return;
    const id = owner;
    const base = sent.base;
    const typed = sent.typed;
    const written = vault;
    let conflict = false;
    sent.sending = true;
    const writing = app.stillReadsChapterVault(written).then((still) =>
      still
        ? app.write([{ op: 'chapters_set', id, asset, chapters: { list }, ...(base === undefined ? {} : { if_match: base }) }], {
            onAnswer: (said) => {
              conflict = said.results.some((r) => !r.ok && r.error?.code === 'conflict');
              // The form says it itself. When it went meanwhile (the window shut, another recording), nothing would:
              // the page says it, and names the recording.
              if (conflict && !sent.shown) app.say('error', 'recording.chapters.refused', { file: recordingName(asset) });
              return conflict;
            },
          })
        : null,
    );
    const result = await writing.finally(() => (sent.sending = false));
    if (result !== null && result.results.every((r) => r.ok)) {
      sent.filed(typed, result.results[0]?.etag);
      // The form goes only when the list above it is the one just written: the next change begins on that list.
      if (key === draftKey) await readChapters();
      // typed on while the write was on its way: that stays, on the version the write left
      if (!sent.changed && drafts.get(key) === sent) await endEdit(key);
      return;
    }
    // The next read that comes through gives a refused draft the version of the file (`ChapterDraft.seen`): the one
    // asked here, or the one of the window opened again.
    sent.overtaken ||= conflict;
    if (key !== draftKey) return;
    await readChapters();
    if (key !== draftKey || conflict || answer !== 'read' || read === null) return;
    if (read.etag !== base && sent.changed) {
      sent.overtaken = true;
      sent.base = read.etag;
    }
  }

  // "Insert timestamp": a link to the running second goes into the text the person writes in, at the caret; saving it
  // is that field's own way (through the engine, as every change). The field is one of the container the player stands
  // in (its page, its detail), the one that last had the focus: a press of the button takes the focus from it. Without
  // such a field the player says so. A recording whose name the reader would not take back gets no button: a link
  // nobody can open is never offered.
  let anchor: HTMLElement | undefined = $state();
  const linkable = $derived(!ofTime && file !== null && stampLink(file, 0) !== null);
  function insertStamp(seconds: number): void {
    const link = file === null ? null : stampLink(file, seconds);
    const root = anchor?.parentElement;
    const field = root ? writePlaceIn(root, (el) => el.closest('[data-video-float]') !== null) : null;
    if (link === null || field === null || !insertAtPlace(field, link)) app.say('error', 'recording.stamp.no_place');
  }

  // The same place asked a second time while it plays: the second it names is the same, so the window is led.
  $effect(() => {
    const ask = place?.ask ?? 0;
    const at = place?.start ?? 0;
    const playing = src !== null;
    untrack(() => {
      if (ask === 0) {
        answered = 0;
        return;
      }
      if (!playing) return;
      if (answered !== 0 && ask !== answered) player?.leadTo(at);
      answered = ask;
    });
  });
</script>

<span hidden bind:this={anchor}></span>
<VideoFloat
  bind:this={player}
  open={place !== null}
  {src}
  title={place ? recordingName(place.file) : ''}
  start={place?.start ?? 0}
  {progress}
  {problem}
  chapters={read?.chapters ?? []}
  {labels}
  sound={place !== null && isSound(place.file)}
  {onclose}
  oninsertstamp={linkable ? insertStamp : undefined}
  onchapterhere={!app.readOnly && (draft || (read !== null && !stale)) ? (s) => void chapterHere(s) : undefined}
  float={floating}
  floatParams={{ kind: 'recording', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
>
  {#if import.meta.env.MODE !== 'web' && takt}
    <button type="button" class="edit" data-video-takt onclick={(event) => void openInTakt(event)}>{t('recording.takt')}</button>
  {/if}
  {#if !app.readOnly && draft && draftKey !== null}
    {@const key = draftKey}
    {#key key}
      <ChapterForm bind:this={form} {app} {draft} {unread} lossy={(read?.problems ?? 0) > 0} onsave={(list) => void saveChapters(list)} ondiscard={() => void endEdit(key)} />
    {/key}
  {:else if changeable && stale}
    <p class="stale" data-chapters-stale>{t('recording.chapters.stale')}</p>
  {:else if changeable && (read?.chapters.length ?? 0) > 0}
    <button type="button" class="edit" bind:this={editButton} data-chapters-edit onclick={() => void edit()}>{t('recording.chapters.edit')}</button>
  {/if}
</VideoFloat>

<style>
  .stale {
    margin: 0.5rem 0 0;
    color: var(--muted);
  }
  .edit {
    align-self: start;
    justify-self: start;
    margin-block-start: 0.5rem;
    padding: 0.3rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
  }
</style>
