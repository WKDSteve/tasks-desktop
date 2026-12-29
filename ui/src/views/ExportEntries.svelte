<script lang="ts">
  // The entries of the button Export (ExportMenu.svelte), loaded when it is opened.
  import type { CopyFormat } from 'appkit-ui/copy';
  import type { App } from '../lib/app.svelte';
  import type { ExportFormat } from '../lib/export';
  import { exportWord } from '../lib/exportWord';
  import { translate, type Key } from '../lib/i18n';

  let { app, shut }: { app: App; shut: () => void } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  /** The word of an entry: the view's own where it gives tables instead of tasks (`ViewTables.label`). */
  const word = (key: Key): string => exportWord(app, key, t);

  type Entry = readonly [word: Key, hint: Key, run: () => unknown];
  const out = (key: Key, format: ExportFormat, how: 'save' | 'copy', as: CopyFormat = 'raw'): Entry => [
    key,
    `hint.item.${key}` as Key,
    () => app.exportView(format, how, as),
  ];
  const entries = $derived<readonly Entry[]>([
    out('menu.save_csv', 'csv', 'save'),
    out('menu.save_json', 'json', 'save'),
    out('menu.save_md', 'markdown', 'save'),
    out('menu.copy_csv', 'csv', 'copy'),
    out('menu.copy_json', 'json', 'copy'),
    // Markdown as it is, as rich text, or with the links written out (lib/copyAs.ts).
    out('menu.copy_md', 'markdown', 'copy'),
    out('menu.copy_md_html', 'markdown', 'copy', 'html'),
    out('menu.copy_md_plain', 'markdown', 'copy', 'plain'),
    ['menu.print_view', 'hint.item.menu.print_view', () => app.printView()],
    ...(app.canPng ? ([['export.png', 'hint.item.menu.png', () => app.pngView()]] as const) : []),
  ]);
</script>

<div class="entries">
  {#each entries as [name, hint, run] (name)}
    <button
      type="button"
      data-export={name}
      data-hint={word(hint)}
      onclick={() => {
        // The dialog of the printer blocks the page: the list is gone before it.
        shut();
        void run();
      }}>{word(name)}</button
    >
  {/each}
</div>

<style>
  .entries {
    display: grid;
  }
  .entries button {
    min-block-size: 24px;
    padding: 0.3rem 0.75rem;
    background: none;
    color: var(--text);
    border: 0;
    border-radius: var(--radius);
    text-align: start;
    cursor: pointer;
  }
  .entries button:hover {
    background: var(--surface-2);
  }
  @media (pointer: coarse) {
    .entries button {
      min-block-size: 44px;
    }
  }
</style>
