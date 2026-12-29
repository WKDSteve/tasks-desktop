// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
import SyncCopies from './SyncCopies.svelte';

const draw = (sync_conflicts: unknown, can = true) => {
  const target = document.createElement('div');
  const openChecks = vi.fn(async () => undefined);
  const close = vi.fn();
  const c = mount(SyncCopies, { target, props: { app: { lang: 'en', snapshot: { sync_conflicts }, can: () => can, openChecks } as never, close } });
  flushSync();
  const text = target.textContent ?? '';
  const items = target.querySelectorAll('li').length;
  const button = target.querySelector('button');
  button?.click();
  unmount(c);
  return { text, items, button, openChecks, close };
};
const copies = Array.from({ length: 7 }, (_, i) => ({ file: `a/t${i}.sync-conflict.md`, original: `a/t${i}.md`, original_there: i !== 1 }));

describe('the conflict copies behind their field in the status bar', () => {
  it('names each copy and what it was made of, five at most, the rest as a number', () => {
    const { text, items } = draw(copies);
    expect(items).toBe(5);
    expect(text).toContain('7');
    expect(text).toContain('a/t0.sync-conflict.md');
    expect(text).toContain('a/t0.md');
    expect(text).toContain('is gone');
    expect(text).toContain('2 more');
  });

  it('leads to the check, where the engine has one', () => {
    const { openChecks, close } = draw(copies);
    expect(close).toHaveBeenCalledOnce();
    expect(openChecks).toHaveBeenCalledOnce();
    expect(draw(copies, false).button).toBeNull();
  });
});
