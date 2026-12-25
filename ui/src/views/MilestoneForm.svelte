<script lang="ts">
  // The form of a milestone, new or changed: a title and an area are enough. Its members are chosen from the open tasks,
  // plans, projects, learning paths and meetings (`PickList`). The engine judges what may be a member and when a
  // milestone may be kept open; what it refuses is said at the field, and what was typed stays. A change is made on the
  // version that was read. Escape and a click beside the dialog do not throw a changed form away unasked.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import FieldError from 'appkit-ui/FieldError.svelte';
  import { focusFirstInvalid } from 'appkit-ui/formErrors';
  import { leaveGuard } from 'appkit-ui/leaveGuard';
  import LeaveAsk from 'appkit-ui/LeaveAsk.svelte';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { addDays } from '../lib/calendar';
  import { areaLabel } from '../lib/filter';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { FORM_STATES, memberOptions, milestoneDirty, milestoneOp, refusalOf, saidOf, type Candidate, type MilestoneForm, type MilestoneRefusal } from '../lib/milestoneForm';
  import { markHidden } from '../lib/text';
  import PickList from './PickList.svelte';

  let {
    app,
    draft,
    titles = new Map(),
    onclose,
    onsaved = () => undefined,
  }: {
    app: App;
    /** What the form starts from; null: it is closed. */
    draft: MilestoneForm | null;
    /** The titles of the members it has already. */
    titles?: ReadonlyMap<string, string>;
    onclose: () => void;
    /** It was written, with its id. */
    onsaved?: (id: string) => void;
  } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const uid = $props.id();

  let dialog: HTMLDialogElement | undefined = $state();
  let formEl: HTMLFormElement | undefined = $state();
  let form = $state<MilestoneForm | null>(null);
  let opened = $state.raw<MilestoneForm | null>(null);
  let leaving = $state(false);
  // a send that found something missing: the field says it
  let attempted = $state(false);
  let busy = $state(false);
  let refusal = $state.raw<MilestoneRefusal | null>(null);
  const isDirty = (): boolean => form !== null && opened !== null && milestoneDirty(form, opened);

  // the learning paths and meetings are read when the form opens; the rest is in the snapshot
  let more = $state.raw<Candidate[]>([]);
  $effect(() => {
    const box = dialog;
    if (!box) return;
    if (draft === null) {
      if (box.open) box.close();
      return;
    }
    if (box.open) return;
    const start = draft;
    untrack(() => {
      form = { ...start, includes: [...start.includes] };
      opened = { ...start, includes: [...start.includes] };
    });
    leaving = false;
    attempted = false;
    refusal = null;
    box.showModal();
  });
  $effect(() => {
    if (draft === null) return;
    const abort = new AbortController();
    untrack(() => {
      const found: Candidate[] = [];
      const take = (list: Candidate[]): void => {
        if (abort.signal.aborted) return;
        found.push(...list);
        more = [...found];
      };
      more = [];
      if (app.can('paths')) {
        void app.paths(abort.signal).then(
          (doc) => take(doc.items.map((p) => ({ id: p.id, title: p.title, kind: t('stats.ms.kind.path') }))),
          () => undefined,
        );
      }
      if (app.canMeetings) {
        void app.meetingsIn(addDays(app.today, -30), addDays(app.today, 365), abort.signal).then(
          (read) => take(read.items.map((m) => ({ id: m.id, title: `${m.title}${m.date ? ` (${app.showDate(m.date)})` : ''}`, kind: t('stats.ms.kind.meeting') }))),
          () => undefined,
        );
      }
    });
    return () => abort.abort();
  });

  const areas = $derived(
    [...app.allAreaNames]
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
  const candidates = $derived<Candidate[]>([
    ...(app.snapshot?.plans ?? []).filter((p) => p.status !== 'done').map((p) => ({ id: p.id, title: p.title, kind: t('stats.ms.kind.plan') })),
    ...app.projects.filter((p) => p.status !== 'done').map((p) => ({ id: p.id, title: p.title, kind: t('stats.ms.kind.project') })),
    ...more,
    ...app.tasks.map((x) => ({ id: x.id, title: x.title, kind: t('stats.ms.kind.task'), area: x.area })),
  ]);
  const options = $derived(form === null ? [] : memberOptions(candidates, form.area));
  const names = $derived(new Map([...titles, ...candidates.map((c) => [c.id, c.title] as const)]));
  const nameOf = (id: string): string => names.get(id) || id;

  const titleMissing = $derived(attempted && form !== null && form.title.trim() === '');
  const states = $derived(opened?.status === 'done' ? ([...FORM_STATES, 'done'] as const) : FORM_STATES);
  const stateWord = (s: MilestoneForm['status']): string => t(`stats.ms.state.${s === 'doing' ? 'open' : s === 'done' ? 'reached' : s}` as Key);

  function toggle(id: string): void {
    if (form === null) return;
    form.includes = form.includes.includes(id) ? form.includes.filter((x) => x !== id) : [...form.includes, id];
  }

  /** Take the member at `at` out; the focus goes to the next one, or to the choice. */
  async function drop(at: number): Promise<void> {
    if (form === null) return;
    form.includes = form.includes.filter((_, i) => i !== at);
    await tick();
    const left = formEl?.querySelectorAll<HTMLElement>('[data-member-drop]') ?? [];
    (left[Math.min(at, left.length - 1)] ?? formEl?.querySelector<HTMLElement>('input[role="combobox"]'))?.focus();
  }

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy || form === null || opened === null) return;
    if (form.title.trim() === '' || form.area === '') {
      attempted = true;
      await tick();
      focusFirstInvalid(formEl);
      return;
    }
    const op = milestoneOp($state.snapshot(form) as MilestoneForm, opened);
    if (op === null) {
      onclose();
      return;
    }
    busy = true;
    refusal = null;
    try {
      const made = form.id === undefined;
      const title = form.title.trim();
      const result = await app.write([op], {
        // what the engine says of the form stands in the form; a milestone changed meanwhile and the rest is the toast's
        onAnswer: (answer) => {
          const first = answer.results[0];
          if (first?.ok || first?.error?.code !== 'invalid_argument') return false;
          refusal = refusalOf(first);
          return true;
        },
        saidAs: () => (made ? 'stats.ms.made' : undefined),
        saidWith: { title },
      });
      const first = result?.results[0];
      if (first?.ok) {
        onclose();
        onsaved(first.id ?? form?.id ?? '');
      }
    } finally {
      busy = false;
    }
    if (refusal !== null) {
      await tick();
      if (!focusFirstInvalid(formEl)) formEl?.querySelector<HTMLElement>('[data-milestone-refused]')?.focus();
    }
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'milestone-form', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop={{ closeable: () => !isDirty() }}
  use:leaveGuard={{ dirty: isDirty, ask: () => (leaving = true) }}
  aria-labelledby="{uid}-title"
  onclose={() => {
    if (draft !== null) onclose();
  }}
  data-milestone-form
>
  {#if form !== null}
    <form onsubmit={submit} novalidate aria-busy={busy} bind:this={formEl}>
      <h2 id="{uid}-title">{t(form.id === undefined ? 'stats.ms.form.new' : 'stats.ms.form.edit')}</h2>
      {#if leaving}<LeaveAsk confirm={t('leave.confirm')} discard={t('leave.discard')} keep={t('leave.keep')} ondiscard={() => { leaving = false; dialog?.close(); }} onkeep={() => (leaving = false)} />{/if}
      <label data-hint={t('hint.form.milestone.title')}>
        <span>{t('capture.name')}</span>
        <!-- svelte-ignore a11y_autofocus -->
        <input
          type="text"
          spellcheck="true"
          maxlength="300"
          required
          autofocus
          bind:value={form.title}
          aria-invalid={titleMissing ? 'true' : undefined}
          aria-describedby={titleMissing ? `${uid}-title-error` : undefined}
          data-milestone-field="title"
        />
      </label>
      <FieldError id="{uid}-title-error" text={titleMissing ? t('form.title_required') : null} />
      {#if form.id === undefined}
        <label data-hint={t('hint.form.milestone.area')}>
          <span>{t('capture.area')}</span>
          <select bind:value={form.area} required data-milestone-field="area">
            {#each areas as a (a.value)}<option value={a.value}>{a.label}</option>{/each}
          </select>
        </label>
      {/if}
      <div class="pair">
        <label data-hint={t('hint.form.milestone.due')}>
          <span>{t('stats.ms.d.due')}</span>
          <input type="date" bind:value={form.due} data-milestone-field="due" />
        </label>
        <label data-hint={t('hint.form.milestone.status')}>
          <span>{t('stats.ms.d.state')}</span>
          <select
            bind:value={form.status}
            aria-invalid={refusal?.field === 'status' ? 'true' : undefined}
            aria-describedby={refusal?.field === 'status' ? `${uid}-refused` : undefined}
            data-milestone-field="status"
          >
            {#each states as s (s)}<option value={s}>{stateWord(s)}</option>{/each}
          </select>
        </label>
      </div>
      <fieldset>
        <legend>{t('stats.ms.d.close')}</legend>
        {#each ['auto', 'manual'] as const as how (how)}
          <label class="check" data-hint={t(`hint.form.milestone.close.${how}`)}>
            <input type="radio" name="{uid}-close" value={how} bind:group={form.close} data-milestone-close-by={how} />
            <span>{t(`stats.ms.close.${how}`)}</span>
          </label>
        {/each}
      </fieldset>
      <label data-hint={t('hint.form.milestone.summary')}>
        <span>{t('stats.ms.form.summary')}</span>
        <input type="text" spellcheck="true" maxlength="300" bind:value={form.summary} data-milestone-field="summary" />
      </label>

      <div
        class="members"
        role="group"
        aria-labelledby="{uid}-members"
        aria-describedby={refusal?.field === 'includes' ? `${uid}-refused` : undefined}
      >
        <h3 id="{uid}-members">{t('stats.ms.form.members', { n: form.includes.length })}</h3>
        {#if form.includes.length > 0}
          <ul data-milestone-members>
            <!-- by place: a file written by hand may name a member twice -->
            {#each form.includes as id, at (at)}
              {@const wrong = refusal?.ids.includes(id) === true}
              <li class:wrong data-member={id}>
                <span class="who">{#if wrong}<span aria-hidden="true">⚠ </span>{/if}{markHidden(nameOf(id))} <small>{markHidden(id)}</small></span>
                <button type="button" data-member-drop aria-label={t('stats.ms.form.drop', { title: nameOf(id) })} onclick={() => void drop(at)}><span aria-hidden="true">×</span></button>
              </li>
            {/each}
          </ul>
        {/if}
        <PickList
          {options}
          selected={form.includes}
          multiple
          name="milestone-members"
          hint={t('hint.form.milestone.members')}
          searchLabel={t('stats.ms.form.search')}
          emptyLabel={t('pick.empty')}
          onpick={toggle}
          onescape={() => {
            if (isDirty()) leaving = true;
            else dialog?.close();
          }}
        />
      </div>

      {#if refusal !== null}
        <p id="{uid}-refused" class="refused" role="alert" tabindex="-1" data-milestone-refused>
          <span aria-hidden="true">⚠</span>
          {t('stats.ms.form.refused', { message: markHidden(saidOf(refusal, form.id, opened?.title ?? '')) })}{#if refusal.ids.length > 0 && refusal.field === 'status'}: {refusal.ids.map((id) => markHidden(nameOf(id))).join(', ')}{/if}
        </p>
      {/if}
      <div class="buttons">
        <button type="submit" class="primary" disabled={busy || app.saving} data-milestone-save>{t(form.id === undefined ? 'stats.ms.form.create' : 'stats.ms.form.save')}</button>
        <button type="button" onclick={() => (isDirty() ? (leaving = true) : dialog?.close())}>{t('dialog.cancel')}</button>
      </div>
    </form>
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
    max-height: calc(100vh - 2rem);
    overflow: auto;
    box-sizing: border-box;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.75rem;
    font-size: 1.1rem;
  }
  h3 {
    margin: 0 0 0.3rem;
    font-size: 1rem;
    font-weight: 400;
  }
  label {
    display: grid;
    gap: 0.2rem;
    margin-block-end: 0.7rem;
    min-width: 0;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 12rem), 1fr));
    column-gap: 0.7rem;
  }
  fieldset {
    margin: 0 0 0.7rem;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  legend {
    padding: 0;
    margin-block-end: 0.2rem;
  }
  label.check {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    margin-block-end: 0.2rem;
  }
  input[type='text'],
  input[type='date'],
  select {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    min-width: 0;
    box-sizing: border-box;
  }
  [aria-invalid='true'] {
    border-color: var(--bad);
  }
  .members ul {
    list-style: none;
    margin: 0 0 0.5rem;
    padding: 0;
    display: grid;
    gap: 0.25rem;
  }
  .members li {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    padding: 0.2rem 0.5rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .members li.wrong {
    border-color: var(--bad);
  }
  .who {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .who small {
    color: var(--muted);
  }
  .refused {
    margin: 0.6rem 0 0;
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--bad);
    border-radius: var(--radius);
    overflow-wrap: anywhere;
  }
  .buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-block-start: 0.75rem;
  }
  .buttons button,
  .members li button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
    font: inherit;
    cursor: pointer;
  }
  .members li button {
    padding: 0 0.4rem;
  }
  .buttons .primary {
    border-color: var(--accent);
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
