// @vitest-environment jsdom
// The message at the bottom right goes away by itself after the time chosen in Options (`App.toastHide`), waits while
// the pointer is on it or the focus is in it, and stays when "not by themselves" is chosen. The choice is kept.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TOAST_HIDE_DEFAULT, parseToastHide } from '../lib/app.svelte';
import { make } from '../lib/appDouble';
import Toast from './Toast.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

function page(prefs = new Map<string, string>()): Made {
  const m = make({ prefs });
  made = m;
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(Toast, { target, props: { app: m.app } });
  flushSync();
  return m;
}

const shown = (): string => document.querySelector('.toast')?.textContent ?? '';

beforeEach(() => vi.useFakeTimers());

afterEach(async () => {
  made?.app.stop();
  if (mounted) await unmount(mounted);
  mounted = undefined;
  made = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('an error message stays until closed', () => {
  it('stays while the switch is on (as the page comes), a success still goes', () => {
    const m = page();
    expect(m.app.toastErrorsStay).toBe(true);
    m.app.say('error', 'write.failed', { code: 'x' });
    flushSync();
    vi.advanceTimersByTime(120_000);
    flushSync();
    expect(m.app.toast?.kind).toBe('error');
    m.app.say('ok', 'write.saved');
    flushSync();
    vi.advanceTimersByTime(TOAST_HIDE_DEFAULT * 1000 + 100);
    flushSync();
    expect(m.app.toast).toBeNull();
  });

  it('goes after the time like any other once the switch is off, and the choice is kept', () => {
    const m = page();
    m.app.say('error', 'write.failed', { code: 'x' });
    flushSync();
    m.app.setToastErrorsStay(false);
    flushSync();
    expect(m.prefs.get('tasks-desktop.toast-errors-stay')).toBe('off');
    vi.advanceTimersByTime(TOAST_HIDE_DEFAULT * 1000 + 100);
    flushSync();
    expect(m.app.toast).toBeNull();
    m.app.setToastErrorsStay(true);
    expect(m.prefs.get('tasks-desktop.toast-errors-stay')).toBe('on');
  });
});

describe('the toast goes away by itself', () => {
  it('after 5 seconds by default', () => {
    const m = page();
    expect(m.app.toastHide).toBe(TOAST_HIDE_DEFAULT);
    m.app.say('ok', 'write.saved');
    flushSync();
    expect(shown()).not.toBe('');
    vi.advanceTimersByTime(4900);
    flushSync();
    expect(m.app.toast).not.toBeNull();
    vi.advanceTimersByTime(200);
    flushSync();
    expect(m.app.toast).toBeNull();
    expect(shown()).toBe('');
  });

  it('a newer message has a time of its own', () => {
    const m = page(new Map([['tasks-desktop.toast-errors-stay', 'off']]));
    m.app.say('ok', 'write.saved');
    flushSync();
    vi.advanceTimersByTime(4000);
    m.app.say('error', 'write.failed', { code: 'x' });
    flushSync();
    vi.advanceTimersByTime(4000);
    flushSync();
    expect(m.app.toast?.kind).toBe('error');
    vi.advanceTimersByTime(1100);
    flushSync();
    expect(m.app.toast).toBeNull();
  });

  it('waits while the pointer is on it and starts again once it left', () => {
    const m = page();
    m.app.say('ok', 'write.saved');
    flushSync();
    const place = document.querySelector('.toast-place')!;
    place.dispatchEvent(new Event('pointerenter'));
    flushSync();
    vi.advanceTimersByTime(20_000);
    flushSync();
    expect(m.app.toast).not.toBeNull();
    place.dispatchEvent(new Event('pointerleave'));
    flushSync();
    vi.advanceTimersByTime(5100);
    flushSync();
    expect(m.app.toast).toBeNull();
  });

  it('waits while the focus is in it', () => {
    const m = page();
    m.app.say('ok', 'write.saved');
    flushSync();
    document.querySelector<HTMLButtonElement>('.toast button')!.focus();
    flushSync();
    vi.advanceTimersByTime(20_000);
    flushSync();
    expect(m.app.toast).not.toBeNull();
  });

  it('stays when "not by themselves" is chosen, and the choice is kept', () => {
    const m = page();
    m.app.setToastHide(0);
    expect(m.prefs.get('tasks-desktop.toast-hide')).toBe('0');
    m.app.say('ok', 'write.saved');
    flushSync();
    vi.advanceTimersByTime(120_000);
    flushSync();
    expect(m.app.toast).not.toBeNull();
  });

  it('stands at the right, and at the left where it is asked to (the task float, whose right holds Done)', () => {
    page();
    expect(document.querySelector('.toast-place')?.classList.contains('right')).toBe(true);
    const target = document.createElement('div');
    document.body.append(target);
    const left = mount(Toast, { target, props: { app: made!.app, side: 'left' } });
    flushSync();
    expect(target.querySelector('.toast-place')?.classList.contains('right')).toBe(false);
    void unmount(left);
  });

  it('takes the kept time, and the default for a value that is not a choice', () => {
    expect(page(new Map([['tasks-desktop.toast-hide', '10']])).app.toastHide).toBe(10);
    expect(parseToastHide('7')).toBe(TOAST_HIDE_DEFAULT);
    expect(parseToastHide('')).toBe(TOAST_HIDE_DEFAULT);
    expect(parseToastHide('0')).toBe(0);
  });
});
