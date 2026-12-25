<script lang="ts">
  // The player of a container's recordings: the window of the kit (`VideoFloat`), fed by this page. It reads the
  // recording from the hub in parts with the session (`lib/recordingRead.ts`), holds the one blob address of it and
  // gives it back when the window closes or turns to another recording. Loaded when a recording is first opened: a
  // page nobody plays anything on never gets this chunk.
  import VideoFloat from 'appkit-ui/VideoFloat.svelte';
  import { sourceHolder } from 'appkit-ui/video-source';
  import { stampLink, videoFloatLabels } from 'appkit-ui/video-time';
  import { untrack } from 'svelte';
  import type { AssetOwner } from '../lib/api';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { chaptersFor, type ShownChapter } from '../lib/chapters';
  import { readRecording, RecordingError } from '../lib/recordingRead';
  import { isSound, recordingName, type RecordingAsk } from '../lib/recordings';
  import { insertAtPlace, rememberWritePlace } from '../lib/writePlace';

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

  // The chapters of the recording, as the engine reads them (capability `chapters`). They are asked with every
  // recording opened: a chapters file is no task, so nothing tells the page when it changed. An engine without them, a
  // read that fails or a recording the answer does not name: the player has no chapters, and plays all the same.
  let chapters = $state<ShownChapter[]>([]);
  $effect(() => {
    const wanted = file;
    const from = owner;
    const can = app.can('chapters');
    chapters = [];
    if (wanted === null || !can) return;
    const stop = new AbortController();
    app.chapters(from, stop.signal).then(
      (doc) => {
        if (!stop.signal.aborted) chapters = chaptersFor(doc, wanted)?.chapters ?? [];
      },
      () => undefined,
    );
    return () => stop.abort();
  });

  // "Insert timestamp": a link to the running second goes into the text the person writes in, at the caret; saving it
  // is that field's own way (through the engine, as every change). The field is one of the container the player stands
  // in (its page, its detail), the one that last had the focus: a press of the button takes the focus from it. Without
  // such a field the player says so. A recording whose name the reader would not take back gets no button: a link
  // nobody can open is never offered.
  let anchor: HTMLElement | undefined = $state();
  let places: ReturnType<typeof rememberWritePlace> | null = null;
  $effect(() => {
    const root = anchor?.parentElement;
    if (!root || file === null) return;
    const remembered = rememberWritePlace(root, (el) => el.closest('[data-video-float]') !== null);
    places = remembered;
    return () => {
      remembered.stop();
      places = null;
    };
  });
  const linkable = $derived(file !== null && stampLink(file, 0) !== null);
  function insertStamp(seconds: number): void {
    const link = file === null ? null : stampLink(file, seconds);
    const field = places?.current() ?? null;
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
  {chapters}
  {labels}
  sound={place !== null && isSound(place.file)}
  {onclose}
  oninsertstamp={linkable ? insertStamp : undefined}
  float={floating}
  floatParams={{ kind: 'recording', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
/>
