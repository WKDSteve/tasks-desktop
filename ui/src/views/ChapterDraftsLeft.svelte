<script lang="ts">
  // Chapters that were typed and not saved, and whose player is not open: a quiet line for each names the recording and
  // throws the draft away on request. The draft comes back with its recording, but an item that was moved, or no longer
  // links the recording, opens no player for it, and the page would go on asking before it is left.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { chapterDraftPlace } from '../lib/chapterDraftKey';
  import { translate, type Key } from '../lib/i18n';
  import { recordingName } from '../lib/recordings';

  let { app }: { app: Pick<App, 'lang' | 'chapterDrafts' | 'chapterVault'> } = $props();
  const t = (key: Key, params?: Record<string, string | number>) => translate(app.lang, key, params);
  let region: HTMLElement | undefined = $state();

  const left = $derived(
    [...app.chapterDrafts]
      .filter(([, draft]) => draft.changed && !draft.shown)
      .map(([key]) => {
        const { vault, owner, file } = chapterDraftPlace(key);
        // A draft of another vault than the one read now (chosen in another tab) names it: the item is not this one.
        return { key, owner, name: recordingName(file), other: vault === app.chapterVault ? null : vault };
      }),
  );

  /** The button goes with its line: the focus moves to the next one, or to the content of the page. */
  async function discard(key: string): Promise<void> {
    app.chapterDrafts.delete(key);
    await tick();
    (region?.querySelector<HTMLElement>('button') ?? region?.closest<HTMLElement>('main'))?.focus();
  }
</script>

<div role="status" bind:this={region} data-chapter-drafts-left>
  {#each left as { key, owner, name, other } (key)}
    <p>
      {other === null ? t('recording.chapters.left', { file: name, id: owner }) : t('recording.chapters.left.vault', { file: name, id: owner, vault: other })}
      <button type="button" aria-label={t('recording.chapters.left.discard', { file: name })} onclick={() => void discard(key)}>{t('recording.chapters.discard')}</button>
    </p>
  {/each}
</div>

<style>
  p {
    margin: 0 0 1rem;
    padding: 0.4rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--warn);
  }
  button {
    margin-inline-start: 0.5rem;
    padding: 0.2rem 0.6rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
  }
</style>
