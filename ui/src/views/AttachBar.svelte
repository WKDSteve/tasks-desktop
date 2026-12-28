<script lang="ts">
  // The buttons of a task's detail that attach something to it: a file from this computer, a video (a file, or
  // recorded with the camera), an image (a file, a photo with the camera, a picture of the screen, or the image on
  // the clipboard of the hub's machine), a recording (a file, or recorded with the microphone: `assets/audio/`). Whatever is taken here goes the way of every file from the page: through the
  // hub's upload to the engine, which puts it into the folder of its kind (`assets/videos/`, `assets/images/`,
  // `assets/screenshots/`). An entry the page may not start (no camera for it, a browser that cannot) says why.
  // A board is drawn on the page's own surface (`BoardEditor`, a chunk of its own) and saved with `board_save` below
  // `assets/boards/`; its first save is linked in the notes.
  import { onDestroy, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import {
    audioExt,
    audioFormat,
    captureBlocked,
    captureFailure,
    captureName,
    frameOf,
    handOver,
    keepAfter,
    kindOfFile,
    mediaEnv,
    openCamera,
    openMicrophone,
    playing,
    screenFrame,
    stopStream,
    videoFormat,
    type AssetKind,
    type Blocked,
    type Capture,
    type Taken,
  } from '../lib/capture';
  import { saveBlob } from '../lib/exportDom';
  import { translate, type Key } from '../lib/i18n';
  import { PART_MS } from '../lib/recording';
  import ChoiceMenu, { type Choice } from 'appkit-ui/ChoiceMenu.svelte';
  import Lazy from './Lazy.svelte';
  import RecordingState from './RecordingState.svelte';
  import type { BoardSaved } from '../lib/api';

  let { app, id, owner = 'task' }: { app: App; id: string; owner?: 'task' | 'plan' | 'project' | 'meeting' | 'checklist' } = $props();
  /** The drawing surface is open for a new board of this item. */
  let drawing = $state(false);
  /** The dialog of the cloud folders is open. */
  let fromCloud = $state(false);

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let filePicker: HTMLInputElement | undefined = $state();
  let videoPicker: HTMLInputElement | undefined = $state();
  let imagePicker: HTMLInputElement | undefined = $state();
  let audioPicker: HTMLInputElement | undefined = $state();
  const busy = $derived(app.locked || app.uploading !== null);

  function picked(input: HTMLInputElement, kind?: AssetKind): void {
    const file = input.files?.[0];
    input.value = '';
    if (file) void app.attachFile(id, file, kind ?? kindOfFile(file));
  }

  // What is being taken now: the camera shown for a photo, a video or a sound being recorded. A screenshot needs no
  // panel.
  let taking = $state<{ kind: 'video' | 'photo' | 'audio'; ready: boolean } | null>(null);
  let preview: HTMLVideoElement | undefined = $state();
  let stream: MediaStream | null = null;
  let recorder: MediaRecorder | null = null;
  /** What the recording that runs records, and how large it is by now: apart, so that a new piece does not start its clock anew. */
  let running = $state.raw<MediaStream | null>(null);
  let recorded = $state(0);
  let action: HTMLButtonElement | undefined = $state();

  function reasonOf(blocked: Blocked | null): string | undefined {
    return blocked === null ? undefined : t(`attach.capture.${blocked}` as Key);
  }
  // Asked when the choice is drawn: the policy of a page does not change while it is shown.
  const env = mediaEnv();
  const blocked = {
    video: captureBlocked('video', env),
    photo: captureBlocked('photo', env),
    screenshot: captureBlocked('screenshot', env),
    audio: captureBlocked('audio', env),
  };

  /** An entry that cannot be chosen was pressed: its reason is told where every message of the page is. */
  function toldWhy(choice: Choice): void {
    const kind =
      choice.id === 'video-record' ? 'video' : choice.id === 'image-photo' ? 'photo' : choice.id === 'audio-record' ? 'audio' : 'screenshot';
    const why = blocked[kind];
    if (why !== null) app.tell('error', `attach.capture.${why}` as Key);
  }

  // Every start of a capture is a session of its own. Whatever comes back late (the browser's answer to a question
  // that was discarded meanwhile, the last piece of a recording, a picture) belongs to the session that asked: one
  // that is over stops what it got and attaches nothing, and never ends the session that came after it.
  let session = 0;

  function end(): void {
    session += 1;
    if (recorder) {
      // Also when it has stopped already: its last events are still on their way.
      recorder.ondataavailable = null;
      recorder.onstop = null;
      recorder.onerror = null;
      if (recorder.state !== 'inactive') recorder.stop();
    }
    recorder = null;
    stopStream(stream);
    stream = null;
    running = null;
    if (preview) preview.srcObject = null;
    taking = null;
  }

  function failed(kind: Capture, error: unknown): void {
    end();
    const why = captureFailure(kind, error);
    // the microphone has words of its own where the camera's would name the camera
    const mic = kind === 'audio' && (why === 'denied' || why === 'no_device');
    if (why !== 'cancelled') app.tell('error', (mic ? `attach.capture.mic_${why}` : `attach.capture.${why}`) as Key);
  }

  // What was taken for this task and is not attached (another upload ran, the upload failed): kept by the page
  // (`app.keptCaptures`), shown here to be sent again or saved, each until it is attached or discarded.
  const kept = $derived(app.keptCaptures.filter((k) => k.task === id));

  /** What was taken becomes a file of the task it was taken for; one file at a time. What is not attached is kept. */
  async function attach(task: string, file: File, kind: Capture): Promise<void> {
    const busyNow = app.uploading !== null;
    const taken: Taken = { task, file, kind };
    const back = await handOver(app, taken);
    // Read after the upload: another capture may have been kept meanwhile.
    app.keptCaptures = keepAfter(app.keptCaptures, taken, back);
    // A failed upload said why already; a second one beside a running upload is not sent at all.
    if (back !== null && busyNow) app.tell('error', 'attach.capture.busy');
  }

  function saveKept(one: Taken): void {
    if (!saveBlob(document, one.file.name, one.file)) app.tell('error', 'attach.capture.failed');
  }

  /** A piece of the recording that runs: kept for its file, counted for its size. */
  function take(parts: Blob[], piece: Blob): void {
    if (piece.size === 0) return;
    parts.push(piece);
    recorded += piece.size;
  }

  /** The camera, shown in the panel: for a photo, or with a recorder that runs from now on for a video. */
  async function startCamera(kind: 'video' | 'photo'): Promise<void> {
    if (taking !== null || busy) return;
    taking = { kind, ready: false };
    session += 1;
    const mine = session;
    const task = id;
    let got: MediaStream | null = null;
    try {
      got = await openCamera(env.devices as MediaDevices, kind === 'video' && env.allows('microphone'));
      // Discarded, or another capture started, while the browser asked: this camera goes off again at once.
      if (mine !== session) {
        stopStream(got);
        return;
      }
      stream = got;
      await tick();
      if (!preview) throw new Error('no preview');
      await playing(preview, got);
      if (mine !== session) return;
      if (kind === 'video') {
        const format = videoFormat((type) => MediaRecorder.isTypeSupported(type));
        const parts: Blob[] = [];
        const made = new MediaRecorder(got, format.type === '' ? undefined : { mimeType: format.type });
        recorder = made;
        made.ondataavailable = (event) => take(parts, event.data);
        // The end of the recording, asked for ("Stop and attach") or not (the camera was unplugged): what was
        // recorded becomes the file either way, so nothing a person recorded is thrown away by an accident.
        made.onstop = () => {
          if (mine !== session) return;
          const type = made.mimeType;
          end();
          if (parts.length === 0) {
            app.tell('error', 'attach.capture.failed');
            return;
          }
          const ext = type.startsWith('video/mp4') ? 'mp4' : 'webm';
          void attach(task, new File(parts, captureName('video', ext, new Date()), { type: type || 'video/webm' }), 'video');
        };
        made.onerror = () => {
          if (mine === session) failed('video', new Error('recorder'));
        };
        recorded = 0;
        made.start(PART_MS);
        running = got;
      }
      taking = { kind, ready: true };
      await tick();
      action?.focus();
    } catch (error) {
      // A session that is over has been cleaned up by whoever ended it: only its own camera is left to switch off.
      if (mine !== session) stopStream(got);
      else failed(kind, error);
    }
  }

  /** The microphone, with a recorder that runs from now on: the sound becomes a file of the task when it stops. */
  async function startMicrophone(): Promise<void> {
    if (taking !== null || busy) return;
    taking = { kind: 'audio', ready: false };
    session += 1;
    const mine = session;
    const task = id;
    let got: MediaStream | null = null;
    try {
      got = await openMicrophone(env.devices as MediaDevices);
      if (mine !== session) {
        stopStream(got);
        return;
      }
      stream = got;
      const format = audioFormat((type) => MediaRecorder.isTypeSupported(type));
      const parts: Blob[] = [];
      const made = new MediaRecorder(got, format.type === '' ? undefined : { mimeType: format.type });
      recorder = made;
      made.ondataavailable = (event) => take(parts, event.data);
      // As with a video: what was recorded becomes the file, asked for or not (the microphone was unplugged).
      made.onstop = () => {
        if (mine !== session) return;
        const type = made.mimeType;
        end();
        if (parts.length === 0) {
          app.tell('error', 'attach.capture.failed');
          return;
        }
        void attach(task, new File(parts, captureName('audio', audioExt(type), new Date()), { type: type || 'audio/webm' }), 'audio');
      };
      made.onerror = () => {
        if (mine === session) failed('audio', new Error('recorder'));
      };
      recorded = 0;
      made.start(PART_MS);
      running = got;
      taking = { kind: 'audio', ready: true };
      await tick();
      action?.focus();
    } catch (error) {
      if (mine !== session) stopStream(got);
      else failed('audio', error);
    }
  }

  /** The recording ends and becomes a file of the task (`onstop` of the recorder does the rest). */
  function stopVideo(): void {
    if (recorder && recorder.state !== 'inactive') recorder.stop();
  }

  /** The picture the camera shows now becomes a file of the task. */
  async function takePhoto(): Promise<void> {
    if (!preview || !taking?.ready) return;
    const mine = session;
    const task = id;
    try {
      const blob = await frameOf(preview);
      if (mine !== session) return;
      end();
      void attach(task, new File([blob], captureName('photo', 'png', new Date()), { type: 'image/png' }), 'photo');
    } catch (error) {
      if (mine === session) failed('photo', error);
    }
  }

  /** The browser asks which screen or window; one picture of it becomes a file of the task. */
  async function takeScreenshot(): Promise<void> {
    if (taking !== null || busy) return;
    session += 1;
    const mine = session;
    const task = id;
    let shared: MediaStream | null = null;
    try {
      shared = await (env.devices as MediaDevices).getDisplayMedia({ video: true, audio: false });
      if (mine !== session) return;
      const video = document.createElement('video');
      const blob = await screenFrame(video, shared);
      video.srcObject = null;
      // The detail shows another task by now, or is gone: the picture was meant for the one that asked.
      if (mine !== session) return;
      void attach(task, new File([blob], captureName('screenshot', 'png', new Date()), { type: 'image/png' }), 'screenshot');
    } catch (error) {
      if (mine === session) failed('screenshot', error);
    } finally {
      stopStream(shared);
    }
  }

  const videoChoices = $derived<Choice[]>([
    { id: 'video-upload', label: t('attach.video.upload'), onselect: () => videoPicker?.click() },
    { id: 'video-record', label: t('attach.video.record'), reason: reasonOf(blocked.video), onselect: () => void startCamera('video') },
  ]);
  const imageChoices = $derived<Choice[]>([
    { id: 'image-upload', label: t('attach.image.upload'), onselect: () => imagePicker?.click() },
    { id: 'image-photo', label: t('attach.image.photo'), reason: reasonOf(blocked.photo), onselect: () => void startCamera('photo') },
    {
      id: 'image-screenshot',
      label: t('attach.image.screenshot'),
      reason: reasonOf(blocked.screenshot),
      onselect: () => void takeScreenshot(),
    },
    // The image on the clipboard of the machine the hub runs on, else its newest screenshot (the engine reads both). The
    // page without a hub has no such machine: a picture on this computer's clipboard is pasted (Ctrl+V) where the page
    // takes one (the tab Lists).
    ...(app.machineActions ? [{ id: 'image-clipboard', label: t('attach.image.clipboard'), onselect: () => void app.attachScreenshot(id) }] : []),
  ]);
  const audioChoices = $derived<Choice[]>([
    { id: 'audio-upload', label: t('attach.audio.upload'), onselect: () => audioPicker?.click() },
    { id: 'audio-record', label: t('attach.audio.record'), reason: reasonOf(blocked.audio), onselect: () => void startMicrophone() },
  ]);

  // Another task in the same detail, or the detail gone: the camera goes off, nothing is attached.
  $effect(() => {
    void id;
    return () => untrack(end);
  });
  onDestroy(end);
</script>

<span class="attach-bar" role="group" aria-label={t('attach.group')}>
  <button
    type="button"
    class="attach"
    data-attach="file"
    data-hint={t('hint.ui.detail.attach_file')}
    disabled={busy || taking !== null}
    onclick={() => filePicker?.click()}>{app.uploading === id ? t('attach.uploading') : t('attach.file')}</button
  >
  <ChoiceMenu
    name="video"
    label={t('attach.video')}
    hint={t('hint.ui.detail.attach_video')}
    choices={videoChoices}
    disabled={busy || taking !== null}
    onblocked={toldWhy}
  />
  <ChoiceMenu
    name="image"
    label={t('attach.image')}
    hint={t('hint.ui.detail.attach_image')}
    choices={imageChoices}
    disabled={busy || taking !== null}
    onblocked={toldWhy}
  />
  <ChoiceMenu
    name="audio"
    label={t('attach.audio')}
    hint={t('hint.ui.detail.attach_audio')}
    choices={audioChoices}
    disabled={busy || taking !== null}
    onblocked={toldWhy}
  />
  <!-- Not disabled while the board is open: the dialog gives the focus back to this button when it closes. -->
  <button
    type="button"
    class="attach"
    data-attach="board"
    data-hint={t('hint.ui.detail.attach_board')}
    disabled={busy}
    onclick={() => (drawing = true)}>✎ {t('minutes.kind.board')}</button
  >
  {#if !__WEB_PAGE__ && owner === 'task' && app.canCloudFolders}
    <button
      type="button"
      class="attach"
      data-attach="cloud"
      data-hint={t('hint.ui.detail.attach_cloud')}
      disabled={busy}
      onclick={() => (fromCloud = true)}>{t('attach.cloud')}</button
    >
  {/if}
  <input
    type="file"
    class="picker"
    data-file-picker
    tabindex="-1"
    aria-hidden="true"
    bind:this={filePicker}
    onchange={(e) => picked(e.currentTarget)}
  />
  <input
    type="file"
    class="picker"
    accept="video/*"
    data-video-picker
    tabindex="-1"
    aria-hidden="true"
    bind:this={videoPicker}
    onchange={(e) => picked(e.currentTarget, 'video')}
  />
  <input
    type="file"
    class="picker"
    accept="image/*"
    data-image-picker
    tabindex="-1"
    aria-hidden="true"
    bind:this={imagePicker}
    onchange={(e) => picked(e.currentTarget, 'image')}
  />
  <input
    type="file"
    class="picker"
    accept="audio/*"
    data-audio-picker
    tabindex="-1"
    aria-hidden="true"
    bind:this={audioPicker}
    onchange={(e) => picked(e.currentTarget, 'audio')}
  />
</span>
{#if !__WEB_PAGE__ && fromCloud}
  <Lazy {app} load={() => import('./CloudDialog.svelte')} words={false} extra={{ id, onclose: () => (fromCloud = false) }} onfailed={() => (fromCloud = false)} />
{/if}
{#if drawing}
  <!-- A new board on the drawing surface (its own chunk); its first save is linked in the notes of a task or a meeting
       (`append_note` takes no plan or project: there the board is an asset of the folder). -->
  <Lazy
    {app}
    load={() => import('./BoardEditor.svelte')}
    words={false}
    extra={{
      owner,
      id,
      onsaved: (s: BoardSaved & { name: string }) =>
        s.preview && (owner === 'task' || owner === 'meeting') && void app.write([{ op: 'append_note', id, text: `![${s.name}](${s.preview})` }]),
      onclose: () => (drawing = false),
    }}
    onfailed={() => (drawing = false)}
  />
{/if}
{#if taking === null}
  {#each kept as one (one.file)}
    <div class="taking" role="group" aria-label={t('attach.capture.kept')} data-kept={one.kind}>
      <p class="state">{t('attach.capture.kept')} <code translate="no">{one.file.name}</code></p>
      <p class="actions">
        <button type="button" class="attach go" disabled={busy} onclick={() => void attach(one.task, one.file, one.kind)}
          >{t('attach.capture.retry')}</button
        >
        <button type="button" class="attach" onclick={() => saveKept(one)}>{t('attach.capture.save')}</button>
        <button type="button" class="attach" onclick={() => (app.keptCaptures = app.keptCaptures.filter((k) => k !== one))}
          >{t('attach.capture.discard')}</button
        >
      </p>
    </div>
  {/each}
{/if}
{#if taking}
  <div
    class="taking"
    role="group"
    aria-label={t(taking.kind === 'video' ? 'attach.video.record' : taking.kind === 'audio' ? 'attach.audio.record' : 'attach.image.photo')}
    data-taking={taking.kind}
  >
    {#if taking.kind !== 'audio'}
      <!-- The camera's own picture, without sound: nothing to caption. -->
      <!-- svelte-ignore a11y_media_has_caption -->
      <video bind:this={preview} playsinline muted aria-label={t('attach.capture.preview')}></video>
    {/if}
    <p class="state" role="status">
      {#if !taking.ready}
        {t(taking.kind === 'audio' ? 'attach.capture.mic_starting' : 'attach.capture.starting')}
      {:else if taking.kind === 'video' || taking.kind === 'audio'}
        <span class="dot" aria-hidden="true">●</span> {t('attach.capture.recording')}
      {:else}
        {t('attach.capture.ready')}
      {/if}
    </p>
    {#if running}<RecordingState {app} stream={running} bytes={recorded} />{/if}
    <p class="actions">
      {#if taking.kind === 'video' || taking.kind === 'audio'}
        <button type="button" class="attach go" bind:this={action} disabled={!taking.ready || app.uploading !== null} onclick={stopVideo}
          >{t('attach.capture.stop')}</button
        >
      {:else}
        <button type="button" class="attach go" bind:this={action} disabled={!taking.ready || app.uploading !== null} onclick={() => void takePhoto()}
          >{t('attach.capture.take')}</button
        >
      {/if}
      <button type="button" class="attach" onclick={end}>{t('attach.capture.discard')}</button>
    </p>
  </div>
{/if}

<style>
  .attach-bar {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 0.3rem;
    vertical-align: top;
  }
  .attach {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.7rem;
    cursor: pointer;
  }
  .attach.go {
    border-color: var(--accent);
  }
  .picker {
    display: none;
  }
  .taking {
    margin-top: 0.5rem;
    padding: 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    max-width: 24rem;
  }
  .taking video {
    display: block;
    width: 100%;
    max-height: 14rem;
    border-radius: var(--radius);
    background: var(--bg);
  }
  .state {
    margin: 0.4rem 0;
    font-size: 0.85rem;
    color: var(--muted);
  }
  .dot {
    color: var(--bad);
  }
  .actions {
    display: flex;
    gap: 0.4rem;
    margin: 0;
  }
</style>
