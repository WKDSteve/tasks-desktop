// @vitest-environment jsdom
// "Show CI state in testing-desktop": the button sends only commits of the form the hub takes, at most the last 20, and
// a testing-desktop that is missing or too old is said with the next step.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import Detail from './Detail.svelte';
import TestingCommits from './TestingCommits.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

function show(commits: string[]) {
  const m = (made = make({ token: 't' }));
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(TestingCommits, { target, props: { app: m.app, commits } });
  flushSync();
  const button = target.querySelector<HTMLButtonElement>('[data-testid="commits-ci"]');
  const press = async () => {
    button?.click();
    await vi.waitFor(() => {
      flushSync();
      expect(target.querySelector('[role="status"]')?.textContent).not.toBe('');
    });
    return target.querySelector('[role="status"]')?.textContent;
  };
  return { m, button, press };
}

describe('the button that shows the CI state of commits', () => {
  it('sends the commits of the right form and says that testing-desktop opens', async () => {
    const { m, press } = show(['lib.nvim@abc1234', 'a note', '--x@abc1234', '..@abc1234', 'a@abc123', 'my_app@0123456789']);
    expect(await press()).toBe('testing-desktop öffnet sich.');
    expect(m.hub.commitsShown).toEqual([['lib.nvim@abc1234', 'my_app@0123456789']]);
  });

  it('sends the last 20 of more, and says so', async () => {
    const all = Array.from({ length: 23 }, (_, i) => `a@${String(1000000 + i)}`);
    const { m, press } = show(all);
    expect(await press()).toContain('letzten 20');
    expect(m.hub.commitsShown).toEqual([all.slice(3)]);
  });

  it('is not there without a commit it can send', () => {
    expect(show(['a note']).button).toBeNull();
  });

  it.each([
    ['testing_absent', 'nicht installiert'],
    ['testing_old', 'Aktualisieren'],
    ['testing_failed', 'Von Hand starten'],
  ])('says the next step for %s', async (code, words) => {
    const { m, press } = show(['a@abc1234']);
    m.hub.commitsError = new ApiError(404, code, 'x');
    expect(await press()).toContain(words);
  });

  it('stands at a task with commits, and not in the web variant or at a task without', async () => {
    for (const [commits, web, count] of [
      [['a@abc1234'], false, 1],
      [['a@abc1234'], true, 0],
      [undefined, false, 0],
    ] as const) {
      const m = (made = make({ token: 't', ...(web ? { mode: 'web' as const } : {}) }));
      m.hub.doc = snapshot([task('pub/a', { title: 'A task', etag: 'e1', ...(commits ? { commits: [...commits] } : {}) })]);
      await m.app.start(null);
      m.app.select('pub/a');
      const target = document.createElement('div');
      document.body.append(target);
      mounted = mount(Detail, { target, props: { app: m.app } });
      const found = () => target.querySelectorAll('[data-testid="commits-ci"]').length;
      if (count) await vi.waitFor(() => expect(found()).toBe(1));
      for (let i = 0; i < 20; i += 1) {
        await tick();
        flushSync();
      }
      expect(found()).toBe(count);
      void unmount(mounted);
      mounted = undefined;
      m.app.stop();
      target.remove();
    }
  });
});
