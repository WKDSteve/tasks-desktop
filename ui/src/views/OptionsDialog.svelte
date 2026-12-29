<script lang="ts">
  // "Options": the settings of the page, by kind, in one float with a tab per kind (`app.options` says which one). The
  // page behind it stays usable and shows at once what a change does. The kinds of this page and browser count at once;
  // the further ones (the variables of the engine, the accounts of the hub, the types of time) are forms that are saved,
  // and leaving one with something entered asks first. Nothing here but the types of time writes to the vault.
  import Info from 'appkit-ui/Info.svelte';
  import LeaveAsk from 'appkit-ui/LeaveAsk.svelte';
  import OptionsFloat, { type OptionsPage } from 'appkit-ui/OptionsFloat.svelte';
  import { tick, untrack } from 'svelte';
  import { TOAST_HIDE_CHOICES, type App } from '../lib/app.svelte';
  import { DATE_FORMATS, showDate } from '../lib/dateFormat';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { moreSections, OPTION_SECTIONS, type OptionSection } from '../lib/optionSections';
  import Lazy from './Lazy.svelte';
  import OptionsCalendar from './OptionsCalendar.svelte';
  import OptionsDefaults from './OptionsDefaults.svelte';
  import OptionsDurationMark from './OptionsDurationMark.svelte';
  import OptionsMilestones from './OptionsMilestones.svelte';
  import OptionsLists from './OptionsLists.svelte';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let float: { focus: () => void } | undefined = $state();
  const more = $derived(moreSections(app));
  const pages: OptionsPage[] = $derived(
    [...OPTION_SECTIONS, ...more].map((id) => ({ id, label: t(`options.sec.${id}` as Key), content: panel, apart: id === more[0] })),
  );
  const open = $derived(app.options.section !== null);
  /** The tab shown: the first one when the page has not (or no longer) the one asked for, as the float does it. */
  const shown = $derived(pages.some((p) => p.id === app.options.section) ? app.options.section! : OPTION_SECTIONS[0]);
  /** What the info button says: of the forms with a limit worth knowing that, of the others what the menu says. */
  const hint = $derived(
    shown === 'engine_vars' || shown === 'reading' || shown === 'mail_account'
      ? t(`hint.dialog.${shown}`)
      : shown === 'calendar_address' || shown === 'time_types'
        ? t(`hint.item.menu.${shown}`)
        : t(`hint.item.menu.opt.${shown}` as Key),
  );

  // Asked for again (from the menu, or a notice of a view) while they are open: the focus goes to the tab, unless the
  // question about what was entered has it.
  $effect(() => {
    void app.options.calls;
    if (untrack(() => app.options.asked) === null) void tick().then(() => float?.focus());
  });
  // In a narrow window the tabs are a row that scrolls: the open one is brought into sight.
  let host: HTMLElement | undefined = $state();
  $effect(() => {
    void app.options.calls;
    if (!open || shown === undefined) return;
    void tick().then(() => host?.querySelector('[role="tab"][aria-selected="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' }));
  });

  /** The date the choices of the date format show: three days before today. */
  const sample = $derived.by(() => {
    const at = new Date(`${app.today}T00:00:00Z`);
    at.setUTCDate(at.getUTCDate() - 3);
    return Number.isNaN(at.getTime()) ? app.today : at.toISOString().slice(0, 10);
  });

  // The tab Hub reads the state of the engine anew each time it is shown.
  $effect(() => {
    if (open && shown === 'hub') void app.readHubControl();
  });

  /** A switch under way: a second click waits for the answer to the first (both would start from the old value). */
  let switching = $state(false);

  /**
   * A switch whose change may be refused or fail (the hub, the browser, the words of a language): the box goes back to
   * what the page holds at once, and shows the new state only when the page took it (the model draws it again).
   */
  function switchTo(e: Event, change: () => void | Promise<void>, held: boolean): void {
    const box = e.currentTarget as HTMLInputElement;
    box.checked = held;
    run(change);
  }

  /**
   * The same for a choice of radios: the browser unticked the one the page holds when the other was clicked, so the
   * whole group goes back to what the page holds (`held`, the value of its radio), not only the clicked one.
   */
  function chooseTo(e: Event, change: () => void | Promise<void>, held: string): void {
    const box = e.currentTarget as HTMLInputElement;
    const group = box.closest('fieldset')?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [box];
    for (const radio of group) {
      if (radio.name === box.name) radio.checked = radio.value === held;
    }
    run(change);
  }

  function run(change: () => void | Promise<void>): void {
    if (switching) return;
    switching = true;
    void Promise.resolve()
      .then(change)
      .finally(() => {
        switching = false;
      });
  }
</script>

{#snippet panel()}
  <div class="panel">
    {#if app.options.asked !== null}
      <LeaveAsk
        confirm={t('kit.leave.confirm')}
        discard={t('kit.leave.discard')}
        keep={t('kit.leave.keep')}
        ondiscard={() => app.options.discard()}
        onkeep={() => app.options.keep()}
      />
    {/if}
    <div class="dialog-head">
      <h3>{t(`options.sec.${shown}` as Key)}</h3>
      <Info {hint} label={t('hint.about', { what: t(`options.sec.${shown}` as Key) })} />
    </div>
    {#if shown === 'time_types'}
      <Lazy {app} load={() => import('./OptionsTimeTypes.svelte')} />
    {:else if !__WEB_PAGE__ && shown === 'engine_vars'}
      <Lazy {app} load={() => import('./OptionsEngineVars.svelte')} />
    {:else if !__WEB_PAGE__ && shown === 'reading'}
      <Lazy {app} load={() => import('./OptionsReading.svelte')} />
    {:else if !__WEB_PAGE__ && shown === 'mail_account'}
      <Lazy {app} load={() => import('./OptionsMailAccount.svelte')} />
    {:else if !__WEB_PAGE__ && shown === 'calendar_address'}
      <Lazy {app} load={() => import('./OptionsCalendarAddress.svelte')} />
    {:else}
      <div class="plain">
        {#if shown === 'lang'}
          <fieldset>
            <legend class="sr-only">{t('lang.label')}</legend>
            <label class="check" data-hint={t('hint.item.lang.de')}>
              <input type="radio" name="options-lang" value="de" checked={app.lang === 'de'} onchange={(e) => chooseTo(e, () => app.setLang('de'), app.lang)} />
              Deutsch
            </label>
            <label class="check" data-hint={t('hint.item.lang.en')}>
              <input type="radio" name="options-lang" value="en" checked={app.lang === 'en'} onchange={(e) => chooseTo(e, () => app.setLang('en'), app.lang)} />
              English
            </label>
          </fieldset>
        {:else if shown === 'look'}
          <fieldset>
            <legend>{t('options.theme')}</legend>
            {#each ['auto', 'light', 'dark'] as const as value (value)}
              <label class="check" data-hint={t(`hint.item.theme.${value}` as Key)}>
                <input type="radio" name="options-theme" checked={app.theme === value} onchange={() => app.setTheme(value)} />
                {t(`theme.${value}` as Key)}
              </label>
            {/each}
          </fieldset>
          <fieldset>
            <legend>{t('options.areas')}</legend>
            <label class="check" data-hint={t('hint.item.menu.short_areas')}>
              <input type="checkbox" checked={app.shortAreas} onchange={(e) => app.setShortAreas(e.currentTarget.checked)} />
              {t('menu.short_areas')}
            </label>
            <label class="check" data-hint={t('hint.item.menu.area_counts')}>
              <input type="checkbox" checked={app.areaCountsShown} onchange={(e) => app.setAreaCounts(e.currentTarget.checked)} />
              {t('menu.area_counts')}
            </label>
            <label class="check" data-hint={t('hint.item.menu.area_split')}>
              <input type="checkbox" checked={app.areaSplit} onchange={(e) => app.setAreaSplit(e.currentTarget.checked)} />
              {t('menu.area_split')}
            </label>
            <label class="check" data-hint={t('hint.item.menu.bar_areas')}>
              <input type="checkbox" checked={app.barAreas} onchange={(e) => app.setBarAreas(e.currentTarget.checked)} />
              {t('menu.bar_areas')}
            </label>
          </fieldset>
          <fieldset data-testid="options-date-format">
            <legend>{t('options.date_format')}</legend>
            <!-- Each choice shows a date three days back in its own form, so the choice can be seen before it is made. -->
            {#each DATE_FORMATS as format (format)}
              <label class="check" data-hint={t(`hint.item.date_format.${format}` as Key)}>
                <input type="radio" name="options-date-format" checked={app.dateFormat === format} onchange={() => app.setDateFormat(format)} />
                {t(`date_format.${format}` as Key)} ({showDate(sample, format, app.lang, app.today)})
              </label>
            {/each}
          </fieldset>
          <OptionsDurationMark {app} />
          <OptionsCalendar {app} />
          <OptionsMilestones {app} />
          <fieldset>
            <legend>{t('options.more')}</legend>
            <label class="check" data-hint={t('hint.item.menu.gamification')}>
              <input type="checkbox" data-pref="gamification" checked={app.gamification} onchange={(e) => app.setGamification(e.currentTarget.checked)} />
              {t('menu.gamification')}
            </label>
            {#if import.meta.env.MODE !== 'web' && app.hasHub}
              <label class="check" data-hint={t('hint.item.menu.brief')}>
                <input type="checkbox" data-pref="brief" checked={app.briefShown} onchange={(e) => app.setBriefShown(e.currentTarget.checked)} />
                {t('nav.brief')}
              </label>
            {/if}
          </fieldset>
        {:else if shown === 'lists'}
          <OptionsLists {app} />
        {:else if shown === 'defaults'}
          <OptionsDefaults {app} />
        {:else if shown === 'behaviour'}
          <fieldset>
            <legend class="sr-only">{t('options.sec.behaviour')}</legend>
            <label class="check" data-hint={t('hint.item.shortcuts.label')}>
              <input type="checkbox" checked={app.shortcuts} onchange={(e) => app.setShortcuts(e.currentTarget.checked)} />
              {t('shortcuts.label')}
            </label>
            <label class="check" data-hint={t('hint.item.menu.save_manual')}>
              <input
                type="checkbox"
                checked={app.saveMode === 'manual'}
                onchange={(e) => app.setSaveMode(e.currentTarget.checked ? 'manual' : 'auto')}
              />
              {t('menu.save_manual')}
            </label>
            <label class="check" data-hint={t('hint.item.options.confirm_done')}>
              <input type="checkbox" checked={app.confirmDone} onchange={(e) => app.setConfirmDone(e.currentTarget.checked)} />
              {t('options.confirm_done')}
            </label>
            {#if app.autostart !== null}
              <label class="check" data-hint={t('hint.item.menu.autostart')}>
                <input type="checkbox" checked={app.autostart} onchange={(e) => switchTo(e, () => app.toggleAutostart(), app.autostart === true)} />
                {t('menu.autostart')}
              </label>
            {/if}
            {#if app.keepRunning !== null}
              <label class="check" data-hint={t('hint.item.menu.keep_running')}>
                <input type="checkbox" checked={app.keepRunning} onchange={(e) => switchTo(e, () => app.toggleKeepRunning(), app.keepRunning === true)} />
                {t('menu.keep_running')}
              </label>
            {/if}
            <!-- AI does not push itself forward: only where a hub can say whether ai-desktop is found (not in the web
                 variant); where it is not found, a greyed-out switch says why there is nothing to switch. -->
            {#if app.aiDesktop !== null}
              {#if app.aiFound}
                <label class="check" data-hint={t('hint.item.menu.ai_features')}>
                  <input type="checkbox" checked={app.aiFeatures} onchange={() => app.setAiWanted(!app.aiWanted)} />
                  {t('menu.ai_features')}
                </label>
              {:else}
                <label class="check" data-hint={t('hint.item.menu.ai_features_missing')}>
                  <input type="checkbox" disabled checked={false} />
                  {t('menu.ai_features_missing')}
                </label>
              {/if}
            {/if}
            <label for="defaults-claim-name" data-hint={t('hint.defaults.claim_name')}>{t('defaults.claim_name')}</label>
            <input
              spellcheck="false"
              id="defaults-claim-name"
              data-hint={t('hint.defaults.claim_name')}
              type="text"
              value={app.claimName}
              placeholder={t('defaults.claim_name.none')}
              onchange={(e) => app.setClaimName(e.currentTarget.value)}
            />
            {#if app.claimsNote}
              <p class="muted" data-testid="claims-note">{t(`note.${app.claimsNote}`)}</p>
            {/if}
          </fieldset>
        {:else if shown === 'hub'}
          <fieldset data-testid="options-hub">
            <legend class="sr-only">{t('options.sec.hub')}</legend>
            {#if app.hubControl === null}
              <p>{t('hub.none')}</p>
            {:else}
              <dl class="hub-state" aria-label={t('hub.state')}>
                <dt>{t('hub.hub')}</dt>
                <dd>{app.appVersion === '' ? t('hub.running') : t('hub.running_version', { version: app.appVersion })}</dd>
                <dt>{t('hub.engine')}</dt>
                <dd data-engine-state={app.hubControl.engine.ready ? 'ready' : 'problem'}>
                  {app.hubControl.engine.ready
                    ? t('hub.engine.ready')
                    : app.hubControl.engine.problem === null
                      ? t('hub.engine.not_ready')
                      : t('hub.engine.problem', { code: app.hubControl.engine.problem })}
                </dd>
                <dt>{t('hub.autostart')}</dt>
                <dd>{app.autostart === null ? t('hub.not_here') : app.autostart ? t('hub.on') : t('hub.off')}</dd>
              </dl>
              {#if app.canRestartEngine}
                <!-- aria-disabled, not disabled, while the engine starts: the button keeps the focus. -->
                <button
                  type="button"
                  data-hint={t('hint.item.hub.restart')}
                  aria-disabled={app.restartingEngine}
                  onclick={() => void app.restartEngine()}
                >
                  {app.restartingEngine ? t('hub.restarting') : t('hub.restart')}
                </button>
              {:else}
                <p>{t('hub.no_restart')}</p>
              {/if}
            {/if}
          </fieldset>
        {:else}
          <fieldset>
            <legend class="sr-only">{t('options.sec.messages')}</legend>
            <label for="options-toast-hide" data-hint={t('hint.form.options.toast_hide')}>{t('options.toast_hide')}</label>
            <select
              id="options-toast-hide"
              data-hint={t('hint.form.options.toast_hide')}
              value={String(app.toastHide)}
              onchange={(e) => app.setToastHide(Number(e.currentTarget.value))}
            >
              {#each TOAST_HIDE_CHOICES as n (n)}
                <option value={String(n)}>{n === 0 ? t('options.toast_hide.never') : t('options.toast_hide.after', { n })}</option>
              {/each}
            </select>
            <label class="check" data-hint={t('hint.item.options.toast_errors_stay')}>
              <input type="checkbox" checked={app.toastErrorsStay} onchange={(e) => app.setToastErrorsStay(e.currentTarget.checked)} />
              {t('options.toast_errors_stay')}
            </label>
            <label class="check" data-hint={t('hint.item.menu.desk_notice')}>
              <input
                type="checkbox"
                checked={app.deskNotice}
                onchange={(e) => {
                  const want = e.currentTarget.checked;
                  switchTo(e, () => app.setDeskNotice(want), app.deskNotice);
                }}
              />
              {t('menu.desk_notice')}
            </label>
          </fieldset>
        {/if}
      </div>
    {/if}
  </div>
{/snippet}

<!-- No box of its own: the float is a sibling of the page, placed in the window. -->
<div class="host" bind:this={host} data-testid="options-dialog">
  <OptionsFloat
    bind:this={float}
    {open}
    title={t('options.title')}
    {pages}
    bind:current={() => shown, (id) => app.options.go(id as OptionSection)}
    {t}
    float={floating}
    onclose={() => app.options.go(null)}
  />
</div>

<style>
  .host {
    @supports (display: contents) {
      display: contents;
    }
  }
  /* One width for all tabs: the float does not jump while one looks through them. */
  .panel {
    inline-size: 34rem;
    max-inline-size: 100%;
  }
  h3 {
    margin: 0;
    font-size: 1rem;
    text-transform: none;
    letter-spacing: normal;
  }
  .dialog-head {
    margin-block-end: 0.5rem;
  }
  /* At the right, under the tabs of the page and over the status bar, until the person puts it elsewhere: the tabs and
     the start of the rows stay in sight and in reach. */
  @media (min-width: 40.01rem) {
    :global(dialog.options.options) {
      inset: 6.25rem auto auto max(1rem, calc(100vw - 48rem));
      max-inline-size: min(47rem, calc(100vw - 2rem));
      max-block-size: calc(100dvh - 8.5rem);
    }
  }
  /* What a change says stands over the options, not under them; in a narrow window, where they are a sheet at the lower
     edge, at the upper one. */
  :global(body:has(dialog.options[open]) .toast-place .toasts.toasts) {
    z-index: 41;
  }
  @media (max-width: 40rem) {
    .panel {
      inline-size: 100%;
    }
    :global(body:has(dialog.options[open]) .toast-place .toasts.toasts) {
      inset-block: 0.5rem auto;
    }
  }
  .plain :global(fieldset) {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0 0 0.75rem;
    padding: 0.5rem 0.75rem 0.75rem;
    display: grid;
    gap: 0.4rem;
  }
  .plain :global(legend) {
    font-weight: 600;
    padding: 0 0.25rem;
  }
  .plain :global(.check) {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .hub-state {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 0.25rem 1rem;
    margin: 0 0 0.75rem;
  }
  .hub-state dt {
    font-weight: 600;
  }
  .hub-state dd {
    margin: 0;
  }
  .plain button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: progress;
  }
  .plain :global(.row) {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  .plain :global(.muted) {
    color: var(--muted);
    margin: 0 0 0.75rem;
  }
  .plain :global(button),
  .plain :global(select),
  .plain :global(input[type='text']) {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.8rem;
  }
  .plain :global(button) {
    cursor: pointer;
  }
  .plain :global(.primary) {
    border-color: var(--accent);
  }
  .plain :global(button:disabled) {
    opacity: 0.6;
    cursor: default;
  }
</style>
