// @vitest-environment jsdom
// The note of a calendar entry: read as Markdown with links that open their target, one press makes it the field, and
// the entries of the calendar and of Worktime say that they have one, and how many attachments. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { TimeEntryItem } from '../lib/contract';
import { task } from '../lib/fixtures';
import { formOf, layoutEntries } from '../lib/timeEntries';
import TimeEntryDialog from './TimeEntryDialog.svelte';
import TimeGrid from './TimeGrid.svelte';
import WorktimeMonth from './WorktimeMonth.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

const NOW = new Date('2026-11-20T10:00:00').getTime();
const DAY = '2026-11-20';
const NOTE = [
  '**Prepared** the call',
  '[the call](../MEETINGS/call.md), [the task](../../pub/ROADMAP/tasks/a.md), [an old one](../../pub/ROADMAP/tasks/gone.md)',
  '[the report](../../pub/ROADMAP/reports/2026-11-01_run.md), [the slides](../MEETINGS/call/assets/slides.pdf), [the page](https://example.org/x)',
].join('\n');

const entry = (n: number, note?: string): TimeEntryItem =>
  ({
    id: `Zeit/${DAY}#${n}`,
    day: `Zeit/${DAY}`,
    area: 'Zeit',
    date: DAY,
    all_day: false,
    start: '09:00',
    end: '10:00',
    minutes: 60,
    counted: 60,
    type: 'work',
    title: `Block ${n}`,
    tags: [],
    edited: false,
    etag: 'sha256:0123456789abcdef',
    ...(note === undefined ? {} : { note }),
  }) as TimeEntryItem;

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function start(caps: string[] = []): Promise<HTMLElement> {
  made = make({ token: 't', now: NOW });
  made.hub.capabilities = ['time_entries', 'time_ops', 'meetings', 'meeting', 'reports', 'report', 'task_finished', ...caps];
  made.hub.doc = snapshot([task('pub/a')]);
  await made.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  return root;
}

async function form(note?: string): Promise<HTMLElement> {
  const root = await start();
  const item = entry(1, note);
  made!.app.openTimeEntry(formOf(item), item);
  mounted = mount(TimeEntryDialog, { target: root, props: { app: made!.app } });
  await vi.waitFor(() => {
    flushSync();
    if (note !== undefined && root.querySelector('[data-time-note-text] a') === null) throw new Error('not drawn yet');
  });
  await settle();
  return root;
}

const link = (root: HTMLElement, text: string): HTMLAnchorElement | undefined =>
  [...root.querySelectorAll<HTMLAnchorElement>('[data-time-note-text] a')].find((a) => a.textContent?.trim() === text);
const press = (el: HTMLElement | null | undefined): void => {
  el!.click();
  flushSync();
};

describe('the note in the form of an entry', () => {
  it('reads as Markdown, and what the page cannot open stays text', async () => {
    const root = await form(NOTE);
    expect(root.querySelector('[data-time-note]')).toBeNull();
    const text = root.querySelector('[data-time-note-text]')!;
    expect(text.querySelector('strong')?.textContent).toBe('Prepared');
    expect(text.querySelectorAll('br')).toHaveLength(2);
    expect(text.textContent).toContain('the slides');
    expect(link(root, 'the slides')).toBeUndefined();
    const web = link(root, 'the page')!;
    expect([web.href, web.target, web.rel]).toEqual(['https://example.org/x', '_blank', 'noopener noreferrer nofollow']);
  });

  it('opens a meeting and a task over the form, which stays', async () => {
    const root = await form(NOTE);
    press(link(root, 'the call'));
    expect(made!.app.meetingOpen).toBe('Zeit/call');
    press(link(root, 'the task'));
    expect([made!.app.selectedId, made!.app.peeking]).toEqual(['pub/a', true]);
    press(link(root, 'an old one'));
    await settle();
    expect(made!.hub.finishedTaskAsked).toEqual(['pub/gone']);
    expect(made!.app.timeDraft).not.toBeNull();
  });

  it('goes to a view and closes the form, but asks first when something is not saved', async () => {
    const root = await form(NOTE);
    const title = root.querySelector<HTMLInputElement>('[data-time-title]')!;
    title.value = 'Changed';
    title.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    press(link(root, 'the report'));
    expect(made!.app.timeDraft).not.toBeNull();
    const ask = root.querySelector('.leave-ask')!;
    press(ask.querySelectorAll('button')[1]);
    expect(root.querySelector('.leave-ask')).toBeNull();
    expect(made!.app.reportChoice).toBe('');
    press(link(root, 'the report'));
    press(root.querySelector<HTMLButtonElement>('.leave-ask button'));
    expect(made!.app.timeDraft).toBeNull();
    expect(made!.app.reportChoice).toBe('pub/2026-11-01_run');
  });

  it('goes at once when nothing was changed', async () => {
    const root = await form(NOTE);
    press(link(root, 'the report'));
    expect([made!.app.timeDraft, made!.app.reportChoice]).toEqual([null, 'pub/2026-11-01_run']);
  });

  it('becomes the field with one press, focused, with the text as written', async () => {
    const root = await form(NOTE);
    press(root.querySelector<HTMLButtonElement>('[data-time-note-edit]'));
    await settle();
    const field = root.querySelector<HTMLTextAreaElement>('[data-time-note]')!;
    expect(field.value).toBe(NOTE);
    expect(document.activeElement).toBe(field);
    expect(root.querySelector('[data-time-note-text]')).toBeNull();
  });

  it('is the field at once without a note, and grows with its text where the browser does not do it', async () => {
    vi.spyOn(CSS, 'supports').mockReturnValue(false);
    const root = await form();
    const field = root.querySelector<HTMLTextAreaElement>('[data-time-note]')!;
    Object.defineProperty(field, 'scrollHeight', { value: 180, configurable: true });
    field.value = 'a\nb\nc\nd';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    expect(field.style.height).toBe('180px');
  });
});

describe('an entry with a note', () => {
  it('is marked in the month of Worktime, in words for a screen reader', async () => {
    const root = await start();
    const DAYS = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
    mounted = mount(WorktimeMonth, { target: root, props: { app: made!.app, days: DAYS, items: [entry(1, 'x'), entry(2)], onday: () => undefined } });
    await settle();
    const block = (n: number): HTMLElement => root.querySelector<HTMLElement>(`[data-time-entry="Zeit/${DAY}#${n}"]`)!;
    expect(block(1).getAttribute('aria-label')).toContain('mit Notiz');
    expect(block(1).textContent).toContain('≡');
    expect(block(2).getAttribute('aria-label')).not.toContain('mit Notiz');
    expect(block(2).textContent).not.toContain('≡');
  });
});

describe('an entry with attachments', () => {
  const DAYS = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
  const files = (n: number): TimeEntryItem['assets'] =>
    Array.from({ length: n }, (_, i) => ({ name: `shot-${i}.png`, kind: 'image', link: `Zeit/TIME/assets/a1/image/shot-${i}.png` }));
  const ITEMS = [{ ...entry(1, 'x'), assets: files(2) }, { ...entry(2), assets: files(1) }, { ...entry(3), assets: [] }];
  const block = (root: HTMLElement, n: number): HTMLElement => root.querySelector<HTMLElement>(`[data-time-entry="Zeit/${DAY}#${n}"]`)!;
  const says = (root: HTMLElement): void => {
    expect(block(root, 1).getAttribute('aria-label')).toContain('mit Notiz · 2 Anhänge');
    expect(block(root, 1).textContent).toMatch(/≡\s*📎/);
    expect(block(root, 2).getAttribute('aria-label')).toContain('1 Anhang');
    expect(block(root, 2).textContent).toContain('📎');
    expect(block(root, 3).getAttribute('aria-label')).not.toContain('Anh');
    expect(block(root, 3).textContent).not.toContain('📎');
  };

  it('is marked in the month of Worktime, a screen reader hears how many', async () => {
    const root = await start();
    mounted = mount(WorktimeMonth, { target: root, props: { app: made!.app, days: DAYS, items: ITEMS, onday: () => undefined } });
    await settle();
    says(root);
  });

  it('is marked in the hour grid of a day and a week', async () => {
    const root = await start();
    mounted = mount(TimeGrid, {
      target: root,
      props: { app: made!.app, days: [DAY], meetings: [], marks: new Map(), time: layoutEntries(ITEMS, [DAY]), timeSums: [], studyMinutes: new Map(), timeItems: ITEMS },
    });
    await settle();
    says(root);
  });
});
