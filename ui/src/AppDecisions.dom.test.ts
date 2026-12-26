// @vitest-environment jsdom
// The decisions in the whole page: real key events, so that what the page's own key handler lets through is what
// counts (`typing` of App.svelte keeps every key in a field away from the view).
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App.svelte';

vi.mock('./lib/logo', () => ({ logo: '' }));
import { make, snapshot } from './lib/appDouble';
import type { Decision, Decisions } from './lib/contract';
import { task } from './lib/fixtures';
import './views/DecisionsView.svelte';

let page: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (page) await unmount(page);
  made?.app.stop();
  page = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

const decision = (slug: string, over: Partial<Decision> = {}): Decision => ({
  id: `lib/dec/${slug}`,
  area: 'lib',
  title: `Title ${slug}`,
  decided: '2026-01-10T10:00:00+01:00',
  by: 'chat',
  refs: [],
  weight: 'normal',
  reversible: true,
  status: 'open',
  why: 'because',
  question: 'which?',
  options: [
    { n: 1, text: 'first', ai: true, chosen: false },
    { n: 2, text: 'second', ai: false, chosen: false },
  ],
  etag: `e-${slug}`,
  file: `lib/${slug}.md`,
  ...over,
});
const doc = (items: Decision[]): Decisions =>
  ({ kind: 'tasks.decisions', items, open_count: items.length, open_by_area: { lib: items.length }, incomplete: [] }) as unknown as Decisions;

const title = () => document.querySelector('article h3')?.textContent;
const settle = async () => {
  await tick();
  flushSync();
};

async function start(items: Decision[]) {
  const m = make({ token: 't', prefs: new Map([['tasks-desktop.view', 'decisions']]) });
  made = m;
  m.hub.capabilities = ['decisions'];
  m.hub.decisionsDoc = doc(items);
  m.hub.doc = { ...snapshot([task('pub/alpha', { status: 'open' })]), incomplete: [] };
  page = mount(App, { target: document.body, props: { app: m.app, code: null } });
  flushSync();
  await vi.waitFor(() => {
    flushSync();
    expect(document.querySelector('article')).not.toBeNull();
  });
  const sent = vi.spyOn(m.hub, 'ops');
  return { m, ops: () => sent.mock.calls.flatMap(([r]) => r.ops) };
}

/** A key as the browser sends it: on the element that has the focus, going up to the window. */
const press = async (key: string, on: Element = document.activeElement ?? document.body) => {
  on.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  await settle();
};
const checked = () => [...document.querySelectorAll<HTMLInputElement>('input[name="pick"]')].findIndex((r) => r.checked);

describe('the decisions in the whole page', () => {
  it('digits reach the radios, and Esc closes the form from a radio, the text and the title', async () => {
    const { ops } = await start([decision('a')]);
    await press('a');
    await vi.waitFor(() => expect((document.activeElement as HTMLInputElement | null)?.type).toBe('radio'));
    await press('2');
    expect(checked()).toBe(1);
    for (const field of ['input[name="pick"]', 'textarea', '.change input[type="text"]']) {
      if (!document.querySelector('.change')) {
        document.querySelector<HTMLElement>('[data-other]')!.click();
        await settle();
      }
      await press('Escape', document.querySelector(field)!);
      expect(document.querySelector('.change'), field).toBeNull();
    }
    // A digit typed into the text is text.
    document.querySelector<HTMLElement>('[data-other]')!.click();
    await settle();
    await press('1', document.querySelector('textarea')!);
    expect(checked()).toBe(1);
    expect(ops()).toEqual([]);
  });

  it('keeps the one on screen when a more urgent one arrives: p answers what was read', async () => {
    const { m, ops } = await start([decision('a')]);
    m.hub.decisionsDoc = doc([decision('urgent', { weight: 'important' }), decision('a')]);
    m.hub.doc = { ...snapshot([task('pub/alpha', { status: 'doing' })], 'rev:2'), incomplete: [] };
    await m.app.refresh();
    await vi.waitFor(() => {
      flushSync();
      expect(document.body.textContent).toContain('2 von 2');
    });
    expect(title()).toBe('Title a');
    await press('p');
    await vi.waitFor(() => expect(ops()).toMatchObject([{ id: 'lib/dec/a' }]));
  });

  it('says when the one on screen is gone, and the first p after that answers nothing', async () => {
    const { m, ops } = await start([decision('a'), decision('b', { decided: '2026-01-11T10:00:00+01:00' })]);
    m.hub.decisionsDoc = doc([decision('a', { status: 'ok' }), decision('b', { decided: '2026-01-11T10:00:00+01:00' })]);
    m.hub.doc = { ...snapshot([task('pub/alpha', { status: 'doing' })], 'rev:2'), incomplete: [] };
    await m.app.refresh();
    await vi.waitFor(() => {
      flushSync();
      expect(title()).toBe('Title b');
    });
    expect(document.querySelector('[data-swapped]')).not.toBeNull();
    await press('p');
    expect(ops()).toEqual([]);
    expect(document.querySelector('[data-swapped]')).toBeNull();
    await press('p');
    await vi.waitFor(() => expect(ops()).toMatchObject([{ id: 'lib/dec/b' }]));
  });

  it('an answer that only picked an option names that option', async () => {
    await start([decision('a')]);
    const other = decision('a', { status: 'other', options: [{ n: 1, text: 'first', ai: true, chosen: false }, { n: 2, text: 'second', ai: false, chosen: true }] });
    made!.hub.decisionsDoc = doc([other]);
    document.querySelector<HTMLInputElement>('.check input')!.click();
    made!.hub.doc = { ...snapshot([task('pub/alpha', { status: 'doing' })], 'rev:2'), incomplete: [] };
    await made!.app.refresh();
    await vi.waitFor(() => {
      flushSync();
      expect(document.querySelector('.answered')?.textContent).toContain('second');
    });
  });

  it('two p in a row, or p and a click while it is written, send one operation', async () => {
    const { m, ops } = await start([decision('a'), decision('b', { decided: '2026-01-11T10:00:00+01:00' })]);
    let release: () => void = () => undefined;
    m.hub.holdOps = new Promise<void>((resolve) => (release = resolve));
    await press('p');
    await press('p');
    document.querySelector<HTMLElement>('[data-ok]')!.click();
    await settle();
    release();
    await vi.waitFor(() => {
      flushSync();
      expect(title()).toBe('Title b');
    });
    expect(ops()).toHaveLength(1);
  });
});
