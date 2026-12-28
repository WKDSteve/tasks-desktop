<script lang="ts">
  // The machines side by side: what each finished today, in 7 and 30 days, what is claimed on it now, and on a click its
  // days, areas and finished tasks. The engine counts (`tasks.machines`); this page only lays it out. The names of the
  // machines stay on the PC: the hub answers this question to no phone.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import type { Finished, Machines } from '../lib/contract';
  import { countsTwice, machineCards, machinesWindow, type MachineCard } from '../lib/machinesView';
  import { machinesText, type MachinesKey } from '../lib/machinesTexts';
  import { claimUntil } from '../lib/claims';
  import { forgetMachineNames } from '../lib/machineNames';
  import { LABEL_MAX } from '../lib/machineLabels';
  import { markHidden } from '../lib/text';
  import TestingMachine from './TestingMachine.svelte';

  let { app }: { app: App } = $props();
  const t = (key: MachinesKey, params: Record<string, string | number> = {}) => machinesText(app.lang, key, params);

  /** The most finished tasks the details list at once. */
  const LISTED = 100;

  // The choice above the finished tasks learns of a new machine from here.
  untrack(() => forgetMachineNames(app));

  let doc = $state<Machines | null>(null);
  let problem = $state(false);
  let asked = 0;

  function read(): void {
    const mine = ++asked;
    app
      .machines(machinesWindow(app.today))
      .then((answer) => {
        if (mine !== asked) return;
        doc = answer;
        problem = false;
      })
      .catch(() => {
        if (mine === asked) problem = true;
      });
  }
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    void app.today;
    untrack(read);
  });

  const cards = $derived(doc === null ? [] : machineCards(doc, app.today));
  const twice = $derived(doc !== null && countsTwice(doc));
  let open = $state<string | null>(null);
  const shown = $derived(cards.find((c) => c.key === open) ?? null);
  const nameOf = (card: MachineCard) => (card.name === null ? t('machines.unknown') : app.machineLabel(card.name));

  // The finished tasks of the card that is open, asked again when the figures were.
  let list = $state<{ key: string; doc: Finished } | null>(null);
  let listAsked = 0;
  // the card whose tasks could not be read, and the count that asks for them again
  let listFailed = $state<string | null>(null);
  let listRetries = $state(0);
  const tasks = $derived(list !== null && list.key === open ? list.doc : null);
  $effect(() => {
    const key = shown?.key;
    void doc;
    void listRetries;
    if (key === undefined) return;
    const mine = ++listAsked;
    untrack(() => {
      listFailed = null;
      app
        .finished({ ...machinesWindow(app.today), machine: [key], limit: LISTED })
        .then((answer) => {
          if (mine === listAsked) list = { key, doc: answer };
        })
        .catch(() => {
          if (mine !== listAsked) return;
          list = null;
          listFailed = key;
        });
    });
  });

  const most = $derived(shown === null ? 0 : Math.max(1, ...shown.days.map((d) => d.count)));
  const day = (value: string) =>
    new Intl.DateTimeFormat(app.lang, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
</script>

<section class="machines" aria-labelledby="machines-title">
  <h2 id="machines-title">{t('machines.title')}</h2>
  <p class="muted">{t('machines.intro')}</p>
  {#if problem}
    <p role="alert">{t('machines.failed')} <button type="button" onclick={read}>{t('machines.again')}</button></p>
  {:else if doc === null}
    <p role="status">{t('machines.reading')}</p>
  {:else if cards.length === 0}
    <p>{t('machines.none')}</p>
  {:else}
    <p class="muted">{t('machines.total', { total: doc.total })} {twice ? t('machines.twice') : ''}</p>
    <ul class="cards">
      {#each cards as card (card.key)}
        <li class="card" data-machine={card.key}>
          <h3>
            {markHidden(nameOf(card))}
            {#if card.name !== null && nameOf(card) !== card.name}<span class="muted">{markHidden(card.name)}</span>{/if}
            {#if card.here}<span class="muted">({t('machines.here')})</span>{/if}
          </h3>
          {#if card.claims.length === 0}
            {#if card.name !== null}<p class="free">{t('machines.free')}</p>{/if}
          {:else}
            <ul class="claims">
              {#each card.claims as claim (claim.id)}
                <li>
                  <button type="button" class="link" onclick={() => app.select(claim.id)}>{markHidden(claim.title ?? claim.id)}</button>
                  <span class="muted">{t('machines.since', { by: markHidden(claim.by), since: claimUntil(claim.since, app.lang) })}</span>
                </li>
              {/each}
            </ul>
          {/if}
          <dl>
            <div><dt>{t('machines.today')}</dt><dd>{card.today}</dd></div>
            <div><dt>{t('machines.week')}</dt><dd>{card.week}</dd></div>
            <div><dt>{t('machines.month')}</dt><dd>{card.month}</dd></div>
          </dl>
          <p class="last">
            <span class="muted">{t('machines.last')}:</span>
            {#if card.last}
              <button type="button" class="link" onclick={() => void app.openFinishedTask(card.last?.id ?? '')}>{markHidden(card.last.title ?? card.last.id)}</button>
              <span class="muted">{day(card.last.done)}</span>
            {:else}
              {t('machines.never')}
            {/if}
          </p>
          <button
            type="button"
            aria-expanded={open === card.key}
            aria-controls="machines-details"
            onclick={() => (open = open === card.key ? null : card.key)}>{open === card.key ? t('machines.close') : t('machines.details')}</button
          >
        </li>
      {/each}
    </ul>
    <div id="machines-details">
      {#if shown}
        <h3>{markHidden(nameOf(shown))}</h3>
        {#if shown.name !== null}
          {@const real = shown.name}
          <p class="rename">
            <label data-hint={t('machines.label_popup')}>
              <span>{t('machines.label')}</span>
              <input
                type="text"
                spellcheck="false"
                maxlength={LABEL_MAX}
                autocomplete="off"
                placeholder={real}
                value={app.machineLabels.get(real.toLowerCase()) ?? ''}
                onchange={(e) => app.setMachineLabel(real, e.currentTarget.value)}
                data-machine-label
              />
            </label>
            <span class="muted">{t('machines.label_hint', { name: markHidden(real) })}</span>
          </p>
          {#if !__WEB_PAGE__ && app.machineActions}
            <!-- what the button said belongs to the machine it was pressed at -->
            {#key shown.key}<TestingMachine {app} name={real} here={shown.here} />{/key}
          {/if}
        {/if}
        {#if shown.days.length > 0}
          <table>
            <caption>{t('machines.days')}</caption>
            <thead><tr><th scope="col">{t('machines.day')}</th><th scope="col">{t('machines.count')}</th></tr></thead>
            <tbody>
              {#each shown.days.toReversed() as entry (entry.day)}
                <tr>
                  <th scope="row">{day(entry.day)}</th>
                  <td><span class="bar" style:width="{(entry.count / most) * 8}rem" aria-hidden="true"></span> {entry.count}</td>
                </tr>
              {/each}
            </tbody>
          </table>
          <h4>{t('machines.areas')}</h4>
          <ul class="areas">
            {#each shown.areas as area (area.area)}<li>{markHidden(area.area)}: {area.count}</li>{/each}
          </ul>
        {/if}
        <h4>{t('machines.tasks')}</h4>
        {#if listFailed === shown.key}
          <p role="alert">{t('machines.tasks_failed')} <button type="button" onclick={() => (listRetries += 1)}>{t('machines.again')}</button></p>
        {:else if tasks === null}
          <p role="status">{t('machines.reading')}</p>
        {:else if tasks.items.length === 0}
          <p>{t('machines.no_tasks')}</p>
        {:else}
          <ul class="tasks">
            {#each tasks.items as item (item.id)}
              <li>
                <button type="button" class="link" onclick={() => void app.openFinishedTask(item.id)}>{markHidden(item.title ?? item.id)}</button>
                <span class="muted">{item.done ? day(item.done) : ''}</span>
              </li>
            {/each}
          </ul>
          {#if tasks.total > tasks.items.length}<p class="muted">{t('machines.more', { shown: tasks.items.length, total: tasks.total })}</p>{/if}
        {/if}
      {/if}
    </div>
  {/if}
</section>

<style>
  .machines {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  h2,
  h3,
  h4,
  p {
    margin: 0;
  }
  .cards {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 16rem), 1fr));
    gap: 0.6rem;
    padding: 0;
    list-style: none;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    min-width: 0;
    padding: 0.6rem;
    border: 1px solid var(--line);
    border-radius: var(--radius);
    background: var(--surface);
    overflow-wrap: anywhere;
  }
  .claims,
  .tasks,
  .areas {
    margin: 0;
    padding-inline-start: 1.1rem;
    overflow-wrap: anywhere;
  }
  dl {
    display: flex;
    gap: 1rem;
    margin: 0;
  }
  dt {
    color: var(--muted);
    font-size: 0.85em;
  }
  dd {
    margin: 0;
    font-size: 1.4rem;
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    cursor: pointer;
    text-align: left;
  }
  button:not(.link) {
    align-self: flex-start;
    min-height: 2rem;
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
    cursor: pointer;
  }
  table {
    border-collapse: collapse;
    justify-self: start;
    align-self: flex-start;
  }
  caption {
    text-align: start;
    font-weight: 600;
  }
  th,
  td {
    padding: 0.1rem 0.6rem 0.1rem 0;
    text-align: start;
    font-weight: normal;
    white-space: nowrap;
  }
  .rename,
  .rename label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
  }
  input {
    min-width: 0;
    max-width: 100%;
    min-height: 2rem;
    padding: 0.2rem 0.5rem;
    font: inherit;
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
  }
  .bar {
    display: inline-block;
    height: 0.6rem;
    background: var(--accent);
    border-radius: 2px;
  }
  @media (forced-colors: active) {
    .bar {
      background: CanvasText;
    }
  }
</style>
