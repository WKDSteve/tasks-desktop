// @vitest-environment jsdom
// The minutes of a meeting in a DOM, with their effects running: a typed line is one `meeting_capture` without
// `if_match` (a checklist several in one request), a line that reached no hub stays as a draft the page names and is
// written with its time once the hub answers a read again, a plain line is turned into a task afterwards, and the tab
// Result makes tasks of the follow-ups, saves the result and the link to the recording.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { MeetingEntry, TaskEntry } from '../lib/contract';
import { task } from '../lib/fixtures';
import { MINUTES_DRAFTS_KEY, minutesDraftsKey } from '../lib/minutes';

/** The drafts of the vault the hub of the tests reads (`FakeHub.vaultDoc`: `main`). */
const MAIN_DRAFTS = minutesDraftsKey('main');
import MeetingPage from './MeetingPage.svelte';

type Made = ReturnType<typeof make>;

const CAPS = ['meetings', 'meeting', 'meeting_ops', 'meeting_parse', 'attach'];
/** 2026-11-20 10:00 on the wall of this machine: the meeting `pub/now` is on. */
const NOW = new Date('2026-11-20T10:00:00').getTime();

function meeting(id: string, starts: string, ends: string, more: Partial<MeetingEntry> = {}): MeetingEntry {
  return {
    id,
    area: 'pub',
    slug: id.split('/')[1] ?? id,
    title: `Meeting ${id}`,
    status: 'planned',
    date: starts.slice(0, 10),
    time: starts.slice(11, 16),
    all_day: false,
    starts_at: starts,
    ends_at: ends,
    tasks: ['pub/a'],
    notify: [],
    tags: [],
    summary: '',
    participants: { total: 0 },
    agenda: { total: 0 },
    followups: { total: 0 },
    has_result: false,
    has_decisions: false,
    has_protocol: true,
    file: `pub/MEETINGS/${id}.md`,
    etag: `sha256:${id}`,
    valid: true,
    problems: [],
    ...more,
  } as MeetingEntry;
}

// jsdom has no modal dialogs
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function ready(prefs?: Map<string, string>, vault = 'main'): Promise<Made> {
  const m = make({ token: 't', now: NOW, ...(prefs ? { prefs } : {}) });
  m.hub.capabilities = CAPS;
  if (m.hub.vaultDoc) m.hub.vaultDoc = { ...m.hub.vaultDoc, active: vault };
  m.hub.doc = snapshot([task('pub/a', { etag: 'e1', meetings: ['pub/now'] } as Partial<TaskEntry>)]);
  m.hub.meetingItems = [meeting('pub/now', '2026-11-20T09:30', '2026-11-20T10:30')];
  m.hub.meetingBodies.set('pub/now', { body: 'Kurz.\n\n## Protokoll\n\n- 09:40 Folie fehlt\n\n## Folgeaufgaben\n' });
  await m.app.start(null);
  m.app.stop();
  made = m;
  return m;
}

function showPage(app: Made['app']): HTMLElement {
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(MeetingPage, { target, props: { app } });
  flushSync();
  return target;
}

async function settle(): Promise<void> {
  await tick();
  flushSync();
  await new Promise((r) => setTimeout(r, 0));
  flushSync();
}

async function typeAndSend(target: HTMLElement, text: string): Promise<void> {
  const input = target.querySelector('form.entry input') as HTMLInputElement;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
  (target.querySelector('form.entry') as HTMLFormElement).requestSubmit();
  await tick();
}

async function openOn(m: Made): Promise<HTMLElement> {
  const target = showPage(m.app);
  m.app.openMeeting('pub/now');
  await vi.waitFor(() => expect(target.querySelector('form.entry input')).not.toBeNull());
  return target;
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the minutes of a meeting', () => {
  it('shows the lines with their time and sends a typed line as one capture without if_match', async () => {
    const m = await ready();
    const target = await openOn(m);
    expect(target.querySelector('.lines')?.textContent).toContain('Folie fehlt');
    expect(target.querySelector('#minutes-help')?.textContent).toContain('A: Aufgabe');
    await typeAndSend(target, 'A: Folien an Kim');
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([
      { op: 'meeting_capture', id: 'pub/now', entry: { kind: 'task', text: 'Folien an Kim', at: '10:00' } },
    ]);
    await vi.waitFor(() => expect((target.querySelector('form.entry input') as HTMLInputElement).value).toBe(''));
  });

  it('sends a checklist as several tasks in one request', async () => {
    const m = await ready();
    const target = await openOn(m);
    await typeAndSend(target, '[] Raum; Beamer');
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops.map((op) => ('entry' in op ? op.entry : null))).toEqual([
      { kind: 'task', text: 'Raum', at: '10:00' },
      { kind: 'task', text: 'Beamer', at: '10:00' },
    ]);
  });

  it('keeps a line that reached no hub as a draft, says so, and writes it with its time once the hub answers a read', async () => {
    const prefs = new Map<string, string>();
    const m = await ready(prefs);
    const target = await openOn(m);
    // The write gets no answer, and the reads after it wait: the page shows the draft meanwhile.
    m.hub.next_ops = new ApiError(0, 'offline', 'no answer');
    let release!: () => void;
    m.hub.holdMeeting = new Promise<void>((r) => (release = r));
    await typeAndSend(target, 'B: Release Montag');
    await vi.waitFor(() => expect(target.querySelector('.drafts')?.textContent).toContain('1 Einträge'));
    expect(JSON.parse(prefs.get(MAIN_DRAFTS) ?? '{}')).toEqual({ 'pub/now': [{ kind: 'decision', text: 'Release Montag', at: '10:00' }] });
    expect(prefs.get(MINUTES_DRAFTS_KEY)).toBeUndefined();
    expect((target.querySelector('form.entry input') as HTMLInputElement).value).toBe('');
    // The hub answers again: the read comes, and the draft goes out as it was typed, with its time.
    m.hub.holdMeeting = null;
    release();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(2));
    expect(m.hub.sent[1]?.ops).toEqual([
      { op: 'meeting_capture', id: 'pub/now', entry: { kind: 'decision', text: 'Release Montag', at: '10:00' } },
    ]);
    await vi.waitFor(() => expect(target.querySelector('.drafts')).toBeNull());
    expect(prefs.get(MAIN_DRAFTS)).toBe('{}');
  });

  it('drops a line the engine refused instead of keeping it as a draft', async () => {
    const prefs = new Map<string, string>();
    const m = await ready(prefs);
    const target = await openOn(m);
    m.hub.next_ops = new ApiError(400, 'invalid_argument', 'entry.kind');
    await typeAndSend(target, 'Notiz');
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    await tick();
    expect(target.querySelector('.drafts')).toBeNull();
    expect(prefs.get(MAIN_DRAFTS)).toBeUndefined();
    expect(prefs.get(MINUTES_DRAFTS_KEY)).toBeUndefined();
  });

  it('turns a plain line into a task with its time, on the version read', async () => {
    const m = await ready();
    const target = await openOn(m);
    const turn = target.querySelector('button[aria-label="„Folie fehlt“ zu Aufgabe machen"]') as HTMLButtonElement;
    expect(turn).not.toBeNull();
    turn.click();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([
      { op: 'set_section', id: 'pub/now', heading: '## Protokoll', text: '', if_match: 'sha256:pub/now' },
      { op: 'meeting_capture', id: 'pub/now', entry: { kind: 'task', text: 'Folie fehlt', at: '09:40' } },
    ]);
  });

  it('draws a new board that becomes a line once it is saved, and offers a board of the minutes to draw on', async () => {
    globalThis.ResizeObserver ??= class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    } as unknown as typeof ResizeObserver;
    const m = await ready();
    m.hub.meetingBodies.set('pub/now', { body: 'Kurz.\n\n## Protokoll\n\n- 09:50 ![skizze](assets/boards/skizze.svg)\n' });
    const target = await openOn(m);
    await vi.waitFor(() => expect(target.querySelector('button[aria-label="Board skizze bearbeiten"]')).not.toBeNull());
    const open = [...target.querySelectorAll('.buttons button')].find((b) => b.textContent === '✎ Board') as HTMLButtonElement;
    open.click();
    flushSync();
    const svg = await vi.waitFor(() => {
      const found = target.querySelector('dialog.board svg[role="img"]');
      expect(found).not.toBeNull();
      return found as SVGSVGElement;
    });
    for (const [kind, x] of [['pointerdown', 10], ['pointermove', 60], ['pointerup', 90]] as const) {
      const e = new MouseEvent(kind, { bubbles: true, clientX: x, clientY: 40 });
      Object.defineProperties(e, { pointerType: { value: 'pen' }, pointerId: { value: 1 }, pressure: { value: 0.6 }, buttons: { value: 1 } });
      svg.dispatchEvent(e);
      flushSync();
    }
    ([...target.querySelectorAll('dialog.board button')].find((b) => b.textContent === 'Schließen') as HTMLButtonElement).click();
    await vi.waitFor(() => expect(m.hub.boards).toHaveLength(1));
    expect(m.hub.boards[0]?.name).toBe('board-2026-11-20-1000');
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([
      {
        op: 'meeting_capture',
        id: 'pub/now',
        entry: { kind: 'board', text: 'board-2026-11-20-1000', asset: 'assets/boards/board-2026-11-20-1000.svg', at: '10:00' },
      },
    ]);
    await vi.waitFor(() => expect(target.querySelector('dialog.board')).toBeNull());
  });
});

describe('the minutes, from one meeting to the next', () => {
  it('start empty for another meeting: what was typed belongs to the meeting it was typed in', async () => {
    const m = await ready();
    m.hub.meetingItems.push(meeting('pub/other', '2026-11-20T09:45', '2026-11-20T10:45'));
    const target = await openOn(m);
    const field = () => target.querySelector('form.entry input') as HTMLInputElement;
    field().value = 'halb getippt';
    field().dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    m.app.openMeeting('pub/other');
    await vi.waitFor(() => expect(target.querySelector('#meeting-page-title')?.textContent).toContain('pub/other'));
    await settle();
    expect(field().value).toBe('');
  });

  it('keeps a draft for the vault it was typed in: the page of another vault with a meeting of the same id neither shows nor writes it', async () => {
    const prefs = new Map<string, string>();
    // Vault main: the line reaches no hub and is kept.
    const a = await ready(prefs);
    let target = await openOn(a);
    a.hub.next_ops = new ApiError(0, 'offline', 'no answer');
    let release!: () => void;
    a.hub.holdMeeting = new Promise<void>((r) => (release = r));
    await typeAndSend(target, 'B: nur in main');
    await vi.waitFor(() => expect(target.querySelector('.drafts')?.textContent).toContain('1 Einträge'));
    // The page loads again for vault native (a switch: `App.selectVault`), whose meeting `pub/now` is another one.
    a.hub.holdMeeting = null;
    release();
    if (mounted) void unmount(mounted);
    mounted = undefined;
    a.app.stop();
    document.body.replaceChildren();
    const b = await ready(prefs, 'native');
    target = await openOn(b);
    await vi.waitFor(() => expect(b.hub.meetingReads.length).toBeGreaterThan(0));
    await settle();
    await new Promise((r) => setTimeout(r, 50));
    expect(target.querySelector('.drafts')).toBeNull();
    expect(b.hub.sent).toEqual([]);
    expect(JSON.parse(prefs.get(MAIN_DRAFTS) ?? '{}')).toEqual({ 'pub/now': [{ kind: 'decision', text: 'nur in main', at: '10:00' }] });
    // Back in vault main: the draft goes out there.
    if (mounted) void unmount(mounted);
    mounted = undefined;
    b.app.stop();
    document.body.replaceChildren();
    const c = await ready(prefs, 'main');
    await openOn(c);
    await vi.waitFor(() => expect(c.hub.sent).toHaveLength(1));
    expect(c.hub.sent[0]?.ops).toEqual([{ op: 'meeting_capture', id: 'pub/now', entry: { kind: 'decision', text: 'nur in main', at: '10:00' } }]);
  });

  it('gives what was kept before the drafts were kept per vault to the first vault that reads it', async () => {
    const prefs = new Map([[MINUTES_DRAFTS_KEY, JSON.stringify({ 'pub/now': [{ kind: 'text', text: 'alt', at: '09:50' }] })]]);
    const m = await ready(prefs, 'native');
    expect(prefs.get(MINUTES_DRAFTS_KEY)).toBe('{}');
    expect(JSON.parse(prefs.get(minutesDraftsKey('native')) ?? '{}')).toEqual({ 'pub/now': [{ kind: 'text', text: 'alt', at: '09:50' }] });
    await openOn(m);
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([{ op: 'meeting_capture', id: 'pub/now', entry: { kind: 'text', text: 'alt', at: '09:50' } }]);
  });

  it('shows the drafts of its vault once the hub names it, also when the page was open before', async () => {
    const prefs = new Map([[MAIN_DRAFTS, JSON.stringify({ 'pub/now': [{ kind: 'question', text: 'Budget?', at: '09:55' }] })]]);
    const m = make({ token: 't', now: NOW, prefs });
    m.hub.capabilities = CAPS;
    m.hub.doc = snapshot([task('pub/a', { etag: 'e1', meetings: ['pub/now'] } as Partial<TaskEntry>)]);
    m.hub.meetingItems = [meeting('pub/now', '2026-11-20T09:30', '2026-11-20T10:30')];
    m.hub.meetingBodies.set('pub/now', { body: 'Kurz.\n\n## Protokoll\n\n' });
    let name!: () => void;
    m.hub.holdVaults = new Promise<void>((r) => (name = r));
    made = m;
    const started = m.app.start(null);
    const target = await openOn(m);
    await settle();
    // The vault is not named yet: no drafts are its own.
    expect(target.querySelector('.drafts')).toBeNull();
    name();
    await started;
    await vi.waitFor(() => expect(target.querySelector('.drafts')?.textContent).toContain('Budget?'));
    // kept for that vault until a write takes them
    expect(JSON.parse(prefs.get(MAIN_DRAFTS) ?? '{}')['pub/now']).toHaveLength(1);
  });

  it('keeps what is left of the drafts of a vault for that vault when the hub names another one while they are sent', async () => {
    const native = minutesDraftsKey('native');
    const prefs = new Map([
      [MAIN_DRAFTS, JSON.stringify({ 'pub/now': [{ kind: 'text', text: 'in main', at: '09:40' }] })],
      [native, JSON.stringify({ 'pub/now': [{ kind: 'text', text: 'in native', at: '09:45' }] })],
    ]);
    const m = await ready(prefs);
    let answer!: () => void;
    m.hub.holdOps = new Promise<void>((r) => (answer = r));
    const target = await openOn(m);
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    // Another tab (or the settings of the hub) switched it to vault native while the draft of main was on its way.
    if (m.hub.vaultDoc) m.hub.vaultDoc = { ...m.hub.vaultDoc, active: 'native' };
    await m.app.loadVaults();
    m.hub.holdOps = null;
    answer();
    // The draft of main was written: it goes from main (not from native, whose draft was never sent).
    await vi.waitFor(() => expect(prefs.get(MAIN_DRAFTS)).toBe('{}'));
    // The page now holds the drafts of native, and writes them to the hub, which reads native.
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(2));
    expect(m.hub.sent[1]?.ops).toEqual([{ op: 'meeting_capture', id: 'pub/now', entry: { kind: 'text', text: 'in native', at: '09:45' } }]);
    await vi.waitFor(() => expect(prefs.get(native)).toBe('{}'));
    await vi.waitFor(() => expect(target.querySelector('.drafts')).toBeNull());
  });

  it('do not ask a hub again at every read while it takes no write', async () => {
    const prefs = new Map([[MINUTES_DRAFTS_KEY, JSON.stringify({ 'pub/now': [{ kind: 'text', text: 'Entwurf', at: '09:50' }] })]]);
    const m = await ready(prefs);
    // Every write: no engine behind the hub; the reads still answer.
    m.hub.ops_queue = Array.from({ length: 8 }, () => new ApiError(503, 'engine_unavailable', 'no engine'));
    const target = await openOn(m);
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    // the reads after the failed write come and go; no second try follows them
    await vi.waitFor(() => expect(m.hub.meetingReads.length).toBeGreaterThan(1));
    await settle();
    await new Promise((r) => setTimeout(r, 100));
    expect(m.hub.sent).toHaveLength(1);
    expect(target.querySelector('.drafts')?.textContent).toContain('1 Einträge');
  });
});

describe('the tab Result', () => {
  it('shows the result of another meeting when the page goes to it, not what was typed for the one before', async () => {
    const m = await ready();
    m.hub.meetingItems.push(meeting('pub/other', '2026-11-19T09:00', '2026-11-19T10:00'));
    m.hub.meetingBodies.set('pub/other', { body: '## Ergebnis\n\nB-Ergebnis\n' });
    const target = showPage(m.app);
    m.app.openMeeting('pub/now');
    await vi.waitFor(() => expect(target.querySelector('#meeting-tab-result')).not.toBeNull());
    (target.querySelector('#meeting-tab-result') as HTMLButtonElement).click();
    flushSync();
    const area = () => target.querySelector('textarea') as HTMLTextAreaElement;
    area().value = 'für pub/now';
    area().dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    m.app.openMeeting('pub/other');
    // pub/other is over: its page opens on the tab Result
    await vi.waitFor(() => expect(area().value).toBe('B-Ergebnis'));
    const save = [...target.querySelectorAll('button')].find((b) => b.textContent === 'Ergebnis speichern') as HTMLButtonElement;
    expect(save.disabled).toBe(true);
  });

  it('makes tasks of the follow-ups, one or all, and saves the result and the link to the recording', async () => {
    const m = await ready();
    m.hub.meetingBodies.set('pub/now', {
      body: '## Ergebnis\n\nAlt.\n',
      followups: [
        { n: 1, text: 'Mail an Kim', ticked: false },
        { n: 2, text: 'Raum buchen', ticked: false },
        { n: 3, text: 'Schon da', ticked: false, task: 'pub/made' },
      ],
    } as never);
    const target = showPage(m.app);
    m.app.openMeeting('pub/now');
    await vi.waitFor(() => expect(target.querySelector('#meeting-tab-result')).not.toBeNull());
    (target.querySelector('#meeting-tab-result') as HTMLButtonElement).click();
    flushSync();
    const buttons = () => [...target.querySelectorAll('button')];
    expect(buttons().filter((b) => b.textContent === 'Als Task anlegen')).toHaveLength(2);
    buttons().find((b) => b.textContent === 'Als Task anlegen')!.click();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([{ op: 'meeting_followups', id: 'pub/now', n: 1 }]);
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await tick();
    buttons().find((b) => b.textContent === 'Alle als Tasks anlegen')!.click();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(2));
    expect(m.hub.sent[1]?.ops).toEqual([{ op: 'meeting_followups', id: 'pub/now' }]);
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await tick();

    const area = target.querySelector('textarea') as HTMLTextAreaElement;
    expect(area.value).toBe('Alt.');
    area.value = 'Neu beschlossen.';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    (area.closest('form') as HTMLFormElement).requestSubmit();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(3));
    expect(m.hub.sent[2]?.ops).toEqual([
      { op: 'set_section', id: 'pub/now', heading: '## Ergebnis', text: 'Neu beschlossen.', if_match: 'sha256:pub/now' },
    ]);
    await vi.waitFor(() => expect(m.app.saving).toBe(false));
    await tick();

    const link = target.querySelector('input[name="recording"]') as HTMLInputElement;
    link.value = 'https://example.org/rec';
    link.dispatchEvent(new Event('input', { bubbles: true }));
    flushSync();
    (link.closest('form') as HTMLFormElement).requestSubmit();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(4));
    expect(m.hub.sent[3]?.ops).toEqual([
      { op: 'meeting_set', id: 'pub/now', patch: { recording: 'https://example.org/rec' }, if_match: 'sha256:pub/now' },
    ]);
  });
});
