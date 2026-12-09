<script lang="ts">
  // The float of a rule over the reader of the tab Documents: a rule reference of a report (`ABC-12`, the engine found
  // it once in the rules-vault, `tasks.report` `refs` kind `rule`) opens it with a click. The engine reads the rule
  // (`tasks.rule`: title, ruleset, severity, text); the page only shows it (WEB-13). Which rule is open is part of the
  // place (`app.ruleChoice`, `&rule=<ID>`): Back closes it, a middle click opens a new tab with it open. A rule the
  // rules-vault does not have (a link that went stale) is said, not an error of the reader.
  import Blocks from 'appkit-ui/Blocks.svelte';
  import CopyAs from './CopyAs.svelte';
  import { ApiError } from 'appkit-ui/client';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import type { App } from '../lib/app.svelte';
  import type { RuleDocument } from '../lib/contract';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { ruleBody } from '../lib/reportRefs';
  import { isReportsKey, reportsText, type ReportsKey } from '../lib/reportsTexts';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();
  const t = (key: Key | ReportsKey, params: Record<string, string | number> = {}) =>
    isReportsKey(key) ? reportsText(app.lang, key, params) : translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let doc = $state<RuleDocument | null>(null);
  let phase = $state<'idle' | 'loading' | 'missing' | 'failed'>('idle');

  const id = $derived(app.ruleChoice);

  $effect(() => {
    const wanted = id;
    if (wanted === '') {
      doc = null;
      phase = 'idle';
      return;
    }
    doc = null;
    phase = 'loading';
    const abort = new AbortController();
    app
      .readRule(wanted, abort.signal)
      .then((d) => {
        if (abort.signal.aborted) return;
        doc = d;
        phase = 'idle';
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return;
        // gone (the engine said not_found: a stale link, a rules-vault without it) or not read (the hub, the engine)
        phase = error instanceof ApiError && (error.status === 404 || error.code === 'not_found') ? 'missing' : 'failed';
      });
    return () => abort.abort();
  });

  $effect(() => {
    if (!dialog) return;
    if (id !== '' && !dialog.open) dialog.showModal();
    if (id === '' && dialog.open) dialog.close();
  });

  const blocks = $derived(doc ? parseMarkdown(ruleBody(doc.text, doc.rule.id)) : []);

  function close(): void {
    app.openRule('');
  }
</script>

<dialog
  bind:this={dialog}
  class="rule"
  use:floating={{ kind: 'rule', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="rule-float-title"
  data-rule-float={id}
  onclose={() => {
    if (app.ruleChoice !== '') close();
  }}
>
  <div class="dialog-head">
    <h2 id="rule-float-title">
      <code translate="no">{id}</code>{#if doc}<span class="title">{markHidden(doc.rule.title)}</span>{/if}
    </h2>
  </div>
  {#if phase === 'loading'}
    <p class="muted" role="status">{t('rule.loading')}</p>
  {:else if phase === 'missing'}
    <p role="alert" data-rule-missing>{t('rule.missing', { id })}</p>
  {:else if phase === 'failed'}
    <p role="alert" data-rule-failed>{t('rule.failed', { id })}</p>
  {:else if doc}
    <dl class="meta">
      <dt>{t('rule.ruleset')}</dt>
      <dd data-rule-ruleset>{doc.rule.ruleset}</dd>
      {#if doc.rule.severity}
        <dt>{t('rule.severity')}</dt>
        <dd data-rule-severity>{doc.rule.severity}</dd>
      {/if}
    </dl>
    <div class="text" data-rule-text>
      <Blocks {blocks} headingBase={3} />
    </div>
    {#if doc.text_truncated}<p class="muted">{t('rule.truncated')}</p>{/if}
  {/if}
  <div class="actions">
    {#if doc && phase === 'idle'}
      {@const source = ruleBody(doc.text, doc.rule.id)}
      <CopyAs {app} name="rule" text={() => source} />
    {/if}
    <button type="button" data-rule-close data-hint={t('rule.close.hint')} onclick={close}>{t('rule.close')}</button>
  </div>
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(42rem, calc(100vw - 2rem));
    max-height: calc(100vh - 4rem);
    overflow: auto;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
    overflow-wrap: anywhere;
    /* the id and the title side by side with a gap (a blank in the markup is not kept) */
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0 0.5em;
  }
  .muted {
    color: var(--muted);
  }
  .meta {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.2rem 1rem;
    margin: 0 0 0.5rem;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
  }
  .text {
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 1rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
</style>
