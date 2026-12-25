// @vitest-environment jsdom
// How old the claims of other machines are, beside the claim in the detail: of a claimed task and of a free one, and
// not a word where the vault shares none.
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

async function show(id: string, doc: Record<string, unknown>): Promise<HTMLElement> {
  const m = make({ token: 't' });
  m.hub.capabilities = ['claims', 'ops', 'claims_refresh'];
  m.hub.claimsDoc = { kind: 'tasks.claims_refresh', ...doc };
  const claim = { by: 'cdx:abc', since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired: false, host: 'OHANA' };
  m.hub.doc = snapshot([task('pub/held', { title: 'Held', claim }), task('pub/free', { title: 'Free' })]);
  await m.app.start(null);
  await m.app.setLang('en');
  await m.app.claimsFresh.beat();
  m.app.selectedId = id;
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
const said = (root: HTMLElement) => root.querySelector('[data-testid="claims-fresh"]')?.textContent;

describe('the age of the claims of other machines in the detail', () => {
  it('stands beside a claim and beside a free task', async () => {
    const shared = { shared: true, reached: false, age: 300, claims_rev: 'sha256:a' };
    expect(said(await show('pub/held', shared))).toBe('Claims of other machines: as of 5 min ago; origin does not answer.');
    drop?.();
    expect(said(await show('pub/free', shared))).toBe('Claims of other machines: as of 5 min ago; origin does not answer.');
  });

  it('is not there in a vault that shares no claims', async () => {
    const root = await show('pub/held', { shared: false });
    expect(root.querySelector('[data-testid="detail-claim"]')).not.toBeNull();
    expect(said(root)).toBeUndefined();
  });
});
