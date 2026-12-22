// What the page keeps in this browser per vault of the hub (src/lib/hubPrefs.ts), as a test reads and sets it: under the
// name of the vault the page read last.

import type { Page } from '@playwright/test';

type VaultKey = 'filter' | 'sort' | 'view' | 'defaults';

export async function vaultPref(page: Page, name: VaultKey): Promise<string | null> {
  return page.evaluate((key) => localStorage.getItem(`${key}@${localStorage.getItem('tasks-desktop.vault')}`), `tasks-desktop.${name}`);
}

export async function setVaultPref(page: Page, name: VaultKey, value: string): Promise<void> {
  await page.evaluate(([key, v]) => localStorage.setItem(`${key}@${localStorage.getItem('tasks-desktop.vault')}`, v), [`tasks-desktop.${name}`, value] as const);
}
