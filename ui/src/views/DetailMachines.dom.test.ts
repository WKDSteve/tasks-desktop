// @vitest-environment jsdom
// The machines of a task in the detail: a row per fact the document holds, only from an engine that says it can.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import Detail from './Detail.svelte';

let drop: (() => void) | undefined;
afterEach(() => {
  drop?.();
  drop = undefined;
  document.body.replaceChildren();
});

async function show(capabilities: string[]): Promise<HTMLElement> {
  const m = make({ token: 't' });
  m.hub.capabilities = capabilities;
  m.hub.doc = snapshot([task('pub/a', { title: 'A', worked_on: ['alpha', 'beta'], checked_on: ['pool-pi'] })]);
  await m.app.start(null);
  await m.app.setLang('en');
  m.app.selectedId = 'pub/a';
  const root = document.createElement('div');
  document.body.append(root);
  const view = mount(Detail, { target: root, props: { app: m.app } });
  flushSync();
  drop = () => {
    void unmount(view);
    m.app.stop();
  };
  return root;
}
const row = (root: HTMLElement, id: string) => root.querySelector(`[data-testid="detail-machines-${id}"]`)?.textContent?.trim();

describe('the machines of a task in the detail', () => {
  it('names where it was worked on and where its commits were checked', async () => {
    const root = await show(['ops', 'machines', 'checked_on']);
    expect(row(root, 'worked')).toBe('alpha, beta');
    expect(row(root, 'checked')).toBe('pool-pi The result may have been red.');
    expect(row(root, 'finished')).toBeUndefined();
  });

  it('says nothing for an engine without the capabilities', async () => {
    const root = await show(['ops']);
    expect(row(root, 'worked')).toBeUndefined();
    expect(row(root, 'checked')).toBeUndefined();
  });
});
