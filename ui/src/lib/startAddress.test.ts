import { describe, expect, it } from 'vitest';
import { openPastedPlace, openStartAddress, type StartApp } from './startAddress';

/** The calls the address leads to, in order. */
function opened(hash: string): unknown[][] {
  const calls: unknown[][] = [];
  const app: StartApp = {
    openPlace: (...args) => void calls.push(['place', ...args]),
    openMissingLearnView: (view) => void calls.push(['missing', view]),
    openRoute: (id) => void calls.push(['task', id]),
    openCardRoute: (route) => void calls.push(['card', route]),
    openIntentRoute: () => void calls.push(['intent']),
  };
  openStartAddress(app, { pathname: '/', search: '', hash });
  return calls;
}

describe('the address the page opens on', () => {
  it('opens "Paste an intent" when another app asked for it, and only then', () => {
    expect(opened('#intent=1')).toEqual([['intent']]);
    for (const hash of ['', '#intent', '#intent=2', '#intents=1', '#task=pub%2Fa']) expect(opened(hash)).not.toContainEqual(['intent']);
  });

  it('opens a view with its task, its filter and what the place keeps', () => {
    expect(opened('#view=list&open=pub%2Fa&sort=roi')).toEqual([['place', 'list', 'pub/a', undefined, { sort: 'roi' }]]);
    expect(opened('#view=plan&plan=pub%2Fp&filter=%7B%22query%22%3A%22x%22%7D')).toEqual([
      ['place', 'plan', null, '{"query":"x"}', { plan: 'pub/p' }],
    ]);
  });

  it('opens a document with its rule and its file', () => {
    expect(opened('#view=reports&report=pub%2Fr&rule=GIT-05&file=pub%2Fx.csv')).toEqual([
      ['place', 'reports', null, undefined, { report: 'pub/r', rule: 'GIT-05', file: 'pub/x.csv' }],
    ]);
  });

  it('opens the learning path the address names, in a new tab as after a reload', () => {
    expect(opened('#view=paths&path=lib%2Fsecond')).toEqual([['place', 'paths', null, undefined, { path: 'lib/second' }]]);
    // no path named: the view chooses its first itself
    expect(opened('#view=paths')).toEqual([['place', 'paths', null, undefined, {}]]);
  });

  it('opens a task alone, and a card alone over its view', () => {
    expect(opened('#task=pub%2Fa')).toEqual([['task', 'pub/a']]);
    expect(opened('#view=stats&card=chart').map((c) => c[0])).toEqual(['place', 'card']);
  });

  it('leaves the app as it is for an address that names nothing, and for a pairing link', () => {
    for (const hash of ['', '#', '#view=nothing', `#pair=${'ab'.repeat(16)}`, `#pair=${'ab'.repeat(16)}&view=list`]) {
      expect(opened(hash), hash).toEqual([]);
    }
  });
});

describe('a pairing link pasted into the open tab', () => {
  /** The places gone to for the address the pairing left behind. */
  function pasted(hash: string): { went: boolean; calls: unknown[][] } {
    const calls: unknown[][] = [];
    const went = openPastedPlace({ openPlace: (...args) => void calls.push(args) }, { pathname: '/', search: '', hash });
    return { went, calls };
  }

  it('goes to the place the link named besides its code, with what the place keeps', () => {
    const tree = pasted('#view=tree');
    expect(tree.went).toBe(true);
    expect(tree.calls.map((c) => c[0])).toEqual(['tree']);
    const list = pasted('#view=list&open=pub%2Fa');
    expect(list.calls.map((c) => c.slice(0, 2))).toEqual([['list', 'pub/a']]);
  });

  it('stays where it is for a link that names no place, and while the code is still in the address', () => {
    for (const hash of ['', '#view=nothing', `#pair=${'ab'.repeat(16)}&view=tree`]) {
      expect(pasted(hash), hash).toEqual({ went: false, calls: [] });
    }
  });
});
