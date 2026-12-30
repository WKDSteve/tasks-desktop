// @vitest-environment jsdom
// The sections of the side bar of the area Review: what they hold depends on the view beside them, and they set what
// that view asks for.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import SideReview from './SideReview.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function show(view: string, section: 'period' | 'cut' | 'areas') {
  made = make({ token: 't' });
  made.hub.doc = snapshot([task('pub/a', { status: 'open' }), task('lib/b', { status: 'open' })]);
  await made.app.start(null);
  made.app.setLang('en');
  made.app.capabilities = [...(made.app.capabilities ?? []), 'finished', 'decisions'];
  made.app.setView(view as typeof made.app.view);
  mounted = mount(SideReview, { target: document.body, props: { app: made.app, section } });
  flushSync();
  return made.app;
}
async function settle(): Promise<void> {
  await tick();
  flushSync();
}
function pick(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
const row = (id: string) => document.querySelector<HTMLButtonElement>(`[data-side-row="${id}"]`)!;
const marked = () => [...document.querySelectorAll<HTMLElement>('[aria-current]')].map((el) => el.dataset['sideRow']);

it('the statistics: the period of the history with its own days, and the field they are cut up by', async () => {
  const app = await show('stats', 'period');
  expect(document.querySelectorAll('input[type="date"]').length).toBe(0);
  pick(document.querySelector('[data-history-period]')!, 'custom');
  await settle();
  expect(app.statsHistory.period).toBe('custom');
  expect(document.querySelectorAll('input[type="date"]').length).toBe(2);
});

it('the cut sets the field and keeps the order', async () => {
  const app = await show('stats', 'cut');
  const sort = app.statsSort;
  document.querySelector<HTMLButtonElement>('[data-dim="kind"]')!.click();
  await settle();
  expect([app.statsDim, app.statsSort]).toEqual(['kind', sort]);
  expect(document.querySelector('[data-dim="kind"]')!.getAttribute('aria-pressed')).toBe('true');
});

it('the statistics tick the areas of the one filter', async () => {
  const app = await show('stats', 'areas');
  document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
  await settle();
  expect(app.filter.areas.length).toBe(1);
  expect(app.doneArea).toBeUndefined();
});

it('the finished tasks ask for one area or all, not for the areas of the filter', async () => {
  const app = await show('done', 'areas');
  expect(marked()).toEqual(['']);
  row('pub').click();
  await settle();
  expect([app.doneArea, app.filter.areas]).toEqual(['pub', []]);
  expect(marked()).toEqual(['pub']);
  row('').click();
  await settle();
  expect(app.doneArea).toBeUndefined();
});

it('the decisions offer the areas that have one, with how many are open, and the chosen one although it has none', async () => {
  const app = await show('decisions', 'areas');
  app.decisionsOpen = { lib: 2 };
  await settle();
  expect([...document.querySelectorAll('[data-side-row]')].map((el) => el.textContent)).toEqual(['All areas', 'lib (2)']);
  row('lib').click();
  app.decisionsOpen = {};
  await settle();
  expect(marked()).toEqual(['lib']);
  expect(row('lib').textContent).toBe('lib (0)');
});
