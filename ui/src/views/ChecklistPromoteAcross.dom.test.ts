// @vitest-environment jsdom
// "Make it a task" of an entry of a list with the areas of the other vaults of the hub: one group per vault (this one
// first), a choice there goes to `promote_across` with the vault and the area, and what came of it is told; without other
// vaults (one vault, the web variant) the choice is the areas of this vault as before.

import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError, type HubArea } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { ChecklistEntry } from '../lib/contract';
import ListsView from './ListsView.svelte';

type Made = ReturnType<typeof make>;

const ENTRY = {
  id: '_list-support/a',
  slug: 'a',
  title: 'Eintrag a',
  created: '2026-11-20T09:00:00Z',
  tags: [],
  text: '',
  file: '_list-support/a.md',
  etag: 'sha256:a',
} as ChecklistEntry;

const SUPPORT = { id: '_list-support', title: 'Support', created: '2026-11-01T08:00:00Z', total: 1, open: 1, etag: 'sha256:l1' };

const OTHERS = {
  vaults: [
    { name: 'tools', label: 'werkzeug-vault', areas: ['ALL', 'tasks-desktop'] },
    { name: 'gone', label: 'old-vault', error: 'this vault cannot be read' },
  ],
};

let mounted: ReturnType<typeof mount>[] = [];
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 8; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

async function boot(others: typeof OTHERS | null): Promise<{ m: Made; root: HTMLElement }> {
  return bootWith(make({ token: 't', now: new Date('2026-11-25T10:00:00').getTime() }), others);
}

function open(root: HTMLElement): void {
  root.querySelector<HTMLButtonElement>('[data-entry="_list-support/a"] [data-entry-open]')!.click();
}

async function bootWith(m: Made, others: typeof OTHERS | null): Promise<{ m: Made; root: HTMLElement }> {
  made = m;
  m.hub.capabilities = ['checklists', 'checklist'];
  m.hub.checklistLists = [SUPPORT];
  m.hub.checklistEntries.set('_list-support', [ENTRY]);
  m.hub.areaList = [{ name: 'SAP-Support' }, { name: 'CS' }] as HubArea[];
  m.hub.promoteTargetsDoc = others;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(ListsView, { target: root, props: { app: m.app } }));
  await settle();
  open(root);
  await settle();
  return { m, root };
}

function choose(root: HTMLElement, value: string): void {
  const select = root.querySelector<HTMLSelectElement>('[data-entry-area]')!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}

async function promote(root: HTMLElement): Promise<void> {
  root.querySelector<HTMLButtonElement>('[data-entry-promote]')!.click();
  await settle();
}

const sent = (m: Made) => m.hub.sent.flatMap((r) => r.ops);

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  made?.app.stop();
  made = undefined;
  document.body.innerHTML = '';
});

describe('an entry made a task of another vault', () => {
  it('offers the areas of each vault in a group of its own, this vault first, one that cannot be read shut', async () => {
    const { m, root } = await boot(OTHERS);
    const groups = [...root.querySelectorAll<HTMLOptGroupElement>('[data-entry-area] optgroup')];
    expect(groups.map((g) => g.label)).toEqual(['tasks-vault', 'werkzeug-vault', 'old-vault (nicht lesbar)']);
    expect(groups.map((g) => g.dataset.vault)).toEqual(['', 'tools', 'gone']);
    expect([...groups[0]!.querySelectorAll('option')].map((o) => o.value)).toEqual(['CS', 'SAP-Support']);
    expect([...groups[1]!.querySelectorAll('option')].map((o) => [o.value, o.textContent])).toEqual([
      ['/0/ALL', 'ALL'],
      ['/0/tasks-desktop', 'tasks-desktop'],
    ]);
    expect(groups[2]!.disabled).toBe(true);
    expect(groups[2]!.querySelectorAll('option')).toHaveLength(0);
    // read once for the vault read now, not again for the next entry opened
    expect(m.hub.promoteTargetsAsked).toBe(1);
  });

  it('reads the other vaults again when a vault is added while the entry is open', async () => {
    const { m } = await boot(OTHERS);
    expect(m.hub.promoteTargetsAsked).toBe(1);
    expect(await m.app.addVault('third', 'E:/third')).toBe(true);
    await settle();
    expect(m.hub.promoteTargetsAsked).toBe(2);
  });

  it('asks for the other vaults again at the next entry opened when a read failed', async () => {
    const m = make({ token: 't', now: new Date('2026-11-25T10:00:00').getTime() });
    m.hub.promoteTargetsFailures = 1;
    const { root } = await bootWith(m, OTHERS);
    expect(m.hub.promoteTargetsAsked).toBe(1);
    expect(root.querySelectorAll('[data-entry-area] optgroup')).toHaveLength(0);
    // the entry shut and opened again: read anew, and the other vaults are offered
    open(root);
    await settle();
    open(root);
    await settle();
    expect(m.hub.promoteTargetsAsked).toBe(2);
    const groups = [...root.querySelectorAll<HTMLOptGroupElement>('[data-entry-area] optgroup')];
    expect(groups.map((g) => g.dataset.vault)).toEqual(['', 'tools', 'gone']);
  });

  it('drops the answer of an older read that comes after the one of a newer', async () => {
    const m = make({ token: 't', now: new Date('2026-11-25T10:00:00').getTime() });
    const held: { release: () => void }[] = [];
    m.hub.promoteTargetsHeld = held;
    await bootWith(m, OTHERS);
    expect(held).toHaveLength(1);
    const newer = { vaults: [{ name: 'third', label: 'third-vault', areas: ['ALL'] }] };
    m.hub.promoteTargetsDoc = newer;
    expect(await m.app.addVault('third', 'E:/third')).toBe(true);
    await settle();
    expect(held).toHaveLength(2);
    held[1]!.release();
    await settle();
    expect(m.app.promoteTargets).toEqual(newer);
    held[0]!.release();
    await settle();
    expect(m.app.promoteTargets).toEqual(newer);
  });

  it('says that the delete of the entry stopped half way and the task holds all of it', async () => {
    const { m, root } = await boot(OTHERS);
    m.hub.promoteAcrossAnswer = {
      done: false,
      task: 'ALL/eintrag-a',
      vault: 'tools',
      step: 'entry_delete',
      entryGone: false,
      message: 'cannot delete a file of _list-support/a',
    };
    choose(root, '/0/ALL');
    await promote(root);
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toContain('tools:ALL/eintrag-a');
    expect(m.app.toast?.text).toContain('Dem Eintrag fehlen Dateien');
    expect(m.app.toast?.text).not.toContain('unverändert');
  });

  it('sends the entry on the version shown with the vault and the area, and tells the task made', async () => {
    const { m, root } = await boot(OTHERS);
    m.hub.promoteAcrossAnswer = { done: true, task: 'tasks-desktop/eintrag-a', moved: 2, vault: 'tools' };
    choose(root, '/0/tasks-desktop');
    await promote(root);
    expect(m.hub.promoteAcrossCalls).toEqual([{ id: '_list-support/a', if_match: 'sha256:a', vault: 'tools', area: 'tasks-desktop' }]);
    expect(sent(m)).toEqual([]);
    expect(m.app.toast?.kind).toBe('ok');
    expect(m.app.toast?.text).toContain('tools:tasks-desktop/eintrag-a');
  });

  it('says that the task was made and a later step failed, with the task to look at', async () => {
    const { m, root } = await boot(OTHERS);
    m.hub.promoteAcrossAnswer = { done: false, task: 'ALL/eintrag-a', vault: 'tools', step: 'attach', entryGone: false, message: 'disk full' };
    choose(root, '/0/ALL');
    await promote(root);
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toContain('tools:ALL/eintrag-a');
    expect(m.app.toast?.text).toContain('attach: disk full');
  });

  it('tells a conflict as a write of this page does', async () => {
    const { m, root } = await boot(OTHERS);
    m.hub.promoteAcrossAnswer = new ApiError(409, 'conflict', 'the entry changed since it was shown');
    choose(root, '/0/ALL');
    await promote(root);
    expect(m.app.toast?.kind).toBe('error');
    expect(m.hub.promoteAcrossCalls).toHaveLength(1);
    expect(sent(m)).toEqual([]);
  });

  it('keeps an area of this vault on the engine promotion within the vault', async () => {
    const { m, root } = await boot(OTHERS);
    choose(root, 'CS');
    await promote(root);
    expect(m.hub.promoteAcrossCalls).toEqual([]);
    expect(sent(m)).toEqual([{ op: 'entry_promote', id: '_list-support/a', area: 'CS', if_match: 'sha256:a', lang: m.app.lang }]);
  });

  it('offers the areas of this vault alone where the hub has no other vaults', async () => {
    const { root } = await boot(null);
    expect(root.querySelector('[data-entry-area] optgroup')).toBeNull();
    expect([...root.querySelectorAll<HTMLOptionElement>('[data-entry-area] option')].map((o) => o.value)).toEqual(['CS', 'SAP-Support']);
    expect(root.querySelector('[data-entry-allow]')).toBeNull();
  });
});

describe('another folder of the web variant the browser wants to be asked for first', () => {
  const ASK = {
    vaults: [
      { name: 'id-tools', label: 'werkzeug-vault', areas: ['ALL'] },
      { name: 'id-tri', label: 'tricentis-vault', access: 'prompt' as const },
    ],
  };

  it('shows its group shut and a button that asks for it, then reads the folders again and offers its areas', async () => {
    const { m, root } = await boot(ASK as unknown as typeof OTHERS);
    const groups = [...root.querySelectorAll<HTMLOptGroupElement>('[data-entry-area] optgroup')];
    expect(groups.map((g) => g.label)).toEqual(['tasks-vault', 'werkzeug-vault', 'tricentis-vault (erst Zugriff erlauben)']);
    expect(groups[2]!.disabled).toBe(true);
    const ask = root.querySelector<HTMLButtonElement>('[data-entry-allow="id-tri"]')!;
    expect(ask.type).toBe('button');
    expect(ask.textContent).toBe('Zugriff auf tricentis-vault erlauben');
    expect(m.hub.promoteTargetsAsked).toBe(1);

    m.hub.promoteTargetsDoc = { vaults: [ASK.vaults[0]!, { name: 'id-tri', label: 'tricentis-vault', areas: ['CS'] }] };
    ask.click();
    await settle();
    expect(m.hub.promoteAllowCalls).toEqual(['id-tri']);
    expect(m.hub.promoteTargetsAsked).toBe(2);
    expect(root.querySelector('[data-entry-allow]')).toBeNull();
    const now = [...root.querySelectorAll<HTMLOptGroupElement>('[data-entry-area] optgroup')];
    expect(now.map((g) => g.label)).toEqual(['tasks-vault', 'werkzeug-vault', 'tricentis-vault']);
    expect([...now[2]!.querySelectorAll('option')].map((o) => o.value)).toEqual(['/1/CS']);
  });

  it('says that the browser gave no access, and reads nothing again', async () => {
    const { m, root } = await boot(ASK as unknown as typeof OTHERS);
    m.hub.promoteAllowAnswer = 'denied';
    root.querySelector<HTMLButtonElement>('[data-entry-allow="id-tri"]')!.click();
    await settle();
    expect(m.hub.promoteTargetsAsked).toBe(1);
    expect(m.app.toast?.kind).toBe('error');
    expect(m.app.toast?.text).toBe('Der Browser gab keinen Zugriff auf den Ordner tricentis-vault.');
    expect(root.querySelector('[data-entry-allow="id-tri"]')).not.toBeNull();
  });

  it('heads the group of this folder with its name where there is no list of vaults (web variant)', async () => {
    const m = make({
      token: 't',
      now: new Date('2026-11-25T10:00:00').getTime(),
      folderVaults: {
        list: async () => [{ id: 'id-here', name: 'mein-ordner', active: true, access: 'granted' }],
        select: async () => 'same',
      },
    });
    // the web variant names no vaults of a hub (`/api/vaults` is not there)
    m.hub.vaultDoc = null;
    const { root } = await bootWith(m, ASK as unknown as typeof OTHERS);
    await m.app.loadFolderVaults();
    await settle();
    expect(m.app.vaultList).toBeNull();
    const first = root.querySelector<HTMLOptGroupElement>('[data-entry-area] optgroup')!;
    expect(first.label).toBe('mein-ordner');
  });
});
