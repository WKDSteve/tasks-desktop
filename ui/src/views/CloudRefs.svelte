<script lang="ts">
  // The files in the folders of sync services a task names (`cloud_refs`), each with what it is on this device: here,
  // only online, not found, or of a service this device has no folder of (a state, never an error). "Show in its folder"
  // opens the file manager on the machine of the hub; nothing here opens or downloads a file. The web variant and a phone
  // show the names only: they know no folder of this machine. A chunk of its own, with its words.
  import type { App } from '../lib/app.svelte';
  import { fill, lastName, refParts, serviceName, WORDS, type CloudEntry } from '../lib/cloud';

  let { app, task }: { app: App; task: { id: string; etag?: string; cloud_refs?: readonly string[] } } = $props();
  const w = $derived(WORDS[app.lang]);

  let found = $state.raw<ReadonlyMap<string, CloudEntry> | null>(null);
  let failed = $state(false);
  const refs = $derived([...new Set(task.cloud_refs ?? [])]);
  const key = $derived(`${task.id}\n${refs.join('\n')}`);
  $effect(() => {
    void key;
    found = null;
    failed = false;
    if (!app.machineActions) return;
    let current = true;
    app.env.hub.cloudRefs(task.id).then(
      (list) => {
        if (current) found = new Map(list.map((entry) => [entry.name, entry]));
      },
      () => {
        if (current) failed = true;
      },
    );
    return () => {
      current = false;
    };
  });

  function stateText(entry: CloudEntry, service: string): string {
    if (entry.state === 'online_only') return w.online;
    if (entry.state === 'missing') return w.missing;
    if (entry.state === 'no_service') return fill(w.no_service, { service: serviceName(service) });
    return '';
  }

  async function show(reference: string): Promise<void> {
    try {
      await app.env.hub.openCloudRef(task.id, reference);
    } catch (error) {
      app.say('error', 'editor.failed', { message: error instanceof Error ? error.message : '' });
    }
  }
  const drop = (reference: string): void => void app.setCloudRefs(task.id, (all) => all.filter((r) => r !== reference));
</script>

<section aria-labelledby="cloud-refs-title" data-cloud-refs>
  <h4 id="cloud-refs-title">{w.list}</h4>
  <ul>
    {#each refs as reference (reference)}
      {@const { service, path } = refParts(reference)}
      {@const entry = found?.get(reference)}
      {@const state = entry ? stateText(entry, service) : ''}
      <li data-cloud-ref={reference}>
        <span class="service">{serviceName(service)}</span>
        <span class="path" translate="no">{path}</span>
        {#if state !== ''}<span class="state" data-cloud-state={entry?.state}>{state}</span>{/if}
        {#if entry && entry.state !== 'missing' && entry.state !== 'no_service'}
          <button type="button" data-cloud-show aria-label={fill(w.showOf, { name: lastName(path) })} onclick={() => void show(reference)}>{w.show}</button>
        {/if}
        {#if !app.readOnly}
          <button type="button" data-cloud-drop disabled={app.locked} aria-label={fill(w.dropOf, { name: lastName(path) })} onclick={() => drop(reference)}
            >{w.drop}</button
          >
        {/if}
      </li>
    {/each}
  </ul>
  {#if failed}<p class="state" role="status" data-cloud-failed>{w.unread}</p>{/if}
</section>

<style>
  h4 {
    margin: 0.75rem 0 0.25rem;
    font-size: 1rem;
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 0.25rem 0.5rem;
    padding: 0.2rem 0;
  }
  .service {
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0 0.4rem;
    font-size: 0.85rem;
  }
  .path {
    overflow-wrap: anywhere;
  }
  .state {
    color: var(--muted);
    font-size: 0.85rem;
  }
  button {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.15rem 0.5rem;
    min-height: 1.5rem;
    font-size: 0.85rem;
    cursor: pointer;
  }
</style>
