<script lang="ts">
  // "Options": the settings of the page, by kind, in one dialog with a tab per kind. The menu Options names the kinds;
  // each opens this dialog on its tab. Every change counts at once (the same calls as the menu had); nothing here writes
  // to the vault.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { TOAST_HIDE_CHOICES, type App } from '../lib/app.svelte';
  import { DATE_FORMATS, showDate } from '../lib/dateFormat';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { OPTION_SECTIONS, type OptionSection } from '../lib/optionSections';
  import OptionsCalendar from './OptionsCalendar.svelte';
  import OptionsDefaults from './OptionsDefaults.svelte';
  import OptionsDurationMark from './OptionsDurationMark.svelte';
  import OptionsMilestones from './OptionsMilestones.svelte';
  import OptionsLists from './OptionsLists.svelte';
  import Toast from './Toast.svelte';

  let {
    app,
    open,
    section = 'lang',
    onclose,
  }: { app: App; open: boolean; section?: OptionSection; onclose: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  /** The tab shown; set from `section` each time the dialog opens. */
  let shown = $state<OptionSection>('lang');
  const tabs: Record<string, HTMLButtonElement | undefined> = Object.create(null);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      shown = section;
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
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

  /** Arrow keys, Home and End move between the tabs (the tabs pattern of the ARIA practices). */
  function tabKey(e: KeyboardEvent): void {
    const at = OPTION_SECTIONS.indexOf(shown);
    const last = OPTION_SECTIONS.length - 1;
    const to =
      e.key === 'ArrowRight' || e.key === 'ArrowDown'
        ? (at + 1) % OPTION_SECTIONS.length
        : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
          ? (at + last) % OPTION_SECTIONS.length
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : -1;
    if (to < 0) return;
    e.preventDefault();
    shown = OPTION_SECTIONS[to]!;
    tabs[shown]?.focus();
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'options', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="options-title"
  onclose={() => onclose()}
  data-testid="options-dialog"
>
  {#if open}
    <div class="dialog-head">
      <h2 id="options-title">{t('options.title')}</h2>
      <Info hint={t('hint.dialog.options')} label={t('hint.about', { what: t('options.title') })} />
    </div>

    <div class="body">
      <div class="tabs" role="tablist" aria-label={t('options.sections')} aria-orientation="vertical">
        {#each OPTION_SECTIONS as id (id)}
          <button
            bind:this={tabs[id]}
            type="button"
            role="tab"
            id="options-tab-{id}"
            aria-selected={shown === id}
            tabindex={shown === id ? 0 : -1}
            onclick={() => (shown = id)}
            onkeydown={tabKey}
          >
            {t(`options.sec.${id}` as Key)}
          </button>
        {/each}
      </div>

      <div class="panel" role="tabpanel" id="options-panel-{shown}" aria-labelledby="options-tab-{shown}">
        {#if shown === 'lang'}
          <fieldset>
            <legend>{t('lang.label')}</legend>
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
            {#if import.meta.env.MODE !== 'web' && app.machineActions}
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
            <legend>{t('options.sec.behaviour')}</legend>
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
            <legend>{t('options.sec.hub')}</legend>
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
            <legend>{t('options.sec.messages')}</legend>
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
    </div>

    <div class="actions">
      <button type="button" class="primary" onclick={() => dialog?.close()}>{t('options.close')}</button>
    </div>
    <!-- The dialog is modal: what a switch here says (the hub refused the start with the login, the browser the notices)
         stands inside it, as in the float of a task (App draws the toast otherwise). -->
    <Toast {app} />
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
  .body {
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
    align-items: flex-start;
  }
  .tabs {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    flex: 0 0 auto;
    padding-inline-start: 0.5rem;
  }
  .tabs button {
    position: relative;
    text-align: start;
  }
  /* The chosen tab has a bar at its start edge: a shape, not a colour alone (WCAG 1.4.1), drawn as a border so forced
     colours keep it, and nothing that changes the size of the tab. */
  .tabs button[aria-selected='true']::before {
    content: '';
    position: absolute;
    inset-block: 0.2rem;
    inset-inline-start: -0.45rem;
    border-inline-start: 3px solid var(--accent);
  }
  .panel {
    flex: 1 1 16rem;
    min-width: 0;
  }
  .panel :global(fieldset) {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0 0 0.75rem;
    padding: 0.5rem 0.75rem 0.75rem;
    display: grid;
    gap: 0.4rem;
  }
  .panel :global(legend) {
    font-weight: 600;
    padding: 0 0.25rem;
  }
  .panel :global(.check) {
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
  .panel button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: progress;
  }
  .panel :global(.row) {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    align-items: center;
  }
  .panel :global(.muted) {
    color: var(--muted);
    margin: 0 0 0.75rem;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    margin-top: 0.75rem;
  }
  button,
  select,
  .panel :global(button),
  .panel :global(select),
  .panel :global(input[type='text']) {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.8rem;
  }
  button,
  .panel :global(button) {
    cursor: pointer;
  }
  .primary,
  .panel :global(.primary) {
    border-color: var(--accent);
  }
  .panel :global(button:disabled) {
    opacity: 0.6;
    cursor: default;
  }
</style>
