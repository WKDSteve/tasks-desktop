<script lang="ts">
  // The strip above the content: the tabs of the area shown (lib/shellAreas.ts), its rare views behind "More", and at
  // the far end the button for what is made here. Worktime has none: its "New entry" stands beside "Lunch break".
  import Pop from 'appkit-ui/Pop.svelte';
  import { tabId, type PinnedTabs, type Tab } from 'appkit-ui/shell';
  import TabStrip from 'appkit-ui/TabStrip.svelte';
  import type { App, View } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { pinnedThing } from '../lib/areaPins.svelte';
  import { areaOf } from '../lib/shellAreas';
  import ExportMenu from './ExportMenu.svelte';
  import MoreViews from './MoreViews.svelte';

  interface ViewTab {
    id: string;
    view: string;
    label: string;
    hint: string;
    href: string;
  }

  let {
    app,
    lateHint,
    label,
    tabs,
    more,
    current,
    panel,
    pins,
    offer,
  }: {
    app: App;
    /** A hint of the part that loads after the start (menuGroupHints.ts); empty until then. */
    lateHint: (group: string) => string;
    label: string;
    tabs: readonly ViewTab[];
    more: readonly ViewTab[];
    current: string;
    panel: string;
    /** What the person pinned in this area, and what is shown and could be. */
    pins: PinnedTabs;
    offer: Tab | null;
  } = $props();

  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  interface Make {
    label: string;
    hint: string;
    disabled: boolean;
    run: () => void;
  }
  /** What the button of the shown tab makes; null: nothing is made here. */
  const make = $derived.by((): Make | null => {
    const meeting: Make = {
      label: t('shell.new.meeting'),
      hint: t('hint.item.menu.meeting'),
      disabled: app.locked,
      // the calendar makes it on the day that is shown there
      run: () => (app.newHere ?? (() => app.openMeetingForm({ date: app.today })))(),
    };
    switch (areaOf(app.view)) {
      case 'tasks':
        return { label: t('shell.new.task'), hint: t('hint.item.menu.capture'), disabled: false, run: () => app.openCapture() };
      case 'plan':
        return { label: t('plan.new.button'), hint: t('hint.item.plan.new.button'), disabled: !app.can('plan_new'), run: () => app.openPlanWizard() };
      case 'office':
        if (current === 'meetings' || current === 'calendar') return app.canMakeMeetings ? meeting : null;
        if (current === 'contacts' && app.canMakeContacts)
          return { label: t('shell.new.contact'), hint: lateHint('menu.contact'), disabled: app.locked, run: () => app.openContactForm() };
        return null;
      case 'lists':
        return { label: t('menu.list_new'), hint: t('hint.item.menu.list_new'), disabled: app.readOnly, run: () => app.askNewChecklist() };
      default:
        return null;
    }
  });
  /** What else is done with the contacts, and rarely: a file read in or written. */
  const files = $derived(
    current !== 'contacts'
      ? []
      : [
          ...(app.canImportContacts && !app.locked ? (['import'] as const) : []),
          ...(app.canExportContacts ? (['export'] as const) : []),
        ],
  );

  // The strip of the kit has no hints of its own: what a view shows and the keys that go there stand on its tab, as
  // they stood on its entry in the menu.
  $effect(() => {
    for (const tab of tabs) document.getElementById(tabId(panel, tab.id))?.setAttribute('data-hint', tab.hint);
  });

  const go = (view: string): void => app.setView(view as View);
  function open(id: string): void {
    if (pinnedThing(id)) return app.openPin(id);
    // The tab of the view is the view without the pinned plan or document, which has a tab of its own.
    const has = (kind: string, thing: string): boolean => pins.has(`${kind}:${thing}`);
    if (id === 'plan' && has('plan', app.planChoice)) app.planChoice = '';
    if ((id === 'reports' || id === 'references') && has('report', app.reportChoice)) app.closeReport();
    go(tabs.find((tab) => tab.id === id)?.view ?? id);
  }

  // A tab says what its thing is called now.
  $effect(() => {
    for (const tab of pins.list) {
      const thing = pinnedThing(tab.id);
      const label = thing && app.titleOf(thing.kind, thing.id);
      if (label && label !== tab.label) pins.pin({ ...tab, label });
    }
  });
  /** Gone: a task that is not open any more, a plan without its file. Whether a document is there says the reader. */
  function gone(id: string): boolean {
    const thing = pinnedThing(id);
    if (thing === null || thing.kind === 'report' || app.snapshot === null || app.cachedAt !== null) return false;
    return app.titleOf(thing.kind, thing.id) === null;
  }
</script>

{#snippet actions()}
  {#if more.length > 0}<MoreViews label={t('shell.more_views')} views={more} onselect={go} />{/if}
  {#if files.length > 0}
    <Pop label={t('shell.contacts_files')} hint={t('shell.contacts_files')} name="contacts-files" kind="more-views">
      {#snippet button()}<span class="sr-only">{t('shell.contacts_files')}</span><span aria-hidden="true">⋯</span>{/snippet}
      {#snippet children(shut)}
        {#each files as kind (kind)}
          <button
            type="button"
            class="file"
            data-contacts-import={kind === 'import' ? '' : undefined}
            data-contacts-export={kind === 'export' ? '' : undefined}
            data-hint={lateHint(`menu.contacts_${kind}`)}
            onclick={() => {
              shut();
              app.openContactsIo(kind);
            }}>{t(`menu.contacts_${kind}`)}</button
          >
        {/each}
      {/snippet}
    </Pop>
  {/if}
  {#if app.viewOptions}
    {@const options = app.viewOptions}
    <Pop label={t('view_options.title')} hint={t('view_options.hint')} name="view-options" kind="strip-button">
      {#snippet button()}
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"
          ><path d="M1 4h6m4 0h4M1 12h2m4 0h8" /><circle cx="9" cy="4" r="2" /><circle cx="5" cy="12" r="2" /></svg
        ><span class="strip-word">{t('view_options.title')}</span>
      {/snippet}
      {#snippet children()}<div class="options">{@render options()}</div>{/snippet}
    </Pop>
  {/if}
  {#if app.exportable}<ExportMenu {app} />{/if}
  {#if make}
    <button type="button" class="strip-button make" data-new-here={current} data-hint={make.hint} disabled={make.disabled} onclick={make.run}>
      <span aria-hidden="true">+</span>
      <span class="strip-word">{make.label}</span>
    </button>
  {/if}
{/snippet}

<TabStrip {label} {tabs} pinned={pins} {offer} {gone} {current} {panel} {t} onselect={(tab) => open(tab.id)} {actions} />

<style>
  /* The buttons at the end of the tabs, also those of ExportMenu. */
  :global(.strip-button) {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-block-size: 28px;
    padding: 0.25rem 0.7rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    white-space: nowrap;
    cursor: pointer;
  }
  .strip-button.make {
    border-color: var(--accent);
  }
  .options {
    display: grid;
    gap: 0.6rem;
    padding: 0.4rem 0.6rem;
  }
  .file {
    display: block;
    inline-size: 100%;
    min-block-size: 24px;
    padding: 0.3rem 0.75rem;
    background: none;
    color: var(--text);
    border: 0;
    border-radius: var(--radius);
    text-align: start;
    cursor: pointer;
  }
  .strip-button.make:disabled {
    color: var(--muted);
    border-color: var(--border);
    cursor: default;
  }
  .file:hover {
    background: var(--surface-2);
  }
  /* A narrow window needs the room for the tabs: the sign alone, the word stays for a screen reader. */
  @container kit-shell (inline-size < 40rem) {
    :global(.strip-word) {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  @media (pointer: coarse) {
    :global(.strip-button),
    .file {
      min-block-size: 44px;
    }
  }
</style>
