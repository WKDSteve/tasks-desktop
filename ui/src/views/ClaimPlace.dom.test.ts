// @vitest-environment jsdom
// The words of a claim in the detail: each part only when the claim has it, the end in local time with the engine's UTC
// in the hint, and the command of the chat onto the clipboard.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import type { TaskEntry } from '../lib/contract';
import { claimUntil } from '../lib/claims';
import ClaimPlace from './ClaimPlace.svelte';

type Claim = NonNullable<TaskEntry['claim']>;
const until = '2099-01-01T00:00:00Z';
const bare: Claim = { by: 'cdx:abc', since: '2026-01-01T00:00:00Z', until, expired: false };
const chat = 'b15f4b06-f84b-4cea-b8c6-5b79c47e7039';
const at = claimUntil(until, 'en');

let drop: (() => void) | null = null;
afterEach(() => {
  drop?.();
  drop = null;
});

function show(claim: Claim, copy: (text: string) => Promise<boolean> = async () => true): HTMLElement {
  const target = document.createElement('div');
  const view = mount(ClaimPlace, { target, props: { claim, lang: 'en', copy } });
  flushSync();
  drop = () => void unmount(view);
  return target;
}
const words = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim();

describe('the words of a claim in the detail', () => {
  it('says who and until when of an older claim, without gaps', () => {
    const el = show(bare);
    expect(words(el)).toBe(`cdx:abc · until ${at}`);
    expect(el.querySelector('time')?.getAttribute('datetime')).toBe(until);
    expect(el.querySelector('time')?.getAttribute('data-hint')).toContain(`${until} (UTC)`);
    expect(el.querySelector('button')).toBeNull();
  });

  it('says machine, place, runner, address and chat of a claim that has them', () => {
    const el = show({
      ...bare,
      host: 'STEVESPC',
      role: 'private',
      where: { repo: 'r', branch: 'b' },
      on: 'OHANA',
      ip: '100.64.0.7',
      session: { id: chat, title: 'My chat' },
    });
    expect(words(el)).toContain(`cdx:abc · STEVESPC (private) · r, branch b · until ${at} · runs on OHANA · 100.64.0.7 · chat My chat`);
  });

  it('copies the command of the chat and says how it went', async () => {
    const copied: string[] = [];
    let ok = true;
    const el = show({ ...bare, session: { id: chat } }, async (text) => {
      copied.push(text);
      return ok;
    });
    expect(words(el)).toContain('chat b15f4b06');
    const press = async (): Promise<string> => {
      el.querySelector('button')?.click();
      await new Promise((r) => setTimeout(r, 0));
      flushSync();
      return el.querySelector('[role="status"]')?.textContent ?? '';
    };
    expect(await press()).toBe('Command copied.');
    expect(copied).toEqual([`claude --resume ${chat}`]);
    ok = false;
    expect(await press()).toBe('The command could not be copied.');
  });

  it('offers no command for an id of another form', () => {
    const el = show({ ...bare, session: { id: '--print', title: 'odd' } });
    expect(words(el)).toContain('chat odd');
    expect(el.querySelector('button')).toBeNull();
  });
});
