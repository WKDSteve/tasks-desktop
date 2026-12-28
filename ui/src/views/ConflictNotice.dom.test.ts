// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import ConflictNotice from './ConflictNotice.svelte';

const draw = (sync_conflicts?: unknown) => {
  const target = document.createElement('div');
  const c = mount(ConflictNotice, { target, props: { app: { lang: 'en', snapshot: { sync_conflicts } } as never } });
  flushSync();
  const text = target.textContent ?? '';
  const items = target.querySelectorAll('li').length;
  unmount(c);
  return { text, items };
};

describe('the notice of conflict copies', () => {
  it('says nothing without a copy', () => {
    expect(draw().text.trim()).toBe('');
    expect(draw([]).text.trim()).toBe('');
  });

  it('names each copy and what it was made of, five at most, the rest as a number', () => {
    const copies = Array.from({ length: 7 }, (_, i) => ({ file: `a/t${i}.sync-conflict.md`, original: `a/t${i}.md`, original_there: i !== 1 }));
    const { text, items } = draw(copies);
    expect(items).toBe(5);
    expect(text).toContain('7');
    expect(text).toContain('a/t0.sync-conflict.md');
    expect(text).toContain('a/t0.md');
    expect(text).toContain('is gone');
    expect(text).toContain('2 more');
  });
});
