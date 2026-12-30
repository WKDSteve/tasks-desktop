import { describe, expect, it } from 'vitest';
import { readRoute } from 'appkit-ui/route';
import { routePlace } from './history';
import { documentRoute, routedAlone, routedIntent, routedTask, standsAlone, taskRoute, viewRoute, withoutIntentRoute, withTaskRoute } from './route';

describe('the route of a task in a window of its own', () => {
  it('names the task in the fragment and reads it back', () => {
    expect(taskRoute('lib.nvim/alpha')).toBe('#task=lib.nvim%2Falpha');
    for (const id of ['lib.nvim/alpha', 'a b/ä&ö=#?', 'x/y']) expect(routedTask(taskRoute(id))).toBe(id);
    expect(routedTask('task=pub%2Fa')).toBe('pub/a');
    expect(routedTask('#pair=abc&task=pub%2Fa')).toBe('pub/a');
  });

  it('takes no task from another fragment, a broken one, or an id that cannot be one', () => {
    expect(routedTask('')).toBeNull();
    expect(routedTask('#pair=0123')).toBeNull();
    expect(routedTask('#task=')).toBeNull();
    expect(routedTask('#task=%E0%A4%A')).toBeNull();
    expect(routedTask(`#task=${'a'.repeat(301)}`)).toBeNull();
    expect(routedTask('#task=a%0Ab')).toBeNull();
    expect(routedTask('#tasks=pub%2Fa')).toBeNull();
  });

  it('sets the task of a fragment or takes it out, and keeps the rest of it', () => {
    expect(withTaskRoute('#task=pub%2Fa', null)).toBe('');
    expect(withTaskRoute('', null)).toBe('');
    expect(withTaskRoute('#', null)).toBe('');
    expect(withTaskRoute('#other=1&task=pub%2Fa', null)).toBe('#other=1');
    expect(withTaskRoute('#task=pub%2Fa', 'pub/b')).toBe('#task=pub%2Fb');
    expect(withTaskRoute('#other=1', 'pub/a')).toBe('#task=pub%2Fa&other=1');
    expect(withTaskRoute('', 'pub/a')).toBe(taskRoute('pub/a'));
    expect(routedTask(withTaskRoute('#task=pub%2Fa&task=pub%2Fb', 'pub/c'))).toBe('pub/c');
  });
});

describe('the route of a view in a new tab', () => {
  const viewOf = (hash: string) => routePlace(readRoute(hash))?.view ?? null;

  it('names the view in the fragment and the history reads it back, beside a task', () => {
    expect(viewRoute('plan')).toBe('#view=plan');
    expect(viewOf(viewRoute('plan'))).toBe('plan');
    expect(viewOf('#task=a%2Fb&view=done')).toBe('done');
  });

  it('takes no name that is no view, and nothing from another fragment', () => {
    for (const hash of ['#view=<img src=x>', '#view=', '#view=PLAN', '#pair=abc', '']) expect(viewOf(hash)).toBeNull();
  });
});

describe('the address of "Paste an intent"', () => {
  it('is one part of the fragment, read whatever stands beside it, and taken out alone', () => {
    expect(routedIntent('#intent=1')).toBe(true);
    expect(routedIntent('pair=00ff&intent=1')).toBe(true);
    for (const hash of ['', '#intent', '#intent=0', '#xintent=1', '#intent=11']) expect(routedIntent(hash)).toBe(false);
    expect(withoutIntentRoute('#intent=1')).toBe('');
    expect(withoutIntentRoute('#view=list&intent=1&open=pub%2Fa')).toBe('#view=list&open=pub%2Fa');
    expect(withoutIntentRoute('#view=list')).toBe('#view=list');
  });

  it('survives the pairing code leaving the address, as the task of `open --task` does', async () => {
    const { takePairingCode } = await import('appkit-ui/pair');
    for (const [hash, kept] of [
      ['#pair=00ff00ff00ff00ff00ff00ff00ff00ff&intent=1', '#intent=1'],
      ['#pair=00ff00ff00ff00ff00ff00ff00ff00ff&task=lib.nvim/fix-it', '#task=lib.nvim%2Ffix-it'],
    ] as const) {
      let address = '';
      const code = takePairingCode({ pathname: '/', search: '', hash }, { replaceState: (_s: unknown, _t: string, url: string) => void (address = url) } as never, undefined, { keepRoute: true });
      expect(code).toBe('00ff00ff00ff00ff00ff00ff00ff00ff');
      expect(address).toBe(`/${kept}`);
    }
    expect(routedTask('#task=lib.nvim%2Ffix-it')).toBe('lib.nvim/fix-it');
  });
});

describe('a document alone in its window', () => {
  it('is named by the place of the page and one word more', () => {
    const route = documentRoute('paths', { path: 'pub/a b&c' });
    expect(route).toBe('#view=paths&path=pub%2Fa%20b%26c&alone=1');
    expect(routedAlone(route)).toBe(true);
    expect(routedAlone('#view=paths&path=alone')).toBe(false);
    // What is not there is no part of the address.
    expect(documentRoute('reports', { report: 'pub/r', file: '' })).toBe('#view=reports&report=pub%2Fr&alone=1');
  });

  it('is only for the views that show documents', () => {
    expect(standsAlone('lookup')).toBe(true);
    expect(standsAlone('inbox')).toBe(false);
  });
});
