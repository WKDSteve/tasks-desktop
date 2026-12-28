// The title of the tab (and of the window of the desktop app, which takes it over): the app and the vault it reads, so
// that two open vaults are told apart.

import type { App } from './app.svelte';

/** The part of the app the title is made of. */
export type TitleApp = Pick<App, 'phase' | 'vaultList' | 'folderVaultList'>;

/** The longest name of a folder in the title; a tab shows less, a list of windows not much more. */
const MAX = 60;

/**
 * `Tasks - tasks-vault`; only the name of the app while no vault is known, and in a tab without a
 * session (signed out). The name is that of the folder, never its
 * path: the hub's `label` of the vault it reads, or the folder the web variant reads. Control and format characters
 * (a folder may be named with them) are left out.
 */
export function pageTitle(app: TitleApp, name: string): string {
  if (app.phase === 'needs_pairing') return name;
  const list = app.vaultList;
  const vault = list?.vaults.find((v) => v.name === list.active)?.label ?? app.folderVaultList?.find((v) => v.active)?.name ?? '';
  const clean = vault.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim();
  if (clean === '') return name;
  const letters = [...clean];
  return `${name} - ${letters.length > MAX ? `${letters.slice(0, MAX - 1).join('')}…` : clean}`;
}
