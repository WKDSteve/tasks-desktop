// @vitest-environment jsdom
// The grid of the hour grid (Stefan's wish of 2026-12-14): a choice beside "Show" in week and day, kept per vault in
// the preferences; Shift with up or down moves a meeting by its step, Ctrl+Shift changes the length by it, the lines
// follow it, and the grid of whole days leaves the time of a meeting alone and offers no edge to pull. Dragging with a
// pointer is the browser tests'.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { MeetingEntry } from '../lib/contract';
import { task } from '../lib/fixtures';
import { calendarGrid } from '../lib/calendarGrid.svelte';
import { maskSource } from '../lib/durationMark.svelte';
import CalendarView from './CalendarView.svelte';

type Made = ReturnType<typeof make>;

const CAPS = ['meetings', 'meeting', 'meeting_ops', 'meeting_parse', 'attach'];
/** Friday 2026-11-20, 10:00 on the wall of this machine. */
const NOW = new Date('2026-11-20T10:00:00').getTime();
const TODAY = '2026-11-20';

function meeting(id: string, starts: string, ends: string, more: Partial<MeetingEntry> = {}): MeetingEntry {
  return {
    id,
    area: 'pub',
    slug: id.split('/')[1] ?? id,
    title: `Meeting ${id.split('/')[1]}`,
    status: 'planned',
    date: starts.slice(0, 10),
    time: starts.slice(11, 16),
    all_day: false,
    starts_at: starts,
    ends_at: ends,
    tasks: [],
    notify: [],
    tags: [],
    summary: '',
    participants: { total: 0 },
    agenda: { total: 0 },
    followups: { total: 0 },
    has_result: false,
    has_decisions: false,
    has_protocol: false,
    file: `pub/MEETINGS/${id}.md`,
    etag: `sha256:${id}`,
    valid: true,
    problems: [],
    ...more,
  } as MeetingEntry;
}

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
/** Waits until `ok` holds (a chunk that loads on the first need takes some turns). */
async function until(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i += 1) await settle();
  expect(ok()).toBe(true);
}

async function show(items: MeetingEntry[], caps: string[] = CAPS, pageSize: number | null = null, prefs?: Map<string, string>): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', now: NOW, ...(prefs ? { prefs } : {}) });
  made = m;
  m.hub.capabilities = caps;
  m.hub.meetingPageSize = pageSize;
  m.hub.meetingItems = items;
  m.hub.doc = snapshot([task('pub/due', { title: 'Due today', due: TODAY, etag: 'e1' })]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(CalendarView, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const press = (el: Element, key: string, init: KeyboardEventInit = {}): boolean =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const cell = (root: HTMLElement, day: string): HTMLElement => root.querySelector<HTMLElement>(`td[data-day="${day}"]`)!;
const chips = (root: HTMLElement, day: string): HTMLElement[] => [...cell(root, day).querySelectorAll<HTMLElement>('.chip')];
const block = (root: HTMLElement, id: string): HTMLElement => root.querySelector<HTMLElement>(`.block[data-meeting="${id}"] .open`)!;
const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops).filter((op) => op.op === 'meeting_set');

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

const FREE = meeting('pub/free', `${TODAY}T14:00`, `${TODAY}T15:00`);

async function week(prefs?: Map<string, string>): Promise<{ m: Made; root: HTMLElement }> {
  const shown = await show([FREE], CAPS, null, prefs);
  press(cell(shown.root, TODAY), 'w');
  await until(() => shown.root.querySelector('[data-timegrid]') !== null);
  await settle();
  return shown;
}

/** The text that follows `node` in its parent (comments and the anchors of Svelte count as nothing). */
function textAfter(node: Node): string {
  let text = '';
  for (let n = node.nextSibling; n; n = n.nextSibling) if (n.nodeType !== Node.COMMENT_NODE) text += n.textContent ?? '';
  return text;
}

function choose(root: HTMLElement, grid: string): void {
  const select = root.querySelector<HTMLSelectElement>('[data-calendar-step]')!;
  select.value = grid;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

const patches = (m: Made) => sent(m).map((op) => (op.op === 'meeting_set' ? op.patch : null));

describe('the grid of the hour grid', () => {
  it('is offered in week and day, not in the month; a quarter hour at first', async () => {
    const { root } = await show([FREE]);
    expect(root.querySelector('[data-calendar-step]')).toBeNull();
    press(cell(root, TODAY), 'w');
    await until(() => root.querySelector('[data-timegrid]') !== null);
    const select = root.querySelector<HTMLSelectElement>('[data-calendar-step]')!;
    expect([...select.options].map((o) => o.value)).toEqual(['minute', 'quarter', 'half', 'hour', 'day']);
    expect(select.value).toBe('quarter');
    expect(root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)!.style.getPropertyValue('--row')).toBe('12px');
  });

  it('moves a meeting by an hour and changes its length by one with the grid of an hour; the lines follow', async () => {
    const { m, root } = await week();
    choose(root, 'hour');
    await settle();
    expect(root.querySelector<HTMLElement>(`[data-col="${TODAY}"]`)!.style.getPropertyValue('--row')).toBe('32px');
    press(block(root, 'pub/free'), 'ArrowDown', { shiftKey: true });
    await settle();
    press(block(root, 'pub/free'), 'ArrowDown', { shiftKey: true, ctrlKey: true });
    await settle();
    expect(patches(m)).toEqual([
      { date: TODAY, time: '15:00', duration: '1h', end: null },
      { date: TODAY, time: '14:00', duration: '2h', end: null },
    ]);
  });

  it('zooms with the grid: an hour of 192 px for a minute, of 32 px for an hour, a block at least one line high', async () => {
    const { root } = await week();
    const body = () => root.querySelector<HTMLElement>('[data-timegrid] .body')!.style.height;
    const free = () => root.querySelector<HTMLElement>('.block[data-meeting="pub/free"]')!.style;
    expect(body()).toBe(`${24 * 48}px`);
    choose(root, 'minute');
    await settle();
    expect(body()).toBe(`${24 * 192}px`);
    expect(free().top).toBe(`${14 * 192}px`);
    expect(free().height).toBe('192px');
    choose(root, 'hour');
    await settle();
    expect(body()).toBe(`${24 * 32}px`);
    expect(free().top).toBe(`${14 * 32}px`);
  });

  it('shows the end and the length of a block next to its beginning (Stefan, 2026-12-14)', async () => {
    const { root } = await week();
    expect(root.querySelector('.block[data-meeting="pub/free"] [data-span]')?.textContent).toBe('14:00 1:00');
  });

  it('the week shows the beginning and the length, the day the end after an arrow; an hourglass, hidden, before the length', async () => {
    const shown = await show([FREE]);
    press(cell(shown.root, TODAY), 'd');
    await until(() => shown.root.querySelector('[data-timegrid="day"]') !== null);
    await settle();
    const span = shown.root.querySelector('.block[data-meeting="pub/free"] [data-span]')!;
    expect(span.textContent).toBe('14:00→15:00 1:00');
    const mark = span.querySelector('svg[data-duration-mark="builtin"]')!;
    expect(mark).not.toBeNull();
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    // the length stands right behind the mark, the dash of before is gone
    expect(textAfter(mark)).toBe('1:00');
    expect(span.textContent).not.toContain('–');
  });

  it('moves a meeting by a minute with the grid of a minute', async () => {
    const { m, root } = await week();
    choose(root, 'minute');
    await settle();
    press(block(root, 'pub/free'), 'ArrowUp', { shiftKey: true });
    await settle();
    expect(patches(m)).toEqual([{ date: TODAY, time: '13:59', duration: '1h', end: null }]);
  });

  it('with whole days: up and down change nothing, left and right move by a day, no edge to pull', async () => {
    const { m, root } = await week();
    choose(root, 'day');
    await settle();
    expect(root.querySelector('.block[data-meeting="pub/free"] [data-resize]')).toBeNull();
    press(block(root, 'pub/free'), 'ArrowDown', { shiftKey: true });
    press(block(root, 'pub/free'), 'ArrowDown', { shiftKey: true, ctrlKey: true });
    await settle();
    expect(sent(m)).toEqual([]);
    press(block(root, 'pub/free'), 'ArrowRight', { shiftKey: true });
    await settle();
    expect(patches(m)).toEqual([{ date: '2026-11-21', time: '14:00', duration: '1h', end: null }]);
  });

  it('keeps the choice for the vault in the preferences, and reads it back on the next start', async () => {
    const prefs = new Map<string, string>();
    const first = await week(prefs);
    choose(first.root, 'half');
    expect(calendarGrid(first.m.app)).toBe('half');
    expect(prefs.get('tasks-desktop.grid')).toContain('"half"');
    void unmount(mounted!);
    mounted = undefined;
    first.m.app.stop();
    document.body.replaceChildren();
    const again = await week(prefs);
    expect(again.root.querySelector<HTMLSelectElement>('[data-calendar-step]')!.value).toBe('half');
  });
});

describe('the row of whole days', () => {
  const dbl = (el: Element) => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));

  it('makes an all-day meeting of the day on a double click on an empty place (Stefan, 2026-12-14)', async () => {
    const { m, root } = await week();
    const row = root.querySelector<HTMLElement>(`ul[data-allday="${TODAY}"]`)!;
    expect(row.dataset.hint).toMatch(/ganztägigen Termin|all-day meeting/);
    dbl(row);
    flushSync();
    expect(m.app.meetingDraft).toEqual(expect.objectContaining({ date: TODAY, allDay: true }));
  });

  it('makes nothing without meeting_ops, nor on a double click on an entry of the row', async () => {
    const { m, root } = await show([FREE, meeting('pub/allday', `${TODAY}T00:00`, `${TODAY}T00:00`, { all_day: true, time: undefined })], CAPS);
    press(cell(root, TODAY), 'w');
    await until(() => root.querySelector(`ul[data-allday="${TODAY}"] .chip`) !== null);
    // the chip opens its meeting on a click; its double click makes no new one
    const chip = root.querySelector<HTMLElement>(`ul[data-allday="${TODAY}"] .chip`)!;
    dbl(chip);
    flushSync();
    expect(m.app.meetingDraft).toBeNull();
    if (mounted) void unmount(mounted);
    made?.app.stop();
    document.body.replaceChildren();
    const other = await show([FREE], ['meetings', 'meeting']);
    press(cell(other.root, TODAY), 'w');
    await until(() => other.root.querySelector('[data-timegrid]') !== null);
    const row = other.root.querySelector<HTMLElement>(`ul[data-allday="${TODAY}"]`)!;
    expect(row.dataset.hint).toBeUndefined();
    dbl(row);
    flushSync();
    expect(other.m.app.meetingDraft).toBeNull();
  });
});

describe('a mark of one\'s own before the length (Stefan, 2026-12-14)', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" onload="window.__pwned=1"><script>window.__pwned=2</script><circle cx="8" cy="8" r="6"/></svg>';
  const kept = (mark: object) => new Map([['tasks-desktop.duration-mark', JSON.stringify([['main', mark]])]]);
  const markOf = (root: HTMLElement) => root.querySelector<HTMLElement>('.block[data-meeting="pub/free"] [data-span] [data-duration-mark]')!;
  /** Nothing of the page holds the address of the mask as a picture or a link, nor as text. */
  const noAddress = (root: HTMLElement) => {
    expect(root.querySelectorAll('img, a[href^="blob:"], image, iframe, object, embed')).toHaveLength(0);
    expect(root.textContent).not.toContain('blob:');
  };
  afterEach(() => vi.restoreAllMocks());

  it('characters, hidden, in place of the hourglass', async () => {
    const { root } = await week(kept({ kind: 'char', char: '⏱' }));
    const mark = markOf(root);
    expect(mark.dataset.durationMark).toBe('char');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(root.querySelector('.block[data-meeting="pub/free"] [data-span]')!.textContent).toBe('14:00 ⏱1:00');
  });

  it('an SVG as a mask once its picture loads: no element of its own, nothing of it runs', async () => {
    vi.spyOn(maskSource, 'make').mockReturnValue('blob:test/mark');
    vi.spyOn(maskSource, 'free').mockImplementation(() => undefined);
    vi.spyOn(maskSource, 'check').mockResolvedValue(true);
    const { root } = await week(kept({ kind: 'svg', svg: SVG }));
    await until(() => markOf(root)?.dataset.durationMark === 'svg');
    const mark = markOf(root);
    expect(mark.localName).toBe('span');
    expect(mark.getAttribute('aria-hidden')).toBe('true');
    expect(mark.childNodes).toHaveLength(0);
    expect(mark.style.getPropertyValue('mask-image')).toContain('blob:test/mark');
    expect(maskSource.make).toHaveBeenCalledTimes(1); // one address for every block
    noAddress(root);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('the hourglass while the picture does not load', async () => {
    vi.spyOn(maskSource, 'make').mockReturnValue('blob:test/broken');
    vi.spyOn(maskSource, 'free').mockImplementation(() => undefined);
    vi.spyOn(maskSource, 'check').mockResolvedValue(false);
    const { root } = await week(kept({ kind: 'svg', svg: SVG }));
    await settle();
    expect(markOf(root).dataset.durationMark).toBe('builtin');
    noAddress(root);
  });
});
