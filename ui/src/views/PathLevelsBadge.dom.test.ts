// @vitest-environment jsdom
// A badge drawn by ai-desktop in the form of the levels: the button only with ai-desktop found, its functions shown and
// an engine that stores a badge; the proposal shown as a picture only; Accept puts it into the row and writes nothing;
// the picture is stored when the levels are saved, and only then; Reject and a form closed without saving leave nothing.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { PathDocument } from '../lib/contract';
import type { BadgeJobState } from '../lib/pathBadge';
import PathLevels from './PathLevels.svelte';

type Made = ReturnType<typeof make>;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle r="4"/></svg>';

function doc(etag = 'e1'): PathDocument {
  return {
    kind: 'tasks.path',
    rev: 'r',
    digest: 'd',
    path: { id: 'lib/lua', area: 'lib', slug: 'lua', title: 'Lua lernen', areas: [], etag, assets: ['assets/badges/alt.png'], valid: true, problems: [] },
    body: '',
    body_truncated: false,
    nodes: [],
    levels: [
      { ref: '1', number: 1, line: 20, kind: 'xp', threshold: 20, name: 'Einsteiger', given: false, reached: false },
      { ref: '2', number: 2, line: 21, kind: 'xp', threshold: 60, name: 'Profi', badge: 'assets/badges/alt.png', given: false, reached: false },
    ],
    tree_problems: [],
  } as unknown as PathDocument;
}

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;
let made_urls: string[] = [];
let revoked: string[] = [];
beforeEach(() => {
  made_urls = [];
  revoked = [];
  // jsdom has no object URLs: counted here, so every address made is known to be given back.
  URL.createObjectURL = () => {
    const url = `blob:test/${made_urls.length + 1}`;
    made_urls.push(url);
    return url;
  };
  URL.revokeObjectURL = (url: string) => void revoked.push(url);
});
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
  }
  flushSync();
}

async function show(o: { ai?: boolean; wanted?: boolean; capabilities?: string[] } = {}) {
  const m = make({ token: 't', prefs: new Map([['tasks-desktop.ai', o.wanted === false ? 'off' : 'on']]) });
  made = m;
  m.hub.capabilities = o.capabilities ?? ['paths', 'path', 'path_levels', 'attach', 'attach_badge'];
  m.hub.aiDesktopFound = { installed: o.ai ?? true, running: o.ai ?? true };
  m.hub.doc = snapshot([], 'rev:1');
  const calls: string[] = [];
  const answers = {
    status: 'running',
    state: { status: 'done', image: { state: 'ready', format: 'svg' } } as BadgeJobState,
    picture: SVG,
    refuse: null as ApiError | null,
    taken: null as ApiError | null,
  };
  Object.assign(m.hub, {
    askBadge: async (path: string, prompt: string) => {
      calls.push(`ask ${path} ${prompt}`);
      if (answers.refuse) throw answers.refuse;
      return { job_id: 'j', status: answers.status, private: false };
    },
    badgeJob: async () => answers.state,
    confirmBadge: async () => void calls.push('confirm'),
    dropBadge: async () => void calls.push('drop'),
    badgePicture: async () => {
      calls.push('picture');
      if (answers.taken) throw answers.taken;
      return new Blob([answers.picture], { type: 'image/svg+xml' });
    },
  });
  await m.app.start(null);
  const page = document.createElement('div');
  document.body.append(page);
  const sent: unknown[] = [];
  let closed = 0;
  const written = { ok: true };
  mounted = mount(PathLevels, {
    target: page,
    props: {
      app: m.app,
      doc: doc(),
      busy: false,
      send: async (op: unknown) => {
        sent.push(op);
        return written.ok;
      },
      onclose: () => void (closed += 1),
    },
  });
  await settle();
  return { m, page, calls, answers, sent, written, closed: () => closed };
}
const openers = (page: HTMLElement) => [...page.querySelectorAll<HTMLButtonElement>('[data-badge-open]')];
const q = <T extends HTMLElement = HTMLElement>(page: HTMLElement, selector: string) => page.querySelector<T>(selector);
function type(field: HTMLInputElement, value: string): void {
  field.value = value;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}
/** Opens the panel of level 1, types the prompt and draws; resolves once the proposal (or the failure) shows. */
async function draw(page: HTMLElement, prompt = 'ein roter Stern'): Promise<void> {
  if (!q(page, '[data-badge-ask]')) {
    openers(page)[0]!.click();
    await settle();
  }
  type(q<HTMLInputElement>(page, '[data-badge-prompt]')!, prompt);
  q<HTMLButtonElement>(page, '[data-badge-draw], [data-badge-again]')!.click();
  await vi.waitFor(() => expect(q(page, '[data-badge-preview], [data-badge-failed], [data-badge-answered], [data-badge-yes]')).not.toBeNull());
  await settle();
}
const badgeSelect = (page: HTMLElement, i: number) => q<HTMLSelectElement>(page, `#level-badge-${i}`)!;

describe('PathLevels: a badge drawn by ai-desktop', () => {
  it('offers the button at each level with ai-desktop found, its functions shown and an engine that stores a badge', async () => {
    const { page } = await show();
    expect(openers(page).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Abzeichen für Level 1 von ai-desktop zeichnen lassen',
      'Abzeichen für Level 2 von ai-desktop zeichnen lassen',
    ]);
    expect(q(page, '[data-badge-no-ai]')).toBeNull();
  });

  it.each([
    ['ai-desktop missing: one sentence, no button', { ai: false }, true],
    ['the functions hidden: nothing', { wanted: false }, false],
    ['the functions hidden and ai-desktop missing: nothing', { wanted: false, ai: false }, false],
    ['an engine that stores no badge: nothing', { capabilities: ['paths', 'path', 'path_levels', 'attach'] }, false],
    ['such an engine and no ai-desktop: nothing', { capabilities: ['paths', 'path', 'path_levels'], ai: false }, false],
  ])('%s', async (_, o, sentence) => {
    const { page } = await show(o);
    expect(openers(page)).toHaveLength(0);
    expect(q(page, '[data-badge-no-ai]') !== null).toBe(sentence);
    if (sentence) expect(q(page, '[data-badge-no-ai]')!.textContent).toBe('ai-desktop könnte ein Abzeichen zeichnen, wurde auf diesem Rechner aber nicht gefunden.');
  });

  it('sends only the words typed, and shows the proposal as a picture from an address of the page: no link, no markup', async () => {
    const { page, calls, sent, m } = await show();
    await draw(page, '  ein roter Stern ');
    expect(calls).toEqual(['ask lib/lua ein roter Stern', 'picture']);
    const img = q<HTMLImageElement>(page, '[data-badge-preview]')!;
    expect(img.getAttribute('src')).toBe('blob:test/1');
    expect(img.alt).toBe('Vorschlag für das Abzeichen von Level 1');
    const panel = q(page, '[data-badge-ask]')!;
    expect(panel.querySelectorAll('a, svg, iframe, object, embed')).toHaveLength(0);
    expect([...panel.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Annehmen', 'Ablehnen', 'Nochmal']);
    // nothing was written and nothing stored
    expect(sent).toEqual([]);
    expect(m.hub.uploads).toEqual([]);
  });

  it('asks for a few words first, and Enter in the field draws instead of saving the levels', async () => {
    const { page, calls, sent } = await show();
    openers(page)[0]!.click();
    await settle();
    q<HTMLButtonElement>(page, '[data-badge-draw]')!.click();
    await settle();
    const field = q<HTMLInputElement>(page, '[data-badge-prompt]')!;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(calls).toEqual([]);
    type(field, 'ein Pferd');
    expect(field.getAttribute('aria-invalid')).toBeNull();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(q(page, '[data-badge-preview]')).not.toBeNull());
    expect(calls).toEqual(['ask lib/lua ein Pferd', 'picture']);
    expect(sent).toEqual([]);
  });

  it('Accept puts the picture into the row and writes nothing; Save stores it and then writes the levels on the new version', async () => {
    const { page, sent, m, closed } = await show();
    const upload = m.hub.upload.bind(m.hub);
    m.hub.upload = async (id, file, kind) => {
      const result = await upload(id, file, kind);
      Object.assign(result.results[0]!, { etag_before: 'e1', etag_after: 'e2' });
      return result;
    };
    await draw(page);
    q<HTMLButtonElement>(page, '[data-badge-accept]')!.click();
    await settle();
    expect(q(page, '[data-badge-ask]')).toBeNull();
    const name = badgeSelect(page, 0).value;
    expect(name).toMatch(/^assets\/badges\/badge-[0-9a-f]{8}\.svg$/);
    expect(badgeSelect(page, 0).selectedOptions[0]!.textContent).toBe(`${name.slice('assets/badges/'.length)} (neu, noch nicht abgelegt)`);
    // the other row may take the new picture too, and keeps its own
    expect([...badgeSelect(page, 1).options].map((o) => o.value)).toEqual(['', name, 'assets/badges/alt.png']);
    expect(badgeSelect(page, 1).value).toBe('assets/badges/alt.png');
    expect(q<HTMLImageElement>(page, '[data-badge-fresh]')!.getAttribute('src')).toBe('blob:test/2');
    expect(revoked).toEqual(['blob:test/1']);
    expect(m.hub.uploads).toEqual([]);
    expect(sent).toEqual([]);

    q<HTMLFormElement>(page, '[data-levels-form]')!.requestSubmit();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(m.hub.uploads).toEqual([{ id: 'lib/lua', name: name.slice('assets/badges/'.length), kind: 'badge' }]);
    expect(sent[0]).toMatchObject({ op: 'path_levels', id: 'lib/lua', if_match: 'e2', levels: { list: [{ threshold: 20, badge: name }, { threshold: 60, badge: 'assets/badges/alt.png' }] } });
    await vi.waitFor(() => expect(closed()).toBe(1));
    expect(revoked).toEqual(['blob:test/1', 'blob:test/2']);
  });

  it('stores no picture a row no longer names', async () => {
    const { page, sent, m } = await show();
    await draw(page);
    q<HTMLButtonElement>(page, '[data-badge-accept]')!.click();
    await settle();
    const select = badgeSelect(page, 0);
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    flushSync();
    q<HTMLFormElement>(page, '[data-levels-form]')!.requestSubmit();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(m.hub.uploads).toEqual([]);
    expect(sent[0]).toMatchObject({ op: 'path_levels', if_match: 'e1' });
  });

  it('Reject and a form closed without saving leave nothing: no upload, no operation, every address given back', async () => {
    const { page, sent, m } = await show();
    await draw(page);
    q<HTMLButtonElement>(page, '[data-badge-reject]')!.click();
    await settle();
    expect(q(page, '[data-badge-ask]')).toBeNull();
    expect(badgeSelect(page, 0).value).toBe('');
    expect(revoked).toEqual(['blob:test/1']);
    // a second one is accepted, then the form goes without Save
    await draw(page);
    q<HTMLButtonElement>(page, '[data-badge-accept]')!.click();
    await settle();
    void unmount(mounted!);
    mounted = undefined;
    await settle();
    expect(m.hub.uploads).toEqual([]);
    expect(sent).toEqual([]);
    expect(revoked.toSorted()).toEqual(made_urls.toSorted());
  });

  it('Again lets the proposal go and draws a new one with the words as they stand', async () => {
    const { page, calls } = await show();
    await draw(page);
    type(q<HTMLInputElement>(page, '[data-badge-prompt]')!, 'ein blauer Stern');
    q<HTMLButtonElement>(page, '[data-badge-again]')!.click();
    await vi.waitFor(() => expect(q<HTMLImageElement>(page, '[data-badge-preview]')?.getAttribute('src')).toBe('blob:test/2'));
    expect(calls).toEqual(['ask lib/lua ein roter Stern', 'picture', 'ask lib/lua ein blauer Stern', 'picture']);
    expect(revoked).toEqual(['blob:test/1']);
  });

  it('shows no answer that is no picture, and says so', async () => {
    const { page, answers } = await show();
    answers.picture = '<html><body><svg onload="alert(1)"></svg></body></html>';
    await draw(page);
    expect(q(page, '[data-badge-preview]')).toBeNull();
    expect(q(page, '[data-badge-failed]')!.textContent).toBe('Die Antwort ist kein Bild, das ein Abzeichen sein kann (SVG oder PNG).');
    expect(made_urls).toEqual([]);
  });

  it('says that a picture answered in ai-desktop itself is answered, as a note and not as an error, and draws again', async () => {
    const { page, answers } = await show();
    answers.taken = new ApiError(409, 'no_picture', 'this job has no picture to take (any more)');
    await draw(page);
    const note = q(page, '[data-badge-answered]')!;
    expect(note.getAttribute('role')).toBe('status');
    expect(note.textContent).toContain('schon beantwortet');
    expect(q(page, '[data-badge-failed]')).toBeNull();
    expect(q(page, '[role="alert"]')).toBeNull();
    expect(q(page, '[data-badge-preview]')).toBeNull();
    expect(q(page, '[data-badge-accept]')).toBeNull();
    answers.taken = null;
    q<HTMLButtonElement>(page, '[data-badge-again]')!.click();
    await vi.waitFor(() => expect(q(page, '[data-badge-preview]')).not.toBeNull());
    expect(q(page, '[data-badge-answered]')).toBeNull();
  });

  it('says why there is no badge: ai-desktop not running, too old, or a job that drew nothing', async () => {
    const { page, answers } = await show();
    answers.refuse = new ApiError(503, 'ai_desktop_not_running', 'x');
    await draw(page);
    expect(q(page, '[data-badge-failed]')!.textContent).toBe('ai-desktop läuft nicht. Starte es und versuche es noch einmal.');
    answers.refuse = new ApiError(409, 'ai_desktop_too_old', 'x');
    await draw(page);
    await vi.waitFor(() => expect(q(page, '[data-badge-failed]')!.textContent).toBe('Dieses ai-desktop zeichnet noch keine Bilder. Es braucht ein Update.'));
    answers.refuse = null;
    answers.state = { status: 'done', image_error: 'the model drew nothing' };
    await draw(page);
    await vi.waitFor(() => expect(q(page, '[data-badge-failed]')!.textContent).toBe('Kein Abzeichen: the model drew nothing'));
  });

  it('sends the words of a private path to a model elsewhere only after a yes', async () => {
    const { page, calls, answers } = await show();
    answers.status = 'needs_confirmation';
    await draw(page);
    expect(calls).toEqual(['ask lib/lua ein roter Stern']);
    q<HTMLButtonElement>(page, '[data-badge-no]')!.click();
    await vi.waitFor(() => expect(q(page, '[data-badge-failed]')?.textContent).toBe('Es ging nichts an ein Modell.'));
    expect(calls).toEqual(['ask lib/lua ein roter Stern', 'drop']);
  });

  it('says when a picture could not be stored, and does not write the levels then', async () => {
    const { page, sent, m, closed } = await show();
    m.hub.upload = async () => ({ kind: 'tasks.result', ok: false, dry_run: false, results: [{ n: 1, op: 'attach', ok: false, error: { code: 'invalid_argument', message: 'attach: kind must be something else' } }] }) as never;
    await draw(page);
    q<HTMLButtonElement>(page, '[data-badge-accept]')!.click();
    await settle();
    q<HTMLFormElement>(page, '[data-levels-form]')!.requestSubmit();
    await vi.waitFor(() => expect(q(page, '[data-badge-put-failed]')).not.toBeNull());
    expect(q(page, '[data-badge-put-failed]')!.textContent).toBe('Das Abzeichen wurde nicht abgelegt, die Level sind nicht gespeichert: attach: kind must be something else');
    expect(sent).toEqual([]);
    expect(closed()).toBe(0);
  });
});
