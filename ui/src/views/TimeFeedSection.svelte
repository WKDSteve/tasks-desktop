<script lang="ts">
  // The part "As an address on this PC" of the dialog of the calendar file: switch the address on (busy titles unless
  // the person says otherwise), show and copy it, make a new one, switch it off. The address is a secret: it is shown
  // only when it was just made or on request, and gone with the dialog. A hub without the route shows nothing here.
  // With `network` (the dialog of the menu Options) the person can let it answer in the local network too: an address of
  // this PC is chosen and confirmed with a button, so no arrow key opens anything.
  import { onMount, tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { NEW_TARGET, windowProblem, type TimeCalendar } from '../lib/timeExport';
  import { timeExportTexts, type TimeExportKey } from '../lib/timeExportTexts';
  import type { TimeFeedOrder, TimeFeedState, TimeFeedWish } from '../lib/timeFeed';
  import TimeWindowFields from './TimeWindowFields.svelte';

  let {
    app,
    calendar,
    network = false,
    onchosen,
  }: {
    app: App;
    calendar: TimeCalendar;
    network?: boolean;
    /** The calendars whose address is on, as the hub says them with every answer. */
    onchosen: (chosen: TimeCalendar[]) => void;
  } = $props();
  const t = (key: TimeExportKey, params: Record<string, string | number> = {}) => timeExportTexts.t(app.lang, key, params);

  // Fixed: an order that is still on its way when the person picks another calendar stays with this one.
  const own = untrack(() => calendar);

  let known = $state<TimeFeedState | null>(null);
  let back = $state<number | null>(NEW_TARGET.back);
  let ahead = $state<number | null>(NEW_TARGET.ahead);
  let titles = $state<TimeFeedWish['titles']>('busy');
  let wrong = $state<ReturnType<typeof windowProblem>>(null);
  let failed = $state<string | null>(null);
  let copied = $state<'yes' | 'no' | null>(null);
  /** The address of the local network that is chosen in the form; empty: on this PC only. */
  let chosen = $state('');
  let busy = $state(false);
  let section: HTMLElement | undefined = $state();

  onMount(async () => {
    known = await app.timeFeed(own);
    if (known) onchosen(known.chosen);
    if (known?.feed) ({ back, ahead, titles } = known.feed);
    chosen = known?.net?.at ?? '';
  });

  const moment = (at: string): string => {
    const when = new Date(at);
    return Number.isNaN(when.getTime()) ? at : when.toLocaleString(app.lang, { dateStyle: 'medium', timeStyle: 'short' });
  };

  /** The addresses to choose from: those of this PC now, and the one that was chosen when it is not there now. */
  const choices = $derived.by(() => {
    const net = known?.net;
    if (!net) return [];
    const gone = net.at !== null && !net.choices.some((c) => c.address === net.at);
    return gone ? [...net.choices, { address: net.at!, name: t('time_feed.net.gone') }] : net.choices;
  });

  async function tell(order: TimeFeedOrder): Promise<void> {
    if (busy) return;
    busy = true;
    failed = null;
    copied = null;
    try {
      known = await app.setTimeFeed(order, own);
      onchosen(known.chosen);
      chosen = known.net?.at ?? '';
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

{#snippet secret(address: string, label: string, where: string)}
  <label data-hint={t('time_feed.address.hint')}>
    <span>{label}</span>
    <span class="row">
      <input readonly value={address} translate="no" onfocus={(e) => e.currentTarget.select()} data-time-feed-address={where} />
      <button type="button" aria-label={t('time_feed.copy.what', { what: label })} onclick={() => void copy(address)} data-time-feed-copy={where}
        >{t('time_feed.copy')}</button
      >
    </span>
  </label>
{/snippet}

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
      {#if known.feed !== null && known.net && known.net.at !== null}
        {#if known.net.elsewhere}
          <p class="warn" data-time-feed-net-elsewhere>{t('time_feed.net.elsewhere', { at: known.net.at })}</p>
        {:else if known.net.error !== null}
          <p class="warn" data-time-feed-net-error>{t('time_feed.net.error', { why: known.net.error })}</p>
        {:else if known.net.listening}
          <p data-time-feed-net-on>{t('time_feed.net.on', { at: known.net.at })}</p>
        {:else}
          <p data-time-feed-net-wait>{t('time_feed.net.wait')}</p>
        {/if}
      {/if}
    </div>
    {#if known.keyring}
      {#if known.address !== null}
        {@render secret(known.address, t('time_feed.address'), 'here')}
        {#if known.netAddress !== null}
          {@render secret(known.netAddress, t('time_feed.net.address'), 'net')}
        {/if}
        <p role="status" data-time-feed-copied>{copied === null ? '' : t(copied === 'yes' ? 'time_feed.copied' : 'time_feed.not_copied')}</p>
        <p class="muted" data-time-feed-outlook>{t('time_feed.outlook')}</p>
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
      {#if network && known.net}
        <form
          aria-labelledby="time-feed-net-title"
          onsubmit={(event) => {
            event.preventDefault();
            void tell({ net: chosen === '' ? null : chosen });
          }}
          data-time-feed-net
        >
          <h3 id="time-feed-net-title">{t('time_feed.net.title')}</h3>
          <p id="time-feed-net-info" class="muted">{t('time_feed.net.info')}</p>
          {#if known.feed === null}
            <p>{t('time_feed.net.first')}</p>
          {:else if choices.length === 0}
            <p>{t('time_feed.net.none')}</p>
          {:else}
            <fieldset aria-describedby="time-feed-net-info">
              <legend>{t('time_feed.net.where')}</legend>
              <label class="choice" data-hint={t('time_feed.net.here.hint')}>
                <input type="radio" name="time-feed-net" value="" bind:group={chosen} data-time-feed-net-choice="" />
                <span>{t('time_feed.net.here')}</span>
              </label>
              {#each choices as choice (choice.address)}
                <label class="choice" data-hint={t('time_feed.net.also.hint')}>
                  <input type="radio" name="time-feed-net" value={choice.address} bind:group={chosen} data-time-feed-net-choice={choice.address} />
                  <span>{t('time_feed.net.also', { at: choice.address, name: choice.name })}</span>
                </label>
              {/each}
            </fieldset>
            <div class="actions">
              <button type="submit" disabled={busy || (chosen === (known.net.at ?? '') && !known.net.elsewhere)} data-time-feed-net-save>{t('time_feed.net.save')}</button>
            </div>
          {/if}
        </form>
      {/if}
    {/if}
  </section>
{/if}

<style>
  section,
  form {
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
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
  }
  legend {
    padding: 0;
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  .choice span {
    overflow-wrap: anywhere;
  }
  .row,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  input[readonly] {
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
