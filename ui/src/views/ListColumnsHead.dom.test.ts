// @vitest-environment jsdom
// The head of the list measures the default widths of its columns (the values its edges tell a screen reader) after the
// list is painted, never while it is drawn: a size read there lays the new list out in the task of the key.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ListColumnsHead from './ListColumnsHead.svelte';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

describe('the head of the list', () => {
  it('reads no size while it is drawn, and the widths once the list is painted', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    const read = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, 120, 20));
    const target = document.createElement('div');
    document.body.append(target);
    const head = mount(ListColumnsHead, {
      target,
      props: { lang: 'en', columns: { id: null, meta: null }, onlive: () => undefined, oncommit: () => undefined },
    });
    flushSync();
    expect(read, 'a size read while the head is drawn').not.toHaveBeenCalled();
    const edges = () => [...target.querySelectorAll('[role="separator"]')].map((edge) => edge.getAttribute('aria-valuenow'));
    expect(edges()).toEqual(['0', '0']);

    // The frame comes: still nothing read in it (its layout is the browser's own), only after it.
    for (const run of frames.splice(0)) run(0);
    expect(read).not.toHaveBeenCalled();
    vi.runAllTimers();
    flushSync();
    expect(read).toHaveBeenCalled();
    expect(edges()).toEqual(['120', '120']);
    unmount(head);
  });

  it('reads nothing once it is gone before the list was painted', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const frames: FrameRequestCallback[] = [];
    const cancelled: number[] = [];
    vi.stubGlobal('requestAnimationFrame', (run: FrameRequestCallback) => frames.push(run));
    vi.stubGlobal('cancelAnimationFrame', (id: number) => cancelled.push(id));
    const read = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect());
    const target = document.createElement('div');
    document.body.append(target);
    const head = mount(ListColumnsHead, {
      target,
      props: { lang: 'en', columns: { id: null, meta: null }, onlive: () => undefined, oncommit: () => undefined },
    });
    flushSync();
    for (const run of frames.splice(0)) run(0);
    unmount(head);
    vi.runAllTimers();
    expect(read).not.toHaveBeenCalled();
  });
});
