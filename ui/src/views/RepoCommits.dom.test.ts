// @vitest-environment jsdom
// The commits of the repos: the sum the person's choice of repos gives, what was left out said, and nothing for a hub
// without the route.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import RepoCommits from './RepoCommits.svelte';

let drop: (() => void) | undefined;
afterEach(() => {
  drop?.();
  drop = undefined;
  localStorage.clear();
  document.body.replaceChildren();
});

const DOC = {
  kind: 'hub.commits',
  since: '2026-03-01',
  until: '2026-03-07',
  repos: [
    { id: 'aaaaaaaa', name: 'lib', times: [1, 2, 3], truncated: false },
    { id: 'bbbbbbbb', name: 'app', times: [4], truncated: false },
  ],
  skipped: { work: 2, failed: [{ id: 'cccccccc', name: 'gone', why: 'no_folder' }] },
};

async function show(doc: unknown, before: { since: string; until: string } | null = null) {
  const m = make({ token: 't' });
  m.hub.commitDoc = doc;
  await m.app.start(null);
  await m.app.setLang('en');
  const sums: unknown[] = [];
  const root = document.createElement('div');
  document.body.append(root);
  const view = mount(RepoCommits, {
    target: root,
    props: { app: m.app, days: { since: '2026-03-01', until: '2026-03-07' }, before, figure: true, onvalue: (s: unknown) => sums.push(s) },
  });
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
  drop = () => {
    void unmount(view);
    m.app.stop();
  };
  return { m, root, sums };
}

describe('the commits of the repos of the tiles', () => {
  it('sums the repos, names what is left out and follows the choice of the person', async () => {
    const { m, root, sums } = await show(DOC);
    expect(sums.at(-1)).toEqual({ value: 4, atLeast: true });
    // Asked once for the days it was given.
    expect(m.hub.commitAsks).toEqual(['2026-03-01..2026-03-07']);
    expect(root.querySelector('[data-repo-commits-work]')!.textContent).toBe('Repos of the work left out: 2.');
    expect(root.querySelector('[data-repo-commits-failed]')!.textContent).toBe('Not read: gone (folder is gone).');
    const box = root.querySelector<HTMLInputElement>('input[data-repo="aaaaaaaa"]')!;
    box.click();
    flushSync();
    expect(sums.at(-1)).toEqual({ value: 1, atLeast: true });
    // Leaving the unreadable one out too makes the figure whole again.
    root.querySelector<HTMLInputElement>('input[data-repo="cccccccc"]')!.click();
    flushSync();
    expect(sums.at(-1)).toEqual({ value: 1, atLeast: false });
  });

  it('says in the list why a repo has no number: one with no address is not one with no commits', async () => {
    const { root } = await show({ ...DOC, skipped: { work: 0, failed: [{ id: 'dddddddd', name: 'quiet', why: 'no_author' }] } });
    const said = (id: string) => root.querySelector(`input[data-repo="${id}"]`)!.parentElement!.textContent.trim();
    expect(said('dddddddd')).toBe('quiet: no address set');
    expect(said('aaaaaaaa')).toBe('lib: 3');
  });

  it('counts a clone and its worktree once, and the worktree alone when the clone is left out', async () => {
    const twice = [
      { id: 'aaaaaaaa', name: 'lib', times: [1, 2, 3], truncated: false, repo: 'aaaaaaaa' },
      { id: 'bbbbbbbb', name: 'lib-side', times: [1, 2, 3], truncated: false, repo: 'aaaaaaaa' },
    ];
    const { root, sums } = await show({ ...DOC, repos: twice, skipped: { work: 0, failed: [] } });
    expect(sums.at(-1)).toEqual({ value: 3, atLeast: false });
    root.querySelector<HTMLInputElement>('input[data-repo="aaaaaaaa"]')!.click();
    flushSync();
    expect(sums.at(-1)).toEqual({ value: 3, atLeast: false });
  });

  it('writes the number of the span before apart from the one of this span', async () => {
    const { root } = await show(DOC, { since: '2026-02-22', until: '2026-02-28' });
    expect(root.querySelector('[data-repo-commits-figure]')!.textContent).toContain('Commits in the repos · before ≥ 4');
  });

  it('draws nothing and gives no figure with a hub that has no such route', async () => {
    const { root, sums } = await show(null);
    expect(root.querySelector('[data-repo-commits]')).toBeNull();
    expect(sums.at(-1)).toBeNull();
  });
});
