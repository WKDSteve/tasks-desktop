<script lang="ts">
  // "Recent messages": the last messages the page showed at the bottom right, the newest first, with the time and
  // whether it was an error. A message that went away by itself can be read here again; its way back (Undo) stays with
  // the toast alone. Kept in the page only, never written anywhere.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();

  $effect(() => {
    if (!dialog) return;
    if (app.messagesOpen && !dialog.open) dialog.showModal();
    if (!app.messagesOpen && dialog.open) dialog.close();
  });

  const time = $derived(new Intl.DateTimeFormat(app.lang, { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'messages', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="messages-title"
  onclose={() => app.closeMessages()}
  data-testid="messages-dialog"
>
  {#if app.messagesOpen}
    <div class="dialog-head">
      <h2 id="messages-title">{t('messages.title')}</h2>
      <Info hint={t('hint.dialog.messages')} label={t('hint.about', { what: t('messages.title') })} />
    </div>
    {#if app.messageLog.length === 0}
      <p class="muted" data-testid="messages-none">{t('messages.none')}</p>
    {:else}
      <ol class="log" aria-label={t('messages.title')}>
        {#each app.messageLog as message, i (i)}
          <li class:error={message.kind === 'error'} data-message-kind={message.kind}>
            <time datetime={new Date(message.at).toISOString()}>{time.format(message.at)}</time>
            <span class="kind">{t(message.kind === 'error' ? 'messages.kind.error' : 'messages.kind.ok')}</span>
            <span class="text">{message.text}</span>
          </li>
        {/each}
      </ol>
    {/if}
    <div class="actions">
      <button type="button" onclick={() => app.clearMessages()} disabled={app.messageLog.length === 0} data-testid="messages-clear">{t('messages.clear')}</button>
      <button type="button" class="primary" onclick={() => dialog?.close()}>{t('options.close')}</button>
    </div>
  {/if}
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(38rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
  }
  .muted {
    color: var(--muted);
  }
  .log {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.35rem;
    max-height: 60vh;
    overflow-y: auto;
  }
  .log li {
    display: grid;
    grid-template-columns: max-content max-content 1fr;
    gap: 0.6rem;
    align-items: baseline;
    padding: 0.3rem 0.5rem;
    border-inline-start: 3px solid var(--border);
  }
  /* An error is told by its word and by a bar of its own colour, not by the colour alone. */
  .log li.error {
    border-inline-start-color: var(--bad);
  }
  .log time {
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .kind {
    font-weight: 600;
  }
  .text {
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.8rem;
    cursor: pointer;
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .primary {
    border-color: var(--accent);
  }
</style>
