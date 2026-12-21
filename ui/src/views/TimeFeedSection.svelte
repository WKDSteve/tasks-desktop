<script lang="ts">
  // The part "As an address on this PC" of the dialog of the calendar file: switch the address on (busy titles unless
  // the person says otherwise), show and copy it, make a new one, switch it off. The address is a secret: it is shown
  // only when it was just made or on request, and gone with the dialog. A hub without the route shows nothing here.
  import { onMount, tick } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { NEW_TARGET, windowProblem } from '../lib/timeExport';
  import { timeExportTexts, type TimeExportKey } from '../lib/timeExportTexts';
  import type { TimeFeedOrder, TimeFeedState, TimeFeedWish } from '../lib/timeFeed';
  import TimeWindowFields from './TimeWindowFields.svelte';

  let { app, moment }: { app: App; moment: (at: string) => string } = $props();
  const t = (key: TimeExportKey, params: Record<string, string | number> = {}) => timeExportTexts.t(app.lang, key, params);

  let known = $state<TimeFeedState | null>(null);
  let back = $state<number | null>(NEW_TARGET.back);
  let ahead = $state<number | null>(NEW_TARGET.ahead);
  let titles = $state<TimeFeedWish['titles']>('busy');
  let wrong = $state<ReturnType<typeof windowProblem>>(null);
  let failed = $state<string | null>(null);
  let copied = $state<'yes' | 'no' | null>(null);
  let busy = $state(false);
  let section: HTMLElement | undefined = $state();

  onMount(async () => {
    known = await app.timeFeed();
    if (known?.feed) ({ back, ahead, titles } = known.feed);
  });

  async function tell(order: TimeFeedOrder): Promise<void> {
    if (busy) return;
    busy = true;
    failed = null;
    copied = null;
    try {
      known = await app.setTimeFeed(order);
    } catch (error) {
      failed = error instanceof Error && error.message !== '' ? error.message : t('time_export.failed');
    }
    busy = false;
  }

  async function on(): Promise<void> {
    const wish = { back: back ?? NaN, ahead: ahead ?? NaN, titles };
    wrong = windowProblem(wish.back, wish.ahead);
    if (wrong !== null) {
      await tick();
      section?.querySelector<HTMLElement>(`[data-time-window-field="${wrong}"]`)?.focus();
      return;
    }
    await tell({ on: wish });
  }

  async function copy(address: string): Promise<void> {
    copied = (await app.copyText(address)) ? 'yes' : 'no';
  }
</script>

{#if known}
  <section bind:this={section} aria-labelledby="time-feed-title" data-time-feed>
    <h3 id="time-feed-title">{t('time_feed.title')}</h3>
    <p class="muted">{t('time_feed.info')}</p>
    <div role="status" data-time-feed-state>
      {#if !known.keyring}
        <p class="warn">{t('time_feed.no_keyring')}</p>
      {:else if known.feed === null}
        <p>{t('time_feed.off')}</p>
      {:else if known.error !== null}
        <p class="warn" data-time-feed-error>{t('time_feed.error', { why: known.error })}</p>
      {:else}
        <p>{known.asked === null ? t('time_feed.unasked') : t('time_feed.asked', { at: moment(known.asked) })}</p>
      {/if}
    </div>
    {#if known.keyring}
      {#if known.address !== null}
        {@const address = known.address}
        <label data-hint={t('time_feed.address.hint')}>
          <span>{t('time_feed.address')}</span>
          <span class="row">
            <input readonly value={address} translate="no" onfocus={(e) => e.currentTarget.select()} data-time-feed-address />
            <button type="button" onclick={() => void copy(address)} data-time-feed-copy>{t('time_feed.copy')}</button>
          </span>
        </label>
        <p role="status" data-time-feed-copied>{copied === null ? '' : t(copied === 'yes' ? 'time_feed.copied' : 'time_feed.not_copied')}</p>
      {/if}
      <TimeWindowFields lang={app.lang} name="time-feed" {wrong} problem="time-feed-problem" bind:back bind:ahead bind:titles />
      {#if wrong !== null}
        <p id="time-feed-problem" class="warn" role="alert" data-time-feed-problem>{t(`time_export.bad.${wrong}`)}</p>
      {/if}
      {#if failed !== null}
        <p class="warn" role="alert" data-time-feed-failed>{failed}</p>
      {/if}
      <div class="actions">
        {#if known.feed === null}
          <button type="button" disabled={busy} onclick={() => void on()} data-time-feed-on>{t('time_feed.on')}</button>
        {:else}
          <button type="button" disabled={busy} onclick={() => void on()} data-time-feed-save>{t('time_feed.save')}</button>
          {#if known.address === null}
            <button type="button" disabled={busy} onclick={() => void tell({ address: true })} data-time-feed-show>{t('time_feed.show')}</button>
          {/if}
          <button type="button" data-hint={t('time_feed.renew.hint')} disabled={busy} onclick={() => void tell({ renew: true })} data-time-feed-renew
            >{t('time_feed.renew')}</button
          >
          <button type="button" data-hint={t('time_feed.stop.hint')} disabled={busy} onclick={() => void tell({ off: true })} data-time-feed-off
            >{t('time_feed.stop')}</button
          >
        {/if}
      </div>
    {/if}
  </section>
{/if}

<style>
  section {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin-top: 1rem;
    border-top: 1px solid var(--line);
    padding-top: 0.75rem;
  }
  h3 {
    margin: 0;
    font-size: 1rem;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--muted);
  }
  .warn {
    color: var(--warn);
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .row,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  input {
    flex: 1 1 14rem;
    min-width: 0;
    font: inherit;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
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
