<script lang="ts">
  // A file of a report in the reader of the tab Documents: one of the folders beside it, or one its links lead to. The
  // hub reads it (`GET report_file`: only a file the engine's report names, sealed, a text only its first 512 kB) and
  // the file view of the kit shows it by its kind (`FileView`): a picture, CSV as a table, JSON, YAML, TOML, Lua and logs
  // coloured as runs, markdown in the reader, a picture (an SVG drawn into a PNG first: a `blob:` of the SVG itself, opened
  // on its own, could run its script). A PDF and an HTML file open only in a new tab, as a `blob:` of this page:
  // the PDF as it is, the HTML behind its own first line, a CSP that allows no script and no request, so it runs nothing
  // in this page's origin (a `<meta http-equiv="refresh">` of the file may still send that tab to another address: a CSP
  // cannot stop it, and the tab is no part of this page). Other kinds show their name and "show in folder" where the page has a machine.
  // The chunk of this view is loaded only when a file is shown (ReportsView).
  import Blocks from 'appkit-ui/Blocks.svelte';
  import CopyAs from './CopyAs.svelte';
  import FileView from 'appkit-ui/FileView.svelte';
  import { fileKind, fileViewLabels } from 'appkit-ui/files';
  import { highlight } from 'appkit-ui/highlight';
  import { parseMarkdown } from 'appkit-ui/markdown';
  import type { App } from '../lib/app.svelte';
  import { translate, type Key } from '../lib/i18n';
  import { isReportsKey, reportsText, type ReportsKey } from '../lib/reportsTexts';

  let { app, report, path }: { app: App; report: string; path: string } = $props();
  const t = (key: Key | ReportsKey, params: Record<string, string | number> = {}) =>
    isReportsKey(key) ? reportsText(app.lang, key, params) : translate(app.lang, key, params);

  const labels = $derived(fileViewLabels((key) => translate(app.lang, key as Key)));
  const kind = $derived(fileKind(path));
  const name = $derived(path.slice(path.lastIndexOf('/') + 1));

  let text = $state<string | undefined>(undefined);
  let truncated = $state(false);
  let url = $state<string | undefined>(undefined);
  let failed = $state<'missing' | 'too_large' | null>(null);

  // Read again when the file changes; a `blob:` made for it goes with it.
  $effect(() => {
    const id = report;
    const file = path;
    const shape = fileKind(file).kind;
    text = undefined;
    truncated = false;
    url = undefined;
    failed = null;
    if (shape === 'office' || shape === 'archive' || shape === 'other') return;
    const abort = new AbortController();
    let made: string | null = null;
    const show = (blob: Blob): void => {
      if (abort.signal.aborted) return;
      made = URL.createObjectURL(blob);
      url = made;
    };
    void (async () => {
      const answer = await app.readReportFile(id, file, abort.signal);
      if (abort.signal.aborted) return;
      if (answer === null || answer === 'too_large') {
        failed = answer === null ? 'missing' : 'too_large';
        return;
      }
      if (shape === 'image') {
        // An SVG is a document that can hold script: a `blob:` of it opened on its own ("open image in a new tab")
        // would run in this page's origin where a browser does not pass the page's policy on. It is shown as the
        // picture it draws instead (PNG); a raster picture is shown as it is.
        const svg = answer.blob.type === 'image/svg+xml' || /\.svg$/i.test(file);
        const picture = svg ? await rasterOf(answer.blob) : answer.blob;
        if (abort.signal.aborted) return;
        if (picture === null) failed = 'missing';
        else show(picture);
      }
      else if (shape === 'pdf') show(new Blob([answer.blob], { type: 'application/pdf' }));
      else if (shape === 'html') show(guardedHtml(await answer.blob.text()));
      else {
        const read = await answer.blob.text();
        if (abort.signal.aborted) return;
        text = read;
        truncated = answer.truncated;
      }
    })();
    return () => {
      abort.abort();
      if (made !== null) URL.revokeObjectURL(made);
    };
  });

  /** The largest side of the picture an SVG is drawn into. */
  const MAX_RASTER_SIDE = 4096;

  /**
   * The picture an SVG draws, as PNG: the SVG is loaded as an image (which runs none of its script) and drawn on a
   * canvas, at its own size, at most `MAX_RASTER_SIDE` on its longer side. Null when it cannot be drawn.
   */
  async function rasterOf(svg: Blob): Promise<Blob | null> {
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      const width = img.naturalWidth || 300;
      const height = img.naturalHeight || 150;
      const scale = Math.min(1, MAX_RASTER_SIDE / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
      return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * An HTML file as a page that runs nothing: its own first line is a CSP without script, request or form, so the text
   * after it (the file) is drawn with its inline styles only.
   */
  function guardedHtml(source: string): Blob {
    const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";
    return new Blob([`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">\n`, source], {
      type: 'text/html',
    });
  }

  const reveal = $derived(app.canRevealReportFile ? () => void app.revealReportFile(report, path).catch(() => undefined) : undefined);
</script>

<section class="report-file" aria-label={t('reports.file.title', { name })} data-report-file={path}>
  <header class="head">
    <h3 translate="no">{name}</h3>
    {#if failed === null && text !== undefined && (kind.kind === 'markdown' || kind.kind === 'text')}
      {@const source = text}
      <CopyAs {app} name="report-file" text={() => source} />
    {/if}
    <button type="button" data-report-file-close data-hint={t('reports.file.close.hint')} onclick={() => app.openReportFile('')}
      >{t('reports.file.close')}</button
    >
  </header>
  {#if failed !== null}
    <p class="note" role="alert" data-report-file-failed={failed}>
      {t(failed === 'too_large' ? 'reports.file.too_large' : 'reports.file.missing', { name })}
    </p>
  {:else if (kind.kind === 'image' || kind.kind === 'pdf' || kind.kind === 'html') && url === undefined}
    <p class="note" role="status" data-report-file-loading>{labels.loading}</p>
  {:else}
    <FileView name={path} {text} {truncated} {url} onreveal={reveal} {labels}>
      {#snippet markdown(source: string)}
        <div class="text"><Blocks blocks={parseMarkdown(source)} headingBase={3} {highlight} /></div>
      {/snippet}
    </FileView>
  {/if}
</section>

<style>
  .report-file {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  h3 {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .note {
    color: var(--muted);
    font-size: 0.85rem;
    margin: 0;
  }
</style>
