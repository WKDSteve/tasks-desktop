<script lang="ts">
  // A learning path made of the text of a draft (`app.pathDraftOpen`, capability `path_from_draft`). The text is pasted
  // or read from a file and sent to the engine as a dry run: it judges the draft as `check` judges a path. Its findings
  // are laid out as plain text (line, code, message: never HTML) and a click on one selects its line in the field. The
  // path is made only for the very text the probe passed (`draftKey`); an edited text asks again first. The page checks
  // nothing of the draft itself (WEB-13), except that it is not above the engine's limit.
  import { tick } from 'svelte';
  import { closeOnBackdrop } from 'appkit-ui/backdrop';
  import type { App } from '../lib/app.svelte';
  import { PATH_DRAFT_MAX } from '../lib/api';
  import { areaLabel } from '../lib/filter';
  import { floating } from '../lib/floating';
  import { translate, type Key } from '../lib/i18n';
  import { answerOf, draftBytes, draftKey, lineRange, readDraftFile, tooLarge, type DraftAnswer } from '../lib/pathDraft';
  import { markHidden } from '../lib/text';
  import { isPathDraftKey, pathDraftText, type PathDraftKey } from '../lib/pathDraftTexts';

  let { app }: { app: App } = $props();
  // The words of the dialog come with its chunk (lib/pathDraftTexts.ts); the others are the page's.
  const t = (key: PathDraftKey | Key, params: Record<string, string | number> = {}) =>
    isPathDraftKey(key) ? pathDraftText(app.lang, key, params) : translate(app.lang, key as Key, params);

  let dialog: HTMLDialogElement | undefined = $state();
  let field: HTMLTextAreaElement | undefined = $state();
  let fileInput: HTMLInputElement | undefined = $state();
  let area = $state('');
  let text = $state('');
  /** What the engine said for the key it was asked about. */
  let probe = $state<{ key: string; answer: DraftAnswer } | null>(null);
  let made = $state<{ id: string } | null>(null);
  /** The probe is out. */
  let probing = $state(false);
  /** The path is being made: the area and the text stay as they are until the engine has answered. */
  let creating = $state(false);
  const busy = $derived(probing || creating);
  /** Why the file picked was not taken (`pathdraft.file_large`, `pathdraft.file_failed`), else null. */
  let fileProblem = $state<'large' | 'failed' | null>(null);
  const open = $derived(app.pathDraftOpen);

  const areas = $derived(
    [...app.allAreaNames]
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name, title: name }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  );
  const key = $derived(draftKey(area, text));
  const bytes = $derived(draftBytes(text));
  const large = $derived(tooLarge(text));
  const answer = $derived(probe !== null && probe.key === key ? probe.answer : null);
  const canCreate = $derived(answer?.kind === 'passed' && !busy && !app.locked && made === null && !large);

  $effect(() => {
    if (!dialog) return;
    if (open && !dialog.open) {
      area = areas.some((a) => a.value === area) ? area : (areas[0]?.value ?? '');
      text = '';
      probe = null;
      made = null;
      probing = false;
      creating = false;
      fileProblem = null;
      if (fileInput) fileInput.value = '';
      dialog.showModal();
    }
    if (!open && dialog.open) dialog.close();
  });

  // An area the list does not offer is the first one it offers.
  $effect(() => {
    if (open && areas.length > 0 && !areas.some((a) => a.value === area)) area = areas[0]!.value;
  });

  // The probe follows the text and the area, after the typing paused; nothing is written. A text over the limit is
  // never sent.
  $effect(() => {
    const where = area;
    const draft = text;
    if (!open || made !== null || creating || where === '' || draft.trim() === '' || tooLarge(draft)) return;
    const asked = draftKey(where, draft);
    const abort = new AbortController();
    const timer = setTimeout(() => {
      probing = true;
      void app.probePathDraft(where, draft, abort.signal).then((result) => {
        if (abort.signal.aborted) return;
        probing = false;
        probe = { key: asked, answer: answerOf(result) };
      });
    }, 400);
    return () => {
      clearTimeout(timer);
      abort.abort();
      probing = false;
    };
  });

  async function pick(e: Event): Promise<void> {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    fileProblem = null;
    const read = await readDraftFile(file);
    // the field forgets the file: the same file picked again after a correction is a change
    input.value = '';
    if (read.ok) text = read.text;
    else fileProblem = read.why;
  }

  async function create(): Promise<void> {
    if (!canCreate || creating) return;
    // Exactly the text the engine passed: `canCreate` holds only while `key` is the key of the probe.
    const sent = text;
    creating = true;
    const result = await app.createPathDraft(area, sent);
    creating = false;
    const got = answerOf(result);
    if (got.kind === 'passed' && !got.dry) {
      made = { id: got.id };
    } else {
      // The engine judged it again and said otherwise (or nothing): show that, and nothing is made.
      probe = { key: draftKey(area, sent), answer: result === null ? { kind: 'refused', message: '' } : got };
    }
  }

  async function goToLine(line: number): Promise<void> {
    const range = lineRange(text, line);
    if (!range || !field) return;
    field.focus();
    field.setSelectionRange(range[0], range[1]);
    await tick();
    // the field scrolls to the line it selected: the browser keeps a selection visible when it takes the focus
    const lineHeight = Number.parseFloat(getComputedStyle(field).lineHeight) || 18;
    field.scrollTop = Math.max(0, (line - 3) * lineHeight);
  }

  function openMade(): void {
    if (!made) return;
    const id = made.id;
    app.closePathDraft();
    app.openPath(id);
  }
</script>

<dialog
  bind:this={dialog}
  class="path-draft"
  use:floating={{ kind: 'path-draft', moveLabel: t('float.move'), moveHint: t('hint.float.move') }}
  use:closeOnBackdrop={{ closeable: () => !busy }}
  aria-labelledby="path-draft-title"
  onclose={() => app.closePathDraft()}
  data-path-draft
>
  <h2 id="path-draft-title">{t('pathdraft.title')}</h2>
  <div class="row">
    <label data-hint={t('pathdraft.hint.area')}>
      <span>{t('pathdraft.area')}</span>
      <select bind:value={area} required disabled={creating} data-path-draft-area>
        {#each areas as a (a.value)}<option value={a.value} title={a.title}>{a.label}</option>{/each}
      </select>
    </label>
    <label>
      <span>{t('pathdraft.file')}</span>
      <input bind:this={fileInput} type="file" accept=".md,text/markdown,text/plain" disabled={creating || made !== null} onchange={(e) => void pick(e)} data-path-draft-file />
    </label>
  </div>
  <label class="text" data-hint={t('pathdraft.hint.text')}>
    <span>{t('pathdraft.text')}</span>
    <!-- svelte-ignore a11y_autofocus -->
    <textarea
      bind:this={field}
      bind:value={text}
      rows="12"
      spellcheck="false"
      autofocus
      disabled={made !== null || creating}
      data-path-draft-text
    ></textarea>
    <span class="muted" class:bad={large} data-path-draft-size>{t('pathdraft.limit', { bytes, max: PATH_DRAFT_MAX })}</span>
  </label>

  <div class="status" role="status" data-path-draft-status>
    {#if fileProblem}
      <p class="bad" data-path-draft-file-problem>{t(fileProblem === 'large' ? 'pathdraft.file_large' : 'pathdraft.file_failed', { max: PATH_DRAFT_MAX })}</p>
    {/if}
    {#if large}
      <p class="bad" data-path-draft-large>{t('pathdraft.too_large', { max: PATH_DRAFT_MAX })}</p>
    {:else if made}
      <p class="ok" data-path-draft-done>{t('pathdraft.created', { id: made.id })}</p>
    {:else if text.trim() === ''}
      <p class="muted">{t('pathdraft.empty')}</p>
    {:else if answer === null}
      <p class="muted">{t('pathdraft.checking')}</p>
    {:else if answer.kind === 'refused'}
      <p class="bad" data-path-draft-refused>{t('pathdraft.refused', { why: answer.message || t('pathdraft.no_why') })}</p>
    {:else if answer.kind === 'blocked'}
      <p class="bad">{t('pathdraft.findings', { n: answer.findings.length })}</p>
      <ul class="findings" data-path-draft-findings>
        {#each answer.findings as f, i (i)}
          <li>
            <!-- plain text only: the code and the message are the engine's words -->
            <button type="button" class:warn={f.severity !== 'error'} onclick={() => void goToLine(f.line)} data-path-draft-finding={f.code}>
              {t('pathdraft.finding', { line: f.line, code: markHidden(f.code), message: markHidden(f.message) })}
            </button>
          </li>
        {/each}
      </ul>
    {:else}
      <p class="ok" data-path-draft-passed>
        {t('pathdraft.passed', { id: answer.id })}{answer.renamed ? t('pathdraft.passed_renamed') : ''}
        {#if answer.promoted > 0}{t('pathdraft.promoted', { n: answer.promoted })}{/if}
      </p>
    {/if}
    {#if !made && answer && answer.kind !== 'refused' && answer.hints.length > 0}
      <details>
        <summary>{t('pathdraft.hints')}</summary>
        <ul class="findings">
          {#each answer.hints as f, i (i)}
            <li><button type="button" onclick={() => void goToLine(f.line)}>{t('pathdraft.finding', { line: f.line, code: markHidden(f.code), message: markHidden(f.message) })}</button></li>
          {/each}
        </ul>
      </details>
    {/if}
  </div>

  <form method="dialog" class="buttons">
    <span class="grow"></span>
    <button type="submit" data-path-draft-close>{t('pathdraft.close')}</button>
    {#if made}
      <button type="button" class="primary" onclick={openMade} data-path-draft-open-path>{t('pathdraft.open_path')}</button>
    {:else}
      <button type="button" class="primary" disabled={!canCreate} onclick={() => void create()} data-path-draft-create>{t('pathdraft.create')}</button>
    {/if}
  </form>
</dialog>

<style>
  dialog {
    width: min(44rem, calc(100vw - 2rem));
    background: var(--surface);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 1rem 1.2rem;
  }
  dialog::backdrop {
    background: var(--backdrop);
  }
  h2 {
    margin: 0 0 0.6rem;
    font-size: 1.1rem;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-bottom: 0.6rem;
  }
  .row > label {
    flex: 1 1 12rem;
  }
  select,
  input[type='file'],
  textarea {
    background: var(--surface-2);
    color: var(--text);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 0.35rem 0.5rem;
    font: inherit;
    min-width: 0;
  }
  textarea {
    font-family: ui-monospace, monospace;
  }
  .status {
    min-height: 3rem;
    margin: 0.6rem 0;
    overflow-wrap: anywhere;
  }
  .status p {
    margin: 0 0 0.3rem;
  }
  .findings {
    list-style: none;
    margin: 0;
    padding: 0;
    max-height: 10rem;
    overflow: auto;
  }
  .findings button {
    background: none;
    border: 0;
    padding: 0.15rem 0;
    text-align: left;
    color: var(--bad);
    font: inherit;
    cursor: pointer;
    text-decoration: underline;
  }
  .findings button.warn {
    color: var(--warn);
  }
  .muted {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .bad {
    color: var(--bad);
  }
  .ok {
    color: var(--ok);
  }
  .buttons {
    display: flex;
    gap: 0.5rem;
  }
  .grow {
    flex: 1;
  }
</style>
