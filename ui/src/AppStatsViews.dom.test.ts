// @vitest-environment jsdom
// The statistics in the area Review, in the whole page: one tab between the acceptance and the finished tasks, their views
// as inner tabs with their hints, the tab chosen on each of them, the heading naming the family, and the cards each view
// draws; an engine without the history or the finished tasks leaves those views out.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.svelte';

vi.mock('./lib/logo', () => ({ logo: '' }));
import { make, snapshot } from './lib/appDouble';
import { task } from './lib/fixtures';
// The page loads this part on demand. Read here, its compile (seconds beside other work) is no part of a test's time.
import './views/StatsView.svelte';

let page: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (page) await unmount(page);
  made?.app.stop();
  page = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

async function start(capabilities: string[] | null): Promise<ReturnType<typeof make>> {
  // The page starts on the statistics (the view it was left on): Today needs more of a snapshot than the helper makes.
  made = make({ token: 't', prefs: new Map([['tasks-desktop.view', 'stats']]) });
  made.hub.capabilities = capabilities;
  // the whole page reads the incomplete files of the snapshot, which the helper leaves out
  made.hub.doc = { ...snapshot([task('pub/alpha', { status: 'open' }), task('pub/beta', { status: 'doing' })]), incomplete: [] };
  page = mount(App, { target: document.body, props: { app: made.app, code: null } });
  flushSync();
  for (let i = 0; i < 20 && made.app.phase !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 5));
  await tick();
  flushSync();
  return made;
}

const tabs = () => [...document.querySelectorAll<HTMLAnchorElement>('[role="tablist"] [role="tab"]')];
const names = () => tabs().map((t) => t.textContent?.trim());
const chosen = () => tabs().find((t) => t.getAttribute('aria-selected') === 'true')?.textContent?.trim();
/** The inner tabs of the page. */
const inner = () => [...document.querySelectorAll<HTMLAnchorElement>('main nav.family a')];
const cards = () => [...document.querySelectorAll<HTMLElement>('[data-card]')].map((el) => el.dataset['card']);

// The statistics are a part loaded on demand: wait for its cards.
async function drawn(): Promise<void> {
  await vi.waitFor(
    () => {
      flushSync();
      expect(cards().length).toBeGreaterThan(0);
    },
    { timeout: 5000 },
  );
}

it('stands in the area Review as one tab between the acceptance and the finished tasks', async () => {
  await start(['finished', 'history']);
  // The page starts on the overview.
  expect(document.querySelector('[data-rail="review"]')!.getAttribute('aria-current')).toBe('page');
  expect(names()).toEqual(['Abnahme', 'Statistik', 'Erledigt']);
  expect(chosen()).toBe('Statistik');
  expect(inner().map((a) => a.textContent)).toEqual(['Überblick', 'Bereiche', 'Verlauf', 'Kennzahlen']);
  // Every view carries a hint. Some come with the part loaded later: wait for them, and never take the key for a hint.
  await vi.waitFor(() => {
    flushSync();
    for (const item of [...tabs(), ...inner()]) {
      const hint = item.getAttribute('data-hint') ?? item.getAttribute('title') ?? '';
      expect(hint.length, item.textContent ?? '').toBeGreaterThan(10);
      expect(hint, item.textContent ?? '').not.toMatch(/^hint\./);
    }
  });
});

it('opens a view of the statistics with its cards, keeps their tab chosen and names the family in the heading', async () => {
  const { app } = await start(['finished', 'history']);
  inner().find((el) => el.textContent === 'Bereiche')!.click();
  flushSync();
  expect(app.view).toBe('statsareas');
  await drawn();
  expect(document.querySelector('h1')?.textContent?.trim()).toBe('Statistik: Bereiche');
  expect(cards()).toEqual(['chart', 'table']);
  expect(chosen()).toBe('Statistik');
  // Another view of the family keeps the same part: the filter stays, the cards change.
  app.setView('statsfigures');
  flushSync();
  expect(cards()).toEqual(['figures', 'worth', 'age']);
  app.setView('stats');
  flushSync();
  expect(cards()).toEqual(['chart', 'figures', 'worth', 'age', 'history', 'table']);
});

it('names the keys that go to a view in the hint of its tab, and none while the single keys are off', async () => {
  const { app } = await start(['finished', 'history']);
  const hint = (name: string) => tabs().find((t) => t.textContent?.trim() === name)?.getAttribute('data-hint') ?? '';
  await vi.waitFor(() => {
    flushSync();
    expect(hint('Abnahme')).toContain('g a');
    expect(hint('Statistik')).toContain('g s');
    expect(hint('Erledigt')).toContain('g d');
  });
  app.setShortcuts(false);
  flushSync();
  expect(hint('Erledigt').length).toBeGreaterThan(10);
  expect(hint('Erledigt')).not.toContain('g d');
});

it('leaves the history and the finished tasks out when the engine serves neither (not greyed)', async () => {
  await start([]);
  expect(names()).toEqual(['Abnahme', 'Statistik']);
  expect(inner().map((a) => a.textContent)).toEqual(['Überblick', 'Bereiche', 'Kennzahlen']);
});
