<script lang="ts">
  // All reminders: every open task with a `remind:` day, by day, with a mark on those whose day has come (see
  // `lib/reminders.ts`); below them the open tasks that are due and have no reminder, and folded away what is finished:
  // the reminders of finished tasks, and the finished tasks that had a due day (asked of the engine when the part is
  // opened). Several can be chosen and sent to one e-mail address: the hub writes the mail from
  // its own list and leaves out the tasks of areas that may not leave it (private, or without a class), so what the
  // page shows before sending is the hub's answer, the mail word for word. A hub without a mail account shows the mail
  // and says that it cannot send. The web variant has no hub: it lists, and says so.
  import { untrack } from 'svelte';
  import type { App } from '../lib/app.svelte';
  import { ApiError } from '../lib/api';
  import { translate, type Key } from '../lib/i18n';
  import { readFinished, type FinishedRead } from '../lib/finishedRead';
  import { dueRows, finishedDueRows, looksLikeAddress, reminderRows, type ReminderRow, type RemindersMail } from '../lib/reminders';
  import Info from 'appkit-ui/Info.svelte';
  import { markHidden } from '../lib/text';

  let { app }: { app: App } = $props();
  const uid = $props.id();
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);

  const rows = $derived(reminderRows(app.tasks, app.snapshot?.reminders, app.today));
  const open = $derived(rows.filter((r) => !r.finished));
  const finished = $derived(rows.filter((r) => r.finished));
  const finishedDue = $derived(finished.filter((r) => r.due).length);
  const due = $derived(dueRows(app.tasks, app.today));
  const dayFormat = $derived(new Intl.DateTimeFormat(app.lang, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }));
  const say = (day: string): string => dayFormat.format(new Date(`${day}T00:00:00Z`));
  const titleOf = (id: string): string => rows.find((r) => r.id === id)?.title ?? id;

  // What is finished: folded each time the view opens. The tasks with a due day are read when it is opened, the newest
  // finished first, one page of the engine.
  let unfolded = $state(false);
  const canAskDue = $derived(app.can('finished_dates') && app.can('finished_window_dates'));
  let read = $state.raw<FinishedRead | 'failed' | null>(null);
  $effect(() => {
    void app.writes;
    void app.snapshot?.rev;
    if (!unfolded || !canAskDue) return;
    const abort = new AbortController();
    // `since` is only there to ask for the tasks that have a due day at all.
    void readFinished((q, signal) => app.finished(q, signal), { window: 'due', since: '1970-01-01', ...untrack(() => app.machineScope()) }, abort.signal, 1).then((got) => {
      if (!abort.signal.aborted) read = got ?? 'failed';
    });
    return () => abort.abort();
  });
  const wereDue = $derived(read === null || read === 'failed' ? [] : finishedDueRows(read.items));
  const cut = $derived(read !== null && read !== 'failed' && read.items.length < read.total ? read : null);

  // The choice: ids, kept while the list changes under it (a task that lost its reminder drops out). Only what is seen
  // can be chosen: the finished ones while their part is open.
  const seen = $derived(unfolded ? rows : open);
  let picked = $state<ReadonlySet<string>>(new Set());
  const chosen = $derived(seen.filter((r) => picked.has(r.id)).map((r) => r.id));
  let to = $state('');
  const addressOk = $derived(looksLikeAddress(to.trim()));

  // The mail the hub wrote for the choice and the address it was asked with; another choice or address asks again.
  // What is sent is this mail and no other: the send names its address, its ids and its digest (the hub refuses
  // when it would write another mail now), never the boxes and the field as they stand at that moment.
  let mail = $state<RemindersMail | null>(null);
  let busy = $state(false);
  let problem = $state('');
  let done = $state('');
  // Each question has a number: an answer that comes after the choice, the address or the list changed is dropped.
  let asked = 0;

  function forget(): void {
    asked += 1;
    busy = false;
    mail = null;
    problem = '';
    done = '';
  }
  // The list changed under the preview (a task renamed, finished, its reminder moved): what is shown is not the mail
  // of the list any more. A mail that went out stays said.
  $effect(() => {
    void app.snapshot?.rev;
    untrack(() => {
      if (mail !== null && !mail.sent) forget();
    });
  });
  function pick(ids: readonly string[]): void {
    picked = new Set(ids);
    forget();
  }
  function fold(isOpen: boolean): void {
    if (isOpen === unfolded) return;
    // A finished reminder that was chosen leaves the choice with its row: the mail shown is not the mail of the choice.
    if (!isOpen && finished.some((r) => picked.has(r.id))) pick([...picked].filter((id) => !finished.some((r) => r.id === id)));
    unfolded = isOpen;
  }
  function toggle(id: string, on: boolean): void {
    const next = new Set(picked);
    if (on) next.add(id);
    else next.delete(id);
    picked = next;
    forget();
  }

  /** The words for a refusal of the hub: its codes that the page knows, else its own message. */
  function wordsFor(error: unknown): string {
    const code = error instanceof ApiError ? error.code : '';
    if (code === 'mail_not_set_up') return t('reminders.no_account');
    if (code === 'nothing_to_send') return t('reminders.nothing');
    if (code === 'bad_address') return t('reminders.bad_address');
    if (code === 'mail_changed') return t('reminders.changed');
    return t('reminders.failed', { message: error instanceof Error ? error.message : '' });
  }
  /** Ask the hub; its answer counts only while nothing changed since the question. */
  async function through(question: () => Promise<RemindersMail>): Promise<void> {
    asked += 1;
    const mine = asked;
    busy = true;
    problem = '';
    done = '';
    try {
      const answer = await question();
      if (mine !== asked) return;
      mail = answer;
      if (answer.sent) done = t('reminders.sent', { n: answer.included.length, to: answer.to });
    } catch (error) {
      if (mine !== asked) return;
      // The mail the hub would send now is not the one shown: it is not shown as if it were.
      if (error instanceof ApiError && error.code === 'mail_changed') mail = null;
      problem = wordsFor(error);
    } finally {
      if (mine === asked) busy = false;
    }
  }
  function preview(): void {
    if (busy || chosen.length === 0 || !addressOk) return;
    const [address, ids] = [to.trim(), [...chosen]];
    void through(() => app.remindersMail(address, ids));
  }
  function send(): void {
    const shown = mail;
    if (busy || shown === null || shown.sent || !shown.account || shown.included.length === 0) return;
    void through(() => app.remindersMail(shown.to, [...shown.included], shown));
  }
</script>

{#snippet plainHead()}
  <tr>
    <th scope="col">{t('reminders.col.day')}</th>
    <th scope="col">{t('reminders.col.task')}</th>
    <th scope="col">{t('reminders.col.area')}</th>
  </tr>
{/snippet}

{#snippet reminders(list: readonly ReminderRow[])}
  <table>
    <thead>
      <tr>
        <th scope="col"><span class="sr-only">{t('reminders.col.pick')}</span></th>
        <th scope="col">{t('reminders.col.day')}</th>
        <th scope="col">{t('reminders.col.task')}</th>
        <th scope="col">{t('reminders.col.area')}</th>
        <th scope="col" class="to">{t('reminders.col.to')}</th>
      </tr>
    </thead>
    <tbody>
      {#each list as row (row.id)}
        <tr class:due={row.due} class:finished={row.finished} data-reminder={row.id}>
          <td data-hint={t('hint.form.reminders.pick')}>
            <input
              type="checkbox"
              checked={picked.has(row.id)}
              aria-label={t('reminders.pick.one', { title: row.title })}
              onchange={(e) => toggle(row.id, e.currentTarget.checked)}
            />
          </td>
          <td class="day">
            {say(row.day)}{#if row.at}, {row.at}{/if}
            {#if row.due}<strong class="mark" data-due>{t('reminders.due')}</strong>{/if}
          </td>
          <th scope="row">
            <button type="button" class="link" onclick={() => (row.finished ? void app.openFinishedTask(row.id) : app.peek(row.id))}>{markHidden(row.title)}</button>
          </th>
          <td class="area">{row.area}</td>
          <td class="to">{row.to.join(', ')}</td>
        </tr>
      {/each}
    </tbody>
  </table>
{/snippet}

<section class="reminders" aria-label={t('nav.reminders')}>
  <header class="intro">
    <div class="head">
      <h2>{t('reminders.title')}</h2>
      <Info hint={t('reminders.intro')} label={t('hint.about', { what: t('nav.reminders') })} />
    </div>
  </header>

  {#if open.length === 0}
    <p class="none">{t('reminders.none')}</p>
  {:else}
    {@render reminders(open)}
  {/if}

  {#if due.length > 0}
    <section class="part" aria-labelledby="{uid}-due" data-due-tasks>
      <div class="head">
        <h3 id="{uid}-due">{t('reminders.tasks_due', { n: due.length })}</h3>
        <Info hint={t('reminders.tasks_due.intro')} label={t('hint.about', { what: t('reminders.tasks_due', { n: due.length }) })} />
      </div>
      <table>
        <thead>{@render plainHead()}</thead>
        <tbody>
          {#each due as row (row.id)}
            <tr class:due={row.state !== 'later'} data-due-task={row.id}>
              <td class="day">
                {say(row.day)}
                {#if row.state !== 'later'}<strong class="mark" data-due>{t(`reminders.day.${row.state}`)}</strong>{/if}
              </td>
              <th scope="row"><button type="button" class="link" onclick={() => app.peek(row.id)}>{markHidden(row.title)}</button></th>
              <td class="area">{row.area}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}

  {#if finished.length > 0 || canAskDue}
    <details class="part" data-finished-part ontoggle={(e) => fold(e.currentTarget.open)}>
      <!-- Its words stand inside and not as a hint: a hint of the focused line lay over the rows it had just opened. -->
      <summary>
        {t('reminders.finished')}
        {#if finishedDue > 0}<strong class="mark" data-finished-due>{t('reminders.finished.due', { n: finishedDue })}</strong>{/if}
      </summary>
      {#if unfolded}
        <p class="note">{t('reminders.finished.intro')}</p>
        {#if finished.length > 0}{@render reminders(finished)}{/if}
        {#if wereDue.length > 0}
          <h3>{t('reminders.finished.had_due')}</h3>
          <table>
            <thead>{@render plainHead()}</thead>
            <tbody>
              {#each wereDue as row (row.key)}
                <tr class="finished" data-finished-task={row.id}>
                  <td class="day">{say(row.day)}</td>
                  <th scope="row"><button type="button" class="link" onclick={() => void app.openFinishedTask(row.id)}>{markHidden(row.title)}</button></th>
                  <td class="area">{row.area}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
        {#if cut}<p class="note">{t('reminders.finished.cut', { n: cut.items.length, total: cut.total })}</p>{/if}
        <p class="note" role="status">
          {#if canAskDue && read === null}{t('reminders.finished.reading')}{:else if read === 'failed'}{t('reminders.finished.failed')}{:else if finished.length === 0 && wereDue.length === 0}{t(
              'reminders.finished.none',
            )}{/if}
        </p>
      {/if}
    </details>
  {/if}

  {#if seen.length > 0}
    <div class="choose" role="group" aria-label={t('reminders.choose')}>
      <button type="button" data-pick="all" onclick={() => pick(seen.map((r) => r.id))}>{t('reminders.pick.all')}</button>
      <button type="button" data-pick="due" onclick={() => pick(seen.filter((r) => r.due).map((r) => r.id))}>{t('reminders.pick.due')}</button>
      <button type="button" data-pick="none" onclick={() => pick([])} disabled={chosen.length === 0}>{t('reminders.pick.none')}</button>
      <span role="status">{t('reminders.count', { n: chosen.length, total: seen.length })}</span>
    </div>

    {#if app.hasHub}
      <form
        class="mail"
        aria-label={t('reminders.mail')}
        onsubmit={(e) => {
          e.preventDefault();
          preview();
        }}
      >
        <label data-hint={t('hint.form.reminders.to')}>
          <span>{t('reminders.to')}</span>
          <input
            type="email"
            autocomplete="email"
            spellcheck="false"
            maxlength="254"
            bind:value={to}
            oninput={forget}
            aria-invalid={to.trim() !== '' && !addressOk}
          />
        </label>
        <button type="submit" data-preview disabled={busy || chosen.length === 0 || !addressOk}>{t('reminders.preview')}</button>
        <small class="rule">{t('reminders.rule')}</small>
      </form>
    {:else}
      <p class="note" data-reminders-web>{t('reminders.web')}</p>
    {/if}

    <!-- Always in the page, so that a screen reader hears them fill. -->
    <p class="problem" role="alert">{problem}</p>
    <p class="done" role="status" data-reminders-sent>{done}</p>

    {#if mail}
      <section class="preview" aria-label={t('reminders.preview.title')} data-reminders-preview>
        <h3>{t('reminders.preview.title')}</h3>
        <dl>
          <dt>{t('reminders.to')}</dt>
          <dd>{mail.to}</dd>
          <dt>{t('reminders.subject')}</dt>
          <dd>{mail.subject}</dd>
        </dl>
        {#if mail.included.length > 0}
          <pre translate="yes">{mail.text}</pre>
        {:else}
          <p class="note">{t('reminders.nothing')}</p>
        {/if}
        {#if mail.leftOut.length > 0}
          <h4>{t('reminders.left_out', { n: mail.leftOut.length })}</h4>
          <ul class="left-out">
            {#each mail.leftOut as out (out.id)}
              <li data-left-out={out.id}>{markHidden(titleOf(out.id))}: {t(`reminders.reason.${out.reason}` as Key)}</li>
            {/each}
          </ul>
        {/if}
        {#if !mail.account}
          <p class="note" data-no-account>
            {t('reminders.no_account')}
            {#if app.mailAccount !== null}
              <button type="button" class="link" data-set-up-mail onclick={() => app.options.open('mail_account')}
                >{t('reminders.set_up')}</button
              >
            {/if}
          </p>
        {/if}
        {#if mail.account && app.mailAccount?.lastFailure}
          <p class="note" data-mail-last-failure>
            {t('reminders.last_failure', { why: app.mailAccount.lastFailure.why })}
            <button type="button" class="link" data-open-mail-account onclick={() => app.options.open('mail_account')}
              >{t('menu.mail_account')}</button
            >
          </p>
        {/if}
        {#if !mail.sent}
          <button type="button" data-send disabled={busy || !mail.account || mail.included.length === 0} onclick={send}>
            {t('reminders.send', { n: mail.included.length })}
          </button>
        {/if}
      </section>
    {/if}
  {/if}
</section>

<style>
  .reminders {
    max-inline-size: var(--reading-width);
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
    min-width: 0;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  h2,
  h3,
  h4 {
    margin: 0;
  }
  .part {
    min-width: 0;
  }
  .part h3 {
    font-size: 1rem;
  }
  summary {
    padding: 0.35rem 0;
    min-height: 24px;
    font-weight: 600;
    cursor: pointer;
  }
  .note:empty {
    display: none;
  }
  .area {
    overflow-wrap: anywhere;
  }
  h4 {
    margin-top: 0.5rem;
    font-size: 0.95rem;
  }
  .choose,
  .mail {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 0.8rem;
  }
  .mail label {
    display: flex;
    align-items: center;
    gap: 0.4rem;
  }
  button:not(.link),
  input[type='email'] {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.25rem 0.6rem;
  }
  button:not(.link) {
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
    opacity: 0.6;
  }
  input[type='email'] {
    min-width: min(18rem, 60vw);
  }
  input[aria-invalid='true'] {
    border-color: var(--warn);
  }
  table {
    border-collapse: collapse;
    width: 100%;
  }
  th,
  td {
    text-align: left;
    padding: 0.25rem 0.5rem;
    border-bottom: 1px solid var(--line);
    font-weight: normal;
    vertical-align: top;
  }
  thead th {
    color: var(--muted);
    font-weight: 600;
  }
  tr.due .day {
    font-weight: 600;
  }
  tr.finished th {
    color: var(--muted);
  }
  .mark {
    margin-left: 0.4rem;
    padding: 0 0.35rem;
    border: 1px solid var(--warn);
    border-radius: 999px;
    color: var(--warn);
    font-size: 0.8rem;
    white-space: nowrap;
  }
  .to {
    overflow-wrap: anywhere;
    color: var(--muted);
  }
  .link {
    background: none;
    border: 0;
    padding: 0;
    color: var(--accent);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .none,
  .note,
  .rule {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
  .problem,
  .done {
    margin: 0;
  }
  .problem:empty,
  .done:empty {
    display: none;
  }
  .problem {
    color: var(--bad);
  }
  .preview {
    border: 1px solid var(--line);
    border-radius: var(--radius);
    padding: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    align-items: flex-start;
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 0.1rem 0.8rem;
    margin: 0;
  }
  dt {
    color: var(--muted);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  pre {
    margin: 0;
    padding: 0.5rem;
    max-width: 100%;
    overflow: auto;
    background: var(--surface);
    border-radius: var(--radius);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
  .left-out {
    margin: 0;
    padding-left: 1.2rem;
  }
  @media (pointer: coarse) {
    summary {
      min-height: 44px;
    }
  }
  @media (max-width: 40rem) {
    .to {
      display: none;
    }
  }
</style>
