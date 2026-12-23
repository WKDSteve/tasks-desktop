// @vitest-environment jsdom
// The competence map in a DOM, with its effects running: it reads the paths with the finished ones (capability
// `requires`), draws a box per path with the engine's stage, an arrow per requirement, a frame per project; the keys
// walk the chain, Space holds it, f shows only it; a box opens its path (a middle click in a new tab); the finished
// ones can be hidden and the list shown instead, both kept. Stage, waiting and met come from the fixtures (the engine).
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { PathEntry, PathProgress, Result, Snapshot } from '../lib/contract';
import PathMapView from './PathMapView.svelte';

type Made = ReturnType<typeof make>;

// jsdom measures and scrolls nothing.
globalThis.ResizeObserver ??= class {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
} as unknown as typeof ResizeObserver;
Element.prototype.scrollIntoView ??= function () {};

const progress = (p: Partial<PathProgress> = {}): PathProgress => ({ learned: 0, seen: 0, dropped: 0, open: 2, blocked: 0, total: 2, ...p });

function entry(slug: string, title: string, extra: Partial<PathEntry> = {}): PathEntry {
  return {
    id: `lib/${slug}`,
    area: 'lib',
    slug,
    title,
    areas: ['lib'],
    summary: '',
    has_tree: true,
    points: 2,
    progress: progress(),
    file: `lib/ROADMAP/paths/${slug}.md`,
    valid: true,
    problems: [],
    stage: 'idle',
    ...extra,
  };
}

// Grundlagen (finished) <- Ohm (base project, running) ; project Oben needs project Basis (hard, open), so Gatter waits.
const ITEMS: PathEntry[] = [
  entry('ohm', 'Ohm', { project: 'lib/basis', stage: 'doing', progress: progress({ learned: 1, open: 1 }), requires: [{ id: 'lib/grund', gate: 'soft', kind: 'path', met: true }] }),
  entry('gatter', 'Gatter', { project: 'lib/oben', stage: 'waiting', waiting_on: [{ id: 'lib/basis', via: 'lib/oben' }] }),
  entry('frei', 'Frei', { requires: [{ id: 'lib/ohm', gate: 'soft', kind: 'path', met: false }] }),
  entry('grund', 'Grundlagen', { stage: 'done', status: 'done', progress: progress({ learned: 2, open: 0 }) }),
];

function withProjects(): Snapshot {
  return {
    ...snapshot([], 'rev:1'),
    projects: [
      { id: 'lib/basis', title: 'Basis', areas: ['lib'], phase_order: [], valid: true, plans: [], rollup: {} },
      {
        id: 'lib/oben',
        title: 'Oben',
        areas: ['lib'],
        phase_order: [],
        valid: true,
        plans: [],
        rollup: {},
        requires: [{ id: 'lib/basis', gate: 'hard', kind: 'project', met: false }],
        waiting_on: [{ id: 'lib/basis' }],
      },
    ],
  } as unknown as Snapshot;
}

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(opts: { requires?: boolean; prefs?: Map<string, string>; openWindow?: (route: string) => boolean; items?: PathEntry[]; caps?: string[] } = {}) {
  const m = make({ token: 't', ...(opts.prefs ? { prefs: opts.prefs } : {}), ...(opts.openWindow ? { openWindow: opts.openWindow } : {}) });
  made = m;
  m.hub.capabilities = ['paths', 'path', ...(opts.requires === false ? [] : ['requires']), ...(opts.caps ?? [])];
  m.hub.doc = withProjects();
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: opts.items ?? ITEMS, incomplete: [] };
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathMapView, { target: page, props: { app: m.app } });
  await settle();
  await vi.waitFor(() => expect(page.querySelector('[data-box="lib/ohm"]')).not.toBeNull());
  return { m, page };
}

const box = (page: HTMLElement, id: string) => page.querySelector<HTMLButtonElement>(`[data-box="${id}"]`);
const key = async (el: Element, k: string, init: KeyboardEventInit = {}) => {
  el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  await settle();
};

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('PathMapView', () => {
  it('asks for the finished paths too, and draws each box with the stage the engine gave', async () => {
    const { m, page } = await show();
    expect(m.hub.pathCalls).toContain('paths include_done');
    expect(box(page, 'lib/grund')!.dataset.stage).toBe('done');
    expect(box(page, 'lib/ohm')!.dataset.stage).toBe('doing');
    expect(box(page, 'lib/gatter')!.dataset.stage).toBe('waiting');
    // the frame of each project, and the project's requirement drawn from frame to frame
    expect(page.querySelector('[data-frame="lib/basis"]')).not.toBeNull();
    // the title of an open project's frame opens the project, by the keyboard too (a stop of the Tab key)
    const title = page.querySelector<HTMLButtonElement>('[data-frame="lib/basis"] button.frame-title')!;
    expect(title.tabIndex).toBe(0);
    title.click();
    expect([m.app.view, m.app.projectChoice]).toEqual(['plan', 'lib/basis']);
    expect(page.querySelector('[data-edge="j:lib/basis>j:lib/oben"]')!.getAttribute('class')).toContain('hard');
    // a soft requirement not met: a hint on the box, a dashed arrow in the colour of an open one
    expect(box(page, 'lib/frei')!.querySelector('.hint')).not.toBeNull();
    expect(page.querySelector('[data-edge="p:lib/ohm>p:lib/frei"]')!.getAttribute('class')).toMatch(/soft.*warn/);
  });

  it('names a box by its stage, progress, what it needs and what it is a requirement for', async () => {
    const { page } = await show();
    expect(box(page, 'lib/ohm')!.getAttribute('aria-label')).toBe(
      'Ohm, läuft, 1 von 2 gelernt; braucht: Grundlagen (weich, erfüllt); Voraussetzung für: Frei (weich)',
    );
    // waiting through its project: on the requirement (Basis), not on its own project (Oben, the `via`)
    const gatter = box(page, 'lib/gatter')!.getAttribute('aria-label')!;
    expect(gatter).toContain('wartet auf Basis');
    expect(gatter).not.toContain('Oben');
  });

  it('draws an id of another vault and a broken entry as ghosts with their own words and a red arrow', async () => {
    const odd = entry('odd', 'Seltsam', {
      requires: [
        { id: 'work:lib/x', gate: 'hard', kind: 'foreign', met: false },
        { id: 'kein id', gate: 'soft', kind: 'bad', met: false },
      ],
    });
    const { page } = await show({ items: [...ITEMS, odd] });
    expect(box(page, 'work:lib/x')!.getAttribute('aria-label')).toBe('work:lib/x, aus einem anderen Vault');
    expect(box(page, 'kein id')!.getAttribute('aria-label')).toBe('kein id, kaputter Eintrag');
    expect(box(page, 'kein id')!.textContent).toContain('kaputter Eintrag');
    expect(page.querySelector('[data-edge="g:work:lib/x>p:lib/odd"]')!.getAttribute('class')).toContain('bad');
    // a broken soft entry is a fault, not a hint on the box
    expect(box(page, 'lib/odd')!.querySelector('.hint')).toBeNull();
  });

  it('an engine without requires: the plain paths, no arrows, and a note that says why', async () => {
    const { m, page } = await show({ requires: false });
    expect(m.hub.pathCalls).toContain('paths');
    expect(m.hub.pathCalls).not.toContain('paths include_done');
    expect(page.textContent).toContain('kennt keine Voraussetzungen');
  });

  it('the keys walk the chain; Space holds it, Esc lets go; f shows only the chain', async () => {
    const { page } = await show();
    const grund = box(page, 'lib/grund')!;
    // one stop of the Tab key: the first box in reading order
    expect([...page.querySelectorAll('button.box')].filter((b) => b.getAttribute('tabindex') === '0')).toHaveLength(1);
    grund.focus();
    await settle();
    await key(grund, 'ArrowRight');
    expect(document.activeElement).toBe(box(page, 'lib/ohm'));
    await key(document.activeElement!, 'ArrowLeft');
    expect(document.activeElement).toBe(box(page, 'lib/grund'));
    // Gatter builds on Grundlagen through its project (Oben needs Basis, which holds Ohm): one chain
    expect(box(page, 'lib/gatter')!.classList.contains('dim')).toBe(false);
    // the chain of Frei is Ohm and Grundlagen; Gatter is not in it and goes dim
    const frei = box(page, 'lib/frei')!;
    frei.focus();
    await settle();
    expect(box(page, 'lib/gatter')!.classList.contains('dim')).toBe(true);
    expect(box(page, 'lib/grund')!.classList.contains('dim')).toBe(false);
    grund.focus();
    await settle();
    await key(grund, ' ');
    expect(grund.getAttribute('aria-pressed')).toBe('true');
    await key(grund, 'Escape');
    expect(grund.getAttribute('aria-pressed')).toBeNull();
    await key(frei, 'f');
    expect(box(page, 'lib/gatter')).toBeNull();
    expect(box(page, 'lib/grund')).not.toBeNull();
    expect(document.activeElement).toBe(box(page, 'lib/frei'));
    await key(box(page, 'lib/frei')!, 'Escape');
    expect(box(page, 'lib/gatter')).not.toBeNull();
  });

  it('a box opens its path; a middle click opens it in a new tab', async () => {
    const opened: string[] = [];
    const { m, page } = await show({ openWindow: (r) => (opened.push(r), true) });
    box(page, 'lib/ohm')!.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }));
    expect(opened).toEqual(['#view=paths&path=lib%2Fohm']);
    expect(m.app.view).not.toBe('paths');
    box(page, 'lib/ohm')!.click();
    expect([m.app.view, m.app.pathChoice]).toEqual(['paths', 'lib/ohm']);
  });

  it('hides the finished ones and shows the list, and keeps both on the device', async () => {
    const prefs = new Map<string, string>();
    const { page } = await show({ prefs });
    const hide = page.querySelector<HTMLInputElement>('[data-pathmap-hide-done]')!;
    hide.click();
    await settle();
    expect(box(page, 'lib/grund')).toBeNull();
    // the arrow to a hidden one goes with it, no ghost comes in its place
    expect(page.querySelector('[data-edge="p:lib/grund>p:lib/ohm"]')).toBeNull();
    expect(page.querySelector('.box.ghost')).toBeNull();
    expect(prefs.get('tasks-desktop.pathmap-hide-done')).toBe('1');
    page.querySelector<HTMLInputElement>('input[value="list"]')!.click();
    await settle();
    expect(prefs.get('tasks-desktop.pathmap-mode')).toBe('list');
    const rows = [...page.querySelectorAll('[data-row]')].map((r) => r.getAttribute('data-row'));
    expect(rows.sort()).toEqual(['lib/frei', 'lib/gatter', 'lib/ohm']);
    expect(page.querySelector('[data-row="lib/ohm"]')!.textContent).toContain('Frei (weich)');
  });
  it('follows the area filter of the page: a filter of another area hides the map, said with a button that clears it', async () => {
    const { m, page } = await show();
    m.app.filter = { ...m.app.filter, areas: ['elsewhere'] };
    await settle();
    await vi.waitFor(() => expect(page.querySelector('.scope-note p')?.textContent).toBe('Der Bereichs-Filter (elsewhere) blendet die Lernpfade hier aus.'));
    const clear = page.querySelector<HTMLButtonElement>('.scope-note button')!;
    expect(clear.textContent).toBe('Filter aufheben');
    clear.click();
    await settle();
    expect(m.app.filter.areas).toEqual([]);
    await vi.waitFor(() => expect(page.querySelector('.scope-note')).toBeNull());
  });
});

// Changing what a path builds on from the map: one `path_set` (a project: `project_set`) at the one that builds on it,
// on the version read; the engine judges it (a circle is refused with its words, shown in the toast).
describe('PathMapView: setting and taking away requirements', () => {
  const EDIT = ['path_set', 'project_set'];
  const versioned = ITEMS.map((p) => ({ ...p, etag: `sha256:${p.slug}` }));
  const edit = (opts: { items?: PathEntry[] } = {}) => show({ caps: EDIT, items: opts.items ?? versioned });
  const lastOp = (m: Made) => m.hub.sent.at(-1)?.ops[0];
  const hit = (page: HTMLElement, key: string) => page.querySelector<SVGPathElement>(`path.hit[data-edge-hit="${key}"]`);
  const note = (page: HTMLElement) => page.querySelector('[data-pathmap-link-note]')!.textContent;
  // jsdom has no DragEvent: an Event with the keys a drag carries.
  const drag = (el: Element, type: string, init: { altKey?: boolean } = {}) => {
    const ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'altKey', { value: init.altKey ?? false });
    el.dispatchEvent(ev);
    return ev;
  };

  it('l and the keys make the box chosen build on the first, hard; the arrow to come is drawn while it is chosen', async () => {
    const { m, page } = await edit();
    const ohm = box(page, 'lib/ohm')!;
    ohm.focus();
    await settle();
    await key(ohm, 'l');
    expect(note(page)).toContain('Ohm verbinden');
    box(page, 'lib/gatter')!.focus();
    await settle();
    expect(note(page)).toBe('Gatter wird Ohm brauchen (hart).');
    expect(page.querySelector('[data-pathmap-preview]')).not.toBeNull();
    expect(box(page, 'lib/gatter')!.classList.contains('link-to')).toBe(true);
    await key(box(page, 'lib/gatter')!, 'Enter');
    expect(lastOp(m)).toEqual({ op: 'path_set', id: 'lib/gatter', patch: { requires: ['lib/ohm'], requires_gate: 'hard' }, if_match: 'sha256:gatter' });
    // the Enter set the arrow, it did not open the path
    expect(m.app.view).not.toBe('paths');
    expect(page.querySelector('[data-pathmap-preview]')).toBeNull();
  });

  it('Alt+Enter makes it soft; a box that cannot take it is said, and Enter there does nothing; Esc stops', async () => {
    const { m, page } = await edit();
    const sent = m.hub.sent.length;
    const frei = box(page, 'lib/frei')!;
    frei.focus();
    await settle();
    await key(frei, 'l');
    // Grundlagen is finished: no file to change
    box(page, 'lib/grund')!.focus();
    await settle();
    expect(note(page)).toContain('Grundlagen kann nicht auf Frei aufbauen');
    await key(box(page, 'lib/grund')!, 'Enter');
    expect(m.hub.sent.length).toBe(sent);
    await key(box(page, 'lib/grund')!, 'Escape');
    expect(note(page)).toBe('');
    // again, soft this time, onto Gatter
    frei.focus();
    await settle();
    await key(frei, 'l');
    box(page, 'lib/gatter')!.focus();
    await settle();
    // the chain of Gatter does not hold Frei, but the box a join starts at stays bright (and the one chosen)
    expect(box(page, 'lib/frei')!.classList.contains('dim')).toBe(false);
    expect(box(page, 'lib/gatter')!.classList.contains('dim')).toBe(false);
    await key(box(page, 'lib/gatter')!, 'Enter', { altKey: true });
    expect(lastOp(m)).toEqual({ op: 'path_set', id: 'lib/gatter', patch: { requires: ['lib/frei'] }, if_match: 'sha256:gatter' });
  });

  it('a hard arrow onto a path whose requirements are soft says that they all turn hard', async () => {
    const two = versioned.map((p) =>
      p.slug === 'frei' ? { ...p, requires: [...(p.requires ?? []), { id: 'lib/grund', gate: 'soft' as const, kind: 'path' as const, met: true }] } : p,
    );
    const { page } = await edit({ items: two });
    const gatter = box(page, 'lib/gatter')!;
    gatter.focus();
    await settle();
    await key(gatter, 'l');
    box(page, 'lib/frei')!.focus();
    await settle();
    expect(note(page)).toBe('Frei wird Gatter brauchen (hart). Hart oder weich gilt für alle Voraussetzungen eines Pfads: seine 2 anderen werden auch hart.');
  });

  it('a box dropped on another joins them (Alt: soft); a drop on one that cannot take it is not taken', async () => {
    const { m, page } = await edit();
    const sent = m.hub.sent.length;
    const ohm = box(page, 'lib/ohm')!;
    expect(ohm.draggable).toBe(true);
    drag(ohm, 'dragstart');
    await settle();
    expect(note(page)).toContain('Ohm auf den Pfad fallen lassen');
    // over itself: nothing to drop on (the default is not prevented)
    expect(drag(ohm, 'dragover').defaultPrevented).toBe(false);
    const over = drag(box(page, 'lib/gatter')!, 'dragover', { altKey: true });
    await settle();
    expect(over.defaultPrevented).toBe(true);
    expect(note(page)).toBe('Gatter wird auf Ohm aufbauen (weich).');
    drag(box(page, 'lib/gatter')!, 'drop', { altKey: true });
    await settle();
    expect(lastOp(m)).toEqual({ op: 'path_set', id: 'lib/gatter', patch: { requires: ['lib/ohm'] }, if_match: 'sha256:gatter' });
    expect(m.hub.sent.length).toBe(sent + 1);
    drag(ohm, 'dragend');
    await settle();
    expect(note(page)).toBe('');
  });

  it('an arrow is a control: Delete takes it away, Enter opens its menu, which turns it hard; Tab reaches the arrows of its box', async () => {
    const { m, page } = await edit();
    const arrow = hit(page, 'p:lib/ohm>p:lib/frei')!;
    expect(arrow.getAttribute('role')).toBe('button');
    expect(arrow.getAttribute('aria-label')).toBe('Pfeil von Ohm zu Frei, weich, offen');
    // the Tab key reaches the arrows of the box it lands on (Grundlagen, the first in reading order), not the others
    expect(hit(page, 'p:lib/grund>p:lib/ohm')!.getAttribute('tabindex')).toBe('0');
    expect(arrow.getAttribute('tabindex')).toBe('-1');
    await key(arrow, 'Delete');
    expect(lastOp(m)).toEqual({ op: 'path_set', id: 'lib/frei', patch: { requires: null }, if_match: 'sha256:frei' });
    await key(hit(page, 'p:lib/ohm>p:lib/frei')!, 'Enter');
    const menu = page.querySelector('[data-pathmap-edge-menu]')!;
    expect(menu.getAttribute('aria-label')).toBe('Pfeil von Ohm zu Frei, weich, offen');
    // a disclosure, not an ARIA menu: the arrow says it is open, and no popup of the role menu is announced
    const opened = hit(page, 'p:lib/ohm>p:lib/frei')!;
    expect(opened.getAttribute('aria-expanded')).toBe('true');
    expect(menu.getAttribute('role')).toBe('group');
    expect(opened.hasAttribute('aria-haspopup')).toBe(false);
    const toggle = menu.querySelector<HTMLButtonElement>('[data-edge-toggle]')!;
    expect(toggle.textContent).toBe('Hart machen');
    toggle.click();
    await settle();
    expect(lastOp(m)).toEqual({ op: 'path_set', id: 'lib/frei', patch: { requires_gate: 'hard' }, if_match: 'sha256:frei' });
    expect(page.querySelector('[data-pathmap-edge-menu]')).toBeNull();
  });

  it("an arrow between projects is a project's: project_set at the project that builds on it", async () => {
    const { m, page } = await edit();
    await key(hit(page, 'j:lib/basis>j:lib/oben')!, 'Delete');
    expect(lastOp(m)).toEqual({ op: 'project_set', id: 'lib/oben', patch: { requires: null } });
  });

  it("the engine's refusal of a circle is shown in its words", async () => {
    const { m, page } = await edit();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'path_set', id: 'lib/gatter', ok: false, error: { code: 'invalid_argument', message: 'requires: lib/gatter -> lib/ohm -> lib/gatter is a circle' } }],
    } as unknown as Result;
    const ohm = box(page, 'lib/ohm')!;
    ohm.focus();
    await settle();
    await key(ohm, 'l');
    box(page, 'lib/gatter')!.focus();
    await settle();
    await key(box(page, 'lib/gatter')!, 'Enter');
    expect(lastOp(m)).toMatchObject({ op: 'path_set', id: 'lib/gatter' });
    await vi.waitFor(() => expect(m.app.toast?.text).toContain('lib/gatter -> lib/ohm -> lib/gatter is a circle'));
  });

  it('without path_set nothing is offered: no drag, no l, no arrow controls', async () => {
    const { m, page } = await show({ items: versioned });
    const ohm = box(page, 'lib/ohm')!;
    expect(ohm.draggable).toBe(false);
    expect(ohm.querySelector('.grip')).toBeNull();
    ohm.focus();
    await settle();
    await key(ohm, 'l');
    expect(note(page)).toBe('');
    expect(page.querySelector('path.hit')).toBeNull();
    expect(m.hub.sent).toHaveLength(0);
  });
});

describe('PathMapView: pinch zoom', () => {
  const touch = (el: Element, type: string, pts: Array<[number, number]>) => {
    const e = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'touches', { value: pts.map(([clientX, clientY]) => ({ clientX, clientY })) });
    el.dispatchEvent(e);
    return e;
  };
  const width = (page: HTMLElement) => parseFloat(page.querySelector<HTMLElement>('.canvas')!.style.width);

  it('two fingers zoom by their distance (within 50-150 %), and the page pinch is stopped; one finger is left alone', async () => {
    const { page } = await show();
    const scroller = page.querySelector<HTMLElement>('.scroller')!;
    const w0 = width(page);
    touch(scroller, 'touchstart', [[0, 0], [100, 0]]);
    expect(touch(scroller, 'touchmove', [[0, 0], [200, 0]]).defaultPrevented).toBe(true);
    await settle();
    expect(width(page) / w0).toBeCloseTo(1.5, 1);
    touch(scroller, 'touchmove', [[0, 0], [2000, 0]]);
    await settle();
    expect(width(page) / w0).toBeCloseTo(1.5, 1);
    touch(scroller, 'touchend', []);
    touch(scroller, 'touchstart', [[0, 0]]);
    const one = touch(scroller, 'touchmove', [[50, 50]]);
    expect(one.defaultPrevented).toBe(false);
    expect(width(page) / w0).toBeCloseTo(1.5, 1);
  });

  it('a slow pinch (steps under the rounding of the zoom) ends where one big step does', async () => {
    const { page } = await show();
    const scroller = page.querySelector<HTMLElement>('.scroller')!;
    const w0 = width(page);
    touch(scroller, 'touchstart', [[0, 0], [200, 0]]);
    for (let g = 200.5; g <= 260; g += 0.5) touch(scroller, 'touchmove', [[0, 0], [g, 0]]);
    await settle();
    expect(width(page) / w0).toBeCloseTo(1.3, 2);
  });
});
