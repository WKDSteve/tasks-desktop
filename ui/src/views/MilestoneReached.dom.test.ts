// @vitest-environment jsdom
// The congratulation in a DOM: once for each reaching, not again after a reload nor in a second page of the browser, not
// for what was reached before the page first looked, not while a dialog is open, and not at all when it is switched off.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { cheerOn, setCheer } from '../lib/milestoneReached.svelte';
import MilestoneDialog from './MilestoneDialog.svelte';
import MilestoneReached from './MilestoneReached.svelte';
import OptionsMilestones from './OptionsMilestones.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
interface Page {
  m: Made;
  root: HTMLElement;
  leave: () => void;
}
const pages: Page[] = [];

afterEach(() => {
  for (const p of pages.splice(0)) p.leave();
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 1));
    flushSync();
  }
}

/** The dialog comes as a chunk of its own, with the words of the views. */
const WAIT = { timeout: 10_000 };

const entry = (id: string, rest: Record<string, unknown> = {}) => ({
  id,
  area: 'pub',
  slug: id.slice(4),
  title: `Title of ${id.slice(4)}`,
  status: 'doing',
  close: 'auto',
  includes: ['pub/one'],
  progress: { members: 1, members_done: 0, done: 0, total: 1 },
  complete: false,
  overdue: false,
  summary: '',
  file: `pub/ROADMAP/milestones/${id.slice(4)}.md`,
  valid: true,
  problems: [],
  ...rest,
});
const reached = (id: string, day = '2026-04-01') => entry(id, { status: 'done', reached: day });

/** A page of the browser whose storage is `prefs`; the hub of each has its own list. */
async function open(prefs: Map<string, string>, items: unknown[]): Promise<Page> {
  const m = make({ token: 't', prefs });
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'milestones', 'milestone'];
  m.hub.doc = snapshot([task('pub/one', { etag: 'e1' })]);
  m.hub.milestoneItems = items;
  await m.app.start(null);
  m.app.setLang('en');
  const root = document.createElement('div');
  document.body.append(root);
  const mounted = mount(MilestoneReached, { target: root, props: { app: m.app, delay: 0 } });
  await settle();
  const page: Page = {
    m,
    root,
    leave: () => {
      void unmount(mounted);
      m.app.stop();
      root.remove();
    },
  };
  pages.push(page);
  return page;
}

/** The list changed: the page reads it and looks again. */
async function now(page: Page, items: unknown[]): Promise<void> {
  page.m.hub.milestoneItems = items;
  page.m.app.writes += 1;
  await settle();
}
const words = (page: Page): string => page.root.querySelector('[role="status"]')!.textContent!.trim().replace(/\s+/g, ' ');
const button = (page: Page, name: string) => [...page.root.querySelectorAll<HTMLElement>('[data-milestone-reached] button')].find((b) => b.textContent!.trim() === name);

describe('a milestone that is reached', () => {
  it('is congratulated on once, and not again after a reload', async () => {
    const prefs = new Map<string, string>();
    const page = await open(prefs, [entry('pub/a'), reached('pub/old')]);
    // what was reached before the first look is no news
    expect(words(page)).toBe('');
    await now(page, [reached('pub/a'), reached('pub/old')]);
    expect(words(page)).toContain('Milestone reached: Title of a. Well done!');
    await now(page, [reached('pub/a'), reached('pub/old')]);
    button(page, 'Close')!.click();
    await settle();
    expect(words(page)).toBe('');
    page.leave();
    const again = await open(prefs, [reached('pub/a'), reached('pub/old')]);
    expect(words(again)).toBe('');
  });

  it('is congratulated on in one of two open pages', async () => {
    const prefs = new Map<string, string>();
    const first = await open(prefs, [entry('pub/a')]);
    const second = await open(prefs, [entry('pub/a')]);
    await Promise.all([now(first, [reached('pub/a')]), now(second, [reached('pub/a')])]);
    expect([first, second].filter((p) => words(p) !== '')).toHaveLength(1);
  });

  it('is congratulated on when the page was closed meanwhile, all of them in one message', async () => {
    const prefs = new Map<string, string>();
    (await open(prefs, [entry('pub/a'), entry('pub/b')])).leave();
    const page = await open(prefs, [reached('pub/a'), reached('pub/b')]);
    expect(words(page)).toContain('2 milestones reached: Title of a, Title of b.');
  });

  it('is congratulated on again when it was opened again and reached another time, on the same day too', async () => {
    const page = await open(new Map(), [entry('pub/a')]);
    await now(page, [reached('pub/a')]);
    button(page, 'Close')!.click();
    await now(page, [entry('pub/a')]);
    expect(words(page)).toBe('');
    await now(page, [reached('pub/a')]);
    expect(words(page)).toContain('Title of a');
  });

  it('waits until an open dialog is closed', async () => {
    const page = await open(new Map(), [entry('pub/a')]);
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.append(dialog);
    const asked = page.m.hub.milestonesQueries.length;
    await now(page, [reached('pub/a')]);
    expect(words(page)).toBe('');
    expect(page.m.hub.milestonesQueries.length).toBe(asked);
    dialog.remove();
    await settle();
    expect(words(page)).toContain('Title of a');
  });

  it('is not lost when the hub does not answer: the next look finds it', async () => {
    const page = await open(new Map(), [entry('pub/a')]);
    page.m.hub.milestonesError = new Error('gone') as never;
    await now(page, [reached('pub/a')]);
    expect(words(page)).toBe('');
    page.m.hub.milestonesError = null;
    await now(page, [reached('pub/a')]);
    expect(words(page)).toContain('Title of a');
  });

  it('opens from the card', async () => {
    const page = await open(new Map(), [entry('pub/a')]);
    page.m.hub.milestoneDocs.set('pub/a', { milestone: reached('pub/a'), body: '', members: [], history: [], overlaps: [] });
    await now(page, [reached('pub/a')]);
    button(page, 'Show Title of a')!.click();
    const dialog = await vi.waitFor(() => {
      const found = page.root.querySelector<HTMLDialogElement>('[data-milestone-dialog][open]');
      expect(found?.querySelector('h2')?.textContent).toBe('Title of a');
      return found!;
    }, WAIT);
    dialog.querySelector<HTMLElement>('[data-milestone-close]')!.click();
    await settle();
    expect(page.root.querySelector('[data-milestone-dialog]')).toBeNull();
  });
});

describe('beside the views', () => {
  it('is no region and no second dialog while there is nothing to say', async () => {
    const page = await open(new Map(), [entry('pub/a')]);
    expect(page.root.querySelector('[role="region"], dialog')).toBeNull();
    expect(page.root.querySelector('[role="status"]')).not.toBeNull();
    await now(page, [reached('pub/a')]);
    expect(page.root.querySelector('[role="region"]')!.getAttribute('aria-label')).toBe('Milestones reached');
  });

  it('opens a dialog that has a name of its own, also where a view has one too', async () => {
    const page = await open(new Map(), [entry('pub/a')]);
    const doc = (id: string) => ({ milestone: reached(id), body: '', members: [], history: [], overlaps: [] });
    page.m.hub.milestoneDocs.set('pub/a', doc('pub/a')).set('pub/b', doc('pub/b'));
    const target = document.createElement('div');
    document.body.prepend(target);
    const view = mount(MilestoneDialog, { target, props: { app: page.m.app, id: 'pub/b', onclose: () => undefined } });
    await settle();
    target.querySelector('dialog')!.removeAttribute('open');
    await now(page, [reached('pub/a')]);
    button(page, 'Show Title of a')!.click();
    const name = (d: Element) => document.getElementById(d.getAttribute('aria-labelledby')!)!.textContent;
    await vi.waitFor(() => expect([...document.querySelectorAll('[data-milestone-dialog]')].map(name)).toEqual(['Title of b', 'Title of a']), WAIT);
    void unmount(view);
  });
});

describe('the switch', () => {
  it('is on, and off it asks nothing and makes up for nothing later', async () => {
    const prefs = new Map<string, string>();
    const page = await open(prefs, [entry('pub/a')]);
    expect(cheerOn(page.m.app)).toBe(true);
    const target = document.createElement('div');
    document.body.append(target);
    const options = mount(OptionsMilestones, { target, props: { app: page.m.app } });
    flushSync();
    const box = target.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    expect(box.checked).toBe(true);
    box.click();
    await settle();
    expect(cheerOn(page.m.app)).toBe(false);
    const asked = page.m.hub.milestonesQueries.length;
    await now(page, [reached('pub/a')]);
    expect(page.m.hub.milestonesQueries.length).toBe(asked);
    // kept for the next start
    page.leave();
    const next = await open(prefs, [reached('pub/a')]);
    expect(cheerOn(next.m.app)).toBe(false);
    setCheer(next.m.app, true);
    await settle();
    expect(words(next)).toBe('');
    await now(next, [reached('pub/a'), reached('pub/b')]);
    expect(words(next)).toContain('Milestone reached: Title of b.');
    void unmount(options);
  });
});
