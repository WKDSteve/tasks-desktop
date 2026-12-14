<script lang="ts">
  // The mark before the length of a block in the hour grid, in the tab "Look" of the dialog Options (Stefan's choice of
  // 2026-12-14): the hourglass of the page, a few characters, or an SVG of one's own, for the vault the hub reads. Kept
  // in this browser at once (lib/durationMark.svelte.ts); nothing here writes to the vault. An SVG is read from a file
  // and shown only as a mask in the colour of the text, never as markup or as a picture of its own (docs/SECURITY.md).
  import type { App } from '../lib/app.svelte';
  import {
    CHAR_MAX,
    SVG_MAX_BYTES,
    chooseSvg,
    durationMark,
    maskFailed,
    setDurationMark,
    type DurationMark as Mark,
    type MarkProblem,
  } from '../lib/durationMark.svelte';
  import { durationMarkTexts, type DurationMarkKey } from '../lib/durationMarkTexts';
  import DurationMark from './DurationMark.svelte';

  let { app }: { app: App } = $props();
  const KB = SVG_MAX_BYTES / 1024;
  const t = (key: DurationMarkKey, params: Record<string, string | number> = {}) =>
    durationMarkTexts.text(app.lang, key, { n: CHAR_MAX, kb: KB, ...params });

  const mark = $derived(durationMark(app));
  /** The way shown; a way that still needs its characters or its file is chosen here before the mark changes. */
  let way = $state<Mark['kind'] | null>(null);
  const shown = $derived(way ?? mark.kind);
  let problem = $state<MarkProblem | null>(null);

  function choose(kind: Mark['kind']): void {
    way = kind;
    problem = null;
    if (kind === 'builtin') setDurationMark(app, { kind: 'builtin' });
  }

  function typeChars(field: HTMLInputElement): void {
    problem = setDurationMark(app, { kind: 'char', char: field.value });
  }

  async function pickFile(field: HTMLInputElement): Promise<void> {
    const file = field.files?.[0];
    field.value = '';
    if (!file) return;
    if (file.size > SVG_MAX_BYTES) {
      problem = 'size';
      return;
    }
    problem = await chooseSvg(app, await file.text());
  }
</script>

<fieldset data-options-duration-mark>
  <legend>{t('mark.legend')}</legend>
  <p class="preview">{t('mark.preview')} <span class="sample">09:30 <DurationMark {app} />0:45</span></p>
  {#each ['builtin', 'char', 'svg'] as const as kind (kind)}
    <label class="check" data-hint={t(`mark.${kind}.hint`)}>
      <input type="radio" name="options-duration-mark" value={kind} checked={shown === kind} onchange={() => choose(kind)} />
      {t(`mark.${kind}`)}
    </label>
  {/each}
  {#if shown === 'char'}
    <label class="line" data-hint={t('mark.char.hint')}>
      {t('mark.char.label')}
      <input
        type="text"
        data-duration-char
        spellcheck="false"
        size="6"
        value={mark.kind === 'char' ? mark.char : ''}
        onchange={(e) => typeChars(e.currentTarget)}
      />
    </label>
  {:else if shown === 'svg'}
    <label class="line" data-hint={t('mark.svg.hint')}>
      {t('mark.svg.label')}
      <input type="file" data-duration-svg accept=".svg,image/svg+xml" onchange={(e) => void pickFile(e.currentTarget)} />
    </label>
    <p class="line">{t('mark.svg.mono')}</p>
    {#if mark.kind === 'svg'}<p class="line" data-duration-kept>{t('mark.svg.kept')}</p>{/if}
    {#if maskFailed(app)}<p class="line" data-duration-failed>{t('mark.svg.failed')}</p>{/if}
  {/if}
  {#if problem}<p class="line problem" role="alert" data-duration-problem={problem}>{t(`mark.problem.${problem}`)}</p>{/if}
</fieldset>

<style>
  .line {
    margin: 0.25rem 0 0;
  }
  .preview {
    margin: 0 0 0.25rem;
  }
  .sample {
    font-variant-numeric: tabular-nums;
  }
  .problem {
    color: var(--warn);
  }
</style>
