// @vitest-environment jsdom
// The boards among the files of a plan (the same for a task or a project): each board the engine lists as
// `assets/boards/<name>.ink.json` gets ✎, which opens it on the drawing surface, read from its owner and saved on the
// version read (`if_match`); a preview alone offers nothing, and neither does a page that cannot attach.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { translate } from '../lib/i18n';
import { INK_SCHEMA, inkEtag, serializeInk } from '../lib/ink';
import { inkText } from '../lib/inkTexts';
import BoardFiles from './BoardFiles.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver;

const NOW = new Date('2026-11-20T11:30:00').getTime();
const INK = serializeInk({ schema: INK_SCHEMA, pages: [{ background: 'grid', strokes: [{ tool: 'pen', color: 'bad', width: 6, points: [5, 5, 0.5, 50, 50, 0.5] }] }] });
let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted) unmount(mounted);
  made?.app.stop();
  mounted = undefined;
  made = undefined;
  document.body.replaceChildren();
});

async function show(assets: string[], overrides: { mode?: 'web' } = {}) {
  made = make({ token: 't', now: NOW, ...overrides });
  made.hub.doc = snapshot([task('pub/x', { etag: 'e1' })]);
  made.hub.capabilities = [...(made.hub.capabilities ?? []), 'attach'];
  made.hub.assetAnswers.set('assets/boards/skizze.ink.json', new Blob([INK]));
  await made.app.start(null);
  made.app.stop();
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(BoardFiles, { target, props: { app: made.app, owner: 'plan', id: 'pub/p', assets } });
  flushSync();
  return target;
}

function stroke(svg: SVGSVGElement): void {
  const steps: [string, number, number][] = [['pointerdown', 100, 0], ...[1, 2, 3, 4, 5].map((n): [string, number, number] => ['pointermove', 100 + n * 40, 1]), ['pointerup', 300, 0]];
  for (const [kind, x, buttons] of steps) {
    const e = new MouseEvent(kind, { bubbles: true, cancelable: true, clientX: x, clientY: 100 + (x - 100) / 2 });
    Object.defineProperties(e, { pointerType: { value: 'pen' }, pointerId: { value: 1 }, pressure: { value: 0.7 }, buttons: { value: kind === 'pointerup' ? 0 : buttons || 1 } });
    svg.dispatchEvent(e);
    flushSync();
  }
}

describe('the boards among the files of a plan', () => {
  it('opens a board of the folder on the drawing surface and saves it on the version read', async () => {
    const target = await show(['assets/boards/skizze.ink.json', 'assets/boards/skizze.svg', 'assets/notes.txt']);
    const buttons = [...target.querySelectorAll('li[data-board] button')] as HTMLButtonElement[];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([translate(made!.app.lang, 'minutes.board.edit', { name: 'skizze' })]);
    buttons[0]?.click();
    flushSync();
    const svg = await vi.waitFor(() => {
      flushSync();
      const found = target.querySelector('dialog.board svg[role="img"]');
      expect(found?.querySelectorAll('path:not(.rules)').length).toBe(1);
      expect(target.querySelector('dialog.board .status')?.textContent).toBe(inkText(made!.app.lang, 'saved'));
      return found as SVGSVGElement;
    });
    expect(made?.hub.assetReads).toEqual(['plan pub/p assets/boards/skizze.ink.json']);
    stroke(svg);
    expect(svg.querySelectorAll('path:not(.rules)').length).toBe(2);
    // Closed: what is drawn is saved, on the version that was read, and the surface goes.
    const close = inkText(made!.app.lang, 'close');
    ([...target.querySelectorAll('dialog.board button')].find((b) => b.textContent === close) as HTMLButtonElement).click();
    await vi.waitFor(() => expect(made?.hub.boards).toHaveLength(1));
    expect(made?.hub.boards[0]).toMatchObject({ id: 'pub/p', name: 'skizze', if_match: await inkEtag(INK) });
    await vi.waitFor(() => expect(target.querySelector('dialog.board')).toBeNull());
  });

  it('offers nothing for a preview alone, and nothing where the page cannot attach', async () => {
    expect((await show(['assets/boards/fremd.svg', 'assets/boards/fremd.png'])).querySelector('.boards')).toBeNull();
    if (mounted) unmount(mounted);
    made?.app.stop();
    mounted = undefined;
    expect((await show(['assets/boards/skizze.ink.json'], { mode: 'web' })).querySelector('.boards')).toBeNull();
  });
});
