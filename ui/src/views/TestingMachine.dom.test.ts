// @vitest-environment jsdom
// "Show test runs in testing-desktop" at a machine: the computer of the hub goes as `this`, another by its name, one
// testing-desktop does not take has no button, and a missing or too old testing-desktop is said with the next step.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make } from '../lib/appDouble';
import TestingMachine from './TestingMachine.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

function show(name: string, here = false) {
  const m = (made = make({ token: 't' }));
  mounted = mount(TestingMachine, { target: document.body, props: { app: m.app, name, here } });
  flushSync();
  const button = document.querySelector<HTMLButtonElement>('[data-testid="testing-machine"]');
  const press = async () => {
    button?.click();
    const said = () => document.querySelector('[role="status"]')?.textContent;
    await vi.waitFor(() => {
      flushSync();
      expect(said()).not.toBe('');
    });
    return said();
  };
  return { m, button, press };
}

describe('the button that shows a machine in testing-desktop', () => {
  it('names another machine as it is, and the one of the hub as testing.nvim does', async () => {
    const other = show('BOX-1');
    expect(await other.press()).toBe('testing-desktop öffnet sich.');
    expect(other.m.hub.machinesShown).toEqual(['BOX-1']);
    void unmount(mounted!);
    const own = show('My computer', true);
    await own.press();
    expect(own.m.hub.machinesShown).toEqual(['this']);
  });

  it('is not there for a name the hub would refuse', () => {
    expect(show('My computer').button).toBeNull();
  });

  it.each([
    ['testing_absent', 'nicht installiert'],
    ['testing_old', 'Aktualisieren'],
    ['testing_failed', 'Von Hand starten'],
  ])('says the next step for %s', async (code, words) => {
    const { m, press } = show('BOX-1');
    m.hub.commitsError = new ApiError(404, code, 'x');
    expect(await press()).toContain(words);
  });
});
