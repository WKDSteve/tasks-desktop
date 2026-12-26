// @vitest-environment jsdom
// The task float of a learning point in the view of the paths: a click on the title opens it over the list with the task,
// "done when" and the proof of the exercise block under the point; the result is written into the note and then the
// point is learned (two writes, the second on the version of the first); a point whose proof is missing is not ticked
// without it; a point without a block says so. The texts are the plan's and are never put in as HTML.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument, PathNode, PathProgress, Result } from '../lib/contract';
import { task } from '../lib/fixtures';
import PathsView from './PathsView.svelte';

// the player of a recording opens beside the page (`show`)
HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
const progress = (p: Partial<PathProgress> = {}): PathProgress => ({ learned: 0, seen: 0, dropped: 0, open: 0, blocked: 0, total: 0, ...p });
function node(index: number, n: Partial<PathNode>): PathNode {
  return { index, line: index + 10, depth: 0, children: 0, mark: '[ ]', state: 'open', derived: 'open', closed: false, label: `point ${index}`, progress: progress({ open: 1, total: 1 }), ...n };
}
const BLOCK = [
  '**Aufgabe:** Lege drei Dateien an und liste sie mit `ls -l`. <img src=x onerror=alert(1)>',
  '**Fertig, wenn:** Du nennst die Spalten.',
  '**Nachweis:** Füge die Ausgabe ein.',
  '**Ergebnis:**',
].join('\n');
const ENTRY = {
  id: 'all/cli', area: 'all', slug: 'cli', title: 'CLI', areas: [], summary: '', has_tree: true, points: 3,
  progress: progress({ open: 3, total: 3 }), file: 'all/ROADMAP/paths/cli.md', etag: 'e1', valid: true, problems: [],
};
function doc(): PathDocument {
  return {
    kind: 'tasks.path', rev: 'r', digest: 'd', path: ENTRY, body: '', body_truncated: false,
    nodes: [
      // the engine says the point needs its proof (capability `path_needs_result`)
      node(1, { key: 'ls', label: 'Üben: ls', note: BLOCK, needs_result: true }),
      node(2, { key: 'plain', label: 'Lesen' }),
      node(3, { key: 'noproof', label: 'Üben: ohne Beleg', note: '**Aufgabe:** Mach es.' }),
    ],
    progress: progress({ open: 3, total: 3 }),
    tree_problems: [],
  } as unknown as PathDocument;
}
const answer = (results: object[], ok = true): Result => ({ kind: 'tasks.result', ok, dry_run: false, results }) as unknown as Result;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;
async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}
async function show(capabilities: string[] | null = null, path: PathDocument = doc()): Promise<{ m: Made; page: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = capabilities;
  m.hub.doc = snapshot([task('all/x', { status: 'doing' })], 'rev:1');
  m.hub.pathsDoc = { kind: 'tasks.paths', rev: 'p1', digest: 'd', items: [ENTRY], incomplete: [] };
  m.hub.pathDocs.set('all/cli', path);
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  mounted = mount(PathsView, { target: page, props: { app: m.app } });
  await settle();
  await vi.waitFor(() => expect(page.querySelector('[data-point="ls"]')).not.toBeNull());
  return { m, page };
}
const point = (page: HTMLElement, key: string) => page.querySelector<HTMLElement>(`[data-point="${key}"]`)!;
const sentOps = (m: Made) => m.hub.sent.flatMap((r) => r.ops);
async function openFloat(page: HTMLElement, key: string): Promise<HTMLElement> {
  point(page, key).querySelector<HTMLButtonElement>('button.title-open')!.click();
  await vi.waitFor(() => expect(page.querySelector('dialog[data-exercise]')).not.toBeNull());
  await settle();
  return page.querySelector<HTMLElement>('dialog[data-exercise]')!;
}
function type(float: HTMLElement, text: string): void {
  const area = float.querySelector<HTMLTextAreaElement>('textarea')!;
  area.value = text;
  area.dispatchEvent(new Event('input', { bubbles: true }));
}
const button = (float: HTMLElement, attr: string) => float.querySelector<HTMLButtonElement>(`[${attr}]`)!;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('task float of a learning point', () => {
  it('opens on the title with the three parts, shows the plan text as text and keeps the block out of the list', async () => {
    const { page } = await show();
    expect(point(page, 'ls').querySelector('.note')).toBeNull();
    const float = await openFloat(page, 'ls');
    expect(float.querySelector('[data-part="aufgabe"]')?.textContent).toContain('Lege drei Dateien an');
    expect(float.querySelector('[data-part="fertig"]')?.textContent).toContain('Du nennst die Spalten.');
    expect(float.querySelector('[data-part="nachweis"]')?.textContent).toContain('Füge die Ausgabe ein.');
    expect(float.querySelector('[data-part="aufgabe"] code')?.textContent).toBe('ls -l');
    expect(float.querySelector('img')).toBeNull();
    expect(page.querySelector('[data-point="ls"]')).not.toBeNull();
  });

  it('does not tick without a result: it says so and sends nothing', async () => {
    const { m, page } = await show();
    const float = await openFloat(page, 'ls');
    button(float, 'data-exercise-learned').click();
    await settle();
    expect(float.querySelector('#exercise-missing')).not.toBeNull();
    expect(sentOps(m)).toEqual([]);
  });

  it('writes the result and the state in one node_set on the version read', async () => {
    const { m, page } = await show();
    const float = await openFloat(page, 'ls');
    type(float, 'total 12');
    button(float, 'data-exercise-learned').click();
    await vi.waitFor(() => expect(sentOps(m)).toHaveLength(1));
    expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'all/cli', point: 'ls', state: 'learned', result: 'total 12', if_match: 'e1' }]);
  });

  it('Save result writes the result alone, and leaves the float open', async () => {
    const { m, page } = await show();
    const float = await openFloat(page, 'ls');
    type(float, 'halb fertig');
    float.querySelector<HTMLButtonElement>('.actions button:not(.primary)')!.click();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'all/cli', point: 'ls', result: 'halb fertig', if_match: 'e1' }]));
    expect((float as HTMLDialogElement).open).toBe(true);
  });

  it('says the refusal of the engine in words and stays open', async () => {
    const { m, page } = await show();
    m.hub.ops_queue.push(
      answer(
        [{ n: 1, op: 'node_set', ok: false, error: { code: 'invalid_argument', message: 'learned needs a result: write the **Ergebnis:** line under the point (LP-04)' } }],
        false,
      ),
    );
    const float = await openFloat(page, 'ls');
    type(float, 'x');
    button(float, 'data-exercise-learned').click();
    await vi.waitFor(() => expect(float.querySelector('[data-exercise-refusal]')).not.toBeNull());
    expect(float.querySelector('[data-exercise-refusal]')?.textContent).toContain('Ergebnis');
    expect(float.querySelector('[data-exercise-refusal]')?.textContent).not.toContain('LP-04');
    expect((float as HTMLDialogElement).open).toBe(true);
  });

  it('a point without a proof line is learned from the float without a result', async () => {
    const { m, page } = await show();
    const float = await openFloat(page, 'noproof');
    expect(float.querySelector('[data-part="nachweis"]')).toBeNull();
    button(float, 'data-exercise-learned').click();
    await vi.waitFor(() => expect(sentOps(m)).toEqual([{ op: 'node_set', id: 'all/cli', point: 'noproof', state: 'learned', if_match: 'e1' }]));
  });

  it('a point without a task text shows a hint instead of an empty float', async () => {
    const { page } = await show();
    const float = await openFloat(page, 'plain');
    expect(float.querySelector('[data-part]')).toBeNull();
    expect(float.querySelector('.none')?.textContent).toContain('keinen Aufgabentext');
  });

  it('a tick on the mark of a point that needs its proof opens the float and sends nothing', async () => {
    const { m, page } = await show();
    point(page, 'ls').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(page.querySelector('dialog[data-exercise]')).not.toBeNull());
    expect(sentOps(m)).toEqual([]);
  });

  it("whether a point needs its proof is the engine's needs_result; an engine before it is asked from the note", async () => {
    // the engine does not flag the point: the tick goes, whatever the note says
    const unflagged = doc();
    unflagged.nodes = unflagged.nodes.map((n) => ({ ...n, needs_result: undefined }));
    const engine = await show(null, unflagged);
    point(engine.page, 'ls').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(sentOps(engine.m).map((op) => op.op)).toEqual(['node_set']));
    expect(engine.page.querySelector('dialog[data-exercise]')).toBeNull();
    void unmount(mounted!);
    mounted = undefined;
    engine.m.app.stop();
    document.body.replaceChildren();
    // without the capability the note is asked early, as before
    const old = await show(['paths', 'path', 'node_note', 'node_result'], unflagged);
    point(old.page, 'ls').querySelector<HTMLButtonElement>('button.mark')!.click();
    await vi.waitFor(() => expect(old.page.querySelector('dialog[data-exercise]')).not.toBeNull());
    expect(sentOps(old.m)).toEqual([]);
  });

  it('asks before Escape throws a typed result away; untouched it closes at once', async () => {
    const { m, page } = await show();
    const float = await openFloat(page, 'ls');
    type(float, 'total 12');
    const escape = () =>
      float.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    escape();
    await settle();
    expect((float as HTMLDialogElement).open).toBe(true);
    expect(float.querySelector('.leave-ask')).not.toBeNull();
    expect((float.querySelector('textarea') as HTMLTextAreaElement).value).toBe('total 12');
    float.querySelector<HTMLButtonElement>('.leave-ask button:first-of-type')!.click();
    await vi.waitFor(() => expect(page.querySelector('dialog[data-exercise]')).toBeNull());
    expect(sentOps(m)).toEqual([]);

    const again = await openFloat(page, 'ls');
    again.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    await vi.waitFor(() => expect(page.querySelector('dialog[data-exercise]')).toBeNull());
  });

  it('closes with its button and gives the focus back to the point', async () => {
    const { page } = await show();
    const float = await openFloat(page, 'ls');
    button(float, 'data-exercise-close').click();
    await vi.waitFor(() => expect(page.querySelector('dialog[data-exercise]')).toBeNull());
    await settle();
    expect(point(page, 'ls').contains(document.activeElement)).toBe(true);
  });
  it('keeps the float and what is typed when reading the path again fails', async () => {
    const { m, page } = await show();
    const float = await openFloat(page, 'ls');
    type(float, 'total 12');
    // Every read of the path from now on fails (a write and the change it causes each read it again).
    for (let i = 0; i < 4; i += 1) {
      const refused = Promise.reject(new ApiError(503, 'busy', 'the engine is busy'));
      refused.catch(() => undefined);
      m.hub.pathGates.push(refused);
    }
    const asked = m.hub.pathCalls.length;
    m.app.writes += 1;
    await vi.waitFor(() => expect(m.hub.pathCalls.length).toBeGreaterThan(asked));
    await settle();
    const still = page.querySelector<HTMLDialogElement>('dialog[data-exercise]');
    expect(still).not.toBeNull();
    expect(still!.querySelector('textarea')!.value).toBe('total 12');
    expect(page.querySelector('[data-path-reread-failed]')).not.toBeNull();
  });

  it('a point without a key whose name moves to a new point above closes the float with a hint and writes nothing', async () => {
    const { m, page } = await show();
    const keyless = (): PathDocument => {
      const d = doc();
      return { ...d, nodes: [node(1, { label: 'Üben: ls', note: BLOCK }), ...d.nodes.slice(1)] } as PathDocument;
    };
    m.hub.pathDocs.set('all/cli', keyless());
    m.app.writes += 1;
    await vi.waitFor(() => expect(page.querySelector('[data-point="#1"]')).not.toBeNull());
    const float = await openFloat(page, '#1');
    type(float, 'total 12');
    const grown = keyless();
    grown.path = { ...grown.path, etag: 'e2' };
    grown.nodes = [node(1, { label: 'Üben: ls', note: '**Aufgabe:** Ein anderer Punkt.\n**Nachweis:** Zeig es.\n**Ergebnis:**' }), ...grown.nodes.map((n) => ({ ...n, index: n.index + 1, line: n.line + 1 }))];
    m.hub.pathDocs.set('all/cli', grown);
    m.app.writes += 1;
    await vi.waitFor(() => expect(page.querySelector('[data-point="#2"]')).not.toBeNull());
    await settle();
    const open = page.querySelector<HTMLElement>('dialog[data-exercise]');
    if (open) button(open, 'data-exercise-learned').click();
    await settle();
    expect(sentOps(m)).toEqual([]);
    expect(open).toBeNull();
    expect(m.app.toast?.kind).toBe('error');
  });
  describe('two points without a key under the same label', () => {
    const OTHER = '**Aufgabe:** Ein anderer Punkt.\n**Nachweis:** Zeig es.\n**Ergebnis:**';
    const twins = (): PathDocument => {
      const d = doc();
      return {
        ...d,
        nodes: [node(1, { label: 'Üben: ls', note: OTHER }), node(2, { label: 'Üben: ls', note: BLOCK }), ...d.nodes.slice(1).map((n) => ({ ...n, index: n.index + 1, line: n.line + 1 }))],
      } as PathDocument;
    };
    async function floatOnSecond(m: Made, page: HTMLElement): Promise<HTMLElement> {
      m.hub.pathDocs.set('all/cli', twins());
      m.app.writes += 1;
      await vi.waitFor(() => expect(page.querySelector('[data-point="#2"]')).not.toBeNull());
      const float = await openFloat(page, '#2');
      type(float, 'total 12');
      return float;
    }
    async function readAgain(m: Made, page: HTMLElement, nodes: PathNode[], shows: string): Promise<void> {
      const d = twins();
      m.hub.pathDocs.set('all/cli', { ...d, path: { ...d.path, etag: 'e2' }, nodes } as PathDocument);
      m.app.writes += 1;
      await vi.waitFor(() => expect(page.querySelector(`[data-point="${shows}"]`)).not.toBeNull());
      await settle();
    }

    it('the one above goes and one comes below: the float closes with a hint and writes nothing', async () => {
      const { m, page } = await show();
      await floatOnSecond(m, page);
      const d = twins();
      // The second point is now the first of its label; the name it had ("the second Üben: ls") is the new one at the end.
      const nodes = [{ ...d.nodes[1]!, index: 1, line: 11 }, ...d.nodes.slice(2).map((n) => ({ ...n, index: n.index - 1, line: n.line - 1 })), node(5, { label: 'Üben: ls', note: OTHER })];
      await readAgain(m, page, nodes, '#5');
      const open = page.querySelector<HTMLElement>('dialog[data-exercise]');
      if (open) button(open, 'data-exercise-learned').click();
      await settle();
      expect(sentOps(m)).toEqual([]);
      expect(open).toBeNull();
      expect(m.app.toast?.kind).toBe('error');
    });

    it('one more comes at the end: the float stays with what is typed and writes into its own point', async () => {
      const { m, page } = await show();
      await floatOnSecond(m, page);
      const d = twins();
      await readAgain(m, page, [...d.nodes, node(6, { label: 'Üben: ls', note: OTHER })], '#6');
      const open = page.querySelector<HTMLElement>('dialog[data-exercise]');
      expect(open).not.toBeNull();
      expect(open!.querySelector('textarea')!.value).toBe('total 12');
      button(open!, 'data-exercise-learned').click();
      await vi.waitFor(() => expect(sentOps(m)).toHaveLength(1));
      expect(sentOps(m)[0]).toMatchObject({ op: 'node_set', point: '#2', state: 'learned', result: 'total 12', if_match: 'e2' });
    });
  });
});

describe('a place of a recording in the task of a learning point', () => {
  const NOTE = '**Aufgabe:** Sieh dir [02:00](assets/videos/ls.webm#t=120) an.';
  function pathWith(folder: boolean): PathDocument {
    const d = doc();
    (d as unknown as { path: object }).path = { ...ENTRY, ...(folder ? { folder: true } : {}) };
    (d.nodes as PathNode[])[0] = node(1, { key: 'ls', label: 'Üben: ls', note: NOTE });
    (d.nodes as PathNode[])[2] = node(3, { key: 'noproof', label: 'Üben: zwei', note: '**Aufgabe:** Ab [00:30](assets/videos/two.webm#t=30).' });
    return d;
  }

  it('plays a file of the folder of the path, in the float, and the player goes with the float', async () => {
    const { m, page } = await show(null, pathWith(true));
    const float = await openFloat(page, 'ls');
    const place = float.querySelector<HTMLButtonElement>('[data-part="aufgabe"] button[data-recording]')!;
    expect(`${place.textContent} ${place.dataset.at}`).toBe('02:00 120');
    expect(m.hub.mediaReads).toEqual([]);
    place.click();
    await vi.waitFor(() => expect(m.hub.mediaReads).toEqual(['path all/cli assets/videos/ls.webm bytes=0-']));
    // the player stands in the float: over the page it would be behind a modal float
    await vi.waitFor(() => expect(float.querySelector<HTMLDialogElement>('[data-video-float]')?.open).toBe(true));

    // another exercise: nothing of the player of the one before is there
    button(float, 'data-exercise-close').click();
    await vi.waitFor(() => expect(page.querySelector('dialog[data-exercise]')).toBeNull());
    expect(page.querySelector('[data-video-float]')).toBeNull();
    const second = await openFloat(page, 'noproof');
    expect(second.querySelector<HTMLDialogElement>('[data-video-float]')?.open ?? false).toBe(false);
    expect(m.hub.mediaReads).toHaveLength(1);
    second.querySelector<HTMLButtonElement>('button[data-recording]')!.click();
    await vi.waitFor(() => expect(m.hub.mediaReads.at(-1)).toBe('path all/cli assets/videos/two.webm bytes=0-'));
  });

  it('keeps the player and the typed chapters when the path is read again or the result is saved', async () => {
    const d = pathWith(true);
    const { m, page } = await show(null, d);
    m.hub.mediaAnswers.set('assets/videos/ls.webm', new Blob(['0123'], { type: 'video/webm' }));
    m.hub.chaptersDocs.set('all/cli', {
      kind: 'tasks.chapters', rev: 'r', digest: 'd', id: 'all/cli', valid: true, problems: [],
      recordings: [{ asset: 'assets/videos/ls.webm', file: 'y', etag: 'e', chapters: [{ start_ms: 0, title: 'Intro' }], problems: [] }],
    });
    const float = await openFloat(page, 'ls');
    float.querySelector<HTMLButtonElement>('[data-part="aufgabe"] button[data-recording]')!.click();
    const player = () => float.querySelector<HTMLDialogElement>('[data-video-float]');
    await vi.waitFor(() => expect(float.querySelector('[data-chapters-edit]')).not.toBeNull());
    float.querySelector<HTMLButtonElement>('[data-chapters-edit]')!.click();
    await vi.waitFor(() => expect(float.querySelector('[data-chapter-form]')).not.toBeNull());

    // the path read again, nothing in it changed
    const read = m.hub.pathCalls.length;
    const asked = m.hub.chaptersCalls.length;
    m.app.writes += 1;
    await vi.waitFor(() => expect(m.hub.pathCalls.length).toBeGreaterThan(read));
    await settle();
    expect(player()?.open).toBe(true);
    expect(float.querySelector('[data-chapter-form]')).not.toBeNull();
    // the chapters are asked once for the write, not once more for the player taken for another item
    expect(m.hub.chaptersCalls.length).toBe(asked + 1);

    // the result saved: the note of the point is another one, the point and its recording are the same
    const saved = pathWith(true);
    (saved.nodes as PathNode[])[0] = node(1, { key: 'ls', label: 'Üben: ls', note: `${NOTE}\n**Ergebnis:** total 12` });
    m.hub.pathDocs.set('all/cli', saved);
    type(float, 'total 12');
    float.querySelector<HTMLButtonElement>('.actions button:not(.primary)')!.click();
    await vi.waitFor(() => expect(sentOps(m)).toHaveLength(1));
    await settle();
    await vi.waitFor(() => expect(m.hub.pathCalls.length).toBeGreaterThan(read + 1));
    await settle();
    expect(player()?.open).toBe(true);
    expect(float.querySelector('[data-chapter-form]')).not.toBeNull();
  });

  it('stays its words in a path that is one file', async () => {
    const { m, page } = await show(null, pathWith(false));
    const float = await openFloat(page, 'ls');
    expect(float.querySelector('button[data-recording]')).toBeNull();
    expect(float.querySelector('[data-part="aufgabe"]')?.textContent).toContain('02:00');
    expect(m.hub.mediaReads).toEqual([]);
  });
});
