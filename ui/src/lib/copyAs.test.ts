// How a text goes to the clipboard (lib/copyAs.ts, App.copyAs, the Markdown copies of an export): rich text with the
// Markdown beside it, the links written out, or as it is; the choice kept in the browser. The conversion itself is the
// kit's (appkit-ui/copy, its own tests); here: that the page hands the right text in the right format to the clipboard
// and says how it went.
import { buildContextMenu } from 'appkit-ui/contextmenu';
import { describe, expect, it } from 'vitest';
import { answerExport, make, snapshot } from './appDouble';
import { createContextRegistry, taskTarget } from './context';
import { COPY_CHOICES, MARKDOWN_COPIES, readCopyFormat } from './copyAs';
import { task } from './fixtures';
import { translate } from './i18n';

const body = 'See [the guide](https://example.com/guide.htm) and <https://example.com/x>.\n\n```\n[keep](https://example.com/code)\n```';

async function started(prefs?: Map<string, string>) {
  const m = make({ token: 't', ...(prefs ? { prefs } : {}) });
  m.hub.doc = snapshot([task('pub/a', { title: 'Read [doc](https://example.com/d)' })]);
  m.hub.areaList = [{ name: 'pub', data_class: 'public' }];
  await m.app.start(null);
  m.app.setLang('en');
  // The classes of the areas come a moment after the list; until then no export may leave.
  await new Promise((resolve) => setTimeout(resolve, 10));
  return m;
}

describe('the choice of a copy', () => {
  it('reads a kept choice back, rich text when there is none or it is unknown', () => {
    expect(COPY_CHOICES).toEqual(['html', 'plain', 'raw']);
    expect(readCopyFormat('plain')).toBe('plain');
    expect(readCopyFormat('raw')).toBe('raw');
    expect(readCopyFormat(null)).toBe('html');
    expect(readCopyFormat('rich')).toBe('html');
  });

  it('is kept in the browser and comes back with the next start; the factory settings make it rich text again', async () => {
    const { app, prefs } = await started();
    expect(app.copyFormat).toBe('html');
    app.setCopyFormat('plain');
    expect(prefs.get('tasks-desktop.copy-format')).toBe('plain');
    app.stop();
    const again = await started(prefs);
    expect(again.app.copyFormat).toBe('plain');
    again.app.resetToFactory();
    expect(again.app.copyFormat).toBe('html');
    again.app.stop();
  });
});

describe('App.copyAs', () => {
  it('rich text: the HTML with the Markdown as text beside it', async () => {
    const { app, copiedAs, copied } = await started();
    expect(await app.copyAs(body)).toBe('copied');
    expect(copied).toEqual([]);
    expect(copiedAs).toHaveLength(1);
    expect(copiedAs[0]?.text).toBe(body);
    expect(copiedAs[0]?.html).toContain('<a href="https://example.com/guide.htm">the guide</a>');
    expect(app.toast?.text).toBe(translate('en', 'copyas.done.html'));
    app.stop();
  });

  it('links written out: the Markdown with every link as text (address), code untouched', async () => {
    const { app, copiedAs } = await started();
    app.setCopyFormat('plain');
    await app.copyAs(body);
    expect(copiedAs).toEqual([
      { text: 'See the guide (https://example.com/guide.htm) and https://example.com/x.\n\n```\n[keep](https://example.com/code)\n```', html: null },
    ]);
    expect(app.toast?.text).toBe(translate('en', 'copyas.done.plain'));
    app.stop();
  });

  it('as it is: the plain way of every copy, without the kit', async () => {
    const { app, copied, copiedAs } = await started();
    await app.copyAs(body, 'raw');
    expect(copied).toEqual([body]);
    expect(copiedAs).toEqual([]);
    expect(app.toast?.text).toBe(translate('en', 'copyas.done.raw'));
    app.stop();
  });

  it('says when only the text went, and when nothing went', async () => {
    const { app } = await started();
    app.env.out.copyAs = async () => 'text';
    expect(await app.copyAs(body)).toBe('text');
    expect(app.toast?.text).toBe(translate('en', 'copyas.text_only'));
    app.env.out.copyAs = async () => {
      throw new Error('denied');
    };
    expect(await app.copyAs(body)).toBe('failed');
    expect(app.toast).toMatchObject({ kind: 'error', text: translate('en', 'copyas.failed') });
    app.env.out.copy = async () => false;
    expect(await app.copyAs(body, 'raw')).toBe('failed');
    expect(app.toast?.kind).toBe('error');
    app.stop();
  });
});

describe('the kit loaded ahead', () => {
  it('once loaded, a copy writes in the same turn as the click: nothing is fetched between', async () => {
    const { app, copiedAs } = await started();
    await app.preloadCopy();
    await app.preloadCopy();
    void app.clip('[a](https://a.example)', 'plain');
    // no await: the write was asked for before the first pause of the copy
    expect(copiedAs).toEqual([{ text: 'a (https://a.example)', html: null }]);
    app.stop();
  });
});

describe('the Markdown copies of an export', () => {
  it('offers Markdown as it is first, then rich text and the links written out', () => {
    expect(MARKDOWN_COPIES.map((c) => c.as)).toEqual(['raw', 'html', 'plain']);
  });

  it('copies the view as rich text or with the links written out; CSV stays as it is', async () => {
    const { app, copied, copiedAs } = await started();
    app.setView('list');
    await app.exportView('markdown', 'copy', 'html');
    // the export's Markdown (a title is text there: its brackets are escaped, no link) with its HTML beside it
    expect(copiedAs.at(-1)?.html).toContain('<li>[ ] <code>pub/a</code> Read [doc](https://example.com/d)</li>');
    expect(copiedAs.at(-1)?.text).toContain('`pub/a`');
    expect(app.toast?.text).toBe(translate('en', 'export.copied', { n: 1 }));
    await app.exportView('markdown', 'copy', 'plain');
    expect(copiedAs.at(-1)?.text).toContain('`pub/a`');
    expect(copiedAs.at(-1)?.html).toBeNull();
    await app.exportView('csv', 'copy', 'html');
    expect(copied).toHaveLength(1);
    expect(copiedAs).toHaveLength(2);
    // a browser without rich text is told: the Markdown went
    app.env.out.copyAs = async () => 'text';
    await app.exportView('markdown', 'copy', 'html');
    expect(app.toast?.text).toBe(translate('en', 'export.copied_text', { n: 1 }));
    app.stop();
  });

  it('says the tasks held back also when only the text went', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot([task('pub/a'), task('priv/b')]);
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    await m.app.start(null);
    m.app.setLang('en');
    await new Promise((resolve) => setTimeout(resolve, 10));
    m.app.setView('list');
    m.app.env.out.copyAs = async () => 'text';
    await m.app.exportView('markdown', 'copy', 'html');
    await answerExport(m.app, 'some');
    expect(m.app.toast?.text).toBe(translate('en', 'export.copied_text_kept', { n: 1, m: 1 }));
    await m.app.copyTasks(m.app.tasks, 'markdown', 'plain');
    await answerExport(m.app, 'some');
    expect(m.app.toast?.text).toBe(translate('en', 'export.copied_text_kept', { n: 1, m: 1 }));
    m.app.stop();
  });

  it('the context menu of a task copies it as rich text and with the links written out', async () => {
    const { app, copiedAs } = await started();
    const items = buildContextMenu(createContextRegistry(app), [taskTarget(task('pub/a'))]) as { label?: string; onselect?: () => void }[];
    const entry = (format: string) => items.find((i) => i.label === translate('en', 'export.copy', { format }));
    expect(entry('Markdown')).toBeDefined();
    entry(translate('en', 'copyas.export.html'))?.onselect?.();
    await settle();
    expect(copiedAs.at(-1)?.html).toContain('<code>pub/a</code>');
    entry(translate('en', 'copyas.export.plain'))?.onselect?.();
    await settle();
    expect(copiedAs).toHaveLength(2);
    expect(copiedAs.at(-1)).toMatchObject({ html: null });
    expect(copiedAs.at(-1)?.text).toContain('`pub/a`');
    app.stop();
  });
});

/** Let the copy asked for in a promise settle (it loads the kit first). */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}
