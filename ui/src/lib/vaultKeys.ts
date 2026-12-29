// The keys of the preferences that belong to a vault, and the key one is kept under: `<key>@<vault>`. Shared by the page
// of the hub (hubPrefs.ts, by the name of the vault) and the web variant (web/vault-switch.ts, by the id of the folder).

/**
 * The keys of the preferences that belong to a vault: the filter, the order, the view (and the task open in it), the
 * named lists, the folded groups, the order of the graph, what the palette ranks (task ids among it), the start view,
 * the entries of the minutes not written yet (kept by meeting id, and another vault may hold a meeting of the same id)
 * the layer of the private study time in the calendar (one vault holds it, another is for work) and the pinned tabs.
 * Everything else (language, theme, columns, sizes) is the person's, the same in every vault.
 */
export const VAULT_KEYS: readonly string[] = [
  'tasks-desktop.filter',
  'tasks-desktop.sort',
  'tasks-desktop.view',
  'tasks-desktop.view-open',
  'tasks-desktop.lists',
  'tasks-desktop.folds',
  'tasks-desktop.graph-order',
  'tasks-desktop.frecency',
  'tasks-desktop.defaults',
  'tasks-desktop.minutes-drafts',
  'tasks-desktop.calendar-study',
  'tasks-desktop.tabs',
];

/** The key a preference of the vault `vault` is kept under. */
export function vaultKeyOf(key: string, vault: string): string {
  return `${key}@${vault}`;
}
