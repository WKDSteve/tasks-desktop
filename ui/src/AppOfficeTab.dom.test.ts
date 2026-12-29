// @vitest-environment jsdom
// The tab Office of the menu bar, in the whole page: after View and before the learning plans, with the sections Dates,
// Remind and Create, every entry with a hint, the views gone from View (and its submenu Time), the dot of the view
// shown, and the engine without meetings: no Meetings, no "New meeting", the rest stays.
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

async function start(capabilities: string[] | null, view = 'today'): Promise<ReturnType<typeof make>> {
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

const trigger = (id: string) => document.querySelector<HTMLButtonElement>(`button.mb-trigger[data-for="${id}"]`);
const open = (id: string): HTMLElement => {
  trigger(id)!.click();
  flushSync();
  return document.querySelector<HTMLElement>(`[role="menu"][data-menu="${id}"]`)!;
};
const labels = (menu: HTMLElement) => [...menu.querySelectorAll('.mb-item .mb-text')].map((el) => el.textContent);

it('stands between View and the learning plans with its sections, and View has no Time submenu', async () => {
  await start(['paths', 'path', 'meetings', 'meeting', 'meeting_ops']);
  expect([...document.querySelectorAll<HTMLButtonElement>('button.mb-trigger')].map((b) => b.dataset.for)).toEqual(['tasks', 'project', 'view', 'plan', 'check', 'office', 'learn', 'options', 'help']);
  const office = open('office');
  expect(trigger('office')!.textContent).toBe('Office');
  expect(labels(office)).toEqual(['Meetings', 'Zeit', 'Erinnerungen', 'Neues Meeting ...']);
  expect([...office.querySelectorAll('[role="group"]')].length).toBe(3);
  expect(office.textContent).toContain('Termine');
  expect(office.textContent).toContain('Erinnern');
  expect(office.textContent).toContain('Anlegen');
  expect(office.querySelector<HTMLAnchorElement>('[href*="#view=meetings"]')).not.toBeNull();
  // Every entry has its hint (the tooltip of the menu), some once the part loaded after the start is there; never the
  // key in its place (before, the key "hint.item.nav.meetings" stood in until then, and passed for a hint).
  await vi.waitFor(() => {
    for (const item of office.querySelectorAll('.mb-item')) {
      const hint = item.getAttribute('data-hint') ?? item.getAttribute('title') ?? '';
      expect(hint.length, item.textContent ?? '').toBeGreaterThan(10);
      expect(hint, item.textContent ?? '').not.toMatch(/^hint\./);
    }
  });
  const view = open('view');
  expect(labels(view)).not.toContain('Kalender');
  expect(labels(view)).not.toContain('Zeit');
  const project = open('project');
  expect(labels(project)).not.toContain('Neues Meeting ...');
});

it('carries the dot and the name of the view shown', async () => {
  const { app } = await start(['meetings', 'meeting', 'meeting_ops']);
  expect(trigger('office')!.hasAttribute('aria-label')).toBe(false);
  [...open('office').querySelectorAll<HTMLElement>('.mb-item')].find((el) => el.querySelector('.mb-text')?.textContent === 'Zeit')!.click();
  flushSync();
  expect(app.view).toBe('calendar');
  expect(trigger('office')!.getAttribute('aria-label')).toBe('Office, aktuell: Zeit: Kalender');
  expect(trigger('view')!.hasAttribute('aria-label')).toBe(false);
});

it('shows the calendars and the timeline as inner tabs, the address of each on its own, and keeps the one entry checked', async () => {
  // not from Today, which needs more of a snapshot than the helper makes
  const { app } = await start([], 'timeline');
  const strip = document.querySelector<HTMLElement>('main nav.family')!;
  expect(strip.getAttribute('aria-label')).toBe('Zeit');
  const links = [...strip.querySelectorAll('a')];
  expect(links.map((a) => a.textContent)).toEqual(['Kalender', 'Tasks-Kalender', 'Zeitleiste']);
  expect(links.map((a) => a.getAttribute('aria-current'))).toEqual([null, null, 'page']);
  expect(links.map((a) => a.getAttribute('href')!.replace(/^.*#/, '#'))).toEqual(['#view=calendar', '#view=taskcalendar', '#view=timeline']);
  expect(document.querySelector('h1')?.textContent?.trim()).toBe('Zeit: Zeitleiste');
  // the link stays the same element, so the focus stays on it
  links[1]!.focus();
  links[1]!.click();
  flushSync();
  expect(app.view).toBe('taskcalendar');
  expect(document.activeElement).toBe(links[1]);
  const entry = [...open('office').querySelectorAll<HTMLElement>('.mb-item')].find((el) => el.querySelector('.mb-text')?.textContent === 'Zeit')!;
  expect(entry.getAttribute('aria-checked')).toBe('true');
  // a view that stands alone has no strip
  app.setView('reminders');
  flushSync();
  expect(document.querySelector('main nav.family')).toBeNull();
});

it('leaves Meetings and the new meeting out without meetings in the engine, not greyed', async () => {
  await start([]);
  expect(labels(open('office'))).toEqual(['Zeit', 'Erinnerungen']);
});

it('greys the new meeting when the engine reads meetings but cannot make them', async () => {
  await start(['meetings', 'meeting']);
  const item = [...open('office').querySelectorAll<HTMLElement>('.mb-item')].find((el) => el.querySelector('.mb-text')?.textContent === 'Neues Meeting ...')!;
  expect(item.getAttribute('aria-disabled') === 'true' || item.hasAttribute('disabled')).toBe(true);
});

it('offers the contacts under People and "New contact ..." under Create when the engine reads contacts, and neither without', async () => {
  await start(['meetings', 'meeting', 'meeting_ops', 'contacts', 'contact']);
  const office = open('office');
  expect(labels(office)).toEqual(['Meetings', 'Zeit', 'Erinnerungen', 'Kontakte', 'Neues Meeting ...', 'Neuer Kontakt ...']);
  expect(office.textContent).toContain('Leute');
  expect(office.querySelector<HTMLAnchorElement>('[href*="#view=contacts"]')).not.toBeNull();
  for (const item of office.querySelectorAll('.mb-item')) expect((item.getAttribute('data-hint') ?? item.getAttribute('title') ?? '').length, item.textContent ?? '').toBeGreaterThan(10);
});

it('offers the import and the export of contacts under Create, each with a hint, only where the engine has them', async () => {
  await start(['meetings', 'meeting', 'meeting_ops', 'contacts', 'contact', 'contacts_import', 'contacts_export']);
  const office = open('office');
  expect(labels(office)).toEqual([
    'Meetings',
    'Zeit',
    'Erinnerungen',
    'Kontakte',
    'Neues Meeting ...',
    'Neuer Kontakt ...',
    'Kontakte importieren ...',
    'Kontakte exportieren ...',
  ]);
  for (const item of office.querySelectorAll('.mb-item')) expect((item.getAttribute('data-hint') ?? item.getAttribute('title') ?? '').length, item.textContent ?? '').toBeGreaterThan(10);
  const importItem = [...office.querySelectorAll<HTMLElement>('.mb-item')].find((x) => x.textContent?.includes('Kontakte importieren'));
  importItem!.click();
  flushSync();
  expect(made!.app.contactsIo).toBe('import');
});

it('has no contacts without the capability', async () => {
  await start(['meetings', 'meeting', 'meeting_ops']);
  const office = open('office');
  expect(labels(office)).not.toContain('Kontakte');
  expect(labels(office)).not.toContain('Neuer Kontakt ...');
});
