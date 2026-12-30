// @vitest-environment jsdom
// The finished tasks: the period and the area come from the side bar (App), a month pressed in the table replaces the
// period until another one is chosen there.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { FinishedQuery } from '../lib/api';
import { make } from '../lib/appDouble';
import FinishedView from './FinishedView.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const row = { count: 1, effort_days: 1 };
const doc = {
  kind: 'tasks.finished',
  items: [],
  total: 1,
  incomplete: [],
  stats: {
    effort_days: 1,
    without_effort: 0,
    by_area: [{ area: 'pub', ...row }],
    by_kind: [],
    by_prio: [],
    by_month: [{ month: '2026-03', ...row }],
    by_week: [{ week: '2026-03-02', ...row }],
  },
};

it('another period in the side bar takes the pressed month off, days of one\'s own included; the area is the one of the side bar', async () => {
  const m = (made = make({ token: 't' }));
  await m.app.start(null);
  m.app.setLang('en');
  m.app.capabilities = [...(m.app.capabilities ?? []), 'finished'];
  m.hub.finishedDoc = doc;
  m.app.setView('done');
  m.app.setFinishedPrefs({ preset: 'custom', from: '2026-01-01', to: '2026-06-30', step: 'month' });
  mounted = mount(FinishedView, { target: document.body, props: { app: m.app } });
  flushSync();
  const last = (): FinishedQuery => m.hub.finishedQueries.at(-1)!;
  const button = (name: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === name)!;
  await vi.waitFor(() => expect(button('2026-03')).toBeDefined());
  expect(last()).toMatchObject({ since: '2026-01-01', until: '2026-06-30' });

  button('2026-03').click();
  await vi.waitFor(() => expect(last()).toMatchObject({ since: '2026-03-01', until: '2026-03-31' }));
  m.app.setFinishedPrefs({ ...m.app.finishedPrefs, from: '2026-02-01' });
  await vi.waitFor(() => expect(last()).toMatchObject({ since: '2026-02-01', until: '2026-06-30' }));

  await vi.waitFor(() => expect(button('pub')).toBeDefined());
  button('pub').click();
  await vi.waitFor(() => expect(last().area).toBe('pub'));
  expect(m.app.doneArea).toBe('pub');
  m.app.doneArea = undefined;
  await vi.waitFor(() => expect(last().area).toBeUndefined());
});
