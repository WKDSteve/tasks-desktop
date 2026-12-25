<script lang="ts">
  // The call of a meeting in the tab Result (capability `meeting_call_files` of the engine): with an address to join,
  // its own section (the service, the link, Join) with three rows, the transcript, the recording and the summary
  // (recap); a meeting in a room has the same three rows without the call. Without the capability (an older engine) only
  // the link of the recording, as before. A transcript and a recording are an address or a file of the
  // meeting: typed, or chosen with "Choose …", which attaches the file (`assets/transcripts/`, `assets/videos/`,
  // `assets/audio/`) and names it in the field. The summary is text: typed, pasted from the clipboard, taken from a
  // file or from the transcript, written as the section `## Zusammenfassung` / `## Recap`. A transcript of text
  // (`vtt`, `srt`, `txt`, `md`) is read through the hub (`meeting/transcript`) and shown as lines with their times.
  import type { App } from '../lib/app.svelte';
  import type { MeetingDocument, Result } from '../lib/contract';
  import type { Op } from '../lib/api';
  import { translate, type Key } from '../lib/i18n';
  import { joinLink } from '../lib/meetingLink';
  import {
    MAX_RECAP_FILE_BYTES,
    RECORDING_ACCEPT,
    TRANSCRIPT_ACCEPT,
    callFileName,
    cueText,
    cuesOf,
    isCallFile,
    recapFromFile,
    recapHeading,
    recordingKind,
    type Cue,
  } from '../lib/meetingCall';
  import { withComments } from '../lib/meetings';
  import { hasRecordingLink, isRecording } from '../lib/recordings';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import Blocks from 'appkit-ui/Blocks.svelte';
  import { stampSeconds } from 'appkit-ui/video-time';
  import { markHidden } from '../lib/text';
  import { tick, untrack } from 'svelte';

  let {
    app,
    doc,
    canWrite,
    busy,
    send,
    guard,
    onplay,
  }: {
    app: App;
    doc: MeetingDocument;
    canWrite: boolean;
    busy: boolean;
    send: (op: Op) => Promise<Result | null>;
    guard: () => { if_match?: string };
    /** Open the player of the page on a recording of this meeting, at a second; without it nothing here plays. */
    onplay?: (file: string, start: number) => void;
  } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const m = $derived(doc.meeting);
  const id = $derived(m.id);
  const join = $derived(joinLink(m.online));
  const online = $derived(typeof m.online === 'string' && m.online !== '');
  const canFiles = $derived(app.can('meeting_call_files'));
  const canAttach = $derived(canWrite && canFiles && app.canAttach);
  /** The recording of the call, when it is a file of the meeting the player plays: the times of the transcript lead into it. */
  const played = $derived(onplay && isRecording(m.recording) ? m.recording : null);

  // The transcript as lines, read when the person opens it (and again after its field was saved).
  let lines = $state<{ cues: Cue[]; cut: boolean } | 'none' | 'loading' | { failed: string } | null>(null);

  // What is typed: what was read, until the person changes it; another meeting starts from its own.
  let transcriptText = $state('');
  let transcriptDirty = $state(false);
  let recordingText = $state('');
  let recordingDirty = $state(false);
  let recapText = $state('');
  let recapDirty = $state(false);
  let shownFor = '';
  $effect(() => {
    const which = id;
    const transcript = m.transcript ?? '';
    const recording = m.recording ?? '';
    const recap = doc.recap ?? '';
    untrack(() => {
      if (shownFor !== which) {
        shownFor = which;
        transcriptDirty = recordingDirty = recapDirty = false;
        lines = null;
      }
      if (!transcriptDirty) transcriptText = transcript;
      if (!recordingDirty) recordingText = recording;
      if (!recapDirty) recapText = recap;
    });
  });

  async function saveField(field: 'transcript' | 'recording', value: string): Promise<boolean> {
    const text = value.trim();
    const result = await send({ op: 'meeting_set', id, patch: { [field]: text === '' ? null : text }, ...guard() });
    return result?.results.every((r) => r.ok) ?? false;
  }

  async function saveTranscript(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (await saveField('transcript', transcriptText)) {
      transcriptDirty = false;
      lines = null;
    }
  }

  async function saveRecording(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (await saveField('recording', recordingText)) recordingDirty = false;
  }

  async function saveRecap(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (doc.body_truncated) return;
    const heading = recapHeading(doc.body);
    const result = await send({ op: 'set_section', id, heading: `## ${heading}`, text: withComments(doc.body, heading, recapText.trim()), ...guard() });
    if (result?.results.every((r) => r.ok)) recapDirty = false;
  }

  // "Choose …": the file becomes a file of the meeting, then its path is the field's value, written at once.
  let transcriptPicker: HTMLInputElement | undefined = $state();
  let recordingPicker: HTMLInputElement | undefined = $state();
  let recapPicker: HTMLInputElement | undefined = $state();

  // The page reads the meeting again after an upload (`app.writes`) and refuses a write while it reads: the path of
  // the new file is written once that read is in, on the version it read.
  let quietWaiters: (() => void)[] = [];
  $effect(() => {
    if (busy) return;
    const waiting = quietWaiters;
    quietWaiters = [];
    for (const resolve of waiting) resolve();
  });
  async function quiet(): Promise<void> {
    await tick();
    if (!busy) return;
    await new Promise<void>((resolve) => quietWaiters.push(resolve));
  }

  async function attached(input: HTMLInputElement, field: 'transcript' | 'recording'): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    const kind = field === 'transcript' ? 'transcript' : recordingKind(file);
    const asset = await app.attachFileAsset(id, file, kind);
    if (!asset) return;
    await quiet();
    if (await saveField(field, asset)) {
      if (field === 'transcript') {
        transcriptDirty = false;
        lines = null;
      } else recordingDirty = false;
    }
  }

  async function paste(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim() === '') return;
      recapText = recapText.trim() === '' ? text.trim() : `${recapText.trim()}\n\n${text.trim()}`;
      recapDirty = true;
    } catch {
      app.tell('error', 'meeting.recap.paste_failed');
    }
  }
  const canPaste = typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';

  async function fromFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_RECAP_FILE_BYTES) {
      app.tell('error', 'meeting.recap.file_failed');
      return;
    }
    try {
      recapText = recapFromFile(await file.text());
      recapDirty = true;
    } catch {
      app.tell('error', 'meeting.recap.file_failed');
    }
  }

  const readable = $derived(isCallFile(m.transcript) && /\.(vtt|srt|txt|md)$/i.test(m.transcript ?? ''));
  async function readTranscript(): Promise<void> {
    // Read once: again only after nothing could be read or the read failed; never while a read is on its way.
    if (lines === 'loading' || (lines !== null && typeof lines === 'object' && 'cues' in lines)) return;
    lines = 'loading';
    try {
      const text = await app.meetingTranscript(id);
      lines = text === null ? 'none' : cuesOf(text);
    } catch (error) {
      lines = { failed: (error as { code?: string })?.code ?? 'offline' };
    }
  }
  function toggled(event: Event): void {
    if ((event.currentTarget as HTMLDetailsElement).open) void readTranscript();
  }
  function takeTranscript(): void {
    if (lines === null || typeof lines === 'string' || 'failed' in lines) return;
    recapText = cueText(lines.cues);
    recapDirty = true;
  }
</script>

<section aria-labelledby="meeting-call" data-meeting-call>
  <h3 id="meeting-call">{online ? t('meeting.call') : t('meeting.call.offline')}</h3>
  {#if online}
    <dl class="call">
      {#if m.online_service}
        <dt>{t('meeting.call.service')}</dt>
        <dd>{t(`meeting.service.${m.online_service}` as Key)}</dd>
      {/if}
      <dt>{t('meeting.call.link')}</dt>
      <dd class="link">
        {#if join}<a class="button join" href={join} target="_blank" rel="noopener noreferrer">{t('meeting.join')}</a>{/if}
        <span class="muted">{markHidden(m.online ?? '')}</span>
      </dd>
    </dl>
  {/if}

  {#if canFiles || m.transcript}
    <h4>{t('meeting.transcript')}</h4>
    {#if m.transcript}
      {#if isCallFile(m.transcript)}
        <p class="muted">{t('meeting.call.file', { name: markHidden(callFileName(m.transcript)) })}</p>
      {:else if joinLink(m.transcript)}
        <p><a href={joinLink(m.transcript)} target="_blank" rel="noopener noreferrer">{t('meeting.transcript')}</a></p>
      {/if}
      {#if readable}
        <details ontoggle={toggled} data-transcript>
          <summary>{t('meeting.transcript.show')}</summary>
          {#if lines === 'loading'}
            <p role="status">{t('meeting.transcript.loading')}</p>
          {:else if lines === 'none'}
            <p class="muted">{t('meeting.transcript.unreadable')}</p>
          {:else if lines && 'failed' in lines}
            <p role="alert">{t('meeting.transcript.failed', { code: lines.failed })}</p>
          {:else if lines}
            <ol class="cues" translate="yes">
              {#each lines.cues as cue, i (i)}
                {@const second = played === null ? null : stampSeconds(cue.at)}
                <li>
                  {#if cue.at && played !== null && second !== null}
                    <button type="button" class="at" data-cue-at={second} aria-label={t('recording.play.at', { at: cue.at })} onclick={() => onplay?.(played, second)}
                      ><time>{cue.at}</time></button
                    >{' '}
                  {:else if cue.at}<time>{cue.at}</time>{' '}{/if}{markHidden(cue.text)}
                </li>
              {/each}
            </ol>
            {#if lines.cut}<p class="muted">{t('meeting.transcript.cut')}</p>{/if}
            {#if canWrite && !doc.body_truncated && lines.cues.length > 0}
              <button type="button" disabled={busy} onclick={takeTranscript}>{t('meeting.recap.from_transcript')}</button>
            {/if}
          {/if}
        </details>
      {:else if isCallFile(m.transcript)}
        <p class="muted">{t('meeting.transcript.unreadable')}</p>
      {/if}
    {/if}
    {#if canWrite && canFiles}
      <form class="row" onsubmit={saveTranscript}>
        <label data-hint={t('hint.form.meeting.transcript')}>
          <span>{t('meeting.transcript.field')}</span>
          <input name="transcript" spellcheck="false" autocapitalize="none" autocomplete="off" bind:value={transcriptText} maxlength="2000" oninput={() => (transcriptDirty = true)} />
        </label>
        <button type="submit" disabled={busy || !transcriptDirty}>{t('meeting.transcript.save')}</button>
        {#if canAttach}
          <button type="button" disabled={busy} data-browse="transcript" onclick={() => transcriptPicker?.click()}>{t('meeting.transcript.browse')}</button>
          <input type="file" class="picker" accept={TRANSCRIPT_ACCEPT} tabindex="-1" aria-hidden="true" bind:this={transcriptPicker} onchange={(e) => attached(e.currentTarget, 'transcript')} />
        {/if}
      </form>
    {/if}
  {/if}

  <h4>{t('meeting.recording')}</h4>
  {#if m.recording}
    {#if isCallFile(m.recording)}
      <p class="muted">
        {t('meeting.call.file', { name: markHidden(callFileName(m.recording)) })}
        {#if played !== null}
          <button type="button" class="quiet" data-call-recording={played} aria-label={t('recording.play.named', { title: callFileName(played) })} onclick={() => onplay?.(played, 0)}
            >{t('recording.play')}</button
          >
        {/if}
      </p>
    {:else if joinLink(m.recording)}
      <p><a href={joinLink(m.recording)} target="_blank" rel="noopener noreferrer">{t('meeting.recording')}</a></p>
    {/if}
  {/if}
  {#if canWrite}
    <form class="row" onsubmit={saveRecording}>
      <label data-hint={t('hint.form.meeting.recording')}>
        <span>{canFiles ? t('meeting.recording.field') : t('meeting.recording.link')}</span>
        <input name="recording" spellcheck="false" autocapitalize="none" autocomplete="off" bind:value={recordingText} maxlength="2000" oninput={() => (recordingDirty = true)} />
      </label>
      <button type="submit" disabled={busy || !recordingDirty}>{canFiles ? t('meeting.recording.store') : t('meeting.recording.save')}</button>
      {#if canAttach}
        <button type="button" disabled={busy} data-browse="recording" onclick={() => recordingPicker?.click()}>{t('meeting.recording.browse')}</button>
        <input type="file" class="picker" accept={RECORDING_ACCEPT} tabindex="-1" aria-hidden="true" bind:this={recordingPicker} onchange={(e) => attached(e.currentTarget, 'recording')} />
      {/if}
    </form>
  {/if}

  {#if canFiles}
    <h4>{t('meeting.recap')}</h4>
    {#if doc.recap}
      {#if onplay && hasRecordingLink(doc.recap)}
        <!-- With a place of a recording in it the summary is drawn as Markdown, so the place is a button. -->
        <div class="prose" translate="yes" data-recap-places><Blocks blocks={parseMarkdown(doc.recap, { recordings: true })} headingBase={5} onrecording={onplay} /></div>
      {:else}
        <pre class="recap" translate="yes">{markHidden(doc.recap)}</pre>
      {/if}
    {:else if !canWrite}
      <p class="muted">{t('meeting.empty')}</p>
    {/if}
    {#if canWrite && !doc.body_truncated}
      <form class="stack" onsubmit={saveRecap}>
        <label data-hint={t('hint.form.meeting.recap')}>
          <span>{t('meeting.recap')}</span>
          <textarea name="recap" spellcheck="true" rows="4" maxlength="20000" bind:value={recapText} oninput={() => (recapDirty = true)}></textarea>
        </label>
        <div class="row">
          <button type="submit" disabled={busy || !recapDirty}>{t('meeting.recap.save')}</button>
          {#if canPaste}<button type="button" disabled={busy} onclick={paste}>{t('meeting.recap.paste')}</button>{/if}
          <button type="button" disabled={busy} data-browse="recap" onclick={() => recapPicker?.click()}>{t('meeting.recap.from_file')}</button>
          <input type="file" class="picker" accept=".txt,.md,.vtt,.srt,text/plain" tabindex="-1" aria-hidden="true" bind:this={recapPicker} onchange={(e) => fromFile(e.currentTarget)} />
        </div>
      </form>
    {/if}
  {/if}
</section>

<style>
  .call {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.25rem 0.75rem;
    margin: 0 0 0.5rem;
  }
  .call dt {
    color: var(--muted);
  }
  .call dd {
    margin: 0;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .link {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: baseline;
  }
  h4 {
    margin: 0.75rem 0 0.25rem;
    font-size: 1em;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: end;
  }
  .row label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    flex: 1 1 16rem;
    min-width: 0;
  }
  .stack {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .stack label {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .picker {
    display: none;
  }
  textarea,
  input:not([type='file']) {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    font: inherit;
  }
  .cues {
    max-height: 20rem;
    overflow: auto;
    padding-inline-start: 0;
    list-style: none;
    margin: 0.5rem 0;
  }
  .cues li {
    padding: 0.125rem 0;
  }
  .cues time {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
    margin-inline-end: 0.5rem;
  }
  /* A time that leads into the recording: a button that reads as the time it is, with a target of 24 px. */
  .cues .at {
    min-block-size: 24px;
    padding: 0 0.25rem;
    margin-inline-end: 0.25rem;
    border: 0;
    background: none;
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }
  .cues .at time {
    color: var(--accent);
    margin-inline-end: 0;
  }
  .recap {
    white-space: pre-wrap;
    font: inherit;
    margin: 0 0 0.5rem;
  }
  .muted {
    color: var(--muted);
  }
  /* the buttons of the page around it (MeetingPage.svelte): its styles do not reach into this component */
  button {
    padding: 0.3rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
