<script lang="ts">
  // The machines of the pool: the panel every app of the family shares (`appkit-ui/PoolPanel.svelte`: awake or not, free
  // places, what runs), and at each machine the tasks worked on there, taken from the claims (`lib/machineTasks.ts`). A
  // claim that names a computer no machine goes by stands below, never at a guess. Nothing here wakes a machine or
  // starts a run. The web variant has no hub and says so.
  import PoolPanel from 'appkit-ui/PoolPanel.svelte';
  import { coreTexts, lookup } from 'appkit-ui/i18n';
  import { poolFrom, poolTexts, type PoolMachine, type PoolText } from 'appkit-ui/pool';
  import type { App } from '../lib/app.svelte';
  import type { TaskEntry } from '../lib/contract';
  import { translate, type Key } from '../lib/i18n';
  import { tasksByMachine } from '../lib/machineTasks';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  // The words of the panel come with this view, not with the page that starts.
  const words = $derived({ ...coreTexts[app.lang], ...poolTexts[app.lang] });
  const panelText: PoolText = (key, params) => lookup(words, key, params);

  let machines = $state.raw<readonly PoolMachine[]>([]);
  // The name of the hub's computer: a claim made here gives it, the pool calls the machine as its owner likes.
  let ownHost = $state('');
  $effect(() => {
    if (!app.machineActions) return;
    // Without the name the machine is found by its id or label, like any other.
    void app.poolHost().then(
      (host) => (ownHost = host),
      () => undefined,
    );
  });

  async function load(refresh: boolean): Promise<unknown> {
    const doc = await app.poolMachines(refresh);
    machines = poolFrom(doc)?.machines ?? machines;
    return doc;
  }

  const held = $derived(tasksByMachine(machines, app.tasks, ownHost));
</script>

{#snippet list(tasks: readonly TaskEntry[])}
  <ul>
    {#each tasks as task (task.id)}
      <li>
        <button type="button" class="link" data-task={task.id} onclick={() => app.peek(task.id)}>{markHidden(task.title)}</button>
        {#if task.claim}<span class="by">{t('machines.held', { by: markHidden(task.claim.by) })}</span>{/if}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet extra(machine: PoolMachine)}
  {@const tasks = held.byMachine.get(machine.id) ?? []}
  {#if tasks.length > 0}
    <div class="tasks" data-machine-tasks={machine.id}>
      <h4>{t('machines.tasks')}</h4>
      {@render list(tasks)}
    </div>
  {/if}
{/snippet}

<div class="machines">
  {#if !app.machineActions}
    <p class="note" data-machines-web>{t('machines.web')}</p>
  {:else}
    <PoolPanel {load} t={panelText} lang={app.lang} {extra} />
    {#if held.others.length > 0}
      <section aria-labelledby="machines-others" data-machines-others>
        <h2 id="machines-others">{t('machines.others')}</h2>
        <p class="note">{t('machines.others_note')}</p>
        {#each held.others as other (other.name.toLowerCase())}
          <h3>{other.name === '' ? t('machines.unnamed') : markHidden(other.name)}</h3>
          {@render list(other.tasks)}
        {/each}
      </section>
    {/if}
  {/if}
</div>

<style>
  .machines {
    display: grid;
    gap: 1.5rem;
  }
  h2,
  h3,
  h4,
  p {
    margin: 0;
  }
  h3,
  h4 {
    margin-block-start: 0.6rem;
    font-size: 0.9rem;
  }
  h4 {
    color: var(--muted);
    font-weight: normal;
  }
  ul {
    margin: 0.2rem 0 0;
    padding: 0;
    list-style: none;
  }
  li {
    overflow-wrap: anywhere;
  }
  .link {
    min-block-size: 24px;
    padding: 0;
    background: none;
    border: 0;
    color: var(--accent);
    font: inherit;
    text-align: start;
    cursor: pointer;
  }
  .link:hover {
    text-decoration: underline;
  }
  @media (pointer: coarse) {
    .link {
      min-block-size: 44px;
    }
  }
  .by,
  .note {
    color: var(--muted);
    font-size: 0.85rem;
  }
</style>
