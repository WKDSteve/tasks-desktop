// The areas to choose from, with how many tasks each would keep: the choice in the filter bar (AreaFilter) and the
// section of the side bar (SideTasks) offer the same.

import type { App } from './app.svelte';
import { areaLabel } from './filter';
import { translate, type Key } from './i18n';

export interface ChoiceOption {
  value: string;
  label: string;
  title?: string;
  suffix?: string;
}

/** `names`: the areas offered beside the groups; those with an open task unless said. */
export function areaOptions(app: App, names: readonly string[] = app.areaNames): ChoiceOption[] {
  const t = (key: Key, params: Record<string, string | number> = {}) => translate(app.lang, key, params);
  // Beside each area how many tasks it would keep under the other filters (switched off in Options).
  const counts = app.areaCountsShown ? app.areaCounts : null;
  const count = (name: string) => (counts ? { suffix: String(counts.get(name) ?? 0) } : {});
  return [
    // the area groups first: a name that stands for several areas (the engine's `area_groups`)
    ...app.areaGroups
      .filter((g) => !app.allAreaNames.includes(g.name))
      .map((g) => ({
        value: g.name,
        label: t('areas.group', { name: g.name }),
        title: t('areas.group.title', { members: g.members.join(', ') || '-' }),
        ...count(g.name),
      })),
    ...names
      .map((name) => ({ value: name, label: app.shortAreas ? areaLabel(name, app.allAreaNames) : name, title: name, ...count(name) }))
      .sort((x, y) => x.label.localeCompare(y.label)),
  ];
}

/** How the areas combine; counts from the first picture of the cache may still change when the hub answers. */
export function areasNote(app: App): string {
  const note = translate(app.lang, 'multi.note.areas');
  return app.areaCountsShown && app.cachedAt !== null ? `${note} ${translate(app.lang, 'multi.note.counts_cached')}` : note;
}
