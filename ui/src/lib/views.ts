// Saved views: a way to look at the tasks (which ones, grouped by which field, drawn how), kept in the vault as a file
// of its own so it is the same on every machine (`tasks.views`, `view_save`, `view_delete`). The engine judges a view
// and its version; this file only turns a view into what the page needs (its selection as a filter of the list) and the
// person's changes into the operations the engine takes.

import type { Op } from './api';
import type { GroupField, Groupings, View, ViewSelect } from './contract';
import { emptyFilter, type Filter } from './filter';

/** What a `view_save` carries: the view without what its file adds (the id, the version, the dates). */
export interface ViewForm {
  title: string;
  display: View['display'];
  group_by: GroupField;
  group_by2?: GroupField;
  collapsed?: string[];
  select?: ViewSelect;
}

/**
 * The fields a view may be grouped by (`GroupField` of the contract). `tasks.groupings` names more (`outcome`, capability
 * `outcome`): a field to count by, which `view_save` refuses as `group_by`.
 */
const VIEW_FIELDS: Record<GroupField, true> = {
  status: true,
  prio: true,
  actor: true,
  kind: true,
  effort: true,
  value: true,
  tags: true,
  plan: true,
  phase: true,
  touches: true,
  project: true,
  area: true,
  state: true,
  cross: true,
};

/** Every field a view can be grouped by (each has its words `views.field.<field>`). */
export const VIEW_FIELD_NAMES = Object.keys(VIEW_FIELDS) as GroupField[];

/**
 * The title of the plan or project a group of `field` stands for: a group by plan, by the plans a task plays into
 * (`touches`) or by project is named by the title of its file; `undefined` for any other field, and for an id the
 * snapshot does not know (the group then keeps the id).
 */
export function groupTitle(
  field: string,
  value: string,
  files: { plans?: readonly { id: string; title: string }[]; projects?: readonly { id: string; title: string }[] },
): string | undefined {
  const list = field === 'plan' || field === 'touches' ? files.plans : field === 'project' ? files.projects : undefined;
  return list?.find((f) => f.id === value)?.title;
}

/** Whether a view can be grouped by `field`. */
export function isViewField(field: string): field is GroupField {
  return Object.hasOwn(VIEW_FIELDS, field);
}

type GroupingField = Groupings['fields'][number];

/** `tasks.groupings` with only the fields a view can be grouped by. */
export type ViewGroupings = Omit<Groupings, 'fields'> & { fields: (GroupingField & { field: GroupField })[] };

/** The groupings with only the fields a view can be grouped by, in the engine's order. */
export function viewGroupings(groupings: Groupings): ViewGroupings {
  return { ...groupings, fields: groupings.fields.filter((f): f is GroupingField & { field: GroupField } => isViewField(f.field)) };
}

/** How a view can be drawn, in the order the page offers them. */
export const DISPLAYS: readonly View['display'][] = ['columns', 'list', 'matrix'];

/** The longest title the engine takes, in characters. */
export const TITLE_MAX = 300;

/** A selection that narrows nothing: every open task. */
export function emptySelect(): ViewSelect {
  return { areas: [], statuses: [], actors: [], kinds: [], tags: [], plans: [] };
}

/** The lists of a selection, in the order the form shows them (the tags left out after the tags); the text search is the last. */
export type SelectKey = 'areas' | 'statuses' | 'actors' | 'kinds' | 'tags' | 'no_tags' | 'plans' | 'projects' | 'query';

/**
 * What a selection holds, as the parts that narrow something: a list that is empty narrows nothing and is left out, a
 * text that is blank too. No part at all means every open task.
 */
export function selectParts(select: ViewSelect): { key: SelectKey; values: string[] }[] {
  const lists = ['areas', 'statuses', 'actors', 'kinds', 'tags', 'no_tags', 'plans', 'projects'] as const;
  const parts: { key: SelectKey; values: string[] }[] = [];
  for (const key of lists) {
    const values = select[key] ?? [];
    if (values.length > 0) parts.push({ key, values: [...values] });
  }
  const query = select.query?.trim();
  if (query) parts.push({ key: 'query', values: [query] });
  return parts;
}

/** The title as the engine takes it (one line, trimmed, at most `TITLE_MAX` characters), or null when it is empty. */
export function cleanTitle(title: string): string | null {
  const line = title.replace(/\s*[\r\n\t]+\s*/g, ' ').trim();
  if (line === '') return null;
  return [...line].slice(0, TITLE_MAX).join('');
}

/** The view as a `view_save` carries it back. */
export function formOf(view: View): ViewForm {
  return {
    title: view.title,
    display: view.display,
    group_by: view.group_by,
    ...(view.group_by2 !== undefined ? { group_by2: view.group_by2 } : {}),
    collapsed: [...view.collapsed],
    select: { ...view.select },
  };
}

/**
 * The selection of a view as a filter of the list, so the tasks it shows are found the way the list finds them (no second
 * rule): areas, statuses and actors as they are, kinds, tags, plans and projects as the fields of the filter, the tags
 * left out (`no_tags`) as the tags the filter leaves out, the words of the query. A tag in both lists stays in both, as
 * the engine reads them: the exclusion wins.
 */
export function filterOfSelect(select: ViewSelect): Filter {
  const fields: Filter['fields'] = {};
  if (select.kinds.length > 0) fields.kind = [...select.kinds];
  if (select.tags.length > 0) fields.tag = [...select.tags];
  if (select.plans.length > 0) fields.plan = [...select.plans];
  if ((select.projects?.length ?? 0) > 0) fields.project = [...(select.projects ?? [])];
  return {
    ...emptyFilter,
    areas: [...select.areas],
    statuses: [...select.statuses],
    actors: [...select.actors],
    query: select.query ?? '',
    fields,
    notTags: [...(select.no_tags ?? [])],
  };
}

/**
 * The part of a filter a view can keep. "Not written" (`none`) has no word in a view and is left out, as is what a view
 * does not hold (ranges, dates, reminders, the other fields): `dropped` says whether anything was. The projects only
 * when `projects` says the engine selects by them (`select.projects`, the field `project` of `tasks.groupings`), the
 * tags left out only when `noTags` says it reads them (`select.no_tags`, capability `view_no_tags`); each list is carried
 * only when it narrows, so an engine without it never reads the word.
 */
export function selectOfFilter(
  filter: Filter,
  { projects = false, noTags = false }: { projects?: boolean; noTags?: boolean } = {},
): { select: ViewSelect; dropped: boolean } {
  let dropped = false;
  const keep = (list: readonly string[] | undefined): string[] => {
    const out = (list ?? []).filter((v) => v !== 'none');
    if (out.length !== (list ?? []).length) dropped = true;
    return out;
  };
  const select: ViewSelect = {
    areas: keep(filter.areas),
    statuses: keep(filter.statuses),
    actors: keep(filter.actors),
    kinds: keep(filter.fields.kind),
    tags: keep(filter.fields.tag),
    plans: keep(filter.fields.plan),
  };
  if (projects) {
    const chosen = keep(filter.fields.project);
    if (chosen.length > 0) select.projects = chosen;
  }
  if (noTags) {
    const left = keep(filter.notTags);
    if (left.length > 0) select.no_tags = left;
  }
  const query = filter.query.trim();
  if (query !== '') select.query = query;
  const kept = new Set(projects ? ['kind', 'tag', 'plan', 'project'] : ['kind', 'tag', 'plan']);
  for (const [key, values] of Object.entries(filter.fields)) {
    if (!kept.has(key) && (values?.length ?? 0) > 0) dropped = true;
  }
  // A view selects a task by any of its tags; "all of these tags" has no place in it.
  if (filter.matchAll.includes('tag') && select.tags.length > 1) dropped = true;
  if (
    Object.keys(filter.others).length > 0 ||
    filter.missing.length > 0 ||
    Object.keys(filter.ranges).length > 0 ||
    Object.keys(filter.dates).length > 0 ||
    filter.updated !== '' ||
    filter.reminder !== '' ||
    filter.cross ||
    filter.quickWin ||
    filter.overdue ||
    filter.claims.length > 0 ||
    // An engine without `view_no_tags` has no word for a tag left out: the hint names it.
    (!noTags && filter.notTags.length > 0)
  ) {
    dropped = true;
  }
  return { select, dropped };
}

/** A new view in `area` (the engine names the file after the title). */
export function createOp(area: string, form: ViewForm): Op {
  return { op: 'view_save', area, view: form };
}

/** `view` changed to `form`, on the version that was read. */
export function saveOp(view: View, form: ViewForm): Op {
  return { op: 'view_save', id: view.id, view: form, if_match: view.etag };
}

/** `view` deleted, on the version that was read. */
export function deleteOp(view: View): Op {
  return { op: 'view_delete', id: view.id, if_match: view.etag };
}

/** The group `value` folded when it is open and open when it is folded. */
export function toggledGroup(collapsed: readonly string[], value: string): string[] {
  return collapsed.includes(value) ? collapsed.filter((v) => v !== value) : [...collapsed, value];
}
