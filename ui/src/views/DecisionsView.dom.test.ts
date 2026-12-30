// @vitest-environment jsdom
// The view of the decisions in a DOM: what it writes, and above all what it does not write.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import type { Decision, Decisions } from '../lib/contract';
import DecisionsView from './DecisionsView.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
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
    { n: 1, text: '<b>first</b>', ai: true, chosen: false },
    { n: 2, text: 'second', ai: false, chosen: false },
  ],
  etag: `e-${slug}`,
  file: `lib/${slug}.md`,
  ...over,
});

const doc = (items: Decision[], openCount = items.length): Decisions =>
  ({ kind: 'tasks.decisions', items, open_count: openCount, open_by_area: { lib: openCount }, incomplete: [] }) as unknown as Decisions;

async function show(items: Decision[]) {
  const m = make({ token: 't' });
  made = m;
  m.hub.decisionsDoc = doc(items);
  await m.app.start(null);
  m.app.capabilities = [...(m.app.capabilities ?? []), 'decisions'];
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(DecisionsView, { target: page, props: { app: m.app } });
  await vi.waitFor(() => expect(page.querySelector('article')).not.toBeNull());
  const sent = vi.spyOn(m.hub, 'ops');
  const press = async (key: string, more: KeyboardEventInit = {}) => {
    m.app.viewKeys?.(new KeyboardEvent('keydown', { key, ...more }));
    await tick();
    flushSync();
  };
  const ops = () => sent.mock.calls.flatMap(([r]) => r.ops);
  const title = () => page.querySelector('article h3')?.textContent;
  const click = async (selector: string) => {
    page.querySelector<HTMLElement>(selector)!.click();
    await tick();
    flushSync();
  };
  return { m, page, press, ops, title, click };
}

describe('DecisionsView', () => {
  it('shows the choice of the session first, and every text as text', async () => {
    const { page } = await show([decision('a')]);
    expect(page.querySelector('[data-taken]')?.textContent).toContain('<b>first</b>');
    expect(page.querySelector('article b')).toBeNull();
    expect(page.querySelector('[data-open-count]')?.textContent).toContain('1');
  });

  it('writes nothing for later, moving on, Esc, or a closed answer form', async () => {
    const { press, ops, title, click } = await show([decision('a'), decision('b', { decided: '2026-01-11T10:00:00+01:00' })]);
    await press('s');
    expect(title()).toBe('Title b');
    await press('k');
    await click('[data-later]');
    await press('a');
    await press('2');
    await press('Escape');
    await press('p', { repeat: true });
    expect(ops()).toEqual([]);
  });

  it('p confirms with the version read', async () => {
    const { press, ops } = await show([decision('a')]);
    await press('p');
    await vi.waitFor(() => expect(ops()).toEqual([{ op: 'decision_answer', id: 'lib/dec/a', choice: { ok: true }, if_match: 'e-a' }]));
  });

  it('sends another answer only with something picked or written, and keeps it while looking elsewhere', async () => {
    const { page, press, ops, click } = await show([decision('a'), decision('b', { decided: '2026-01-11T10:00:00+01:00' })]);
    await click('[data-other]');
    expect(page.querySelector<HTMLButtonElement>('[data-send]')!.disabled).toBe(true);
    const area = page.querySelector('textarea')!;
    area.value = 'mine';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    await press('j');
    await press('k');
    await click('[data-other]');
    expect(page.querySelector('textarea')!.value).toBe('mine');
    await click('[data-send]');
    await vi.waitFor(() => expect(ops()).toEqual([{ op: 'decision_answer', id: 'lib/dec/a', choice: { other: 'mine' }, if_match: 'e-a' }]));
  });

  it('says how many older ones a period leaves out', async () => {
    const { m, page } = await show([decision('a')]);
    m.hub.decisionsDoc = (query: { since?: string }) => doc(query.since ? [] : [decision('a')], 1);
    m.app.decisionsPeriod = '8h';
    flushSync();
    // The side bar holds the choice and may be folded away: the view says what narrows it, and takes it off.
    expect(page.querySelector('[data-decisions-shown]')).not.toBeNull();
    await vi.waitFor(() => expect(page.querySelector('.older[role="status"]')?.textContent).toContain('1'));
    expect(m.hub.decisionsAsked.at(-1)).toEqual({ since: '8h' });
    page.querySelector<HTMLButtonElement>('[data-decisions-shown] button')!.click();
    await vi.waitFor(() => expect(m.hub.decisionsAsked.at(-1)).toEqual({}));
    expect(m.app.decisionsPeriod).toBe('');
  });
});
