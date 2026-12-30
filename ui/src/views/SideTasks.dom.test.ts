// @vitest-environment jsdom
// The sections of the side bar of the area Tasks: the saved views with the open one marked, the areas and the tags on
// the one filter of the page.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import type { View } from '../lib/contract';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { emptySelect } from '../lib/views';
import SideTasks from './SideTasks.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const view = (id: string, title: string): View =>
  ({ id, area: 'pub', title, display: 'columns', group_by: 'status', collapsed: [], select: emptySelect(), etag: `etag-${id}` }) as View;

async function show(section: 'views' | 'areas' | 'tags', views: View[] = []) {
  made = make({ token: 't' });
  made.hub.capabilities = [...made.hub.capabilities!, 'views', 'groupings'];
  made.hub.viewList = views;
  made.hub.doc = snapshot([task('pub/a', { status: 'open', tags: ['ui'] }), task('pub/b', { status: 'open', tags: ['docs', 'ui'] }), task('lib/c', { status: 'open' })]);
  await made.app.start(null);
  made.app.setLang('en');
  await vi.waitFor(() => expect(made!.app.viewsState.doc).not.toBeNull());
  const onopened = vi.fn();
  mounted = mount(SideTasks, { target: document.body, props: { app: made.app, section, onopened } });
  flushSync();
  return { app: made.app, onopened };
}
async function settle(): Promise<void> {
  await tick();
  flushSync();
}
const row = (id: string) => document.querySelector<HTMLButtonElement>(`[data-side-row="${id}"]`)!;
const box = (name: string) => [...document.querySelectorAll('label')].find((l) => l.querySelector('.name')?.textContent === name)!.querySelector('input')!;

it('opens a saved view, marks it while it is shown, and says that one was opened, also from another one', async () => {
  const { app, onopened } = await show('views', [view('pub/one', 'One'), view('pub/two', 'Two')]);
  expect(row('pub/one').getAttribute('aria-current')).toBeNull();
  row('pub/one').click();
  await settle();
  expect(app.view).toBe('views');
  expect(row('pub/one').getAttribute('aria-current')).toBe('true');
  row('pub/two').click();
  await settle();
  expect(row('pub/one').getAttribute('aria-current')).toBeNull();
  expect(row('pub/two').getAttribute('aria-current')).toBe('true');
  expect(onopened).toHaveBeenCalledTimes(2);
  app.setView('list');
  await settle();
  expect(row('pub/two').getAttribute('aria-current')).toBeNull();
});

it('says so when there is no saved view yet', async () => {
  await show('views');
  expect(document.querySelector('.note')?.textContent).toBeTruthy();
  expect(document.querySelectorAll('button').length).toBe(0);
});

it('ticks areas and tags on the filter of the page; two tags may be asked for together', async () => {
  const areas = await show('areas');
  box('lib').click();
  await settle();
  expect(areas.app.filter.areas).toEqual(['lib']);
  void unmount(mounted!);
  areas.app.stop();
  document.body.replaceChildren();

  const { app } = await show('tags');
  box('ui').click();
  await settle();
  box('docs').click();
  await settle();
  expect(app.filter.fields.tag).toEqual(['ui', 'docs']);
  document.querySelectorAll<HTMLInputElement>('input[type="radio"]')[1]!.click();
  await settle();
  // Both of them: only one task has the two.
  expect(app.shown.map((x) => x.id)).toEqual(['pub/b']);
});

it('in the learning views the areas stand without a number of tasks, and set the same filter', async () => {
  const { app } = await show('areas');
  expect(document.querySelector('.check')!.textContent).toMatch(/\(\d+\)/);
  // An area may have learning paths and no open task.
  app.hubAreas = [...app.hubAreas, { ...app.hubAreas[0]!, name: 'study' }];
  await settle();
  expect([...document.querySelectorAll('.check .name')].map((el) => el.textContent)).not.toContain('study');
  app.setView('learn');
  await settle();
  expect([...document.querySelectorAll('.check .name')].map((el) => el.textContent)).toContain('study');
  expect(document.querySelector('.check')!.textContent).not.toMatch(/\(\d+\)/);
  expect(document.querySelector('.note')).toBeNull();
  box('lib').click();
  await settle();
  expect(app.filter.areas).toEqual(['lib']);
});
