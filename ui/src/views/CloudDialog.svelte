<script lang="ts">
  // "Attach": a file or folder out of the folder a sync service keeps on this PC. The person chooses a service, walks
  // through its folders and takes the entry as a reference (the task names it, it stays where it is) or, a file up to the
  // limit, as a copy that goes the way of every upload. A file whose content is only online is never copied: that would
  // download it. Below: the folders of this PC, each found by the hub or chosen in the folder dialog of the system.
  // A chunk of its own, with its words.
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import { tick, untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { kindOfFile } from '../lib/capture';
  import {
    below,
    copies,
    fill,
    lastName,
    serviceName,
    SERVICES,
    sizeText,
    typeOf,
    WORDS,
    type Cloud,
    type CloudChange,
    type CloudEntry,
  } from '../lib/cloud';
  import { floating } from '../lib/floating';
  import { translate } from '../lib/i18n';

  let { app, id, onclose }: { app: App; id: string; onclose: () => void } = $props();
  const w = $derived(WORDS[app.lang]);

  let dialog: HTMLDialogElement | undefined = $state();
  let cloud = $state.raw<Cloud | null>(null);
  let service = $state('');
  let path = $state('');
  let listed = $state.raw<{ entries: CloudEntry[]; more: boolean } | null>(null);
  let chosen = $state.raw<CloudEntry | null>(null);
  let problem = $state<string | null>(null);
  let working = $state(false);
  let picked = $state('onedrive');
  let where: HTMLElement | undefined = $state();

  const root = $derived(cloud?.roots.find((r) => r.service === service));
  const names = $derived(path === '' ? [] : path.split('/'));
  const max = $derived(cloud?.copy_max_mb ?? 0);
  const copyable = $derived(chosen !== null && copies(chosen, max));
  /** What is attached as a reference: the entry chosen, else the folder shown (never the whole folder of the service). */
  const target = $derived(chosen ? below(path, chosen.name) : path);

  $effect(() => {
    dialog?.showModal();
    untrack(() => void start());
  });

  const text = (error: unknown): string => (error instanceof Error && error.message !== '' ? error.message : w.failed);

  async function start(): Promise<void> {
    try {
      show(await app.env.hub.cloud());
    } catch (error) {
      problem = text(error);
    }
  }
  /** What the hub says of the folders; the one that is open stays while it is there. */
  function show(now: Cloud): void {
    const before = cloud?.roots.find((r) => r.service === service);
    cloud = now;
    const same = now.roots.find((r) => r.service === service);
    if (same && same.path === before?.path) return;
    void go((same ?? now.roots.find((r) => r.there) ?? now.roots[0])?.service ?? '', '');
  }

  // Only the newest question counts: a slow folder must not replace the one opened after it.
  let asked = 0;
  async function go(to: string, folder: string, focus = false): Promise<void> {
    const mine = ++asked;
    service = to;
    path = folder;
    chosen = null;
    listed = null;
    problem = null;
    if (to === '') return;
    // The button that was pressed goes with the old list: the keyboard goes on at the path.
    if (focus) void tick().then(() => where?.focus());
    try {
      const answer = await app.env.hub.cloudList(to, folder);
      if (mine === asked) listed = answer;
    } catch (error) {
      if (mine === asked) problem = root && !root.there ? w.gone : text(error);
    }
  }

  /** Closed, not just taken away: only a dialog that closes gives the focus back, and only to a button that is enabled. */
  async function finish(): Promise<void> {
    await tick();
    dialog?.close();
  }
  async function attachRef(): Promise<void> {
    const reference = `${service}:${target}`;
    working = true;
    const done = await app.setCloudRefs(id, (all) => (all.includes(reference) ? null : [...all, reference]));
    working = false;
    if (done === 'same') problem = w.twice;
    else if (done === 'written') await finish();
  }
  async function attachCopy(): Promise<void> {
    if (!chosen) return;
    const { name } = chosen;
    working = true;
    try {
      const blob = await app.env.hub.cloudCopy(`${service}:${target}`);
      const file = new File([blob], name, { type: typeOf(name) });
      if (await app.attachFile(id, file, kindOfFile(file))) await finish();
    } catch (error) {
      problem = fill(w.copied, { why: text(error) });
    } finally {
      working = false;
    }
  }
  async function change(what: CloudChange): Promise<void> {
    working = true;
    problem = null;
    try {
      show(await app.env.hub.setCloud(what));
    } catch (error) {
      problem = text(error);
    } finally {
      working = false;
    }
  }
  function limit(input: HTMLInputElement): void {
    const mb = Number(input.value);
    if (Number.isInteger(mb) && mb >= 1 && mb <= 200) void change({ copy_max_mb: mb });
    else {
      problem = w.limitBad;
      input.value = String(max);
    }
  }
</script>

<dialog
  bind:this={dialog}
  use:floating={{ kind: 'cloud', moveLabel: translate(app.lang, 'float.move'), moveHint: translate(app.lang, 'hint.float.move') }}
  use:closeOnBackdrop
  aria-labelledby="cloud-title"
  data-cloud-dialog
  {onclose}
>
  <h2 id="cloud-title">{w.title}</h2>
  <p class="muted">{w.intro}</p>
  {#if cloud !== null && cloud.roots.length === 0}
    <p data-cloud-none>{w.none}</p>
  {:else if cloud !== null}
    <div class="row" role="group" aria-label={w.services}>
      {#each cloud.roots as r (r.service)}
        <button type="button" data-cloud-service={r.service} aria-pressed={r.service === service} onclick={() => void go(r.service, '')}
          >{serviceName(r.service)}</button
        >
      {/each}
    </div>
    <nav aria-label={w.here}>
      <ol class="row">
        <li>
          {#if names.length === 0}<span class="at" tabindex="-1" bind:this={where} aria-current="location">{serviceName(service)}</span>
          {:else}<button type="button" class="link" data-cloud-up="" onclick={() => void go(service, '', true)}>{serviceName(service)}</button>{/if}
        </li>
        {#each names as name, i (i)}
          <li translate="no">
            <span class="muted" aria-hidden="true">/</span>
            {#if i === names.length - 1}<span class="at" tabindex="-1" bind:this={where} aria-current="location">{name}</span>
            {:else}<button
                type="button"
                class="link"
                data-cloud-up={names.slice(0, i + 1).join('/')}
                onclick={() => void go(service, names.slice(0, i + 1).join('/'), true)}>{name}</button
              >{/if}
          </li>
        {/each}
      </ol>
    </nav>
    <div class="entries" aria-busy={listed === null && problem === null}>
      {#if listed === null}
        {#if problem === null}<p class="muted" role="status">{w.loading}</p>{/if}
      {:else if listed.entries.length === 0}
        <p class="muted">{w.empty}</p>
      {:else}
        <ul>
          {#each listed.entries as entry (entry.name)}
            <li>
              <button
                type="button"
                class="entry"
                data-cloud-entry={entry.name}
                aria-pressed={entry.state === 'folder' ? undefined : chosen === entry}
                onclick={() => (entry.state === 'folder' ? void go(service, below(path, entry.name), true) : (chosen = entry))}
              >
                <span class="name" translate="no">{entry.name}{entry.state === 'folder' ? '/' : ''}</span>
                <span class="muted"
                  >{entry.state === 'folder' ? w.folder : sizeText(app.lang, entry.size ?? 0)}{entry.state === 'online_only' ? `, ${w.online}` : ''}</span
                >
              </button>
            </li>
          {/each}
        </ul>
        {#if listed.more}<p class="muted">{w.more}</p>{/if}
      {/if}
    </div>
    {#if chosen}<p class="chosen" role="status">{fill(w.chosen, { name: chosen.name })}</p>{/if}
    {#if chosen && !copyable}<p class="muted" id="cloud-nocopy">{chosen.state === 'online_only' ? w.copyOnline : fill(w.copyBig, { max })}</p>{/if}
  {/if}
  {#if problem !== null}<p class="warn" role="alert" data-cloud-problem>{problem}</p>{/if}
  <div class="row actions">
    <!-- The way that suits the entry is the one marked: a copy of a small file, else the reference. -->
    <button
      type="button"
      class:primary={!copyable}
      data-cloud-link
      data-hint={w.linkHint}
      disabled={working || app.locked || target === ''}
      onclick={() => void attachRef()}>{chosen === null ? w.linkHere : w.link}</button
    >
    <button
      type="button"
      class:primary={copyable}
      data-cloud-copy
      disabled={working || app.uploading !== null || !copyable}
      aria-describedby={chosen && !copyable ? 'cloud-nocopy' : undefined}
      onclick={() => void attachCopy()}>{w.copy}</button
    >
    <button type="button" data-cloud-close onclick={() => dialog?.close()}>{w.close}</button>
  </div>
  {#if cloud !== null}
    <details open={cloud.roots.length === 0}>
      <summary>{w.settings}</summary>
      <ul>
        {#each cloud.roots as r (r.service)}
          <li class="row" data-cloud-root={r.service}>
            <span>{serviceName(r.service)}</span>
            <code translate="no">{r.path}</code>
            <span class="muted">{r.own ? w.own : w.found}{r.there ? '' : `, ${w.gone}`}</span>
            {#if r.own}<button
                type="button"
                data-cloud-remove
                disabled={working}
                aria-label={fill(w.remove, { name: serviceName(r.service) })}
                onclick={() => void change({ remove: r.service })}>×</button
              >{/if}
          </li>
        {/each}
      </ul>
      <div class="row">
        <label
          >{w.chooseFor}
          <select bind:value={picked} data-hint={w.chooseHint} data-cloud-pick-service>
            {#each SERVICES as [value, label] (value)}<option {value}>{label}</option>{/each}
          </select></label
        >
        <button type="button" data-cloud-pick disabled={working} onclick={() => void change({ pick: picked })}>{w.choose}</button>
        <label
          >{w.limit}
          <input data-hint={w.limitHint} type="number" min="1" max="200" step="1" value={max} data-cloud-limit disabled={working} onchange={(e) => limit(e.currentTarget)} /></label
        >
      </div>
    </details>
  {/if}
</dialog>

<style>
  dialog {
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.25rem;
    width: min(40rem, calc(100vw - 2rem));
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
  .warn {
    color: var(--warn);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  ul,
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  nav {
    margin: 0.6rem 0 0.3rem;
  }
  .at {
    font-weight: 600;
  }
  .entries {
    height: 16rem;
    max-height: 40vh;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem;
  }
  .entry {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    width: 100%;
    text-align: left;
    background: none;
    border-color: transparent;
  }
  .name,
  code,
  .chosen {
    overflow-wrap: anywhere;
  }
  button,
  select,
  input {
    font: inherit;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.3rem 0.7rem;
  }
  button {
    cursor: pointer;
  }
  .link {
    background: none;
    border-color: transparent;
    padding: 0.2rem 0.3rem;
    text-decoration: underline;
  }
  [aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--surface-2);
    font-weight: 600;
  }
  .primary {
    border-color: var(--accent);
  }
  .actions {
    justify-content: end;
    margin: 0.75rem 0;
  }
  input[type='number'] {
    width: 5rem;
  }
</style>
