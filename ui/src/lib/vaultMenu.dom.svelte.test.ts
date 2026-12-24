// @vitest-environment jsdom
// The menu "Project" open while the page still loads: the entries that are there stay where they are when the first list
// of tasks comes. The menu bar draws its lines by their place, so a line that comes above an entry makes the button of
// that entry the one of its neighbour: a click aimed at "Manage vaults" showed the folder (CI run 51465894839).
import MenuBar from 'appkit-ui/MenuBar.svelte';
import { flushSync, mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import { task } from './fixtures';
import type { Phase } from './app.svelte';
import { vaultMenuItems, type VaultMenuApp } from './vaultMenu';

describe('the menu "Project" while the page loads', () => {
  it('keeps the button of "Manage vaults" when the first list comes', () => {
    const done: string[] = [];
    let phase = $state<Phase>('starting');
    const app = () =>
      ({
        lang: 'en',
        phase,
        snapshot: phase === 'ready' ? { vault: { id: 'main' } } : null,
        tasks: phase === 'ready' ? [task('pub/a')] : [],
        vaultList: { active: 'main', vaults: [{ name: 'main', label: 'Work' }] },
        folderVaultList: null,
        vaultBusy: false,
        folderSwitching: false,
        machineActions: true,
        canChooseFolder: false,
        revealVault: async () => void done.push('reveal'),
        openVaults: () => void done.push('manage'),
      }) as unknown as VaultMenuApp;
    const props = {
      label: 'Menu',
      get menus() {
        return [{ id: 'project', label: 'Project', items: vaultMenuItems(app()) }];
      },
    };
    const bar = mount(MenuBar, { target: document.body, props });
    flushSync();
    document.querySelector<HTMLElement>('[data-for="project"]')!.click();
    flushSync();
    const manage = [...document.querySelectorAll<HTMLButtonElement>('button.mb-item')].find((b) => b.textContent?.includes('Manage vaults'))!;
    expect(manage.disabled).toBe(true);

    phase = 'ready';
    flushSync();
    expect(document.body.textContent).toContain('1 areas, 1 tasks');
    expect(manage.textContent).toContain('Manage vaults');
    expect(manage.disabled).toBe(false);
    manage.click();
    expect(done).toEqual(['manage']);
    unmount(bar);
  });
});
