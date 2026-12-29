// @vitest-environment jsdom
// The question cards in a DOM, with the effects running: the answer is not in the page before it is asked for, the due
// questions come one after the other (a finished path's too), the day a question comes again is the engine's, a choice is
// changed on the same day, new questions are begun per path and never called due, a run waits while the path is looked up.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import LearnCardsView from './LearnCardsView.svelte';

type Made = ReturnType<typeof make>;
const TODAY = '2026-12-29';
const K = (n: number) => String(n).repeat(16);
const q = (n: number, state: string, over: Record<string, unknown> = {}) => ({ path: 'lib/lua', area: 'lib', title: 'Lua', index: n, key: K(n), text: `Question ${n}?`, state, streak: 0, ...over });
const P = (path: string, title: string, over: Record<string, unknown> = {}) => ({ path, area: 'lib', title, total: 2, due: 1, new: 0, ...over });
const doc = (over: Record<string, unknown> = {}) => ({
  kind: 'tasks.learn_questions',
  rev: 'r',
  digest: 'd',
  today: TODAY,
  items: [
    q(1, 'due', { answer: 'Secret **one** <b>x</b>', text: 'What is `move`?' }),
    q(2, 'due', { path: 'lib/old', title: 'Old', path_done: true }),
    q(3, 'new', { index: 1 }),
    q(4, 'later', { answered: TODAY, known: false, due: '2026-12-30', answer: 'Secret four', text: 'Which **lock**?' }),
  ],
  total: 4,
  truncated: false,
  paths: [P('lib/lua', 'Lua', { new: 1, next_due: '2026-12-30' }), P('lib/old', 'Old', { path_done: true })],
  incomplete: [],
  ...over,
});
const written = (n: number, known: boolean, due: string) =>
  ({
    kind: 'tasks.result',
    ok: true,
    dry_run: false,
    results: [{ n: 1, op: 'question_answer', id: 'lib/lua', ok: true, outcome: 'changed', changed_ids: [], question: { key: K(n), text: '', state: 'later', answered: TODAY, known, streak: 0, due } }],
  }) as never;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}
function draw(m: Made): HTMLElement {
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(LearnCardsView, { target: page, props: { app: m.app } });
  return page;
}
async function show(answer: unknown = doc(), caps = ['paths', 'path', 'learn_questions']) {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = caps;
  m.hub.doc = snapshot([], 'rev:1');
  m.hub.learnDocs = { learn_questions: answer };
  await m.app.start(null);
  m.app.setLang('en');
  const page = draw(m);
  await settle();
  return { m, page };
}
const find = <T extends HTMLElement = HTMLButtonElement>(page: HTMLElement, selector: string): T => page.querySelector<T>(selector)!;
async function click(page: HTMLElement, selector: string): Promise<void> {
  find(page, selector).click();
  await settle();
}
const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops);

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('LearnCardsView', () => {
  it('shows the question alone; the answer and the choice come only after Compare', async () => {
    const { m, page } = await show();
    expect(m.hub.learnQueries.at(-1)).toEqual(['learn_questions', { all: true }]);
    expect(page.textContent).toContain('2 questions are due today.');
    await click(page, '[data-start]');
    expect(document.activeElement).toBe(find(page, '[data-card]'));
    expect(find(page, '#learncards-question').textContent).toContain('What is move?');
    expect(page.innerHTML).not.toContain('Secret');
    expect(page.querySelector('[data-known], [data-missed]')).toBeNull();
    // Ctrl+Enter in the field compares as the button does; what was typed stays beside the answer and is not sent
    const own = find<HTMLTextAreaElement>(page, 'textarea');
    own.value = 'mine';
    own.dispatchEvent(new Event('input', { bubbles: true }));
    own.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    await settle();
    expect(document.activeElement).toBe(find(page, '[data-compare]'));
    expect(find(page, '[data-compare] strong').textContent).toBe('one');
    expect(page.querySelector('[data-compare] b')).toBeNull();
    expect(own.value).toBe('mine');
    expect(sent(m)).toEqual([]);
  });

  it('writes the choice, says the day of the engine, lets it be changed, and goes on to the finished path', async () => {
    const { m, page } = await show();
    await click(page, '[data-start]');
    await click(page, '[data-reveal]');
    m.hub.next_ops = written(1, true, '2027-01-05');
    await click(page, '[data-known]');
    await vi.waitFor(() => expect(find(page, '[data-again]').textContent).toContain('2027-01-05'));
    expect(document.activeElement).toBe(find(page, '[data-next]'));
    expect(find(page, '[data-known]').getAttribute('aria-pressed')).toBe('true');
    expect(m.app.toast).toBeNull();
    await click(page, '[data-next]');
    expect(find(page, '#learncards-at').textContent).toBe('Question 2 of 2');
    expect(find(page, '[data-card]').textContent).toContain('Old (finished path)');
    // back to the card before: its answer stands, and the other choice replaces it
    await click(page, '[data-back]');
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    m.hub.next_ops = written(1, false, '2026-12-30');
    await click(page, '[data-missed]');
    await vi.waitFor(() => expect(find(page, '[data-again]').textContent).toContain('2026-12-30'));
    expect(find(page, '[data-known]').getAttribute('aria-pressed')).toBe('false');
    expect(sent(m)).toEqual([
      { op: 'question_answer', id: 'lib/lua', key: K(1), known: true },
      { op: 'question_answer', id: 'lib/lua', key: K(1), known: false },
    ]);
    const reads = m.hub.learnQueries.length;
    const status = find(page, '[data-summary]');
    expect(status.textContent).toBe('');
    await click(page, '[data-next]');
    await click(page, '[data-next]');
    expect(find(page, '[data-summary]').textContent).toBe('Run ended: 0 known, 1 not known, 1 left open.');
    // the same element as during the run: only then a screen reader tells the change
    expect(find(page, '[data-summary]')).toBe(status);
    expect(document.activeElement).toBe(find(page, 'h2'));
    // read again only now: during the run the cards stay as they were
    expect(m.hub.learnQueries.length).toBe(reads + 1);
  });

  it('keeps the card without a day when the engine refuses the answer, and says so', async () => {
    const { m, page } = await show();
    await click(page, '[data-start]');
    await click(page, '[data-reveal]');
    m.hub.next_ops = { kind: 'tasks.result', ok: false, dry_run: false, results: [{ n: 1, op: 'question_answer', id: 'lib/lua', ok: false, error: { code: 'not_found', message: 'gone' } }] } as never;
    await click(page, '[data-known]');
    await vi.waitFor(() => expect(m.app.toast?.kind).toBe('error'));
    expect(find(page, '[data-again]').textContent).toBe('');
    expect(find(page, '[data-known]').getAttribute('aria-pressed')).toBe('false');
  });

  it('begins the new questions of a path, which it never calls due', async () => {
    const { page } = await show(doc({ items: [q(3, 'new')], paths: [P('lib/lua', 'Lua', { due: 0, new: 1 })] }));
    expect(page.textContent).toContain('Nothing is due today.');
    expect(page.querySelector('[data-start]')).toBeNull();
    await click(page, '[data-new="lib/lua"] button');
    expect(find(page, '#learncards-question').textContent).toContain('Question 3?');
    // no answer below the question: the card leads to the path
    await click(page, '[data-reveal]');
    expect(find(page, '[data-compare]').textContent).toContain('No answer is written');
    expect(find(page, '[data-compare] .link').textContent).toBe('Open the path Lua');
  });

  it('asks for the questions of the path apart when the list was cut', async () => {
    const { m, page } = await show((query: { path?: string }) => (query.path ? doc({ items: [q(7, 'new')] }) : doc({ items: [q(1, 'due')], truncated: true })));
    await click(page, '[data-new="lib/lua"] button');
    expect(m.hub.learnQueries.at(-1)).toEqual(['learn_questions', { path: 'lib/lua', all: true }]);
    expect(find(page, '#learncards-question').textContent).toContain('Question 7?');
  });

  it('changes an answer of today from the list, also after the run', async () => {
    const { m, page } = await show();
    expect(find(page, `[data-today="${K(4)}"] .grow`).textContent?.trim()).toBe('Which lock?');
    await click(page, `[data-today="${K(4)}"] button`);
    expect(find(page, '[data-compare]').textContent).toContain('Secret four');
    expect(find(page, '[data-missed]').getAttribute('aria-pressed')).toBe('true');
    m.hub.next_ops = written(4, true, '2027-01-05');
    await click(page, '[data-known]');
    await vi.waitFor(() => expect(find(page, '[data-again]').textContent).toContain('2027-01-05'));
  });

  it('waits with the run while the path is looked up', async () => {
    const { m, page } = await show();
    await click(page, '[data-start]');
    await click(page, '[data-next]');
    await click(page, '[data-reveal]');
    await click(page, '[data-compare] .link');
    expect([m.app.view, m.app.pathChoice]).toEqual(['paths', 'lib/old']);
    void unmount(mounted!);
    await settle();
    const again = draw(m);
    await settle();
    expect(find(again, '#learncards-at').textContent).toBe('Question 2 of 2');
    expect(again.querySelector('[data-compare]')).not.toBeNull();
  });

  it('offers no choice in a page that only reads, says why with an older engine, and how to begin without questions', async () => {
    const { m, page } = await show();
    Object.defineProperty(m.app, 'readOnly', { get: () => true });
    await click(page, '[data-start]');
    await click(page, '[data-reveal]');
    expect(page.querySelector('[data-known]')).toBeNull();
    expect(page.textContent).toContain('This page only reads');
    void unmount(mounted!);
    made!.app.stop();
    document.body.replaceChildren();

    const old = await show(doc(), ['paths', 'path']);
    expect(old.page.textContent).toContain('capability learn_questions');
    expect(old.m.hub.learnQueries).toEqual([]);
    void unmount(mounted!);
    made!.app.stop();
    document.body.replaceChildren();

    const none = await show(doc({ items: [], paths: [] }));
    expect(find(none.page, '[data-none]').textContent).toContain('## Selbstcheck');
  });
});
