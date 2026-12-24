// @vitest-environment jsdom
// The question before an export takes areas that are not released, in a DOM: it names them by their reason, its first
// button is the one that exports nothing, and it is off the page before the export runs (the printer would show it).
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import ExportAskDialog from './ExportAskDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

let done: (() => void) | undefined;
afterEach(() => {
  done?.();
  done = undefined;
});

async function asked(areas: { name: string; data_class: string }[]) {
  const m = make({ token: 't' });
  m.hub.doc = snapshot([task('pub/a'), task('priv/b'), task('loose/c')]);
  m.hub.areaList = areas as typeof m.hub.areaList;
  await m.app.start(null);
  m.app.setLang('en');
  await new Promise((resolve) => setTimeout(resolve, 10));
  m.app.setView('list');
  const target = document.createElement('div');
  document.body.append(target);
  const mounted = mount(ExportAskDialog, { target, props: { app: m.app } });
  done = () => {
    void unmount(mounted);
    target.remove();
    m.app.stop();
  };
  const dialog = target.querySelector('dialog')!;
  const ask = () => {
    m.app.printView();
    flushSync();
  };
  ask();
  const button = (name: string) => [...dialog.querySelectorAll('button')].find((b) => b.textContent === name);
  return { m, dialog, ask, button };
}

describe('the question before an export', () => {
  it('names the areas by their reason and offers nothing, the released part and everything, in this order', async () => {
    const { dialog } = await asked([
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ]);
    expect(dialog.open).toBe(true);
    expect([...dialog.querySelectorAll('dt, dd')].map((e) => e.textContent)).toEqual(['Private (1)', 'priv', 'Not classified (1)', 'loose']);
    expect([...dialog.querySelectorAll('.actions button')].map((b) => b.textContent)).toEqual(['Cancel', 'Only released areas', 'Export everything']);
    expect(dialog.textContent).not.toContain('areas.json');
  });

  it('says where the classes stand when no area has one, and offers no released part then', async () => {
    const { dialog, button } = await asked([{ name: 'pub', data_class: 'unclassified' }]);
    expect(dialog.textContent).toContain('areas.json');
    expect(button('Only released areas')).toBeUndefined();
  });

  it('is closed before the export runs, and Cancel exports nothing', async () => {
    const { m, dialog, ask, button } = await asked([{ name: 'pub', data_class: 'public' }]);
    button('Cancel')!.click();
    flushSync();
    expect(dialog.open).toBe(false);
    expect(m.printed).toEqual([]);
    ask();
    let openAtPrint: boolean | undefined;
    const print = m.app.env.out.print;
    m.app.env.out.print = (sheet) => {
      openAtPrint = dialog.open;
      return print(sheet);
    };
    button('Export everything')!.click();
    expect(openAtPrint).toBe(false);
    expect(JSON.stringify(m.printed)).toContain('priv/b');
  });
});
