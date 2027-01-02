import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ApiError, type FinishedQuery, type HubArea, type HubAreas, type OpsRequest, type VaultList } from './api';
import { buildContextMenu } from 'appkit-ui/contextmenu';
import { askForSession } from 'appkit-ui/handoff';
import { createContextRegistry, tagTarget } from './context';
import { App, EXCHANGE_RETRIES, FIRST_READ_RETRIES, LAYOUT_VIEWS, type Env } from './app.svelte';
import type { CachedList } from './cache';
import type { Groupings, Result, Snapshot, TaskEntry, View } from './contract';
import { task } from './fixtures';
import { freshFilter, serializeFilter } from './filter';
import { render } from 'svelte/server';
import TextHits from '../views/TextHits.svelte';
import CrossView from '../views/CrossView.svelte';
import { MOVE_MAX } from './bulk';
import { translate } from './i18n';
import { emptyForm } from './planwizard';
import { paletteActions } from './paletteActions';
import { emptySelect, formOf, type ViewForm } from './views';
import type { Grouping } from './groups';
import { DRAFT_ID } from './state/views.svelte';
import { vaultMenuItems, vaultMenuOpened } from './vaultMenu';
import { answerExport, FakeHub, make as makeDouble, snapshot } from './appDouble';
import { CATEGORY_ICONS, DEFAULT_CATEGORY_ICON_PREFS, withCategoryIcon } from './icons';
import { ChapterDraft } from './chapterDraft.svelte';
import { chapterDraftKey } from './chapterDraftKey';

/** The apps the cases made, stopped after each case (`afterEach` below). */
const made: { app: App }[] = [];
/**
 * `make` of the double, and the app stopped after the case: also when the case fails before its own `stop()`. A red
 * case otherwise left its app running, with its stream and its watch of a hand-over, into the cases after it (under load
 * one slow case made later ones red, tasks-desktop/app-test-ts-vier-zeitfaelle-reissen-in-der-vollen-unit-suite).
 */
const make: typeof makeDouble = (...args) => {
  const m = makeDouble(...args);
  made.push(m);
  return m;
};
afterEach(() => {
  vi.useRealTimers();
  for (const m of made.splice(0)) m.app.stop();
});
// The page loads the watch of a hand-over when the first one is sent (`import()` in `watchHandoff`). Loaded here, before
// any case: on a busy machine that first load alone took longer than a case waits for the summary (`vi.waitFor`, 5 s).
beforeAll(async () => {
  await import('./handoffSummary');
});

describe('App', () => {
  it('uses the browser language', () => {
    expect(make().app.lang).toBe('de');
  });

  it('counts its day from its own clock, not from the machine', async () => {
    // A day far from any real one: a page that read the machine's clock would show another.
    const clock = { token: 't', now: new Date('2031-03-04T10:00:00').getTime() };
    const { app } = make(clock);
    expect(app.today).toBe('2031-03-04');
    // A page that stood open over midnight takes the next day when it gets the focus back, from the same clock.
    clock.now = new Date('2031-03-05T09:00:00').getTime();
    await app.focused();
    expect(app.today).toBe('2031-03-05');
  });

  describe('finished, but the CI is open or red', () => {
    const finishedOf = (total: number) => ({ kind: 'tasks.finished', total, offset: 0, limit: 1, items: [], undated: 0 });

    it('asks the engine how many there are, with the states pending and red and a page of one', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished', 'finished_ci'];
      hub.finishedDoc = finishedOf(3);
      await app.start(null);
      await vi.waitFor(() => expect(app.can('finished_ci')).toBe(true));
      await app.readCiOpen();
      expect(app.ciOpen).toBe(3);
      expect(hub.finishedQueries.at(-1)).toEqual({ ci: ['pending', 'red'], limit: 1 });
      app.stop();
    });

    it('says nothing when the engine cannot filter by the CI, or cannot answer', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished'];
      hub.finishedDoc = finishedOf(3);
      await app.start(null);
      await vi.waitFor(() => expect(app.can('finished')).toBe(true));
      await app.readCiOpen();
      expect(app.ciOpen).toBeNull();
      expect(hub.finishedQueries).toEqual([]);
      hub.capabilities = ['finished', 'finished_ci'];
      await app.start(null);
      await vi.waitFor(() => expect(app.can('finished_ci')).toBe(true));
      hub.finishedDoc = null; // the call fails
      await app.readCiOpen();
      expect(app.ciOpen).toBeNull();
      app.stop();
    });

    it('drops an older answer that comes after a newer one', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished', 'finished_ci'];
      await app.start(null);
      await vi.waitFor(() => expect(app.can('finished_ci')).toBe(true));
      let release: (() => void) | undefined;
      const slow = new Promise<void>((resolve) => (release = resolve));
      let calls = 0;
      hub.finished = async (query) => {
        hub.finishedQueries.push(query);
        calls += 1;
        // the first answer is the old one (9), the second the new one (1); the first comes last
        const total = calls === 1 ? 9 : 1;
        if (total === 9) await slow;
        return finishedOf(total) as never;
      };
      const first = app.readCiOpen();
      await app.readCiOpen();
      expect(app.ciOpen).toBe(1);
      release?.();
      await first;
      expect(app.ciOpen).toBe(1);
      app.stop();
    });

    it('opens Done with that filter, taken once', () => {
      const { app } = make({ token: 't' });
      app.showCiOpen();
      expect(app.view).toBe('done');
      expect(app.takeFinishedStartCi()).toBe(true);
      expect(app.takeFinishedStartCi()).toBe(false);
    });

    it('asks again when the window gets the focus back, once the number is known', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished', 'finished_ci'];
      hub.finishedDoc = finishedOf(2);
      await app.start(null);
      await vi.waitFor(() => expect(app.can('finished_ci')).toBe(true));
      await app.focused();
      expect(hub.finishedQueries).toEqual([]);
      await app.readCiOpen();
      hub.finishedDoc = finishedOf(0);
      await app.focused();
      await vi.waitFor(() => expect(app.ciOpen).toBe(0));
      app.stop();
    });
  });

  it('signs out: the hub is asked, then the token and what was read are forgotten', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    await app.signOut();
    expect(hub.logoutCalls).toBe(1);
    expect(app.phase).toBe('needs_pairing');
    expect(app.tasks).toEqual([]);
    expect(app.snapshot).toBeNull();
    app.stop();
  });

  it('signs out in the page even when the hub does not answer', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    hub.logoutError = new Error('down');
    await app.signOut();
    expect(hub.logoutCalls).toBe(1);
    expect(app.phase).toBe('needs_pairing');
    app.stop();
  });

  it('asks for pairing when there is no code and no session', async () => {
    const { app } = make();
    await app.start(null);
    expect(app.phase).toBe('needs_pairing');
    app.stop();
  });

  it('says that a code was refused when there is no session to fall back on', async () => {
    const { app, hub } = make();
    hub.exchangeFails = true;
    await app.start('ab'.repeat(16));
    expect(app.phase).toBe('needs_pairing');
    expect(app.pairRefused).toBe(true);
    app.stop();
  });

  it('does not say it when there never was a code', async () => {
    const { app } = make();
    await app.start(null);
    expect(app.pairRefused).toBe(false);
    app.stop();
  });

  it('trades a code that is pasted into the open tab (only the fragment changed, no reload)', async () => {
    const { app, hub, session } = make();
    await app.start(null);
    expect(app.phase).toBe('needs_pairing');
    app.offerCode('cd'.repeat(16));
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    expect(hub.exchanged).toEqual(['cd'.repeat(16)]);
    expect(session.get('tasks-desktop.session')).toBe('token-1');
    expect(app.pairRefused).toBe(false);
    app.stop();
  });

  it('keeps the refusal visible when the pasted code is refused too, and clears it when a later one works', async () => {
    const { app, hub } = make();
    await app.start(null);
    hub.exchangeFails = true;
    app.offerCode('cd'.repeat(16));
    await vi.waitFor(() => expect(app.pairRefused).toBe(true));
    expect(app.phase).toBe('needs_pairing');
    hub.exchangeFails = false;
    app.offerCode('ef'.repeat(16));
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    expect(app.pairRefused).toBe(false);
    app.stop();
  });

  describe('a hub that turns a code away for too many attempts (429) has not looked at it', () => {
    const CODE_A = 'ab'.repeat(16);

    it('trades it again, and a code that is still good pairs', async () => {
      const { app, hub, session } = make();
      hub.limitNext = EXCHANGE_RETRIES;
      await app.start(CODE_A);
      expect(hub.exchanged).toEqual(Array(EXCHANGE_RETRIES + 1).fill(CODE_A));
      expect(app.phase).not.toBe('needs_pairing');
      expect(session.get('tasks-desktop.session')).toBe('token-1');
      expect(app.pairLimited).toBe(false);
      expect(app.pairRefused).toBe(false);
      app.stop();
    });

    it('says so when it stays that way, and not that the code was used up', async () => {
      const { app, hub } = make();
      hub.limitNext = 100;
      await app.start(CODE_A);
      expect(hub.exchanged).toHaveLength(EXCHANGE_RETRIES + 1);
      expect(app.phase).toBe('needs_pairing');
      expect(app.pairLimited).toBe(true);
      expect(app.pairRefused).toBe(false);
      app.stop();
    });

    it('keeps the session the tab has, and says nothing', async () => {
      const { app, hub, session } = make({ token: 't' });
      hub.limitNext = 100;
      await app.start(CODE_A);
      expect(app.phase).toBe('ready');
      expect(session.get('tasks-desktop.session')).toBe('t');
      expect(app.pairLimited).toBe(false);
      expect(app.pairRefused).toBe(false);
      app.stop();
    });

    it('a code pasted during the wait goes on in its place, and clears the notice when it works', async () => {
      const { app, hub } = make();
      hub.limitNext = 100;
      await app.start(CODE_A);
      expect(app.pairLimited).toBe(true);
      hub.limitNext = 1;
      app.offerCode('cd'.repeat(16));
      await vi.waitFor(() => expect(app.phase).toBe('ready'));
      expect(app.pairLimited).toBe(false);
      app.stop();

      const waiting = make({
        sleep: async () => {
          // The link is pasted while the page waits for the next try.
          waiting.app.offerCode('ef'.repeat(16));
        },
      });
      waiting.hub.limitNext = 1;
      await waiting.app.start(CODE_A);
      expect(waiting.hub.exchanged).toEqual([CODE_A, 'ef'.repeat(16)]);
      expect(waiting.app.phase).toBe('ready');
      waiting.app.stop();
    });

    it('stops when the page is stopped during the wait', async () => {
      const stopping = make({
        sleep: async () => {
          stopping.app.stop();
        },
      });
      stopping.hub.limitNext = 100;
      await stopping.app.start(CODE_A);
      expect(stopping.hub.exchanged).toEqual([CODE_A]);
      expect(stopping.session.has('tasks-desktop.session')).toBe(false);
    });
  });

  it('does not say a code was refused when the tab kept its session, or when the hub did not answer', async () => {
    const paired = make({ token: 't' });
    paired.hub.exchangeFails = true;
    await paired.app.start('ab'.repeat(16));
    expect(paired.app.phase).toBe('ready');
    expect(paired.app.pairRefused).toBe(false);
    paired.app.stop();

    // Not a refusal of the hub (no answer at all): the page does not claim the code was used up.
    const down = make();
    down.hub.exchangeNetworkFail = true;
    await down.app.start('ab'.repeat(16));
    expect(down.app.phase).toBe('needs_pairing');
    expect(down.app.pairRefused).toBe(false);
    down.app.stop();
  });

  it('keeps the card of the first start while the installation stops the hub, and says offline without one', async () => {
    for (const installing of [true, false]) {
      const m = make({ token: 't' });
      m.hub.engineReady = false;
      const started = m.app.start(null);
      await vi.waitFor(() => expect(m.app.setupState.info).not.toBeNull());
      if (installing) await m.app.setupState.install(false, true);
      expect(m.app.phase).toBe('unavailable');
      const asked = vi.spyOn(m.hub, 'hello');
      m.hub.hubDown = true;
      // the second question comes after the first one failed
      await vi.waitFor(() => expect(asked.mock.calls.length).toBeGreaterThan(1));
      expect(m.app.phase).toBe(installing ? 'unavailable' : 'offline');
      m.hub.hubDown = false;
      m.hub.engineReady = true;
      await started;
      expect(m.app.phase).toBe('ready');
      m.app.stop();
    }
  });

  it('drops a session the hub refused while the engine was not there, and goes on to the pairing', async () => {
    const m = make({ token: 't' });
    m.hub.engineReady = false;
    const started = m.app.start(null);
    await vi.waitFor(() => expect(m.app.phase).toBe('unavailable'));
    // The Info dialog is open to the page with a session; the hub refuses the old one.
    expect(m.app.canAbout).toBe(true);
    m.hub.onUnauthorized();
    expect(m.app.canAbout).toBe(false);
    expect(m.hub.token).toBeNull();
    // The engine comes: the refused session is not taken up again from the tab's memory.
    m.hub.engineReady = true;
    await started;
    expect(m.app.phase).toBe('needs_pairing');
    expect(m.hub.token).toBeNull();
    m.app.stop();
  });

  it('forgets a refusal when the session is lost later', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    app.pairRefused = true;
    app.pairLimited = true;
    hub.onUnauthorized();
    // The page asks the hub who it is before it lets go (a new hub is not a lost session): one answer later.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.phase).toBe('needs_pairing');
    expect(app.pairRefused).toBe(false);
    expect(app.pairLimited).toBe(false);
    app.stop();
  });

  it('trades a code that arrives while the answer to the one before is awaited', async () => {
    const { app, hub } = make();
    let release: () => void = () => {};
    hub.exchangeGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    hub.failNext = 1; // the first code is refused
    const started = app.start('aa'.repeat(16));
    await vi.waitFor(() => expect(hub.exchanged).toEqual(['aa'.repeat(16)]));
    app.offerCode('bb'.repeat(16)); // pasted while the first is still out
    hub.exchangeGate = null;
    release();
    await started;
    expect(hub.exchanged).toEqual(['aa'.repeat(16), 'bb'.repeat(16)]);
    expect(app.phase).toBe('ready');
    expect(app.pairRefused).toBe(false);
    app.stop();
  });

  it('trades a code that is pasted while the page waits for the hub', async () => {
    const { app, hub } = make();
    hub.hubDown = true;
    const started = app.start(null);
    await vi.waitFor(() => expect(app.phase).toBe('offline'));
    app.offerCode('cc'.repeat(16));
    expect(hub.exchanged).toEqual([]); // the page is not paired yet: it keeps the code for when the hub answers
    hub.hubDown = false;
    await started;
    expect(hub.exchanged).toEqual(['cc'.repeat(16)]);
    expect(app.phase).toBe('ready');
    app.stop();
  });

  it('ignores a pasted code while the tab has a session', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    app.offerCode('cd'.repeat(16));
    expect(hub.exchanged).toEqual([]);
    expect(app.phase).toBe('ready');
    // nothing was kept back for a later start either: the session is not swapped for a stray code
    await app.start(null);
    expect(hub.exchanged).toEqual([]);
    app.stop();
  });

  it('trades a code for a session, keeps it in the tab and reads the list', async () => {
    const { app, hub, session } = make();
    await app.start('ab'.repeat(16));
    expect(hub.exchanged).toEqual(['ab'.repeat(16)]);
    expect(session.get('tasks-desktop.session')).toBe('token-1');
    expect(app.phase).toBe('ready');
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a']);
    app.stop();
  });

  it('shows the cached list first and replaces it with the fresh one', async () => {
    const cached: CachedList = {
      vault: 'v',
      rev: 'rev:0',
      etag: 'old',
      savedAt: 5,
      tasks: [task('pub/old')],
    };
    const { app, hub } = make({ token: 't', cached });
    await app.start(null);
    // The cache holds a part of the document: the first read is not
    // conditional on its tag.
    expect(hub.snapshotCalls[0]).toBeNull();
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a']);
    expect(app.cachedAt).toBeNull();
    app.stop();
  });

  it('writes only what the classes allow into the cache', async () => {
    const { app, hub, saved } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('priv/b')]);
    hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    await app.start(null);
    expect(app.tasks.length).toBe(2);
    // The cache is written after the list is shown, once the classes are known.
    await new Promise((r) => setTimeout(r, 10));
    expect(saved[0]?.tasks.map((t) => t.id)).toEqual(['pub/a']);
    app.stop();
  });

  it('keeps the selection on the task id across a refresh and clears it when the task is gone', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e1' })], 'rev:1');
    await app.start(null);
    app.select('pub/b');
    hub.doc = snapshot([task('pub/b', { etag: 'e1' }), task('pub/a', { etag: 'e1' })], 'rev:2');
    await app.refresh();
    expect(app.selectedId).toBe('pub/b');
    hub.doc = snapshot([task('pub/a', { etag: 'e1' })], 'rev:3');
    await app.refresh();
    expect(app.selectedId).toBeNull();
    app.stop();
  });

  it('an area group of the snapshot filters like its member areas and counts their tasks', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = {
      ...snapshot([task('lib.nvim/a'), task('ui.nvim/b'), task('takt/c')], 'rev:1'),
      area_groups: [
        { name: 'nvim', members: ['lib.nvim', 'ui.nvim'], open: 2, by_status: {} },
        { name: 'none', members: [], open: 0, by_status: {} },
      ],
    } as Snapshot;
    await app.start(null);
    app.filter = { ...app.filter, areas: ['nvim'] };
    expect(app.shown.map((t) => t.id).sort()).toEqual(['lib.nvim/a', 'ui.nvim/b']);
    expect(app.areaCounts.get('nvim')).toBe(2);
    expect(app.areaCounts.get('takt')).toBe(1);
    // a group without members keeps nothing, it never means "every area"
    app.filter = { ...app.filter, areas: ['none'] };
    expect(app.shown).toEqual([]);
    expect(app.areaCounts.get('none')).toBe(0);
    // a group and an area together: the union
    app.filter = { ...app.filter, areas: ['nvim', 'takt'] };
    expect(app.shown.length).toBe(3);
    app.stop();
  });

  it('a group is never a write target, a one-member group gives its area; finished asks the engine by the group', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = {
      ...snapshot([task('lib.nvim/a'), task('ui.nvim/b'), task('takt/c')], 'rev:1'),
      area_groups: [
        { name: 'nvim', members: ['lib.nvim', 'ui.nvim'], open: 2, by_status: {} },
        { name: 'solo', members: ['takt'], open: 1, by_status: {} },
        { name: 'none', members: [], open: 0, by_status: {} },
      ],
    } as Snapshot;
    await app.start(null);
    app.filter = { ...app.filter, areas: ['nvim'] };
    expect(app.writeArea).toBeUndefined();
    expect(app.finishedArea).toBe('nvim');
    app.filter = { ...app.filter, areas: ['solo'] };
    expect(app.writeArea).toBe('takt');
    app.filter = { ...app.filter, areas: ['none'] };
    expect(app.writeArea).toBeUndefined();
    // the engine resolves an empty group to no area: no finished task
    expect(app.finishedArea).toBe('none');
    app.filter = { ...app.filter, areas: ['lib.nvim'] };
    expect(app.writeArea).toBe('lib.nvim');
    expect(app.finishedArea).toBe('lib.nvim');
    app.filter = { ...app.filter, areas: ['nvim', 'takt'] };
    expect(app.finishedArea).toBeUndefined();
    app.stop();
  });

  it('the text hits and the links between areas read a chosen group as its members', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = {
      ...snapshot(
        [task('lib.nvim/a', { title: 'Alpha' }), task('ui.nvim/b', { blocked_by: ['lib.nvim/a'] }), task('takt/c')],
        'rev:1',
      ),
      area_groups: [{ name: 'nvim', members: ['lib.nvim', 'ui.nvim'], open: 2, by_status: {} }],
    } as Snapshot;
    await app.start(null);
    app.filter = { ...app.filter, areas: ['nvim'], query: 'zzz' };
    app.textSearch = {
      query: 'zzz',
      result: { status: 'ready', indexed: 3, total: 3, hits: [{ id: 'lib.nvim/a', snippet: { text: 'zzz', marks: [] } }] },
    } as unknown as App['textSearch'];
    const hits = render(TextHits, { props: { app } }).body;
    expect(hits).toContain('lib.nvim/a');
    app.filter = { ...app.filter, query: '' };
    app.textSearch = null;
    const cross = render(CrossView, { props: { app } }).body;
    expect(cross).not.toContain(translate(app.lang, 'cross.none_chosen'));
    expect(cross).toContain('lib.nvim');
    app.stop();
  });

  it('the hits of a search name the meetings of the chosen areas, and a word only a meeting holds is no empty search', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('lib.nvim/a')], 'rev:1');
    await app.start(null);
    app.capabilities = ['meetings', 'meeting'];
    const snippet = { text: 'zzz', marks: [[0, 3]], more_before: false, more_after: false };
    const meetings = { status: 'ready', total: 2, hits: ['lib.nvim/call', 'ui.nvim/other'].map((id) => ({ id, title: `Title ${id}`, date: '2026-12-01', score: 1, snippet })) };
    app.filter = { ...app.filter, query: 'zzz' };
    app.textSearch = { query: 'zzz', result: { status: 'ready', indexed: 1, total: 0, hits: [], meetings } } as unknown as App['textSearch'];
    let body = render(TextHits, { props: { app } }).body;
    expect(body).toContain('Title lib.nvim/call');
    expect(body).toContain('Title ui.nvim/other');
    expect(body).not.toContain(translate(app.lang, 'search.none'));
    app.filter = { ...app.filter, areas: ['lib.nvim'] };
    body = render(TextHits, { props: { app } }).body;
    expect(body).toContain('Title lib.nvim/call');
    expect(body).not.toContain('Title ui.nvim/other');
    app.capabilities = [];
    expect(render(TextHits, { props: { app } }).body).not.toContain('Title lib.nvim/call');
    app.stop();
  });

  it('an area of the same name wins over an area group', async () => {
    const { app, hub } = make({ token: 't' });
    hub.areaList = [
      { name: 'nvim', data_class: 'public' },
      { name: 'lib.nvim', data_class: 'public' },
    ];
    hub.doc = {
      ...snapshot([task('nvim/own'), task('lib.nvim/a')], 'rev:1'),
      area_groups: [{ name: 'nvim', members: ['lib.nvim'], open: 1, by_status: {} }],
    } as Snapshot;
    await app.start(null);
    app.filter = { ...app.filter, areas: ['nvim'] };
    expect(app.shown.map((t) => t.id)).toEqual(['nvim/own']);
    expect(app.isAreaGroup('nvim')).toBe(false);
    app.stop();
  });

  it('a group chosen before keeps its meaning in the cached list while the hub is away', async () => {
    const prefs = new Map([['tasks-desktop.filter', serializeFilter({ ...freshFilter(), areas: ['grp'] })]]);
    const cached: CachedList = {
      vault: 'v',
      rev: 'rev:0',
      etag: 'old',
      savedAt: 5,
      tasks: [task('pub/old'), task('int/other')],
      areaGroups: [{ name: 'grp', members: ['pub'], open: 0 }],
    };
    const { app, hub } = make({ token: 't', cached, prefs });
    hub.hubDown = true;
    const started = app.start(null);
    await vi.waitFor(() => expect(app.cachedAt).toBe(5));
    expect(app.filter.areas).toEqual(['grp']);
    expect(app.shown.map((t) => t.id)).toEqual(['pub/old']);
    app.stop();
    hub.hubDown = false;
    await started;
  });

  it('reveals a task a filter hides: the filter and its text search go, the list is shown', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { status: 'open' }), task('pub/b')], 'rev:1');
    await app.start(null);
    // The words of the filter and the result of their search, as the page holds them.
    app.filter = { ...app.filter, query: 'zzz' };
    app.textSearch = { query: 'zzz', result: { status: 'ready', indexed: 1, total: 1, hits: [] } };
    expect(app.shown.length).toBe(0);
    app.setView('today');
    app.reveal('pub/b');
    expect(app.filter.query).toBe('');
    expect(app.textSearch).toBeNull();
    expect(app.selectedId).toBe('pub/b');
    expect(app.view).toBe('list');
    app.stop();
  });

  it('looks at a task in a popup without leaving the view; showing it in the list keeps it in the popup over the list', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })], 'rev:1');
    await app.start(null);
    app.setView('plan');
    app.peek('pub/b');
    // The view stays, the task is selected (its detail is read) and the popup is asked for.
    expect(app.view).toBe('plan');
    expect(app.selectedId).toBe('pub/b');
    expect(app.peeking).toBe(true);
    app.closePeek();
    expect(app.peeking).toBe(false);
    expect(app.selectedId).toBe('pub/b');
    // "Show in the list" (the popup's button and the context menu's entry alike): the list is shown behind, with the row
    // of the task, and the task stays in the popup (the list has no detail beside it).
    app.peek('pub/a');
    app.reveal('pub/a');
    expect(app.peeking).toBe(true);
    expect(app.view).toBe('list');
    expect(app.selectedId).toBe('pub/a');
    app.stop();
  });

  it('reveals a task in the float over the list: the list has no detail beside it', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    await app.start(null);
    app.setView('plan');
    app.reveal('pub/b');
    expect(app.view).toBe('list');
    expect(app.selectedId).toBe('pub/b');
    expect(app.peeking).toBe(true);
    app.stop();
  });

  it('shows the task the address named alone, once the list has it; a view chosen ends that', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    // Named before the list is read (main.ts does it before the start).
    app.openRoute('pub/b');
    expect(app.solo).toBe(false);
    // While it waits for the list the address is already the window's, not the history's.
    expect(app.oneTask).toBe(true);
    await app.start(null);
    expect(app.solo).toBe(true);
    expect(app.selectedId).toBe('pub/b');
    expect(app.peeking).toBe(false);
    // Taken once: a later read does not select it again.
    app.select('pub/a');
    await app.refresh();
    expect(app.selectedId).toBe('pub/a');
    app.setView('list');
    expect(app.solo).toBe(false);
    app.stop();
  });

  it('opens the place the address named: its view, and its task once the list has it, not alone', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    // Named before the list is read (main.ts does it before the start).
    app.openPlace('list', 'pub/b');
    expect(app.view).toBe('list');
    expect(app.selectedId).toBeNull();
    await app.start(null);
    expect(app.view).toBe('list');
    expect(app.selectedId).toBe('pub/b');
    expect(app.solo).toBe(false);
    // Taken once: a later read does not select it again.
    app.select('pub/a');
    await app.refresh();
    expect(app.selectedId).toBe('pub/a');
    app.stop();
  });

  it('a link into the drawn page, before the list is read, opens its task once the list is there; one chosen by hand meanwhile wins', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    expect(app.awaitOpen('pub/b')).toBe(true);
    await app.start(null);
    expect(app.selectedId).toBe('pub/b');
    // a link to a task the list has not: told gone, no wait
    expect(app.awaitOpen('pub/gone')).toBe(false);
    // chosen by hand while a link waits: the link does not take the place over later
    const other = make({ token: 't' });
    other.hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    expect(other.app.awaitOpen('pub/b')).toBe(true);
    other.app.select('pub/a');
    await other.app.start(null);
    expect(other.app.selectedId).toBe('pub/a');
    // a place that waits for nothing lets go of the one before
    const third = make({ token: 't' });
    third.hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    third.app.awaitOpen('pub/b');
    third.app.awaitOpen(null);
    await third.app.start(null);
    expect(third.app.selectedId).toBeNull();
    app.stop();
    other.app.stop();
    third.app.stop();
  });

  it('takes the filter the address names over the remembered one, and keeps the remembered one when it names none', () => {
    const prefs = new Map<string, string>();
    const first = make({ prefs });
    first.app.filter = { ...freshFilter(), statuses: ['blocked'] };
    const linked = make({ prefs });
    linked.app.openPlace('list', null, '{"statuses":["open"],"query":"board"}');
    expect(linked.app.filter.statuses).toEqual(['open']);
    expect(linked.app.filter.query).toBe('board');
    const plain = make({ prefs: new Map([['tasks-desktop.filter', '{"statuses":["blocked"]}']]) });
    plain.app.openPlace('list', null);
    expect(plain.app.filter.statuses).toEqual(['blocked']);
  });

  it('opens the view of a place whose task is gone, and says so', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a')], 'rev:1');
    app.openPlace('board', 'pub/gone');
    await app.start(null);
    expect(app.view).toBe('board');
    expect(app.selectedId).toBeNull();
    expect(app.toast?.text).toContain('pub/gone');
    app.stop();
  });

  it('a tab without a session and without a code takes the session of an open tab, and keeps it', async () => {
    let asked = 0;
    const { app, session } = make({
      askSession: async () => {
        asked += 1;
        return 'handed';
      },
    });
    await app.start(null);
    expect(asked).toBe(1);
    expect(app.phase).not.toBe('needs_pairing');
    expect(session.get('tasks-desktop.session')).toBe('handed');
    app.stop();
  });

  it('asks no other tab with a session of its own or with a code, and pairs when none answers', async () => {
    let asked = 0;
    const ask = async () => {
      asked += 1;
      return null;
    };
    const own = make({ token: 't', askSession: ask });
    await own.app.start(null);
    own.app.stop();
    const coded = make({ askSession: ask });
    await coded.app.start('ab'.repeat(16));
    coded.app.stop();
    expect(asked).toBe(0);
    const lone = make({ askSession: ask });
    await lone.app.start(null);
    expect(asked).toBe(1);
    expect(lone.app.phase).toBe('needs_pairing');
    lone.app.stop();
  });

  it('takes an answer that comes after the wait, and keeps it', async () => {
    let late: (token: string) => void = () => {};
    const { app, session } = make({
      askSession: async (onLate) => {
        if (onLate) late = onLate;
        return null;
      },
    });
    await app.start(null);
    expect(app.phase).toBe('needs_pairing');
    late('handed');
    expect(session.get('tasks-desktop.session')).toBe('handed');
    await vi.waitFor(() => expect(app.phase).not.toBe('needs_pairing'));
    app.stop();
  });

  it('asking again on each focus holds one late listener, and the last question still takes its late answer', async () => {
    const listeners = new Set<(event: { data: unknown }) => void>();
    const posted: { ask: string }[] = [];
    const channel = {
      postMessage: (message: unknown) => void posted.push(message as { ask: string }),
      addEventListener: (_type: 'message', listener: (event: { data: unknown }) => void) => void listeners.add(listener),
      removeEventListener: (_type: 'message', listener: (event: { data: unknown }) => void) => void listeners.delete(listener),
    };
    let n = 0;
    let waited = 0;
    // The question of the kit as main.ts asks it; its wait ends at once.
    const askSession = (onLate?: (token: string) => void): Promise<string | null> =>
      askForSession({
        channel,
        random: () => new Uint8Array(16).fill(++n),
        setTimeout: (run) => queueMicrotask(() => (run(), (waited += 1))),
        clearTimeout: () => {},
        ...(onLate ? { onLate } : {}),
      });
    const { app, hub } = make({ token: 't', askSession });
    await app.start(null);
    hub.instance = 'another';
    hub.onUnauthorized();
    await vi.waitFor(() => expect(app.hubState).toBe('replaced'));
    for (let i = 1; i <= 3; i += 1) {
      await app.focused();
      await vi.waitFor(() => expect(waited).toBe(i));
    }
    expect(posted).toHaveLength(3);
    expect(listeners.size).toBe(1);
    // The kit takes a token of 16 characters or more only.
    const shared = 'session-of-an-open-tab';
    for (const listener of [...listeners]) listener({ data: { appkitSession: 1, answer: posted[2]!.ask, token: shared } });
    await vi.waitFor(() => expect(app.hubState).toBe('here'));
    expect(hub.token).toBe(shared);
    expect(listeners.size).toBe(0);
    app.stop();
  });

  it('a late answer changes nothing in a tab that left the pairing page, or was stopped', async () => {
    let late: (token: string) => void = () => {};
    const askSession = async (onLate?: (token: string) => void): Promise<null> => {
      if (onLate) late = onLate;
      return null;
    };
    const paired = make({ askSession });
    await paired.app.start(null);
    const answer = late;
    await paired.app.start('ab'.repeat(16));
    expect(paired.app.phase).not.toBe('needs_pairing');
    const own = paired.session.get('tasks-desktop.session');
    answer('late-token-of-another-tab');
    expect(paired.session.get('tasks-desktop.session')).toBe(own);
    paired.app.stop();

    const gone = make({ askSession });
    await gone.app.start(null);
    gone.app.stop();
    late('handed');
    expect(gone.session.get('tasks-desktop.session')).toBeUndefined();
  });

  describe('an answer that comes while the page still waits for the hub', () => {
    const held = (hub: ReturnType<typeof make>['hub']): (() => void) => {
      const hello = hub.hello.bind(hub);
      let release = (): void => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      hub.hello = async () => {
        await gate;
        return hello();
      };
      return release;
    };

    it('is taken when the page gets there: the question is not asked twice', async () => {
      let late: (token: string) => void = () => {};
      let asked = 0;
      const { app, hub, session } = make({
        askSession: async (onLate) => {
          asked += 1;
          if (onLate) late = onLate;
          return null;
        },
      });
      const release = held(hub);
      const started = app.start(null);
      await new Promise((resolve) => setTimeout(resolve, 1));
      expect(app.phase).toBe('starting');
      late('handed');
      release();
      await started;
      expect(app.phase).not.toBe('needs_pairing');
      expect(session.get('tasks-desktop.session')).toBe('handed');
      expect(asked).toBe(1);
      app.stop();
    });

    it('gives way to a code that was pasted meanwhile and works', async () => {
      let late: (token: string) => void = () => {};
      const { app, hub, session } = make({
        askSession: async (onLate) => {
          if (onLate) late = onLate;
          return null;
        },
      });
      const release = held(hub);
      const started = app.start(null);
      await new Promise((resolve) => setTimeout(resolve, 1));
      late('late-token-of-another-tab');
      app.offerCode('ab'.repeat(16));
      release();
      await started;
      expect(app.phase).not.toBe('needs_pairing');
      expect(session.get('tasks-desktop.session')).not.toBe('late-token-of-another-tab');
      app.stop();
    });
  });

  it('tells a task the address named that the list does not have, and shows the page as it is', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a')], 'rev:1');
    hub.finishedDoc = { kind: 'tasks.finished', items: [], total: 0, incomplete: [] };
    app.openRoute('pub/gone');
    await app.start(null);
    expect(app.solo).toBe(false);
    expect(app.selectedId).toBeNull();
    // not open: it is looked up among the finished tasks of its area first
    await vi.waitFor(() => expect(app.toast?.kind).toBe('error'));
    expect(app.toast?.text).toContain('pub/gone');
    expect(hub.finishedQueries[0]).toMatchObject({ area: 'pub' });
    expect(app.finishedPeek).toBeNull();
    app.stop();
  });

  it('shows a finished task the address named read only, found on a later page of its area', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a')], 'rev:1');
    hub.finishedDoc = (query: { offset?: number }) =>
      (query.offset ?? 0) === 0
        ? { kind: 'tasks.finished', items: [{ id: 'pub/other', title: 'Other' }], total: 2, next_offset: 1, incomplete: [] }
        : { kind: 'tasks.finished', items: [{ id: 'pub/done', title: 'Done' }], total: 2, incomplete: [] };
    app.openRoute('pub/done');
    await app.start(null);
    await vi.waitFor(() => expect(app.finishedPeek?.id).toBe('pub/done'));
    expect(app.solo).toBe(false);
    expect(app.toast?.kind).not.toBe('error');
    app.stop();
  });

  // openFinishedTask pages through the finished tasks one question at a time: a second click, or another place the
  // person went to meanwhile, ends it (nothing opens over where the person is now, a click opens it at most once).
  describe('the look-up of a finished task', () => {
    const page = (offset: number, ids: string[], more: boolean) => ({
      kind: 'tasks.finished',
      items: ids.map((id) => ({ id, title: id })),
      total: 9999,
      ...(more ? { next_offset: offset + ids.length } : {}),
      incomplete: [],
    });

    it('opens the float once for two clicks, and asks no more for the first', async () => {
      const { app, hub } = make({ token: 't' });
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      const gates: (() => void)[] = [];
      hub.finishedDoc = (query: { offset?: number }) =>
        new Promise((resolve) => gates.push(() => resolve((query.offset ?? 0) === 0 ? page(0, ['pub/x'], true) : page(1, ['pub/done'], false))));
      const first = app.openFinishedTask('pub/done');
      const second = app.openFinishedTask('pub/done');
      await vi.waitFor(() => expect(gates.length).toBe(2));
      gates[0]!();
      gates[1]!();
      await vi.waitFor(() => expect(gates.length).toBe(3));
      gates[2]!();
      await Promise.all([first, second]);
      // the first look-up ended after its first page: three questions in all, not four
      expect(hub.finishedQueries.length).toBe(3);
      expect(app.finishedPeek?.id).toBe('pub/done');
      app.stop();
    });

    it('opens nothing once the person went to another view meanwhile', async () => {
      const { app, hub } = make({ token: 't' });
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      let release = (): void => undefined;
      hub.finishedDoc = () => new Promise((resolve) => (release = () => resolve(page(0, ['pub/done'], false))));
      const looking = app.openFinishedTask('pub/done');
      await vi.waitFor(() => expect(hub.finishedQueries.length).toBe(1));
      app.setView(app.view === 'list' ? 'today' : 'list');
      release();
      await looking;
      expect(app.finishedPeek).toBeNull();
      expect(app.toast?.kind).not.toBe('error');
      app.stop();
    });

    it('tells a task past the pages read apart from one that is gone', async () => {
      const { app, hub } = make({ token: 't' });
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      hub.finishedDoc = (query: { offset?: number }) => page(query.offset ?? 0, [`pub/n${query.offset ?? 0}`], true);
      await app.openFinishedTask('pub/old', 3);
      expect(hub.finishedQueries.length).toBe(3);
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toContain('300');
      hub.finishedDoc = () => page(0, ['pub/x'], false);
      await app.openFinishedTask('pub/gone', 3);
      expect(app.toast?.text).toContain('pub/gone');
      expect(app.toast?.text).not.toContain('300');
      app.stop();
    });

    // With `task_finished` the engine reads the finished task by its id, in one question, however old it is.
    const finishedDoc = (id: string, file: string) => ({
      task: { id, area: id.split('/')[0], slug: id.split('/')[1], title: `Done ${id}`, tags: ['t'], category: [], kind: 'bug', prio: 2, commits: ['repo@abc1234'], done_in: 'x/y', file },
    });

    it('asks the engine once by id with task_finished, and shows the float from its document', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished', 'task_finished'];
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      hub.finishedTasks.set('pub/old', finishedDoc('pub/old', 'pub/Backlog/TASKS/2024-01-02_old.md') as never);
      await app.openFinishedTask('pub/old');
      expect(hub.finishedTaskAsked).toEqual(['pub/old']);
      expect(hub.finishedQueries).toEqual([]);
      expect(app.finishedPeek).toMatchObject({ id: 'pub/old', title: 'Done pub/old', done: '2024-01-02', kind: 'bug', prio: 2, commits: ['repo@abc1234'], done_in: 'x/y', tags: ['t'] });
      expect(app.finishedPeek).not.toHaveProperty('category');
      app.stop();
    });

    it('reads the day of a finished folder task from its folder, and says when the engine has no such task', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished', 'task_finished'];
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      hub.finishedTasks.set('pub/dir', finishedDoc('pub/dir', 'pub/Backlog/TASKS/2025-03-04_dir/dir.md') as never);
      await app.openFinishedTask('pub/dir');
      expect(app.finishedPeek?.done).toBe('2025-03-04');
      app.finishedPeek = null;
      await app.openFinishedTask('pub/gone');
      expect(app.finishedPeek).toBeNull();
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toContain('pub/gone');
      expect(hub.finishedQueries).toEqual([]);
      app.stop();
    });

    it('aborts the request of a look-up at once when a second one, another view or the stop comes', async () => {
      const { app, hub } = make({ token: 't' });
      hub.capabilities = ['finished', 'task_finished'];
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      hub.finishedTasks.set('pub/old', finishedDoc('pub/old', 'pub/Backlog/TASKS/2024-01-02_old.md') as never);
      const held: (() => void)[] = [];
      hub.finishedTaskGates = [0, 1, 2, 3].map(() => new Promise<void>((resolve) => held.push(resolve)));
      const first = app.openFinishedTask('pub/old');
      const second = app.openFinishedTask('pub/old');
      expect(hub.finishedTaskSignals[0]?.aborted).toBe(true);
      expect(hub.finishedTaskSignals[1]?.aborted).toBe(false);
      app.setView(app.view === 'list' ? 'today' : 'list');
      expect(hub.finishedTaskSignals[1]?.aborted).toBe(true);
      const third = app.openFinishedTask('pub/old');
      app.stop();
      expect(hub.finishedTaskSignals[2]?.aborted).toBe(true);
      held.forEach((open) => open());
      await Promise.all([first, second, third]);
      expect(app.finishedPeek).toBeNull();
      expect(app.toast?.kind).not.toBe('error');
    });

    it('aborts the page of the walk without task_finished as soon as a second look-up comes', async () => {
      const { app, hub } = make({ token: 't' });
      hub.doc = snapshot([task('pub/a')], 'rev:1');
      await app.start(null);
      const signals: AbortSignal[] = [];
      hub.finished = (async (query: FinishedQuery, signal?: AbortSignal) => {
        hub.finishedQueries.push(query);
        if (signal) signals.push(signal);
        return new Promise(() => undefined);
      }) as never;
      void app.openFinishedTask('pub/done');
      void app.openFinishedTask('pub/done');
      await vi.waitFor(() => expect(signals.length).toBe(2));
      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);
      app.stop();
      expect(signals[1]?.aborted).toBe(true);
    });
  });

  it('detaches a task into a window of its own at its route, and closes the float here', async () => {
    const opened: string[] = [];
    const { app, hub } = make({ token: 't', openWindow: (route) => (opened.push(route), true) });
    hub.doc = snapshot([task('pub/a')], 'rev:1');
    await app.start(null);
    expect(app.canDetach).toBe(true);
    app.peek('pub/a');
    app.detach('pub/a');
    expect(opened).toEqual(['#task=pub%2Fa']);
    expect(app.peeking).toBe(false);
    app.stop();
  });

  it('keeps the float and says so when the browser opens no window; without windows nothing is offered', async () => {
    const { app, hub } = make({ token: 't', openWindow: () => false });
    hub.doc = snapshot([task('pub/a')], 'rev:1');
    await app.start(null);
    app.peek('pub/a');
    app.detach('pub/a');
    expect(app.peeking).toBe(true);
    expect(app.toast?.kind).toBe('error');
    app.stop();
    expect(make().app.canDetach).toBe(false);
  });

  it('does not search the text of words that a reveal took away', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    await app.start(null);
    // The search of 'zzz' is armed (it starts a moment after the last key) ...
    app.setQuery('zzz');
    app.reveal('pub/b');
    // ... and does not start: its words are gone.
    await new Promise((r) => setTimeout(r, 400));
    expect(hub.searches).toEqual([]);
    expect(app.textSearch).toBeNull();
    app.stop();
  });

  it('leaves the filter and the text search alone when nothing hides the task', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { status: 'open' }), task('pub/b')], 'rev:1');
    await app.start(null);
    app.filter = { ...app.filter, statuses: ['open'], query: 'pub/a' };
    const found = { query: 'pub/a', result: { status: 'ready' as const, indexed: 1, total: 1, hits: [] } };
    app.textSearch = found;
    app.reveal('pub/a');
    expect(app.filter.statuses).toEqual(['open']);
    expect(app.filter.query).toBe('pub/a');
    expect(app.textSearch).toBe(found);
    expect(app.selectedId).toBe('pub/a');
    app.stop();
  });

  it('selects an id it does not know and shows the list, and leaves the filter as it is', async () => {
    const { app } = make({ token: 't' });
    await app.start(null);
    app.filter = { ...app.filter, statuses: ['doing'] };
    app.setView('today');
    app.reveal('pub/unknown');
    expect(app.filter.statuses).toEqual(['doing']);
    expect(app.selectedId).toBe('pub/unknown');
    expect(app.view).toBe('list');
    app.stop();
  });

  it('drops the session and the data when the hub says it is gone', async () => {
    const { app, hub, session } = make({ token: 't' });
    await app.start(null);
    expect(app.tasks.length).toBe(1);
    hub.onUnauthorized();
    // The page asks the hub who it is before it lets go (a new hub is not a lost session): one answer later.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.phase).toBe('needs_pairing');
    expect(app.tasks).toEqual([]);
    expect(session.has('tasks-desktop.session')).toBe(false);
    app.stop();
  });

  it('says so when the engine is not ready', async () => {
    const { app, hub } = make({ token: 't' });
    hub.engineReady = false;
    const started = app.start(null);
    await new Promise((r) => setTimeout(r, 20));
    expect(app.phase).toBe('unavailable');
    expect(app.problem).toBe('x');
    app.stop();
    hub.engineReady = true;
    await started;
  });

  it('asks the hub for a scan when the window gets the focus', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await app.focused();
    expect(hub.rescans).toBe(1);
    app.stop();
  });

  it('reads the start at login again when the window gets the focus: the tile of hub-desktop switches it too', async () => {
    const clock = { token: 't', now: 1000 };
    const { app, hub } = make(clock);
    await app.start(null);
    await vi.waitFor(() => expect(app.autostart).toBe(false));
    hub.autostartOn = true;
    // Read at the start a moment ago: the focus does not ask again yet.
    await app.focused();
    expect(app.autostart).toBe(false);
    clock.now += 30_000;
    await app.focused();
    await vi.waitFor(() => expect(app.autostart).toBe(true));
    // Right after a read the focus does not ask again: every read runs the login entries of the machine.
    let reads = 0;
    const read = hub.autostart;
    hub.autostart = async () => {
      reads += 1;
      return read();
    };
    await app.focused();
    await app.focused();
    expect(reads).toBe(0);
    app.stop();
  });

  it('reads the order to stay with the ranges and again when the window gets the focus: the file may be edited by hand', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.keepRunning).toBe(false));
    hub.keepRunningOn = true;
    await app.focused();
    await vi.waitFor(() => expect(app.keepRunning).toBe(true));
    app.stop();
  });

  it('offers the AI functions only where the hub finds ai-desktop, and reads that again when the window gets the focus', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await app.loadEnums();
    // Not found (the hub until the discovery of the family is wired): nothing to switch, no AI functions.
    await vi.waitFor(() => expect(app.aiDesktop).toEqual({ installed: false, running: false }));
    expect(app.aiWanted).toBe(true);
    expect(app.aiFeatures).toBe(false);
    // Installed meanwhile: offered at the next focus, on unless turned off.
    hub.aiDesktopFound = { installed: true, running: false };
    await app.focused();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    // A read that fails at the next focus keeps what was known.
    let failed = 0;
    hub.aiDesktop = async () => {
      failed += 1;
      return null;
    };
    await app.focused();
    await vi.waitFor(() => expect(failed).toBe(1));
    expect(app.aiDesktop).toEqual({ installed: true, running: false });
    expect(app.aiFeatures).toBe(true);
    app.stop();
  });

  it('asks for ai-desktop again when the read at the start failed, without waiting for the focus of the window', async () => {
    // A refused request or a network fault of the machine on this one read left the AI functions away until the window
    // next got the focus (the button "Check against the acceptance" was missing once in a full e2e run).
    const { app, hub } = make({ token: 't' });
    const asked: number[] = [];
    hub.aiDesktop = async () => {
      asked.push(Date.now());
      return asked.length === 1 ? null : { installed: true, running: true };
    };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    expect(asked).toHaveLength(2);
    app.stop();
  });

  it('gives up asking for ai-desktop after a few failed reads, and asks no more once the page went', async () => {
    const { app, hub } = make({ token: 't' });
    let asked = 0;
    hub.aiDesktop = async () => {
      asked += 1;
      return null;
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await app.start(null);
      await app.loadEnums();
      // Past the three retries (1 s, 2 s, 4 s later) and no further: every minute of fake time also drives the page's
      // loops that wait with short timers (the stream's backoff, the double's 1 ms sleep), thousands of times, and on a
      // busy machine that took longer than the test may (tasks-desktop/vitest-unter-last-wechselnde-faelle-in-app-test-ts-und).
      await vi.advanceTimersByTimeAsync(8_000);
      // The first read and three more (1 s, 2 s, 4 s later), then only the next focus asks.
      expect(asked).toBe(4);
      // A fourth retry would come 8 s after the third (15 s in all): past it, nothing more was asked.
      await vi.advanceTimersByTimeAsync(8_500);
      expect(asked).toBe(4);
      expect(app.aiDesktop).toBeNull();
      await app.focused();
      await vi.advanceTimersByTimeAsync(500);
      const before = asked;
      app.stop();
      // Longer than any retry a read could still have planned (4 s).
      await vi.advanceTimersByTimeAsync(8_000);
      expect(asked).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for ai-desktop no more after stop(), also when two reads failed at once', async () => {
    const { app, hub } = make({ token: 't' });
    let asked = 0;
    hub.aiDesktop = async () => {
      asked += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return null;
    };
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await app.start(null);
      // The read of the start and the one of a focus are both on their way, and both fail: each plans a retry.
      const both = Promise.all([app.loadEnums(), app.focused()]);
      await vi.advanceTimersByTimeAsync(100);
      await both;
      const before = asked;
      app.stop();
      await vi.advanceTimersByTimeAsync(60_000);
      expect(asked).toBe(before);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the switch "Show AI functions" in the browser: off wins over an ai-desktop that is found', async () => {
    const prefs = new Map<string, string>();
    const { app, hub } = make({ token: 't', prefs });
    hub.aiDesktopFound = { installed: true, running: true };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    app.setAiWanted(false);
    expect(app.aiFeatures).toBe(false);
    expect(prefs.get('tasks-desktop.ai')).toBe('off');
    app.stop();
    // A new page remembers it.
    const again = make({ token: 't', prefs });
    again.hub.aiDesktopFound = { installed: true, running: true };
    await again.app.start(null);
    await again.app.loadEnums();
    await vi.waitFor(() => expect(again.app.aiDesktop?.installed).toBe(true));
    expect(again.app.aiWanted).toBe(false);
    expect(again.app.aiFeatures).toBe(false);
    again.app.setAiWanted(true);
    expect(again.app.aiFeatures).toBe(true);
    expect(prefs.get('tasks-desktop.ai')).toBe('on');
    again.app.stop();
  });

  it('reviews a finished task: the answer is a proposal, adopt writes its section, the follow-up only on its click', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await app.loadEnums();
    // Without the AI functions nothing is sent.
    await app.startAnswer('pub/old', 'review-done', 'Old');
    expect(app.answer).toBeNull();
    expect(hub.agentCalls).toEqual([]);
    hub.aiDesktopFound = { installed: true, running: true };
    await app.focused();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));

    hub.agentAnswer = { job_id: '0123456789abcdef', status: 'running', private: false, port: 47123 };
    hub.resultQueue = [
      { status: 'running' },
      {
        status: 'done',
        sections: [{ heading: '## Prüfung', text: '- [ ] documented — offen' }],
        follow_up: { title: 'Document it', summary: 'The README names it.' },
      },
    ];
    await app.startAnswer('pub/old', 'review-done', 'Old');
    expect(hub.agentCalls).toEqual([{ id: 'pub/old', mode: 'run', kind: 'review-done' }]);
    expect(hub.resultCalls.at(-1)).toEqual({ job: '0123456789abcdef', id: 'pub/old', kind: 'review-done' });
    expect(app.answer).toMatchObject({ phase: 'shown', area: 'pub', job: '0123456789abcdef' });
    expect(hub.sent).toEqual([]);

    // Adopt: one set_section, nothing else.
    await app.adoptAnswer();
    expect(hub.sent.at(-1)?.ops).toEqual([
      { op: 'set_section', id: 'pub/old', heading: '## Prüfung', text: '- [ ] documented — offen' },
    ]);
    expect(app.answer?.phase).toBe('adopted');
    // The follow-up only now, on its own click, in the area of the task.
    await app.createFollowUp();
    expect(hub.sent.at(-1)?.ops).toEqual([
      { op: 'new', area: 'pub', title: 'Document it', fields: { kind: 'task', summary: 'The README names it.' } },
    ]);
    expect(app.answer?.followUpMade).toBe('pub/created');
    const writes = hub.sent.length;
    await app.createFollowUp();
    expect(hub.sent.length).toBe(writes);
    app.closeAnswer();
    expect(app.answer).toBeNull();

    // A private area on a model that is not local: asked in the dialog; no sends nothing on.
    hub.agentAnswer = { job_id: 'fedcba9876543210', status: 'needs_confirmation', private: true, port: 47123 };
    const asked = app.startAnswer('sec/x', 'prepare-decision', 'X');
    await vi.waitFor(() => expect(app.answer?.phase).toBe('confirm'));
    app.confirmAnswer(false);
    await asked;
    expect(app.answer).toBeNull();
    expect(hub.confirmed).toEqual([]);

    // A refusal of the engine (a broken answer) is told, nothing written.
    hub.agentAnswer = { job_id: '0123456789abcdef', status: 'running', private: false, port: 47123 };
    hub.resultQueue = [new ApiError(400, 'invalid_argument', 'the answer has no review block')];
    const before = hub.sent.length;
    await app.startAnswer('pub/old', 'review-done', 'Old');
    expect(app.answer).toMatchObject({ phase: 'failed', why: 'the answer has no review block' });
    await app.adoptAnswer();
    expect(hub.sent.length).toBe(before);
    app.stop();
  });

  it('shows the summary of a hand-over like a review answer and writes it only after Adopt', async () => {
    const { app, hub } = make({ token: 't' });
    hub.aiDesktopFound = { installed: true, running: true };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    const md = '## Getan\n- a\n\n## Commits\nrepo@abc1234\n\n## Prüfungen\nCLEAN\n\n## Offen\n-\n';
    hub.agentAnswer = { job_id: '0123456789abcdef', status: 'running', private: false, port: 47123 };
    hub.resultQueue = [
      { status: 'running' },
      { status: 'done', summary: { job_id: '0123456789abcdef', date: '2026-11-23', markdown: md } },
    ];
    app.openAgent('pub/a');
    await app.handToAgent('run', 'handoff');
    await vi.waitFor(() => expect(app.answer).toMatchObject({ kind: 'handoff', phase: 'shown', id: 'pub/a' }));
    expect(hub.resultCalls.at(-1)).toEqual({ job: '0123456789abcdef', id: 'pub/a', kind: 'handoff' });
    // Shown, nothing written (PRIN-60).
    expect(hub.sent).toEqual([]);
    await app.adoptAnswer();
    expect(hub.sent.at(-1)?.ops).toHaveLength(1);
    expect(hub.sent.at(-1)?.ops[0]).toMatchObject({
      op: 'set_section',
      id: 'pub/a',
      heading: '## Agent-Verlauf (Job 0123456789abcdef, 2026-11-23)',
    });
    expect(app.answer?.phase).toBe('adopted');
    app.closeAnswer();

    // A run that ended without a usable summary says so and opens nothing.
    hub.agentAnswer = { job_id: 'fedcba9876543210', status: 'running', private: false, port: 47123 };
    hub.resultQueue = [{ status: 'done', summary_error: 'no summary block' }];
    app.openAgent('pub/a');
    await app.handToAgent('run', 'handoff');
    await vi.waitFor(() => expect(app.toast?.kind).toBe('error'));
    expect(app.toast?.text).toContain('no summary block');
    expect(app.answer).toBeNull();
    app.stop();
  });

  it('names the task of a finished hand-over by its title when the job ends, not when it began', async () => {
    const { app, hub } = make({ token: 't' });
    hub.aiDesktopFound = { installed: true, running: true };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    // A job of its own: the page watches a job by its id (`watchHandoffRun`), one watch per id, and the case above
    // watched 0123456789abcdef.
    hub.agentAnswer = { job_id: 'abcdef0123456789', status: 'running', private: false, port: 47123 };
    hub.resultQueue = [{ status: 'running' }];
    app.openAgent('pub/a');
    await app.handToAgent('run', 'handoff');
    await vi.waitFor(() => expect(hub.resultCalls.length).toBeGreaterThan(0));
    // The list is read again while the job runs (up to 6 h): the task got another title meanwhile.
    app.tasks = app.tasks.map((t) => (t.id === 'pub/a' ? { ...t, title: 'Renamed while the agent ran' } : t));
    const md = '## Getan\n- a\n\n## Commits\nrepo@abc1234\n\n## Prüfungen\nCLEAN\n\n## Offen\n-\n';
    hub.resultQueue = [{ status: 'done', summary: { job_id: 'abcdef0123456789', date: '2026-11-23', markdown: md } }];
    await vi.waitFor(() => expect(app.answer).toMatchObject({ kind: 'handoff', phase: 'shown', id: 'pub/a' }));
    expect(app.answer?.title).toBe('Renamed while the agent ran');
    app.stop();
  });

  it('counts a running ai-desktop without an installer as found', async () => {
    const { app, hub } = make({ token: 't' });
    hub.aiDesktopFound = { installed: false, running: true };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    app.stop();
  });

  it('hands a task to an agent only where the AI functions are offered, one task at a time, and keeps the mode', async () => {
    const prefs = new Map<string, string>();
    const { app, hub } = make({ token: 't', prefs });
    await app.start(null);
    await app.loadEnums();
    // Not found: nothing opens, nothing is sent.
    app.openAgent('pub/a');
    expect(app.agentFor).toBeNull();
    hub.aiDesktopFound = { installed: true, running: true };
    await app.focused();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    // Several marked tasks: refused with the reason.
    app.marks = ['pub/a', 'pub/b'];
    expect(app.agentBlocked).toBe('agent.one_only');
    app.openAgent('pub/a');
    expect(app.agentFor).toBeNull();
    expect(app.toast?.kind).toBe('error');
    app.marks = [];
    app.openAgent('pub/a');
    expect(app.agentFor).toBe('pub/a');
    expect(app.agentMode).toBe('prefill');
    hub.agentAnswer = { job_id: 'j7', status: 'running', private: false, port: 47123 };
    await app.handToAgent('run', 'handoff');
    expect(hub.agentCalls).toEqual([{ id: 'pub/a', mode: 'run', kind: 'handoff' }]);
    expect(app.agentFor).toBeNull();
    expect(app.toast).toMatchObject({ kind: 'ok' });
    expect(app.toast?.text).toContain('j7');
    expect(prefs.get('tasks-desktop.agent-mode')).toBe('run');
    // A private area on a model that is not local waits for the person in ai-desktop: said so.
    app.openAgent('pub/a');
    hub.agentAnswer = { job_id: 'j8', status: 'needs_confirmation', private: true, port: 47123 };
    await app.handToAgent('run', 'handoff');
    expect(app.toast?.text).toBe(translate(app.lang, 'agent.sent_confirm', { job: 'j8' }));
    // A refusal keeps the dialog open and says why, in the words of the hub.
    app.openAgent('pub/a');
    hub.agentRefusal = new ApiError(409, 'ai_desktop_not_running', 'ai-desktop is not running');
    await app.handToAgent('prefill', 'handoff');
    expect(app.agentFor).toBe('pub/a');
    expect(app.toast).toMatchObject({ kind: 'error' });
    expect(app.toast?.text).toContain('ai-desktop is not running');
    // Switched off: nothing is sent, even with the dialog open.
    app.setAiWanted(false);
    hub.agentRefusal = null;
    await app.handToAgent('prefill', 'handoff');
    expect(hub.agentCalls).toHaveLength(3);
    app.stop();
    // The next page starts with the mode chosen last.
    expect(make({ token: 't', prefs }).app.agentMode).toBe('prefill');
  });

  it('opens the dashboard of ai-desktop at the job only when asked, in the tab opened at the click, and keeps the choice', async () => {
    const prefs = new Map<string, string>();
    const { app, hub } = make({ token: 't', prefs });
    hub.aiDesktopFound = { installed: true, running: true };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    expect(app.agentDashboard).toBe(false);
    const tab = () => {
      const seen: string[] = [];
      return { seen, handle: { go: (url: string) => seen.push(`go ${url}`), close: () => seen.push('close') } };
    };
    hub.agentAnswer = { job_id: 'a b', status: 'prefilled', private: false, port: 47123 };
    app.openAgent('pub/a');
    const ok = tab();
    await app.handToAgent('prefill', 'handoff', true, ok.handle);
    expect(ok.seen).toEqual(['go http://127.0.0.1:47123/#job=a%20b']);
    expect(app.agentDashboard).toBe(true);
    expect(prefs.get('tasks-desktop.agent-dashboard')).toBe('on');
    // A refusal closes the tab again; an answer without a port that could be one too.
    app.openAgent('pub/a');
    hub.agentRefusal = new ApiError(409, 'ai_desktop_not_running', 'ai-desktop is not running');
    const refused = tab();
    await app.handToAgent('prefill', 'handoff', true, refused.handle);
    expect(refused.seen).toEqual(['close']);
    hub.agentRefusal = null;
    hub.agentAnswer = { job_id: 'j9', status: 'prefilled', private: false, port: 0 };
    const noPort = tab();
    await app.handToAgent('prefill', 'handoff', true, noPort.handle);
    expect(noPort.seen).toEqual(['close']);
    // Off again: kept, and the next page starts with it off.
    app.openAgent('pub/a');
    await app.handToAgent('prefill', 'handoff', false, null);
    expect(prefs.get('tasks-desktop.agent-dashboard')).toBe('off');
    app.stop();
    expect(make({ token: 't', prefs }).app.agentDashboard).toBe(false);
  });

  it('signs the dashboard of ai-desktop in with the one-time ticket of the hub, in the fragment only', async () => {
    const { app, hub } = make({ token: 't' });
    hub.aiDesktopFound = { installed: true, running: true };
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    const tab = () => {
      const seen: string[] = [];
      return { seen, handle: { go: (url: string) => seen.push(url), close: () => seen.push('close') } };
    };
    hub.agentAnswer = { job_id: 'j1', status: 'prefilled', private: false, port: 47123 };
    hub.agentTicketValue = '0a1b2c';
    app.openAgent('pub/a');
    const handed = tab();
    await app.handToAgent('prefill', 'handoff', true, handed.handle);
    expect(handed.seen).toEqual(['http://127.0.0.1:47123/#job=j1&ticket=0a1b2c']);
    // An ai-desktop without tickets (the hub says none): the address as it was.
    hub.agentTicketValue = null;
    app.openAgent('pub/a');
    const plain = tab();
    await app.handToAgent('prefill', 'handoff', true, plain.handle);
    expect(plain.seen).toEqual(['http://127.0.0.1:47123/#job=j1']);
    // No tab, no dashboard: no ticket is asked for (it lives for a short time and is used once).
    hub.agentTicketCalls = 0;
    app.openAgent('pub/a');
    await app.handToAgent('prefill', 'handoff', false, null);
    expect(hub.agentTicketCalls).toBe(0);
    // The link to a run in the detail: a ticket at the click; the plain address (no ticket) is the one in the page.
    app.aiDesktop = { installed: true, running: true, port: 47123 };
    hub.agentTicketValue = 'ff00';
    const link = tab();
    await app.openAgentJob('j 1', () => link.handle);
    expect(link.seen).toEqual(['http://127.0.0.1:47123/#job=j%201&ticket=ff00']);
    expect(app.agentJobUrl('j 1')).toBe('http://127.0.0.1:47123/#job=j%201');
    // ai-desktop gone: no tab is opened at all.
    app.aiDesktop = { installed: true, running: false, port: null };
    let opened = 0;
    await app.openAgentJob('j1', () => {
      opened += 1;
      return link.handle;
    });
    expect(opened).toBe(0);
    app.stop();
  });

  it('tells what an agent did when the list comes again, only where the AI functions are offered', async () => {
    const claim = (expired = false) => ({ by: 'ai-desktop:job42', since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired });
    const { app, hub } = make({ token: 't' });
    hub.aiDesktopFound = { installed: true, running: true };
    hub.doc = snapshot([task('pub/a', { etag: 'e1', title: 'Alpha' })], 'rev:1');
    await app.start(null);
    await app.loadEnums();
    await vi.waitFor(() => expect(app.aiFeatures).toBe(true));
    app.dismissToast();
    hub.doc = snapshot([task('pub/a', { etag: 'e2', title: 'Alpha', claim: claim() })], 'rev:2');
    await app.refresh();
    expect(app.toast?.text).toBe(translate(app.lang, 'agent.news.claimed', { job: 'job42', title: 'Alpha' }));
    hub.doc = snapshot([], 'rev:3');
    await app.refresh();
    expect(app.toast?.text).toBe(translate(app.lang, 'agent.news.finished', { job: 'job42', title: 'Alpha' }));
    // Switched off: the list changes without a word about agents.
    app.setAiWanted(false);
    app.dismissToast();
    hub.doc = snapshot([task('pub/b', { etag: 'e1', title: 'Beta' })], 'rev:4');
    await app.refresh();
    hub.doc = snapshot([task('pub/b', { etag: 'e2', title: 'Beta', claim: claim() })], 'rev:5');
    await app.refresh();
    expect(app.toast).toBeNull();
    app.stop();
  });

  it('opens the job of an agent in ai-desktop only while it runs with a known port and the AI functions are on', () => {
    const { app } = make();
    expect(app.agentJobUrl('j1')).toBeNull();
    app.aiDesktop = { installed: true, running: true, port: 47123 };
    expect(app.agentJobUrl('j 1')).toBe('http://127.0.0.1:47123/#job=j%201');
    app.aiDesktop = { installed: true, running: false, port: null };
    expect(app.agentJobUrl('j1')).toBeNull();
    app.aiDesktop = { installed: true, running: true, port: 47123 };
    app.setAiWanted(false);
    expect(app.agentJobUrl('j1')).toBeNull();
  });

  it('offers the kinds of a job by the status of the task', () => {
    const { app } = make();
    expect(app.agentKinds('open')).toEqual(['handoff']);
    expect(app.agentKinds('done')).toEqual(['handoff', 'review-done']);
    expect(app.agentKinds('decision')).toEqual(['handoff', 'prepare-decision']);
    expect(app.agentKinds(undefined)).toEqual(['handoff']);
  });

  it('has no AI switch in the web variant: there is no ai-desktop to find, and the focus does not ask', async () => {
    const { app, hub } = make({ token: 't', mode: 'web' });
    hub.aiDesktopFound = null;
    let asked = 0;
    hub.aiDesktop = async () => {
      asked += 1;
      return null;
    };
    await app.start(null);
    await app.loadEnums();
    await app.focused();
    expect(app.aiDesktop).toBeNull();
    expect(app.aiFeatures).toBe(false);
    expect(asked).toBeLessThanOrEqual(1);
    app.stop();
  });

  it('switches the order to stay, says what came of it, and offers nothing where the hub has no settings', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    app.keepRunning = false;
    await app.toggleKeepRunning();
    expect(hub.keepRunningOn).toBe(true);
    expect(app.keepRunning).toBe(true);
    expect(app.toast?.kind).toBe('ok');
    await app.toggleKeepRunning();
    expect(app.keepRunning).toBe(false);
    hub.keepRunningRefused = true;
    await app.toggleKeepRunning();
    expect(app.keepRunning).toBe(false);
    expect(app.toast?.kind).toBe('error');
    hub.setKeepRunning = async () => null;
    hub.keepRunningRefused = false;
    await app.toggleKeepRunning();
    expect(app.keepRunning).toBeNull();
    // Nothing to switch: no request.
    let asked = 0;
    hub.setKeepRunning = async () => {
      asked += 1;
      return true;
    };
    await app.toggleKeepRunning();
    expect(asked).toBe(0);
    app.stop();
  });
});

describe('App, cache and hub', () => {
  it('does not let a not-modified answer leave the cached part standing for the list', async () => {
    const cached: CachedList = {
      vault: 'v',
      rev: 'rev:1',
      etag: 'rev:1',
      savedAt: 5,
      tasks: [task('pub/a', { etag: 'e1' })],
    };
    const { app, hub } = make({ token: 't', cached });
    // The hub's document has one task more than the cache (a private one).
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('priv/b', { etag: 'e2' })], 'rev:1');
    await app.start(null);
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a', 'priv/b']);
    expect(app.snapshot).not.toBeNull();
    // From now on the tag is sent, and the answer may be "not modified".
    await app.refresh();
    expect(hub.snapshotCalls.at(-1)).toBe('rev:1');
    expect(app.tasks.length).toBe(2);
    app.stop();
  });

  it('shows the cached list only when the hub reads the vault it was saved of', async () => {
    const old = (hubVault: string | null | undefined): CachedList => ({
      vault: 'v',
      ...(hubVault === undefined ? {} : { hubVault }),
      rev: null,
      etag: null,
      savedAt: 5,
      tasks: [task('pub/old')],
    });
    // The engine is not there: the list can only come from the cache, nothing replaces it.
    const start = async (cached: CachedList, setup: (hub: FakeHub) => void = () => undefined) => {
      const m = make({ token: 't', cached });
      m.hub.engineReady = false;
      setup(m.hub);
      const started = m.app.start(null);
      // The cached list is drawn at once; the answer of the hub about its vault comes a moment later.
      await vi.waitFor(() => expect(m.hub.vaultsCalls).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 10));
      const shown = m.app.tasks.map((t) => t.id);
      m.app.stop();
      m.hub.engineReady = true;
      await started;
      return { shown, cleared: m.cleared() };
    };
    // The hub reads another vault now (chosen in another tab): the old list stays away and is forgotten.
    expect(await start(old('native'))).toEqual({ shown: [], cleared: 1 });
    // The same vault, a hub with one vault and no list, a list from before this was kept: shown.
    expect((await start(old('main'))).shown).toEqual(['pub/old']);
    expect((await start(old(null), (hub) => (hub.vaultDoc = null))).shown).toEqual(['pub/old']);
    expect((await start(old(undefined))).shown).toEqual(['pub/old']);
  });

  it('shows the cached list to a tab paired just now, while the hub that just started reads the vault', async () => {
    // Every start of the hub ends the sessions of before: the page opens with a code and without a session.
    const start = async (cached: CachedList) => {
      const m = make({ cached });
      let release = () => {};
      m.hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
      const started = m.app.start('code');
      await vi.waitFor(() => expect(m.hub.snapshotCalls.length).toBe(1));
      await new Promise((r) => setTimeout(r, 10));
      const early = { phase: m.app.phase, shown: m.app.tasks.map((t) => t.id), cachedAt: m.app.cachedAt, cleared: m.cleared() };
      release();
      await started;
      const late = { phase: m.app.phase, shown: m.app.tasks.map((t) => t.id), cachedAt: m.app.cachedAt };
      m.app.stop();
      return { early, late };
    };
    const old: CachedList = { vault: 'v', hubVault: 'main', rev: null, etag: 'x', savedAt: 5, tasks: [task('pub/old')] };
    const same = await start(old);
    expect(same.early).toEqual({ phase: 'ready', shown: ['pub/old'], cachedAt: 5, cleared: 0 });
    // The list of the hub takes its place, whole.
    expect(same.late.phase).toBe('ready');
    expect(same.late.cachedAt).toBeNull();
    expect(same.late.shown).not.toContain('pub/old');
    expect(same.late.shown.length).toBeGreaterThan(0);
    // A list of another vault is never drawn, and forgotten.
    expect((await start({ ...old, hubVault: 'native' })).early).toEqual({ phase: 'starting', shown: [], cachedAt: null, cleared: 1 });
    // Without a kept list the page says that it reads.
    expect((await start(null as never)).early).toEqual({ phase: 'starting', shown: [], cachedAt: null, cleared: 0 });
  });

  it('does not put the cached list over the one of the hub that came first', async () => {
    const { app } = make({ cached: { vault: 'v', rev: null, etag: null, savedAt: 5, tasks: [task('pub/old')] } });
    await app.start('code');
    await new Promise((r) => setTimeout(r, 10));
    expect(app.cachedAt).toBeNull();
    expect(app.tasks.map((t) => t.id)).not.toContain('pub/old');
    app.stop();
  });

  it('keeps the vault the hub reads with the list it saves', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    await vi.waitFor(() => expect(m.saved.length).toBeGreaterThan(0));
    expect(m.saved.at(-1)?.hubVault).toBe('main');
    m.app.stop();
  });

  it('says the vault is being read while the first list is read, and not after', async () => {
    const { app, hub } = make({ token: 't' });
    let release = () => {};
    hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
    const started = app.start(null);
    await vi.waitFor(() => expect(hub.snapshotCalls.length).toBe(1));
    expect(app.phase).toBe('starting');
    expect(app.readingVault).toBe(true);
    release();
    await started;
    expect(app.phase).toBe('ready');
    expect(app.readingVault).toBe(false);
    app.stop();
  });

  it('asks again at once when the hub ended the first read for its time, and does not say offline', async () => {
    // A large vault read for the first time: the guard ends the request (408), the hub reads on and keeps the list.
    const { app, hub } = make({ token: 't' });
    hub.snapshotFails = [new ApiError(408, 'timeout', 'the request took too long'), new ApiError(504, 'engine_timeout', 'x')];
    const phases: string[] = [];
    let release = () => {};
    hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
    const started = app.start(null);
    await vi.waitFor(() => expect(hub.snapshotCalls.length).toBe(1));
    const seen = setInterval(() => phases.push(app.phase), 1);
    release();
    await started;
    clearInterval(seen);
    expect(hub.snapshotCalls.length).toBe(3);
    expect(phases).not.toContain('offline');
    expect(app.connection).not.toBe('offline');
    expect(app.phase).toBe('ready');
    app.stop();
  });

  it('tells a first read that keeps running out of time as any failure, after a few tries', async () => {
    const { app, hub } = make({ token: 't', sleep: () => new Promise(() => {}) });
    hub.snapshotFails = Array.from({ length: 10 }, () => new ApiError(408, 'timeout', 'x'));
    await app.start(null);
    expect(hub.snapshotCalls.length).toBe(FIRST_READ_RETRIES + 1);
    expect(app.phase).toBe('offline');
    expect(app.readingVault).toBe(false);
    app.stop();
  });

  it('holds the session of the tab as soon as the cached list is drawn, before the hub has answered', async () => {
    const cached: CachedList = { vault: 'v', rev: null, etag: null, savedAt: 5, tasks: [task('pub/old')] };
    const { app, hub } = make({ token: 't', cached });
    hub.hubDown = true;
    const started = app.start(null);
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    // The view that was left open asks now; its question must not go out without the session.
    expect(hub.token).toBe('t');
    app.stop();
    hub.hubDown = false;
    await started;
  });

  it('keeps a pasted code while the session is only the stored one and the hub has not confirmed it', async () => {
    const cached: CachedList = { vault: 'v', rev: null, etag: null, savedAt: 5, tasks: [task('pub/old')] };
    const { app, hub } = make({ token: 't', cached });
    hub.hubDown = true;
    const started = app.start(null);
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    // The client holds the stored token already, but nothing has confirmed it: the code is not thrown away.
    app.offerCode('ef'.repeat(16));
    hub.hubDown = false;
    await started;
    expect(hub.exchanged).toEqual(['ef'.repeat(16)]);
    app.stop();
  });

  it('does not stand at the pairing card while the new session reads, when the hub refused the old one', async () => {
    // A tab of the hub before gets the link of the new one: its stored session is refused, then the code is taken.
    const cached: CachedList = { vault: 'v', hubVault: 'main', rev: null, etag: null, savedAt: 5, tasks: [task('pub/old')] };
    const { app, hub } = make({ token: 't', cached });
    let taken = () => {};
    hub.exchangeGate = new Promise<void>((resolve) => (taken = resolve));
    let release = () => {};
    hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
    const started = app.start('code');
    await vi.waitFor(() => expect(hub.exchanged).toEqual(['code']));
    hub.onUnauthorized?.();
    await vi.waitFor(() => expect(app.phase).toBe('needs_pairing'));
    taken();
    await vi.waitFor(() => expect(hub.snapshotCalls.length).toBe(1));
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/old']);
    release();
    await started;
    expect(app.cachedAt).toBeNull();
    app.stop();
  });

  it('does not ask the hub for a scan on the focus before the hub has answered', async () => {
    const cached: CachedList = { vault: 'v', rev: null, etag: null, savedAt: 5, tasks: [task('pub/old')] };
    const { app, hub } = make({ token: 't', cached });
    hub.hubDown = true;
    const started = app.start(null);
    await vi.waitFor(() => expect(app.phase).toBe('ready'));
    await app.focused();
    expect(hub.rescans).toBe(0);
    expect(hub.snapshotCalls).toEqual([]);
    app.stop();
    hub.hubDown = false;
    await started;
  });

  it('shows the cached list while the hub is not there', async () => {
    const cached: CachedList = {
      vault: 'v',
      rev: null,
      etag: null,
      savedAt: 5,
      tasks: [task('pub/old')],
    };
    const { app, hub } = make({ token: 't', cached });
    hub.hubDown = true;
    const started = app.start(null);
    await new Promise((r) => setTimeout(r, 30));
    expect(app.phase).toBe('ready');
    expect(app.cachedAt).toBe(5);
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/old']);
    expect(app.connection).toBe('offline');
    app.stop();
    hub.hubDown = false;
    await started;
  });

  it('says when the hub refuses the stream because the session holds too many, and stops saying it once that ends', async () => {
    let status = 429;
    const fetchFn = (async () =>
      new Response(JSON.stringify({ error: { code: 'too_many_streams' } }), { status })) as typeof fetch;
    const { app } = make({ token: 't', fetchFn });
    await app.start(null);
    await vi.waitFor(() => expect(app.streamsFull).toBe(true));
    expect(app.connection).toBe('reconnecting');
    // Another refusal (the hub is restarting, say) is not that.
    status = 503;
    await vi.waitFor(() => expect(app.streamsFull).toBe(false));
    app.stop();
  });

  it('tries the refused stream again when the window gets the focus, not only at the end of its backoff', async () => {
    let tries = 0;
    let status = 429;
    const fetchFn = (async (input: RequestInfo | URL) => {
      if (String(input).includes('/api/tasks/events')) tries += 1;
      return new Response(JSON.stringify({ error: { code: 'too_many_streams' } }), { status });
    }) as typeof fetch;
    // The backoff never ends by itself here: only the focus can start the next try.
    const waits: number[] = [];
    const sleep = (ms: number): Promise<void> => {
      waits.push(ms);
      return new Promise<void>(() => {});
    };
    const { app } = make({ token: 't', fetchFn, sleep });
    await app.start(null);
    await vi.waitFor(() => expect(app.streamsFull).toBe(true));
    await vi.waitFor(() => expect(waits.length).toBe(1));
    expect(tries).toBe(1);
    await app.focused();
    await vi.waitFor(() => expect(tries).toBe(2));
    // A stream that is down for another reason keeps its backoff: the focus does not hurry it.
    status = 503;
    await app.focused();
    await vi.waitFor(() => expect(tries).toBe(3));
    await vi.waitFor(() => expect(app.streamsFull).toBe(false));
    await app.focused();
    await new Promise((r) => setTimeout(r, 20));
    expect(tries).toBe(3);
    app.stop();
  });

  it('keeps the session of the tab when the code of the link is no good', async () => {
    const { app, hub } = make({ token: 'kept' });
    hub.exchangeFails = true;
    await app.start('ab'.repeat(16));
    expect(app.phase).toBe('ready');
    expect(hub.token).toBe('kept');
    app.stop();
  });

  it('reads the classes once and the next task once for one list', async () => {
    const { app, hub } = make({ token: 't' });
    await app.start(null);
    await new Promise((r) => setTimeout(r, 10));
    await app.refresh();
    await app.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(hub.areasCalls).toBe(1);
    expect(hub.nextCalls).toBe(1);
    // A changed list is a new question for `next`.
    hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
    await app.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(hub.nextCalls).toBe(2);
    expect(hub.areasCalls).toBe(1);
    app.stop();
  });

  it('reads hello again when the hub says its status changed, and waits for the engine as at the start', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    expect(m.app.phase).toBe('ready');
    const asked = m.hub.helloCalls;
    // The hub found no area in the vault after the page had read hello (it said a working hub then).
    m.hub.engineReady = false;
    (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'status', data: '{}' });
    await vi.waitFor(() => expect(m.app.phase).toBe('unavailable'));
    expect(m.app.problem).toBe('x');
    expect(m.hub.helloCalls).toBeGreaterThan(asked);
    // Another vault was chosen: the page comes back as at the start.
    m.hub.engineReady = true;
    await vi.waitFor(() => expect(m.app.phase).toBe('ready'));
    m.app.stop();
  });

  it('takes the marker file from the first event of the stream, and keeps it when a stream does not tell', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    const hello = (data: string) => (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'hello', data });
    hello('{"marker":{"present":true,"layout_version":1}}');
    expect(m.app.marker).toEqual({ present: true, layoutVersion: 1, problem: null });
    hello('{"marker":null}');
    expect(m.app.marker?.layoutVersion).toBe(1);
    m.app.stop();
  });

  it('reads a vault again after a refused marker file: still refused, no start, then repaired', async () => {
    const m = make({ token: 't' });
    const refused = { present: true, layoutVersion: null, problem: 'tasks-vault.json: not valid JSON' };
    m.hub.markerDoc = refused;
    m.hub.restartLeaves = { ready: false, problem: 'vault_invalid' };
    await m.app.readVaultAgain();
    expect(m.app.markerAgain).toBe('refused');
    expect(m.app.marker).toEqual(refused);
    m.hub.restartFails = true;
    await m.app.readVaultAgain();
    expect(m.app.markerAgain).toBe('failed');
    expect(m.reloads()).toBe(0);
    m.hub.restartFails = false;
    m.hub.restartLeaves = { ready: true, problem: null };
    await m.app.readVaultAgain();
    expect(m.app.markerAgain).toBeNull();
    expect(m.reloads()).toBe(1);
    expect(m.app.readingAgain).toBe(false);
    m.app.stop();
  });

  it('ends its stream on a status event and does not open it again while it waits for the engine', async () => {
    let streams = 0;
    // Every stream of the hub says at once that its status changed (as it does for a vault found empty), then breaks.
    const fetchFn = (async (input: RequestInfo | URL) => {
      if (!String(input).includes('/api/tasks/events')) return new Response('', { status: 503 });
      streams += 1;
      // A page that went on opening streams would never give the test back its turn: refused after a few.
      if (streams > 5) return new Response('', { status: 503 });
      return new Response('event: hello\ndata: {}\n\nevent: status\ndata: {}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    }) as typeof fetch;
    // The backoff of the stream ends at once; the wait of the start for the engine (5 s) never does.
    const sleep = (ms: number): Promise<void> => (ms >= 5000 ? new Promise<void>(() => {}) : Promise.resolve());
    const m = make({ token: 't', fetchFn, sleep });
    await m.app.start(null);
    m.hub.engineReady = false;
    await vi.waitFor(() => expect(m.app.phase).toBe('unavailable'));
    await new Promise((r) => setTimeout(r, 50));
    expect(streams).toBe(1);
    const asked = m.hub.helloCalls;
    await new Promise((r) => setTimeout(r, 50));
    expect(m.hub.helloCalls).toBe(asked);
    m.app.stop();
  });

  it('keeps the page as it is when the status event finds the engine still ready', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    const asked = m.hub.helloCalls;
    (m.app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event: 'status', data: '{}' });
    await vi.waitFor(() => expect(m.hub.helloCalls).toBe(asked + 1));
    await new Promise((r) => setTimeout(r, 10));
    expect(m.app.phase).toBe('ready');
    m.app.stop();
  });

  describe('when the hub reads the data classes again (the web variant, after areas.json changed)', () => {
    const tell = (app: App, event: string) =>
      (app as unknown as { onMessage(message: { event: string; data: string }): void }).onMessage({ event, data: '{}' });

    async function readWithTwoAreas() {
      const m = make({ token: 't' });
      m.hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('sec/b', { etag: 'e2' })]);
      m.hub.areaList = [
        { name: 'pub', data_class: 'public' },
        { name: 'sec', data_class: 'internal' },
      ];
      await m.app.start(null);
      await vi.waitFor(() => expect(m.saved.length).toBe(1));
      expect(m.saved[0]?.tasks.map((t) => t.id)).toEqual(['pub/a', 'sec/b']);
      return m;
    }

    it('asks for the areas again, and the cache keeps only what the new classes permit', async () => {
      const m = await readWithTwoAreas();
      expect(m.hub.areasCalls).toBe(1);
      m.hub.areaList = [
        { name: 'pub', data_class: 'public' },
        { name: 'sec', data_class: 'private' },
      ];
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(m.app.hubAreas.find((a) => a.name === 'sec')?.data_class).toBe('private'));
      expect(m.hub.areasCalls).toBe(2);
      await vi.waitFor(() => expect(m.saved.length).toBe(2));
      // The task of the area that became private is not in the list that is kept.
      expect(m.saved[1]?.tasks.map((t) => t.id)).toEqual(['pub/a']);
      m.app.stop();
    });

    it('clears the cache when no area is permitted any more', async () => {
      const m = await readWithTwoAreas();
      expect(m.cleared()).toBe(0);
      m.hub.areaList = [
        { name: 'pub', data_class: 'unclassified' },
        { name: 'sec', data_class: 'unclassified' },
      ];
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(m.cleared()).toBe(1));
      expect(m.app.hubAreas.map((a) => a.data_class)).toEqual(['unclassified', 'unclassified']);
      m.app.stop();
    });

    it('does not ask again for a resync, which says only that the tasks may have changed', async () => {
      const m = await readWithTwoAreas();
      tell(m.app, 'resync');
      await m.app.refresh();
      await new Promise((r) => setTimeout(r, 10));
      expect(m.hub.areasCalls).toBe(1);
      m.app.stop();
    });

    it('keeps the same list once, not at every question, and again when it is a while old or was cleared', async () => {
      const clock = { token: 't', now: 1000 };
      const m = make(clock);
      m.hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
      m.hub.areaList = [{ name: 'pub', data_class: 'public' }];
      const again = async () => {
        await m.app.refresh();
        await new Promise((r) => setTimeout(r, 10));
      };
      await m.app.start(null);
      await vi.waitFor(() => expect(m.saved.length).toBe(1));
      await again();
      await again();
      expect(m.saved.length).toBe(1);
      // A list that differs is kept at once.
      m.hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
      await again();
      expect(m.saved.length).toBe(2);
      // The age a start shows for the list stays true: after a while the confirmed list is written again.
      clock.now += 6 * 60_000;
      await again();
      expect(m.saved.length).toBe(3);
      expect(m.saved[2]?.savedAt).toBe(clock.now);
      // Cleared (nothing may be kept for a moment), then the same list as before: it is not there, so it is written.
      m.hub.areaList = [{ name: 'pub', data_class: 'private' }];
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(m.cleared()).toBe(1));
      m.hub.areaList = [{ name: 'pub', data_class: 'public' }];
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(m.saved.length).toBe(4));
      m.app.stop();
    });

    it('lets go of the old classes when the new ones cannot be read, and reads them with the next list', async () => {
      const m = await readWithTwoAreas();
      const original = m.hub.areas.bind(m.hub);
      m.hub.areas = async () => {
        throw new ApiError(503, 'engine_busy', 'x');
      };
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(m.app.hubAreas).toEqual([]));
      // Nothing is kept while the classes are not known: no new list, and the list of the old classes is taken away.
      expect(m.saved.length).toBe(1);
      expect(m.cleared()).toBe(1);
      m.hub.areas = original;
      m.hub.areaList = [
        { name: 'pub', data_class: 'public' },
        { name: 'sec', data_class: 'private' },
      ];
      await m.app.refresh();
      await vi.waitFor(() => expect(m.app.hubAreas.find((a) => a.name === 'sec')?.data_class).toBe('private'));
      m.app.stop();
    });

    it('keeps no list cut by the old classes while the new ones are still on their way', async () => {
      const m = await readWithTwoAreas();
      const original = m.hub.areas.bind(m.hub);
      let release: () => void = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      m.hub.areas = async () => {
        await held;
        return original();
      };
      m.hub.areaList = [
        { name: 'pub', data_class: 'public' },
        { name: 'sec', data_class: 'private' },
      ];
      tell(m.app, 'classes');
      await new Promise((r) => setTimeout(r, 10));
      // The tasks changed meanwhile: a second read beside the list, while the question for the areas is open.
      m.hub.doc = snapshot([task('pub/a', { etag: 'e3' }), task('sec/b', { etag: 'e4' })]);
      tell(m.app, 'resync');
      await m.app.refresh();
      await new Promise((r) => setTimeout(r, 10));
      expect(m.saved.length).toBe(1);
      release();
      await vi.waitFor(() => expect(m.saved.length).toBeGreaterThan(1));
      for (const list of m.saved.slice(1)) expect(list.tasks.map((t) => t.id)).toEqual(['pub/a']);
      m.app.stop();
    });

    it('asks again also when an older question is still unanswered, and the older answer does not win', async () => {
      const m = await readWithTwoAreas();
      let releaseOld: () => void = () => {};
      const old = new Promise<void>((resolve) => (releaseOld = resolve));
      const oldAnswer: HubAreas = {
        areas: [
          { name: 'pub', data_class: 'public' },
          { name: 'sec', data_class: 'internal' },
        ] as HubArea[],
        unclassified: [],
        private: [],
      };
      const asked: string[] = [];
      m.hub.areas = async () => {
        asked.push('old');
        await old;
        return oldAnswer as never;
      };
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(asked).toEqual(['old']));
      // The classes change again while that question is on its way.
      m.hub.areas = async () => {
        asked.push('new');
        return {
          areas: [
            { name: 'pub', data_class: 'public' },
            { name: 'sec', data_class: 'private' },
          ] as HubArea[],
          unclassified: [],
          private: ['sec'],
        } as never;
      };
      tell(m.app, 'classes');
      await vi.waitFor(() => expect(m.app.hubAreas.find((a) => a.name === 'sec')?.data_class).toBe('private'));
      releaseOld();
      await new Promise((r) => setTimeout(r, 20));
      expect(asked).toEqual(['old', 'new']);
      expect(m.app.hubAreas.find((a) => a.name === 'sec')?.data_class).toBe('private');
      m.app.stop();
    });
  });

  it('shows the list before the classes and the next task are known', async () => {
    const { app, hub } = make({ token: 't' });
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const original = hub.areas.bind(hub);
    hub.areas = async () => {
      await gate;
      return original();
    };
    await app.start(null);
    expect(app.tasks.length).toBe(1);
    expect(app.phase).toBe('ready');
    release();
    app.stop();
  });
});

describe('App, reading one task at a time', () => {
  it('drops the request of a task that was passed on the way', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b'), task('pub/c')], 'rev:1');
    await app.start(null);
    app.select('pub/a');
    app.select('pub/b');
    app.select('pub/c');
    await new Promise((r) => setTimeout(r, 10));
    expect(hub.taskSignals.map((signal) => signal.aborted)).toEqual([true, true, false]);
    expect(app.detail.state).toBe('ok');
    app.stop();
  });

  it('reads a task asked for again while its read is under way once more when the answer is older, without dropping it', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b')], 'rev:1');
    await app.start(null);
    const answers: (() => void)[] = [];
    // The hub reads the file when the request comes: the answer has the etag of that moment.
    hub.task = async (id: string, signal?: AbortSignal) => {
      if (signal) hub.taskSignals.push(signal);
      const entry = hub.doc.tasks.find((t) => t.id === id);
      await new Promise<void>((resolve) => answers.push(resolve));
      return { task: entry, body: `read at ${entry?.etag}`, steps: [] } as never;
    };
    const shown = () => (app.detail.state === 'ok' ? app.detail.doc.body : app.detail.state);
    app.select('pub/a');
    // A write changes the file while it is read; it and its event ask for the task twice meanwhile.
    hub.doc = snapshot([task('pub/a', { etag: 'e2' }), task('pub/b')], 'rev:2');
    await app.refresh();
    app.select('pub/a');
    app.select('pub/a');
    expect(answers).toHaveLength(1);
    answers[0]!();
    // The answer is older than the list: one read more (not two), and nothing was dropped.
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!();
    await vi.waitFor(() => expect(shown()).toBe('read at e2'));
    await new Promise((r) => setTimeout(r, 10));
    expect(answers).toHaveLength(2);
    expect(hub.taskSignals.map((signal) => signal.aborted)).toEqual([false, false]);
    // An ask while the read is on its way whose answer is already the state of the list reads nothing more.
    app.select('pub/a');
    app.select('pub/a');
    expect(answers).toHaveLength(3);
    answers[2]!();
    await new Promise((r) => setTimeout(r, 10));
    expect(answers).toHaveLength(3);
    // Another task is still read at once, and the read under way is dropped (j j j).
    app.select('pub/a');
    app.select('pub/b');
    expect(hub.taskSignals.map((signal) => signal.aborted)).toEqual([false, false, false, true, false]);
    // A task chosen again after the selection was cleared is read again, not taken for the dropped read.
    app.select(null);
    app.select('pub/b');
    expect(hub.taskSignals).toHaveLength(6);
    answers.forEach((answer) => answer());
    app.stop();
  });

  it('reads a task once more when the list changed during its first read, and only once', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { etag: 'e1' })], 'rev:1');
    await app.start(null);
    const answers: (() => void)[] = [];
    hub.task = async (id: string, signal?: AbortSignal) => {
      if (signal) hub.taskSignals.push(signal);
      const entry = hub.doc.tasks.find((t) => t.id === id);
      await new Promise<void>((resolve) => answers.push(resolve));
      return { task: entry, body: `read at ${entry?.etag}`, steps: [] } as never;
    };
    app.select('pub/a');
    // The list changes while the detail is still loading: keepSelection asks nothing for a detail that is loading.
    hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
    await app.refresh();
    answers[0]!();
    await vi.waitFor(() => expect(answers).toHaveLength(2));
    answers[1]!();
    await vi.waitFor(() => expect(app.detail.state === 'ok' && app.detail.doc.body).toBe('read at e2'));
    // A list older than the answer (the read was quicker than the scan) costs one read more at most, never a loop.
    hub.doc = snapshot([task('pub/a', { etag: 'e3' })], 'rev:3');
    app.select(null);
    app.select('pub/a');
    hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
    answers[2]!();
    await vi.waitFor(() => expect(answers).toHaveLength(4));
    answers[3]!();
    await new Promise((r) => setTimeout(r, 20));
    expect(answers).toHaveLength(4);
    app.stop();
  });

  it('is not a failure when a read was dropped', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a'), task('pub/b')], 'rev:1');
    hub.task = async (_id: string, signal?: AbortSignal) => {
      await new Promise((r) => setTimeout(r, 20));
      if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
      return { task: hub.doc.tasks[0], body: '', steps: [] } as never;
    };
    await app.start(null);
    app.select('pub/a');
    app.select('pub/b');
    app.select(null);
    await new Promise((r) => setTimeout(r, 60));
    expect(app.detail.state).toBe('none');
    app.stop();
  });
});

describe('App, the view', () => {
  it('opens on the view it was left on', async () => {
    const prefs = new Map<string, string>();
    const first = make({ token: 't', prefs });
    expect(first.app.view).toBe('today');
    first.app.setView('list');
    expect(prefs.get('tasks-desktop.view')).toBe('list');
    const second = make({ token: 't', prefs });
    expect(second.app.view).toBe('list');
    // Anything else in the store is not a view.
    prefs.set('tasks-desktop.view', '<img src=x>');
    expect(make({ token: 't', prefs }).app.view).toBe('today');
  });
});

describe('App, the export', () => {
  it('separates the columns by the locale of the system, not by the language shown', () => {
    const { app } = make(); // the browser prefers German
    app.setLang('en');
    expect(app.exportTasks('csv').text.split('\r\n')[0]).toContain('id;title;');
  });

  /** Noon of 2026-10-24 in UTC: the same day in every time zone from UTC-11 to UTC+11. */
  const NOON = Date.UTC(2026, 9, 24, 12);

  async function started(tasks: TaskEntry[], areas: HubArea[] = [{ name: 'pub', data_class: 'public' }], doc?: Partial<Snapshot>) {
    const made = make({ token: 't', now: NOON });
    made.hub.doc = { ...snapshot(tasks), ...doc };
    made.hub.areaList = areas;
    await made.app.start(null);
    // The classes of the areas come a moment after the list; until then nothing may leave (a test below shows it).
    await new Promise((r) => setTimeout(r, 10));
    return made;
  }

  it('lets nothing leave while the classes of the areas are not known yet, and says that, not that they are private', async () => {
    const { app, hub, copied } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a')]);
    await app.start(null);
    app.setView('list');
    await app.exportView('csv', 'copy');
    expect(copied).toHaveLength(0);
    expect(app.toast).toMatchObject({ kind: 'error', text: translate('de', 'export.classes_unknown') });
    app.stop();
  });

  it('says the same when the hub could not tell the classes', async () => {
    const { app, hub, copied } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a')]);
    hub.areas = async () => {
      throw new ApiError(502, 'engine_failed', 'no classes');
    };
    await app.start(null);
    await new Promise((r) => setTimeout(r, 10));
    app.setView('list');
    await app.exportView('csv', 'copy');
    expect(copied).toHaveLength(0);
    expect(app.toast?.text).toBe(translate('de', 'export.classes_unknown'));
    app.stop();
  });

  it('saves what the list shows as a file named by the view and the day, and says how many', async () => {
    const { app, files } = await started([task('pub/a', { title: 'A', status: 'open' }), task('pub/b', { title: 'B', status: 'doing' })]);
    app.setView('list');
    await app.exportView('json', 'save');
    expect(files).toHaveLength(1);
    expect(files[0]!.name).toBe('tasks-list-2026-10-24.json');
    expect(files[0]!.type).toBe('application/json;charset=utf-8');
    expect(JSON.parse(files[0]!.text).tasks.map((x: { id: string }) => x.id)).toEqual(['pub/a', 'pub/b']);
    expect(app.toast?.text).toBe(translate('de', 'export.saved', { n: 2 }));
    app.stop();
  });

  it('takes the board with its columns; the marks count in every view that shows them, and not in the others', async () => {
    const { app, files, copied } = await started([task('pub/a', { status: 'open' }), task('pub/b', { status: 'doing' }), task('pub/c', { status: 'open' })]);
    app.setView('board');
    await app.exportView('csv', 'save');
    const lines = files[0]!.text.trimEnd().split('\r\n');
    expect(files[0]!.name).toBe('tasks-board-2026-10-24.csv');
    expect(lines[0]!.startsWith('group;id;')).toBe(true);
    // The board's columns in order: doing before open.
    expect(lines.slice(1).map((l) => l.split(';').slice(0, 2).join(' '))).toEqual(['doing pub/b', 'open pub/a', 'open pub/c']);
    // One marking for the views that mark: the board takes the marked card alone, as the list does.
    app.toggleMark('pub/c');
    await app.exportView('csv', 'copy');
    expect(app.toast?.text).toBe(translate('de', 'export.copied', { n: 1 }));
    expect(copied.at(-1)).toContain('pub/c');
    expect(copied.at(-1)).not.toContain('pub/b');
    expect(app.marking).toBe(true);
    // A view that marks nothing does not count them.
    app.setView('today');
    expect(app.marking).toBe(false);
    app.setView('list');
    await app.exportView('csv', 'copy');
    expect(app.toast?.text).toBe(translate('de', 'export.copied', { n: 1 }));
    expect(copied.at(-1)).toContain('pub/c');
    expect(copied.at(-1)).not.toContain('pub/a');
    app.stop();
  });

  it('takes the plan chosen with its stages in the page language; a plan of a private area is named neither in the file nor in its tasks', async () => {
    const plans = [{ id: 'priv/secret-plan' }, { id: 'pub/open-plan' }] as unknown as Snapshot['plans'];
    const tasks = [
      task('pub/a', { plan: 'priv/secret-plan', readiness: { stage: 0 } as TaskEntry['readiness'] }),
      task('pub/b', { plan: 'pub/open-plan', readiness: { stage: 1 } as TaskEntry['readiness'] }),
      task('pub/c'),
    ];
    const areas: HubArea[] = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    const { app, files } = await started(tasks, areas, { plans });
    app.setView('plan');
    app.planChoice = 'pub/open-plan';
    await app.exportView('json', 'save');
    expect(files[0]!.name).toBe('tasks-plan-open-plan-2026-10-24.json');
    expect(JSON.parse(files[0]!.text)).toMatchObject({ view: 'plan-open-plan', tasks: [{ id: 'pub/b', group: translate('de', 'plan.stage', { n: 1 }) }] });
    app.planChoice = 'priv/secret-plan';
    await app.exportView('json', 'save');
    expect(files[1]!.name).toBe('tasks-plan-2026-10-24.json');
    expect(files[1]!.text).not.toContain('secret');
    expect(JSON.parse(files[1]!.text).tasks.map((x: { id: string }) => x.id)).toEqual(['pub/a']);
    // The whole vault: the task of the private plan keeps its place, without the id of that plan.
    app.planChoice = '';
    await app.exportView('csv', 'save');
    expect(files[2]!.text).not.toContain('secret');
    expect(files[2]!.text).toContain('pub/open-plan');
    app.stop();
  });

  it('asks before a task of a private or unclassified area leaves, names the areas, and exports what the person said', async () => {
    const { app, files, copied } = await started([task('pub/a'), task('priv/b'), task('loose/c')], [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ]);
    app.setView('list');
    await app.exportView('markdown', 'copy');
    // Nothing left while the question stands.
    expect(copied).toEqual([]);
    expect(app.exportAsk).toMatchObject({
      areas: [
        { name: 'loose', isPrivate: false },
        { name: 'priv', isPrivate: true },
      ],
      some: true,
      noClasses: false,
    });
    await answerExport(app, 'some');
    expect(copied).toHaveLength(1);
    expect(copied[0]).toContain('`pub/a`');
    expect(copied[0]).not.toContain('priv/b');
    expect(copied[0]).not.toContain('loose/c');
    expect(app.toast?.text).toBe(translate('de', 'export.copied_kept', { n: 1, m: 2 }));
    // Asked again the next time: an answer holds for one export.
    await app.exportView('markdown', 'copy');
    expect(copied).toHaveLength(1);
    await answerExport(app, 'all');
    for (const id of ['pub/a', 'priv/b', 'loose/c']) expect(copied[1]).toContain(`\`${id}\``);
    expect(app.toast?.text).toBe(translate('de', 'export.copied', { n: 3 }));
    // Given up: nothing leaves.
    app.setQuery('priv/');
    await app.exportView('csv', 'save');
    expect(app.exportAsk).toMatchObject({ some: false });
    app.takeExportAsk();
    expect(files).toHaveLength(0);
    // The answer frees nothing for the browser's cache.
    expect(app.areaMayLeave('priv')).toBe(false);
    app.stop();
  });

  it('asks the same for a copy of the context menu, and says when no area has a class at all', async () => {
    const { app, copied } = await started([task('a/one'), task('b/two')], [
      { name: 'a', data_class: 'unclassified' },
      { name: 'b', data_class: 'unclassified' },
    ]);
    await app.copyTasks(app.tasks, 'csv');
    expect(copied).toEqual([]);
    expect(app.exportAsk).toMatchObject({ some: false, noClasses: true });
    await answerExport(app, 'all');
    expect(copied[0]).toContain('a/one');
    expect(copied[0]).toContain('b/two');
    app.stop();
  });

  it('lets go only the areas it named: the plan of another private area stays unnamed', async () => {
    const { app, copied } = await started([task('priv/a', { plan: 'other/secret-plan' })], [
      { name: 'priv', data_class: 'private' },
      { name: 'other', data_class: 'private' },
    ]);
    app.setView('list');
    await app.exportView('json', 'copy');
    await answerExport(app, 'all');
    expect(copied[0]).toContain('priv/a');
    expect(copied[0]).not.toContain('secret-plan');
    app.stop();
  });

  it('writes nothing for a view that shows no task, and says so; a failed save is told', async () => {
    const { app, files } = await started([task('pub/a', { title: 'A' })]);
    app.setView('list');
    app.setQuery('nothing matches this');
    await app.exportView('csv', 'save');
    expect(files).toHaveLength(0);
    expect(app.toast).toMatchObject({ kind: 'error', text: translate('de', 'export.empty') });
    app.setQuery('');
    const failing = await started([task('pub/a')]);
    failing.app.setView('list');
    (failing.app as unknown as { env: Env }).env.out.save = () => false;
    await failing.app.exportView('csv', 'save');
    expect(failing.app.toast).toMatchObject({ kind: 'error', text: translate('de', 'export.failed', { n: 1 }) });
    failing.app.stop();
    app.stop();
  });

  it('prints the rows of the view with the view, the day, the count and the filters on top; a private area is neither printed nor named', async () => {
    const { app, printed } = await started([task('pub/a', { title: 'A', status: 'doing', prio: 1 }), task('priv/b', { title: 'B', status: 'open' }), task('pub/c', { title: 'C', status: 'open' })], [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ]);
    app.setView('board');
    app.filter = { ...app.filter, areas: ['pub', 'priv'] };
    app.setQuery('');
    app.printView();
    expect(printed).toHaveLength(0);
    await answerExport(app, 'some');
    expect(printed).toHaveLength(1);
    const sheet = printed[0]!;
    expect(sheet.facts[0]).toBe(`${translate('de', 'nav.board')} · 2026-10-24 · ${translate('de', 'print.count', { n: 2 })}`);
    expect(sheet.facts.join(' ')).toContain('pub');
    expect(sheet.facts.join(' ')).not.toMatch(/\bpriv\b/);
    expect(sheet.facts).toContain(translate('de', 'print.kept', { m: 1 }));
    // The board's columns as sections, named and filled in the page's words (a file keeps the engine's status word).
    expect(sheet.sections.map((s) => [s.heading, s.rows.map((r) => r[0])])).toEqual([
      [translate('de', 'status.doing'), ['pub/a']],
      [translate('de', 'status.open'), ['pub/c']],
    ]);
    expect(app.exportRows().rows[0]!.group).toBe('doing');
    expect(sheet.sections[0]!.rows[0]).toEqual(['pub/a', 'A', translate('de', 'status.doing'), '1', '', '']);
    expect(JSON.stringify(sheet)).not.toContain('priv/b');
    app.stop();
  });

  it('prints no chip of a plan kept in a private area, and the words of a search only when no held-back task has them', async () => {
    const { app, printed } = await started(
      [task('pub/a', { title: 'Alpha', status: 'open', plan: 'priv/secret-plan' }), task('priv/b', { title: 'Hidden alpha', status: 'open' })],
      [
        { name: 'pub', data_class: 'public' },
        { name: 'priv', data_class: 'private' },
      ],
    );
    app.setView('list');
    app.filter = { ...app.filter, fields: { ...app.filter.fields, plan: ['priv/secret-plan'] } };
    app.printView();
    expect(JSON.stringify(printed.at(-1))).not.toContain('secret');
    // "alpha" is in the title of a private task: the words are not printed, only that a search narrows the list.
    app.filter = { ...app.filter, fields: {} };
    app.setQuery('alpha');
    app.printView();
    await answerExport(app, 'some');
    expect(printed.at(-1)!.facts.join(' ')).not.toContain('"alpha"');
    expect(printed.at(-1)!.facts.join(' ')).toContain(translate('de', 'print.search_held'));
    // Words no held-back task has are printed as they are.
    app.setQuery('pub/');
    app.printView();
    expect(printed.at(-1)!.facts.join(' ')).toContain('"pub/"');
    app.stop();
  });

  it('prints nothing for a view that shows no task, and says so; a page that could not be made is told', async () => {
    const { app, printed } = await started([task('pub/a')]);
    app.setView('list');
    app.setQuery('nothing matches this');
    app.printView();
    expect(printed).toHaveLength(0);
    expect(app.toast).toMatchObject({ kind: 'error', text: translate('de', 'export.empty') });
    app.setQuery('');
    (app as unknown as { env: Env }).env.out.print = () => false;
    app.printView();
    expect(app.toast).toMatchObject({ kind: 'error', text: translate('de', 'print.failed') });
    app.stop();
  });

  it('offers every format and both ways in the palette', () => {
    const { app } = make();
    app.setView('list');
    const keys = paletteActions(app).map((a) => a.key);
    for (const format of ['csv', 'json', 'markdown']) {
      expect(keys).toContain(`export.save.${format}`);
      expect(keys).toContain(`export.copy.${format}`);
    }
    expect(keys).toContain('export.print');
  });
});

describe('App, the text of the tasks', () => {
  // The pause of the search (250 ms after the last key, 1500 ms between two asks while the hub reads the texts) is
  // counted on a false clock, from the first key on: the cases wait for no clock of the machine. Slept for, the pause
  // had 100 to 150 ms to spare, and under load the sleep could end before the timer of the page ran.
  /** Start the app on the real clock (its first read), then make setTimeout false. */
  async function started() {
    const m = make({ token: 't' });
    await m.app.start(null);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    return m;
  }

  it('filters at once and searches the text a moment later, once', async () => {
    const { app, hub } = await started();
    app.setQuery('n');
    await vi.advanceTimersByTimeAsync(200);
    app.setQuery('ne');
    await vi.advanceTimersByTimeAsync(200);
    app.setQuery('nee');
    expect(app.filter.query).toBe('nee');
    // Not yet: the person is still typing (a key starts the pause again), 249 ms after the last key.
    await vi.advanceTimersByTimeAsync(249);
    expect(hub.searches).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(hub.searches).toEqual(['nee']);
    expect(app.textSearch?.result.hits[0]?.id).toBe('pub/a');
    // Cleared: the result goes with it.
    app.setQuery('');
    expect(app.textSearch).toBeNull();
    app.stop();
  });

  it('does not search the text for one letter', async () => {
    const { app, hub } = await started();
    app.setQuery('a');
    await vi.advanceTimersByTimeAsync(5000);
    expect(hub.searches).toEqual([]);
    app.stop();
  });

  it('asks again while the hub is still reading the texts', async () => {
    const { app, hub } = await started();
    hub.searchStatus = 'building';
    app.setQuery('needle');
    await vi.advanceTimersByTimeAsync(250);
    expect(app.textSearch?.result.status).toBe('building');
    hub.searchStatus = 'ready';
    // The next ask 1500 ms after the answer, not before.
    await vi.advanceTimersByTimeAsync(1499);
    expect(hub.searches.length).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(app.textSearch?.result.status).toBe('ready');
    expect(hub.searches.length).toBe(2);
    app.stop();
  });
});

describe('writing', () => {
  async function ready(tasks: ReturnType<typeof task>[] = [], opts: { capabilities?: string[] } = {}) {
    const m = make({ token: 't' });
    if (opts.capabilities) m.hub.capabilities = opts.capabilities;
    if (tasks.length > 0) m.hub.doc = snapshot(tasks);
    await m.app.start(null);
    expect(m.app.phase).toBe('ready');
    m.app.stop();
    return m;
  }

  describe('a task dropped on an area', () => {
    const dry = (conflicts: { message: string }[] = []) =>
      ({
        kind: 'tasks.result',
        ok: true,
        dry_run: true,
        results: [
          {
            n: 1,
            op: 'move_area',
            id: 'pub/a',
            ok: true,
            outcome: 'would_move',
            move: { from: 'pub/a', new_id: 'other/a', references: [{}, {}], conflicts },
          },
        ],
      }) as unknown as Result;
    const withMove = ['move_area', 'ops'];

    it('asks the engine first, writes nothing, and moves only when the person confirms', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })], { capabilities: withMove });
      hub.next_ops = dry();
      await app.askDropMove('pub/a', 'other');
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.dry_run).toBe(true);
      expect(app.dropMove?.answer?.kind).toBe('ok');
      await app.confirmDropMove();
      expect(hub.sent).toHaveLength(2);
      expect(hub.sent[1]?.dry_run).not.toBe(true);
      expect(hub.sent[1]?.ops).toEqual([{ op: 'move_area', id: 'pub/a', to_area: 'other', if_match: 'e1' }]);
      expect(app.dropMove).toBeNull();
    });

    it('writes the move under the version that was shown, not under one the list has by now', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })], { capabilities: withMove });
      hub.next_ops = dry();
      await app.askDropMove('pub/a', 'other');
      // The file changes while the dialog is open and the list is read again.
      hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
      await app.refresh();
      expect(app.tasks[0]?.etag).toBe('e2');
      await app.confirmDropMove();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'move_area', id: 'pub/a', to_area: 'other', if_match: 'e1' }]);
    });

    it('writes nothing when the person gives up, when the area is the one the task is in, or when the engine names a conflict', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })], { capabilities: withMove });
      hub.next_ops = dry();
      await app.askDropMove('pub/a', 'other');
      app.cancelDropMove();
      expect(app.dropMove).toBeNull();
      await app.askDropMove('pub/a', 'pub');
      expect(app.dropMove).toBeNull();
      hub.next_ops = dry([{ message: 'other/a is taken' }]);
      await app.askDropMove('pub/a', 'other');
      await app.confirmDropMove();
      expect(app.dropMove?.answer?.kind).toBe('ok');
      expect(hub.sent.filter((r) => r.dry_run !== true)).toEqual([]);
    });

    it('takes the marked tasks along when one of them is dropped, asks once for all and moves them in one request', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' }), task('pub/c', { etag: 'e3' })], {
        capabilities: withMove,
      });
      app.toggleMark('pub/a');
      app.toggleMark('pub/b');
      const would = (n: number, id: string) => ({
        n,
        op: 'move_area',
        id,
        ok: true,
        outcome: 'would_move',
        move: { from: id, new_id: id.replace('pub/', 'other/'), references: [], conflicts: [] },
      });
      hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: true, results: [would(1, 'pub/a'), would(2, 'pub/b')] } as unknown as Result;
      // The third task is not marked, but the one dropped is: the two marked go, the unmarked stays.
      await app.askDropMove('pub/a', 'other');
      expect(app.dropMove?.count).toBe(2);
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.dry_run).toBe(true);
      expect(hub.sent[0]?.ops.map((o) => (o.op === 'move_area' ? o.id : ''))).toEqual(['pub/a', 'pub/b']);
      expect(app.dropMove?.checks?.map((c) => c.newId)).toEqual(['other/a', 'other/b']);
      const moved = (n: number, id: string) => ({
        n,
        op: 'move_area',
        id,
        ok: true,
        outcome: 'moved',
        new_id: id.replace('pub/', 'other/'),
        changed_ids: [id],
        inverse: { op: 'move_area', id: id.replace('pub/', 'other/'), to_area: 'pub' },
      });
      hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [moved(1, 'pub/a'), moved(2, 'pub/b')] } as unknown as Result;
      await app.confirmDropMove();
      expect(hub.sent).toHaveLength(2);
      expect(hub.sent[1]?.dry_run).not.toBe(true);
      expect(hub.sent[1]?.ops).toHaveLength(2);
      expect(app.dropMove).toBeNull();
    });

    it('moves only the dropped task when it is not one of the marked ones', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' }), task('pub/c', { etag: 'e3' })], {
        capabilities: withMove,
      });
      app.toggleMark('pub/a');
      app.toggleMark('pub/b');
      hub.next_ops = dry();
      await app.askDropMove('pub/c', 'other');
      expect(app.dropMove?.count).toBe(1);
      expect(hub.sent[0]?.ops).toHaveLength(1);
    });

    it('lets the person choose the area without a drag, and asks the same question after it', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })], { capabilities: withMove });
      app.chooseDropMove('pub/a');
      expect(app.dropChoose).toBe('pub/a');
      expect(hub.sent).toEqual([]);
      hub.next_ops = dry();
      await app.askDropMove('pub/a', 'other');
      expect(app.dropChoose).toBeNull();
      expect(app.dropMove?.answer?.kind).toBe('ok');
      app.cancelDropMove();
      app.chooseDropMove('pub/a');
      app.cancelDropChoose();
      expect(app.dropChoose).toBeNull();
    });

    it('offers no choice of an area without the move in the engine, nor for a task that is not there', async () => {
      const { app } = await ready([task('pub/a', { etag: 'e1' })], { capabilities: ['ops'] });
      app.chooseDropMove('pub/a');
      expect(app.dropChoose).toBeNull();
      const other = await ready([task('pub/a', { etag: 'e1' })], { capabilities: withMove });
      other.app.chooseDropMove('pub/ghost');
      expect(other.app.dropChoose).toBeNull();
    });

    it('does not ask at all without the move in the engine', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })], { capabilities: ['ops'] });
      await app.askDropMove('pub/a', 'other');
      expect(app.dropMove).toBeNull();
      expect(hub.sent).toEqual([]);
    });
  });

  it('sets a key with the version of the file that was shown, and offers the way back', async () => {
    const { app, hub } = await ready();
    const reads = hub.snapshotCalls.length;
    await app.setField('pub/a', 'status', 'doing');
    expect(hub.sent).toHaveLength(1);
    expect(hub.sent[0]?.ops).toEqual([
      { op: 'set', id: 'pub/a', patch: { status: 'doing' }, if_match: 'e1' },
    ]);
    expect(hub.sent[0]?.client_op_id).toMatch(/^ui-/);
    expect(app.toast?.kind).toBe('ok');
    expect(app.toast?.undo).toEqual([
      { op: 'set', id: 'pub/a', patch: { status: 'open' }, if_match: 'e2' },
    ]);
    // The list is read again after a write, whatever the answer says.
    expect(hub.snapshotCalls.length).toBeGreaterThan(reads);
    expect(app.saving).toBe(false);
  });

  it('sends a list for tags and a number for the value, and clears a field with null', async () => {
    const { app, hub } = await ready();
    await app.setField('pub/a', 'tags', ['ui', 'docs']);
    await app.setField('pub/a', 'value', 4);
    await app.setField('pub/a', 'effort', null);
    expect(hub.sent.map((s) => s.ops[0])).toMatchObject([
      { op: 'set', id: 'pub/a', patch: { tags: ['ui', 'docs'] } },
      { op: 'set', id: 'pub/a', patch: { value: 4 } },
      { op: 'set', id: 'pub/a', patch: { effort: null } },
    ]);
  });

  it('changes every marked task in ONE request, each with its own version, and takes the marks away', async () => {
    const { app, hub } = await ready([
      task('pub/a', { etag: 'e1' }),
      task('pub/b', { etag: 'e2' }),
      task('pub/c', { etag: 'e3' }),
    ]);
    const ids = ['pub/c', 'pub/a'];
    for (const id of ids) expect(app.toggleMark(id)).toBe(true);
    expect(app.marks).toEqual(ids);
    await app.bulkSet({ status: 'doing', prio: 1 });
    expect(hub.sent).toHaveLength(1);
    expect(hub.sent[0]?.ops.map((o) => (o.op === 'set' ? o.id : ''))).toEqual(ids);
    expect(
      hub.sent[0]?.ops.every((o) => o.op === 'set' && o.patch.status === 'doing' && o.patch.prio === 1),
    ).toBe(true);
    expect(hub.sent[0]?.ops.map((o) => (o.op === 'set' ? o.if_match : ''))).toEqual(['e3', 'e1']);
    expect(app.marks).toEqual([]);
    expect(app.toast?.kind).toBe('ok');
    // The way back is the inverses in the opposite order, as one batch.
    expect(app.toast?.undo?.map((o) => (o.op === 'set' ? o.id : ''))).toEqual(['pub/a', 'pub/c']);
  });

  describe('the parked tasks by what they wait for', () => {
    const parked = () => [
      task('pub/a', { etag: 'e1', status: 'parked', waits_for: 'mac' }),
      task('pub/b', { etag: 'e2', status: 'parked' }),
      task('other/c', { etag: 'e3', status: 'parked', waits_for: 'mac' }),
      task('pub/d', { etag: 'e4', status: 'open' }),
    ];

    it('brings back every task of a reason in ONE request, each set to open on its own version', async () => {
      const { app, hub } = await ready(parked(), { capabilities: ['ops', 'waits', 'waits_for'] });
      expect(app.parkedFor('mac').map((t) => t.id)).toEqual(['pub/a', 'other/c']);
      await app.releaseWaits('mac');
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'set', id: 'pub/a', patch: { status: 'open' }, if_match: 'e1' },
        { op: 'set', id: 'other/c', patch: { status: 'open' }, if_match: 'e3' },
      ]);
      expect(app.toast?.kind).toBe('ok');
    });

    it('sends nothing for a reason no task of the list waits for', async () => {
      const { app, hub } = await ready(parked(), { capabilities: ['ops', 'waits'] });
      await app.releaseWaits('vendor');
      expect(hub.sent).toHaveLength(0);
    });

    it('opens the list of a reason, and of the parked ones without one', async () => {
      const { app } = await ready(parked(), { capabilities: ['ops', 'waits', 'waits_for'] });
      app.openParkedInList('mac');
      expect(app.view).toBe('list');
      expect(app.shown.map((t) => t.id)).toEqual(['pub/a', 'other/c']);
      app.openParkedInList(null);
      expect(app.shown.map((t) => t.id)).toEqual(['pub/b']);
    });

    it('reads what they wait for once per state of the list, and not from an engine without it', async () => {
      const { app, hub } = await ready(parked(), { capabilities: ['ops', 'waits'] });
      await app.loadWaits();
      await app.loadWaits();
      expect(hub.waitsCalls).toBe(1);
      expect(app.waits?.keys[0]?.key).toBe('mac');
      const old = await ready(parked(), { capabilities: ['ops'] });
      await old.app.loadWaits();
      expect(old.hub.waitsCalls).toBe(0);
      expect(old.app.waits).toBeNull();
    });
  });

  it('keeps the marks of moved tasks when a read that began before the move answers with the old list', async () => {
    // Red in CI before the fix: an event of the hub had started a read; it answered after the move with the list of
    // before, and the marks that had followed the new ids were pruned as gone.
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    app.markShown();
    const before = hub.doc;
    const after = snapshot([task('other/a', { etag: 'e3' }), task('other/b', { etag: 'e4' })], 'rev:2');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let reads = 0;
    hub.snapshot = (async () => {
      reads += 1;
      if (reads === 1) {
        await gate;
        return { kind: 'fresh' as const, doc: before, etag: 'old' };
      }
      return { kind: 'fresh' as const, doc: after, etag: 'new' };
    }) as typeof hub.snapshot;
    const reading = app.refresh();
    const moved = (n: number, id: string, to: string) => ({
      n,
      op: 'move_area',
      id,
      ok: true,
      outcome: 'moved',
      new_id: to,
      changed_ids: [id, to],
      inverse: { op: 'move_area', id: to, to_area: 'pub' },
    });
    hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [moved(1, 'pub/a', 'other/a'), moved(2, 'pub/b', 'other/b')],
    } as unknown as Result;
    const checks = ['a', 'b'].map((s) => ({ id: `pub/${s}`, newId: `other/${s}`, reasons: [], references: 0, namedBy: [] }));
    const moving = app.bulkMove('other', checks);
    await vi.waitFor(() => expect(hub.sent).toHaveLength(1));
    release();
    expect(await moving).toBe(2);
    await reading;
    // The read that began before the answer showed the list of before: the marks are not taken for it.
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a', 'pub/b']);
    expect(app.marks).toEqual(['other/a', 'other/b']);
    app.keepMarksShown();
    expect(app.marks).toEqual(['other/a', 'other/b']);
    // A read that began after it knows the new ids, and from then on a mark of a task that is gone goes.
    await app.refresh();
    expect(app.tasks.map((t) => t.id)).toEqual(['other/a', 'other/b']);
    expect(app.marks).toEqual(['other/a', 'other/b']);
    hub.snapshot = (async () => ({
      kind: 'fresh' as const,
      doc: snapshot([task('other/a', { etag: 'e3' })], 'rev:3'),
      etag: 'newer',
    })) as typeof hub.snapshot;
    await app.refresh();
    expect(app.marks).toEqual(['other/a']);
  });

  it('tells the text of the engine when a move of the batch fails, also a rollback that is not complete', async () => {
    // Red before the fix: the toast said only "N not (changed meanwhile or refused)"; the paths the engine names in
    // "rollback incomplete" and the reason never reached the person.
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    app.markShown();
    const why = 'the move failed (rollback incomplete: other/b.md)';
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [
        {
          n: 1,
          op: 'move_area',
          id: 'pub/a',
          ok: true,
          outcome: 'moved',
          new_id: 'other/a',
          changed_ids: ['pub/a', 'other/a'],
          inverse: { op: 'move_area', id: 'other/a', to_area: 'pub' },
        },
        {
          n: 2,
          op: 'move_area',
          id: 'pub/b',
          ok: false,
          outcome: 'failed',
          changed_ids: [],
          error: { code: 'lock_stuck', message: why, retryable: false },
        },
      ],
    } as unknown as Result;
    const checks = ['a', 'b'].map((s) => ({ id: `pub/${s}`, newId: `other/${s}`, reasons: [], references: 0, namedBy: [] }));
    expect(await app.bulkMove('other', checks)).toBe(1);
    expect(app.toast).toMatchObject({ kind: 'error' });
    expect(app.toast?.text).toContain('rollback incomplete: other/b.md');
    expect(app.toast?.text).toContain(translate(app.lang, 'bulk.move_partial', { done: 1, failed: 1, why }));
  });

  it('takes the mark of a task a write made vanish once the write is over', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    app.markShown();
    expect(app.marks).toEqual(['pub/a', 'pub/b']);
    // The write finishes pub/a: the list read after it no longer has it.
    hub.snapshot = (async () => ({ kind: 'fresh' as const, doc: snapshot([task('pub/b', { etag: 'e2' })], 'rev:2'), etag: 'n' })) as typeof hub.snapshot;
    await app.setField('pub/a', 'status', 'doing');
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/b']);
    expect(app.marks).toEqual(['pub/b']);
  });

  it('knows the quick wins of the engine from the snapshot', async () => {
    const m = make({ token: 't' });
    const withFigure = snapshot([task('pub/a')]);
    (withFigure as unknown as { estimate: { quick_wins: string[] } }).estimate = { quick_wins: ['pub/a'] };
    m.hub.doc = withFigure;
    await m.app.start(null);
    expect(m.app.quickWinSet?.has('pub/a')).toBe(true);
    m.app.stop();
  });

  it('keeps the marks of tasks a write is moving when a list read in the middle of the write already lacks them', async () => {
    // The bulk move test failed on the Windows runner with one mark left of three: a read that ran while the engine was
    // moving the files returned the list without the old ids, and their marks went before the answer could name the
    // new ones.
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    app.markShown();
    const after = snapshot([task('other/a', { etag: 'e3' }), task('other/b', { etag: 'e4' })], 'rev:2');
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let asked = false;
    hub.ops = (async () => {
      asked = true;
      await gate;
      const moved = (n: number, id: string, to: string) => ({
        n,
        op: 'move_area',
        id,
        ok: true,
        outcome: 'moved',
        new_id: to,
        changed_ids: [id, to],
        inverse: { op: 'move_area', id: to, to_area: 'pub' },
      });
      return {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [moved(1, 'pub/a', 'other/a'), moved(2, 'pub/b', 'other/b')],
      } as unknown as Result;
    }) as typeof hub.ops;
    const checks = ['a', 'b'].map((x) => ({ id: `pub/${x}`, newId: `other/${x}`, reasons: [], references: 0, namedBy: [] }));
    const moving = app.bulkMove('other', checks);
    await vi.waitFor(() => expect(asked).toBe(true));
    // In the middle of the write a read already sees the files in their new places.
    hub.snapshot = (async () => ({ kind: 'fresh' as const, doc: after, etag: 'mid' })) as typeof hub.snapshot;
    await app.refresh();
    expect(app.tasks.map((t) => t.id)).toEqual(['other/a', 'other/b']);
    expect(app.marks).toEqual(['pub/a', 'pub/b']);
    release();
    expect(await moving).toBe(2);
    await app.refresh();
    expect(app.marks).toEqual(['other/a', 'other/b']);
  });

  it('keeps the marks of moved tasks when a read that began AFTER the move still answers with the list of before', async () => {
    // The hub may answer from the state before the move for a moment (CI, the bulk move test, twice): the marks that
    // followed the new ids must not go because of one stale list.
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    app.markShown();
    const before = hub.doc;
    const after = snapshot([task('other/a', { etag: 'e3' }), task('other/b', { etag: 'e4' })], 'rev:2');
    let stale = 0;
    hub.snapshot = (async () => {
      // The first read after the write is stale (the one the write makes itself), the next one knows the move.
      if (hub.sent.length > 0 && stale === 0) {
        stale += 1;
        return { kind: 'fresh' as const, doc: before, etag: 'old' };
      }
      return hub.sent.length > 0
        ? { kind: 'fresh' as const, doc: after, etag: 'new' }
        : { kind: 'fresh' as const, doc: before, etag: 'old' };
    }) as typeof hub.snapshot;
    const moved = (n: number, id: string, to: string) => ({
      n,
      op: 'move_area',
      id,
      ok: true,
      outcome: 'moved',
      new_id: to,
      changed_ids: [id, to],
      inverse: { op: 'move_area', id: to, to_area: 'pub' },
    });
    hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [moved(1, 'pub/a', 'other/a'), moved(2, 'pub/b', 'other/b')],
    } as unknown as Result;
    const checks = ['a', 'b'].map((s) => ({ id: `pub/${s}`, newId: `other/${s}`, reasons: [], references: 0, namedBy: [] }));
    expect(await app.bulkMove('other', checks)).toBe(2);
    // The read that began after the answer brought the list of before: the marks stay on the new ids.
    await vi.waitFor(() => expect(stale).toBe(1));
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a', 'pub/b']);
    expect(app.marks).toEqual(['other/a', 'other/b']);
    // The next one knows the new ids: the marks stand, and a mark of a task that is gone goes from now on.
    await app.refresh();
    expect(app.tasks.map((t) => t.id)).toEqual(['other/a', 'other/b']);
    expect(app.marks).toEqual(['other/a', 'other/b']);
  });

  it('does not keep the marks of moved tasks for ever when the list never knows them', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
    app.markShown();
    hub.snapshot = (async () => ({ kind: 'fresh' as const, doc: snapshot([task('pub/a', { etag: 'e1' })]), etag: 'same' })) as typeof hub.snapshot;
    hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [
        { n: 1, op: 'move_area', id: 'pub/a', ok: true, outcome: 'moved', new_id: 'other/a', changed_ids: ['pub/a'], inverse: { op: 'move_area', id: 'other/a', to_area: 'pub' } },
      ],
    } as unknown as Result;
    await app.bulkMove('other', [{ id: 'pub/a', newId: 'other/a', reasons: [], references: 0, namedBy: [] }]);
    for (let i = 0; i < 4; i++) await app.refresh();
    expect(app.marks).toEqual([]);
  });

  it('takes a batch of moves back and the selection returns to the id of ITS task, not to the first one moved back', async () => {
    // The undo of a batch is the inverses of its moves, in an order they can all be made in; the answer names them by
    // place. The task that was selected is the middle one: looking for "the first move that came back" selects the
    // wrong task.
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' }), task('pub/c', { etag: 'e3' })]);
    app.markShown();
    app.select('pub/b');
    const moved = (n: number, id: string, to: string, back: string) => ({
      n,
      op: 'move_area',
      id,
      ok: true,
      outcome: 'moved',
      new_id: to,
      changed_ids: [id, to],
      inverse: { op: 'move_area', id: to, to_area: back, if_match: `m${n}` },
    });
    const answer = (...results: unknown[]) => ({ kind: 'tasks.result', ok: true, dry_run: false, results }) as unknown as Result;
    const where = { current: ['pub/a', 'pub/b', 'pub/c'] };
    hub.snapshot = (async () => ({
      kind: 'fresh' as const,
      doc: snapshot(where.current.map((id) => task(id, { etag: `${id}-v` })), `rev:${where.current.join()}`),
      etag: where.current.join(),
    })) as typeof hub.snapshot;

    hub.next_ops = answer(moved(1, 'pub/a', 'other/a', 'pub'), moved(2, 'pub/b', 'other/b', 'pub'), moved(3, 'pub/c', 'other/c', 'pub'));
    where.current = ['other/a', 'other/b', 'other/c'];
    const checks = ['a', 'b', 'c'].map((s) => ({ id: `pub/${s}`, newId: `other/${s}`, reasons: [], references: 0, namedBy: [] }));
    expect(await app.bulkMove('other', checks)).toBe(3);
    await vi.waitFor(() => expect(app.selectedId).toBe('other/b'));
    expect(app.toast?.undo?.map((o) => (o.op === 'move_area' ? o.id : ''))).toEqual(['other/a', 'other/b', 'other/c']);

    // The answers come in the order of the inverses: the selected task is the second of them.
    hub.next_ops = answer(moved(1, 'other/a', 'pub/a', 'other'), moved(2, 'other/b', 'pub/b', 'other'), moved(3, 'other/c', 'pub/c', 'other'));
    where.current = ['pub/a', 'pub/b', 'pub/c'];
    await app.undo();
    expect(app.selectedId).toBe('pub/b');
  });

  it('asks for and moves more than MOVE_MAX marked tasks in several requests, and tells it as one', async () => {
    const many = Array.from({ length: MOVE_MAX + 1 }, (_, i) => task(`pub/m${String(i).padStart(3, '0')}`, { etag: `e${i}` }));
    const { app, hub } = await ready(many);
    app.markShown();
    const would = (from: number, n: number) =>
      ({
        kind: 'tasks.result',
        ok: true,
        dry_run: true,
        results: many.slice(from, from + n).map((t, i) => ({
          n: i + 1,
          op: 'move_area',
          id: t.id,
          ok: true,
          outcome: 'would_move',
          move: { from: t.id, new_id: t.id.replace('pub/', 'other/'), references: [], conflicts: [] },
        })),
      }) as unknown as Result;
    hub.ops_queue = [would(0, MOVE_MAX), would(MOVE_MAX, 1)];
    const checks = await app.previewBulkMove('other');
    expect(hub.sent.map((r) => [r.dry_run, r.ops.length])).toEqual([[true, MOVE_MAX], [true, 1]]);
    // Each answer belongs to its own task, also those of the second request.
    expect(checks?.map((c) => c.newId)).toEqual(many.map((t) => t.id.replace('pub/', 'other/')));
    hub.sent = [];
    const made = (from: number, n: number) =>
      ({
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: many.slice(from, from + n).map((t, i) => ({
          n: i + 1,
          op: 'move_area',
          id: t.id,
          ok: true,
          outcome: 'moved',
          new_id: t.id.replace('pub/', 'other/'),
          changed_ids: [t.id],
          inverse: { op: 'move_area', id: t.id.replace('pub/', 'other/'), to_area: 'pub' },
        })),
      }) as unknown as Result;
    hub.ops_queue = [made(0, MOVE_MAX), made(MOVE_MAX, 1)];
    expect(await app.bulkMove('other', checks ?? [])).toBe(MOVE_MAX + 1);
    expect(hub.sent.map((r) => r.ops.length)).toEqual([MOVE_MAX, 1]);
    expect(app.toast?.undo).toHaveLength(MOVE_MAX + 1);
  });

  it('sends the second request of a move, and of its way back, with the versions the first one left', async () => {
    const many = Array.from({ length: MOVE_MAX + 1 }, (_, i) => task(`pub/m${String(i).padStart(3, '0')}`, { etag: `e${i}` }));
    const { app, hub } = await ready(many);
    app.markShown();
    const other = (id: string) => id.replace('pub/', 'other/');
    const checks = many.map((t) => ({ id: t.id, newId: other(t.id), reasons: [], references: 0, namedBy: [] }));
    const first = many[0]?.id ?? '';
    const last = many.at(-1)?.id ?? '';
    // Every move is made; `versions` are the files of other tasks the operation at that place wrote to.
    const answer = (ids: string[], to: (id: string) => string, back: string, versions: Record<number, unknown[]>) =>
      ({
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: ids.map((id, i) => ({
          n: i + 1,
          op: 'move_area',
          id,
          ok: true,
          outcome: 'moved',
          new_id: to(id),
          changed_ids: [id],
          inverse: { op: 'move_area', id: to(id), to_area: back, if_match: `${to(id)}@1` },
          ...(versions[i] ? { versions: versions[i] } : {}),
        })),
      }) as unknown as Result;
    const ids = many.map((t) => t.id);
    // The first request mends a link in the last task, the second one a link in the first task, moved by then.
    hub.ops_queue = [
      answer(ids.slice(0, MOVE_MAX), other, 'pub', { 3: [{ id: last, etag_before: `e${MOVE_MAX}`, etag_after: 'mended' }] }),
      answer(ids.slice(MOVE_MAX), other, 'pub', { 0: [{ id: other(first), etag_before: `${other(first)}@1`, etag_after: 'first-mended' }] }),
    ];
    expect(await app.bulkMove('other', checks)).toBe(MOVE_MAX + 1);
    expect(hub.sent[1]?.ops).toEqual([{ op: 'move_area', id: last, to_area: 'other', if_match: 'mended' }]);
    expect(app.toast?.undo?.[0]).toEqual({ op: 'move_area', id: other(first), to_area: 'pub', if_match: 'first-mended' });

    hub.sent = [];
    const home = (id: string) => id.replace('other/', 'pub/');
    const moved = ids.map(other);
    hub.ops_queue = [
      answer(moved.slice(0, MOVE_MAX), home, 'other', { 0: [{ id: other(last), etag_before: `${other(last)}@1`, etag_after: 'back' }] }),
      answer(moved.slice(MOVE_MAX), home, 'other', {}),
    ];
    await app.undo();
    expect(hub.sent[1]?.ops).toEqual([{ op: 'move_area', id: other(last), to_area: 'pub', if_match: 'back' }]);
  });

  it('writes 250 marked tasks in packets the hub takes, with one message and one way back', async () => {
    const many = Array.from({ length: 250 }, (_, i) => task(`pub/m${String(i).padStart(3, '0')}`, { etag: `e${i}` }));
    const { app, hub } = await ready(many);
    app.markShown();
    expect(app.marks).toHaveLength(250);
    await app.bulkSet({ prio: 1 });
    expect(hub.sent.map((r) => r.ops.length)).toEqual([100, 100, 50]);
    expect(new Set(hub.sent.map((r) => r.client_op_id)).size).toBe(3);
    expect(app.marks).toEqual([]);
    expect(app.toast).toMatchObject({ kind: 'ok', text: translate(app.lang, 'bulk.saved', { n: 250 }) });
    expect(app.toast?.undo).toHaveLength(250);
  });

  it('keeps marked what a later packet could not write, and says how many went through', async () => {
    const many = Array.from({ length: 250 }, (_, i) => task(`pub/m${String(i).padStart(3, '0')}`, { etag: `e${i}` }));
    const { app, hub } = await ready(many);
    app.markShown();
    const first = await hub.ops({ client_op_id: 'x', ops: many.slice(0, 100).map((t) => ({ op: 'set' as const, id: t.id, patch: { prio: 1 } })) });
    hub.sent = [];
    hub.ops_queue = [first, new ApiError(503, 'engine_unavailable', 'no engine')];
    await app.bulkSet({ prio: 1 });
    // The third is not sent after the second failed.
    expect(hub.sent.map((r) => r.ops.length)).toEqual([100, 100]);
    expect(app.marks).toEqual(many.slice(100).map((t) => t.id));
    expect(app.toast).toMatchObject({ kind: 'error', text: translate(app.lang, 'bulk.partial', { done: 100, failed: 150 }) });
    expect(app.toast?.undo).toHaveLength(100);
  });

  // The engine names a failed entry by its position `n` and, for a conflict, in `error.details.id` - not by `id`.
  const engineFailure = (n: number, id?: string) => ({
    n,
    op: 'set',
    ok: false,
    outcome: 'failed',
    changed_ids: [],
    error: { code: 'conflict', message: 'x', retryable: false, ...(id ? { details: { id } } : {}) },
  });
  const okEntry = (n: number, id: string) => ({
    n,
    op: 'set',
    id,
    ok: true,
    outcome: 'changed',
    changed_ids: [],
    inverse: { op: 'set', id, patch: { prio: null }, if_match: 'new' },
  });

  it('keeps the marks of the tasks that failed - found by position - and offers the way back for the rest', async () => {
    const { app, hub } = await ready([
      task('pub/a', { etag: 'e1' }),
      task('pub/b', { etag: 'e2' }),
      task('pub/c', { etag: 'e3' }),
    ]);
    for (const id of ['pub/a', 'pub/b', 'pub/c']) app.toggleMark(id);
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [okEntry(1, 'pub/a'), engineFailure(2), okEntry(3, 'pub/c')],
    } as unknown as Result;
    await app.bulkSet({ prio: 1 });
    expect(app.marks).toEqual(['pub/b']);
    expect(app.toast?.kind).toBe('error');
    expect(app.toast?.text).toMatch(/2\D+1/);
    expect(app.toast?.undo?.map((o) => (o.op === 'set' ? o.id : ''))).toEqual(['pub/c', 'pub/a']);
  });

  it('says what came of a batch at once, without waiting for the list to be read again', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' }), task('pub/c', { etag: 'e3' })]);
    for (const id of ['pub/a', 'pub/b', 'pub/c']) app.toggleMark(id);
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [okEntry(1, 'pub/a'), engineFailure(2), okEntry(3, 'pub/c')],
    } as unknown as Result;
    let release!: () => void;
    hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
    const done = app.bulkSet({ prio: 1 });
    // The answer is known; the re-read is held. The toast and the marks must not depend on it.
    await vi.waitFor(() => expect(app.toast?.text).toMatch(/2\D+1/));
    expect(app.marks).toEqual(['pub/b']);
    expect(app.toast?.undo?.length).toBe(2);
    release();
    await done;
    expect(app.toast?.text).toMatch(/2\D+1/);
  });

  it('says "undone" at once, without waiting for the list to be read again', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
    await app.setField('pub/a', 'status', 'doing');
    expect(app.toast?.undo).toBeDefined();
    let release!: () => void;
    hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
    const done = app.undo();
    await vi.waitFor(() => expect(app.toast?.text).toBe('Rückgängig gemacht.'));
    release();
    await done;
    expect(app.toast?.text).toBe('Rückgängig gemacht.');
  });

  it('finds a failed task by error.details.id when the position does not say', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    for (const id of ['pub/a', 'pub/b']) app.toggleMark(id);
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [okEntry(1, 'pub/a'), engineFailure(9, 'pub/b')],
    } as unknown as Result;
    await app.bulkSet({ prio: 1 });
    expect(app.marks).toEqual(['pub/b']);
  });

  it('takes no mark away when it cannot tell which task failed', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    for (const id of ['pub/a', 'pub/b']) app.toggleMark(id);
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [okEntry(1, 'pub/a'), engineFailure(9)],
    } as unknown as Result;
    await app.bulkSet({ prio: 1 });
    expect(app.marks).toEqual(['pub/a', 'pub/b']);
    expect(app.toast?.kind).toBe('error');
  });

  it('keeps every mark when the hub fails, and a mark made while it saved', async () => {
    const { app, hub } = await ready([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' }), task('pub/c')]);
    app.toggleMark('pub/a');
    app.toggleMark('pub/b');
    hub.next_ops = new ApiError(409, 'conflict', 'x');
    await app.bulkSet({ prio: 1 });
    expect(app.marks).toEqual(['pub/a', 'pub/b']);
    expect(app.toast?.kind).toBe('error');

    // A mark made while the request is under way survives its success.
    const done = app.bulkSet({ prio: 2 });
    app.toggleMark('pub/c');
    await done;
    expect(app.marks).toEqual(['pub/c']);
  });

  it('forgets the marks of a task that is gone, and of one the list does not show', async () => {
    const { app, hub } = await ready([task('pub/a'), task('pub/b')]);
    app.toggleMark('pub/a');
    app.toggleMark('pub/b');
    hub.doc = snapshot([task('pub/a')], 'rev:2');
    await app.refresh();
    expect(app.marks).toEqual(['pub/a']);

    app.filter = { ...app.filter, query: 'no such title anywhere' };
    app.keepMarksShown();
    expect(app.marks).toEqual([]);
  });

  describe('what the engine can do', () => {
    it('does not open the board or the plan wizard on an engine without reorder and plan_new', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['hello'];
      await m.app.start(null);
      m.app.stop();
      m.app.setView('board');
      expect(m.app.view).not.toBe('board');
      m.app.openPlanWizard();
      expect(m.app.planning).toBe(false);
    });

    it('leaves a board that was left open when the engine cannot reorder', async () => {
      const prefs = new Map([['tasks-desktop.view', 'board']]);
      const m = make({ token: 't', prefs });
      m.hub.capabilities = ['hello'];
      expect(m.app.view).toBe('board');
      await m.app.start(null);
      m.app.stop();
      expect(m.app.view).toBe('today');
    });

    it('holds nothing back from an engine that is not there or does not say', async () => {
      const prefs = new Map([['tasks-desktop.view', 'board']]);
      const m = make({ token: 't', prefs });
      m.hub.engineReady = false;
      m.hub.capabilities = [];
      const started = m.app.start(null);
      await vi.waitFor(() => expect(m.app.phase).toBe('unavailable'));
      // No engine tells nothing about what it can do.
      expect(m.app.capabilities).toBeNull();
      expect(m.app.view).toBe('board');
      m.hub.engineReady = true;
      m.hub.capabilities = null;
      await started;
      m.app.stop();
      expect(m.app.can('reorder')).toBe(true);
      expect(m.app.view).toBe('board');
    });

    describe('the links between areas', () => {
      it('shows nothing from the list while the answer of the engine is on its way', async () => {
        const m = make({ token: 't' });
        m.hub.capabilities = ['links'];
        let release: () => void = () => {};
        m.hub.linksHold = new Promise<void>((r) => (release = r));
        await m.app.start(null);
        m.app.stop();
        expect(m.app.linksPending).toBe(true);
        expect(m.app.crossIndex.size).toBe(0);
        release();
        await vi.waitFor(() => expect(m.app.linksNow).not.toBeNull());
        expect(m.app.linksPending).toBe(false);
        expect(m.app.crossAreas('pub/a')).toEqual(['lib', 'pub']);
      });

      it('asks once for a state while the answer is on its way', async () => {
        const m = make({ token: 't' });
        m.hub.capabilities = ['links'];
        let release: () => void = () => {};
        m.hub.linksHold = new Promise<void>((r) => (release = r));
        await m.app.start(null);
        m.app.stop();
        await m.app.refresh();
        await m.app.refresh();
        expect(m.hub.linksCalls).toBe(1);
        release();
        await vi.waitFor(() => expect(m.app.linksNow).not.toBeNull());
        expect(m.hub.linksCalls).toBe(1);
      });

      it('does not keep the links of an older state when the engine cannot answer for the new one', async () => {
        const m = make({ token: 't' });
        m.hub.capabilities = ['links'];
        await m.app.start(null);
        m.app.stop();
        await vi.waitFor(() => expect(m.app.linksNow).not.toBeNull());
        expect(m.app.crossAreas('pub/a')).toEqual(['lib', 'pub']);
        m.hub.linksFail = true;
        m.hub.doc = snapshot([task('pub/a', { etag: 'e2' })], 'rev:2');
        await m.app.refresh();
        await vi.waitFor(() => expect(m.app.linksFailed).toBe(true));
        expect(m.app.linksNow).toBeNull();
        expect(m.app.linksPending).toBe(false);
        // Read from the list now: the old answer would still say that the task touches `lib`.
        expect(m.app.crossAreas('pub/a')).toEqual([]);
      });
    });

    it('offers both where the engine names them', async () => {
      const { app } = await ready();
      app.setView('board');
      expect(app.view).toBe('board');
      app.openPlanWizard();
      expect(app.planning).toBe(true);
    });
  });

  describe('board', () => {
    const open = (id: string, group: string, etag: string) =>
      task(id, { etag, status: 'open', group } as Partial<TaskEntry>);

    it('moves a card inside its group with one reorder that carries the version shown', async () => {
      const { app, hub } = await ready([
        open('pub/a', 'open|1', 'e1'),
        open('pub/b', 'open|1', 'e2'),
        open('pub/c', 'open|2', 'e3'),
      ]);
      await app.stepCard('pub/a', 1);
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'reorder', id: 'pub/a', after: 'pub/b', group: 'open|1', if_match: 'e1' },
      ]);
      await app.dropNear('pub/b', { id: 'pub/a', place: 'before' });
      expect(hub.sent[1]?.ops[0]).toMatchObject({ op: 'reorder', id: 'pub/b', before: 'pub/a' });
    });

    it('does not send a move across a priority border, and says why', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/c', 'open|2', 'e3')]);
      await app.dropNear('pub/a', { id: 'pub/c', place: 'after' });
      expect(hub.sent).toHaveLength(0);
      expect(app.toast?.kind).toBe('error');
      // The edge of a group is told, too.
      app.dismissToast();
      await app.stepCard('pub/a', -1);
      expect(hub.sent).toHaveLength(0);
      expect(app.toast?.kind).toBe('error');
    });

    it('takes a move that numbered its neighbours back with every file, not only the place', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/b', 'open|1', 'e2')]);
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [
          {
            n: 1,
            op: 'reorder',
            id: 'pub/a',
            ok: true,
            outcome: 'changed',
            changed_ids: ['pub/b', 'pub/a'],
            writes: 2,
            inverse: { op: 'reorder', id: 'pub/a', before: 'pub/b', if_match: 'n1' },
            restore: [
              { op: 'set', id: 'pub/b', patch: { order: null }, if_match: 'n2' },
              { op: 'set', id: 'pub/a', patch: { order: '5' }, if_match: 'n1' },
            ],
          },
        ],
      } as unknown as Result;
      await app.stepCard('pub/a', 1);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([
        { op: 'set', id: 'pub/a', patch: { order: '5' }, if_match: 'n1' },
        { op: 'set', id: 'pub/b', patch: { order: null }, if_match: 'n2' },
      ]);
    });

    it('asks before it sets the priority of a card dropped among cards of another one', async () => {
      const staged = (id: string, group: string, etag: string) =>
        task(id, { etag, status: 'open', group, readiness: { state: 'ready', stage: 0, eff_prio: Number(group.split('|')[1]) } } as Partial<TaskEntry>);
      const { app, hub } = await ready([staged('pub/a', 'open|1', 'e1'), staged('pub/c', 'open|2', 'e3')]);
      await app.dropNear('pub/a', { id: 'pub/c', place: 'after' });
      // Nothing is sent before the answer.
      expect(hub.sent).toHaveLength(0);
      expect(app.repriority).toMatchObject({ id: 'pub/a', from: '1', prio: 2 });
      app.cancelRepriority();
      expect(app.repriority).toBeNull();
      expect(hub.sent).toHaveLength(0);
      await app.dropNear('pub/a', { id: 'pub/c', place: 'after' });
      await app.confirmRepriority();
      // One batch: the priority, then the place, and the way back covers both.
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'set', id: 'pub/a', patch: { prio: 2 }, if_match: 'e1' },
        { op: 'reorder', id: 'pub/a', after: 'pub/c', group: 'open|2' },
      ]);
      expect(app.repriority).toBeNull();
    });

    it('carries no priority along when the engine does not promise the number (capability eff_prio)', async () => {
      const staged = (id: string, group: string, etag: string) =>
        task(id, { etag, status: 'open', group, readiness: { state: 'ready', stage: 0, eff_prio: Number(group.split('|')[1]) } } as Partial<TaskEntry>);
      const { app, hub } = await ready([staged('pub/a', 'open|1', 'e1'), staged('pub/c', 'open|2', 'e3')], {
        capabilities: ['reorder', 'plan_new'],
      });
      await app.dropNear('pub/a', { id: 'pub/c', place: 'after' });
      expect(app.repriority).toBeNull();
      expect(hub.sent).toHaveLength(0);
    });

    it('asks for the blocker when a card goes to the blocked column, and sends the status with it', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/b', 'open|1', 'e2')]);
      await app.dropOnColumn('pub/a', 'blocked');
      expect(hub.sent).toHaveLength(0);
      expect(app.blocking).toEqual({ id: 'pub/a' });
      app.cancelBlock();
      expect(app.blocking).toBeNull();
      expect(hub.sent).toHaveLength(0);
      // A name that is no task, and the card itself, are told before anything is sent.
      await app.dropOnColumn('pub/a', 'blocked');
      expect(app.unknownBlockers(['pub/b', 'pub/zzz', 'pub/a'])).toEqual(['pub/zzz', 'pub/a']);
      await app.confirmBlock(['pub/b', 'pub/b']);
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'set', id: 'pub/a', patch: { status: 'blocked', blocked_by: ['pub/b'] }, if_match: 'e1' },
      ]);
      // Without a blocker the status alone goes.
      await app.dropOnColumn('pub/b', 'blocked');
      await app.confirmBlock([]);
      expect(hub.sent[1]?.ops[0]).toMatchObject({ patch: { status: 'blocked' } });
      expect(hub.sent[1]?.ops[0]).not.toHaveProperty('patch.blocked_by');
    });

    it('does not ask again for a card that has a blocker already', async () => {
      const { app, hub } = await ready([
        task('pub/a', { etag: 'e1', status: 'open', group: 'open|1', blocked_by: ['pub/b'] } as Partial<TaskEntry>),
        open('pub/b', 'open|1', 'e2'),
      ]);
      await app.dropOnColumn('pub/a', 'blocked');
      expect(app.blocking).toBeNull();
      expect(hub.sent[0]?.ops[0]).toMatchObject({ patch: { status: 'blocked' } });
    });

    it('opens the preview of finishing when a card is dropped on the done zone', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1')]);
      await app.dropOnDone('pub/a');
      expect(app.finishing?.id).toBe('pub/a');
      expect(hub.sent).toHaveLength(0);
    });

    it('sets the status when a card goes to another column, and nothing when it stays', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1')]);
      await app.dropOnColumn('pub/a', 'open');
      expect(hub.sent).toHaveLength(0);
      await app.dropOnColumn('pub/a', 'doing');
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'set', id: 'pub/a', patch: { status: 'doing' }, if_match: 'e1' },
      ]);
      await app.shiftColumn('pub/a', 1);
      expect(hub.sent[1]?.ops[0]).toMatchObject({ patch: { status: 'parked' } });
      expect(hub.sent).toHaveLength(2);
    });

    it('past the last column, the shift opens the preview of finishing (what the strip does for the mouse)', async () => {
      const parked = task('pub/a', { etag: 'e1', status: 'parked', group: 'parked|1' } as Partial<TaskEntry>);
      const { app, hub } = await ready([parked]);
      await app.shiftColumn('pub/a', 1);
      expect(hub.sent).toHaveLength(0);
      expect(app.finishing?.id).toBe('pub/a');
      // The other way is the neighbouring column, as before.
      app.cancelFinish();
      await app.shiftColumn('pub/a', -1);
      expect(hub.sent[0]?.ops[0]).toMatchObject({ patch: { status: 'open' } });
    });

    it('tells a move that numbered the neighbours: more than one file was written', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/b', 'open|1', 'e2')]);
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [{ n: 1, op: 'reorder', id: 'pub/a', ok: true, outcome: 'changed', writes: 11, changed_ids: ['pub/a'] }],
      } as unknown as Result;
      await app.stepCard('pub/a', 1);
      expect(app.toast?.text).toContain('11');
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [{ n: 1, op: 'reorder', id: 'pub/a', ok: true, outcome: 'changed', writes: 1, changed_ids: ['pub/a'] }],
      } as unknown as Result;
      await app.stepCard('pub/a', 1);
      expect(app.toast?.text).not.toContain('11');
    });

    it('does not move a card the filter hides', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/b', 'open|1', 'e2')]);
      app.filter = { ...app.filter, query: 'no such title anywhere' };
      await app.stepCard('pub/a', 1);
      await app.shiftColumn('pub/a', 1);
      expect(hub.sent).toHaveLength(0);
    });

    it('refuses a move while a write is under way, aloud, and does not keep it for later', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/b', 'open|1', 'e2')]);
      // The answer of the first write hangs until it is released.
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const answer = hub.ops.bind(hub);
      hub.ops = async (request: OpsRequest) => {
        await gate;
        return answer(request);
      };
      const first = app.shiftColumn('pub/a', 1);
      expect(app.saving).toBe(true);
      const moves: [string, () => Promise<void>][] = [
        ['shift', () => app.shiftColumn('pub/b', 1)],
        ['step', () => app.stepCard('pub/b', 1)],
        ['column', () => app.dropOnColumn('pub/b', 'doing')],
        ['near', () => app.dropNear('pub/b', { id: 'pub/a', place: 'before' })],
        ['done', () => app.dropOnDone('pub/b')],
      ];
      for (const [name, move] of moves) {
        app.dismissToast();
        await move();
        expect(app.toast, name).toEqual({ kind: 'error', text: translate(app.lang, 'write.busy') });
      }
      release();
      await first;
      // Only the first write was sent, and no refused move comes after it.
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.ops[0]).toMatchObject({ id: 'pub/a', patch: { status: 'parked' } });
      expect(app.finishing).toBeNull();
      expect(app.toast?.kind).toBe('ok');
      await Promise.resolve();
      expect(hub.sent).toHaveLength(1);
    });

    it('takes a reorder back with the reorder the engine named', async () => {
      const { app, hub } = await ready([open('pub/a', 'open|1', 'e1'), open('pub/b', 'open|1', 'e2')]);
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [
          {
            n: 1,
            op: 'reorder',
            id: 'pub/a',
            ok: true,
            outcome: 'changed',
            changed_ids: ['pub/a'],
            inverse: { op: 'reorder', id: 'pub/a', before: 'pub/b', if_match: 'e1b' },
          },
        ],
      } as unknown as Result;
      await app.stepCard('pub/a', 1);
      expect(app.toast?.undo).toEqual([{ op: 'reorder', id: 'pub/a', before: 'pub/b', if_match: 'e1b' }]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'reorder', id: 'pub/a', before: 'pub/b', if_match: 'e1b' }]);
    });

    it('moves the selection inside a column and across to the next one that has cards', async () => {
      const { app } = await ready([
        task('pub/a', { status: 'doing' } as Partial<TaskEntry>),
        task('pub/b', { status: 'open' } as Partial<TaskEntry>),
        task('pub/c', { status: 'open' } as Partial<TaskEntry>),
        task('pub/d', { status: 'parked' } as Partial<TaskEntry>),
      ]);
      app.select('pub/b');
      app.moveSelectionInColumn(1);
      expect(app.selectedId).toBe('pub/c');
      app.moveSelectionInColumn(1);
      expect(app.selectedId).toBe('pub/c');
      app.moveSelectionAcross(1);
      expect(app.selectedId).toBe('pub/d');
      // the same height in the column on the left: the parked column has one card, d is on its first row
      app.moveSelectionAcross(-1);
      expect(app.selectedId).toBe('pub/b');
      app.select('pub/b');
      // decision and blocked are empty: left of open is doing
      app.moveSelectionAcross(-1);
      expect(app.selectedId).toBe('pub/a');
    });
  });

  describe('plan wizard', () => {
    const form = { ...emptyForm('pub'), title: 'A plan', phases: 'design, build' };

    it('asks the engine for a dry run and shows its name; an empty form asks nothing', async () => {
      const { app, hub } = await ready();
      expect(await app.previewPlan({ ...form, title: '  ' })).toEqual({ kind: 'unknown' });
      expect(hub.sent).toHaveLength(0);
      const answer = await app.previewPlan(form);
      expect(answer).toEqual({ kind: 'ok', id: 'pub/made-plan', renamed: false });
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.dry_run).toBe(true);
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'plan_new', area: 'pub', title: 'A plan', areas: ['pub'], phases: ['design', 'build'] },
      ]);
      // A dry run is neither a write nor a scan: no toast, no busy state.
      expect(app.toast).toBeNull();
      expect(app.saving).toBe(false);
    });

    it('says what the engine refused, and tells a name that was taken', async () => {
      const { app, hub } = await ready();
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: true,
        results: [
          {
            n: 1,
            op: 'plan_new',
            ok: false,
            outcome: 'failed',
            changed_ids: [],
            error: { code: 'invalid_argument', message: 'phases: x is no kebab-case word', retryable: false },
          },
        ],
      } as unknown as Result;
      expect(await app.previewPlan(form)).toEqual({
        kind: 'refused',
        message: 'phases: x is no kebab-case word',
      });
      hub.next_ops = new ApiError(400, 'bad_request', 'the request is not valid');
      expect(await app.previewPlan(form)).toEqual({ kind: 'refused', message: 'the request is not valid' });
      hub.next_ops = new ApiError(502, 'engine_unavailable', 'x');
      expect(await app.previewPlan(form)).toEqual({ kind: 'unknown' });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: true,
        results: [
          { n: 1, op: 'plan_new', id: 'pub/a-plan-2', ok: true, outcome: 'would_create', renamed: true, changed_ids: [] },
        ],
      } as unknown as Result;
      expect(await app.previewPlan(form)).toEqual({ kind: 'ok', id: 'pub/a-plan-2', renamed: true });
    });

    it('makes the plan, chooses it in the plan view and closes the wizard', async () => {
      const { app, hub } = await ready();
      app.setView('list');
      app.openPlanWizard();
      expect(app.planning).toBe(true);
      expect(await app.createPlan(form)).toBe('pub/made-plan');
      expect(hub.sent).toHaveLength(1);
      expect(hub.sent[0]?.dry_run).toBeUndefined();
      expect(hub.sent[0]?.ops[0]).toMatchObject({ op: 'plan_new', title: 'A plan' });
      expect(app.planning).toBe(false);
      expect(app.view).toBe('plan');
      expect(app.planChoice).toBe('pub/made-plan');
      // A plan is not taken back with a rename of the file: no way back is offered.
      expect(app.toast?.undo).toBeUndefined();
    });

    it('asks the id of a target task to make in the same dry run, and makes both in one request', async () => {
      const { app, hub } = await ready();
      const making = { ...form, targetNew: true };
      const answer = await app.previewPlan(making);
      expect(hub.sent[0]?.ops).toEqual([
        { op: 'plan_new', area: 'pub', title: 'A plan', areas: ['pub'], phases: ['design', 'build'] },
        { op: 'new', area: 'pub', title: app.planTargetTitle(making) },
      ]);
      expect(app.planTargetTitle(making)).toContain('A plan');
      expect(answer).toEqual({ kind: 'ok', id: 'pub/made-plan', renamed: false, target: 'pub/created' });
      app.openPlanWizard();
      await app.createPlan(making, answer);
      expect(hub.sent[1]?.dry_run).toBeUndefined();
      expect(hub.sent[1]?.ops).toEqual([
        { op: 'plan_new', area: 'pub', title: 'A plan', areas: ['pub'], phases: ['design', 'build'], target: 'pub/created' },
        { op: 'new', area: 'pub', title: app.planTargetTitle(making), fields: { plan: 'pub/made-plan', phase: 'build' } },
      ]);
      // the task got the id the dry run named: nothing to point the plan at afterwards
      expect(hub.sent).toHaveLength(2);
      expect(app.planChoice).toBe('pub/made-plan');
    });

    it('points the plan at the target task when the engine gave it another id than the dry run', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_new', 'plan_set'] });
      const making = { ...form, targetNew: true, targetTitle: 'Ship it' };
      await app.createPlan(making, { kind: 'ok', id: 'pub/made-plan', renamed: false, target: 'pub/ship-it' });
      expect(hub.sent[0]?.ops[0]).toMatchObject({ op: 'plan_new', target: 'pub/ship-it' });
      expect(hub.sent[1]?.ops).toEqual([{ op: 'plan_set', id: 'pub/made-plan', patch: { target: 'pub/created' } }]);
    });

    it('names the phase the engine refused, with its suggestion', async () => {
      const { app, hub } = await ready();
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: true,
        results: [
          {
            n: 1,
            op: 'plan_new',
            ok: false,
            outcome: 'failed',
            changed_ids: [],
            error: {
              code: 'invalid_argument',
              message: "phase 'einführung': 'ü' is not allowed",
              retryable: false,
              details: { field: 'phase', value: 'einführung', char: 'ü', suggestion: 'einfuehrung' },
            },
          },
        ],
      } as unknown as Result;
      expect(await app.previewPlan({ ...form, phases: 'testen, einführung' })).toEqual({
        kind: 'refused',
        message: "phase 'einführung': 'ü' is not allowed",
        phase: { value: 'einführung', char: 'ü', suggestion: 'einfuehrung' },
      });
    });

    it('leaves the plan without a target when the engine refuses the target task in the write', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_new', 'plan_set'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [
          { n: 1, op: 'plan_new', id: 'pub/made-plan', ok: true, outcome: 'created', changed_ids: ['pub/made-plan'] },
          { n: 2, op: 'new', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'invalid_argument', message: 'x', retryable: false } },
        ],
      } as unknown as Result;
      await app.createPlan({ ...form, targetNew: true }, { kind: 'ok', id: 'pub/made-plan', renamed: false, target: 'pub/t' });
      expect(hub.sent[1]?.ops).toEqual([{ op: 'plan_set', id: 'pub/made-plan', patch: { target: null } }]);
    });

    it('moves the target task to the plan that was made when the engine renamed the plan meanwhile', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_new', 'plan_set'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [
          { n: 1, op: 'plan_new', id: 'pub/a-plan-2', ok: true, outcome: 'created', renamed: true, changed_ids: ['pub/a-plan-2'] },
          { n: 2, op: 'new', id: 'pub/t', ok: true, outcome: 'created', changed_ids: ['pub/t'], etag_after: 'sha256:t' },
        ],
      } as unknown as Result;
      await app.createPlan({ ...form, targetNew: true }, { kind: 'ok', id: 'pub/a-plan', renamed: false, target: 'pub/t' });
      expect(hub.sent[1]?.ops).toEqual([{ op: 'set', id: 'pub/t', patch: { plan: 'pub/a-plan-2' }, if_match: 'sha256:t' }]);
      // the task kept the id the plan names: nothing more to do
      expect(hub.sent).toHaveLength(2);
      expect(app.planChoice).toBe('pub/a-plan-2');
    });

    it('a refused target task refuses the form with its reason', async () => {
      const { app, hub } = await ready();
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: true,
        results: [
          { n: 1, op: 'plan_new', id: 'pub/made-plan', ok: true, outcome: 'would_create', changed_ids: [] },
          { n: 2, op: 'new', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'invalid_argument', message: 'title too long', retryable: false } },
        ],
      } as unknown as Result;
      expect(await app.previewPlan({ ...form, targetNew: true })).toEqual({ kind: 'refused', message: 'title too long' });
    });

    it('makes a project and shows its page in the plan view', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_new', 'project_new'] });
      app.openPlanWizard('project');
      expect(app.planning).toBe(true);
      expect(app.planningKind).toBe('project');
      await app.createPlan({ ...emptyForm('pub', 'project'), title: 'Mobile' });
      expect(hub.sent[0]?.ops[0]).toMatchObject({ op: 'project_new', title: 'Mobile' });
      expect(app.view).toBe('plan');
      expect(app.projectChoice).toBe('pub/made-project');
      expect(app.planChoice).toBe('');
    });

    it('opens no project wizard without the capability, and a plan wizard keeps the project it is opened for', async () => {
      const { app } = await ready();
      app.openPlanWizard('project');
      expect(app.planning).toBe(false);
      app.openPlanWizard('plan', 'ALL/mobile');
      expect(app.planning).toBe(true);
      expect(app.planningProject).toBe('ALL/mobile');
    });

    it('changes a plan file through plan_set and takes it back with its inverse, on the version it left', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_set', 'project_set'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [
          {
            n: 1,
            op: 'plan_set',
            id: 'pub/app',
            ok: true,
            outcome: 'changed',
            changed_ids: ['pub/app'],
            etag_before: 'sha256:a',
            etag_after: 'sha256:b',
            inverse: { op: 'plan_set', id: 'pub/app', patch: { project: null, phase: null }, if_match: 'sha256:b' },
          },
        ],
      } as unknown as Result;
      expect(await app.setPlanFile('plan', 'pub/app', { project: 'ALL/mobile', phase: 'basis' })).toBe(true);
      expect(hub.sent[0]?.ops).toEqual([{ op: 'plan_set', id: 'pub/app', patch: { project: 'ALL/mobile', phase: 'basis' } }]);
      expect(app.toast?.undo).toEqual([
        { op: 'plan_set', id: 'pub/app', patch: { project: null, phase: null }, if_match: 'sha256:b' },
      ]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([
        { op: 'plan_set', id: 'pub/app', patch: { project: null, phase: null }, if_match: 'sha256:b' },
      ]);
    });

    it('changes the head of a path through path_set and takes it back with its inverse, on the version it left', async () => {
      const { app, hub } = await ready([], { capabilities: ['path_set'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [
          {
            n: 1,
            op: 'path_set',
            id: 'pub/lua',
            ok: true,
            outcome: 'changed',
            changed_ids: ['pub/lua'],
            etag_before: 'sha256:a',
            etag_after: 'sha256:b',
            inverse: { op: 'path_set', id: 'pub/lua', patch: { status: 'doing', title: 'Lua' }, if_match: 'sha256:b' },
          },
        ],
      } as unknown as Result;
      await app.write([{ op: 'path_set', id: 'pub/lua', patch: { status: 'parked', title: 'Lua 2' }, if_match: 'sha256:a' }]);
      expect(app.toast?.undo).toEqual([{ op: 'path_set', id: 'pub/lua', patch: { status: 'doing', title: 'Lua' }, if_match: 'sha256:b' }]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'path_set', id: 'pub/lua', patch: { status: 'doing', title: 'Lua' }, if_match: 'sha256:b' }]);
    });

    it('makes a project from the learning template with project_new and template learning', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_new', 'project_new'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [{ n: 1, op: 'project_new', id: 'pub/curriculum', ok: true, outcome: 'created', changed_ids: ['pub/curriculum'] }],
      } as unknown as Result;
      expect(await app.createPlan({ ...emptyForm('pub', 'project'), title: 'Curriculum', learning: true })).toBe('pub/curriculum');
      expect(hub.sent[0]?.ops[0]).toMatchObject({ op: 'project_new', area: 'pub', title: 'Curriculum', template: 'learning' });
    });

    it('takes back a learning point by the inverse of node_set (state, reason and note) and a promote by unpromote', async () => {
      const { app, hub } = await ready();
      const result = (inverse: Record<string, unknown>) =>
        ({
          kind: 'tasks.result',
          ok: true,
          dry_run: false,
          results: [{ n: 1, op: 'set', id: 'lib/lua', ok: true, outcome: 'changed', changed_ids: [], inverse }],
        }) as unknown as Result;
      hub.next_ops = result({ op: 'node_set', id: 'lib/lua', point: 'pil', state: 'seen', reason: 'nur Kap. 1', note: '', if_match: 'e2' });
      await app.write([{ op: 'node_set', id: 'lib/lua', point: 'pil', state: 'learned', if_match: 'e1' }]);
      expect(app.toast?.undo).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'pil', state: 'seen', reason: 'nur Kap. 1', note: '', if_match: 'e2' }]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'pil', state: 'seen', reason: 'nur Kap. 1', note: '', if_match: 'e2' }]);

      hub.next_ops = result({ op: 'unpromote', container: 'lib/lua', point: 'cc', id: 'lib/c-compiler', if_match: 'e3' });
      await app.write([{ op: 'promote', container: 'lib/lua', point: 'cc', if_match: 'e2' }]);
      expect(app.toast?.undo).toEqual([{ op: 'unpromote', container: 'lib/lua', point: 'cc', id: 'lib/c-compiler', if_match: 'e3' }]);
    });

    it('takes back what is done to a checklist by the engine inverse: a delete, a move, a relist, a pin, a rename', async () => {
      const { app, hub } = await ready();
      const result = (op: string, inverse: Record<string, unknown>) =>
        ({
          kind: 'tasks.result',
          ok: true,
          dry_run: false,
          results: [{ n: 1, op, id: '_list-a/x', ok: true, outcome: 'changed', changed_ids: [], inverse }],
        }) as unknown as Result;
      // a deleted entry comes back under its id, with its tags, text, day, state, place and pin
      hub.next_ops = result('entry_delete', {
        op: 'entry_add',
        id: '_list-a/x',
        title: 'Milk',
        tags: ['shop'],
        body: 'two',
        fields: { created: '2026-12-01T08:00:00Z', done: '2026-12-02', rank: 3, favorite: true },
      });
      await app.write([{ op: 'entry_delete', id: '_list-a/x', if_match: 'e1' }]);
      const back = [
        {
          op: 'entry_add',
          id: '_list-a/x',
          title: 'Milk',
          tags: ['shop'],
          body: 'two',
          fields: { created: '2026-12-01T08:00:00Z', done: '2026-12-02', rank: 3, favorite: true },
        },
      ];
      expect(app.toast?.undo).toEqual(back);
      await app.undo();
      expect(hub.sent.at(-1)?.ops).toEqual(back);

      // an open entry without tags, text, rank or pin: only what it had
      hub.next_ops = result('entry_delete', {
        op: 'entry_add',
        id: '_list-a/y',
        title: 'Bread',
        fields: { created: '2026-12-01T08:00:00Z', favorite: false },
      });
      await app.write([{ op: 'entry_delete', id: '_list-a/y', if_match: 'e1' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_add', id: '_list-a/y', title: 'Bread', fields: { created: '2026-12-01T08:00:00Z' } }]);

      // a move goes back to where it stood, on the version it left
      hub.next_ops = result('entry_move', { op: 'entry_move', id: '_list-a/x', after: '_list-a/w', if_match: 'e2' });
      await app.write([{ op: 'entry_move', id: '_list-a/x', before: '_list-a/w', if_match: 'e1' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_move', id: '_list-a/x', after: '_list-a/w', if_match: 'e2' }]);
      hub.next_ops = result('entry_move', { op: 'entry_move', id: '_list-a/x', before: '_list-a/v', if_match: 'e3' });
      await app.write([{ op: 'entry_move', id: '_list-a/x', after: '_list-a/v', if_match: 'e2' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_move', id: '_list-a/x', before: '_list-a/v', if_match: 'e3' }]);
      await app.undo();
      expect(hub.sent.at(-1)?.ops).toEqual([{ op: 'entry_move', id: '_list-a/x', before: '_list-a/v', if_match: 'e3' }]);

      // into another list and back, with the rank it had
      hub.next_ops = result('entry_relist', { op: 'entry_relist', id: '_list-b/x', list: '_list-a', fields: { rank: 2 }, if_match: 'e4' });
      await app.write([{ op: 'entry_relist', id: '_list-a/x', list: '_list-b' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_relist', id: '_list-b/x', list: '_list-a', fields: { rank: 2 }, if_match: 'e4' }]);

      // a pin taken back: the old `favorite` goes with the other fields
      hub.next_ops = result('entry_set', { op: 'entry_set', id: '_list-a/x', title: 'Milk', tags: [], body: '', favorite: false, if_match: 'e5' });
      await app.write([{ op: 'entry_set', id: '_list-a/x', favorite: true, if_match: 'e4' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_set', id: '_list-a/x', title: 'Milk', tags: [], body: '', favorite: false, if_match: 'e5' }]);

      // a nesting taken back: the old `parent` ('' at the top); a deleted child made again under its parent
      hub.next_ops = result('entry_set', { op: 'entry_set', id: '_list-a/x', title: 'Milk', tags: [], body: '', parent: '', if_match: 'e6' });
      await app.write([{ op: 'entry_set', id: '_list-a/x', parent: '_list-a/w', if_match: 'e5' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_set', id: '_list-a/x', title: 'Milk', tags: [], body: '', parent: '', if_match: 'e6' }]);
      hub.next_ops = result('entry_delete', {
        op: 'entry_add',
        id: '_list-a/c',
        title: 'Child',
        fields: { created: '2026-12-01T08:00:00Z', parent: 'w' },
      });
      await app.write([{ op: 'entry_delete', id: '_list-a/c', if_match: 'e1' }]);
      expect(app.toast?.undo).toEqual([
        { op: 'entry_add', id: '_list-a/c', title: 'Child', fields: { created: '2026-12-01T08:00:00Z', parent: 'w' } },
      ]);

      // a point made an entry goes back into the text at its place, and the way back of that makes the entry again
      hub.next_ops = result('entry_from_item', { op: 'entry_to_item', id: '_list-a/p', at: 2, if_match: 'e7' });
      await app.write([{ op: 'entry_from_item', id: '_list-a/w', item: 2, if_match: 'e6' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_to_item', id: '_list-a/p', at: 2, if_match: 'e7' }]);
      hub.next_ops = result('entry_to_item', { op: 'entry_from_item', id: '_list-a/w', item: 2, if_match: 'e8' });
      await app.write([{ op: 'entry_to_item', id: '_list-a/p', if_match: 'e7' }]);
      expect(app.toast?.undo).toEqual([{ op: 'entry_from_item', id: '_list-a/w', item: 2, if_match: 'e8' }]);

      // a list renamed, an empty list deleted
      hub.next_ops = result('checklist_set', { op: 'checklist_set', id: '_list-a', title: 'Old', if_match: 'l2' });
      await app.write([{ op: 'checklist_set', id: '_list-a', title: 'New', if_match: 'l1' }]);
      expect(app.toast?.undo).toEqual([{ op: 'checklist_set', id: '_list-a', title: 'Old', if_match: 'l2' }]);
      hub.next_ops = result('checklist_delete', { op: 'checklist_new', id: '_list-a', title: 'Old', fields: { created: '2026-11-30' } });
      await app.write([{ op: 'checklist_delete', id: '_list-a' }]);
      expect(app.toast?.undo).toEqual([{ op: 'checklist_new', id: '_list-a', title: 'Old', fields: { created: '2026-11-30' } }]);

      // making an entry or a list has no way back (as a new task)
      hub.next_ops = result('entry_add', { op: 'entry_delete', id: '_list-a/z', if_match: 'e9' });
      await app.write([{ op: 'entry_add', list: '_list-a', title: 'New' }]);
      expect(app.toast?.undo).toBeUndefined();
    });

    it('takes back the XP of a point (the XP it had, or none) and a reward granted, by the engine inverse', async () => {
      const { app, hub } = await ready();
      const result = (inverse: Record<string, unknown>) =>
        ({
          kind: 'tasks.result',
          ok: true,
          dry_run: false,
          results: [{ n: 1, op: 'node_set', id: 'lib/lua', ok: true, outcome: 'changed', changed_ids: [], inverse }],
        }) as unknown as Result;
      hub.next_ops = result({ op: 'node_set', id: 'lib/lua', point: 'meta', xp: 20, if_match: 'e2' });
      await app.write([{ op: 'node_set', id: 'lib/lua', point: 'meta', xp: 35, if_match: 'e1' }]);
      expect(app.toast?.undo).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'meta', xp: 20, if_match: 'e2' }]);

      hub.next_ops = result({ op: 'node_set', id: 'lib/lua', point: 'new', xp_clear: true, if_match: 'e3' });
      await app.write([{ op: 'node_set', id: 'lib/lua', point: 'new', xp: 15, if_match: 'e2' }]);
      expect(app.toast?.undo).toEqual([{ op: 'node_set', id: 'lib/lua', point: 'new', xp_clear: true, if_match: 'e3' }]);

      hub.next_ops = result({ op: 'path_reward', id: 'lib/lua', level: '1', given: false, if_match: 'e4' });
      await app.write([{ op: 'path_reward', id: 'lib/lua', level: '1', given: true, if_match: 'e3' }]);
      expect(app.toast?.undo).toEqual([{ op: 'path_reward', id: 'lib/lua', level: '1', given: false, if_match: 'e4' }]);
      await app.undo();
      expect(hub.sent.at(-1)?.ops).toEqual([{ op: 'path_reward', id: 'lib/lua', level: '1', given: false, if_match: 'e4' }]);

      // the levels written as a whole: the levels the path had come back (capability `path_levels`)
      const had = { list: [{ threshold: 20, unit: 'xp' as const, reward: 'Eis', given: true }], done: { reward: 'See' } };
      hub.next_ops = result({ op: 'path_levels', id: 'lib/lua', levels: had, if_match: 'e6' });
      await app.write([{ op: 'path_levels', id: 'lib/lua', levels: { list: [] }, if_match: 'e5' }]);
      expect(app.toast?.undo).toEqual([{ op: 'path_levels', id: 'lib/lua', levels: had, if_match: 'e6' }]);
      await app.undo();
      expect(hub.sent.at(-1)?.ops).toEqual([{ op: 'path_levels', id: 'lib/lua', levels: had, if_match: 'e6' }]);

      // questions added to the self check are taken out again (capability `path_questions`)
      const back = { op: 'path_questions' as const, id: 'lib/lua', remove: ['Warum?'], if_match: 'e8' };
      hub.next_ops = result(back);
      await app.write([{ op: 'path_questions', id: 'lib/lua', add: ['Warum?'], if_match: 'e7' }]);
      expect(app.toast?.undo).toEqual([back]);
      await app.undo();
      expect(hub.sent.at(-1)?.ops).toEqual([back]);
    });

    it('keeps the switch of XP, levels and rewards, and says a level once: never on the first look at a path', async () => {
      const { app, prefs } = await ready();
      expect(app.gamification).toBe(true);
      app.setGamification(false);
      expect(app.gamification).toBe(false);
      expect(prefs.get('tasks-desktop.gamification')).toBe('off');
      expect(app.levelNews('lib/lua', 1)).toBe(false);
      expect(app.levelNews('lib/lua', 1)).toBe(false);
      expect(app.levelNews('lib/lua', 2)).toBe(true);
      expect(app.levelNews('lib/lua', 2)).toBe(false);
      expect(app.levelNews('lib/lua', 1)).toBe(false);
      expect(app.levelNews('lib/rust', 0)).toBe(false);
      expect(app.levelNews('lib/rust', 1)).toBe(true);
      // a broken record is a first look again, never an error
      prefs.set('tasks-desktop.levels-seen', '{oops');
      expect(app.levelNews('lib/lua', 3)).toBe(false);
    });

    it('sends plan_set and project_set on the version the snapshot shows, and says a conflict', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_set', 'project_set'] });
      app.snapshot = {
        ...app.snapshot!,
        plans: [{ id: 'pub/app', title: 'App', areas: [], phase_order: [], valid: true, etag: 'sha256:plan' }],
        projects: [
          {
            id: 'ALL/mobile',
            title: 'Mobile',
            areas: [],
            phase_order: [],
            valid: true,
            etag: 'sha256:proj',
            plans: [],
            rollup: { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 },
          },
        ],
      };
      await app.setPlanFile('plan', 'pub/app', { phase: 'basis' });
      expect(hub.sent[0]?.ops).toEqual([{ op: 'plan_set', id: 'pub/app', patch: { phase: 'basis' }, if_match: 'sha256:plan' }]);
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [
          {
            n: 1,
            op: 'project_set',
            id: 'ALL/mobile',
            ok: false,
            outcome: 'failed',
            changed_ids: [],
            error: { code: 'conflict', message: 'changed meanwhile', retryable: false },
          },
        ],
      } as unknown as Result;
      expect(await app.setPlanFile('project', 'ALL/mobile', { status: 'doing' })).toBe(false);
      expect(hub.sent[1]?.ops).toEqual([
        { op: 'project_set', id: 'ALL/mobile', patch: { status: 'doing' }, if_match: 'sha256:proj' },
      ]);
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toBe(translate(app.lang, 'write.conflict'));
    });

    it('asks the engine before finishing by hand: what holds it open, or that it would close', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_close', 'project_close'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: true,
        results: [
          {
            n: 1,
            op: 'project_close',
            id: 'ALL/mobile',
            ok: false,
            outcome: 'failed',
            changed_ids: [],
            error: { code: 'invalid_argument', message: 'still open', retryable: false, details: { holding: ['ALL/decide', 'a/app'] } },
          },
        ],
      } as unknown as Result;
      expect(await app.previewClose('project', 'ALL/mobile')).toEqual({ kind: 'holding', ids: ['ALL/decide', 'a/app'] });
      expect(hub.sent[0]).toMatchObject({ dry_run: true, ops: [{ op: 'project_close', id: 'ALL/mobile' }] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: true,
        results: [{ n: 1, op: 'plan_close', id: 'a/app', ok: true, outcome: 'would_close', changed_ids: [] }],
      } as unknown as Result;
      expect(await app.previewClose('plan', 'a/app')).toEqual({ kind: 'ok' });
      // A dry run writes nothing and says nothing.
      expect(app.toast).toBeNull();
    });

    it('finishes a plan by hand without a way back, and says the project it finished with it', async () => {
      const { app, hub } = await ready([], { capabilities: ['plan_close'] });
      hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [
          { n: 1, op: 'plan_close', id: 'a/app', ok: true, outcome: 'closed', changed_ids: ['a/app'], plans_closed: ['a/app'], projects_closed: ['ALL/mobile'] },
        ],
      } as unknown as Result;
      expect(await app.closePlanFile('plan', 'a/app')).toBe(true);
      expect(hub.sent[0]?.dry_run).toBeUndefined();
      expect(hub.sent[0]?.ops).toEqual([{ op: 'plan_close', id: 'a/app' }]);
      expect(app.toast?.text).toBe(translate(app.lang, 'project.closed_with', { project: 'ALL/mobile' }));
      expect(app.toast?.undo).toBeUndefined();
    });

    it('names the learning paths a finished plan leaves open, before and after', async () => {
      const { app, hub } = await ready([task('a/x', { etag: 'e1' })], { capabilities: ['plan_close'] });
      const answer = (entry: object, dry_run = false) =>
        ({ kind: 'tasks.result', ok: true, dry_run, results: [{ n: 1, ok: true, changed_ids: [], ...entry }] }) as unknown as Result;
      const closed = { op: 'plan_close', id: 'a/app', outcome: 'closed', plans_closed: ['a/app'], paths_open: ['a/lua', 'a/sql'] };
      hub.next_ops = answer({ ...closed, outcome: 'would_close' }, true);
      expect(await app.previewClose('plan', 'a/app')).toEqual({ kind: 'ok', paths: ['a/lua', 'a/sql'] });
      hub.next_ops = answer(closed);
      await app.closePlanFile('plan', 'a/app');
      expect(app.toast?.text).toBe(translate(app.lang, 'project.closed_paths', { paths: 'a/lua, a/sql' }));
      hub.next_ops = answer({ ...closed, projects_closed: ['ALL/mobile'] });
      await app.closePlanFile('plan', 'a/app');
      expect(app.toast?.text).toBe(translate(app.lang, 'project.closed_with_paths', { project: 'ALL/mobile', paths: 'a/lua, a/sql' }));
      // the last task of the plan finished
      app.finishing = { id: 'a/x', preview: { confirm: 'c' } as never };
      hub.next_ops = answer({ op: 'done', id: 'a/x', plans_closed: ['a/app'], paths_open: ['a/lua'] });
      await app.confirmFinish();
      expect(app.toast?.text).toBe(translate(app.lang, 'project.closed_paths', { paths: 'a/lua' }));
      expect(app.toast?.undo).toBeUndefined();
      app.finishing = { id: 'a/x', preview: { confirm: 'c' } as never };
      hub.next_ops = answer({ op: 'done', id: 'a/x', plans_closed: ['a/app'], projects_closed: ['ALL/mobile'], paths_open: ['a/lua'] });
      await app.confirmFinish();
      expect(app.toast?.text).toBe(translate(app.lang, 'project.closed_with_paths', { project: 'ALL/mobile', paths: 'a/lua' }));
    });

    it('offers no finishing by hand without the capability', async () => {
      const { app, hub } = await ready();
      expect(await app.previewClose('plan', 'a/app')).toEqual({ kind: 'unknown' });
      expect(await app.closePlanFile('project', 'ALL/mobile')).toBe(false);
      expect(hub.sent).toHaveLength(0);
    });

    it('sends no plan_set or project_set without the capability', async () => {
      const { app, hub } = await ready();
      expect(await app.setPlanFile('plan', 'pub/app', { phase: 'x' })).toBe(false);
      expect(await app.setPlanFile('project', 'ALL/mobile', { status: 'doing' })).toBe(false);
      expect(hub.sent).toHaveLength(0);
    });

    it('opens a project and a plan: the plan gives the page way, a project leaves the plan', async () => {
      const { app } = await ready();
      app.openPlan('pub/app');
      app.openProject('ALL/mobile');
      expect([app.view, app.planChoice, app.projectChoice]).toEqual(['plan', '', 'ALL/mobile']);
      app.openPlan('pub/app');
      expect([app.planChoice, app.projectChoice]).toEqual(['pub/app', 'ALL/mobile']);
    });

    it('keeps the wizard open when the engine refuses the plan', async () => {
      const { app, hub } = await ready();
      app.openPlanWizard();
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [
          {
            n: 1,
            op: 'plan_new',
            ok: false,
            outcome: 'failed',
            changed_ids: [],
            error: { code: 'invalid_argument', message: 'gate must be `hard` or absent', retryable: false },
          },
        ],
      } as unknown as Result;
      await app.createPlan(form);
      expect(app.planning).toBe(true);
      expect(app.view).not.toBe('plan');
      expect(app.toast?.kind).toBe('error');
    });
  });

  it('sends the inverse on undo, once', async () => {
    const { app, hub } = await ready();
    await app.setField('pub/a', 'prio', 1);
    await app.undo();
    expect(hub.sent).toHaveLength(2);
    expect(hub.sent[1]?.ops[0]).toMatchObject({ op: 'set', id: 'pub/a', patch: { status: 'open' } });
    // Undoing is not undoable again.
    expect(app.toast?.undo).toBeUndefined();
  });

  it('queues an undo that comes while the write still re-reads the list', async () => {
    const { app, hub } = await ready();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const read = hub.snapshot.bind(hub);
    hub.snapshot = async (etag: string | null) => {
      await held;
      return read(etag);
    };
    const first = app.setField('pub/a', 'prio', 1);
    await vi.waitFor(() => expect(app.toast?.undo).toBeDefined());
    const undone = app.undo();
    expect(hub.sent).toHaveLength(1);
    release();
    await first;
    await undone;
    expect(hub.sent).toHaveLength(2);
    expect(hub.sent[1]?.ops[0]).toMatchObject({ op: 'set', id: 'pub/a', patch: { status: 'open' } });
  });

  it('does not undo the toast of an earlier write while a newer one waits for its answer', async () => {
    const { app, hub } = await ready();
    await app.setField('pub/a', 'prio', 1);
    expect(app.toast?.undo).toBeDefined();
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    const send = hub.ops.bind(hub);
    hub.ops = async (request) => {
      await held;
      return send(request);
    };
    const second = app.setField('pub/a', 'prio', 2);
    await vi.waitFor(() => expect(app.answering).toBe(true));
    await app.undo();
    // Refused and kept: nothing was sent for it, the toast stays.
    expect(hub.sent).toHaveLength(1);
    expect(app.toast?.undo).toBeDefined();
    release();
    await second;
    expect(app.answering).toBe(false);
  });

  it('says so when an undo that was queued cannot be sent any more', async () => {
    const { app, hub } = await ready();
    await app.setField('pub/a', 'prio', 1);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    hub.snapshot = async () => {
      await held;
      throw new ApiError(503, 'engine_unavailable', 'x');
    };
    const second = app.setField('pub/a', 'prio', 2);
    await vi.waitFor(() => expect(hub.sent).toHaveLength(2));
    const undone = app.undo();
    release();
    await second;
    await undone;
    expect(hub.sent).toHaveLength(2);
    expect(app.toast?.kind).toBe('error');
  });

  describe('the memory of the palette', () => {
    it('keeps the id of a task only when the class of its area may be kept in the browser', async () => {
      const entry = (id: string, area: string) => task(id, { area } as Partial<TaskEntry>);
      const m = make({ token: 't' });
      m.hub.areaList = [
        { name: 'pub', data_class: 'public' },
        { name: 'inner', data_class: 'internal' },
        { name: 'secret', data_class: 'private' },
      ];
      m.hub.doc = snapshot([entry('pub/a', 'pub'), entry('inner/b', 'inner'), entry('secret/c', 'secret'), entry('new/d', 'new')]);
      await m.app.start(null);
      m.app.stop();
      // The classes are read after the list; before that nothing is kept (closed, not open).
      await vi.waitFor(() => expect(m.app.hubAreas).toHaveLength(3));
      for (const id of ['pub/a', 'inner/b', 'secret/c', 'new/d']) m.app.chose(`task:${id}`, id);
      m.app.chose('action:go.today');
      // Private and unclassified are not put into the profile; an action has no task to hide.
      expect(Object.keys(m.app.frecency).sort()).toEqual(['action:go.today', 'task:inner/b', 'task:pub/a']);
      expect(JSON.stringify([...m.prefs.values()])).not.toContain('secret/c');
    });
  });

  describe('the conflict center', () => {
    it('shows every conflict until the person chooses one at a time, and remembers the choice', () => {
      const prefs = new Map<string, string>();
      const first = make({ prefs });
      expect(first.app.conflictMode).toBe('list');
      first.app.setConflictMode('single');
      expect(prefs.get('tasks-desktop.conflict-mode')).toBe('single');
      expect(make({ prefs }).app.conflictMode).toBe('single');
      // Anything else in the profile is the default again.
      prefs.set('tasks-desktop.conflict-mode', '<img src=x>');
      expect(make({ prefs }).app.conflictMode).toBe('list');
    });

    const refused = (code: string): Result =>
      ({
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [
          { n: 1, op: 'set', id: 'pub/a', ok: false, outcome: 'failed', changed_ids: [], error: { code, message: 'x', retryable: false } },
        ],
      }) as unknown as Result;

    it('keeps a refused change, with what was wanted, and tries it again on the version that is there', async () => {
      const { app, hub } = await ready();
      hub.next_ops = refused('conflict');
      await app.setField('pub/a', 'status', 'doing');
      expect(app.conflicts).toHaveLength(1);
      expect(app.conflicts[0]).toMatchObject({ id: 'pub/a', code: 'conflict', op: { patch: { status: 'doing' } } });
      const key = app.conflicts[0]?.key as string;
      await app.retryConflict(key);
      // It left the list, and went out with the version the list has now.
      expect(app.conflicts).toHaveLength(0);
      expect(hub.sent).toHaveLength(2);
      expect(hub.sent[1]?.ops[0]).toMatchObject({ op: 'set', id: 'pub/a', patch: { status: 'doing' } });
    });

    it('does not drop an entry when the page is not connected, and tries again for a bulk tag change on the tags it has then', async () => {
      const tagged = (id: string, etag: string, tags: string[]) => task(id, { etag, status: 'open', group: 'open|1', tags } as Partial<TaskEntry>);
      const { app, hub } = await ready([tagged('pub/a', 'e1', ['x', 'y'])]);
      app.toggleMark('pub/a');
      hub.next_ops = refused('conflict');
      await app.bulkSet({}, { add: ['n'], remove: ['y'] });
      expect(app.conflicts).toHaveLength(1);
      expect(app.conflicts[0]?.tags).toEqual({ add: ['n'], remove: ['y'] });
      // Not connected: nothing is sent and the entry stays.
      app.phase = 'offline';
      await app.retryConflict(app.conflicts[0]?.key as string);
      expect(hub.sent).toHaveLength(1);
      expect(app.conflicts).toHaveLength(1);
      // Connected again, and somebody added a tag meanwhile: the retry keeps it.
      app.phase = 'ready';
      hub.doc = snapshot([tagged('pub/a', 'e2', ['x', 'y', 'm'])], 'rev:2');
      await app.refresh();
      await app.retryConflict(app.conflicts[0]?.key as string);
      expect(hub.sent[1]?.ops[0]).toMatchObject({ patch: { tags: ['x', 'm', 'n'] }, if_match: 'e2' });
    });

    it('puts a change that is refused again back as one entry, and lets go of it on request', async () => {
      const { app, hub } = await ready();
      hub.next_ops = refused('conflict');
      await app.setField('pub/a', 'status', 'doing');
      hub.next_ops = refused('conflict');
      await app.retryConflict(app.conflicts[0]?.key as string);
      expect(app.conflicts).toHaveLength(1);
      app.openConflicts();
      expect(app.conflictsOpen).toBe(true);
      app.discardConflict(app.conflicts[0]?.key as string);
      expect(app.conflicts).toHaveLength(0);
      expect(app.conflictsOpen).toBe(false);
    });

    it('does not keep what is refused as wrong, and keeps every change of a request refused as a whole', async () => {
      const { app, hub } = await ready();
      hub.next_ops = refused('invalid_argument');
      await app.setField('pub/a', 'prio', 9);
      expect(app.conflicts).toHaveLength(0);
      hub.next_ops = new ApiError(409, 'conflict', 'x');
      await app.setField('pub/a', 'prio', 1);
      expect(app.conflicts.map((c) => c.id)).toEqual(['pub/a']);
    });

    it('does not offer a try again for a change of the order', async () => {
      const card = (id: string, etag: string) => task(id, { etag, status: 'open', group: 'open|1' } as Partial<TaskEntry>);
      const { app, hub } = await ready([card('pub/a', 'e1'), card('pub/b', 'e2')]);
      hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        results: [{ n: 1, op: 'reorder', id: 'pub/a', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'conflict', message: 'x', retryable: false } }],
      } as unknown as Result;
      await app.stepCard('pub/a', 1);
      expect(app.conflicts).toHaveLength(1);
      await app.retryConflict(app.conflicts[0]?.key as string);
      expect(hub.sent).toHaveLength(1);
      expect(app.conflicts).toHaveLength(1);
    });
  });

  it('says a conflict and keeps nothing it guessed', async () => {
    const { app, hub } = await ready();
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [
        {
          n: 1,
          op: 'set',
          id: 'pub/a',
          ok: false,
          outcome: 'failed',
          changed_ids: [],
          error: { code: 'conflict', message: 'x', retryable: false },
        },
      ],
    } as unknown as Result;
    await app.setField('pub/a', 'status', 'doing');
    expect(app.toast?.kind).toBe('error');
    expect(app.toast?.undo).toBeUndefined();
    expect(app.toast?.text).toMatch(/inzwischen|meanwhile/);
  });

  it('tells a write whose result is not known', async () => {
    const { app, hub } = await ready();
    hub.next_ops = new ApiError(502, 'outcome_unknown', 'x');
    await app.setField('pub/a', 'status', 'doing');
    expect(app.toast?.kind).toBe('error');
    expect(app.toast?.text).toMatch(/nicht bekannt|not known/);
  });

  it('selects the task it created and closes the capture', async () => {
    const { app, hub } = await ready();
    app.openCapture();
    expect(app.capturing).toBe(true);
    await app.createTask('pub', 'A new thing', { prio: 2 });
    expect(hub.sent[0]?.ops[0]).toEqual({ op: 'new', area: 'pub', title: 'A new thing', fields: { prio: 2 } });
    expect(app.capturing).toBe(false);
    expect(app.selectedId).toBe('pub/created');
    expect(app.view).toBe('list');
  });

  it('keeps the capture open with what was typed when Create comes while another write is on its way, and says why', async () => {
    const { app, hub } = await ready();
    // A write on its way (the list is still read after it): its answer is held.
    let release!: () => void;
    hub.holdOps = new Promise<void>((resolve) => (release = resolve));
    const setting = app.setField('pub/a', 'status', 'doing');
    await vi.waitFor(() => expect(app.saving).toBe(true));
    app.openCapture();
    expect(await app.createTask('pub', 'A new thing')).toBeNull();
    // Nothing sent for it, the form is not closed, and the person is told.
    expect(hub.sent.flatMap((r) => r.ops).filter((op) => op.op === 'new')).toEqual([]);
    expect(app.capturing).toBe(true);
    expect(app.toast).toMatchObject({ kind: 'error', text: 'Speichert noch - gleich noch einmal versuchen.' });
    hub.holdOps = null;
    release();
    await setting;
    // Done: the same Create goes through.
    expect(await app.createTask('pub', 'A new thing')).toBe('pub/created');
    expect(app.capturing).toBe(false);
  });

  it('keeps the capture open and names the refused plans at the field when the engine refuses touches', async () => {
    const { app, hub } = await ready();
    app.openCapture();
    hub.next_ops = {
      kind: 'tasks.result',
      results: [
        {
          ok: false,
          error: {
            code: 'invalid_argument',
            message: 'touches: no plan pub/gone',
            details: { problems: [{ code: 'touches-unknown', key: 'touches', message: 'touches: no plan pub/gone' }] },
          },
        },
      ],
    } as unknown as Result;
    expect(await app.createTask('pub', 'A new thing', { touches: ['pub/gone'] })).toBeNull();
    expect(hub.sent[0]?.ops[0]).toMatchObject({ op: 'new', fields: { touches: ['pub/gone'] } });
    expect(app.capturing).toBe(true);
    expect(app.captureTouchesProblem).toBe('touches: no plan pub/gone');
    // Not said a second time in a toast under the dialog's backdrop.
    expect(app.toast).toBeNull();
    // Another refusal is the toast's as before, and closes nothing new; the next try clears the field's words.
    hub.next_ops = {
      kind: 'tasks.result',
      results: [{ ok: false, error: { code: 'invalid_argument', message: 'title is longer than 300 characters' } }],
    } as unknown as Result;
    await app.createTask('pub', 'A new thing');
    expect(app.captureTouchesProblem).toBe('');
    expect(app.toast?.kind).toBe('error');
  });

  it('creates one task per area named, in one write, with the same fields and text', async () => {
    const { app, hub } = await ready();
    app.openCapture();
    await app.createTask(['pub', 'other', 'pub'], 'Twin', { prio: 1, category: ['docs', 'bug'], status: 'doing' }, ' Text ');
    const ops = hub.sent[0]?.ops;
    expect(ops).toEqual([
      { op: 'new', area: 'pub', title: 'Twin', fields: { prio: 1, category: ['docs', 'bug'], status: 'doing' }, body: 'Text' },
      { op: 'new', area: 'other', title: 'Twin', fields: { prio: 1, category: ['docs', 'bug'], status: 'doing' }, body: 'Text' },
    ]);
    expect(app.capturing).toBe(false);
  });

  it('takes away a filter that hides the task it created', async () => {
    const { app, hub } = await ready();
    app.filter = { ...app.filter, statuses: ['doing'] };
    // The list read after the write holds the new task; it has no status, so the filter hides it.
    hub.doc = snapshot([task('pub/a', { status: 'doing' }), task('pub/created')], 'rev:2');
    await app.createTask('pub', 'A new thing');
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a', 'pub/created']);
    expect(app.filter.statuses).toEqual([]);
    expect(app.selectedId).toBe('pub/created');
    expect(app.shown.map((t) => t.id)).toContain('pub/created');
  });

  it('knows the task it created although a read was running when the write was answered', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { status: 'doing' })], 'rev:1');
    await app.start(null);
    app.filter = { ...app.filter, statuses: ['doing'] };
    // The event of the hub came first: a read is under way (it began before the
    // file existed) and holds its answer back.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const original = hub.snapshot.bind(hub);
    let reads = 0;
    hub.snapshot = async (etag: string | null) => {
      reads += 1;
      if (reads > 1) return original(etag);
      const stale = hub.doc;
      await gate;
      return { kind: 'fresh' as const, doc: stale, etag: stale.digest ?? null };
    };
    const reading = app.refresh();
    const creating = app.createTask('pub', 'A new thing');
    await new Promise((r) => setTimeout(r, 5));
    hub.doc = snapshot([task('pub/a', { status: 'doing' }), task('pub/created')], 'rev:2');
    release();
    await Promise.all([reading, creating]);
    // The write returned when the list was current, not before.
    expect(app.tasks.map((t) => t.id)).toEqual(['pub/a', 'pub/created']);
    expect(app.filter.statuses).toEqual([]);
    expect(app.selectedId).toBe('pub/created');
    app.stop();
  });

  it('finishes in two steps: the preview, then the token it gave', async () => {
    const { app, hub } = await ready();
    await app.startFinish('pub/a');
    expect(app.finishing?.id).toBe('pub/a');
    expect(hub.sent).toHaveLength(0);
    await app.confirmFinish();
    expect(hub.sent[0]?.ops).toEqual([{ op: 'done', id: 'pub/a', confirm: 'tok' }]);
    expect(app.finishing).toBeNull();
  });

  it('finishes at once with the token of the preview when the question is off, with Undo; without a token it asks', async () => {
    const { app, hub, prefs } = await ready();
    expect(app.confirmDone).toBe(true);
    app.setConfirmDone(false);
    expect(prefs.get('tasks-desktop.confirm-done')).toBe('off');
    await app.startFinish('pub/a');
    expect(app.finishing).toBeNull();
    expect(hub.sent[0]?.ops).toEqual([{ op: 'done', id: 'pub/a', confirm: 'tok' }]);
    expect(app.toast?.undo).toEqual([{ op: 'reopen', id: 'pub/a' }]);
    // a preview the engine gives no token for is shown: the dialog says why it cannot be finished
    hub.previews.set('pub/a', { confirm: undefined });
    await app.startFinish('pub/a');
    expect(app.finishing?.id).toBe('pub/a');
    expect(hub.sent).toHaveLength(1);
  });

  it('asks all the same when the finish does more than the toast can take back', async () => {
    const { app, hub } = await ready();
    app.setConfirmDone(false);
    for (const more of [
      { closes_plan: 'pub/plan' },
      { closes_project: 'pub/project' },
      { steps_ticked: 2 },
      { ends_routine: true },
      { next_round: { due: '2027-01-05' } },
      { starts_routines: [{ id: 'pub/weekly', after: 'pub/a' }] },
    ]) {
      app.cancelFinish();
      hub.previews.set('pub/a', more as never);
      await app.startFinish('pub/a');
      expect(app.finishing?.id, JSON.stringify(more)).toBe('pub/a');
    }
    expect(hub.sent).toHaveLength(0);
  });

  it('asks every time when the engine cannot name the routines a finish starts (no done_preview_routines)', async () => {
    const { app, hub } = await ready([], { capabilities: ['reorder', 'plan_new', 'eff_prio', 'estimate', 'plan_for', 'check'] });
    app.setConfirmDone(false);
    await app.startFinish('pub/a');
    expect(app.finishing?.id).toBe('pub/a');
    expect(hub.sent).toHaveLength(0);
  });

  it('writes the finish once when Done is pressed twice before the first answer', async () => {
    const { app, hub } = await ready();
    app.setConfirmDone(false);
    // The preview of the second press comes back only after the first finish is written and answered.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const preview = hub.donePreview.bind(hub);
    let calls = 0;
    hub.donePreview = async (id: string) => {
      calls += 1;
      if (calls === 2) await gate;
      return preview(id);
    };
    const first = app.startFinish('pub/a');
    const second = app.startFinish('pub/a');
    await first;
    release();
    await second;
    expect(hub.sent).toHaveLength(1);
  });

  it('says when the routines a finish started are due, and offers no way back that would leave them started', async () => {
    const { app, hub } = await ready();
    app.setLang('en');
    const started = (routines: { id: string; due: string; after: string }[]) =>
      ({
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [{ n: 1, op: 'done', id: 'pub/a', ok: true, outcome: 'done', changed_ids: ['pub/a', ...routines.map((r) => r.id)], routines_started: routines }],
      }) as unknown as Result;
    hub.next_ops = started([{ id: 'pub/r', due: '2027-01-05', after: 'pub/a' }]);
    await app.startFinish('pub/a');
    await app.confirmFinish();
    expect(app.toast).toEqual({ kind: 'ok', text: 'Saved. A routine starts: pub/r, due 2027-01-05.' });
    hub.next_ops = started([
      { id: 'pub/r', due: '2027-01-05', after: 'pub/a' },
      { id: 'pub/s', due: '2027-01-12', after: 'pub/a' },
    ]);
    await app.startFinish('pub/a');
    await app.confirmFinish();
    expect(app.toast).toEqual({ kind: 'ok', text: 'Saved. 2 routines start, the first pub/r, due 2027-01-05.' });
    // Without a routine started the finish can be taken back, as before.
    hub.next_ops = started([]);
    await app.startFinish('pub/a');
    await app.confirmFinish();
    expect(app.toast?.text).toBe('Saved.');
    expect(app.toast?.undo).toEqual([{ op: 'reopen', id: 'pub/a' }]);
  });

  it('says it of a point of a path set done too, whose inverse would not take the routine back', async () => {
    const { app, hub } = await ready();
    app.setLang('en');
    hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [
        {
          n: 1, op: 'node_set', id: 'pub/p', ok: true, outcome: 'changed', changed_ids: ['pub/p', 'pub/r'],
          inverse: { op: 'node_set', id: 'pub/p', point: 'k1', state: 'open' },
          routines_started: [{ id: 'pub/r', due: '2027-02-01', after: 'pub/p#k1' }],
        },
      ],
    } as unknown as Result;
    await app.write([{ op: 'node_set', id: 'pub/p', point: 'k1', state: 'done' } as never]);
    expect(app.toast).toEqual({ kind: 'ok', text: 'Saved. A routine starts: pub/r, due 2027-02-01.' });
  });

  it('does not ask again for a task that is finished already', async () => {
    const { app, hub } = await ready();
    hub.previews.set('pub/a', { already: true });
    await app.startFinish('pub/a');
    expect(app.finishing).toBeNull();
    expect(app.toast?.kind).toBe('ok');
    expect(hub.sent).toHaveLength(0);
  });

  it('counts every ended write, so a control is drawn from the model again', async () => {
    const { app, hub } = await ready();
    expect(app.writes).toBe(0);
    hub.next_ops = new ApiError(409, 'conflict', 'x');
    await app.setField('pub/a', 'status', 'doing');
    expect(app.writes).toBe(1);
    await app.setField('pub/a', 'status', 'doing');
    expect(app.writes).toBe(2);
  });

  it('offers an area that has no open task for a new one', async () => {
    const { app, hub } = make({ token: 't' });
    hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'empty.nvim', data_class: 'internal' },
    ];
    await app.start(null);
    // The classes of the areas are read after the first list is shown.
    for (let i = 0; i < 50 && app.hubAreas.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    app.stop();
    expect(app.areaNames).toEqual(['pub']);
    expect(app.allAreaNames.sort()).toEqual(['empty.nvim', 'pub']);
  });

  it('says that a name is taken', async () => {
    const { app, hub } = await ready();
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [
        { n: 1, op: 'new', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'exists', message: 'x', retryable: false } },
      ],
    } as unknown as Result;
    await app.createTask('pub', 'Same', {});
    expect(app.toast?.kind).toBe('error');
    expect(app.toast?.text).toMatch(/schon|already/);
  });

  it('sets and takes away a reminder through set, in the words the engine reads', async () => {
    const { app, hub } = await ready();
    await app.setField('pub/a', 'remind', '+7d');
    expect(hub.sent[0]?.ops[0]).toMatchObject({ op: 'set', id: 'pub/a', patch: { remind: '+7d' } });
    await app.setField('pub/a', 'remind', null);
    expect(hub.sent[1]?.ops[0]).toMatchObject({ patch: { remind: null } });
  });

  it('finishes with a reminder when one is chosen, and without when not', async () => {
    const { app, hub } = await ready();
    await app.startFinish('pub/a');
    await app.confirmFinish('+14d');
    expect(hub.sent[0]?.ops).toEqual([{ op: 'done', id: 'pub/a', confirm: 'tok', remind: '+14d' }]);
    await app.startFinish('pub/a');
    await app.confirmFinish();
    expect(hub.sent[1]?.ops).toEqual([{ op: 'done', id: 'pub/a', confirm: 'tok' }]);
  });

  it('does nothing before the page is ready', async () => {
    const { app, hub } = make({ token: 't' });
    await app.setField('pub/a', 'status', 'doing');
    expect(hub.sent).toHaveLength(0);
    app.openCapture();
    expect(app.capturing).toBe(false);
  });

  describe('the text of a task: a step and a note', () => {
    const entry = (op: string, extra: Record<string, unknown> = {}) => ({
      n: 1,
      op,
      id: 'pub/a',
      ok: true,
      outcome: 'changed',
      changed_ids: ['pub/a'],
      ...extra,
    });
    const answer = (...entries: unknown[]) =>
      ({ kind: 'tasks.result', ok: entries.every((e) => (e as { ok: boolean }).ok), dry_run: false, results: entries }) as unknown as Result;

    it('ticks a step with the version the steps were read from, and takes it back with the inverse', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      hub.next_ops = answer(
        entry('tick_step', { inverse: { op: 'tick_step', id: 'pub/a', n: 2, done: false, if_match: 'e2' } }),
      );
      await app.tickStep('pub/a', 2, true, 'e1');
      expect(hub.sent[0]?.ops).toEqual([{ op: 'tick_step', id: 'pub/a', n: 2, done: true, if_match: 'e1' }]);
      expect(app.toast?.kind).toBe('ok');
      expect(app.toast?.undo).toEqual([{ op: 'tick_step', id: 'pub/a', n: 2, done: false, if_match: 'e2' }]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'tick_step', id: 'pub/a', n: 2, done: false, if_match: 'e2' }]);
      expect(app.toast?.undo).toBeUndefined();
    });

    it('offers no undo for a tick whose inverse lacks the step number', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      hub.next_ops = answer(entry('tick_step', { inverse: { op: 'tick_step', id: 'pub/a', done: false } }));
      await app.tickStep('pub/a', 1, true);
      expect(app.toast?.undo).toBeUndefined();
      // No version was known: none is sent (the engine then writes on whatever it finds).
      expect(hub.sent[0]?.ops[0]).not.toHaveProperty('if_match');
    });

    it('says a refused tick and keeps no entry of it in the conflict center', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      hub.next_ops = answer({
        n: 1,
        op: 'tick_step',
        id: 'pub/a',
        ok: false,
        outcome: 'failed',
        changed_ids: [],
        error: { code: 'conflict', message: 'x', retryable: false },
      });
      await app.tickStep('pub/a', 1, true, 'e1');
      expect(app.toast?.kind).toBe('error');
      expect(app.conflicts).toEqual([]);
    });

    it('adds a note once, with no way back, and says whether it was written', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      expect(app.canPng).toBe(false);
      app.autostart = false;
      await app.toggleAutostart();
      expect(app.autostart).toBe(true);
      expect(app.toast?.kind).toBe('ok');
      hub.setAutostart = async () => null;
      await app.toggleAutostart();
      expect(app.autostart).toBeNull();
      expect(app.toast?.kind).toBe('error');
      hub.next_ops = answer(entry('add_steps'));
      expect(await app.addSteps('pub/a', ['first step'], 'e1')).toBe(true);
      expect(hub.sent[0]?.ops).toEqual([{ op: 'add_steps', id: 'pub/a', steps: ['first step'], if_match: 'e1' }]);
      hub.sent.length = 0;
      hub.next_ops = answer(entry('append_note'));
      expect(await app.addNote('pub/a', 'a line', 'e1')).toBe(true);
      expect(hub.sent[0]?.ops).toEqual([{ op: 'append_note', id: 'pub/a', text: 'a line', if_match: 'e1' }]);
      expect(app.toast?.undo).toBeUndefined();
      hub.next_ops = answer({
        n: 1,
        op: 'append_note',
        id: 'pub/a',
        ok: false,
        outcome: 'failed',
        changed_ids: [],
        error: { code: 'invalid_argument', message: 'the note is empty', retryable: false },
      });
      expect(await app.addNote('pub/a', '  ', 'e1')).toBe(false);
      expect(app.toast?.text).toContain('the note is empty');
    });

    it('discards a task by parking it, and writes the note only when the status was written', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      app.setLang('en');
      expect(await app.discard('pub/a', '   ', 'e1')).toBe(false);
      expect(hub.sent).toHaveLength(0);
      expect(await app.discard('pub/a', ' not needed any more ', 'e1')).toBe(true);
      expect(hub.sent.map((r) => r.ops)).toEqual([
        [{ op: 'set', id: 'pub/a', patch: { status: 'parked' }, if_match: 'e1' }],
        [{ op: 'append_note', id: 'pub/a', text: 'Discarded: not needed any more' }],
      ]);
      // A conflict on the status: the note is not written at all.
      hub.next_ops = answer({
        n: 1,
        op: 'set',
        id: 'pub/a',
        ok: false,
        outcome: 'failed',
        changed_ids: [],
        error: { code: 'conflict', message: 'x', retryable: false },
      });
      expect(await app.discard('pub/a', 'x', 'e1')).toBe(false);
      expect(hub.sent).toHaveLength(3);
      // A line the engine would refuse is told before the status is written.
      expect(await app.discard('pub/a', 'y'.repeat(1000), 'e1')).toBe(false);
      expect(hub.sent).toHaveLength(3);
      expect(app.toast?.kind).toBe('error');
    });

    it('discards a routine only when the person said it ends the routine', async () => {
      const { app, hub } = await ready([task('pub/r', { etag: 'e1', repeat: '4w' })]);
      app.setLang('en');
      // Without the answer nothing is written: discarding ends every round to come.
      expect(await app.discard('pub/r', 'no longer needed', 'e1')).toBe(false);
      expect(await app.discard('pub/r', 'no longer needed', 'e1', { endRoutine: false })).toBe(false);
      expect(hub.sent).toHaveLength(0);
      expect(await app.discard('pub/r', 'no longer needed', 'e1', { endRoutine: true })).toBe(true);
      expect(hub.sent.map((r) => r.ops)).toEqual([
        [{ op: 'set', id: 'pub/r', patch: { status: 'parked' }, if_match: 'e1' }],
        [{ op: 'append_note', id: 'pub/r', text: 'Discarded: no longer needed' }],
      ]);
    });

    it('moves a task to another area with the version it was read from, follows it and takes it back', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      app.select('pub/a');
      hub.next_ops = answer(entry('move_area', { outcome: 'moved', new_id: 'inner/a', inverse: { op: 'move_area', id: 'inner/a', to_area: 'pub', if_match: 'e2' } }));
      // The list is read again after the write: it holds the task under its new id.
      hub.doc = snapshot([task('inner/a', { etag: 'e2' })]);
      expect(await app.moveArea('pub/a', 'inner', 'e1')).toBe(true);
      expect(hub.sent[0]?.ops).toEqual([{ op: 'move_area', id: 'pub/a', to_area: 'inner', if_match: 'e1' }]);
      expect(app.selectedId).toBe('inner/a');
      expect(app.toast?.undo).toEqual([{ op: 'move_area', id: 'inner/a', to_area: 'pub', if_match: 'e2' }]);
      // Taking it back: the selection returns to the old id.
      hub.doc = snapshot([task('pub/a', { etag: 'e3' })]);
      hub.next_ops = answer(entry('move_area', { id: 'inner/a', outcome: 'moved', new_id: 'pub/a' }));
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'move_area', id: 'inner/a', to_area: 'pub', if_match: 'e2' }]);
      expect(app.selectedId).toBe('pub/a');
      // A refusal is not a move.
      hub.next_ops = answer({ n: 1, op: 'move_area', id: 'pub/a', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'invalid_argument', message: 'taken', retryable: false } });
      expect(await app.moveArea('pub/a', 'inner', 'e1')).toBe(false);
      expect(app.selectedId).toBe('pub/a');
    });

    describe('fields saved with a button', () => {
      async function manual(etag = 'e1') {
        const m = await ready([task('pub/a', { etag, prio: 2, tags: ['x'] })]);
        m.app.setSaveMode('manual');
        m.hub.sent.length = 0;
        return m;
      }

      it('writes each field at once by default, and keeps the choice in the profile', async () => {
        const { app, hub, prefs } = await ready([task('pub/a', { etag: 'e1' })]);
        expect(app.saveMode).toBe('auto');
        await app.editField('pub/a', 'prio', 1);
        expect(hub.sent.map((r) => r.ops)).toEqual([[{ op: 'set', id: 'pub/a', patch: { prio: 1 }, if_match: 'e1' }]]);
        app.setSaveMode('manual');
        expect(prefs.get('tasks-desktop.save-mode')).toBe('manual');
        const again = make({ prefs, token: 't' });
        expect(again.app.saveMode).toBe('manual');
      });

      it('sets the due and the start date, and takes one away with null', async () => {
        const { app, hub } = await ready([task('pub/a', { etag: 'e1', due: '2026-11-01' })]);
        await app.editField('pub/a', 'start', '2026-10-20');
        await app.editField('pub/a', 'due', null);
        expect(hub.sent.map((r) => r.ops[0])).toMatchObject([
          { op: 'set', id: 'pub/a', patch: { start: '2026-10-20' } },
          { op: 'set', id: 'pub/a', patch: { due: null } },
        ]);
      });

      it('holds the changes as a draft and writes them in one request against the version that was shown', async () => {
        const { app, hub } = await manual();
        await app.editField('pub/a', 'prio', 1);
        await app.editField('pub/a', 'effort', 'M');
        await app.editField('pub/a', 'tags', ['x', 'y']);
        expect(hub.sent).toEqual([]);
        expect(app.draftOf('pub/a')).toEqual({ prio: 1, effort: 'M', tags: ['x', 'y'] });
        expect(app.hasDrafts).toBe(true);
        expect(await app.saveDraft('pub/a')).toBe(true);
        expect(hub.sent.map((r) => r.ops)).toEqual([
          [{ op: 'set', id: 'pub/a', patch: { prio: 1, effort: 'M', tags: ['x', 'y'] }, if_match: 'e1' }],
        ]);
        expect(app.draftOf('pub/a')).toEqual({});
        expect(app.hasDrafts).toBe(false);
      });

      it('a value back at what the file has is no change; a key taken away is one', async () => {
        const { app } = await manual();
        await app.editField('pub/a', 'prio', 1);
        await app.editField('pub/a', 'prio', 2);
        await app.editField('pub/a', 'tags', ['x']);
        expect(app.draftOf('pub/a')).toEqual({});
        await app.editField('pub/a', 'tags', null);
        expect(app.draftOf('pub/a')).toEqual({ tags: null });
        app.discardDraft('pub/a');
        expect(app.hasDrafts).toBe(false);
      });

      it('saves against the version the draft was made on: a change made meanwhile is a conflict, not overwritten', async () => {
        const { app, hub } = await manual('e1');
        await app.editField('pub/a', 'prio', 1);
        // another program (or the board of this page) changed the file: the list is read again with e2
        hub.doc = snapshot([task('pub/a', { etag: 'e2', prio: 3, tags: ['x'] })], 'rev:2');
        await app.refresh();
        expect(app.tasks[0]?.etag).toBe('e2');
        // the field still shows the draft over the newer file
        expect(app.draftOf('pub/a')).toEqual({ prio: 1 });
        await app.saveDraft('pub/a');
        expect(hub.sent.at(-1)?.ops).toEqual([{ op: 'set', id: 'pub/a', patch: { prio: 1 }, if_match: 'e1' }]);
      });

      it('a save refused for a conflict goes to the conflict center and the fields show the file again', async () => {
        const { app, hub } = await manual();
        await app.editField('pub/a', 'prio', 1);
        hub.next_ops = answer(
          entry('set', { ok: false, outcome: 'failed', changed_ids: [], error: { code: 'conflict', message: 'changed', retryable: true } }),
        );
        expect(await app.saveDraft('pub/a')).toBe(false);
        expect(app.conflicts).toHaveLength(1);
        expect(app.draftOf('pub/a')).toEqual({});
        // the same for a conflict the hub answers for the whole request
        await app.editField('pub/a', 'prio', 1);
        hub.next_ops = new ApiError(409, 'conflict', 'the file changed');
        expect(await app.saveDraft('pub/a')).toBe(false);
        // the same change of the same task: one entry, the newer refusal
        expect(app.conflicts).toHaveLength(1);
        expect(app.draftOf('pub/a')).toEqual({});
      });

      it('a value the engine does not take keeps the draft to be put right; nothing to save is no request', async () => {
        const { app, hub } = await manual();
        await app.editField('pub/a', 'effort', 'XXL');
        hub.next_ops = answer(
          entry('set', { ok: false, outcome: 'failed', changed_ids: [], error: { code: 'invalid_argument', message: 'effort', retryable: false } }),
        );
        expect(await app.saveDraft('pub/a')).toBe(false);
        expect(app.draftOf('pub/a')).toEqual({ effort: 'XXL' });
        app.discardDraft('pub/a');
        hub.sent.length = 0;
        expect(await app.saveDraft('pub/a')).toBe(false);
        expect(hub.sent).toEqual([]);
      });

      it('a list typed into and emptied again is no change', async () => {
        const { app } = await manual();
        await app.editField('pub/a', 'after', ['pub/b']);
        expect(app.draftOf('pub/a')).toEqual({ after: ['pub/b'] });
        await app.editField('pub/a', 'after', null);
        expect(app.draftOf('pub/a')).toEqual({});
      });

      it('a draft goes with its task to another area, is hidden in auto and not asked about once its task is gone', async () => {
        const { app, hub } = await manual();
        await app.editField('pub/a', 'prio', 1);
        hub.next_ops = answer(entry('move_area', { outcome: 'moved', new_id: 'inner/a' }));
        hub.doc = snapshot([task('inner/a', { etag: 'e5', prio: 2, tags: ['x'] })], 'rev:2');
        expect(await app.moveArea('pub/a', 'inner', 'e1')).toBe(true);
        expect(app.draftOf('pub/a')).toEqual({});
        expect(app.draftOf('inner/a')).toEqual({ prio: 1 });
        expect(await app.saveDraft('inner/a')).toBe(true);
        expect(hub.sent.at(-1)?.ops).toEqual([{ op: 'set', id: 'inner/a', patch: { prio: 1 }, if_match: 'e5' }]);

        await app.editField('inner/a', 'prio', 1);
        app.setSaveMode('auto');
        expect(app.draftOf('inner/a')).toEqual({});
        expect(app.hasDrafts).toBe(false);
        app.setSaveMode('manual');
        expect(app.draftOf('inner/a')).toEqual({ prio: 1 });
        expect(app.hasDrafts).toBe(true);
        hub.doc = snapshot([], 'rev:3');
        await app.refresh();
        expect(app.hasDrafts).toBe(false);
      });
    });

    it('gives the reason of the page when the browser is not why nothing is saved', async () => {
      const m = make({ token: 't', mode: 'web', readOnly: true, readOnlyWords: (lang) => ({ banner: `banner ${lang}`, refused: `refused ${lang}` }) });
      m.hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
      await m.app.start(null);
      m.app.stop();
      await m.app.setField('pub/a', 'prio', 1);
      expect(m.hub.sent).toEqual([]);
      expect(m.app.toast?.text).toBe(`refused ${m.app.lang}`);
      expect(m.app.readOnlyWhy.banner).toBe(`banner ${m.app.lang}`);
    });

    it('a page that shows the vault read only locks its controls and sends no change at all', async () => {
      const m = make({ token: 't', mode: 'web', readOnly: true });
      m.hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
      await m.app.start(null);
      m.app.stop();
      const { app, hub } = m;
      expect(app.locked).toBe(true);
      await app.setField('pub/a', 'prio', 1);
      expect(hub.sent).toEqual([]);
      expect(app.toast?.text).toBe(translate(app.lang, 'write.read_only'));
      app.dismissToast();
      // the capture is not opened: said at once, not after the form was filled in
      app.openCapture();
      expect(app.capturing).toBe(false);
      expect(app.toast?.text).toBe(translate(app.lang, 'write.read_only'));
      // the dry runs are not sent either, and say why
      expect(await app.previewMove('pub/a', 'inner')).toEqual({ kind: 'refused', message: translate(app.lang, 'write.read_only') });
      expect(await app.previewBulkMove('inner', ['pub/a'])).toBeNull();
      expect(await app.previewPlan({ ...emptyForm(), title: 'P', area: 'pub' })).toEqual({ kind: 'unknown' });
      expect(hub.sent).toEqual([]);
      // the ways into a change are refused before a dialog opens, with the reason
      const refusedAgain = (what: string) => {
        expect(app.toast?.text, what).toBe(translate(app.lang, 'write.read_only'));
        app.dismissToast();
      };
      app.dismissToast();
      await app.dropOnColumn('pub/a', 'blocked');
      expect(app.blocking).toBeNull();
      refusedAgain('blocked without a blocker');
      await app.startFinish('pub/a');
      expect(app.finishing).toBeNull();
      refusedAgain('finish');
      app.chooseDropMove('pub/a');
      expect(app.dropChoose).toBeNull();
      refusedAgain('move to an area');
      app.openPlanWizard();
      expect(app.planning).toBe(false);
      refusedAgain('new plan');
      app.openMatrix();
      expect(app.matrix).toBeNull();
      refusedAgain('estimate matrix');
      expect(hub.sent).toEqual([]);
      // a page that writes is not locked when nothing is under way
      const writes = await ready([task('pub/a')]);
      expect(writes.app.locked).toBe(false);
    });

    it('tells a page that shows the vault only why a change was not saved, not a code', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      hub.next_ops = new ApiError(405, 'read_only', 'this page cannot write');
      expect(await app.moveArea('pub/a', 'inner', 'e1')).toBe(false);
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toBe(translate(app.lang, 'write.read_only'));
      expect(app.toast?.text).not.toContain('read_only');
    });

    it('keeps the float of a task open across its move and the undo of it, under the new id', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      app.peek('pub/a');
      hub.next_ops = answer(entry('move_area', { outcome: 'moved', new_id: 'inner/a', inverse: { op: 'move_area', id: 'inner/a', to_area: 'pub', if_match: 'e2' } }));
      hub.doc = snapshot([task('inner/a', { etag: 'e2' })]);
      expect(await app.moveArea('pub/a', 'inner', 'e1')).toBe(true);
      expect([app.selectedId, app.peeking]).toEqual(['inner/a', true]);
      hub.doc = snapshot([task('pub/a', { etag: 'e3' })]);
      hub.next_ops = answer(entry('move_area', { id: 'inner/a', outcome: 'moved', new_id: 'pub/a' }));
      await app.undo();
      expect([app.selectedId, app.peeking]).toEqual(['pub/a', true]);
    });

    it('closes the float of a task that is gone from the list', async () => {
      const { app, hub } = await ready([task('pub/a'), task('pub/b')]);
      app.peek('pub/a');
      hub.doc = snapshot([task('pub/b')], 'rev:9');
      await app.refresh();
      expect([app.selectedId, app.peeking]).toEqual([null, false]);
    });

    it('keeps a window of one task on its task across its move and the undo of it, under the new id', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      app.openRoute('pub/a');
      expect(app.solo).toBe(true);
      hub.next_ops = answer(entry('move_area', { outcome: 'moved', new_id: 'inner/a', inverse: { op: 'move_area', id: 'inner/a', to_area: 'pub', if_match: 'e2' } }));
      // A new revision: the read after the write takes the list (and drops the old id from the selection).
      hub.doc = snapshot([task('inner/a', { etag: 'e2' })], 'rev:2');
      expect(await app.moveArea('pub/a', 'inner', 'e1')).toBe(true);
      expect([app.selectedId, app.solo, app.peeking]).toEqual(['inner/a', true, false]);
      hub.doc = snapshot([task('pub/a', { etag: 'e3' })], 'rev:3');
      hub.next_ops = answer(entry('move_area', { id: 'inner/a', outcome: 'moved', new_id: 'pub/a' }));
      await app.undo();
      expect([app.selectedId, app.solo, app.peeking]).toEqual(['pub/a', true, false]);
    });

    it('makes a window of one task a page of views again when its task is let go of or gone', async () => {
      const { app, hub } = await ready([task('pub/a'), task('pub/b')]);
      // Let go of (Escape): the next task chosen there opens in a float over the view, not alone in place of it.
      app.openRoute('pub/a');
      expect(app.solo).toBe(true);
      app.select(null);
      expect(app.solo).toBe(false);
      app.peek('pub/b');
      expect([app.solo, app.peeking]).toEqual([false, true]);
      app.closePeek();
      // Gone from the list (finished in that window): the same.
      app.openRoute('pub/a');
      expect(app.solo).toBe(true);
      hub.doc = snapshot([task('pub/b')], 'rev:9');
      await app.refresh();
      expect([app.selectedId, app.solo]).toEqual([null, false]);
      app.select('pub/b');
      expect(app.solo).toBe(false);
    });

    it('asks what a move would break as a dry run and writes nothing', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      const move = { new_id: 'inner/a', to_area: 'inner', from: 'x', to: 'y', folder: false, conflicts: [], references: [{ kind: 'blocked_by', id: 'pub/b' }], notes: [] };
      hub.next_ops = answer(entry('move_area', { outcome: 'would_move', move, changed_ids: [] }));
      expect(await app.previewMove('pub/a', 'inner')).toEqual({ kind: 'ok', move });
      expect(hub.sent[0]?.dry_run).toBe(true);
      expect(app.toast).toBeNull();
    });

    it('sets the text with the version it was read from, takes it back with the old text, and says whether it was written', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      hub.next_ops = answer(entry('set_body', { inverse: { op: 'set_body', id: 'pub/a', body: 'The old text.', if_match: 'e2' } }));
      expect(await app.setBody('pub/a', 'The new text.', 'e1')).toBe(true);
      expect(hub.sent[0]?.ops).toEqual([{ op: 'set_body', id: 'pub/a', body: 'The new text.', if_match: 'e1' }]);
      expect(app.toast?.undo).toEqual([{ op: 'set_body', id: 'pub/a', body: 'The old text.', if_match: 'e2' }]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'set_body', id: 'pub/a', body: 'The old text.', if_match: 'e2' }]);

      // No inverse (an old text too long to be sent again): no undo; a conflict: not written.
      hub.next_ops = answer(entry('set_body'));
      expect(await app.setBody('pub/a', 'x', 'e1')).toBe(true);
      expect(app.toast?.undo).toBeUndefined();
      hub.next_ops = answer({
        n: 1,
        op: 'set_body',
        id: 'pub/a',
        ok: false,
        outcome: 'failed',
        changed_ids: [],
        error: { code: 'conflict', message: 'x', retryable: false },
      });
      expect(await app.setBody('pub/a', 'y', 'e1')).toBe(false);
    });

    it('does not claim a note that never left the page', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      hub.next_ops = new ApiError(502, 'outcome_unknown', 'x');
      expect(await app.addNote('pub/a', 'a line')).toBe(false);
    });
  });

  describe('opening a task in Neovim', () => {
    it('asks the hub for the task by its id and says so', async () => {
      const { app, hub } = await ready();
      await app.openInEditor('pub/a');
      expect(hub.vaultCalls).toEqual(['open pub/a']);
      expect(app.toast?.kind).toBe('ok');
    });

    it('tells the reason when the hub cannot', async () => {
      const { app, hub } = await ready();
      hub.vaultError = new ApiError(502, 'open_failed', 'no way to open a window with Neovim is known on this system');
      await app.openInEditor('pub/a');
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toContain('no way to open a window');
    });
  });

  describe('finishing and bringing a task back', () => {
    const doneEntry = (extra: Record<string, unknown> = {}) =>
      ({
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [{ n: 1, op: 'done', id: 'pub/a', ok: true, outcome: 'done', changed_ids: ['pub/a'], ...extra }],
      }) as unknown as Result;

    it('offers to bring the task back after finishing it, and sends reopen on undo', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      await app.startFinish('pub/a');
      hub.next_ops = doneEntry();
      await app.confirmFinish();
      expect(app.toast?.undo).toEqual([{ op: 'reopen', id: 'pub/a' }]);
      await app.undo();
      expect(hub.sent[1]?.ops).toEqual([{ op: 'reopen', id: 'pub/a' }]);
    });

    it('offers no way back when finishing ticked steps or closed a plan: reopen would leave those as they are', async () => {
      const { app, hub } = await ready([task('pub/a', { etag: 'e1' })]);
      await app.startFinish('pub/a');
      hub.next_ops = doneEntry({ steps_ticked: 2 });
      await app.confirmFinish();
      expect(app.toast?.undo).toBeUndefined();
      await app.startFinish('pub/a');
      hub.next_ops = doneEntry({ plans_closed: ['pub/plan'] });
      await app.confirmFinish();
      expect(app.toast?.undo).toBeUndefined();
      // A task of the project itself closes the project without a plan: reopen would leave the project closed.
      await app.startFinish('pub/a');
      hub.next_ops = doneEntry({ projects_closed: ['ALL/mobile'] });
      await app.confirmFinish();
      expect(app.toast?.undo).toBeUndefined();
    });

    it('brings a finished task back from a reminder, with no undo of its own', async () => {
      const { app, hub } = await ready();
      await app.reopen('pub/old');
      expect(hub.sent[0]?.ops).toEqual([{ op: 'reopen', id: 'pub/old' }]);
      expect(app.toast?.undo).toBeUndefined();
    });
  });

  describe('a task made with a text', () => {
    it('sends the text, trimmed, and none when there is none', async () => {
      const { app, hub } = await ready();
      await app.createTask('pub', 'With text', {}, '  First line.\n\nMore.\n ');
      expect(hub.sent[0]?.ops[0]).toEqual({
        op: 'new',
        area: 'pub',
        title: 'With text',
        body: 'First line.\n\nMore.',
      });
      await app.createTask('pub', 'No text', { prio: 1 }, '   \n ');
      expect(hub.sent[1]?.ops[0]).toEqual({ op: 'new', area: 'pub', title: 'No text', fields: { prio: 1 } });
    });
  });

  describe('the numbers of the overview', () => {
    it('opens and closes the tasks behind a number, one at a time', async () => {
      const { app } = await ready();
      expect(app.countOpen).toBeNull();
      app.toggleCount('doing');
      expect(app.countOpen).toBe('doing');
      app.toggleCount('blocked');
      expect(app.countOpen).toBe('blocked');
      app.toggleCount('blocked');
      expect(app.countOpen).toBeNull();
    });

    it('keeps the view of each number, walks the views with the key, and reads the choice back', async () => {
      const { app, prefs } = await ready();
      expect(app.countView('blocked')).toBe('list');
      // The first press opens the number in the view it has; the next goes on.
      app.cycleCountView('blocked');
      expect(app.countOpen).toBe('blocked');
      expect(app.countView('blocked')).toBe('list');
      app.cycleCountView('blocked');
      expect(app.countView('blocked')).toBe('blocker');
      expect(app.countView('ready')).toBe('list');
      app.setCountView('ready', 'area');
      const saved = prefs.get('tasks-desktop.count-views') ?? '';
      expect(JSON.parse(saved)).toEqual({ blocked: 'blocker', ready: 'area' });
      const again = make({ prefs });
      expect(again.app.countView('blocked')).toBe('blocker');
      expect(again.app.countView('ready')).toBe('area');
    });

    it('opens the doing and blocked tasks in the list with their status, and has no list filter for the others', async () => {
      const { app } = await ready();
      app.openCountInList('blocked');
      expect(app.filter.statuses).toEqual(['blocked']);
      expect(app.view).toBe('list');
      app.setView('today');
      app.openCountInList('ready');
      expect(app.view).toBe('today');
    });

    it('opens the tasks made in the days of the tile Today in the list, keeping the filter and a narrower made span', async () => {
      const { app } = await ready();
      app.filter = { ...freshFilter(), statuses: ['open'], dates: { created: { from: '2026-11-04' } } };
      app.listCreatedIn({ since: '2026-11-02', until: '2026-11-08' });
      expect(app.view).toBe('list');
      expect(app.filter.statuses).toEqual(['open']);
      expect(app.filter.dates.created).toEqual({ from: '2026-11-04', to: '2026-11-08' });
    });

    it('opens the tasks finished in the days of the tile Today in the view Done, with these days', async () => {
      // The view Done needs the engine's finished tasks (setView goes to Today without them).
      const { app } = await ready([], { capabilities: ['finished'] });
      app.showFinishedIn({ since: '2026-11-02', until: '2026-11-08' });
      expect(app.view).toBe('done');
      expect(app.finishedPrefs).toMatchObject({ preset: 'custom', from: '2026-11-02', to: '2026-11-08' });
    });
  });

  describe('the vaults', () => {
    /** The list is read after the page is shown, in the background: wait for it. */
    async function readyVaults() {
      const m = await ready();
      await vi.waitFor(() => expect(m.app.vaultList).not.toBeNull());
      return m;
    }

    /** The vault entries of the menu "Project" and whether each can be chosen. */
    const vaultRadios = (app: App) =>
      vaultMenuItems(app).flatMap((i) => (i.kind === 'radio' ? [{ label: i.label, disabled: i.disabled ?? false }] : []));

    it('offers the other vaults while the first list is still read (a large vault takes long)', async () => {
      const { app, hub } = make({ token: 't' });
      let release = () => {};
      hub.holdSnapshot = new Promise<void>((resolve) => (release = resolve));
      void app.start(null);
      await vi.waitFor(() => expect(app.vaultList).not.toBeNull());
      expect(app.phase).toBe('starting');
      expect(vaultRadios(app)).toEqual([
        { label: 'tasks-vault (main)', disabled: false },
        { label: 'native (wkdbook-native)', disabled: false },
      ]);
      // The vault read is named before its list is there.
      expect(vaultMenuItems(app).some((i) => i.kind === 'info' && i.label.includes('main'))).toBe(true);
      await app.selectVault('native');
      expect(hub.vaultCalls).toEqual(['select native']);
      release();
      app.stop();
    });

    it('offers the other vaults while the engine of this one is not ready (the way out of a vault that does not work)', async () => {
      const { app, hub } = make({ token: 't', sleep: () => new Promise(() => {}) });
      hub.engineReady = false;
      void app.start(null);
      await vi.waitFor(() => expect(app.vaultList).not.toBeNull());
      expect(app.phase).toBe('unavailable');
      expect(vaultRadios(app).every((r) => !r.disabled)).toBe(true);
      app.stop();
    });

    it('asks a hub with one vault for its list once while the engine is not ready, not at every look', async () => {
      // Each look at the hub sleeps 5 s; here five of them pass at once.
      let looks = 0;
      const { app, hub } = make({ token: 't', sleep: () => (++looks < 5 ? Promise.resolve() : new Promise(() => {})) });
      hub.engineReady = false;
      hub.vaultDoc = null;
      void app.start(null);
      await vi.waitFor(() => expect(looks).toBe(5));
      expect(hub.vaultsCalls).toBe(1);
      app.stop();
    });

    it('reads the list after the page is ready, and has none when the hub has none', async () => {
      const { app } = await readyVaults();
      expect(app.vaultList?.active).toBe('main');
      expect(app.vaultList?.vaults.map((v) => v.name)).toEqual(['main', 'native']);
      const none = make({ token: 't' });
      none.hub.vaultDoc = null;
      await none.app.start(null);
      none.app.stop();
      await vi.waitFor(() => expect(none.hub.snapshotCalls.length).toBeGreaterThan(0));
      await new Promise((r) => setTimeout(r, 20));
      expect(none.app.vaultList).toBeNull();
      none.app.openVaults();
      expect(none.app.managingVaults).toBe(false);
    });

    it('chooses another vault: the hub is asked, the cached list of the old one goes, the page loads again', async () => {
      const { app, hub, cleared, reloads, prefs } = await readyVaults();
      const before = cleared();
      // A filter of the vault that is left (its areas, tags, plans) is not taken to the next one.
      app.filter = { ...app.filter, areas: ['only-in-main'] };
      await app.selectVault('native');
      expect(app.filter.areas).toEqual([]);
      // What is read after the reload is the empty filter, not the one of the vault that was left, and it names the
      // vault it was chosen for.
      expect(make({ token: 't', prefs }).app.filter.areas).toEqual([]);
      expect(JSON.parse(prefs.get('tasks-desktop.filter') ?? '{}')).toMatchObject({ vault: 'native' });
      expect(hub.vaultCalls).toEqual(['select native']);
      expect(cleared()).toBe(before + 1);
      expect(reloads()).toBe(1);
    });

    it('does nothing for the vault that is read, and leaves the page alone when the hub refuses', async () => {
      const { app, hub, cleared, reloads } = await readyVaults();
      await app.selectVault('main');
      expect(hub.vaultCalls).toEqual([]);
      const before = cleared();
      hub.vaultError = new ApiError(400, 'vault_refused', 'this vault cannot be read (vault_empty)');
      await app.selectVault('native');
      expect(reloads()).toBe(0);
      expect(cleared()).toBe(before);
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toContain('vault_empty');
      expect(app.vaultBusy).toBe(false);
    });

    it('adds a vault with its name and folder, reads the list again, and says when the hub refuses', async () => {
      const { app, hub } = await readyVaults();
      expect(await app.addVault(' work ', ' C:/repos/work ')).toBe(true);
      expect(hub.vaultCalls).toEqual(['add work C:/repos/work']);
      expect(app.vaultList?.vaults.map((v) => v.name)).toContain('work');
      expect(app.toast?.kind).toBe('ok');
      hub.vaultError = new ApiError(400, 'vault_refused', 'there is no such folder');
      expect(await app.addVault('gone', 'C:/nope')).toBe(false);
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toContain('there is no such folder');
    });

    it('moves the folder of another vault: only the list is read again, the page stays', async () => {
      const { app, hub, cleared, reloads } = await readyVaults();
      const before = cleared();
      expect(await app.moveVault('native', ' D:/moved/native ')).toBe(true);
      expect(hub.vaultCalls).toEqual(['move native D:/moved/native']);
      expect([reloads(), cleared() - before]).toEqual([0, 0]);
      expect(app.toast).toEqual({ kind: 'ok', text: 'Der Vault wird aus seinem neuen Ordner gelesen.' });
      expect(app.vaultBusy).toBe(false);
    });

    it('moves the folder of the vault that is read: the cached list of the old folder goes, the page loads again', async () => {
      const { app, hub, cleared, reloads } = await readyVaults();
      const before = cleared();
      expect(await app.moveVault('main', 'D:/moved/main')).toBe(true);
      expect(hub.vaultCalls).toEqual(['move main D:/moved/main']);
      expect([reloads(), cleared() - before]).toEqual([1, 1]);
    });

    it('a move the hub refuses changes nothing and says its words', async () => {
      const { app, hub, cleared, reloads } = await readyVaults();
      const before = cleared();
      hub.vaultError = new ApiError(400, 'vault_refused', 'a network folder is not accepted: use a drive or a mounted folder');
      expect(await app.moveVault('main', '//host/share')).toBe(false);
      expect([reloads(), cleared() - before]).toEqual([0, 0]);
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toContain('network folder');
      expect(app.switchingVault).toBe(false);
    });

    it('keeps the vault while chapters of a recording are typed and not saved: a switch and a move of it are refused', async () => {
      const { app, hub, cleared, reloads } = await readyVaults();
      const before = cleared();
      const draft = new ChapterDraft([{ start_ms: 0, title: 'Intro' }], 'e1');
      app.chapterDrafts.set(chapterDraftKey('main', 'meeting', 'pub/weekly', 'assets/a.webm'), draft);
      draft.rows[0]!.title = 'Half';
      await app.selectVault('native');
      expect(app.toast?.kind).toBe('error');
      expect(app.toast?.text).toBe(translate(app.lang, 'vault.switch.chapters'));
      expect(await app.moveVault('main', 'D:/moved/main')).toBe(false);
      expect(hub.vaultCalls).toEqual([]);
      expect([reloads(), cleared() - before]).toEqual([0, 0]);
      // another vault's folder is not the page's: it moves
      expect(await app.moveVault('native', 'D:/moved/native')).toBe(true);
      // thrown away, the switch goes through
      app.chapterDrafts.clear();
      await app.selectVault('native');
      expect(reloads()).toBe(1);
    });

    it('does not leave the folder of the web variant while chapters are typed and not saved', () => {
      let chosen = 0;
      const web = make({ token: 't', mode: 'web', chooseFolder: () => void (chosen += 1) });
      const draft = new ChapterDraft([{ start_ms: 0, title: 'Intro' }], 'e1');
      web.app.chapterDrafts.set(chapterDraftKey('', 'meeting', 'pub/weekly', 'assets/a.webm'), draft);
      draft.rows[0]!.title = 'Half';
      web.app.chooseFolder();
      expect(chosen).toBe(0);
      expect(web.app.toast?.text).toBe(translate(web.app.lang, 'vault.switch.chapters'));
    });

    it('forgets a vault and reads the list again', async () => {
      const { app, hub } = await readyVaults();
      await app.removeVault('native');
      expect(hub.vaultCalls).toEqual(['remove native']);
      expect(app.vaultList?.vaults.map((v) => v.name)).toEqual(['main']);
    });

    it('goes back to the choice of a folder where the page has one (the web variant), and has none beside a hub', () => {
      let chosen = 0;
      const web = make({ token: 't', mode: 'web', chooseFolder: () => void (chosen += 1) });
      expect(web.app.canChooseFolder).toBe(true);
      web.app.chooseFolder();
      expect(chosen).toBe(1);
      const hubPage = make({ token: 't' });
      expect(hubPage.app.canChooseFolder).toBe(false);
      hubPage.app.chooseFolder();
      expect(hubPage.reloads()).toBe(0);
    });

    describe('the vaults of the web variant (the folders used before)', () => {
      const listed = (active: string) => [
        { id: 'a', name: 'tasks-vault', active: active === 'a', access: 'granted' as const },
        { id: 'b', name: 'tricentis-vault', active: active === 'b', access: 'prompt' as const },
      ];
      function webVaults(answer: 'switched' | 'denied' | 'gone' | 'busy' | Error) {
        const calls: string[] = [];
        const folderVaults = {
          list: async () => (calls.push('list'), listed('a')),
          select: async (id: string) => {
            calls.push(`select ${id}`);
            if (answer instanceof Error) throw answer;
            return answer;
          },
        };
        return { calls, m: make({ token: 't', mode: 'web', folderVaults }) };
      }

      it('reads the list; a page without one (beside a hub) has none', async () => {
        const { m, calls } = webVaults('switched');
        await m.app.loadFolderVaults();
        expect(m.app.folderVaultList?.map((v) => [v.name, v.active])).toEqual([['tasks-vault', true], ['tricentis-vault', false]]);
        expect(calls).toEqual(['list']);
        const hubPage = make({ token: 't' });
        await hubPage.app.loadFolderVaults();
        expect(hubPage.app.folderVaultList).toBeNull();
      });

      it('reads the access again when the menu Project opens: a tab open for long says what the browser says now', async () => {
        // The browser dropped the permission of one folder and another was moved away since the page loaded.
        let access: ['granted' | 'prompt', 'granted' | 'gone'] = ['granted', 'granted'];
        let reads = 0;
        const folderVaults = {
          list: async () => {
            reads += 1;
            return [
              { id: 'a', name: 'tasks-vault', active: true, access: 'granted' as const },
              { id: 'b', name: 'tricentis-vault', active: false, access: access[0] },
              { id: 'c', name: 'old-vault', active: false, access: access[1] },
            ];
          },
          select: async () => 'switched' as const,
        };
        const m = make({ token: 't', mode: 'web', folderVaults });
        m.app.phase = 'ready';
        await m.app.loadFolderVaults();
        const hints = () =>
          vaultMenuItems(m.app)
            .filter((i) => i.kind === 'radio')
            .map((i) => [i.label, i.disabled ?? false, i.hint]);
        const allow = translate(m.app.lang, 'hint.item.menu.vault_switch_allow');
        const plain = translate(m.app.lang, 'hint.item.menu.vault_switch');
        expect(hints()).toEqual([['tasks-vault', false, plain], ['tricentis-vault', false, plain], ['old-vault', false, plain]]);
        access = ['prompt', 'gone'];
        vaultMenuOpened(m.app);
        await vi.waitFor(() => expect(reads).toBe(2));
        await Promise.resolve();
        expect(hints()).toEqual([
          ['tasks-vault', false, plain],
          ['tricentis-vault', false, allow],
          [translate(m.app.lang, 'menu.vault_gone', { name: 'old-vault' }), true, allow],
        ]);
        // Beside a hub the menu has no folders: opening it asks nothing.
        const hubPage = make({ token: 't' });
        vaultMenuOpened(hubPage.app);
        expect(hubPage.app.folderVaultList).toBeNull();
      });

      it('switches with a click and stays busy until the page loads again; the vault read now is not opened again', async () => {
        const { m, calls } = webVaults('switched');
        await m.app.loadFolderVaults();
        await m.app.selectFolderVault('a');
        expect(calls).toEqual(['list']);
        await m.app.selectFolderVault('b');
        expect(calls).toEqual(['list', 'select b']);
        expect(m.app.folderSwitching).toBe(true);
        expect(m.app.toast).toBeNull();
        // A second click while the page is about to load again asks nothing.
        await m.app.selectFolderVault('b');
        expect(calls).toEqual(['list', 'select b']);
      });

      it('does not leave the folder while an entry of a list holds something unsaved, and starts writing it', async () => {
        const calls: string[] = [];
        const folderVaults = {
          list: async () => (calls.push('list'), listed('a')),
          select: async (id: string) => (calls.push(`select ${id}`), 'switched' as const),
        };
        let chosen = 0;
        const m = make({ token: 't', mode: 'web', folderVaults, chooseFolder: () => (chosen += 1) });
        await m.app.loadFolderVaults();
        let flushed = 0;
        m.app.checklistPending.add('_list-x/a');
        m.app.checklistFlush.set('_list-x/a', async () => {
          flushed += 1;
        });
        // inside the click, without waiting: the browser asks for a folder only there
        await m.app.selectFolderVault('b');
        m.app.chooseFolder();
        expect(calls).toEqual(['list']);
        expect(chosen).toBe(0);
        expect(flushed).toBe(2);
        expect(m.app.toast?.text).toBe(translate(m.app.lang, 'vault.switch.saving'));
        m.app.checklistPending.delete('_list-x/a');
        await m.app.selectFolderVault('b');
        m.app.chooseFolder();
        expect(calls).toEqual(['list', 'select b']);
        expect(chosen).toBe(1);
      });

      for (const [answer, key] of [
        ['denied', 'web.vault.denied'],
        ['gone', 'web.vault.gone'],
        ['busy', 'write.busy'],
        [new Error('boom'), 'web.vault.denied'],
      ] as const) {
        it(`says why a switch did not happen (${String(answer)}) and reads the list again`, async () => {
          const { m, calls } = webVaults(answer);
          await m.app.loadFolderVaults();
          await m.app.selectFolderVault('b');
          expect(m.app.toast).toEqual({ kind: 'error', text: translate(m.app.lang, key) });
          expect(m.app.folderSwitching).toBe(false);
          expect(calls).toEqual(['list', 'select b', 'list']);
        });
      }

      it('refuses to leave the vault while a change is written', async () => {
        const { m, calls } = webVaults('switched');
        await m.app.start(null);
        m.app.stop();
        await m.app.loadFolderVaults();
        m.app.saving = true;
        await m.app.selectFolderVault('b');
        expect(m.app.toast).toEqual({ kind: 'error', text: translate(m.app.lang, 'write.busy') });
        expect(calls).toEqual(['list']);
        expect(m.app.folderSwitching).toBe(false);
      });
    });
  });
});

describe('the inbox', () => {
  const unsorted = (id: string, extra: Partial<TaskEntry> = {}) => task(id, { etag: `e-${id}`, ...extra });
  const sorted = { prio: 2, effort: 'S', actor: 'me', actor_written: true } as Partial<TaskEntry>;

  async function inboxApp(tasks: TaskEntry[]) {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(tasks);
    await m.app.start(null);
    m.app.stop();
    m.app.setView('inbox');
    return m;
  }

  it('holds the tasks that lack something, and a key writes the field it names on the selected task', async () => {
    const { app, hub } = await inboxApp([unsorted('pub/a'), unsorted('pub/b', sorted), unsorted('pub/c', { prio: 1 })]);
    expect(app.inbox.map((t) => t.id)).toEqual(['pub/a', 'pub/c']);
    // Entering the view puts the selection on the first row.
    expect(app.selectedId).toBe('pub/a');
    await app.triage('1', false);
    expect(hub.sent).toHaveLength(1);
    expect(hub.sent[0]?.ops).toEqual([{ op: 'set', id: 'pub/a', patch: { prio: 1 }, if_match: 'e-pub/a' }]);
    await app.triage('F', true);
    expect(hub.sent[1]?.ops).toEqual([{ op: 'set', id: 'pub/a', patch: { effort: 'XL' }, if_match: 'e-pub/a' }]);
    await app.triage('i', false);
    expect(hub.sent[2]?.ops).toEqual([{ op: 'set', id: 'pub/a', patch: { actor: 'cdx' }, if_match: 'e-pub/a' }]);
  });

  it('sends nothing for a key that names nothing, without a selection, or while a write is under way', async () => {
    const { app, hub } = await inboxApp([unsorted('pub/a'), unsorted('pub/b')]);
    app.select(null);
    await app.triage('1', false);
    expect(hub.sent).toHaveLength(0);
    app.moveSelectionInbox(1);
    await app.triage('x', false);
    await app.triage('4', false);
    expect(hub.sent).toHaveLength(0);
    const first = app.triage('2', false);
    const second = app.triage('3', false);
    // Refused aloud, not dropped without a word (and not kept for later).
    expect(app.toast).toEqual({ kind: 'error', text: translate(app.lang, 'write.busy') });
    await second;
    await first;
    expect(hub.sent).toHaveLength(1);
    expect(hub.sent[0]?.ops[0]).toMatchObject({ patch: { prio: 2 } });
  });

  it('keeps the selection at the same place when the task is sorted and leaves', async () => {
    const { app, hub } = await inboxApp([unsorted('pub/a', { prio: 2, effort: 'S' }), unsorted('pub/b'), unsorted('pub/c')]);
    app.select('pub/a');
    // The engine writes the actor: the list that is read next has the task sorted.
    const ops = hub.ops.bind(hub);
    hub.ops = async (request) => {
      const result = await ops(request);
      hub.doc = snapshot([unsorted('pub/a', sorted), unsorted('pub/b'), unsorted('pub/c')], 'rev:2');
      return result;
    };
    await app.triage('m', false);
    expect(app.inbox.map((t) => t.id)).toEqual(['pub/b', 'pub/c']);
    expect(app.selectedId).toBe('pub/b');
  });
});

describe('the estimate matrix', () => {
  const planned = (id: string, extra: Partial<TaskEntry> = {}) => task(id, { etag: `e-${id}`, ...extra });

  async function matrixApp(tasks: TaskEntry[]) {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(tasks);
    await m.app.start(null);
    m.app.stop();
    return m;
  }

  it('opens on the marked tasks, else on the shown ones, and asks the engine for the figures', async () => {
    const { app, hub } = await matrixApp([planned('pub/a'), planned('pub/b'), planned('pub/c')]);
    app.toggleMark('pub/b');
    app.openMatrix();
    expect(app.matrix?.ids).toEqual(['pub/b']);
    await vi.waitFor(() => expect(app.matrixFigures).not.toBeNull());
    expect(hub.estimates[0]).toEqual({ ids: ['pub/b'] });
    app.closeMatrix();
    expect(app.matrix).toBeNull();
    app.clearMarks();
    app.openMatrix();
    expect(app.matrix?.ids).toEqual(['pub/a', 'pub/b', 'pub/c']);
  });

  it('asks again for the draft a moment after a cell was chosen, with only the chosen cells', async () => {
    const { app, hub } = await matrixApp([planned('pub/a'), planned('pub/b')]);
    app.openMatrix();
    await vi.waitFor(() => expect(app.matrixFigures).not.toBeNull());
    app.setCell('pub/a', 'effort', 'M');
    app.setCell('pub/a', 'value', 4);
    await vi.waitFor(() => expect(hub.estimates).toHaveLength(2));
    expect(hub.estimates[1]).toEqual({ ids: ['pub/a', 'pub/b'], assume: [{ id: 'pub/a', effort: 'M', value: 4 }] });
    // The figures are the engine's: the page does not reckon.
    expect(app.matrixFigures?.days).toBe(5);
    // Put back, the question has no assumptions.
    app.setCell('pub/a', 'effort', undefined);
    app.setCell('pub/a', 'value', undefined);
    await vi.waitFor(() => expect(hub.estimates).toHaveLength(3));
    expect(hub.estimates[2]).toEqual({ ids: ['pub/a', 'pub/b'] });
  });

  it('does not let an older, slower answer replace a newer one', async () => {
    const { app, hub } = await matrixApp([planned('pub/a')]);
    app.openMatrix();
    await vi.waitFor(() => expect(app.matrixFigures).not.toBeNull());
    let release!: () => void;
    // The next question is held; the one after it is answered at once.
    hub.estimateHold = [new Promise<void>((resolve) => (release = resolve))];
    app.setCell('pub/a', 'value', 1);
    await vi.waitFor(() => expect(hub.estimates).toHaveLength(2));
    app.setCell('pub/a', 'value', 2);
    await vi.waitFor(() => expect(hub.estimates).toHaveLength(3));
    await vi.waitFor(() => expect(app.matrixFigures?.assumed).toBe(1));
    const newer = app.matrixFigures;
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.matrixFigures).toBe(newer);
  });

  it('shows the words of the engine when it refuses what was chosen', async () => {
    const { app, hub } = await matrixApp([planned('pub/a')]);
    app.openMatrix();
    await vi.waitFor(() => expect(app.matrixFigures).not.toBeNull());
    hub.estimateError = new ApiError(400, 'bad_request', "assume[1].effort: 'huge' is not an effort (XS S M L XL or <n>d)");
    app.setCell('pub/a', 'effort', 'huge');
    await vi.waitFor(() => expect(app.matrixProblem).toMatch(/is not an effort/));
  });

  it('writes one batch with only the cells that differ, and closes when all went through', async () => {
    const { app, hub } = await matrixApp([planned('pub/a', { effort: 'S' }), planned('pub/b'), planned('pub/c')]);
    app.openMatrix();
    app.setCell('pub/a', 'effort', 'S');
    app.setCell('pub/b', 'effort', 'M');
    app.setCell('pub/b', 'value', 3);
    await app.applyMatrix();
    expect(hub.sent).toHaveLength(1);
    expect(hub.sent[0]?.ops).toEqual([{ op: 'set', id: 'pub/b', patch: { effort: 'M', value: 3 }, if_match: 'e-pub/b' }]);
    expect(app.matrix).toBeNull();
    expect(app.toast?.kind).toBe('ok');
  });

  it('keeps the task that failed with its cells in the matrix and takes the others out of the draft', async () => {
    const { app, hub } = await matrixApp([planned('pub/a'), planned('pub/b')]);
    app.openMatrix();
    app.setCell('pub/a', 'value', 2);
    app.setCell('pub/b', 'value', 5);
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [
        { n: 1, op: 'set', id: 'pub/a', ok: true, outcome: 'changed', changed_ids: ['pub/a'], inverse: { op: 'set', id: 'pub/a', patch: {}, if_match: 'e2' } },
        { n: 2, op: 'set', id: 'pub/b', ok: false, error: { code: 'conflict', message: 'changed meanwhile', retryable: false } },
      ],
    } as unknown as Result;
    await app.applyMatrix();
    expect(app.matrix).not.toBeNull();
    // The cell that stays has no old version: it is written with the one that is current at the next Apply.
    expect(app.matrixDraft).toEqual({ 'pub/b': { value: 5 } });
    expect(app.toast?.kind).toBe('error');
    expect(app.toast?.text).toMatch(/1\D+1/);
  });

  it('writes nothing when nothing differs, and does not open without the capability', async () => {
    const { app, hub } = await matrixApp([planned('pub/a', { effort: 'S' })]);
    app.openMatrix();
    app.setCell('pub/a', 'effort', 'S');
    await app.applyMatrix();
    expect(hub.sent).toHaveLength(0);
    app.closeMatrix();
    hub.capabilities = ['reorder'];
    const other = await matrixApp([planned('pub/a')]);
    other.hub.capabilities = ['reorder'];
    other.app.capabilities = ['reorder'];
    other.app.openMatrix();
    expect(other.app.matrix).toBeNull();
  });
});

describe('the graph of a task', () => {
  async function graphApp(capabilities?: string[]) {
    const m = make({ token: 't' });
    if (capabilities) m.hub.capabilities = capabilities;
    m.hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
    await m.app.start(null);
    m.app.stop();
    return m;
  }

  it('is asked for in the plan view and shows what the engine gives', async () => {
    const { app, hub } = await graphApp();
    app.openGraph('pub/a');
    expect(app.view).toBe('plan');
    expect(app.graph).toEqual({ id: 'pub/a', direction: 'needs' });
    await vi.waitFor(() => expect(app.graphDoc).not.toBeNull());
    expect(hub.graphs).toEqual([{ id: 'pub/a', direction: 'needs' }]);
    expect(app.graphDoc?.nodes.map((n) => n.id)).toEqual(['pub/a', 'pub/first']);
    app.openGraph('pub/a', 'unlocks');
    await vi.waitFor(() => expect(hub.graphs).toHaveLength(2));
    expect(hub.graphs[1]).toEqual({ id: 'pub/a', direction: 'unlocks' });
    app.closeGraph();
    expect(app.graph).toBeNull();
    expect(app.graphDoc).toBeNull();
  });

  it('shows the words of the engine when it refuses, and does not open without the capability', async () => {
    const { app, hub } = await graphApp();
    hub.graphError = new ApiError(404, 'not_found', 'no such open task: pub/a');
    app.openGraph('pub/a');
    await vi.waitFor(() => expect(app.graphProblem).toBe('no such open task: pub/a'));
    const other = await graphApp(['reorder']);
    other.app.capabilities = ['reorder'];
    other.app.openGraph('pub/a');
    expect(other.app.graph).toBeNull();
  });

  it('does not let an older, slower answer replace a newer one', async () => {
    const { app, hub } = await graphApp();
    let release!: () => void;
    hub.graphHold = [new Promise<void>((resolve) => (release = resolve))];
    app.openGraph('pub/a', 'needs');
    await vi.waitFor(() => expect(hub.graphs).toHaveLength(1));
    app.openGraph('pub/a', 'unlocks');
    await vi.waitFor(() => expect(app.graphDoc?.direction).toBe('unlocks'));
    release();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(app.graphDoc?.direction).toBe('unlocks');
  });

  it('asks again after the vault changed, only when a graph is there', async () => {
    const { app, hub } = await graphApp();
    app.reloadGraph();
    expect(hub.graphs).toHaveLength(0);
    app.openGraph('pub/a');
    await vi.waitFor(() => expect(app.graphDoc).not.toBeNull());
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/z')], 'rev:2');
    await app.refresh();
    app.reloadGraph();
    await vi.waitFor(() => expect(hub.graphs).toHaveLength(2));
  });
});

describe('the check of the vault', () => {
  const finding = (id: string, severity = 'warn') => ({ code: 'doing-while-blocked', severity, area: 'pub', id, file: `pub/ROADMAP/tasks/${id.split('/')[1]}.md`, message: 'status is doing but x is still open' });
  const done = (rev: string, findings: unknown[]) => ({
    state: 'done',
    id: 1,
    result: { kind: 'tasks.check', rev, findings, errors: 0, warnings: findings.length, tasks: 3, total: findings.length, truncated: false, notes: [] },
  });

  async function checkApp(capabilities?: string[]) {
    const m = make({ token: 't' });
    if (capabilities) m.hub.capabilities = capabilities;
    m.hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' })]);
    await m.app.start(null);
    m.app.stop();
    return m;
  }

  it('opens on the state the hub has, and does not open without the capability', async () => {
    const { app, hub } = await checkApp();
    hub.checkAnswers = [done('rev:1', [finding('pub/a')])];
    await app.openChecks();
    expect(app.checking).toBe(true);
    expect(hub.checkStates).toBe(1);
    expect(app.findingsFor('pub/a')).toHaveLength(1);
    expect(app.findingsFor('pub/b')).toEqual([]);
    const other = await checkApp(['reorder']);
    other.app.capabilities = ['reorder'];
    await other.app.openChecks();
    expect(other.app.checking).toBe(false);
  });

  it('starts the job and asks for its state while it runs, a second later each time', async () => {
    vi.useFakeTimers();
    try {
      const { app, hub } = await checkApp();
      hub.checkAnswers = [{ state: 'running', id: 1 }, { state: 'running', id: 1 }, done('rev:1', [finding('pub/b', 'error')])];
      await app.runCheck(true);
      expect(hub.checkStarts).toEqual([{ stale: 'refs' }]);
      expect(app.checkJob?.state).toBe('running');
      await vi.advanceTimersByTimeAsync(1000);
      expect(hub.checkStates).toBe(1);
      expect(app.checkJob?.state).toBe('running');
      await vi.advanceTimersByTimeAsync(1000);
      expect(app.checkJob?.state).toBe('done');
      // Done: no more asking.
      await vi.advanceTimersByTimeAsync(5000);
      expect(hub.checkStates).toBe(2);
      expect(app.findingsFor('pub/b').map((f) => f.severity)).toEqual(['error']);
      await app.runCheck(false);
      expect(hub.checkStarts[1]).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows no finding of a check that was made for a state the page never held', async () => {
    const { app, hub } = await checkApp();
    hub.checkAnswers = [done('rev:old', [finding('pub/a')])];
    await app.openChecks();
    expect(app.checkOutdated).toBe(true);
    expect(app.checkFindings).toEqual([]);
    expect(app.findingsFor('pub/a')).toEqual([]);
  });

  it('judges each finding by its task: one that is as it was holds, one that changed is greyed, one that is gone drops', async () => {
    const { app, hub } = await checkApp();
    const file = { ...finding('pub/a', 'error'), id: undefined, code: 'index-stale', file: 'pub/ROADMAP/TASKS.md' };
    const unlisted = { ...finding('pub/odd', 'error'), code: 'unknown-status' };
    hub.checkAnswers = [done('rev:3', [finding('pub/a'), finding('pub/b'), finding('pub/c'), file, unlisted])];
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2' }), task('pub/c', { etag: 'e3' })], 'rev:3');
    await app.refresh();
    await app.openChecks();
    expect(app.checkOutdated).toBe(false);
    expect(app.checkChanged).toBe(0);
    expect(app.checkFindings).toHaveLength(5);
    // pub/b is written (a key of the inbox, Neovim), pub/c is finished: the others are untouched.
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2-new' })], 'rev:2');
    await app.refresh();
    expect(app.checkOutdated).toBe(false);
    expect(app.findingsFor('pub/a')).toHaveLength(1);
    expect(app.findingsFor('pub/b')).toEqual([]);
    expect(app.findingsFor('pub/c')).toEqual([]);
    expect(app.checkStale.map((f) => f.id)).toEqual(['pub/b']);
    expect(app.checkChanged).toBe(2);
    // A finding about a file or an unlisted task has no version to go by: it stands.
    expect(app.checkFindings.map((f) => f.code)).toEqual(['doing-while-blocked', 'index-stale', 'unknown-status']);
    // The judged list is made once for a state, not once for every row that asks.
    expect(app.findingsFor('pub/a')).toBe(app.findingsFor('pub/a'));
  });

  it('grounds a check whose state the page reads only afterwards, and a new run starts from its own ground', async () => {
    const { app, hub } = await checkApp();
    // The job is done for rev:2 before the page has read that list.
    hub.checkAnswers = [done('rev:2', [finding('pub/a')])];
    await app.openChecks();
    expect(app.checkOutdated).toBe(true);
    hub.doc = snapshot([task('pub/a', { etag: 'e1-new' }), task('pub/b', { etag: 'e2' })], 'rev:2');
    await app.refresh();
    expect(app.checkOutdated).toBe(false);
    expect(app.findingsFor('pub/a')).toHaveLength(1);
    // A second run: its findings are judged on the versions of its own time, not the first run's.
    hub.doc = snapshot([task('pub/a', { etag: 'e1-newer' }), task('pub/b', { etag: 'e2' })], 'rev:3');
    await app.refresh();
    expect(app.findingsFor('pub/a')).toEqual([]);
    hub.checkAnswers = [{ ...done('rev:3', [finding('pub/a'), finding('pub/b')]), id: 2 }];
    await app.runCheck(false);
    expect(app.checkOutdated).toBe(false);
    expect(app.checkChanged).toBe(0);
    expect(app.findingsFor('pub/a')).toHaveLength(1);
    expect(app.findingsFor('pub/b')).toHaveLength(1);
  });

  it('grounds a check on the list the page held when it started, though a newer one was read before the job was seen done', async () => {
    const { app, hub } = await checkApp();
    hub.checkAnswers = [{ state: 'running', id: 1 }, done('rev:1', [finding('pub/a'), finding('pub/b')])];
    await app.runCheck(false);
    // A write (a key of the inbox) changes pub/b and the page reads the new list, then the job is seen done.
    hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2-new' })], 'rev:9');
    await app.refresh();
    await app.openChecks();
    expect(app.checkOutdated).toBe(false);
    expect(app.findingsFor('pub/a')).toHaveLength(1);
    expect(app.findingsFor('pub/b')).toEqual([]);
    expect(app.checkChanged).toBe(1);
  });

  it('looks now and then for the check the hub starts by itself after a change, and stops looking after a while', async () => {
    vi.useFakeTimers();
    try {
      const { app, hub } = await checkApp();
      hub.checkAnswers = [done('rev:1', [finding('pub/a')])];
      await app.openChecks();
      expect(hub.checkStates).toBe(1);
      // The vault changes: the check on show is older than the list. The hub runs the next one after its quiet time.
      hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2-new' })], 'rev:2');
      await app.refresh();
      hub.checkAnswers = [done('rev:1', [finding('pub/a')]), { ...done('rev:2', [finding('pub/a'), finding('pub/b')]), id: 2 }];
      await vi.advanceTimersByTimeAsync(15_000);
      expect(hub.checkStates).toBe(2);
      expect(app.checkJob).toMatchObject({ state: 'done', id: 1 });
      await vi.advanceTimersByTimeAsync(15_000);
      expect(app.checkJob).toMatchObject({ state: 'done', id: 2 });
      expect(app.checkOutdated).toBe(false);
      expect(app.findingsFor('pub/b')).toHaveLength(1);
      // The list is the check's: no more asking.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(hub.checkStates).toBe(3);

      // A hub that does not run it (no client at the time, a check with refs): twelve looks, then none.
      hub.doc = snapshot([task('pub/a', { etag: 'e1' }), task('pub/b', { etag: 'e2-newer' })], 'rev:3');
      await app.refresh();
      hub.checkAnswers = Array.from({ length: 20 }, () => ({ ...done('rev:2', [finding('pub/a')]), id: 2 }));
      await vi.advanceTimersByTimeAsync(15_000 * 20);
      expect(hub.checkStates).toBe(3 + 12);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the words of a job that failed and of a hub that did not answer', async () => {
    const { app, hub } = await checkApp();
    hub.checkAnswers = [{ state: 'failed', id: 1, error: { code: 'timeout', message: 'the engine did not answer in time' } }];
    await app.openChecks();
    expect(app.checkJob).toMatchObject({ state: 'failed', error: { message: 'the engine did not answer in time' } });
    hub.checkError = new ApiError(503, 'engine_unavailable', 'the engine is not available');
    await app.runCheck(false);
    expect(app.checkProblem).toBe('the engine is not available');
  });
});

describe('what the reviews of the matrix, the inbox and the check found', () => {
  const planned = (id: string, extra: Partial<TaskEntry> = {}) => task(id, { etag: `e-${id}`, ...extra });
  async function started(tasks: TaskEntry[]) {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(tasks);
    await m.app.start(null);
    m.app.stop();
    return m;
  }

  it('writes a cell with the version of the file as it was when the cell was chosen, not as it is now', async () => {
    const { app, hub } = await started([planned('pub/a'), planned('pub/b')]);
    app.openMatrix();
    app.setCell('pub/a', 'value', 3);
    // Someone changes the file of the task meanwhile: the list that is read next carries its new version.
    hub.doc = snapshot([planned('pub/a', { etag: 'e-new' }), planned('pub/b')], 'rev:2');
    await app.refresh();
    await app.applyMatrix();
    expect(hub.sent[0]?.ops).toEqual([{ op: 'set', id: 'pub/a', patch: { value: 3 }, if_match: 'e-pub/a' }]);
  });

  it('leaves a task that is gone out of the question and the draft, so the engine is not refused for ever', async () => {
    const { app, hub } = await started([planned('pub/a'), planned('pub/b')]);
    app.openMatrix();
    await vi.waitFor(() => expect(app.matrixFigures).not.toBeNull());
    app.setCell('pub/a', 'value', 2);
    app.setCell('pub/b', 'value', 4);
    // pub/b is finished in Neovim while the dialog is open.
    hub.doc = snapshot([planned('pub/a')], 'rev:2');
    await app.refresh();
    app.setCell('pub/a', 'effort', 'M');
    await vi.waitFor(() => expect(hub.estimates.at(-1)?.ids).toEqual(['pub/a']));
    expect(hub.estimates.at(-1)?.assume).toEqual([{ id: 'pub/a', effort: 'M', value: 2 }]);
    expect(Object.keys(app.matrixDraft)).toEqual(['pub/a']);
    expect(app.matrixChanges).toBe(1);
  });

  it('counts the tasks that change, not the cells that were touched', async () => {
    const { app } = await started([planned('pub/a', { effort: 'S' })]);
    app.openMatrix();
    app.setCell('pub/a', 'effort', 'S');
    expect(app.matrixChanges).toBe(0);
    app.setCell('pub/a', 'value', 2);
    expect(app.matrixChanges).toBe(1);
  });

  it('keeps the draft when it is opened a second time, and says the figures are pending until they come', async () => {
    const { app } = await started([planned('pub/a')]);
    app.openMatrix();
    await vi.waitFor(() => expect(app.matrixPending).toBe(false));
    app.setCell('pub/a', 'value', 2);
    expect(app.matrixPending).toBe(true);
    app.openMatrix();
    expect(app.matrixDraft).toEqual({ 'pub/a': { value: 2, etag: 'e-pub/a' } });
    await vi.waitFor(() => expect(app.matrixPending).toBe(false));
  });

  it('tells when the matrix holds fewer tasks than were asked for', async () => {
    const many = Array.from({ length: 105 }, (_, i) => planned(`pub/t${i}`));
    const { app } = await started(many);
    app.openMatrix();
    expect(app.matrix?.ids).toHaveLength(100);
    expect(app.toast?.text).toMatch(/100\D+105/);
  });

  it('keeps the selection the person made during the write of the inbox', async () => {
    const { app, hub } = await started([planned('pub/a', { prio: 1, effort: 'S' }), planned('pub/b'), planned('pub/c')]);
    app.setView('inbox');
    expect(app.selectedId).toBe('pub/a');
    const ops = hub.ops.bind(hub);
    hub.ops = async (request) => {
      const result = await ops(request);
      hub.doc = snapshot([planned('pub/a', { prio: 1, effort: 'S', actor: 'me', actor_written: true }), planned('pub/b'), planned('pub/c')], 'rev:2');
      // The person clicks another row while the write is under way.
      app.select('pub/c');
      return result;
    };
    await app.triage('m', false);
    expect(app.selectedId).toBe('pub/c');
  });

  it('puts the selection on a row of the inbox when the selected task is not in it', async () => {
    const { app } = await started([planned('pub/a', { prio: 1, effort: 'S', actor: 'me', actor_written: true }), planned('pub/b')]);
    app.select('pub/a');
    app.setView('inbox');
    expect(app.selectedId).toBe('pub/b');
  });

  it('forgets the graph, the matrix and the check when the session is lost', async () => {
    const { app, hub } = await started([planned('pub/a')]);
    app.openGraph('pub/a');
    app.openMatrix();
    hub.checkAnswers = [{ state: 'running', id: 1 }];
    await app.openChecks();
    expect(app.graph).not.toBeNull();
    hub.onUnauthorized();
    // The page asks the hub who it is before it lets go (a new hub is not a lost session): one answer later.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(app.graph).toBeNull();
    expect(app.matrix).toBeNull();
    expect(app.checking).toBe(false);
    expect(app.checkJob).toBeNull();
  });

  it('shows no list of a graph that could not be read again', async () => {
    const { app, hub } = await started([planned('pub/a')]);
    app.openGraph('pub/a');
    await vi.waitFor(() => expect(app.graphDoc).not.toBeNull());
    hub.graphError = new ApiError(404, 'not_found', 'no such open task: pub/a');
    hub.doc = snapshot([planned('pub/a'), planned('pub/z')], 'rev:2');
    await app.refresh();
    app.reloadGraph();
    await vi.waitFor(() => expect(app.graphProblem).toBe('no such open task: pub/a'));
    expect(app.graphDoc).toBeNull();
  });

  it('asks for the state of a running check again after one ask failed, and lets the person run it', async () => {
    vi.useFakeTimers();
    try {
      const { app, hub } = await started([planned('pub/a')]);
      hub.checkAnswers = [{ state: 'running', id: 1 }];
      await app.openChecks();
      expect(app.checkJob?.state).toBe('running');
      hub.checkError = new ApiError(503, 'busy', 'the engine queue is full');
      await vi.advanceTimersByTimeAsync(1000);
      expect(app.checkProblem).toBe('the engine queue is full');
      // The job may still run: it is asked again a little later, and now the answer comes.
      hub.checkError = null;
      hub.checkAnswers = [{ state: 'running', id: 1 }];
      await vi.advanceTimersByTimeAsync(3000);
      expect(app.checkProblem).toBeNull();
      expect(app.checkJob?.state).toBe('running');
    } finally {
      vi.useRealTimers();
    }
  });

  it('leaves no timer of the check behind when the app is stopped while an ask is out', async () => {
    vi.useFakeTimers();
    try {
      const { app, hub } = await started([planned('pub/a')]);
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const state = hub.checkState.bind(hub);
      hub.checkState = async () => {
        await held;
        return state();
      };
      hub.checkAnswers = [{ state: 'running', id: 1 }];
      const opening = app.openChecks();
      app.stop();
      release();
      await opening;
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('what the second review of the matrix, the inbox and the graph found', () => {
  const planned = (id: string, extra: Partial<TaskEntry> = {}) => task(id, { etag: `e-${id}`, ...extra });
  const done = { prio: 1, effort: 'S' } as Partial<TaskEntry>;
  async function started(tasks: TaskEntry[]) {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(tasks);
    await m.app.start(null);
    m.app.stop();
    return m;
  }

  it('keeps the selection of the write at its place when the effect of the view fires during the write', async () => {
    const { app, hub } = await started([planned('pub/x0'), planned('pub/x1', done), planned('pub/x2'), planned('pub/x3')]);
    app.setView('inbox');
    app.select('pub/x1');
    const ops = hub.ops.bind(hub);
    hub.ops = async (request) => {
      const result = await ops(request);
      hub.doc = snapshot(
        [planned('pub/x0'), planned('pub/x1', { ...done, actor: 'me', actor_written: true }), planned('pub/x2'), planned('pub/x3')],
        'rev:2',
      );
      await app.refresh();
      // The rows changed under the write: the effect of the view runs now, before the write has returned.
      app.ensureInboxSelection();
      return result;
    };
    await app.triage('m', false);
    expect(app.selectedId).toBe('pub/x2');
  });

  it('leaves a selection of none alone when the rows change, and fixes one that points at a task that left', async () => {
    const { app, hub } = await started([planned('pub/a'), planned('pub/b')]);
    app.setView('inbox');
    app.select(null);
    hub.doc = snapshot([planned('pub/a'), planned('pub/b'), planned('pub/c')], 'rev:2');
    await app.refresh();
    app.ensureInboxSelection();
    expect(app.selectedId).toBeNull();
    // Entering the view puts it on the first row.
    app.ensureInboxSelection(true);
    expect(app.selectedId).toBe('pub/a');
    // The selected task is sorted elsewhere: the selection moves to a row.
    hub.doc = snapshot([planned('pub/a', { ...done, actor: 'me', actor_written: true }), planned('pub/b'), planned('pub/c')], 'rev:3');
    await app.refresh();
    app.ensureInboxSelection();
    expect(app.selectedId).toBe('pub/b');
  });

  it('writes a cell that stayed after a conflict with the version of the file that is current then', async () => {
    const { app, hub } = await started([planned('pub/a')]);
    app.openMatrix();
    app.setCell('pub/a', 'value', 4);
    hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'set', id: 'pub/a', ok: false, error: { code: 'conflict', message: 'changed meanwhile', retryable: false } }],
    } as unknown as Result;
    await app.applyMatrix();
    expect(hub.sent[0]?.ops[0]).toMatchObject({ if_match: 'e-pub/a' });
    expect(app.matrixDraft).toEqual({ 'pub/a': { value: 4 } });
    // The list is read again with the new version of the file; the second Apply is written with that.
    hub.doc = snapshot([planned('pub/a', { etag: 'e-new' })], 'rev:2');
    await app.refresh();
    await app.applyMatrix();
    expect(hub.sent[1]?.ops[0]).toMatchObject({ patch: { value: 4 }, if_match: 'e-new' });
  });

  it('asks for the graph again only when the vault changed since it was asked for', async () => {
    const { app, hub } = await started([planned('pub/a')]);
    app.openGraph('pub/a');
    await vi.waitFor(() => expect(app.graphDoc).not.toBeNull());
    app.reloadGraph();
    app.reloadGraph();
    expect(hub.graphs).toHaveLength(1);
    // The view is left and entered again, the vault changed meanwhile: the first call asks.
    hub.doc = snapshot([planned('pub/a'), planned('pub/b')], 'rev:2');
    await app.refresh();
    app.reloadGraph();
    await vi.waitFor(() => expect(hub.graphs).toHaveLength(2));
    await vi.waitFor(() => expect(app.graphDoc).not.toBeNull());
    app.reloadGraph();
    expect(hub.graphs).toHaveLength(2);
  });
});

describe('the order of the tiles of the overview', () => {
  it('is remembered, taken from a damaged memory as the standard, and reset', async () => {
    const { app, prefs } = make({ token: 't' });
    app.moveTile('cdx', 'next', false, ['next', 'waiting', 'remind', 'cdx']);
    expect(app.tileOrder).toEqual(['cdx', 'next', 'waiting', 'parked', 'remind', 'review', 'plans']);
    expect(app.tileOrderChanged).toBe(true);
    expect(app.tileNote).toBe('Eine KI-Sitzung könnte übernehmen ist jetzt Nummer 1 von 4');
    expect(prefs.get('tasks-desktop.tiles-order')).toBe('["cdx","next","waiting","parked","remind","review","plans"]');
    app.resetTileOrder();
    expect(app.tileOrder).toEqual(['next', 'waiting', 'parked', 'remind', 'cdx', 'review', 'plans']);
    expect(app.tileOrderChanged).toBe(false);

    const kept = make({ token: 't', prefs: new Map([['tasks-desktop.tiles-order', '["waiting","x","waiting"]']]) });
    expect(kept.app.tileOrder).toEqual(['waiting', 'next', 'parked', 'remind', 'cdx', 'review', 'plans']);
    const broken = make({ token: 't', prefs: new Map([['tasks-desktop.tiles-order', '{']]) });
    expect(broken.app.tileOrder).toEqual(['next', 'waiting', 'parked', 'remind', 'cdx', 'review', 'plans']);
  });
});

describe('the Info dialog', () => {
  async function ready() {
    const m = make({ token: 't' });
    await m.app.start(null);
    expect(m.app.phase).toBe('ready');
    m.app.stop();
    return m;
  }

  it('shows the words of the hub, with the focus the person came for, and says why when the hub did not answer', async () => {
    const { app, hub } = await ready();
    app.openAbout('report');
    expect(app.about).toEqual({ state: 'loading', focus: 'report' });
    await vi.waitFor(() => expect(app.about.state).toBe('ok'));
    expect(app.about).toMatchObject({ state: 'ok', focus: 'report', doc: { engine: { git: 'abc1234' } } });
    expect(hub.aboutCalls).toBe(1);
    hub.hubDown = true;
    app.openAbout();
    await vi.waitFor(() => expect(app.about.state).toBe('failed'));
    expect(app.about).toEqual({ state: 'failed', message: 'down' });
  });

  it('throws an answer away that belongs to an opening that was closed, and an older one never wins', async () => {
    const { app, hub } = await ready();
    let releaseA = (): void => undefined;
    let releaseB = (): void => undefined;
    hub.aboutGates = [new Promise<void>((r) => (releaseA = r)), new Promise<void>((r) => (releaseB = r))];
    app.openAbout('report');
    app.closeAbout();
    expect(app.about).toEqual({ state: 'closed' });
    releaseA();
    await new Promise((r) => setTimeout(r, 0));
    // The first answer came after the dialog was closed: it does not open it again.
    expect(app.about).toEqual({ state: 'closed' });
    hub.aboutGates = [new Promise<void>((r) => (releaseA = r)), new Promise<void>((r) => (releaseB = r))];
    app.openAbout('report');
    app.closeAbout();
    app.openAbout('info');
    releaseA();
    await new Promise((r) => setTimeout(r, 0));
    // The answer of the first opening arrived first: the second opening keeps waiting for its own.
    expect(app.about).toEqual({ state: 'loading', focus: 'info' });
    releaseB();
    await vi.waitFor(() => expect(app.about.state).toBe('ok'));
    expect(app.about).toMatchObject({ state: 'ok', focus: 'info' });
  });

  it('knows how the page runs from the page that made it, before the first read and without asking the hub', async () => {
    const hubPage = make({ token: 't' });
    expect(hubPage.app.mode).toBeNull();
    expect(hubPage.app.machineActions).toBe(true);
    await hubPage.app.start(null);
    hubPage.app.stop();
    expect(hubPage.app.phase).toBe('ready');
    expect(hubPage.hub.aboutCalls).toBe(0);

    // The web variant: nothing that starts or reads something of the machine, from the first moment on (a detail that
    // is open at once never shows it).
    const web = make({ token: 't', mode: 'web' });
    expect(web.app.mode).toBe('web');
    expect(web.app.machineActions).toBe(false);
    expect(web.app.canAttach).toBe(false);
    await web.app.start(null);
    web.app.stop();
    expect(web.app.machineActions).toBe(false);
    expect(web.hub.aboutCalls).toBe(0);
  });

  it('is there for the page whose engine is not, with the session of the tab, and not before the pairing', async () => {
    const m = make({ token: 't' });
    m.hub.engineReady = false;
    const started = m.app.start(null);
    await vi.waitFor(() => expect(m.app.phase).toBe('unavailable'));
    expect(m.app.canAbout).toBe(true);
    m.app.openAbout('report');
    await vi.waitFor(() => expect(m.app.about.state).toBe('ok'));
    expect(m.app.about).toMatchObject({ state: 'ok', focus: 'report', doc: { engine: null } });
    m.app.stop();
    m.hub.engineReady = true;
    await started;

    const unpaired = make();
    await unpaired.app.start(null);
    expect(unpaired.app.phase).toBe('needs_pairing');
    expect(unpaired.app.canAbout).toBe(false);
    unpaired.app.openAbout();
    expect(unpaired.app.about).toEqual({ state: 'closed' });
    unpaired.app.stop();
  });
});

describe('the filter outlives a reload and holds in every view', () => {
  it('is not taken over from another vault, and an older memory becomes one of the vault that is read', async () => {
    // Made in "native" (chosen in another tab, or in the settings of the hub); the hub reads "main" now.
    const other = new Map([['tasks-desktop.filter', JSON.stringify({ areas: ['only-in-native'], vault: 'native' })]]);
    const a = make({ token: 't', prefs: other });
    expect(a.app.filter.areas).toEqual(['only-in-native']);
    await a.app.start(null);
    a.app.stop();
    await vi.waitFor(() => expect(a.app.vaultList).not.toBeNull());
    expect(a.app.filter.areas).toEqual([]);
    // What is saved is left alone: it may be the filter another tab made for "native" a moment ago.
    expect(JSON.parse(other.get('tasks-desktop.filter') ?? '{}')).toMatchObject({ areas: ['only-in-native'], vault: 'native' });

    // An older memory names no vault: it is kept, and is now the filter of "main".
    const older = new Map([['tasks-desktop.filter', JSON.stringify({ areas: ['kept'] })]]);
    const b = make({ token: 't', prefs: older });
    await b.app.start(null);
    b.app.stop();
    await vi.waitFor(() => expect(b.app.vaultList).not.toBeNull());
    expect(b.app.filter.areas).toEqual(['kept']);
    expect(JSON.parse(older.get('tasks-desktop.filter') ?? '{}')).toMatchObject({ areas: ['kept'], vault: 'main' });

    // The filter of the vault that is read stays.
    const same = new Map([['tasks-desktop.filter', JSON.stringify({ areas: ['mine'], vault: 'main' })]]);
    const c = make({ token: 't', prefs: same });
    await c.app.start(null);
    c.app.stop();
    await vi.waitFor(() => expect(c.app.vaultList).not.toBeNull());
    expect(c.app.filter.areas).toEqual(['mine']);
  });

  it('puts no list on the page before the hub has named its vault when the memory names another one', async () => {
    // Red before the fix: the list was drawn at once and the filter of the other vault was put on its tasks ("0 of N")
    // until the vault was named a moment later.
    const prefs = new Map([['tasks-desktop.filter', JSON.stringify({ areas: ['only-in-native'], vault: 'native' })]]);
    const m = make({ token: 't', prefs });
    let release!: () => void;
    m.hub.holdVaults = new Promise<void>((resolve) => (release = resolve));
    const starting = m.app.start(null);
    await vi.waitFor(() => expect(m.hub.snapshotCalls.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(m.hub.vaultsCalls).toBeGreaterThan(0));
    expect(m.app.tasks).toEqual([]);
    release();
    await starting;
    m.app.stop();
    expect(m.app.filter.areas).toEqual([]);
    expect(m.app.shown.map((t) => t.id)).toEqual(['pub/a']);
  });

  it('keeps the remembered filter when the hub has no list of vaults to name one', async () => {
    const prefs = new Map([['tasks-desktop.filter', JSON.stringify({ areas: ['mine'], vault: 'main' })]]);
    const m = make({ token: 't', prefs });
    m.hub.vaultDoc = null;
    await m.app.start(null);
    m.app.stop();
    await vi.waitFor(() => expect(m.hub.vaultsCalls).toBeGreaterThan(0));
    expect(m.app.filter.areas).toEqual(['mine']);
  });

  it('does not take the filter over from a stale tab either: a page that learns of another vault empties its own filter and the words', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    m.app.stop();
    await vi.waitFor(() => expect(m.app.vaultList?.active).toBe('main'));
    m.app.filter = { ...m.app.filter, areas: ['of-main'] };
    m.app.setQuery('words');
    // The hub reads "native" now (chosen in another tab); the other tab saved a filter for it.
    const saved = JSON.stringify({ areas: ['of-native'], vault: 'native' });
    m.prefs.set('tasks-desktop.filter', saved);
    m.hub.vaultDoc = { ...(m.hub.vaultDoc as VaultList), active: 'native' };
    await m.app.loadVaults();
    expect(m.app.filter.areas).toEqual([]);
    expect(m.app.filter.query).toBe('');
    // Nothing of the other tab's filter was overwritten.
    expect(m.prefs.get('tasks-desktop.filter')).toBe(saved);
  });

  it('is remembered without the search words, and read back from the prefs', async () => {
    const { app, prefs } = make({ token: 't' });
    app.filter = { ...app.filter, statuses: ['doing'], ranges: { prio: { max: { label: '2', n: 2 } } } };
    app.setQuery('hello');
    expect(JSON.parse(prefs.get('tasks-desktop.filter') ?? '{}')).toMatchObject({
      statuses: ['doing'],
      ranges: { prio: { max: { label: '2', n: 2 } } },
    });
    expect(prefs.get('tasks-desktop.filter')).not.toContain('hello');
    const again = make({ token: 't', prefs });
    expect(again.app.filter.statuses).toEqual(['doing']);
    expect(again.app.filter.ranges.prio?.max?.n).toBe(2);
    expect(again.app.filter.query).toBe('');
    again.app.resetFilter();
    expect(JSON.parse(prefs.get('tasks-desktop.filter') ?? '{}').statuses).toEqual([]);
  });

  it('narrows the inbox as it narrows the list', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot([
      task('pub/a', { prio: 1, effort: 'S', actor: 'me', actor_written: true }),
      task('pub/b', { prio: 3 }),
      task('pub/c', { prio: 2 }),
    ]);
    await m.app.start(null);
    m.app.stop();
    expect(m.app.inbox.map((t) => t.id)).toEqual(['pub/b', 'pub/c']);
    m.app.filter = { ...m.app.filter, ranges: { prio: { min: { label: '3', n: 3 } } } };
    expect(m.app.inbox.map((t) => t.id)).toEqual(['pub/b']);
  });
});

describe('the order of the list', () => {
  const three = [task('pub/a'), task('pub/b'), task('pub/c')];

  it('shows the plan order until another is chosen, then the order of the engine, and remembers the choice', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    m.hub.orders.set('roi', ['pub/c', 'pub/a', 'pub/b']);
    await m.app.start(null);
    expect(m.app.shown.map((t) => t.id)).toEqual(['pub/a', 'pub/b', 'pub/c']);
    m.app.setSort('roi');
    await vi.waitFor(() => expect(m.app.shown.map((t) => t.id)).toEqual(['pub/c', 'pub/a', 'pub/b']));
    expect(m.prefs.get('tasks-desktop.sort')).toBe('roi');
    m.app.setSort('default');
    expect(m.app.shown.map((t) => t.id)).toEqual(['pub/a', 'pub/b', 'pub/c']);
    m.app.stop();
  });

  it('takes the remembered order when the list arrives', async () => {
    const prefs = new Map([['tasks-desktop.sort', 'severity']]);
    const m = make({ token: 't', prefs });
    m.hub.doc = snapshot(three);
    m.hub.orders.set('severity', ['pub/b', 'pub/c', 'pub/a']);
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.shown.map((t) => t.id)).toEqual(['pub/b', 'pub/c', 'pub/a']));
    m.app.stop();
  });

  it('goes back to the plan order, and says so, when the engine refuses the word', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    m.app.setSort('frecency');
    await vi.waitFor(() => expect(m.app.sort).toBe('default'));
    expect(m.app.shown.map((t) => t.id)).toEqual(['pub/a', 'pub/b', 'pub/c']);
    expect(m.prefs.get('tasks-desktop.sort')).toBe('default');
    m.app.stop();
  });

  describe('the ranges of the fields', () => {
    it('are asked once and replace the defaults the form starts with', async () => {
      const m = make({ token: 't' });
      m.hub.doc = snapshot([task('pub/a')]);
      m.hub.enumsDoc = { kind: ['feature', 'novelty'], effort: ['S', 'M', '<n>d'], value: [1, 2] };
      expect(m.app.ranges.kinds).toContain('research');
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.ranges.kinds).toEqual(['feature', 'novelty']));
      expect(m.app.ranges.efforts).toEqual(['S', 'M']);
      expect(m.app.ranges.values).toEqual([1, 2]);
      await m.app.refresh();
      await m.app.refresh();
      expect(m.hub.enumsCalls).toBe(1);
      m.app.stop();
    });

    it('a status, a priority and a who the engine names are offered, a word without a text as it is', async () => {
      const m = make({ token: 't' });
      m.hub.doc = snapshot([task('pub/a', { status: 'open', etag: 'e1' })]);
      m.hub.enumsDoc = { status: ['open', 'doing', 'review'], prio: [1, 2, 3, 4], actor: ['me', 'bot'] };
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.ranges.statuses).toContain('review'));
      m.app.select('pub/a');
      const actions = paletteActions(m.app);
      const review = actions.find((a) => a.key === 'task.status.review');
      // No text for `review`: the word of the engine, never an empty place.
      expect(review?.label).toBe(translate(m.app.lang, 'palette.status', { status: 'review' }));
      expect(actions.some((a) => a.key === 'task.prio.4')).toBe(true);
      // The statuses the engine does not name are not offered (parked is a default of the page only).
      expect(actions.some((a) => a.key === 'task.status.parked')).toBe(false);
      // A status that is no column of the board is a field: one set, not a drop.
      await review?.run();
      await vi.waitFor(() => expect(m.hub.sent.at(-1)?.ops[0]).toMatchObject({ op: 'set', id: 'pub/a', patch: { status: 'review' } }));
      expect(m.app.ranges.actors).toEqual(['me', 'bot']);
      m.app.stop();
    });

    it('stay the defaults when the hub or the engine cannot say', async () => {
      const m = make({ token: 't' });
      m.hub.doc = snapshot([task('pub/a')]);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.hub.enumsCalls).toBe(1));
      expect(m.app.ranges.kinds).toContain('research');
      expect(m.app.ranges.values).toEqual([1, 2, 3, 4, 5]);
      m.app.stop();
    });
  });

  describe('the lists of the engine', () => {
    const three = [task('pub/a', { status: 'open' }), task('pub/b', { status: 'doing' }), task('pub/c', { status: 'doing' })];
    const doc = (lists: unknown[]) => ({ kind: 'tasks.lists', lists, notes: [] });
    const entry = (name: string, options: Record<string, unknown>) => ({ name, source: 'saved', summary: name, options });

    it('asks once and shows what the engine has, next to the lists of the page', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      m.hub.doc = snapshot(three);
      m.hub.engineListDoc = doc([entry('E1', { status: 'doing' })]);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.engineLists.map((l) => l.name)).toEqual(['E1']));
      await m.app.refresh();
      await m.app.refresh();
      expect(m.hub.listsCalls).toBe(1);
      m.app.stop();
    });

    it('applies the filter and the order, keeps the search words, and tells what it could not say', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      m.hub.doc = snapshot(three);
      m.hub.orders.set('roi', ['pub/c', 'pub/b', 'pub/a']);
      m.hub.engineListDoc = doc([entry('E1', { status: 'doing', sort: 'roi', stale: '30' })]);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.engineLists).toHaveLength(1));
      m.app.filter = { ...m.app.filter, query: 'typed' };
      m.app.applyEngineList('E1');
      expect(m.app.filter.statuses).toEqual(['doing']);
      expect(m.app.filter.query).toBe('typed');
      expect(m.app.sort).toBe('roi');
      expect(m.app.toast).toMatchObject({ kind: 'error' });
      expect(m.app.toast?.text).toContain('stale: 30');
      // It is not one of the page's lists: nothing is saved by it.
      expect(m.app.lists).toEqual([]);
      m.app.stop();
    });

    it('applies readiness and a quick win as the engine means them, with the quick wins of the snapshot', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      const withEstimate = snapshot(three);
      (withEstimate as unknown as { estimate: { quick_wins: string[] } }).estimate = { quick_wins: ['pub/b'] };
      m.hub.doc = withEstimate;
      m.hub.engineListDoc = doc([
        entry('QW', { quick_win: true, readiness: 'ready' }),
      ]);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.engineLists).toHaveLength(1));
      m.app.applyEngineList('QW');
      expect(m.app.toast).toBeNull();
      expect(m.app.filter.quickWin).toBe(true);
      expect(m.app.filter.fields.state).toEqual(['ready', 'decision']);
      // Only what the engine counted as a quick win is shown (and is in one of the states).
      expect(m.app.shown.map((t) => t.id)).toEqual([]);
      m.app.filter = { ...m.app.filter, fields: {} };
      expect(m.app.shown.map((t) => t.id)).toEqual(['pub/b']);
      m.app.stop();
    });

    it('shows a list that sums up by area where the sums are, with its areas and missing fields; without list_query stays', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists', 'list_query'];
      m.hub.doc = snapshot([...three, task('lib/d', { status: 'open', prio: 1 })]);
      m.hub.engineListDoc = doc([entry('Sums', { area: 'pub,lib', missing: 'prio', group_by: 'area' })]);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.engineLists).toHaveLength(1));
      m.app.setView('list');
      m.app.applyEngineList('Sums');
      expect(m.app.toast).toBeNull();
      expect(m.app.filter.areas).toEqual(['pub', 'lib']);
      expect(m.app.filter.missing).toEqual(['prio']);
      expect(m.app.view).toBe('statsareas');
      expect(m.app.shown.map((t) => t.id)).toEqual(['pub/a', 'pub/b', 'pub/c']);
      m.app.stop();
      const older = make({ token: 't' });
      older.hub.capabilities = ['lists'];
      older.hub.doc = snapshot(three);
      older.hub.engineListDoc = doc([entry('Sums', { group_by: 'area' })]);
      await older.app.start(null);
      await vi.waitFor(() => expect(older.app.engineLists).toHaveLength(1));
      older.app.setView('list');
      older.app.applyEngineList('Sums');
      expect(older.app.view).toBe('list');
      older.app.stop();
    });

    it('names a quick win when the snapshot has no figure of the engine for it', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      m.hub.doc = snapshot(three);
      m.hub.engineListDoc = doc([entry('QW', { quick_win: true })]);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.engineLists).toHaveLength(1));
      m.app.applyEngineList('QW');
      expect(m.app.filter.quickWin).toBe(false);
      expect(m.app.toast?.text).toContain('quick_win');
      m.app.stop();
    });

    it('shows none, quietly, when the hub or the engine has no lists', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      m.hub.doc = snapshot(three);
      await m.app.start(null);
      await vi.waitFor(() => expect(m.hub.listsCalls).toBe(1));
      expect(m.app.engineLists).toEqual([]);
      m.app.applyEngineList('nothing');
      expect(m.app.toast).toBeNull();
      m.app.stop();
      const without = make({ token: 't' });
      without.hub.capabilities = ['reorder'];
      without.hub.doc = snapshot(three);
      without.hub.engineListDoc = doc([entry('E1', {})]);
      await without.app.start(null);
      expect(without.hub.listsCalls).toBe(0);
      without.app.stop();
    });
  });

  describe('named lists', () => {
    const three = [task('pub/a', { status: 'open' }), task('pub/b', { status: 'doing' }), task('pub/c', { status: 'doing' })];

    it('keeps the filter, its search words and the order under a name, shows them again later, and remembers them across a reload', async () => {
      const prefs = new Map<string, string>();
      const m = make({ token: 't', prefs });
      m.hub.doc = snapshot(three);
      m.hub.orders.set('roi', ['pub/c', 'pub/b', 'pub/a']);
      await m.app.start(null);
      m.app.filter = { ...m.app.filter, statuses: ['doing'], query: 'pub' };
      m.app.setSort('roi');
      expect(m.app.saveList('  Doing   by return ')).toBe('saved');
      expect(m.app.lists.map((l) => l.name)).toEqual(['Doing by return']);
      expect(m.app.shownList?.name).toBe('Doing by return');
      // Another filter, other search words and the plan order, then the list brings all of them back.
      m.app.filter = { ...m.app.filter, statuses: [], query: 'typed' };
      m.app.setSort('default');
      expect(m.app.shownList).toBeUndefined();
      m.app.applyList('Doing by return');
      expect(m.app.filter.statuses).toEqual(['doing']);
      expect(m.app.filter.query).toBe('pub');
      expect(m.app.sort).toBe('roi');
      expect(m.app.shownList?.name).toBe('Doing by return');
      m.app.stop();
      // A new page reads the memory.
      const again = make({ token: 't', prefs });
      again.hub.doc = snapshot(three);
      await again.app.start(null);
      expect(again.app.lists.map((l) => l.name)).toEqual(['Doing by return']);
      again.app.stop();
    });

    it('keeps nothing before the hub has named its vault, and keeps it under the name after', async () => {
      const prefs = new Map<string, string>();
      const m = make({ token: 't', prefs });
      m.hub.doc = snapshot(three);
      m.hub.vaultDoc = { active: 'work', vaults: [{ name: 'work', label: 'work', main: true }] };
      // The page has not started: the vault is not known.
      expect(m.app.saveList('Early')).toBe('wait');
      expect(m.app.toast).toMatchObject({ kind: 'error' });
      expect(prefs.get('tasks-desktop.lists')).toBeUndefined();
      await m.app.start(null);
      expect(m.app.saveList('Later')).toBe('saved');
      expect(JSON.parse(prefs.get('tasks-desktop.lists') ?? '{}')).toHaveProperty('work');
      expect(JSON.parse(prefs.get('tasks-desktop.lists') ?? '{}')['']).toBeUndefined();
      m.app.stop();
    });

    it('says that the hub does not answer for the vaults, keeps nothing, and keeps the list once it does', async () => {
      const prefs = new Map<string, string>();
      const m = make({ token: 't', prefs });
      m.hub.doc = snapshot(three);
      m.hub.vaultsFailWith = 500;
      m.hub.vaultDoc = { active: 'work', vaults: [{ name: 'work', label: 'work', main: true }] };
      await m.app.start(null);
      expect(m.app.vaultsFailed).toBe(true);
      expect(m.app.saveList('Early')).toBe('wait');
      expect(m.app.toast?.text).toBe(translate(m.app.lang, 'lists.wait_failed'));
      expect(prefs.get('tasks-desktop.lists')).toBeUndefined();
      // The hub recovers: the next read asks again and the vault is known.
      m.hub.vaultsFailWith = null;
      m.hub.doc = snapshot(three, 'rev:2');
      await m.app.refresh();
      expect(m.app.vaultsFailed).toBe(false);
      expect(m.app.saveList('Later')).toBe('saved');
      expect(JSON.parse(prefs.get('tasks-desktop.lists') ?? '{}')).toHaveProperty('work');
      m.app.stop();
    });

    it('refuses a name it cannot keep, and says so', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      m.hub.doc = snapshot(three);
      await m.app.start(null);
      expect(m.app.saveList('   ')).toBe('bad_name');
      expect(m.app.toast).toMatchObject({ kind: 'error' });
      expect(m.app.lists).toEqual([]);
      m.app.stop();
    });

    it('forgets a list when it is deleted, and leaves the others', async () => {
      const prefs = new Map<string, string>();
      const m = make({ token: 't', prefs });
      m.hub.doc = snapshot(three);
      await m.app.start(null);
      m.app.saveList('One');
      m.app.filter = { ...m.app.filter, statuses: ['open'] };
      m.app.saveList('Two');
      m.app.deleteList('One');
      expect(m.app.lists.map((l) => l.name)).toEqual(['Two']);
      m.app.deleteList('Two');
      expect(prefs.get('tasks-desktop.lists')).toBe('{}');
      m.app.deleteList('nothing');
      m.app.stop();
    });

    it('keeps the lists of one vault out of another', async () => {
      const prefs = new Map<string, string>([
        ['tasks-desktop.lists', JSON.stringify({ work: [{ name: 'Work only', filter: '{}', sort: 'default' }] })],
      ]);
      const m = make({ token: 't', prefs });
      m.hub.doc = snapshot(three);
      m.hub.vaultDoc = { active: 'home', vaults: [{ name: 'home', label: 'home', main: true }] };
      await m.app.start(null);
      expect(m.app.lists).toEqual([]);
      m.app.stop();
      const work = make({ token: 't', prefs });
      work.hub.doc = snapshot(three);
      work.hub.vaultDoc = { active: 'work', vaults: [{ name: 'work', label: 'work', main: true }] };
      await work.app.start(null);
      expect(work.app.lists.map((l) => l.name)).toEqual(['Work only']);
      work.app.stop();
    });
  });

  describe('the lists in the palette', () => {
    it('offers one entry for each list, the own ones and the ones of the engine, and applies them (a saved filter in the open view)', async () => {
      const m = make({ token: 't' });
      m.hub.capabilities = ['lists'];
      m.hub.doc = snapshot([task('pub/a', { status: 'open' }), task('pub/b', { status: 'doing' })]);
      m.hub.engineListDoc = {
        kind: 'tasks.lists',
        notes: [],
        lists: [{ name: 'E1', source: 'builtin', summary: 'E1 summary', options: { status: 'doing' } }],
      };
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.engineLists).toHaveLength(1));
      m.app.filter = { ...m.app.filter, statuses: ['open'] };
      m.app.saveList('Mine');
      m.app.resetFilter();
      const actions = paletteActions(m.app);
      const own = actions.find((a) => a.key === 'list.mine.Mine');
      const engine = actions.find((a) => a.key === 'list.engine.E1');
      expect(own?.label).toBe(translate(m.app.lang, 'palette.list', { name: 'Mine' }));
      expect(engine?.label).toBe(translate(m.app.lang, 'palette.list_engine', { name: 'E1' }));
      expect(engine?.hint).toBe('E1 summary');
      // A saved filter is loaded in the view that is open: the statistics stay the statistics.
      m.app.setView('stats');
      await own?.run();
      expect(m.app.filter.statuses).toEqual(['open']);
      expect(m.app.view).toBe('stats');
      m.app.setView('today');
      await engine?.run();
      expect(m.app.filter.statuses).toEqual(['doing']);
      expect(m.app.view).toBe('list');
      m.app.stop();
    });

    it('offers none when there are no lists', async () => {
      const m = make({ token: 't' });
      m.hub.doc = snapshot([task('pub/a')]);
      await m.app.start(null);
      expect(paletteActions(m.app).some((a) => a.key.startsWith('list.'))).toBe(false);
      m.app.stop();
    });
  });
});

describe('the saved views', () => {
  const view = (id: string, extra: Partial<View> = {}): View =>
    ({
      id,
      area: id.split('/')[0]!,
      title: `View ${id}`,
      display: 'columns',
      group_by: 'status',
      collapsed: [],
      select: emptySelect(),
      etag: `etag-${id}`,
      ...extra,
    }) as View;
  const made = (caps: string[] = ['views', 'groupings'], prefs?: Map<string, string>) => {
    const m = make({ token: 't', ...(prefs ? { prefs } : {}) });
    m.hub.capabilities = [...m.hub.capabilities!, ...caps];
    m.hub.doc = snapshot([task('pub/a', { status: 'open', etag: 'e1' }), task('pub/b', { status: 'doing', tags: ['ui'] })]);
    return m;
  };
  const last = (m: ReturnType<typeof make>) => m.hub.sent.at(-1)!.ops;
  const form = (): ViewForm => ({ title: 'Mine', display: 'columns', group_by: 'status', collapsed: [], select: emptySelect() });

  /** A view opened in its tab, with the groupings it is drawn with read. */
  async function opened(m: ReturnType<typeof made>, id: string) {
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.list.some((v) => v.id === id)).toBe(true));
    m.app.openView(id);
    await vi.waitFor(() => expect(m.app.viewsState.groupingsShown).not.toBeNull());
    // The classes of the areas come a moment after the list.
    await new Promise((r) => setTimeout(r, 10));
  }

  it('name no plan of a private area as a group, and print the groups in the words the view shows', async () => {
    const m = made();
    m.hub.doc = snapshot([task('pub/a', { status: 'open', plan: 'priv/secret-plan' }), task('pub/b', { status: 'doing', plan: 'pub/open-plan' })]);
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    const fields = [
      { field: 'status', values: ['doing', 'open'], truncated: false, writable: true, value_type: 'string', mode: 'set' },
      { field: 'plan', values: ['priv/secret-plan', 'pub/open-plan'], truncated: false, writable: true, value_type: 'string', mode: 'set' },
    ];
    m.hub.groupings = async () => ({ kind: 'tasks.groupings', rev: m.hub.doc.rev, fields }) as unknown as Groupings;
    m.hub.viewList = [view('pub/by-plan', { group_by: 'plan' }), view('pub/by-status', { group_by: 'status' })];
    await opened(m, 'pub/by-plan');
    const { rows, printRows } = m.app.exportRows();
    const privatePlan = translate('de', 'export.private_plan');
    expect(rows.map((r) => `${r.group} ${r.task.id}`)).toEqual([`${privatePlan} pub/a`, 'pub/open-plan pub/b']);
    expect(printRows.map((r) => r.group)).toEqual([privatePlan, 'pub/open-plan']);
    expect(JSON.stringify(m.app.exportTasks('json'))).not.toContain('secret');
    // By status: a file keeps the engine's word, the page for the printer says the view's.
    m.app.openView('pub/by-status');
    const byStatus = m.app.exportRows();
    expect(byStatus.rows.map((r) => r.group)).toEqual(['doing', 'open']);
    expect(byStatus.printRows.map((r) => r.group)).toEqual([translate('de', 'status.doing'), translate('de', 'status.open')]);
    m.app.stop();
  });

  it('name no plan of a private area as a group of a view grouped by touches', async () => {
    const m = made();
    // A task of a public area may play into a plan kept in a private one.
    m.hub.doc = {
      ...snapshot([
        task('pub/a', { status: 'open', touches: ['priv/secret-plan', 'pub/open-plan'] }),
        task('pub/b', { status: 'doing', touches: ['pub/open-plan'] }),
      ]),
      plans: [{ id: 'pub/open-plan', title: 'Open plan', areas: [], phase_order: [], valid: true, etag: 'sha256:plan' }],
    } as Snapshot;
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    const fields = [
      {
        field: 'touches',
        values: ['priv/secret-plan', 'pub/open-plan'],
        truncated: false,
        writable: true,
        value_type: 'string',
        mode: 'set',
        multi: true,
      },
    ];
    m.hub.groupings = async () => ({ kind: 'tasks.groupings', rev: m.hub.doc.rev, fields }) as unknown as Groupings;
    m.hub.viewList = [view('pub/by-touches', { group_by: 'touches' })];
    await opened(m, 'pub/by-touches');
    const { rows, printRows } = m.app.exportRows();
    const privatePlan = translate('de', 'export.private_plan');
    expect(rows.map((r) => r.group).toSorted()).toEqual([privatePlan, 'pub/open-plan', 'pub/open-plan'].toSorted());
    // For the printer, a plan the snapshot knows by its title.
    expect(printRows.map((r) => r.group).toSorted()).toEqual([privatePlan, 'Open plan', 'Open plan'].toSorted());
    for (const format of ['json', 'csv', 'markdown'] as const) expect(JSON.stringify(m.app.exportTasks(format))).not.toContain('secret');
    m.app.stop();
  });

  it('name no project of a private area as a group, and print a project by its title', async () => {
    const m = made();
    m.hub.doc = {
      ...snapshot([task('pub/a', { status: 'open', project: 'priv/secret-proj' }), task('pub/b', { status: 'doing', plan: 'pub/app' })]),
      plans: [{ id: 'pub/app', title: 'App', areas: [], phase_order: [], valid: true, etag: 'sha256:plan', project: 'pub/open-proj' }],
      projects: [
        {
          id: 'pub/open-proj',
          title: 'Open project',
          areas: [],
          phase_order: [],
          valid: true,
          etag: 'sha256:proj',
          plans: [],
          rollup: { plans_total: 0, plans_done: 0, plans_parked: 0, tasks_open: 0, tasks_done: 0, own_open: 0, days_open: 0 },
        },
      ],
    } as Snapshot;
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    const fields = [{ field: 'project', values: ['priv/secret-proj', 'pub/open-proj'], truncated: false, writable: false, value_type: 'string' }];
    m.hub.groupings = async () => ({ kind: 'tasks.groupings', rev: m.hub.doc.rev, fields }) as unknown as Groupings;
    m.hub.viewList = [view('pub/by-project', { group_by: 'project' })];
    await opened(m, 'pub/by-project');
    const { rows, printRows } = m.app.exportRows();
    const privateProject = translate('de', 'export.private_project');
    expect(rows.map((r) => `${r.group} ${r.task.id}`)).toEqual([`${privateProject} pub/a`, 'pub/open-proj pub/b']);
    expect(printRows.map((r) => r.group)).toEqual([privateProject, 'Open project']);
    for (const format of ['json', 'csv', 'markdown'] as const) expect(JSON.stringify(m.app.exportTasks(format))).not.toContain('secret');
    m.app.stop();
  });

  it('export their groups, as the view draws them, the group of no value named', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine', { group_by: 'tags' })];
    await opened(m, 'pub/mine');
    const { view: name, rows } = m.app.exportRows();
    expect(name).toBe('view-mine');
    expect(rows.map((r) => `${r.group} ${r.task.id}`)).toEqual(['ui pub/b', `${translate('de', 'views.none')} pub/a`]);
    m.app.stop();
  });

  it('export a matrix cell by cell, the column as the group and the row beside it', async () => {
    const m = made();
    m.hub.viewList = [view('pub/grid', { display: 'matrix', group_by: 'status', group_by2: 'tags' })];
    await opened(m, 'pub/grid');
    const rows = m.app.exportRows().rows.map((r) => `${r.row} | ${r.group} | ${r.task.id}`);
    // The rows are the second field (tags), the columns the first (status): as the view draws them.
    expect(rows).toEqual(['ui | doing | pub/b', `${translate('de', 'views.none')} | open | pub/a`]);
    m.app.stop();
  });

  it('export nothing where the view draws only a note, and a view of a private area is not named', async () => {
    const m = made();
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'priv', data_class: 'private' },
    ];
    m.hub.viewList = [view('pub/half', { display: 'matrix', group_by: 'status' }), view('priv/secret-view'), view('pub/odd', { group_by: 'nope' as View['group_by'] })];
    await opened(m, 'pub/half');
    expect(m.app.exportRows().rows).toEqual([]);
    m.app.openView('pub/odd');
    expect(m.app.exportRows().rows).toEqual([]);
    m.app.openView('priv/secret-view');
    const { view: name, rows } = m.app.exportRows();
    expect(name).toBe('view');
    expect(rows.length).toBeGreaterThan(0);
    m.app.stop();
  });

  it('are the only tab besides the list, the board and the plan with an export, and only with a view open', async () => {
    const m = made();
    await m.app.start(null);
    const exports = () => paletteActions(m.app).some((a) => a.key.startsWith('export.'));
    m.app.setView('today');
    expect([m.app.exportable, exports()]).toEqual([false, false]);
    m.app.setView('inbox');
    expect(m.app.exportable).toBe(false);
    m.app.setView('views');
    expect(m.app.exportable).toBe(false);
    for (const tab of ['list', 'board', 'plan'] as const) {
      m.app.setView(tab);
      expect([tab, m.app.exportable, exports()]).toEqual([tab, true, true]);
    }
    m.app.stop();
  });

  it('are forgotten when the session is lost', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.list.map((v) => v.id)).toEqual(['pub/mine']));
    m.hub.onUnauthorized();
    // The page asks the hub who it is before it lets go (a new hub is not a lost session): one answer later.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(m.app.viewsState.doc).toBeNull();
    expect(m.app.viewsState.groupings).toBeNull();
  });

  it('are read at the start, not again for a change of the tasks elsewhere, and on the tab when the vault changed', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.list.map((v) => v.id)).toEqual(['pub/mine']));
    m.hub.doc = { ...m.hub.doc, digest: 'other digest' } as Snapshot;
    await m.app.refresh();
    await m.app.refresh();
    expect(m.hub.viewsCalls).toBe(1);
    // A change of the tasks while another tab is shown: no read in front of the next write.
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:2');
    await m.app.refresh();
    await new Promise((r) => setTimeout(r, 5));
    expect(m.hub.viewsCalls).toBe(1);
    // Entering the tab reads what changed meanwhile; on the tab a change of the vault reads them again.
    m.app.setView('views');
    await vi.waitFor(() => expect(m.hub.viewsCalls).toBe(2));
    m.app.setView('list');
    m.app.setView('views');
    expect(m.hub.viewsCalls).toBe(2);
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:3');
    await m.app.refresh();
    await vi.waitFor(() => expect(m.hub.viewsCalls).toBe(3));
    m.app.stop();
  });

  it('are not asked of an engine that keeps none, and its tab is not there', async () => {
    const m = made([]);
    await m.app.start(null);
    m.app.setView('views');
    expect(m.app.view).not.toBe('views');
    await m.app.refresh();
    expect(m.hub.viewsCalls).toBe(0);
    expect(paletteActions(m.app).some((a) => a.key === 'go.views')).toBe(false);
    m.app.stop();
  });

  it('are drawn with the groupings of the state shown, asked once per state; an answer of a state gone by is not kept', async () => {
    const m = made();
    await m.app.start(null);
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsNow?.rev).toBe('rev:1'));
    m.app.setView('list');
    m.app.setView('views');
    expect(m.hub.groupingsCalls).toBe(1);
    // The vault changed, and the engine answers for a state that is gone by already.
    m.hub.groupingsRev = 'rev:old';
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(m.hub.groupingsCalls).toBe(2));
    await new Promise((r) => setTimeout(r, 5));
    expect(m.app.viewsState.groupings?.rev).toBe('rev:1');
    expect(m.app.viewsState.groupingsNow).toBeNull();
    m.app.stop();
  });

  it('the first groupings are kept even for a state gone by: the board has the fields of its bar (not the current ones)', async () => {
    const m = made(['views', 'groupings', 'reorder']);
    await m.app.start(null);
    // The vault changes while the board asks (a view written elsewhere): the answer is for the state before.
    m.hub.groupingsRev = 'rev:old';
    m.app.setView('board');
    await vi.waitFor(() => expect(m.hub.groupingsCalls).toBe(1));
    await vi.waitFor(() => expect(m.app.viewsState.groupingsShown?.rev).toBe('rev:old'));
    expect(m.app.viewsState.groupingsNow).toBeNull();
    // The tab of the views asks again and takes the answer of the state shown.
    m.hub.groupingsRev = null;
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsNow?.rev).toBe('rev:1'));
    m.app.stop();
  });

  it('ask for the groupings once while the answer is on its way', async () => {
    const m = made();
    await m.app.start(null);
    let release!: () => void;
    m.hub.groupingsHold = [new Promise<void>((r) => (release = r))];
    m.app.setView('views');
    m.app.setView('list');
    m.app.setView('views');
    expect(m.hub.groupingsCalls).toBe(1);
    release();
    await vi.waitFor(() => expect(m.app.viewsState.groupingsNow).not.toBeNull());
    m.app.stop();
  });

  it('a view made goes to its area and is the one shown; undo deletes it on the version made', async () => {
    const m = made();
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.hubAreas).toHaveLength(1));
    const before = m.hub.viewsCalls;
    m.hub.viewList = [view('pub/other'), view('pub/made-view')];
    expect(await m.app.viewsState.create('pub', form())).toBe(true);
    expect(last(m)).toEqual([{ op: 'view_save', area: 'pub', view: form() }]);
    // Read again after the write: the snapshot does not hold the views.
    expect(m.hub.viewsCalls).toBe(before + 1);
    expect(m.app.viewsState.open?.id).toBe('pub/made-view');
    expect(m.prefs.get('tasks-desktop.view-open')).toBe('pub/made-view');
    await m.app.undo();
    expect(last(m)).toEqual([{ op: 'view_delete', id: 'pub/made-view', if_match: 'v-made' }]);
    m.app.stop();
  });

  it('a view written here is read once after the write, and no other document is asked again (views_rev, not rev)', async () => {
    const m = made(['views', 'groupings', 'links']);
    m.hub.doc = { ...snapshot(m.hub.doc.tasks), views_rev: 'rev:aaaaa1', digest: 'd1' } as Snapshot;
    await m.app.start(null);
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsNow).not.toBeNull());
    await vi.waitFor(() => expect(m.app.linksNow).not.toBeNull());
    const [views, links, groupings] = [m.hub.viewsCalls, m.hub.linksCalls, m.hub.groupingsCalls];
    // The engine writes the file: the snapshot after it has a new views_rev and digest, the same rev.
    const ops = m.hub.ops.bind(m.hub);
    m.hub.ops = async (request) => {
      m.hub.doc = { ...m.hub.doc, views_rev: 'rev:aaaaa2', digest: 'd2' } as Snapshot;
      return ops(request);
    };
    m.hub.viewList = [view('pub/made-view')];
    expect(await m.app.viewsState.create('pub', form())).toBe(true);
    await new Promise((r) => setTimeout(r, 10));
    expect(m.hub.viewsCalls).toBe(views + 1);
    expect([m.hub.linksCalls, m.hub.groupingsCalls]).toEqual([links, groupings]);
    m.app.stop();
  });

  it('a view written here is read after the write even when the snapshot does not show it yet, and not again on its event', async () => {
    const m = made(['views', 'groupings', 'links']);
    m.hub.doc = { ...snapshot(m.hub.doc.tasks), views_rev: 'rev:ccccc1', digest: 'd1' } as Snapshot;
    m.hub.viewsRev = 'rev:ccccc1';
    await m.app.start(null);
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsNow).not.toBeNull());
    const views = m.hub.viewsCalls;
    // The engine wrote the file; the hub reads the vault again only on the event, after the answer.
    m.hub.viewList = [view('pub/made-view')];
    m.hub.viewsRev = 'rev:ccccc2';
    expect(await m.app.viewsState.create('pub', form())).toBe(true);
    expect(m.hub.viewsCalls).toBe(views + 1);
    expect(m.app.viewsState.list.map((v) => v.id)).toEqual(['pub/made-view']);
    // The event: the snapshot now names the views_rev the views were read at.
    m.hub.doc = { ...m.hub.doc, views_rev: 'rev:ccccc2', digest: 'd2' } as Snapshot;
    await m.app.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(m.hub.viewsCalls).toBe(views + 1);
    m.app.stop();
  });

  it('a read of the views that failed (a busy engine) is asked again on the next read of the list', async () => {
    const m = made(['views', 'groupings']);
    m.hub.doc = { ...snapshot(m.hub.doc.tasks), views_rev: 'rev:ddddd1', digest: 'd1' } as Snapshot;
    m.hub.viewsFail = 1;
    // The start reads the views once (for the palette and the menu), and the engine is busy.
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.failed).toBe(true));
    const views = m.hub.viewsCalls;
    m.hub.viewList = [view('pub/after-busy')];
    await m.app.refresh();
    await vi.waitFor(() => expect(m.app.viewsState.list.map((v) => v.id)).toEqual(['pub/after-busy']));
    expect(m.hub.viewsCalls).toBe(views + 1);
    m.app.stop();
  });

  it('a view changed outside (a new views_rev, the same rev) is read again while the views are shown, nothing else', async () => {
    const m = made(['views', 'groupings', 'links']);
    m.hub.doc = { ...snapshot(m.hub.doc.tasks), views_rev: 'rev:bbbbb1', digest: 'd1' } as Snapshot;
    await m.app.start(null);
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsNow).not.toBeNull());
    await vi.waitFor(() => expect(m.app.linksNow).not.toBeNull());
    const [views, links, groupings] = [m.hub.viewsCalls, m.hub.linksCalls, m.hub.groupingsCalls];
    m.hub.viewList = [view('pub/pulled')];
    m.hub.doc = { ...m.hub.doc, views_rev: 'rev:bbbbb2', digest: 'd2' } as Snapshot;
    await m.app.refresh();
    await vi.waitFor(() => expect(m.app.viewsState.list.map((v) => v.id)).toEqual(['pub/pulled']));
    expect(m.hub.viewsCalls).toBe(views + 1);
    expect([m.hub.linksCalls, m.hub.groupingsCalls]).toEqual([links, groupings]);
    // A read of the list with nothing changed asks no view again.
    await m.app.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(m.hub.viewsCalls).toBe(views + 1);
    m.app.stop();
  });

  it('an inverse delete of a view without the version it deletes offers no undo (the engine would refuse it)', async () => {
    const m = made();
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.hubAreas).toHaveLength(1));
    m.hub.viewList = [view('pub/made-view')];
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [
        { n: 1, op: 'view_save', id: 'pub/made-view', ok: true, outcome: 'created', changed_ids: [], inverse: { op: 'view_delete', id: 'pub/made-view' } },
      ],
    } as never;
    expect(await m.app.viewsState.create('pub', form())).toBe(true);
    expect(m.app.toast?.undo).toBeUndefined();
    const sent = m.hub.sent.length;
    await m.app.undo();
    expect(m.hub.sent.length).toBe(sent);
    m.app.stop();
  });

  it('a change is made on the version read, and undo saves the view as it was', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.open).not.toBeNull());
    const open = m.app.viewsState.open!;
    expect(await m.app.viewsState.save(open, { ...formOf(open), display: 'list' })).toBe(true);
    expect(last(m)).toEqual([{ op: 'view_save', id: 'pub/mine', view: { ...formOf(open), display: 'list' }, if_match: 'etag-pub/mine' }]);
    await m.app.undo();
    expect(last(m)).toEqual([
      { op: 'view_save', id: 'pub/mine', view: { title: 'Before', display: 'list', group_by: 'status' }, if_match: 'v-after' },
    ]);
    m.app.stop();
  });

  it('a view deleted on the version read comes back with undo', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.open).not.toBeNull());
    expect(await m.app.viewsState.remove(m.app.viewsState.open!)).toBe(true);
    expect(last(m)).toEqual([{ op: 'view_delete', id: 'pub/mine', if_match: 'etag-pub/mine' }]);
    await m.app.undo();
    expect(last(m)).toEqual([{ op: 'view_save', id: 'pub/mine', view: { title: 'Gone', display: 'columns', group_by: 'tags' } }]);
    m.app.stop();
  });

  it('folding a group keeps the fold in the view, and opening it takes it out', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine', { collapsed: ['doing'] })];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.open).not.toBeNull());
    const open = m.app.viewsState.open!;
    await m.app.viewsState.toggle(open, formOf(open), 'open');
    expect((last(m)[0] as { view: ViewForm }).view.collapsed).toEqual(['doing', 'open']);
    await m.app.viewsState.toggle(open, formOf(open), 'doing');
    expect((last(m)[0] as { view: ViewForm }).view.collapsed).toEqual([]);
    m.app.stop();
  });

  it('a write under way refuses another change of a view', async () => {
    const m = made();
    m.hub.viewList = [view('pub/mine')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.open).not.toBeNull());
    m.app.saving = true;
    expect(await m.app.viewsState.remove(m.app.viewsState.open!)).toBe(false);
    expect(m.hub.sent).toHaveLength(0);
    // Said, as on the board: not dropped without a word.
    expect(m.app.toast).toMatchObject({ kind: 'error', text: translate(m.app.lang, 'write.busy') });
    m.app.stop();
  });

  it('a choice of a view in the palette is remembered only for an area whose class may be kept', async () => {
    const m = made();
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'sec', data_class: 'private' },
    ];
    m.hub.viewList = [view('pub/one'), view('sec/two')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.hubAreas).toHaveLength(2));
    m.app.chose('action:view.sec/two');
    expect(m.prefs.get('tasks-desktop.frecency') ?? '').not.toContain('sec/two');
    m.app.chose('action:view.pub/one');
    expect(m.prefs.get('tasks-desktop.frecency')).toContain('pub/one');
    m.app.stop();
  });

  it('a tab of the views left open falls back to Today when the engine keeps no views', async () => {
    const m = made([], new Map([['tasks-desktop.view', 'views']]));
    expect(m.app.view).toBe('views');
    await m.app.start(null);
    expect(m.app.view).toBe('today');
    m.app.stop();
  });

  it('the groups stay drawn while the groupings of a newer state are asked for', async () => {
    const m = made();
    await m.app.start(null);
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsShown?.rev).toBe('rev:1'));
    let release!: () => void;
    m.hub.groupingsHold = [new Promise<void>((r) => (release = r))];
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:2');
    await m.app.refresh();
    await vi.waitFor(() => expect(m.hub.groupingsCalls).toBe(2));
    // The current ones are not there yet: the last ones stand in, never shown as those of the new state.
    expect(m.app.viewsState.groupingsNow).toBeNull();
    expect(m.app.viewsState.groupingsShown?.rev).toBe('rev:1');
    release();
    await vi.waitFor(() => expect(m.app.viewsState.groupingsShown?.rev).toBe('rev:2'));
    m.app.stop();
  });

  it('the open view is kept in the browser only for an area whose class may be kept there', async () => {
    const m = made();
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'sec', data_class: 'private' },
    ];
    m.hub.viewList = [view('pub/one'), view('sec/two')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.hubAreas).toHaveLength(2));
    m.app.openView('sec/two');
    expect(m.app.view).toBe('views');
    expect(m.app.viewsState.open?.id).toBe('sec/two');
    expect(m.prefs.get('tasks-desktop.view-open')).toBe('');
    m.app.openView('pub/one');
    expect(m.prefs.get('tasks-desktop.view-open')).toBe('pub/one');
    m.app.stop();
  });

  it('the page opens on the tab and the view it was left on', async () => {
    const prefs = new Map([
      ['tasks-desktop.view', 'views'],
      ['tasks-desktop.view-open', 'pub/two'],
    ]);
    const m = made(['views', 'groupings'], prefs);
    m.hub.viewList = [view('pub/one'), view('pub/two')];
    expect(m.app.view).toBe('views');
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.open?.id).toBe('pub/two'));
    // A view that is gone gives way to the first.
    m.app.viewsState.choose('pub/gone');
    expect(m.app.viewsState.open?.id).toBe('pub/one');
    m.app.stop();
  });

  it('show the tasks their selection names, found the way the list finds them', async () => {
    const m = made();
    await m.app.start(null);
    const ids = (select: Partial<View['select']>) =>
      m.app.tasksOfView(view('pub/x', { select: { ...emptySelect(), ...select } })).map((t) => t.id);
    expect(ids({})).toEqual(['pub/a', 'pub/b']);
    expect(ids({ statuses: ['doing'] })).toEqual(['pub/b']);
    expect(ids({ tags: ['ui'] })).toEqual(['pub/b']);
    expect(ids({ query: 'pub/a' })).toEqual(['pub/a']);
    m.app.stop();
  });

  describe('a task moved between the groups of a view', () => {
    const status: Grouping = { field: 'status', values: ['doing', 'blocked', 'open'], truncated: false, writable: true, value_type: 'string', mode: 'set' };
    const tags: Grouping = { field: 'tags', values: ['api', 'ui'], truncated: false, writable: true, value_type: 'string', mode: 'tags', multi: true };
    const state: Grouping = { field: 'state', values: ['ready', 'waiting'], truncated: false, writable: false, value_type: 'string' };
    const three = () => [
      task('pub/a', { status: 'open', etag: 'ea' }),
      task('pub/b', { status: 'open', etag: 'eb', tags: ['ui'] }),
      task('pub/c', { status: 'open', etag: 'ec' }),
    ];
    const ready = async () => {
      const m = made();
      m.hub.doc = snapshot(three());
      await m.app.start(null);
      return m;
    };

    it('writes the field the engine names, on the version shown, and can be taken back', async () => {
      const m = await ready();
      expect(await m.app.dropInView('pub/a', status, 'open', 'doing')).toBe(true);
      expect(last(m)).toEqual([{ op: 'set', id: 'pub/a', patch: { status: 'doing' }, if_match: 'ea' }]);
      expect(m.app.toast?.undo).toEqual([{ op: 'set', id: 'pub/a', patch: { status: 'open' }, if_match: 'e2' }]);
      m.app.stop();
    });

    it('in a matrix writes both fields in one set, and blocked asks for the blocker as on the board', async () => {
      const prio: Grouping = { field: 'prio', values: ['1', '2'], truncated: false, writable: true, value_type: 'number', mode: 'set' };
      const m = await ready();
      expect(await m.app.dropInMatrix('pub/a', prio, status, { row: '', column: 'open' }, { row: '1', column: 'doing' })).toBe(true);
      expect(last(m)).toEqual([{ op: 'set', id: 'pub/a', patch: { prio: 1, status: 'doing' }, if_match: 'ea' }]);
      // Into the column of blocked with nothing to wait for: the blocker is asked first, nothing is sent.
      const sent = m.hub.sent.length;
      expect(await m.app.dropInMatrix('pub/a', prio, status, { row: '', column: 'open' }, { row: '1', column: 'blocked' })).toBe(false);
      expect(m.app.blocking).toEqual({ id: 'pub/a' });
      expect(m.hub.sent).toHaveLength(sent);
      m.app.stop();
    });

    it('onto another area asks the engine first and moves only when confirmed, on the version shown', async () => {
      const area: Grouping = { field: 'area', values: ['pub', 'other'], truncated: false, writable: true, value_type: 'string', mode: 'move_area' };
      const m = made(['views', 'groupings', 'move_area', 'ops']);
      m.hub.doc = snapshot(three());
      await m.app.start(null);
      m.hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: true,
        results: [{ n: 1, op: 'move_area', id: 'pub/a', ok: true, outcome: 'would_move', move: { from: 'pub/a', new_id: 'other/a', references: [], conflicts: [] } }],
      } as unknown as Result;
      // Not moved by the drop: it is a question first (a dry run, nothing written).
      expect(await m.app.dropInView('pub/a', area, 'pub', 'other')).toBe(false);
      expect(m.hub.sent).toHaveLength(1);
      expect(m.hub.sent[0]?.dry_run).toBe(true);
      expect(m.app.dropMove?.answer?.kind).toBe('ok');
      m.hub.next_ops = {
        kind: 'tasks.result',
        ok: true,
        dry_run: false,
        results: [{ n: 1, op: 'move_area', id: 'pub/a', ok: true, outcome: 'moved', new_id: 'other/a', changed_ids: ['pub/a', 'other/a'], inverse: { op: 'move_area', id: 'other/a', to_area: 'pub' } }],
      } as unknown as Result;
      await m.app.confirmDropMove();
      expect(last(m)).toEqual([{ op: 'move_area', id: 'pub/a', to_area: 'other', if_match: 'ea' }]);
      // Where it went, for the view to say and to follow.
      expect(m.app.areaMoved).toEqual({ id: 'other/a', area: 'other' });
      // The group of none is no area.
      expect(await m.app.dropInView('pub/a', area, 'pub', '')).toBe(false);
      expect(m.app.toast).toMatchObject({ kind: 'error', text: translate(m.app.lang, 'views.refused.required') });
      m.app.stop();
    });

    it('a move from the overview is not told to a view; several marked moved from a view tell where the dragged one went', async () => {
      const area: Grouping = { field: 'area', values: ['pub', 'other'], truncated: false, writable: true, value_type: 'string', mode: 'move_area' };
      const would = (n: number, id: string) => ({
        n,
        op: 'move_area',
        id,
        ok: true,
        outcome: 'would_move',
        move: { from: id, new_id: id.replace('pub/', 'other/'), references: [], conflicts: [] },
      });
      const moved = (n: number, id: string) => ({
        n,
        op: 'move_area',
        id,
        ok: true,
        outcome: 'moved',
        new_id: id.replace('pub/', 'other/'),
        changed_ids: [id],
        inverse: { op: 'move_area', id: id.replace('pub/', 'other/'), to_area: 'pub' },
      });
      const m = made(['views', 'groupings', 'move_area', 'ops']);
      m.hub.doc = snapshot(three());
      await m.app.start(null);
      // From the overview (no view): moved, and nothing for a view to say later.
      m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: true, results: [would(1, 'pub/c')] } as unknown as Result;
      await m.app.askDropMove('pub/c', 'other');
      m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [moved(1, 'pub/c')] } as unknown as Result;
      await m.app.confirmDropMove();
      expect(m.hub.sent.at(-1)?.ops).toEqual([{ op: 'move_area', id: 'pub/c', to_area: 'other', if_match: 'ec' }]);
      expect(m.app.areaMoved).toBeNull();
      // Two marked cards of a view, one dragged: where the dragged one went.
      m.app.toggleMark('pub/a');
      m.app.toggleMark('pub/b');
      m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: true, results: [would(1, 'pub/a'), would(2, 'pub/b')] } as unknown as Result;
      await m.app.dropInView('pub/a', area, 'pub', 'other', false, m.app.tasks);
      expect(m.app.dropMove?.count).toBe(2);
      m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: false, results: [moved(1, 'pub/a'), moved(2, 'pub/b')] } as unknown as Result;
      await m.app.confirmDropMove();
      expect(m.app.areaMoved).toEqual({ id: 'other/a', area: 'other' });
      m.app.stop();
    });

    it('onto another area takes only the marked tasks the view shows', async () => {
      const area: Grouping = { field: 'area', values: ['pub', 'other'], truncated: false, writable: true, value_type: 'string', mode: 'move_area' };
      const m = made(['views', 'groupings', 'move_area', 'ops']);
      m.hub.doc = snapshot(three());
      await m.app.start(null);
      for (const id of ['pub/a', 'pub/b', 'pub/c']) m.app.toggleMark(id);
      const inView = m.app.tasks.filter((t) => t.id !== 'pub/c');
      m.hub.next_ops = { kind: 'tasks.result', ok: true, dry_run: true, results: [] } as unknown as Result;
      await m.app.dropInView('pub/a', area, 'pub', 'other', false, inView);
      expect(m.hub.sent[0]?.dry_run).toBe(true);
      expect(m.hub.sent[0]?.ops.map((o) => (o as { id: string }).id)).toEqual(['pub/a', 'pub/b']);
      expect(m.app.dropMove?.count).toBe(2);
      m.app.stop();
    });

    it('is no move when the engine refuses it (nothing to announce as moved)', async () => {
      const m = await ready();
      m.hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [{ n: 1, op: 'set', id: 'pub/a', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'conflict', message: 'changed', retryable: false } }],
      } as unknown as Result;
      expect(await m.app.dropInView('pub/a', status, 'open', 'doing')).toBe(false);
      expect(m.hub.sent).toHaveLength(1);
      m.app.stop();
    });

    it('takes the tag it leaves away and sets the one it enters; with Ctrl it keeps the one it leaves', async () => {
      const m = await ready();
      await m.app.dropInView('pub/b', tags, 'ui', 'api');
      expect(last(m)).toEqual([{ op: 'set', id: 'pub/b', patch: { tags: ['api'] }, if_match: 'eb' }]);
      await m.app.dropInView('pub/b', tags, 'ui', 'api', true);
      expect(last(m)).toEqual([{ op: 'set', id: 'pub/b', patch: { tags: ['ui', 'api'] }, if_match: 'eb' }]);
      m.app.stop();
    });

    it('a marked task takes the other marked ones the view shows with it, as one batch whose failures are told', async () => {
      const m = await ready();
      for (const id of ['pub/a', 'pub/b', 'pub/c']) m.app.toggleMark(id);
      const inView = m.app.tasks.filter((t) => t.id !== 'pub/c');
      m.hub.next_ops = {
        kind: 'tasks.result',
        ok: false,
        dry_run: false,
        results: [
          { n: 1, op: 'set', id: 'pub/a', ok: true, outcome: 'changed', changed_ids: ['pub/a'], inverse: { op: 'set', id: 'pub/a', patch: { status: 'open' } } },
          { n: 2, op: 'set', id: 'pub/b', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'conflict', message: 'changed', retryable: false } },
        ],
      } as unknown as Result;
      await m.app.dropInView('pub/a', status, 'open', 'doing', false, inView);
      // The mark the view does not show is not moved from here.
      expect(last(m).map((o) => (o as { id: string }).id)).toEqual(['pub/a', 'pub/b']);
      expect(m.app.toast).toMatchObject({ kind: 'error', text: translate(m.app.lang, 'bulk.partial', { done: 1, failed: 1 }) });
      // What failed stays marked, what went through is taken off.
      expect(m.app.marks).toEqual(['pub/b', 'pub/c']);
      m.app.stop();
    });

    it('blocked with nothing to wait for asks for the blocker of one task, and refuses it for several', async () => {
      const m = await ready();
      expect(await m.app.dropInView('pub/a', status, 'open', 'blocked')).toBe(false);
      expect(m.app.blocking).toEqual({ id: 'pub/a' });
      m.app.cancelBlock();
      m.app.toggleMark('pub/a');
      m.app.toggleMark('pub/b');
      expect(await m.app.dropInView('pub/a', status, 'open', 'blocked')).toBe(false);
      expect(m.app.blocking).toBeNull();
      expect(m.app.toast).toMatchObject({ kind: 'error', text: translate(m.app.lang, 'views.blocked_batch', { n: 2 }) });
      expect(m.hub.sent).toHaveLength(0);
      m.app.stop();
    });

    it('a field the engine does not write is refused in words, and nothing is sent while a write is on its way', async () => {
      const m = await ready();
      expect(await m.app.dropInView('pub/a', state, 'ready', 'waiting')).toBe(false);
      expect(m.app.toast).toMatchObject({ kind: 'error', text: translate(m.app.lang, 'views.refused.read_only') });
      m.app.saving = true;
      expect(await m.app.dropInView('pub/a', status, 'open', 'doing')).toBe(false);
      expect(m.app.toast).toMatchObject({ kind: 'error', text: translate(m.app.lang, 'write.busy') });
      expect(m.hub.sent).toHaveLength(0);
      m.app.stop();
    });
  });

  describe('a view being tried (from a context menu)', () => {
    it('is shown on the tab, changes and goes away in the page only, and is no view kept in the browser', async () => {
      const m = made();
      m.hub.viewList = [view('pub/one')];
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.viewsState.list).toHaveLength(1));
      m.app.tryView({ ...form(), title: 'Tried', select: { ...emptySelect(), areas: ['pub'] } });
      expect(m.app.view).toBe('views');
      const draft = m.app.viewsState.open!;
      expect(draft).toMatchObject({ id: DRAFT_ID, title: 'Tried', select: { areas: ['pub'] } });
      // Changed and folded: in the page, no write.
      expect(await m.app.viewsState.save(draft, { ...formOf(draft), display: 'list' })).toBe(true);
      expect(await m.app.viewsState.toggle(m.app.viewsState.open!, formOf(m.app.viewsState.open!), 'open')).toBe(true);
      expect(m.app.viewsState.open).toMatchObject({ id: DRAFT_ID, display: 'list', collapsed: ['open'] });
      expect(m.hub.sent).toHaveLength(0);
      expect(m.prefs.get('tasks-desktop.view-open') ?? '').toBe('');
      // Put away: the saved view is shown again, still nothing written.
      expect(await m.app.viewsState.remove(m.app.viewsState.open!)).toBe(true);
      expect(m.app.viewsState.open?.id).toBe('pub/one');
      expect(m.hub.sent).toHaveLength(0);
      m.app.stop();
    });

    it('saved, becomes a view of the vault with its selection, and is no longer tried', async () => {
      const m = made();
      await m.app.start(null);
      await vi.waitFor(() => expect(m.app.hubAreas).toHaveLength(1));
      m.app.tryView({ ...form(), title: 'Tried', select: { ...emptySelect(), tags: ['ui'] } });
      m.hub.viewList = [view('pub/made-view')];
      expect(await m.app.viewsState.create('pub', formOf(m.app.viewsState.open!))).toBe(true);
      expect(last(m)).toEqual([
        { op: 'view_save', area: 'pub', view: { title: 'Tried', display: 'columns', group_by: 'status', collapsed: [], select: { ...emptySelect(), tags: ['ui'] } } },
      ]);
      expect(m.app.viewsState.draft).toBeNull();
      expect(m.app.viewsState.open?.id).toBe('pub/made-view');
      m.app.stop();
    });

    it('the context menu offers the fields of the engine and opens the selection as a view being tried', async () => {
      const m = made();
      await m.app.start(null);
      // The fields are read once the page is ready (the menu is built at once, not after a request).
      expect(m.app.viewMenuEntries('pub', { areas: ['pub'] })).toEqual([]);
      await m.app.viewsState.loadGroupings();
      const items = m.app.viewMenuEntries('pub', { areas: ['pub'] });
      const actions = items.filter((i) => i.kind === 'action') as { label: string; onselect: () => void }[];
      expect(actions.map((i) => i.label)).toEqual([
        translate(m.app.lang, 'views.display.columns'),
        translate(m.app.lang, 'views.display.list'),
        translate(m.app.lang, 'views.display.matrix'),
        translate(m.app.lang, 'views.field.status'),
        translate(m.app.lang, 'views.field.tags'),
      ]);
      actions[4]!.onselect();
      expect(m.app.view).toBe('views');
      expect(m.app.viewsState.open).toMatchObject({ id: DRAFT_ID, title: 'pub', group_by: 'tags', select: { areas: ['pub'] } });
      m.app.stop();
    });

    it('the context menu of a tag chip offers the tag as a view being tried, beside showing all with it', async () => {
      const m = made();
      await m.app.start(null);
      await m.app.viewsState.loadGroupings();
      const items = buildContextMenu(createContextRegistry(m.app), [tagTarget('ui')]) as { kind: string; label?: string; onselect?: () => void }[];
      const t = (key: Parameters<typeof translate>[1], params = {}) => translate(m.app.lang, key, params);
      const actions = items.filter((i) => i.kind === 'action').map((i) => i.label);
      expect(actions.slice(0, 4)).toEqual([t('tags.show', { tag: 'ui' }), t('views.display.columns'), t('views.display.list'), t('views.display.matrix')]);
      items.find((i) => i.label === t('views.display.columns'))?.onselect?.();
      expect(m.app.view).toBe('views');
      // Tried, not saved: the draft holds the tag as its selection and the tag as its name.
      expect(m.app.viewsState.open).toMatchObject({ id: DRAFT_ID, title: 'ui', display: 'columns', select: { tags: ['ui'] } });
      m.app.stop();
    });

    it('an engine without views offers nothing for a tag but showing its tasks', async () => {
      const m = made([]);
      await m.app.start(null);
      await m.app.viewsState.loadGroupings();
      const items = buildContextMenu(createContextRegistry(m.app), [tagTarget('ui')]);
      expect(items).toHaveLength(1);
      m.app.stop();
    });

    it('an engine without views offers nothing, so the menu of the browser stays', async () => {
      const m = made([]);
      await m.app.start(null);
      await m.app.viewsState.loadGroupings();
      expect(m.app.viewMenuEntries('pub', {})).toEqual([]);
      m.app.stop();
    });
  });

  it('a choice of "group the list by" in the palette is remembered like any action', async () => {
    const m = made();
    await m.app.start(null);
    m.app.setView('views');
    await vi.waitFor(() => expect(m.app.viewsState.groupingsShown).not.toBeNull());
    const action = paletteActions(m.app).find((a) => a.key === 'group.tags');
    expect(action).toBeDefined();
    m.app.chose(`action:${action!.key}`);
    expect(m.prefs.get('tasks-desktop.frecency')).toContain('group.tags');
    m.app.stop();
  });

  it('the palette reads the views again when the vault changed while their tab was not shown', async () => {
    const m = made();
    m.hub.viewList = [view('pub/one')];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.hub.viewsCalls).toBe(1));
    m.app.openPalette();
    m.app.closePalette();
    expect(m.hub.viewsCalls).toBe(1);
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:2');
    await m.app.refresh();
    m.app.openPalette();
    await vi.waitFor(() => expect(m.hub.viewsCalls).toBe(2));
    m.app.stop();
  });

  it('a task connects areas when the links of the engine name it among those that touch two or more', async () => {
    const m = made(['views', 'groupings', 'links']);
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.linksNow).not.toBeNull());
    const [a, b] = [m.app.tasks.find((t) => t.id === 'pub/a')!, m.app.tasks.find((t) => t.id === 'pub/b')!];
    expect(m.app.derivedValues(a, 'cross')).toEqual(['several']);
    expect(m.app.derivedValues(b, 'cross')).toEqual(['one']);
    // Every other field is the entry's own.
    expect(m.app.derivedValues(a, 'status')).toBeUndefined();
    // A new state (a write): while its links are on their way, the task keeps its group instead of jumping to `one`.
    let release: () => void = () => {};
    m.hub.linksHold = new Promise<void>((resolve) => (release = resolve));
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:2');
    await m.app.refresh();
    expect(m.app.linksPending).toBe(true);
    expect(m.app.derivedValues(a, 'cross')).toEqual(['several']);
    release();
    await vi.waitFor(() => expect(m.app.linksNow?.rev).toBe('rev:2'));
    expect(m.app.derivedValues(a, 'cross')).toEqual(['several']);
    m.app.stop();
  });

  it('a task stands in the project of its plan, or in its own, when the views group by project', async () => {
    const m = made(['views', 'groupings']);
    await m.app.start(null);
    m.app.snapshot = {
      ...m.app.snapshot!,
      plans: [{ id: 'pub/app', title: 'App', areas: [], phase_order: [], valid: true, etag: 'sha256:plan', project: 'ALL/mobile' }],
    };
    expect(m.app.derivedValues(task('pub/x', { plan: 'pub/app' }), 'project')).toEqual(['ALL/mobile']);
    expect(m.app.derivedValues(task('pub/y', { project: 'ALL/web' }), 'project')).toEqual(['ALL/web']);
    // In no project: no value, so the task stands in the group of none.
    expect(m.app.derivedValues(task('pub/z'), 'project')).toEqual([]);
    m.app.stop();
  });

  it('the board is the built-in view: opening it asks for the fields its bar makes views with', async () => {
    const m = made(['views', 'groupings', 'reorder']);
    await m.app.start(null);
    // The reads beside the list are done (they would see the board too, and ask themselves).
    await vi.waitFor(() => expect(m.hub.viewsCalls).toBe(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(m.hub.groupingsCalls).toBe(0);
    m.app.setView('board');
    expect(m.app.view).toBe('board');
    await vi.waitFor(() => expect(m.hub.groupingsCalls).toBe(1));
    // A change of the vault on the board (every write there) asks nothing more: the next write would wait behind it.
    m.hub.doc = snapshot(m.hub.doc.tasks, 'rev:2');
    await m.app.refresh();
    await new Promise((r) => setTimeout(r, 10));
    expect(m.hub.groupingsCalls).toBe(1);
    m.app.stop();
  });

  it('the palette names every saved view and opens it', async () => {
    const m = made();
    m.hub.viewList = [view('pub/one'), view('pub/two', { title: 'Second' })];
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.viewsState.list).toHaveLength(2));
    const action = paletteActions(m.app).find((a) => a.key === 'view.pub/two');
    expect(action?.label).toContain('Second');
    await action!.run();
    expect(m.app.view).toBe('views');
    expect(m.app.viewsState.open?.id).toBe('pub/two');
    m.app.stop();
  });
});

describe('App, attaching a screenshot', () => {
  const attached = (id: string, asset: string): Result =>
    ({
      kind: 'tasks.result',
      ok: true,
      dry_run: false,
      results: [{ n: 1, op: 'attach', id, ok: true, outcome: 'changed', changed_ids: [id], asset, link: `![shot](${asset})` }],
    }) as unknown as Result;
  const nothing = (id: string, message: string): Result =>
    ({
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'attach', id, ok: false, outcome: 'failed', changed_ids: [], error: { code: 'invalid_argument', message, retryable: false } }],
    }) as unknown as Result;
  async function started() {
    const m = make({ token: 't' });
    m.hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
    await m.app.start(null);
    m.app.stop();
    return m;
  }
  const asked = (m: Awaited<ReturnType<typeof started>>) => m.hub.sent.map((r) => r.ops[0]);

  it('sends a file with the kind it is of, shows its link, and takes one file at a time', async () => {
    const m = await started();
    const sent: [string, string, string | undefined][] = [];
    let release: (() => void) | undefined;
    const hub = m.hub as unknown as { upload: (id: string, file: File, kind?: string) => Promise<Result> };
    hub.upload = async (id, file, kind) => {
      sent.push([id, file.name, kind]);
      await new Promise<void>((resolve) => (release = resolve));
      return attached(id, `assets/videos/${file.name}`);
    };
    const first = m.app.attachFile('pub/a', new File(['v'], 'clip.webm'), 'video');
    expect(m.app.uploading).toBe('pub/a');
    // A second file while the first is on its way is not sent.
    expect(await m.app.attachFile('pub/a', new File(['x'], 'other.bin'))).toBe(false);
    release?.();
    expect(await first).toBe(true);
    expect(sent).toEqual([['pub/a', 'clip.webm', 'video']]);
    expect(m.app.uploading).toBeNull();
    expect(m.app.attached).toEqual({ id: 'pub/a', link: '![shot](assets/videos/clip.webm)' });
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'attach.file_done', { asset: 'assets/videos/clip.webm' }));
    // Without a kind none is named: the file lies in assets/ itself.
    const second = m.app.attachFile('pub/a', new File(['x'], 'notes.txt'));
    release?.();
    await second;
    expect(sent[1]).toEqual(['pub/a', 'notes.txt', undefined]);
  });

  it('says in words why the hub refused a file, and the code of anything else', async () => {
    const m = await started();
    const hub = m.hub as unknown as { upload: (id: string, file: File) => Promise<Result> };
    for (const [code, key] of [
      ['too_large', 'attach.too_large'],
      ['unsupported_type', 'attach.unsupported_type'],
      ['bad_name', 'attach.bad_name'],
      ['upload_busy', 'attach.busy'],
      ['disk_full', 'attach.disk_full'],
    ] as const) {
      hub.upload = async () => {
        throw new ApiError(400, code, 'refused');
      };
      expect(await m.app.attachFile('pub/a', new File(['x'], 'a.png'))).toBe(false);
      expect(m.app.toast?.text).toBe(translate(m.app.lang, key));
    }
    // A code that names a property of every object is no refusal the page knows: it shows the code.
    for (const code of ['__proto__', 'constructor', 'toString', 'teapot']) {
      hub.upload = async () => {
        throw new ApiError(400, code, 'refused');
      };
      await m.app.attachFile('pub/a', new File(['x'], 'a.png'));
      expect(m.app.toast?.text).toBe(translate(m.app.lang, 'write.failed', { code }));
    }
  });

  it('attaches what a form gathered once the thing is made: each file, then the screenshot', async () => {
    const m = await started();
    const sent: [string, string, string | undefined][] = [];
    const hub = m.hub as unknown as { upload: (id: string, file: File, kind?: string) => Promise<Result> };
    hub.upload = async (id, file, kind) => {
      sent.push([id, file.name, kind]);
      return attached(id, `assets/${file.name}`);
    };
    m.hub.next_ops = attached('pub/plan', 'assets/a-shot.png');
    await m.app.attachAll(
      'pub/plan',
      [new File(['p'], 'shot.png', { type: 'image/png' }), new File(['t'], 'notes.txt', { type: 'text/plain' })],
      true,
    );
    expect(sent).toEqual([
      ['pub/plan', 'shot.png', 'image'],
      ['pub/plan', 'notes.txt', undefined],
    ]);
    expect(asked(m)).toEqual([{ op: 'attach', id: 'pub/plan', from: 'clipboard' }]);
    // nothing gathered: nothing is sent
    await m.app.attachAll('pub/plan', [], false);
    expect(sent).toHaveLength(2);
    expect(m.hub.sent).toHaveLength(1);
  });

  it('takes the image on the clipboard and shows its link in the detail', async () => {
    const m = await started();
    m.hub.next_ops = attached('pub/a', 'assets/a-shot.png');
    expect(await m.app.attachScreenshot('pub/a')).toBe(true);
    expect(asked(m)).toEqual([{ op: 'attach', id: 'pub/a', from: 'clipboard' }]);
    expect(m.app.attached).toEqual({ id: 'pub/a', link: '![shot](assets/a-shot.png)' });
    expect(m.app.toast?.kind).toBe('ok');
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'attach.done', { asset: 'assets/a-shot.png' }));
    // There is no way back: the engine gives no inverse.
    expect(m.app.toast?.undo).toBeUndefined();
  });

  it('takes the newest screenshot when the clipboard holds no image', async () => {
    const m = await started();
    m.hub.ops_queue = [nothing('pub/a', 'no image in the clipboard'), attached('pub/a', 'assets/newest.png')];
    expect(await m.app.attachScreenshot('pub/a')).toBe(true);
    expect(asked(m).map((op) => (op as { from: string }).from)).toEqual(['clipboard', 'latest']);
    expect(m.app.attached?.link).toBe('![shot](assets/newest.png)');
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'attach.done_latest', { asset: 'assets/newest.png' }));
  });

  it('takes no other image when the clipboard could not be read: the reason is told', async () => {
    const m = await started();
    m.hub.next_ops = nothing('pub/a', 'powershell.exe failed (exit 1): the clipboard is in use');
    expect(await m.app.attachScreenshot('pub/a')).toBe(false);
    expect(asked(m)).toHaveLength(1);
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'write.invalid', { message: 'powershell.exe failed (exit 1): the clipboard is in use' }));
  });

  it('says that the hub has no screenshot folders when the clipboard holds no image', async () => {
    const m = await started();
    m.hub.ops_queue = [
      nothing('pub/a', 'no image in the clipboard'),
      new ApiError(400, 'attach_no_folders', 'no screenshot folders are set for the hub'),
    ];
    expect(await m.app.attachScreenshot('pub/a')).toBe(false);
    expect(asked(m)).toHaveLength(2);
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'attach.no_folders'));
  });

  it('forgets the link of the screenshot when the session is lost', async () => {
    const m = await started();
    m.hub.next_ops = attached('pub/a', 'assets/a-shot.png');
    await m.app.attachScreenshot('pub/a');
    expect(m.app.attached).not.toBeNull();
    m.hub.onUnauthorized();
    // The page asks the hub who it is before it lets go (a new hub is not a lost session): one answer later.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(m.app.attached).toBeNull();
  });

  it('says once that there was nothing to attach, and attaches nothing', async () => {
    const m = await started();
    m.hub.ops_queue = [nothing('pub/a', 'no image in the clipboard'), nothing('pub/a', 'no new screenshot')];
    expect(await m.app.attachScreenshot('pub/a')).toBe(false);
    expect(asked(m)).toHaveLength(2);
    expect(m.app.attached).toBeNull();
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'attach.none'));
  });

  it('asks no second place when the engine refused for another reason', async () => {
    const m = await started();
    m.hub.next_ops = {
      kind: 'tasks.result',
      ok: false,
      dry_run: false,
      results: [{ n: 1, op: 'attach', id: 'pub/a', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'not_found', message: 'no such task', retryable: false } }],
    } as unknown as Result;
    expect(await m.app.attachScreenshot('pub/a')).toBe(false);
    expect(asked(m)).toHaveLength(1);
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'write.not_found'));
  });

  it('a new task tells its id, so the capture can attach to it', async () => {
    const m = await started();
    expect(await m.app.createTask('pub', 'With a shot')).toBe('pub/created');
    m.hub.next_ops = attached('pub/created', 'assets/created.png');
    expect(await m.app.attachScreenshot('pub/created')).toBe(true);
    expect(m.app.attached?.id).toBe('pub/created');
  });
});

describe('the defaults (dialog "Defaults ...")', () => {
  const three = [task('pub/a'), task('pub/b', { status: 'doing' }), task('pub/c')];

  it('without anything used last, the page starts with the default view, order and filter', async () => {
    const defaults = { startView: 'board', startWith: 'last', sort: 'roi', filter: serializeFilter({ ...freshFilter(), statuses: ['doing'] }) };
    const m = make({ token: 't', prefs: new Map([['tasks-desktop.defaults', JSON.stringify(defaults)]]) });
    m.hub.doc = snapshot(three);
    m.hub.orders.set('roi', ['pub/b', 'pub/a', 'pub/c']);
    expect(m.app.view).toBe('board');
    expect(m.app.sort).toBe('roi');
    expect(m.app.filter.statuses).toEqual(['doing']);
    await m.app.start(null);
    await vi.waitFor(() => expect(m.app.shown.map((t) => t.id)).toEqual(['pub/b']));
    m.app.stop();
  });

  it('what was used last wins at the start, unless the person starts with the defaults every time', () => {
    const used = new Map([
      ['tasks-desktop.sort', 'due'],
      ['tasks-desktop.filter', serializeFilter({ ...freshFilter(), statuses: ['open'] })],
      ['tasks-desktop.view', 'plan'],
    ]);
    const last = make({ token: 't', prefs: new Map([...used, ['tasks-desktop.defaults', JSON.stringify({ sort: 'roi' })]]) });
    expect([last.app.view, last.app.sort, last.app.filter.statuses]).toEqual(['plan', 'due', ['open']]);
    const always = make({
      token: 't',
      prefs: new Map([...used, ['tasks-desktop.defaults', JSON.stringify({ startWith: 'defaults', sort: 'roi', startView: 'today' })]]),
    });
    expect([always.app.view, always.app.sort, always.app.filter.statuses]).toEqual(['today', 'roi', []]);
  });

  it('takes the filter shown now as the default, keeps it, and goes back to it on request', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    m.app.filter = { ...freshFilter(), statuses: ['doing'] };
    m.app.takeFilterAsDefault();
    m.app.setDefaults({ sort: 'roi' });
    expect(JSON.parse(m.prefs.get('tasks-desktop.defaults') ?? '{}')).toMatchObject({ sort: 'roi' });
    m.app.filter = freshFilter();
    m.app.applyDefaults();
    expect(m.app.filter.statuses).toEqual(['doing']);
    expect(m.app.sort).toBe('roi');
    // Reloaded: the defaults are still there.
    const again = make({ token: 't', prefs: m.prefs });
    expect(again.app.defaults.sort).toBe('roi');
    m.app.stop();
  });

  it('groups the list by area: its rows, its keys and its export follow, the other views keep the order', async () => {
    const m = make({ token: 't' });
    m.hub.areaList = [
      { name: 'pub', data_class: 'public' },
      { name: 'inner', data_class: 'public' },
    ];
    m.hub.doc = snapshot([task('pub/1'), task('inner/1'), task('pub/2'), task('inner/2')]);
    await m.app.start(null);
    m.app.setView('list');
    const ids = (tasks: readonly TaskEntry[]) => tasks.map((t) => t.id);
    expect(ids(m.app.listed)).toEqual(['pub/1', 'inner/1', 'pub/2', 'inner/2']);
    m.app.setGroupAreas(true);
    expect(ids(m.app.listed)).toEqual(['pub/1', 'pub/2', 'inner/1', 'inner/2']);
    // What the other views read is the order the engine gave.
    expect(ids(m.app.shown)).toEqual(['pub/1', 'inner/1', 'pub/2', 'inner/2']);
    // The classes of the areas come a moment after the list: then the export may name them.
    await vi.waitFor(() => expect(m.app.exportRows().rows.map((row) => row.task.id)).toEqual(['pub/1', 'pub/2', 'inner/1', 'inner/2']));
    m.app.select('pub/1');
    m.app.moveSelection(1);
    expect(m.app.selectedId).toBe('pub/2');
    m.app.moveSelection(1);
    expect(m.app.selectedId).toBe('inner/1');
    // "Mark all" takes the rows as they stand, and marks can be taken off rows that are folded away.
    m.app.clearMarks();
    m.app.markShown();
    expect(m.app.marks).toEqual(['pub/1', 'pub/2', 'inner/1', 'inner/2']);
    m.app.unmark(['pub/1', 'pub/2', 'nobody/x']);
    expect(m.app.marks).toEqual(['inner/1', 'inner/2']);
    m.app.unmark([]);
    expect(m.app.marks).toEqual(['inner/1', 'inner/2']);
    m.app.clearMarks();
    // Kept for the next start of the page, and switched off again.
    const again = make({ token: 't', prefs: m.prefs });
    expect(again.app.groupAreas).toBe(true);
    m.app.setGroupAreas(false);
    expect(ids(m.app.listed)).toEqual(['pub/1', 'inner/1', 'pub/2', 'inner/2']);
    m.app.stop();
  });

  it('marks with Shift and a click: the range along what the view shows; Ctrl and Cmd are left to the new tab', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot([task('pub/1'), task('pub/2'), task('pub/3'), task('pub/4'), task('pub/5')]);
    await m.app.start(null);
    m.app.setView('board');
    const order = ['pub/3', 'pub/1', 'pub/5', 'pub/2', 'pub/4'];
    const plain = { ctrlKey: false, metaKey: false, shiftKey: false };
    // A plain click, and a click with Ctrl or Cmd (a new tab, lib/taskApart.ts), are no mark: the caller goes on.
    expect(m.app.markClick(plain, 'pub/1', order)).toBe(false);
    expect(m.app.markClick({ ...plain, ctrlKey: true }, 'pub/1', order)).toBe(false);
    expect(m.app.markClick({ ...plain, metaKey: true }, 'pub/1', order)).toBe(false);
    expect(m.app.markClick({ ...plain, shiftKey: true, ctrlKey: true }, 'pub/1', order)).toBe(false);
    expect(m.app.marks).toEqual([]);
    // Shift with nothing marked and nothing selected: this task alone.
    expect(m.app.markClick({ ...plain, shiftKey: true }, 'pub/1', order)).toBe(true);
    expect(m.app.marks).toEqual(['pub/1']);
    // Then from it (the task marked last) to pub/2, along the order of the view.
    m.app.markClick({ ...plain, shiftKey: true }, 'pub/2', order);
    expect([...m.app.marks].sort()).toEqual(['pub/1', 'pub/2', 'pub/5']);
    // The same on an end of that range takes the range back, whichever end; a mark from before it stays.
    m.app.toggleMark('pub/3');
    m.app.toggleMark('pub/1');
    m.app.toggleMark('pub/1');
    m.app.markClick({ ...plain, shiftKey: true }, 'pub/2', order);
    m.app.markClick({ ...plain, shiftKey: true }, 'pub/4', order);
    m.app.markClick({ ...plain, shiftKey: true }, 'pub/2', order);
    expect([...m.app.marks].sort()).toEqual(['pub/1', 'pub/3', 'pub/5']);
    // Cleared, the anchor goes with the marks: the next range starts at the selected task.
    m.app.clearMarks();
    m.app.select('pub/3');
    m.app.markClick({ ...plain, shiftKey: true }, 'pub/5', order);
    expect([...m.app.marks].sort()).toEqual(['pub/1', 'pub/3', 'pub/5']);
    // An anchor whose mark was taken off is none either.
    m.app.clearMarks();
    m.app.select(null);
    m.app.toggleMark('pub/4');
    m.app.toggleMark('pub/4');
    m.app.markClick({ ...plain, shiftKey: true }, 'pub/1', order);
    expect(m.app.marks).toEqual(['pub/1']);
    m.app.clearMarks();
    // A view that marks nothing takes the click (it opens nothing) and marks nothing.
    m.app.setView('today');
    expect(m.app.markClick({ ...plain, shiftKey: true }, 'pub/1', order)).toBe(true);
    expect(m.app.marks).toEqual([]);
    m.app.stop();
  });

  it('works on the marks of the tasks the view draws: the strip, Export and the keys leave the others alone', async () => {
    const m = make({ token: 't' });
    m.hub.areaList = [{ name: 'pub', data_class: 'public' }];
    m.hub.doc = snapshot([task('pub/1'), task('pub/2'), task('pub/3')]);
    await m.app.start(null);
    // The list: the fixture's tasks have no status a column of the board takes.
    m.app.setView('list');
    m.app.toggleMark('pub/1');
    m.app.toggleMark('pub/3');
    // Nobody reads the page: every mark counts.
    expect(m.app.marksHere).toEqual(['pub/1', 'pub/3']);
    // The page draws pub/1 and pub/2 (pub/3 is in a folded column): only pub/1 is marked here.
    m.app.drawn = new Set(['pub/1', 'pub/2']);
    expect(m.app.marksHere).toEqual(['pub/1']);
    expect(m.app.draws('pub/3')).toBe(false);
    await vi.waitFor(() => expect(m.app.exportRows().rows.map((r) => r.task.id)).toEqual(['pub/1']));
    // No marked task drawn here: the export is the view's, not empty.
    m.app.drawn = new Set(['pub/2']);
    expect(m.app.marksHere).toEqual([]);
    expect(m.app.exportRows().rows.map((r) => r.task.id).sort()).toEqual(['pub/1', 'pub/2', 'pub/3']);
    // The marks themselves stay: one marking for all views.
    expect(m.app.marks).toEqual(['pub/1', 'pub/3']);
    m.app.stop();
  });

  it('the list takes the marks of tasks its filter hides, and says so', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot([task('pub/1'), task('pub/2')]);
    await m.app.start(null);
    m.app.setView('views');
    m.app.toggleMark('pub/1');
    m.app.toggleMark('pub/2');
    m.app.setView('list');
    m.app.setQuery('pub/2');
    m.app.keepMarksShown();
    expect(m.app.marks).toEqual(['pub/2']);
    expect(m.app.toast?.text).toBe(translate(m.app.lang, 'marks.hidden', { n: 1 }));
    m.app.stop();
  });

  it('keeps the switches of the areas in lists: separation on, zebra, grouping and the filter in the bar off', async () => {
    const m = make({ token: 't' });
    expect([m.app.areaSplit, m.app.zebra, m.app.barAreas, m.app.groupAreas]).toEqual([true, false, false, false]);
    m.app.setAreaSplit(false);
    m.app.setZebra(true);
    m.app.setBarAreas(true);
    const again = make({ token: 't', prefs: m.prefs });
    expect([again.app.areaSplit, again.app.zebra, again.app.barAreas]).toEqual([false, true, true]);
    again.app.resetToFactory();
    expect([again.app.areaSplit, again.app.zebra, again.app.barAreas, again.app.groupAreas]).toEqual([true, false, false, false]);
    m.app.stop();
  });

  it('keeps the icons of the categories in this browser, takes them at the start, and puts them back with the factory', () => {
    const m = make({ token: 't' });
    expect(m.app.categoryIcons.bug).toBe('🐞');
    m.app.setCategoryIcons(withCategoryIcon(m.app.categoryIconPrefs, 'bug', '🪲'));
    expect(m.app.categoryIcons.bug).toBe('🪲');
    expect(JSON.parse(m.prefs.get('tasks-desktop.category-icons') ?? '{}')).toEqual({ on: true, changed: { bug: '🪲' } });
    m.app.setCategoryIcons({ ...m.app.categoryIconPrefs, on: false });
    expect(m.app.categoryIcons).toEqual({});
    const again = make({ token: 't', prefs: m.prefs });
    expect(again.app.categoryIconPrefs.on).toBe(false);
    expect({ ...again.app.categoryIconPrefs.changed }).toEqual({ bug: '🪲' });
    expect(again.app.categoryIcons).toEqual({});
    again.app.resetToFactory();
    expect(again.app.categoryIconPrefs).toEqual(DEFAULT_CATEGORY_ICON_PREFS);
    expect({ ...again.app.categoryIcons }).toEqual(CATEGORY_ICONS);
    m.app.stop();
    again.app.stop();
  });

  it('resets everything to the factory: defaults, switches, order and filter', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    m.app.setDefaults({ startView: 'board', sort: 'roi', filter: serializeFilter({ ...freshFilter(), statuses: ['doing'] }) });
    m.app.setAreaCounts(false);
    m.app.setShortAreas(false);
    m.app.setSaveMode('manual');
    m.app.filter = { ...freshFilter(), statuses: ['open'] };
    m.app.resetToFactory();
    expect(m.app.defaults).toEqual({ startView: 'last', startWith: 'last', sort: 'default', filter: '' });
    expect([m.app.areaCountsShown, m.app.shortAreas, m.app.saveMode]).toEqual([true, true, 'auto']);
    expect(m.app.filter.statuses).toEqual([]);
    expect(m.app.sort).toBe('default');
    m.app.stop();
  });

  it('puts the layout of one view back as it came and leaves the others; the memory goes with it', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    for (const view of LAYOUT_VIEWS) expect(m.app.layoutChanged(view), view).toBe(false);
    // Each view moved away from its first layout.
    m.app.setListColumns({ ...m.app.listColumns, meta: 300 });
    m.app.setTileSize('list', { w: 400, h: 300 });
    m.app.setPlanDisplay('compare');
    m.app.setGraphRows('phase');
    m.app.setGraphOrder('a/p', '1', ['a/x']);
    m.app.setCompareSort({ key: 'title', desc: false });
    m.app.setFolds('plan', { '1': 'folded' });
    m.app.setStats('kind', m.app.statsSort === 'count' ? 'name' : 'count');
    m.app.setTileSize('next', { w: 300, h: 200 });
    for (const view of LAYOUT_VIEWS) expect(m.app.layoutChanged(view), view).toBe(true);
    // The plan alone: the others stay as they are.
    m.app.resetLayout('plan');
    expect(m.app.layoutChanged('plan')).toBe(false);
    expect([m.app.planDisplay, m.app.graphRows, m.app.graphOrder, m.app.compareSort, m.app.folds.plan]).toEqual([
      'stages',
      'stage',
      {},
      { key: 'effort', desc: true },
      {},
    ]);
    expect(m.app.layoutChanged('list')).toBe(true);
    expect(m.app.layoutChanged('stats')).toBe(true);
    expect(m.app.layoutChanged('today')).toBe(true);
    m.app.resetLayout('list');
    m.app.resetLayout('stats');
    m.app.resetLayout('today');
    for (const view of LAYOUT_VIEWS) expect(m.app.layoutChanged(view), view).toBe(false);
    // Reloaded from the memory: still as it came.
    const again = make({ token: 't', prefs: m.prefs });
    for (const view of LAYOUT_VIEWS) expect(again.app.layoutChanged(view), `${view} after a reload`).toBe(false);
    m.app.stop();
  });

  it('counts the widths of the list as they came in any order of the keys', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    const first = m.app.listColumns;
    const reversed = Object.fromEntries(Object.entries(first).reverse()) as typeof first;
    m.app.setListColumns(reversed);
    expect(m.app.layoutChanged('list')).toBe(false);
    m.app.stop();
  });

  it('opens on the plan and the order an address names, and leaves an order it does not know out', () => {
    const m = make({ token: 't' });
    m.app.openPlace('plan', null, undefined, { plan: 'a/p', sort: 'roi' });
    expect([m.app.view, m.app.planChoice, m.app.sort]).toEqual(['plan', 'a/p', 'roi']);
    expect(m.prefs.get('tasks-desktop.sort')).toBe('roi');
    m.app.openPlace('list', null, undefined, { sort: 'by-mood' });
    expect(m.app.sort).toBe('roi');
  });

  it('opens on the learning path an address names (a box of the competence map in a new tab), and keeps the one chosen without one', () => {
    const m = make({ token: 't' });
    m.app.openPlace('paths', null, undefined, { path: 'lib/second' });
    expect([m.app.view, m.app.pathChoice]).toEqual(['paths', 'lib/second']);
    m.app.openPlace('paths', null);
    expect(m.app.pathChoice).toBe('lib/second');
  });

  it('keeps the name this browser claims under and matches the claim filter with it', () => {
    const m = make({ token: 't' });
    m.app.setClaimName('  me@pc ');
    expect(m.app.claimName).toBe('me@pc');
    expect(m.prefs.get('tasks-desktop.claim-name')).toBe('me@pc');
    expect(make({ token: 't', prefs: m.prefs }).app.claimName).toBe('me@pc');
    m.app.setClaimName('not a name');
    expect(m.app.claimName).toBe('');
    m.app.setClaimName('me@pc');
    const filter = { ...freshFilter(), claims: ['own' as const] };
    expect(m.app.matchFilter(filter).claimant).toBe('me@pc');
    expect(m.app.matchFilter(freshFilter()).claimant).toBeUndefined();
  });

  it('counts the areas with the claim filter by the name of this browser', async () => {
    const m = make({ token: 't' });
    const claim = { by: 'me@pc', since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired: false };
    m.hub.doc = snapshot([task('lib.nvim/mine', { claim }), task('lib.nvim/free')]);
    await m.app.start(null);
    m.app.setClaimName('me@pc');
    m.app.filter = { ...freshFilter(), claims: ['own'] };
    expect(m.app.areaCounts.get('lib.nvim')).toBe(1);
    m.app.stop();
  });

  it('resetting everything puts the layout of every view back too', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    m.app.setPlanDisplay('graph');
    m.app.setTileSize('waiting', { w: 300, h: 200 });
    m.app.resetToFactory();
    expect([m.app.layoutChanged('plan'), m.app.layoutChanged('today')]).toEqual([false, false]);
    m.app.stop();
  });

  it('a default filter applied before the hub named its vault is judged by its own vault, not by the old filter', async () => {
    const prefs = new Map([['tasks-desktop.filter', JSON.stringify({ areas: ['of-native'], vault: 'native' })]]);
    const m = make({ token: 't', prefs });
    m.app.setDefaults({ filter: serializeFilter({ ...freshFilter(), statuses: ['doing'] }, 'main') });
    // Before the hub named its vault ("main"): the default filter takes the place of the one of "native".
    m.app.applyDefaults();
    expect(m.app.filter.statuses).toEqual(['doing']);
    await m.app.loadVaults();
    expect(m.app.vaultList?.active).toBe('main');
    expect(m.app.filter.statuses).toEqual(['doing']);
  });

  it('does not take over a default filter made in another vault, but one of this vault', async () => {
    const m = make({ token: 't' });
    m.hub.doc = snapshot(three);
    await m.app.start(null);
    m.app.stop();
    await vi.waitFor(() => expect(m.app.vaultList?.active).toBe('main'));
    m.app.setDefaults({ filter: serializeFilter({ ...freshFilter(), statuses: ['doing'] }, 'native') });
    m.app.filter = { ...freshFilter(), statuses: ['open'] };
    m.app.applyDefaults();
    expect(m.app.filter.statuses).toEqual([]);
    m.app.setDefaults({ filter: serializeFilter({ ...freshFilter(), statuses: ['doing'] }, 'main') });
    m.app.applyDefaults();
    expect(m.app.filter.statuses).toEqual(['doing']);
  });
});

describe('the lists folded away beside their content', () => {
  it('are kept per view, and a kept name that is no view is left out', () => {
    const prefs = new Map([['tasks-desktop.list-folds', 'paths,nonsense,__proto__']]);
    const { app } = make({ prefs });
    expect(app.listsFolded).toEqual(['paths']);
    app.foldList('reports', true);
    app.foldList('reports', true);
    expect(app.listsFolded).toEqual(['paths', 'reports']);
    app.foldList('paths', false);
    expect(prefs.get('tasks-desktop.list-folds')).toBe('reports');
  });
});
