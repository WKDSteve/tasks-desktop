<script lang="ts">
  // The small picture of a meeting (cover, else its old `image`): read once with the session and kept as an address the
  // page makes itself. A meeting without a picture, or one the hub cannot give, shows nothing.
  import type { App } from '../lib/app.svelte';
  import type { MeetingEntry } from '../lib/contract';
  import { coverOf } from '../lib/meetings';
  import { pictureOf } from '../lib/pictures';
  import Picture from './Picture.svelte';

  let {
    app,
    meeting,
    size = 16,
  }: { app: App; meeting: Pick<MeetingEntry, 'id' | 'image' | 'updated' | 'series' | 'virtual'>; size?: number } = $props();
  // An occurrence of a series without a file has no folder of its own: its picture is the series'.
  const owner = $derived(meeting.virtual && meeting.series ? meeting.series : meeting.id);

  // One reading per meeting and picture, for as long as the page lives (the pictures are small).
  const known = new Map<string, Promise<string | null>>();
  let src = $state<string | null>(null);
  const wanted = $derived(coverOf(meeting as typeof meeting & { cover?: string }));

  $effect(() => {
    const id = owner;
    const key = `${id}|${String(wanted)}|${String(meeting.updated ?? '')}`;
    if (wanted === undefined) {
      src = null;
      return;
    }
    let live = true;
    let asked = known.get(key);
    if (!asked) {
      const name = wanted;
      asked = app.meetingThumb(id).then((blob) => (blob && name !== undefined ? pictureOf(blob, name) : null));
      known.set(key, asked);
    }
    void asked.then((url) => {
      if (live) src = url;
    });
    return () => {
      live = false;
    };
  });
</script>

{#if src}<Picture {src} alt="" {size} fit="cover" cls="thumb" data-meeting-thumb />{/if}

<style>
  :global(.picture.thumb) {
    flex: none;
    border-radius: 2px;
    vertical-align: middle;
  }
</style>
