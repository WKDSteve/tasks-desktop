// @vitest-environment jsdom
// The cards "Effort and value" and "Age of the open tasks": what a press opens is what the number said, and a number of
// nothing is no control.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { addDays } from '../lib/finished';
import StatsView from './StatsView.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

async function settle(): Promise<void> {
  await tick();
  flushSync();
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function show() {
  const m = make({ token: 't' });
  made = m;
  const day = (n: number) => addDays(m.app.today, -n);
  m.hub.doc = snapshot([
    task('pub/quick', { status: 'open', effort: 'XS', value: 5, created: day(1) }),
    task('pub/quick2', { status: 'open', effort: 'XS', value: 5, created: day(100) }),
    task('lib/big', { status: 'open', effort: 'XL', value: 2, created: day(100) }),
    task('lib/bare', { status: 'open' }),
  ]);
  await m.app.start(null);
  m.app.setLang('en');
  m.app.setView('statsfigures');
  mounted = mount(StatsView, { target: document.body, props: { app: m.app } });
  await settle();
  return m.app;
}

it('opens the tasks of a cell in the list', async () => {
  const app = await show();
  const cell = document.querySelector<HTMLButtonElement>('[data-cell="XS-5"]')!;
  expect(cell.textContent).toBe('2');
  expect(cell.getAttribute('aria-label')).toBe('Effort XS, value 5, open tasks: 2');
  expect(document.querySelectorAll('[data-card="worth"] td button')).toHaveLength(2);
  expect(document.querySelector('[data-note="worth-without"]')?.textContent).toBe('Without an effort or a value: 1');
  cell.click();
  await settle();
  expect(app.view).toBe('list');
  expect(app.shown.map((t) => t.id).sort()).toEqual(['pub/quick', 'pub/quick2']);
});

it('opens the tasks of an age in the list, within the filter that is on', async () => {
  const app = await show();
  app.filter = { ...app.filter, areas: ['pub'] };
  await settle();
  const ages = () => [...document.querySelectorAll('[data-card="age"] .total')].map((el) => el.textContent);
  expect(ages()).toEqual(['1', '0', '0', '0', '0', '1']);
  expect(document.querySelector('[data-note="age-without"]')).toBeNull();
  document.querySelector<HTMLButtonElement>('[data-age="older"]')!.click();
  await settle();
  expect(app.view).toBe('list');
  expect(app.shown.map((t) => t.id)).toEqual(['pub/quick2']);
});
