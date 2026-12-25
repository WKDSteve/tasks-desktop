<script lang="ts">
  // "With files of repositories", a part of the dialog "Hand to an agent": which of the files a task names go along
  // (none by itself), to which model on this machine, and what came back. The hub reads, checks and sends the files and
  // refuses every model that does not run here; the page only names them. The answer was made from text of others: it is
  // shown as plain text, never as HTML, and nothing takes it over into a task.
  import { onMount } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ApiError, type AgentCodeState, type AgentFile, type AgentFiles } from '../lib/api';
  import { translate, type Key } from '../lib/i18n';
  import { markHidden } from '../lib/text';

  let { app, id, onback }: { app: App; id: string; onback: () => void } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const WHYS = ['missing', 'outside', 'work', 'denied', 'untracked', 'large', 'binary', 'secret'] as const;
  /** How often the job is asked for. */
  const EVERY_MS = 1500;

  let found = $state<AgentFiles | null>(null);
  let error = $state('');
  let chosen = $state<string[]>([]);
  let model = $state('');
  let sending = $state(false);
  let job = $state<string | null>(null);
  let over = $state<Exclude<AgentCodeState, { status: 'running' }> | null>(null);
  let gone = false;
  let answer: HTMLElement | undefined = $state();

  const name = (f: AgentFile): string => `${f.repo}/${f.file}`;
  const free = $derived((found?.files ?? []).filter((f) => f.ok));
  const refused = $derived((found?.files ?? []).filter((f) => !f.ok));
  const picked = $derived(free.filter((f) => chosen.includes(name(f))));
  const size = $derived(kib(picked.reduce((sum, f) => sum + (f.bytes ?? 0), 0)));

  /** Never 0 for a file with something in it. */
  function kib(bytes: number): string {
    const n = bytes === 0 ? 0 : Math.max(0.1, bytes / 1024);
    return `${new Intl.NumberFormat(app.lang, { maximumFractionDigits: 1 }).format(n)} KiB`;
  }
  const words = (e: unknown): string => markHidden(e instanceof ApiError ? e.message : String(e));
  function why(f: AgentFile): string {
    const known = WHYS.find((w) => w === f.why);
    return t(known ? `agent.code.why.${known}` : 'agent.code.why.missing');
  }

  /** Ask for the files; what was chosen goes, since a file may be another one now. */
  async function load(): Promise<void> {
    chosen = [];
    try {
      const doc = await app.env.hub.agentFiles(id);
      if (gone) return;
      found = doc;
      if (!doc.models.some((m) => m.id === model)) model = doc.models[0]?.id ?? '';
    } catch (e) {
      if (!gone) error = words(e);
    }
  }

  async function send(): Promise<void> {
    if (sending || picked.length === 0 || model === '') return;
    sending = true;
    error = '';
    try {
      const files = picked.map((f) => ({ repo: f.repo, file: f.file, sha256: f.sha256 ?? '' }));
      const { job_id } = await app.env.hub.sendAgentCode(id, model, files);
      // Closed while it was on its way: nobody waits for the answer.
      if (gone) void drop(job_id);
      else {
        job = job_id;
        void watch(job_id);
      }
    } catch (e) {
      if (!gone) {
        error = words(e);
        await load();
      }
    } finally {
      sending = false;
    }
  }

  async function watch(of: string): Promise<void> {
    while (!gone && job === of) {
      try {
        const state = await app.env.hub.agentCodeResult(of);
        if (gone || job !== of) return;
        if (state.status !== 'running') {
          over = state;
          job = null;
          return;
        }
      } catch (e) {
        if (!gone && job === of) {
          error = words(e);
          job = null;
          void drop(of);
        }
        return;
      }
      await new Promise((done) => setTimeout(done, EVERY_MS));
    }
  }

  /** The job and the text in it go from ai-desktop; what does not work is said, the text would stay there. */
  async function drop(of: string): Promise<void> {
    try {
      await app.env.hub.dropAgentCode(of);
    } catch {
      app.say('error', 'agent.code.left', { job: of });
    }
  }

  function stop(): void {
    const of = job;
    job = null;
    if (of !== null) void drop(of);
  }

  onMount(() => {
    void load();
    return () => {
      gone = true;
      stop();
    };
  });
  $effect(() => {
    if (over) answer?.focus();
  });
</script>

{#if over}
  {#if over.status === 'done'}
    <h3 id="agent-code-answer">{t('agent.code.answer')}</h3>
    <p class="muted">{t('agent.code.answer_note')}</p>
    <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
    <pre bind:this={answer} tabindex="0" role="region" aria-labelledby="agent-code-answer" translate="yes">{markHidden(over.answer)}</pre>
    {#if over.cut}<p class="muted">{t('agent.code.cut')}</p>{/if}
  {:else}
    <p role="alert">{t('agent.code.failed', { why: markHidden(over.error) })}</p>
  {/if}
  {#if over.left}<p role="alert">{t('agent.code.left_note')}</p>{/if}
  <div class="actions"><button type="button" onclick={() => app.closeAgent()}>{t('answer.close')}</button></div>
{:else if job !== null}
  <p role="status">{t('agent.code.running')}</p>
  <div class="actions"><button type="button" onclick={stop}>{t('agent.code.stop')}</button></div>
{:else}
  <p class="muted">{t('agent.code.intro')}</p>
  {#if error}<p role="alert">{t('agent.code.not_sent', { why: error })}</p>{/if}
  {#if found === null}
    {#if !error}<p role="status">{t('agent.code.loading')}</p>{/if}
  {:else if found.files.length === 0}
    <p>{t('agent.code.none')}</p>
  {:else}
    {#if free.length > 0}
      <fieldset>
        <legend>{t('agent.code.files')}</legend>
        {#each free as f (name(f))}
          <label data-hint={t('hint.form.agent_code_file')}>
            <input type="checkbox" value={name(f)} bind:group={chosen} disabled={sending} />
            <span class="name" translate="no">{markHidden(name(f))}</span>
            <span class="muted">{kib(f.bytes ?? 0)}</span>
          </label>
        {/each}
      </fieldset>
    {/if}
    {#if refused.length > 0}
      <h3>{t('agent.code.refused')}</h3>
      <ul>
        {#each refused as f (name(f))}
          <li><span class="name" translate="no">{markHidden(name(f))}</span>: {why(f)}</li>
        {/each}
      </ul>
    {/if}
    {#if free.length > 0}
      {#if found.models.length > 0}
        <label class="model" data-hint={t('hint.form.agent_code_model')}>
          <span>{t('agent.code.model')}</span>
          <select bind:value={model} disabled={sending}>
            {#each found.models as m (m.id)}
              <option value={m.id}>{markHidden(m.name)}</option>
            {/each}
          </select>
        </label>
        <p class="sum" role="status">
          {picked.length === 0
            ? t('agent.code.sum_none')
            : t('agent.code.sum', { n: picked.length, size, model: markHidden(found.models.find((m) => m.id === model)?.name ?? model) })}
        </p>
      {:else}
        <p role="alert">{found.models_error ? markHidden(found.models_error) : t('agent.code.no_model')}</p>
      {/if}
    {/if}
  {/if}
  <div class="actions">
    <button type="button" onclick={onback}>{t('agent.code.back')}</button>
    <button type="button" class="primary" disabled={sending || picked.length === 0 || model === ''} onclick={send}>{t('agent.code.send')}</button>
  </div>
{/if}

<style>
  h3 {
    font-size: 1rem;
    margin: 0 0 0.3rem;
  }
  p {
    margin: 0 0 0.6rem;
  }
  .muted {
    color: var(--muted);
  }
  fieldset {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0 0 0.6rem;
    padding: 0.4rem 0.6rem;
    display: grid;
    gap: 0.25rem;
  }
  fieldset label {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 0.5rem;
    align-items: center;
  }
  .name {
    overflow-wrap: anywhere;
    font-family: var(--mono, monospace);
  }
  ul {
    margin: 0 0 0.6rem;
    padding-inline-start: 1.2rem;
  }
  .model {
    display: grid;
    gap: 0.2rem;
    margin: 0 0 0.6rem;
  }
  pre {
    background: var(--surface-2);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 0 0 0.6rem;
    padding: 0.5rem 0.6rem;
    max-height: 50vh;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.5rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.8rem;
    cursor: pointer;
  }
  .primary {
    border-color: var(--accent);
  }
  button:disabled {
    opacity: 0.6;
    cursor: default;
  }
</style>
