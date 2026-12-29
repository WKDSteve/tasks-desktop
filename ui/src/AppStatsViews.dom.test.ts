// @vitest-environment jsdom
// The statistics in the tab Check, in the whole page: one entry between the acceptance and the finished tasks, its views
// as inner tabs with their hints, the dot of the view shown, the heading naming the family, and the cards each view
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

const trigger = (id: string) => document.querySelector<HTMLButtonElement>(`button.mb-trigger[data-for="${id}"]`);
const open = (id: string): HTMLElement => {
  trigger(id)!.click();
  flushSync();
  return document.querySelector<HTMLElement>(`[role="menu"][data-menu="${id}"]`)!;
};
const labels = (menu: HTMLElement) => [...menu.querySelectorAll('.mb-item .mb-text')].map((el) => el.textContent);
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

it('stands in Check as one entry between the acceptance and the finished tasks', async () => {
  await start(['finished', 'history']);
  // The page starts on the overview: the tab carries the dot and says the view.
  expect(trigger('check')!.textContent).toBe('●Prüfen');
  expect(trigger('check')!.getAttribute('aria-label')).toBe('Prüfen, aktuell: Statistik: Überblick');
  const tab = open('check');
  expect(labels(tab)).toEqual(['Abnahme', 'Statistik', 'Erledigt', 'Exportieren']);
  expect(inner().map((a) => a.textContent)).toEqual(['Überblick', 'Bereiche', 'Verlauf', 'Kennzahlen']);
  expect(tab.textContent).toContain('Zurückblicken');
  expect(tab.querySelector<HTMLAnchorElement>('[href*="#view=stats"]')).not.toBeNull();
  // Every view carries a hint (the submenu Export has its own test, its hint comes with the part loaded later).
  // Some come with that part: wait for them, and never take the key for a hint.
  await vi.waitFor(() => {
    for (const item of [...tab.querySelectorAll('.mb-item:not(.mb-parent)'), ...inner()]) {
      const hint = item.getAttribute('data-hint') ?? item.getAttribute('title') ?? '';
      expect(hint.length, item.textContent ?? '').toBeGreaterThan(10);
      expect(hint, item.textContent ?? '').not.toMatch(/^hint\./);
    }
  });
  expect(trigger('eval')).toBeNull();
});

it('opens a view of the statistics with its cards, carries the dot and names the family in the heading', async () => {
  const { app } = await start(['finished', 'history']);
  inner().find((el) => el.textContent === 'Bereiche')!.click();
  flushSync();
  expect(app.view).toBe('statsareas');
  await drawn();
  expect(document.querySelector('h1')?.textContent?.trim()).toBe('Statistik: Bereiche');
  expect(cards()).toEqual(['chart', 'table']);
  expect(trigger('check')!.getAttribute('aria-label')).toBe('Prüfen, aktuell: Statistik: Bereiche');
  // Another view of the family keeps the same part: the filter stays, the cards change.
  app.setView('statsfigures');
  flushSync();
  expect(cards()).toEqual(['figures']);
  app.setView('stats');
  flushSync();
  expect(cards()).toEqual(['chart', 'figures', 'history', 'table']);
});

it('shows the keys that go to a view on the right of its entry, and none while the single keys are off', async () => {
  const { app } = await start(['finished', 'history']);
  const keysOf = (tab: HTMLElement) =>
    Object.fromEntries([...tab.querySelectorAll('.mb-item:not(.mb-parent)')].map((el) => [el.querySelector('.mb-text')?.textContent, el.querySelector('.mb-keys')?.textContent ?? null]));
  const tab = open('check');
  expect(keysOf(tab)).toEqual({ Abnahme: 'g a', Statistik: 'g s', Erledigt: 'g d' });
  app.setShortcuts(false);
  flushSync();
  expect(tab.querySelectorAll('.mb-keys')).toHaveLength(0);
  expect(labels(tab)).toContain('Erledigt');
});

it('leaves the history and the finished tasks out when the engine serves neither (not greyed)', async () => {
  await start([]);
  expect(labels(open('check'))).toEqual(['Abnahme', 'Statistik', 'Exportieren']);
  expect(inner().map((a) => a.textContent)).toEqual(['Überblick', 'Bereiche', 'Kennzahlen']);
});
