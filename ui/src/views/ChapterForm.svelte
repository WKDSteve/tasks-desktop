<script lang="ts">
  // The chapters of a recording while they are changed, in the window of the player: a row for each with its time and
  // its title. It checks what is typed when it is sent and says at the row what does not hold; what the engine refuses
  // the page says. The draft is the player's, so nothing typed is lost when the window closes.
  import { tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { chaptersOf, type ChapterDraft, type RowProblem } from '../lib/chapterDraft.svelte';
  import type { Chapter } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';

  let {
    app,
    draft,
    unread,
    lossy,
    onsave,
    ondiscard,
  }: {
    app: App;
    draft: ChapterDraft;
    /** What the file has now is not known: it could not be read, or the item does not name the recording any more. */
    unread: boolean;
    /** The file holds places the chapters do not say: a write loses them. */
    lossy: boolean;
    onsave: (list: Chapter[]) => void;
    ondiscard: () => void;
  } = $props();

  const t = (key: Key, params?: Record<string, string | number>) => translate(app.lang, key, params);
  const uid = $props.id();
  let form: HTMLFormElement | undefined = $state();
  let wrong = $state<{ key: number; problem: RowProblem } | null>(null);

  $effect(() => {
    const here = draft;
    here.shown = true;
    return () => {
      here.shown = false;
    };
  });

  /** The focus goes to a field of a row (a row just added: its title). */
  export async function focusRow(key: number, field: 'at' | 'title' = 'title'): Promise<void> {
    await tick();
    form?.querySelector<HTMLInputElement>(`[data-chapter-row="${key}"] [data-field="${field}"]`)?.focus();
  }

  function submit(event: SubmitEvent): void {
    event.preventDefault();
    if (app.saving) return;
    const read = chaptersOf(draft.rows);
    if ('list' in read) {
      wrong = null;
      onsave(read.list);
      return;
    }
    wrong = read;
    void focusRow(read.key, read.problem === 'no_title' ? 'title' : 'at');
  }

  /** What was said of a row goes as soon as the row is typed in; it is looked at again when it is sent. */
  function corrected(key: number): void {
    if (wrong?.key === key) wrong = null;
  }

  async function remove(index: number, key: number): Promise<void> {
    draft.remove(key);
    if (wrong?.key === key) wrong = null;
    const next = draft.rows[index] ?? draft.rows.at(-1);
    if (next) return focusRow(next.key);
    await tick();
    form?.querySelector<HTMLButtonElement>('[data-chapters-save]')?.focus();
  }
</script>

<form bind:this={form} class="chapter-form" aria-label={t('recording.chapters.form')} data-chapter-form novalidate onsubmit={submit}>
  <p class="note" role="status">{unread ? t('recording.chapters.unread') : draft.overtaken ? t('recording.chapters.overtaken') : ''}</p>
  {#if lossy}<p class="note" data-chapters-lossy>{t('recording.chapters.lossy')}</p>{/if}
  <ul>
    {#each draft.rows as row, i (row.key)}
      {@const bad = wrong?.key === row.key ? wrong.problem : null}
      <li data-chapter-row={row.key} oninput={() => corrected(row.key)}>
        <input
          class="at"
          data-field="at"
          spellcheck="false"
          data-hint={t('hint.form.recording.chapter_at')}
          aria-label={t('recording.chapters.time')}
          autocomplete="off"
          bind:value={row.at}
          aria-invalid={bad !== null && bad !== 'no_title' ? 'true' : undefined}
          aria-describedby={bad !== null && bad !== 'no_title' ? `${uid}-wrong` : undefined}
        />
        <input
          class="title"
          data-field="title"
          spellcheck="true"
          data-hint={t('hint.form.recording.chapter_title')}
          aria-label={t('recording.chapters.title')}
          autocomplete="off"
          bind:value={row.title}
          aria-invalid={bad === 'no_title' ? 'true' : undefined}
          aria-describedby={bad === 'no_title' ? `${uid}-wrong` : undefined}
        />
        <button type="button" aria-label={t('recording.chapters.remove', { at: row.at })} data-chapter-remove onclick={() => void remove(i, row.key)}>×</button>
        {#if bad !== null}<p class="wrong" id={`${uid}-wrong`}>{t(`recording.chapters.${bad}` as Key)}</p>{/if}
      </li>
    {/each}
  </ul>
  <div class="actions">
    <!-- not `disabled` while it writes: a button that is loses the focus, and Escape then misses the player -->
    <button type="submit" data-chapters-save aria-disabled={app.saving ? 'true' : undefined}>{t('recording.chapters.save')}</button>
    <button type="button" data-chapters-discard onclick={ondiscard}>{t('recording.chapters.discard')}</button>
  </div>
</form>

<style>
  .chapter-form ul {
    display: grid;
    gap: 0.35rem;
    margin: 0.5rem 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 5.5rem minmax(0, 1fr) auto;
    gap: 0.35rem;
  }
  input {
    min-inline-size: 0;
    inline-size: 100%;
    padding: 0.3rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
  }
  input[aria-invalid='true'] {
    border-color: var(--bad);
  }
  button {
    padding: 0.3rem 0.7rem;
    border: 1px solid var(--border);
    border-radius: var(--radius);
    background: var(--surface-2);
    color: var(--text);
    cursor: pointer;
  }
  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
  .at {
    font-variant-numeric: tabular-nums;
  }
  .wrong {
    grid-column: 1 / -1;
    margin: 0;
    color: var(--bad);
  }
  .note {
    margin: 0.35rem 0;
  }
  .note:empty {
    margin: 0;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
</style>
