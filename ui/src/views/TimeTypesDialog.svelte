<script lang="ts">
  // Options, "Time types" (`app.timeTypesOpen`): the types and categories of the calendar entries. The built-in ones are only
  // hidden and shown; those of the vault (`time-types.json`) are made, changed and removed, one at a time in the form of
  // this dialog. The engine judges every value and says, in a dry run before each change, which entries count otherwise
  // afterwards: the page asks about exactly that answer, and asks again when it is another one at the saving.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import { focusFirstInvalid } from 'appkit-ui/formErrors';
  import LeaveAsk from 'appkit-ui/LeaveAsk.svelte';
  import { leaveGuard } from 'appkit-ui/leaveGuard';
  import { tick, untrack } from 'svelte';
  import type { Op } from '../lib/api';
  import type { App } from '../lib/app.svelte';
  import type { ResultEntry, TimeCategoryInfo, TimeTypeInfo, TimeTypes, TimeTypesAffected } from '../lib/contract';
  import type { Key } from '../lib/i18n';
  import { bookOf, categoryClass, COLOUR_PLACES, colourClass, groupLabel, markOf, placeClass, typeLabel, type TimeBook } from '../lib/timeTypes';
  import { timeTypesDialogTexts, type TypesDialogKey } from '../lib/timeTypesDialogTexts';
  import {
    answerKey,
    COUNTS_AS,
    effectsOf,
    emptyForm,
    fieldOf,
    formOf,
    mustAsk,
    nameFrom,
    patchOf,
    rebase,
    removeOp,
    setOp,
    taken,
    type Field,
    type Kind,
    type TypeForm,
  } from '../lib/timeTypesEdit';
  import TimeTypesNote from './TimeTypesNote.svelte';
  import Toast from './Toast.svelte';

  let { app }: { app: App } = $props();
  const t = (key: TypesDialogKey | Key, params: Record<string, string | number> = {}) => timeTypesDialogTexts.t(app.lang, key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let doc = $state.raw<TimeTypes | null>(null);
  let unread = $state(false);
  /** The form: what it opened with (`before`, null for a new one), the version of the file it stands on, what is entered. */
  let form = $state<TypeForm | null>(null);
  let before = $state.raw<TypeForm | null>(null);
  let etag = '';
  /** The name was typed by hand: the label proposes none any more. */
  let named = false;
  let busy = $state(false);
  /** Counts how often the form or the dialog was left: a change under way then is not written any more. */
  let left = 0;
  /** The question about what was entered: asked on the way back to the list, or out of the dialog. */
  let leaving = $state<'list' | 'out' | null>(null);
  let wrong = $state<{ field: Field; text: string; engine?: string } | null>(null);
  let fault = $state<{ text: string; engine?: string } | null>(null);
  /** What cannot be removed because it is used: hiding it is offered. */
  let used = $state<{ kind: Kind; name: string } | null>(null);
  /** A change waiting for "change it all the same", with the answer of the engine it is asked about. */
  interface Change {
    make: (version: string) => Op;
    version: string;
    /** The type or category it is about: its row has the focus afterwards. */
    row: string;
  }
  let asked = $state.raw<{ change: Change; affected: TimeTypesAffected; text: string } | null>(null);
  let late = $state<string | null>(null);

  const book = $derived(bookOf(doc));
  /** A file with a fault is not written: the list and the reason only. */
  const blocked = $derived(doc === null || doc.notes.length > 0 || doc.incomplete.length > 0);
  const own = $derived(doc?.own ?? { types: [], categories: [], hidden: { types: [], categories: [] } });
  const dirty = (): boolean => form !== null && (before === null ? JSON.stringify(form) !== JSON.stringify({ ...emptyForm(form.kind) }) : patchOf(before, form) !== null);
  const word = (x: string): string => t(`time.group.${x}` as Key);
  const catName = (name: string): string => groupLabel(book, name, app.lang, word);
  const mark = (name: string): string => markOf(book, name, (x) => t(`time.mark.${x}` as Key));
  const groups = $derived.by((): { row: TimeCategoryInfo | null; types: TimeTypeInfo[] }[] => {
    const rows = book.categories.map((row) => ({ row, types: book.types.filter((x) => x.category === row.name) }));
    const rest = book.types.filter((x) => !book.categories.some((c) => c.name === x.category));
    return rest.length > 0 ? [...rows, { row: null, types: rest }] : rows;
  });
  const inWords = (x: TimeTypeInfo): string => [t(x.counts_as_work ? 'fx.work' : 'fx.no_work'), ...(x.reduces_target ? [t('fx.target')] : [])].join(', ');
  const labelOf = (kind: Kind, name: string): string => (kind === 'type' ? (typeLabel(book, name, app.lang) ?? name) : catName(name));

  const dayFormat = $derived(new Intl.DateTimeFormat(app.lang, { dateStyle: 'medium', timeZone: 'UTC' }));
  const day = (d: string | undefined): string => (d === undefined ? '?' : dayFormat.format(new Date(`${d}T00:00:00Z`)));

  const span = (x: { since?: string; until?: string }): string => t(x.since === x.until ? 'span.day' : 'span.days', { since: day(x.since), until: day(x.until) });

  /** What the engine said of a change, in words: how many entries, of when, and what becomes of them (`was`: the types before it). */
  function sentence(affected: TimeTypesAffected, was: TimeBook): string {
    if (affected.entries === 0) return t('ask.unread');
    const one = affected.entries === 1;
    const effects = effectsOf(affected, was)
      .map((x) => t(`${one ? 'one' : 'many'}.${x}`))
      .join(` ${t('ask.and')} `);
    const least = affected.incomplete === true;
    const key = one ? (least ? 'ask.one_least' : 'ask.one') : least ? 'ask.least' : 'ask.many';
    return t(key, { n: affected.entries, since: day(affected.since), span: span(affected), effects });
  }

  async function load(signal?: AbortSignal): Promise<void> {
    try {
      const answer = await app.timeTypes(signal);
      if (signal?.aborted) return;
      doc = answer;
      unread = false;
    } catch {
      if (!signal?.aborted) unread = true;
    }
  }

  $effect(() => {
    if (!dialog) return;
    if (app.timeTypesOpen && !dialog.open) {
      untrack(toList);
      late = null;
      dialog.showModal();
    }
    if (!app.timeTypesOpen && dialog.open) dialog.close();
  });
  // The list while the dialog is open: read again after a change of the file outside, and after a write (an undo too).
  $effect(() => {
    void app.timeTick;
    void app.writes;
    if (!app.timeTypesOpen) return;
    const abort = new AbortController();
    void untrack(() => load(abort.signal));
    return () => abort.abort();
  });

  function clear(): void {
    wrong = null;
    fault = null;
    used = null;
    asked = null;
    leaving = null;
  }
  function toList(): void {
    clear();
    form = null;
    before = null;
  }
  /** The focus on a control of the dialog, or on its first button of the list when that is not there any more. */
  async function focusOn(selector: string): Promise<void> {
    await tick();
    (dialog?.querySelector<HTMLElement>(selector) ?? dialog?.querySelector<HTMLElement>('[data-types-new="type"], [data-types-close]'))?.focus();
  }
  const rowOf = (kind: Kind, name: string): string => `[data-types-row="${kind} ${name}"] button`;

  function open(kind: Kind, name: string | null): void {
    clear();
    late = null;
    const found = name === null ? null : formOf(own, kind, name);
    if (name !== null && found === null) return;
    before = found;
    form = found === null ? emptyForm(kind) : { ...found };
    etag = doc?.etag ?? '';
    named = false;
    void focusOn('[data-types-field="label.de"]');
  }
  function back(): void {
    const at = before === null ? '[data-types-new]' : rowOf(before.kind, before.name);
    left += 1;
    toList();
    void focusOn(at);
  }

  function propose(): void {
    if (form !== null && before === null && !named) form.name = nameFrom((app.lang === 'de' ? form.de : form.en) || form.de || form.en);
  }

  /** The words of the page for a field the engine refused; its own stand below them. */
  function fieldWords(field: Field): string {
    if (field.startsWith('label')) return t('bad.label');
    return t(field === 'name' || field === 'category' || field === 'mark' ? `bad.${field}` : 'bad.other');
  }

  /** The engine refused: the list as it is now, what is entered stays, and the reason stands where it belongs. */
  async function refused(entry: ResultEntry, change: Change): Promise<void> {
    const error = entry.error;
    if (error?.code === 'conflict' || error?.code === 'not_found') {
      await load();
      etag = doc?.etag ?? '';
      if (form !== null && before !== null) {
        const now = formOf(own, form.kind, form.name);
        if (now !== null) form = rebase(before, now, form);
        before = now;
        fault = { text: t(now === null ? 'gone.form' : 'conflict') };
      } else fault = { text: t(error.code === 'conflict' ? 'conflict' : 'gone') };
      return;
    }
    const engine = error === undefined ? {} : { engine: error.message };
    const details = error?.details as { field?: string; entries?: number; since?: string; until?: string; types?: string[] } | undefined;
    const op = change.make('');
    if (op.op === 'time_type_remove' || op.op === 'time_category_remove') {
      const kind: Kind = op.op === 'time_type_remove' ? 'type' : 'category';
      const name = labelOf(kind, op.id);
      if (details?.entries !== undefined) {
        fault = { text: t('used.entries', { name, n: details.entries, span: span(details) }) };
        used = { kind, name: op.id };
        return;
      }
      if (details?.types !== undefined) {
        fault = { text: t('used.types', { name, types: details.types.map((x) => labelOf('type', x)).join(', ') }) };
        used = { kind, name: op.id };
        return;
      }
    }
    const field = form === null ? null : fieldOf({ ...(details ? { details } : {}) }, form.kind);
    if (field === null) {
      fault = { text: t('failed'), ...engine };
      return;
    }
    wrong = { field, text: fieldWords(field), ...engine };
  }

  /**
   * One change: tried first, asked about when entries count otherwise after it, then written. `said` is the answer the person
   * said yes to; the one that comes now must be the same, else it is asked again.
   */
  async function run(change: Change, said: string | null = null): Promise<void> {
    if (busy) return;
    clear();
    late = null;
    busy = true;
    const mine = left;
    // the types before the change: the list is read again as soon as it is written
    const was = book;
    try {
      const dry = await app.tryTimeTypes(change.make(change.version));
      // the person left the form or the dialog meanwhile: nothing is written any more
      if (left !== mine) return;
      if (dry === null || app.saving) {
        fault = { text: t('failed') };
        return;
      }
      if (!dry.ok) {
        await refused(dry, change);
        return;
      }
      if (mustAsk(dry.affected) && answerKey(dry.affected) !== said) {
        asked = { change, affected: dry.affected, text: `${said === null ? '' : `${t('ask.again')} `}${sentence(dry.affected, was)}` };
        void focusOn('[data-types-ask-no]');
        return;
      }
      const wrote = await app.changeTimeTypes(change.make(change.version));
      // without an answer the toast says what is known of it
      if (wrote === null) {
        await load();
        return;
      }
      if (!wrote.ok) {
        await refused(wrote, change);
        return;
      }
      // an entry written between the question and the saving: said, the change can be taken back
      if (mustAsk(wrote.affected) && answerKey(wrote.affected) !== answerKey(dry.affected)) late = sentence(wrote.affected, was);
      await load();
      if (left !== mine) return;
      toList();
      void focusOn(change.row);
    } finally {
      busy = false;
      // the fields waited for the answer: the one that had the focus lost it
      await tick();
      if (wrong !== null) focusFirstInvalid(dialog);
      else if (dialog?.open && document.activeElement === document.body) void focusOn('[data-types-save]');
    }
  }

  function save(): void {
    if (form === null || busy) return;
    const { kind, name } = form;
    if (before === null && taken(book, kind, name)) {
      clear();
      wrong = { field: 'name', text: t('bad.taken') };
      void tick().then(() => focusFirstInvalid(dialog));
      return;
    }
    const patch = patchOf(before, form);
    if (patch === null) {
      back();
      return;
    }
    void run({ make: (v) => setOp(kind, name, patch, v), version: etag, row: rowOf(kind, name) });
  }
  const hide = (kind: Kind, name: string, hidden: boolean): void => {
    void run({ make: (v) => setOp(kind, name, { hidden }, v), version: doc?.etag ?? '', row: rowOf(kind, name) });
  };
  function remove(): void {
    const at = before;
    if (at === null) return;
    void run({ make: (v) => removeOp(at.kind, at.name, v), version: etag, row: '[data-types-new]' });
  }
  /** Hiding what could not be removed, on the version there is now. */
  function hideUsed(): void {
    if (used !== null) hide(used.kind, used.name, true);
  }
  function answerNo(): void {
    const row = asked?.change.row;
    asked = null;
    void focusOn(form === null ? (row ?? '[data-types-new]') : '[data-types-save]');
  }

  const bad = (...fields: Field[]): 'true' | undefined => (wrong !== null && fields.includes(wrong.field) ? 'true' : undefined);
  const badId = (...fields: Field[]): string | undefined => (bad(...fields) ? 'types-bad' : undefined);
  const badText = (...fields: Field[]): string | null =>
    wrong !== null && fields.includes(wrong.field) ? [wrong.text, ...(wrong.engine === undefined ? [] : [t('engine', { message: wrong.engine })])].join(' ') : null;
</script>

{#snippet question()}
  {#if asked !== null}
    <div class="ask" role="group" aria-labelledby="types-ask" data-types-ask>
      <p id="types-ask">{asked.text}</p>
      <div class="buttons">
        <button type="button" onclick={() => asked && void run(asked.change, answerKey(asked.affected))} data-types-ask-go>{t('ask.go')}</button>
        <button type="button" class="primary" onclick={answerNo} aria-describedby="types-ask" data-types-ask-no>{t('ask.no')}</button>
      </div>
    </div>
  {/if}
{/snippet}

{#snippet said()}
  <!-- always in the page, so that a screen reader hears it fill -->
  <div class="fault" class:said={fault !== null} role="alert" data-types-fault={fault === null ? undefined : ''}>
    {#if fault !== null}
      <p>{fault.text}</p>
      {#if fault.engine !== undefined}<p class="muted">{t('engine', { message: fault.engine })}</p>{/if}
    {/if}
  </div>
  {#if used !== null}<button type="button" onclick={hideUsed} data-types-used-hide>{t('used.hide')}</button>{/if}
{/snippet}

{#snippet actions(kind: Kind, name: string, custom: boolean, hidden: boolean)}
  {#if !blocked}
    <span class="actions">
      {#if custom}
        <button type="button" onclick={() => open(kind, name)} aria-label={t('of', { what: t('edit'), name: labelOf(kind, name) })} data-types-edit>{t('edit')}</button>
      {/if}
      <button
        type="button"
        onclick={() => hide(kind, name, !hidden)}
        aria-disabled={busy ? 'true' : undefined}
        aria-label={t('of', { what: t(hidden ? 'show' : 'hide'), name: labelOf(kind, name) })}
        data-types-hide>{t(hidden ? 'show' : 'hide')}</button
      >
    </span>
  {/if}
{/snippet}

<dialog
  bind:this={dialog}
  aria-labelledby="time-types-title"
  use:closeOnBackdrop={{ closeable: () => !dirty() }}
  use:leaveGuard={{ dirty, ask: () => (leaving = 'out') }}
  onclose={() => {
    app.timeTypesOpen = false;
    left += 1;
    toList();
  }}
  data-time-types
>
  <h2 id="time-types-title">{t('dialog')}</h2>
  {#if leaving !== null}
    <LeaveAsk confirm={t('leave.confirm')} discard={t('leave.discard')} keep={t('leave.keep')} ondiscard={() => (leaving === 'list' ? back() : dialog?.close())} onkeep={() => (leaving = null)} />
  {/if}
  {#if form === null}
    <p class="muted">{t('intro')}</p>
    {#if app.timeTypesOpen}<TimeTypesNote {app} door={false} />{/if}
    {#if doc === null}
      <p class="muted" role="status">{t(unread ? 'unread' : 'loading')}</p>
      {#if unread}<button type="button" onclick={() => void load()}>{t('retry')}</button>{/if}
    {:else}
      {#if blocked}
        <p class="muted" data-types-blocked>{t('blocked')}</p>
      {:else}
        <div class="buttons top">
          <button type="button" class="primary" onclick={() => open('type', null)} data-types-new="type">{t('new_type')}</button>
          <button type="button" onclick={() => open('category', null)} data-types-new="category">{t('new_category')}</button>
        </div>
      {/if}
      {@render question()}
      {@render said()}
      {#each groups as group (group.row?.name ?? '')}
        {@const row = group.row}
        <section class={row === null ? 'tc-own' : categoryClass(row)} aria-labelledby="types-cat-{row?.name ?? ''}">
          <div class="row head" data-types-row={row === null ? undefined : `category ${row.name}`}>
            <span class="swatch" aria-hidden="true"></span>
            <span class="what">
              <h3 id="types-cat-{row?.name ?? ''}">{row === null ? word('other') : catName(row.name)}</h3>
              <span class="muted"
                >{#if row !== null}{row.custom === true ? t('counts_as', { what: t(`counts.${row.counts_as ?? 'none'}`) }) : t('builtin')}{row.hidden === true
                    ? `, ${t('hidden')}`
                    : ''}{/if}</span
              >
            </span>
            {#if row !== null}{@render actions('category', row.name, row.custom === true, row.hidden === true)}{/if}
          </div>
          {#if group.types.length === 0}
            <p class="muted none">{t('none_in')}</p>
          {:else}
            <ul>
              {#each group.types as info (info.name)}
                <li class="row {colourClass(book, info.name)}" class:off={info.hidden === true} data-types-row={`type ${info.name}`}>
                  <span class="markplace" aria-hidden="true">{#if mark(info.name) !== ''}<b class="mark">{mark(info.name)}</b>{/if}</span>
                  <span class="what">
                    <span class="name">{typeLabel(book, info.name, app.lang)}</span>
                    <span class="muted"
                      >{inWords(info)}{info.custom === true ? '' : `, ${t('builtin')}`}{info.hidden === true ? `, ${t('hidden')}` : ''}</span
                    >
                  </span>
                  {@render actions('type', info.name, info.custom === true, info.hidden === true)}
                </li>
              {/each}
            </ul>
          {/if}
        </section>
      {/each}
    {/if}
    <p class="late" role="status" data-types-late>{late === null ? '' : `${t('late')} ${late}`}</p>
    <div class="buttons end">
      <button type="button" onclick={() => dialog?.close()} data-types-close>{t('close')}</button>
    </div>
  {:else}
    {@const f = form}
    <form
      novalidate
      onsubmit={(e) => {
        e.preventDefault();
        save();
      }}
      data-types-form={f.kind}
    >
      <h3>
        {before === null ? t(`title.${f.kind}.new`) : t(`title.${f.kind}.edit`, { name: app.lang === 'de' ? before.de : before.en })}
      </h3>
      <!-- while the change is checked and while the question stands the fields wait: it is about what is entered now -->
      <fieldset class="plain" disabled={asked !== null || busy}>
        <label data-hint={t('hint.f.de')}>
          <span>{t('f.de')}</span>
          <input
            type="text"
            lang="de"
            spellcheck="true"
            bind:value={f.de}
            oninput={propose}
            maxlength="60"
            autocomplete="off"
            aria-required="true"
            aria-invalid={bad('label.de')}
            aria-describedby={badId('label.de')}
            data-types-field="label.de"
          />
          <FieldError id="types-bad" text={badText('label.de')} />
        </label>
        <label data-hint={t('hint.f.en')}>
          <span>{t('f.en')}</span>
          <input
            type="text"
            lang="en"
            spellcheck="true"
            bind:value={f.en}
            oninput={propose}
            maxlength="60"
            autocomplete="off"
            aria-required="true"
            aria-invalid={bad('label.en')}
            aria-describedby={badId('label.en')}
            data-types-field="label.en"
          />
          <FieldError id="types-bad" text={badText('label.en')} />
        </label>
        {#if before === null}
          <label data-hint={t('hint.f.name')}>
            <span>{t('f.name')}</span>
            <input
              type="text"
              class="code"
              bind:value={f.name}
              oninput={() => (named = f.name !== '')}
              maxlength="40"
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              aria-required="true"
              aria-invalid={bad('name')}
              aria-describedby={bad('name') ? 'types-bad types-name-hint' : 'types-name-hint'}
              data-types-field="name"
            />
            <FieldError id="types-bad" text={badText('name')} />
          </label>
          <p class="muted" id="types-name-hint">{t('f.name.hint')}</p>
        {:else}
          <p class="muted">{t('f.name')}: <code translate="no">{f.name}</code></p>
        {/if}
        {#if f.kind === 'type'}
          <label data-hint={t('hint.f.category')}>
            <span>{t('f.category')}</span>
            <select bind:value={f.category} aria-required="true" aria-invalid={bad('category')} aria-describedby={badId('category')} data-types-field="category">
              {#if f.category === ''}<option value="">{t('f.category.none')}</option>{/if}
              {#each book.categories.filter((c) => c.hidden !== true || c.name === f.category) as c (c.name)}<option value={c.name}>{catName(c.name)}</option>{/each}
            </select>
            <FieldError id="types-bad" text={badText('category')} />
          </label>
          <label data-hint={t('hint.f.mark')}>
            <span>{t('f.mark')}</span>
            <input
              type="text"
              class="short"
              bind:value={f.mark}
              maxlength="6"
              autocomplete="off"
              spellcheck="false"
              aria-invalid={bad('mark')}
              aria-describedby={badId('mark')}
              data-types-field="mark"
            />
            <FieldError id="types-bad" text={badText('mark')} />
          </label>
          <label data-hint={t('hint.f.work')}>
            <span>{t('f.work')}</span>
            <select bind:value={f.work} aria-invalid={bad('counts_as_work')} aria-describedby={badId('counts_as_work')} data-types-field="counts_as_work">
              <option value="">{t('f.work.as')}</option>
              <option value="yes">{t('f.work.yes')}</option>
              <option value="no">{t('f.work.no')}</option>
            </select>
            <FieldError id="types-bad" text={badText('counts_as_work')} />
          </label>
          <label class="check" data-hint={t('hint.f.target')}>
            <input type="checkbox" bind:checked={f.target} aria-invalid={bad('reduces_target')} aria-describedby={badId('reduces_target')} data-types-field="reduces_target" />
            <span>{t('f.target')}</span>
          </label>
          <FieldError id="types-bad" text={badText('reduces_target')} />
        {:else}
          <label data-hint={t('hint.f.counts')}>
            <span>{t('f.counts')}</span>
            <select bind:value={f.counts} aria-invalid={bad('counts_as')} aria-describedby={badId('counts_as')} data-types-field="counts_as">
              {#each COUNTS_AS as x (x)}<option value={x}>{t(`counts.${x}`)}</option>{/each}
            </select>
            <FieldError id="types-bad" text={badText('counts_as')} />
          </label>
          <fieldset class="places" aria-describedby={badId('colour')} data-types-field="colour">
            <legend>{t('f.colour')}</legend>
            {#each Array.from({ length: COLOUR_PLACES + 1 }, (_, i) => i) as n (n)}
              <label class="place {placeClass(n)}" data-hint={t('hint.f.colour')} data-types-colour={n}>
                <input type="radio" name="types-colour" value={n} bind:group={f.colour} />
                <!-- the check mark on a ground of its own: read in every colour and without any -->
                <span class="colour" aria-hidden="true">{#if f.colour === n}<b>✓</b>{/if}</span>
                <span>{n === 0 ? t('f.colour.none') : t('f.colour.n', { n })}</span>
              </label>
            {/each}
          </fieldset>
          <FieldError id="types-bad" text={badText('colour')} />
        {/if}
      </fieldset>
      {@render question()}
      {@render said()}
      <p class="muted" role="status">{busy ? t('busy') : ''}</p>
      <div class="buttons end">
        {#if before !== null}
          <button type="button" class="danger" onclick={remove} aria-disabled={busy || asked !== null ? 'true' : undefined} data-types-remove>{t('remove')}</button>
        {/if}
        <span class="grow"></span>
        <button type="button" onclick={() => (dirty() ? (leaving = 'list') : back())} data-types-back>{t('back')}</button>
        {#if asked === null}
          <button type="submit" class="primary" aria-disabled={busy ? 'true' : undefined} data-types-save>{t('save')}</button>
        {/if}
      </div>
    </form>
  {/if}
  <!-- The dialog is modal: what a write says, and its way back, stand inside it (App draws the toast otherwise). -->
  <Toast {app} />
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    inline-size: min(38rem, calc(100vw - 2rem));
    max-block-size: calc(100dvh - 2rem);
    overflow: auto;
    box-sizing: border-box;
    overflow-wrap: anywhere;
  }
  /* The toast has a place of its own at the end of the dialog, in view while the list is scrolled: fixed to the window it
     lay over Close on a phone. */
  dialog :global(.toast-place.right .toasts.toasts) {
    position: sticky;
    inset: auto auto 0 auto;
    max-width: none;
  }
  dialog :global(.toasts .toast) {
    margin-block-start: 0.5rem;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.4rem;
    font-size: 1.1rem;
  }
  h3 {
    margin: 0;
    font-size: 1rem;
    /* a name of the vault is shown as it is written */
    text-transform: none;
    letter-spacing: normal;
  }
  p {
    margin: 0;
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
  }
  section {
    margin-block-start: 0.75rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    padding-block: 0.3rem;
    border-block-end: 1px solid var(--border);
  }
  .what {
    flex: 1 1 auto;
    min-inline-size: 0;
    display: flex;
    flex-direction: column;
  }
  .head .what {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.6rem;
  }
  .off .name {
    font-style: italic;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 0.4rem;
  }
  .none {
    padding-block: 0.3rem;
  }
  .swatch,
  .colour {
    border: 1px solid var(--time-color, var(--muted));
    background: color-mix(in srgb, var(--time-color, var(--muted)) 55%, var(--surface));
  }
  .swatch {
    flex: none;
    inline-size: 1.1rem;
    block-size: 1.1rem;
  }
  .markplace {
    flex: none;
    inline-size: 2.4rem;
    text-align: center;
  }
  .mark {
    display: inline-block;
    min-inline-size: 1.1em;
    border: 1px solid currentcolor;
    border-radius: 3px;
    padding-inline: 0.15em;
    font-size: 0.8rem;
  }
  form {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    min-inline-size: 0;
  }
  .plain {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  label.check {
    flex-direction: row;
    align-items: center;
    gap: 0.5rem;
  }
  input[type='text'],
  select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    font: inherit;
    min-inline-size: 0;
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
  }
  .short {
    inline-size: 6rem;
  }
  .code,
  code {
    font-family: var(--mono, monospace);
  }
  .places {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(5rem, 1fr));
    gap: 0.4rem;
  }
  .places legend {
    padding: 0 0 0.2rem;
  }
  .place {
    position: relative;
    align-items: center;
    font-size: 0.8rem;
    padding: 0.25rem;
    border: 1px solid transparent;
    border-radius: var(--radius);
    cursor: pointer;
  }
  .place input {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }
  .place:has(input:checked) {
    border-color: var(--text);
  }
  .place:has(input:focus-visible) {
    outline: 2px solid var(--accent);
    outline-offset: 1px;
  }
  .colour {
    display: grid;
    place-items: center;
    inline-size: 100%;
    block-size: 1.8rem;
    border-radius: 3px;
  }
  .colour b {
    inline-size: 1.3rem;
    block-size: 1.3rem;
    line-height: 1.3rem;
    text-align: center;
    border-radius: 50%;
    background: var(--surface);
    color: var(--text);
  }
  .ask,
  .fault.said {
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--warn);
    border-radius: var(--radius);
    background: var(--surface-2);
  }
  .ask .buttons {
    margin-block-start: 0.5rem;
  }
  .late {
    font-size: 0.85rem;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }
  .top {
    margin-block: 0.5rem;
  }
  .end {
    margin-block-start: 0.5rem;
    justify-content: flex-end;
  }
  .grow {
    flex: 1;
  }
  button {
    /* a word on a button is never broken: the row gives way */
    overflow-wrap: normal;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font-size: 0.9rem;
    cursor: pointer;
  }
  button[aria-disabled='true'] {
    opacity: 0.6;
    cursor: default;
  }
  .primary {
    border-color: var(--accent);
  }
  .danger {
    color: var(--bad);
  }
  @media (max-width: 30rem) {
    dialog {
      inline-size: 100vw;
      max-inline-size: 100vw;
      block-size: 100dvh;
      max-block-size: 100dvh;
      margin: 0;
      border: 0;
      border-radius: 0;
      padding: 0.75rem;
    }
    button,
    select,
    input[type='text'],
    label.check,
    .place {
      min-block-size: 44px;
    }
    .actions {
      flex-direction: column;
    }
  }
</style>
