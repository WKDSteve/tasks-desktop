<script lang="ts">
  // "Other calendars": the sources this PC has for the vault, a new one from a file or a link, and one taken away (asked
  // once more, because its link is gone from the keyring then). The hub judges every field again and never says a link.
  import Info from 'appkit-ui/Info.svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { tick } from 'svelte';
  import { ApiError } from '../lib/api';
  import type { App } from '../lib/app.svelte';
  import { floating } from '../lib/floating';
  import { nameProblem, SOURCE_ICONS, sourceProblem, type SourceIcon as Icon, type CalendarOrder, type CalendarSource, type CalendarsState } from '../lib/foreignCalendars';
  import { foreignTexts, type ForeignKey } from '../lib/foreignTexts';
  import type { Key } from '../lib/i18n';
  import SourceIcon from './SourceIcon.svelte';

  let {
    app,
    known,
    open,
    onclose,
    onchanged,
  }: { app: App; known: CalendarsState | null; open: boolean; onclose: () => void; onchanged: (next: CalendarsState) => void } = $props();
  const t = (key: ForeignKey | Key, params: Record<string, string | number> = {}) => foreignTexts.t(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  /** A file is one of the hub's machine: a hub that takes no path of it reads links only. */
  const files = $derived(app.onMachine('folders'));
  let picked = $state<'file' | 'link'>('file');
  const kind = $derived(files ? picked : 'link');
  let name = $state('');
  let path = $state('');
  let link = $state('');
  let icon = $state<Icon>('general');
  let wrong = $state<ReturnType<typeof sourceProblem>>(null);
  let failed = $state<string | null>(null);
  let added = $state('');
  let busy = $state(false);
  /** The source that is asked about before it goes. */
  let going = $state<string | null>(null);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  });
  function closed(): void {
    // a link does not stay in the page once the dialog is closed
    link = '';
    wrong = null;
    failed = null;
    added = '';
    going = null;
    if (open) onclose();
  }

  /** The refusals the page has words of its own for (web/calendar-files.ts); any other is told as the hub said it. */
  const REFUSALS = ['in_vault', 'place_unknown', 'not_ics', 'too_many', 'no_picker'] as const;
  function saidOf(error: unknown): string | null {
    if (error instanceof ApiError) {
      // the person closed the choice of the file: nothing went wrong
      if (error.code === 'cancelled') return null;
      const known = REFUSALS.find((code) => code === error.code);
      if (known) return t(`foreign.refused.${known}`);
    }
    return error instanceof Error && error.message !== '' ? error.message : t('foreign.refused');
  }

  async function tell(order: CalendarOrder): Promise<boolean> {
    busy = true;
    failed = null;
    added = '';
    try {
      onchanged(await app.setCalendars(order));
      return true;
    } catch (error) {
      failed = saidOf(error);
      return false;
    } finally {
      busy = false;
    }
  }

  async function add(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || !known) return;
    const form = event.currentTarget as HTMLFormElement;
    const place = kind === 'file' ? path : link;
    // a file is chosen after this, so only the name can be wrong
    wrong = known.pick ? (nameProblem(name) ? 'name' : null) : sourceProblem(kind, name, place);
    failed = null;
    if (wrong !== null) {
      await tick();
      form.querySelector<HTMLElement>(`[data-foreign-field="${wrong}"]`)?.focus();
      return;
    }
    const called = name.trim();
    if (await tell(known.pick ? { name: called, pick: true, icon } : kind === 'file' ? { name: called, path: place.trim(), icon } : { name: called, link: place.trim(), icon })) {
      name = '';
      path = '';
      link = '';
      icon = 'general';
      added = called;
      await tick();
      form.querySelector<HTMLElement>('[data-foreign-field="name"]')?.focus();
    }
  }

  /** Another symbol for a source; one the hub did not take is set back. */
  async function look(source: CalendarSource, field: HTMLSelectElement): Promise<void> {
    const next = SOURCE_ICONS.find((i) => i === field.value);
    if (busy || next === undefined || !(await tell({ set: source.id, icon: next }))) field.value = source.icon;
  }

  /** Release a source to paired phones, or take that back; a box the hub did not follow is set back. */
  async function release(source: CalendarSource, box: HTMLInputElement): Promise<void> {
    if (busy || !(await tell({ set: source.id, class: box.checked ? 'devices' : 'private' }))) box.checked = source.released;
  }

  async function ask(source: CalendarSource): Promise<void> {
    going = source.id;
    await tick();
    dialog?.querySelector<HTMLElement>('[data-foreign-keep]')?.focus();
  }
  async function keep(): Promise<void> {
    const id = going;
    going = null;
    await tick();
    if (id !== null) dialog?.querySelector<HTMLElement>(`[data-foreign-remove="${id}"]`)?.focus();
  }
  async function remove(source: CalendarSource): Promise<void> {
    if (busy) return;
    if (await tell({ remove: source.id })) {
      going = null;
      await tick();
      // the button that had the focus went with its source
      dialog?.querySelector<HTMLElement>('[data-foreign-close]')?.focus();
    }
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'calendar-sources', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="calendar-sources-title"
  onclose={closed}
  data-foreign-sources
>
  <div class="dialog-head">
    <h2 id="calendar-sources-title">{t('foreign.sources.title')}</h2>
    <Info hint={t(known?.pick ? 'foreign.sources.info.pick' : 'foreign.sources.info')} label={t('hint.about', { what: t('foreign.sources.title') })} />
  </div>
  {#if known === null}
    <p class="warn">{t('foreign.sources.unread')}</p>
  {:else if known.sources.length === 0}
    <p class="muted" data-foreign-none>{t('foreign.sources.none')}</p>
  {:else}
    <ul class="sources">
      {#each known.sources as s (s.id)}
        <li data-foreign-source={s.id}>
          <div class="what">
            <strong><SourceIcon icon={s.icon} /> {s.name}</strong>
            <span class="muted">{s.kind === 'file' ? t('foreign.sources.file', { path: s.path ?? '' }) : t('foreign.sources.link', { hint: s.hint ?? '' })}</span>
            {#if s.error !== null}<span class="warn">{s.error}</span>{/if}
          </div>
          <label class="choice" data-hint={t('foreign.icon.hint')}>
            <span>{t('foreign.icon')}</span>
            <select
              value={s.icon}
              aria-label={t('foreign.icon.of', { name: s.name })}
              onchange={(e) => void look(s, e.currentTarget)}
              data-foreign-icon={s.id}
            >
              {#each SOURCE_ICONS as i (i)}<option value={i}>{t(`foreign.icon.${i}`)}</option>{/each}
            </select>
          </label>
          <!-- the page of the web variant serves no phone -->
          {#if !known.pick}
            <label class="choice" data-hint={t('foreign.phones.hint')}>
              <input
                type="checkbox"
                checked={s.released}
                aria-label={t('foreign.phones.of', { name: s.name })}
                onchange={(e) => void release(s, e.currentTarget)}
                data-foreign-phones={s.id}
              />
              <span>{t('foreign.phones')}</span>
            </label>
          {/if}
          {#if going === s.id}
            <div class="sure" role="group" aria-label={t('foreign.sources.sure', { name: s.name })}>
              <span>{t('foreign.sources.sure', { name: s.name })}</span>
              <button type="button" onclick={() => void keep()} data-foreign-keep>{t('foreign.sources.no')}</button>
              <button type="button" class="danger" disabled={busy} onclick={() => void remove(s)} data-foreign-sure>{t('foreign.sources.yes')}</button>
            </div>
          {:else}
            <button
              type="button"
              aria-label={t('foreign.sources.remove_label', { name: s.name })}
              data-hint={t(known.pick ? 'foreign.sources.remove.hint.pick' : 'foreign.sources.remove.hint')}
              disabled={busy}
              onclick={() => void ask(s)}
              data-foreign-remove={s.id}>{t('foreign.sources.remove')}</button
            >
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
  {#if known !== null}
    <form novalidate aria-labelledby="calendar-sources-add" onsubmit={(event) => void add(event)}>
      <h3 id="calendar-sources-add">{t('foreign.add.title')}</h3>
      <label data-hint={t('foreign.add.name.hint')}>
        <span>{t('foreign.add.name')}</span>
        <input
          bind:value={name}
          maxlength="60"
          spellcheck="false"
          autocomplete="off"
          data-foreign-field="name"
          aria-invalid={wrong === 'name'}
          aria-describedby={wrong === 'name' ? 'calendar-sources-problem' : undefined}
        />
      </label>
      <label class="choice" data-hint={t('foreign.icon.hint')}>
        <span>{t('foreign.icon')}</span>
        <select bind:value={icon} data-foreign-field="icon">
          {#each SOURCE_ICONS as i (i)}<option value={i}>{t(`foreign.icon.${i}`)}</option>{/each}
        </select>
        <SourceIcon {icon} />
      </label>
      {#if !known.pick}
        <fieldset>
          <legend>{t('foreign.add.kind')}</legend>
          {#if files}
            <label class="choice" data-hint={t('foreign.add.file.hint')}>
              <input type="radio" name="calendar-source-kind" value="file" checked={kind === 'file'} onchange={() => ((picked = 'file'), (wrong = null))} data-foreign-kind="file" />
              <span>{t('foreign.add.file')}</span>
            </label>
          {/if}
          <label class="choice" data-hint={t(known.keyring ? 'foreign.add.link.hint' : 'foreign.add.no_keyring')}>
            <input type="radio" name="calendar-source-kind" value="link" checked={kind === 'link'} disabled={!known.keyring} onchange={() => ((picked = 'link'), (wrong = null))} data-foreign-kind="link" />
            <span>{t('foreign.add.link')}</span>
          </label>
          {#if !known.keyring}<p class="muted" data-foreign-no-keyring>{t('foreign.add.no_keyring')}</p>{/if}
        </fieldset>
        {#if kind === 'file'}
          <label data-hint={t('foreign.add.path.hint')}>
            <span>{t('foreign.add.path')}</span>
            <input
              bind:value={path}
              maxlength="1000"
              spellcheck="false"
              autocomplete="off"
              autocapitalize="none"
              translate="no"
              data-foreign-field="path"
              aria-invalid={wrong === 'path'}
              aria-describedby={wrong === 'path' ? 'calendar-sources-problem' : undefined}
            />
          </label>
        {:else}
          <label data-hint={t('foreign.add.address.hint')}>
            <span>{t('foreign.add.address')}</span>
            <input
              type="url"
              bind:value={link}
              maxlength="1000"
              spellcheck="false"
              autocomplete="off"
              autocapitalize="none"
              translate="no"
              data-foreign-field="link"
              aria-invalid={wrong === 'link'}
              aria-describedby={wrong === 'link' ? 'calendar-sources-problem' : undefined}
            />
          </label>
        {/if}
      {/if}
      {#if wrong !== null}<p id="calendar-sources-problem" class="warn" role="alert" data-foreign-problem>{t(`foreign.bad.${wrong}`)}</p>{/if}
      {#if failed !== null}<p class="warn" role="alert" data-foreign-refused>{failed}</p>{/if}
      <p role="status" class="muted" data-foreign-added>{added === '' ? '' : t('foreign.add.done', { name: added })}</p>
      <div class="actions">
        <button type="submit" class="primary" disabled={busy} data-hint={known.pick ? t('foreign.add.pick.hint') : undefined} data-foreign-add
          >{t(known.pick ? 'foreign.add.pick' : 'foreign.add.submit')}</button
        >
        <button type="button" onclick={() => dialog?.close()} data-foreign-close>{t('foreign.close')}</button>
      </div>
    </form>
  {:else}
    <div class="actions"><button type="button" onclick={() => dialog?.close()} data-foreign-close>{t('foreign.close')}</button></div>
  {/if}
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(36rem, calc(100vw - 2rem));
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2,
  h3 {
    margin: 0 0 0.5rem;
    font-size: 1.1rem;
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
    font-size: 0.85rem;
    overflow-wrap: anywhere;
  }
  .warn {
    color: var(--warn);
    overflow-wrap: anywhere;
  }
  .sources {
    list-style: none;
    margin: 0 0 1rem;
    padding: 0;
  }
  .sources li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
    padding: 0.4rem 0;
    border-bottom: 1px solid var(--line);
  }
  .what {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .what strong {
    overflow-wrap: anywhere;
  }
  .sure {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    margin-top: 0.5rem;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
  }
  legend {
    padding: 0;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .choice {
    flex-direction: row;
    align-items: center;
    gap: 0.4rem;
  }
  select,
  input:not([type='radio'], [type='checkbox']) {
    font: inherit;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.5rem;
  }
  input[aria-invalid='true'] {
    border-color: var(--warn);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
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
  .primary {
    border-color: var(--accent);
  }
  .danger {
    border-color: var(--bad);
  }
</style>
