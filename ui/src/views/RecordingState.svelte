<script lang="ts">
  // What a recording that runs shows of itself: the time, how loud it is, the size of the file by now. Mounted when the
  // recorder starts and gone when it ends. The time and the level change all the while and are not read out by
  // themselves (`timer`, `meter`); what the person should act on is (`alert`, there only then: the `status` of the group stays
  // the one that says what is being recorded): no sound arrives, the file gets too large for GitHub.
  import type { App } from '../lib/app.svelte';
  import { clockText, earOf, hearsSomething, LARGE_FOR_GIT, megabytesText, NEARLY_LARGE, SILENT_AFTER_MS } from '../lib/recording';
  import { recordingTexts, type RecordingKey } from '../lib/recordingTexts';

  let { app, stream, bytes }: { app: App; stream: MediaStream; bytes: number } = $props();
  const t = (key: RecordingKey) => recordingTexts.text(app.lang, key);

  /** How often the meter follows the sound. */
  const LOOK_MS = 100;
  let elapsed = $state(0);
  /** 0 to 1; null: the browser cannot measure it. */
  let level = $state<number | null>(null);
  let heard = $state(false);
  const withSound = $derived(stream.getAudioTracks().length > 0);

  $effect(() => {
    const began = performance.now();
    const ear = earOf(stream);
    const timer = setInterval(() => {
      // by the clock, not by counting the looks: a page in the background looks more rarely
      elapsed = performance.now() - began;
      level = ear?.level() ?? null;
      if (level !== null && hearsSomething(level)) heard = true;
    }, LOOK_MS);
    return () => {
      clearInterval(timer);
      ear?.close();
    };
  });

  const warning = $derived<RecordingKey | null>(
    bytes >= LARGE_FOR_GIT ? 'rec.large' : bytes >= NEARLY_LARGE ? 'rec.nearly_large' : level !== null && !heard && elapsed >= SILENT_AFTER_MS ? 'rec.silent' : null,
  );
</script>

<p class="facts" data-recording>
  <span class="time" role="timer" aria-label={t('rec.time')} data-recording-time>{clockText(elapsed)}</span>
  {#if !withSound}
    <span data-recording-mute>{t('rec.no_sound')}</span>
  {:else if level !== null}
    <meter min="0" max="1" value={level} aria-label={t('rec.level')} data-recording-level></meter>
  {/if}
  <span data-recording-size>{megabytesText(app.lang, bytes)}</span>
</p>
{#if warning !== null}<p class="warning" role="alert" data-recording-warning={warning}>{t(warning)}</p>{/if}

<style>
  .facts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    margin: 0.4rem 0;
    font-size: 0.85rem;
    font-variant-numeric: tabular-nums;
  }
  .time {
    font-size: 1.1rem;
    font-weight: 600;
  }
  meter {
    inline-size: 8rem;
    block-size: 0.8rem;
  }
  .warning {
    margin: 0 0 0.4rem;
    color: var(--bad);
    font-size: 0.85rem;
  }
</style>
