// @vitest-environment jsdom
// The areas of the rail and the tabs of each, in the whole page: what the engine does not serve is missing and not
// greyed, every tab has its hint, the rare views stand under "More", an area opens on the view left there last, and what
// is made in an area stands as a button beside its tabs and in the menu Work. The table is shellAreas.ts.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App.svelte';

vi.mock('./lib/logo', () => ({ logo: '' }));
import { make, snapshot } from './lib/appDouble';

let page: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (page) await unmount(page);
  made?.app.stop();
  page = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

async function start(capabilities: string[] | null, view = 'reminders'): Promise<ReturnType<typeof make>> {
  // not on Today, which needs more of a snapshot than the helper makes
  made = make({ token: 't', prefs: new Map([['tasks-desktop.view', view]]) });
  made.hub.capabilities = capabilities;
  // the page reads the incomplete files of the snapshot, which the helper leaves out
  made.hub.doc = { ...snapshot([]), incomplete: [] };
  page = mount(App, { target: document.body, props: { app: made.app, code: null } });
  flushSync();
  // Up to 2 s: with contacts the page reads more before it is ready, and a quick run beside other work is slow.
  for (let i = 0; i < 400 && made.app.phase !== 'ready'; i += 1) await new Promise((r) => setTimeout(r, 5));
  expect(made.app.phase).toBe('ready');
  await tick();
  flushSync();
  return made;
}

const texts = (els: Iterable<Element>) => [...els].map((el) => el.textContent?.trim());
const rail = () => [...document.querySelectorAll<HTMLElement>('[data-rail]')];
const area = (id: string) => document.querySelector<HTMLElement>(`[data-rail="${id}"]`);
const tabs = () => [...document.querySelectorAll<HTMLAnchorElement>('[role="tablist"] [role="tab"]')];
const chosen = () => texts(tabs().filter((t) => t.getAttribute('aria-selected') === 'true'));
const maker = () => document.querySelector<HTMLButtonElement>('[data-new-here]');
const press = (el: HTMLElement | null | undefined): void => {
  el!.click();
  flushSync();
};
const more = () => {
  const button = document.querySelector<HTMLElement>('[data-pop="more-views"] > button');
  if (!button) return [];
  press(button);
  const names = texts(document.querySelectorAll('[data-pop="more-views"] a'));
  press(button);
  return names;
};
const menu = (id: string): HTMLElement[] => {
  press(document.querySelector<HTMLElement>(`button.mb-trigger[data-for="${id}"]`));
  return [...document.querySelectorAll<HTMLElement>(`[role="menu"][data-menu="${id}"] .mb-item`)];
};
const entry = (items: HTMLElement[], text: string) => items.find((el) => el.querySelector('.mb-text')?.textContent === text);

const ALL = ['paths', 'path', 'meetings', 'meeting', 'meeting_ops', 'contacts', 'contact', 'checklists', 'checklist', 'reports', 'report'];

it('shows every area the engine serves, and the menu bar holds actions only', async () => {
  await start(ALL);
  expect(rail().map((el) => el.dataset['rail'])).toEqual(['tasks', 'plan', 'review', 'office', 'lists', 'documents', 'learning']);
  expect(texts(document.querySelectorAll('button.mb-trigger'))).toEqual(['Arbeit', 'Projekt', 'Optionen', 'Hilfe']);
  for (const id of ['tasks', 'project', 'options', 'help']) {
    for (const item of menu(id)) expect(item.getAttribute('href') ?? '', item.textContent ?? '').not.toContain('#view=');
  }
});

it('leaves an area without a view out, not greyed; the page Look up keeps the area Documents', async () => {
  await start([]);
  expect(rail().map((el) => el.dataset['rail'])).toEqual(['tasks', 'plan', 'review', 'office', 'documents']);
  expect(texts(tabs())).toEqual(['Zeit', 'Erinnerungen']);
  press(area('documents'));
  expect(texts(tabs())).toEqual(['Nachschlagen']);
});

it('marks the area and the tab of the view shown, each tab a link with its address and its hint', async () => {
  const { app } = await start(ALL);
  expect(rail().filter((el) => el.getAttribute('aria-current') === 'page').map((el) => el.dataset['rail'])).toEqual(['office']);
  expect(texts(tabs())).toEqual(['Zeit', 'Meetings', 'Erinnerungen', 'Kontakte']);
  expect(chosen()).toEqual(['Erinnerungen']);
  expect(tabs().map((t) => t.getAttribute('href')!.replace(/^.*#/, '#'))).toEqual(['#view=calendar', '#view=meetings', '#view=reminders', '#view=contacts']);
  // Some hints come with the part loaded after the start: wait for them, and never take the key for a hint.
  await vi.waitFor(() => {
    flushSync();
    for (const tab of tabs()) {
      const hint = tab.getAttribute('data-hint') ?? '';
      expect(hint.length, tab.textContent ?? '').toBeGreaterThan(10);
      expect(hint, tab.textContent ?? '').not.toMatch(/^hint\./);
    }
  });
  press(tabs()[0]);
  expect(app.view).toBe('calendar');
  expect(chosen()).toEqual(['Zeit']);
});

it('keeps the tab of a family chosen on each of its inner tabs, the address of each on its own', async () => {
  const { app } = await start([], 'timeline');
  const strip = document.querySelector<HTMLElement>('main nav.family')!;
  expect(strip.getAttribute('aria-label')).toBe('Zeit');
  const links = [...strip.querySelectorAll('a')];
  expect(texts(links)).toEqual(['Kalender', 'Tasks-Kalender', 'Zeitleiste']);
  expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, null, 'page']);
  expect(links.map((a) => a.getAttribute('href')!.replace(/^.*#/, '#'))).toEqual(['#view=calendar', '#view=taskcalendar', '#view=timeline']);
  expect(document.querySelector('h1')?.textContent?.trim()).toBe('Zeit: Zeitleiste');
  // the link stays the same element, so the focus stays on it
  links[1]!.focus();
  press(links[1]);
  expect(app.view).toBe('taskcalendar');
  expect(document.activeElement).toBe(links[1]);
  expect(chosen()).toEqual(['Zeit']);
  // a view that stands alone has no strip
  app.setView('reminders');
  flushSync();
  expect(document.querySelector('main nav.family')).toBeNull();
});

it('puts the rare views under More, and one of them last among the tabs while it is shown', async () => {
  const { app } = await start(['paths', 'path'], 'paths');
  expect(texts(tabs())).toEqual(['Übersicht', 'Lernpfade', 'Kompetenzkarte']);
  expect(more()).toEqual(['Lern-Statistik']);
  app.setView('learnstats');
  flushSync();
  expect(texts(tabs())).toEqual(['Übersicht', 'Lernpfade', 'Kompetenzkarte', 'Lern-Statistik']);
  expect(chosen()).toEqual(['Lern-Statistik']);
  expect(more()).toEqual([]);
});

it('opens an area on the view left there last', async () => {
  const { app } = await start(ALL, 'paths');
  press(area('office'));
  expect(app.view).toBe('calendar');
  expect(area('learning')!.getAttribute('href')).toContain('#view=paths');
  press(area('learning'));
  expect(app.view).toBe('paths');
});

it('makes in the area what its tab shows: a meeting, a contact, and nothing on the reminders', async () => {
  const { app } = await start(ALL, 'meetings');
  expect(maker()!.textContent).toContain('Neues Meeting');
  press(maker());
  expect(app.meetingDraft).not.toBeNull();
  app.closeMeetingForm();
  app.setView('contacts');
  flushSync();
  expect(maker()!.textContent).toContain('Neuer Kontakt');
  press(maker());
  expect(app.contactDraft).not.toBeNull();
  app.closeContactForm();
  app.setView('reminders');
  flushSync();
  expect(maker()).toBeNull();
});

it('has the same in the menu Work, each entry with a hint, and none the engine does not serve', async () => {
  await start(ALL);
  const names = ['Neues Meeting ...', 'Neuer Kontakt ...', 'Neue Liste'];
  const items = menu('tasks');
  await vi.waitFor(() => {
    flushSync();
    for (const name of names) expect((entry(items, name)?.getAttribute('data-hint') ?? '').length, name).toBeGreaterThan(10);
  });
});

it('leaves what the engine does not serve out of the menu Work, and greys a meeting it reads but cannot make', async () => {
  await start(['meetings', 'meeting'], 'meetings');
  const items = menu('tasks');
  expect(entry(items, 'Neuer Kontakt ...')).toBeUndefined();
  expect(entry(items, 'Neue Liste')).toBeUndefined();
  const meeting = entry(items, 'Neues Meeting ...')!;
  expect(meeting.getAttribute('aria-disabled') === 'true' || meeting.hasAttribute('disabled')).toBe(true);
  expect(maker()).toBeNull();
});

it('offers the import and the export of contacts behind a button on their tab, only where the engine has them', async () => {
  const { app } = await start([...ALL, 'contacts_import', 'contacts_export'], 'contacts');
  const button = document.querySelector<HTMLElement>('[data-pop="contacts-files"] > button');
  press(button);
  expect(document.querySelector('[data-contacts-export]')?.textContent).toBe('Kontakte exportieren ...');
  press(document.querySelector<HTMLElement>('[data-contacts-import]'));
  expect(app.contactsIo).toBe('import');
  app.closeContactsIo();
  app.setView('meetings');
  flushSync();
  expect(document.querySelector('[data-pop="contacts-files"]')).toBeNull();
});

it('has no button for the files of contacts without the capability', async () => {
  await start(ALL, 'contacts');
  expect(document.querySelector('[data-pop="contacts-files"]')).toBeNull();
});
