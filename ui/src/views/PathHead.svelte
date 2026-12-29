<script lang="ts">
  // The head of a learning path as a form (capability `path_set`): title, status, project, plan and stage (capability
  // `path_plan`), areas, tags (capability
  // `path_tags`), the day it is aimed at (capability `path_due`), links, icon and cover. Loaded only when the person opens it (PathsView). The form sends only what changed, on the version it was
  // filled from; the engine writes the frontmatter and judges every rule (a project that does not exist, an icon that
  // is none, a cover that is no picture of the path) and its reason is shown. The form says only a link that is no web
  // address.
  import { onMount, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import type { PathDocument } from '../lib/contract';
  import type { Op } from '../lib/api';
  import { headForm, headOp, PATH_STATUSES, type HeadForm } from '../lib/paths';
  import { listEditable } from '../lib/fields';
  import { markHidden } from '../lib/text';
  import { headWord, type HeadWord } from './pathHeadWords';

  let {
    app,
    doc,
    busy,
    send,
    onclose,
  }: {
    app: App;
    doc: PathDocument;
    busy: boolean;
    /** Sends the operation; resolves to whether the engine wrote it. */
    send: (op: Op) => Promise<boolean>;
    onclose: () => void;
  } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  const w = (key: HeadWord, params: Record<string, string | number> = {}) => headWord(app.lang, key, params);

  // The form starts from the head as the engine read it; it is not reset by a read of the path while it is open (the
  // person's typing stays), only by opening it again.
  const start = untrack(() => headForm(doc.path));
  let before = $state<HeadForm>(start);
  let form = $state<HeadForm>({ ...start });
  let badLink = $state(false as string | false);
  let blankTitle = $state(false);
  let unchanged = $state(false);
  const pathId = untrack(() => doc.path.id);
  // The version the form was filled from: a path changed meanwhile (a point ticked, another program) is refused as a
  // conflict instead of being overwritten with what the form still shows.
  let etag = $state(untrack(() => doc.path.etag));

  // The path is read again while the form is open (a point ticked, another program wrote the file, a write that was
  // refused as a conflict): the form moves to the version read, so the next Save is on it and not refused again. A field
  // the person has not touched takes the new value; a field they typed in stays as typed, and only such fields are sent.
  $effect(() => {
    const read = doc.path;
    if (read.etag === untrack(() => etag)) return;
    untrack(() => {
      const fresh = headForm(read);
      for (const key of Object.keys(fresh) as (keyof HeadForm)[]) {
        if (form[key] === before[key]) (form as Record<keyof HeadForm, string>)[key] = fresh[key];
      }
      before = fresh;
      etag = read.etag;
    });
  });

  onMount(() => document.getElementById('path-head-title')?.focus());

  // A list the form shows comma separated cannot keep an entry that holds a comma (or blanks around it, or repeats
  // another): such a field is shown but not editable, as in the detail of a task; it is changed in the file.
  const areasPlain = $derived(listEditable(doc.path.areas));
  const tagsPlain = $derived(listEditable(doc.path.tags));
  const linksPlain = $derived(listEditable(doc.path.links));

  // The projects the path may belong to: the open ones, and the one it names when that is not among them.
  const projects = $derived(
    (app.snapshot?.projects ?? []).filter((p) => p.status !== 'done').map((p) => ({ id: p.id, title: p.title })),
  );
  const projectChoices = $derived(
    before.project !== '' && !projects.some((p) => p.id === before.project)
      ? [{ id: before.project, title: before.project }, ...projects]
      : projects,
  );
  // The plans the path may be part of, in the same way (a finished plan it names stays offered).
  const plans = $derived((app.snapshot?.plans ?? []).map((p) => ({ id: p.id, title: p.title })));
  const planChoices = $derived(
    before.plan !== '' && !plans.some((p) => p.id === before.plan) ? [{ id: before.plan, title: before.plan }, ...plans] : plans,
  );
  // The stages to choose from: those of the plan, without a plan those of the project. The stage the file names stays
  // offered while the path stays where it was read.
  const stages = $derived.by((): string[] => {
    const host =
      form.plan !== ''
        ? app.snapshot?.plans?.find((p) => p.id === form.plan)
        : app.snapshot?.projects?.find((p) => p.id === form.project);
    const named = host?.phase_order ?? [];
    const moved = form.plan !== before.plan || (form.plan === '' && form.project !== before.project);
    return !moved && before.phase !== '' && !named.includes(before.phase) ? [before.phase, ...named] : named;
  });
  /** Another plan or project has other stages: one it does not name is not kept. */
  function moved(): void {
    if (!stages.includes(form.phase)) form.phase = '';
  }
  // The pictures of the path a cover may be (its own folder), and the one named when it is not among them.
  const pictures = $derived(
    (doc.path.assets ?? []).filter((f) => /^assets\/(?!badges\/)[^\s]+\.(png|jpe?g|webp|svg)$/i.test(f) && !f.includes('..')).sort(),
  );
  const coverChoices = $derived(before.cover !== '' && !pictures.includes(before.cover) ? [before.cover, ...pictures] : pictures);
  const fileName = (file: string): string => markHidden(file.startsWith('assets/') ? file.slice('assets/'.length) : file);

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (busy) {
      app.tell('error', 'write.busy');
      return;
    }
    const op = headOp(pathId, etag, before, form);
    unchanged = false;
    blankTitle = false;
    badLink = false;
    if (op === null) {
      unchanged = true;
      return;
    }
    if ('blankTitle' in op) {
      blankTitle = true;
      document.getElementById('path-head-title')?.focus();
      return;
    }
    if ('badLink' in op) {
      badLink = op.badLink;
      document.getElementById('path-head-links')?.focus();
      return;
    }
    if (await send(op)) onclose();
  }
</script>

<form class="head-form" data-hint={w('hint')} aria-label={t('paths.head.form')} data-head-form onsubmit={(e) => void save(e)}>
  <p class="hint">{w('hint')}</p>
  <span class="field" data-hint={w('hint.title')}>
    <label for="path-head-title">{w('title')}</label>
    <input
      spellcheck="true"
      id="path-head-title"
      type="text"
      aria-required="true"
      bind:value={form.title}
      aria-invalid={blankTitle ? 'true' : undefined}
      aria-describedby={blankTitle ? 'path-head-title-bad' : undefined}
    />
    {#if blankTitle}<span id="path-head-title-bad" class="missing" role="alert">{w('title_missing')}</span>{/if}
  </span>
  <span class="field" data-hint={w('hint.status')}>
    <label for="path-head-status">{w('status')}</label>
    <select id="path-head-status" bind:value={form.status}>
      {#each PATH_STATUSES as s (s)}<option value={s}>{t(`plan.status.${s}` as Key)}</option>{/each}
    </select>
  </span>
  <span class="field" data-hint={w('hint.project')}>
    <label for="path-head-project">{w('project')}</label>
    <select id="path-head-project" bind:value={form.project} onchange={moved}>
      <option value="">{w('no_project')}</option>
      {#each projectChoices as p (p.id)}<option value={p.id}>{markHidden(p.title)}</option>{/each}
    </select>
  </span>
  {#if app.can('path_plan')}
    <span class="field" data-hint={w('hint.plan')}>
      <label for="path-head-plan">{w('plan')}</label>
      <select id="path-head-plan" bind:value={form.plan} onchange={moved}>
        <option value="">{w('no_plan')}</option>
        {#each planChoices as p (p.id)}<option value={p.id}>{markHidden(p.title)}</option>{/each}
      </select>
    </span>
    <span class="field" data-hint={w('hint.phase')}>
      <label for="path-head-phase">{w('phase')}</label>
      <select id="path-head-phase" bind:value={form.phase} disabled={stages.length === 0}>
        <option value="">{w('no_phase')}</option>
        {#each stages as phase (phase)}<option value={phase}>{markHidden(phase)}</option>{/each}
      </select>
    </span>
  {/if}
  {#if app.can('path_due')}
    <span class="field" data-hint={w('hint.due')}>
      <label for="path-head-due">{w('due')}</label>
      <!-- a day typed in half is held back by the browser when the form is sent -->
      <input id="path-head-due" type="date" bind:value={form.due} />
    </span>
  {/if}
  <span class="field" data-hint={w('hint.areas')}>
    <label for="path-head-areas">{w('areas')} <small>({w('areas_hint')})</small></label>
    <input
      spellcheck="false"
      id="path-head-areas"
      type="text"
      bind:value={form.areas}
      disabled={!areasPlain}
      title={areasPlain ? undefined : t('field.list_plain')}
    />
  </span>
  {#if app.can('path_tags')}
    <span class="field" data-hint={w('hint.tags')}>
      <label for="path-head-tags">{w('tags')} <small>({w('tags_hint')})</small></label>
      <input
        spellcheck="false"
        id="path-head-tags"
        type="text"
        bind:value={form.tags}
        disabled={!tagsPlain}
        title={tagsPlain ? undefined : t('field.list_plain')}
      />
    </span>
  {/if}
  <span class="field" data-hint={w('hint.links')}>
    <label for="path-head-links">{w('links')} <small>({w('links_hint')})</small></label>
    <input
      spellcheck="false"
      id="path-head-links"
      type="text"
      placeholder="https://"
      bind:value={form.links}
      disabled={!linksPlain}
      title={linksPlain ? undefined : t('field.list_plain')}
      aria-invalid={badLink !== false ? 'true' : undefined}
      aria-describedby={badLink !== false ? 'path-head-links-bad' : undefined}
    />
    {#if badLink !== false}<span id="path-head-links-bad" class="missing" role="alert">{t('field.links_invalid', { link: badLink })}</span>{/if}
  </span>
  <span class="field" data-hint={w('hint.icon')}>
    <label for="path-head-icon">{w('icon')} <small>({w('icon_hint')})</small></label>
    <input spellcheck="false" id="path-head-icon" type="text" bind:value={form.icon} />
  </span>
  <span class="field" data-hint={w('hint.cover')}>
    <label for="path-head-cover">{w('cover')}</label>
    <select id="path-head-cover" bind:value={form.cover}>
      <option value="">{w('no_cover')}</option>
      {#each coverChoices as file (file)}<option value={file}>{fileName(file)}</option>{/each}
    </select>
    {#if pictures.length === 0}<span class="hint">{w('no_pictures')}</span>{/if}
  </span>
  {#if unchanged}<p class="hint" role="status" data-head-unchanged>{w('unchanged')}</p>{/if}
  <span class="buttons">
    <button type="submit" class="primary" aria-disabled={busy ? 'true' : undefined}>{w('save')}</button>
    <button type="button" onclick={onclose}>{w('cancel')}</button>
  </span>
</form>

<style>
  .head-form {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    max-width: 36rem;
  }
  .hint {
    margin: 0;
    color: var(--muted);
    font-size: 0.9em;
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    min-width: 0;
  }
  small {
    color: var(--muted);
  }
  input[type='text'],
  input[type='date'],
  select {
    font: inherit;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.4rem;
    min-height: 2rem;
  }
  .buttons {
    display: flex;
    gap: 0.3rem;
  }
  button {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    min-height: 2rem;
    cursor: pointer;
  }
  button[aria-disabled='true'] {
    cursor: default;
    opacity: 0.6;
  }
  button.primary {
    background: var(--accent);
    color: var(--accent-text);
    border-color: var(--accent);
  }
  .missing {
    color: var(--bad);
  }
  @media (pointer: coarse) {
    button,
    input[type='text'],
    input[type='date'],
    select {
      min-height: 2.75rem;
    }
  }
</style>
