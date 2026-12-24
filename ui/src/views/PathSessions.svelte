<script lang="ts">
  // The sessions of a learning path as a table (`schedule` of `tasks.path`, capability `path_hours`): each with its
  // planned and done hours, its state and its result. Drawn by the view "Learning time" under a path and by the view of
  // the paths. Every figure is the engine's (WEB-13); read only.
  import type { App } from '../lib/app.svelte';
  import type { PathDocument } from '../lib/contract';
  import { hoursIn, learnTimeText, type LearnTimeKey } from '../lib/learnTimeTexts';
  import { labelText } from '../lib/paths';
  import { markHidden } from '../lib/text';

  let { app, title, list }: { app: App; title: string; list: NonNullable<PathDocument['schedule']> } = $props();
  const t = (key: LearnTimeKey, params: Record<string, string | number> = {}) => learnTimeText(app.lang, key, params);
  const STATE_MARK = { open: '○', partial: '◐', done: '✓' } as const;
</script>

<div class="frame">
  <table class="sessions">
    <caption class="sr-only">{t('learntime.sessions_of', { title })}</caption>
    <thead>
      <tr>
        <th scope="col">{t('learntime.col.session')}</th>
        <th scope="col" class="num">{t('learntime.col.planned')}</th>
        <th scope="col" class="num">{t('learntime.col.done')}</th>
        <th scope="col">{t('learntime.col.state')}</th>
        <th scope="col">{t('learntime.col.result')}</th>
      </tr>
    </thead>
    <tbody>
      {#each list as session (session.index)}
        <tr data-state={session.state}>
          <th scope="row" data-label={t('learntime.col.session')}>{markHidden(labelText(session))}</th>
          <td class="num" data-label={t('learntime.col.planned')}>{hoursIn(app.lang, session.planned_min, session.planned_max)}</td>
          <td class="num" data-label={t('learntime.col.done')}>{hoursIn(app.lang, session.done)}</td>
          <td data-label={t('learntime.col.state')}
            ><span class="state {session.state}"><span aria-hidden="true">{STATE_MARK[session.state]}</span> {t(`learntime.state.${session.state}`)}</span>
            <span class="sub">({t('learntime.closed', { closed: session.closed, total: session.total })})</span></td
          >
          <td data-label={t('learntime.col.result')}>{session.result ? markHidden(session.result) : ''}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style>
  .frame {
    container-type: inline-size;
  }
  table {
    border-collapse: collapse;
    inline-size: 100%;
    background: var(--surface);
    overflow-wrap: anywhere;
  }
  th,
  td {
    text-align: start;
    padding: 0.4rem 0.5rem;
    border-block-end: 1px solid var(--line);
    vertical-align: middle;
  }
  thead th {
    color: var(--muted);
    font-weight: 600;
  }
  tbody th {
    font-weight: 600;
  }
  .num {
    text-align: end;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
  }
  .sub,
  .state.open {
    color: var(--muted);
  }
  .state.done {
    color: var(--ok);
  }
  .state.partial {
    color: var(--accent);
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* A narrow window: every row a card, each value under its column's name. */
  @container (inline-size < 560px) {
    table,
    thead,
    tbody,
    tr,
    th,
    td {
      display: block;
    }
    thead {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    tbody > tr {
      border: 1px solid var(--line);
      border-radius: var(--radius);
      margin-block-end: 0.5rem;
    }
    tbody td,
    tbody th {
      border: 0;
      text-align: start;
    }
    tbody td[data-label]::before {
      content: attr(data-label) ': ';
      color: var(--muted);
    }
  }
  @media (forced-colors: active) {
    .state.done,
    .state.partial {
      color: CanvasText;
    }
  }
</style>
