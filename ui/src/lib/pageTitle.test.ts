import { describe, expect, it } from 'vitest';
import { pageTitle, type TitleApp } from './pageTitle';

const hub = (active: string, label = 'tasks-vault'): TitleApp =>
  ({ phase: 'ready', vaultList: { active, vaults: [{ name: 'main', label, main: true }, { name: 'side', label: 'tricentis-vault', main: false }] }, folderVaultList: null }) as TitleApp;

describe('the title of the tab', () => {
  it('names the folder of the vault the hub reads, and the other one after a switch', () => {
    expect(pageTitle(hub('main'), 'Tasks')).toBe('Tasks - tasks-vault');
    expect(pageTitle(hub('side'), 'Tasks')).toBe('Tasks - tricentis-vault');
  });

  it('names the folder the web variant reads', () => {
    const folders = [{ id: 'a', name: 'old', active: false, access: 'gone' }, { id: 'b', name: 'my-vault', active: true, access: 'granted' }];
    expect(pageTitle({ phase: 'ready', vaultList: null, folderVaultList: folders } as TitleApp, 'Tasks')).toBe('Tasks - my-vault');
  });

  it('is the name of the app alone while no vault is known', () => {
    expect(pageTitle({ phase: 'ready', vaultList: null, folderVaultList: null }, 'Tasks')).toBe('Tasks');
    expect(pageTitle({ phase: 'ready', vaultList: null, folderVaultList: [] }, 'Tasks')).toBe('Tasks');
    expect(pageTitle(hub('gone'), 'Tasks')).toBe('Tasks');
    expect(pageTitle(hub('main', ' \u202e\n'), 'Tasks')).toBe('Tasks');
  });

  it('is the name of the app alone in a tab without a session', () => {
    expect(pageTitle({ ...hub('main'), phase: 'needs_pairing' }, 'Tasks')).toBe('Tasks');
  });

  it('leaves out what turns or breaks the line, and cuts a long name', () => {
    expect(pageTitle(hub('main', 'a\u202eb\nc'), 'Tasks')).toBe('Tasks - a b c');
    expect(pageTitle(hub('main', 'x'.repeat(200)), 'Tasks')).toBe(`Tasks - ${'x'.repeat(59)}…`);
  });
});
