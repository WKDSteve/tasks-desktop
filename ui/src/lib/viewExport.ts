// The rows of the view that is shown, for the export: the tasks the page draws, in its order and with the group each
// stands in. The same functions that make the groups of the views make these; nothing is sorted or reckoned here.

import { COLUMNS, columnsOf } from './board';
import type { TaskEntry } from './contract';
import type { ExportRow } from './export';
import type { Group } from './groups';
import type { Stage } from './plan';

/** The board: a column for each status, in the order of the columns, the engine's order inside. */
export function boardRows(tasks: readonly TaskEntry[]): ExportRow[] {
  const columns = columnsOf(tasks);
  return COLUMNS.flatMap((column) => columns[column].map((task) => ({ task, group: column })));
}

/** The plan: the stages in order (the tasks without a stage last, as the view has them), named as the view names them. */
export function stageRows(stages: readonly Stage[], name: (stage: number | null) => string): ExportRow[] {
  return stages.flatMap((s) => s.tasks.map((task) => ({ task, group: name(s.stage) })));
}

/** A saved view shown as columns or as a list: its groups in order, named as the view names them (the group of no value). */
export function groupRows(groups: readonly Group<TaskEntry>[], label: (value: string) => string): ExportRow[] {
  return groups.flatMap((g) => g.items.map((task) => ({ task, group: label(g.value) })));
}

/** A saved view shown as a matrix: the cells row by row, the column as the group and the row beside it. */
export function cellRows(cells: readonly { row: string; column: string; items: TaskEntry[] }[], label: (value: string) => string): ExportRow[] {
  return cells.flatMap((c) => c.items.map((task) => ({ task, group: label(c.column), row: label(c.row) })));
}

/** How the values of a view's groups (and of a matrix's rows) are named. */
export interface GroupWords {
  group: (value: string) => string;
  row: (value: string) => string;
}

/** The values as they are. */
export const AS_THEY_ARE: GroupWords = { group: (v) => v, row: (v) => v };

/** The rows with their group and row named by `words` (the tasks stay as they are). */
export function relabel(rows: readonly ExportRow[], words: GroupWords): ExportRow[] {
  return rows.map((r) => ({
    ...r,
    ...(r.group === undefined ? {} : { group: words.group(r.group) }),
    ...(r.row === undefined ? {} : { row: words.row(r.row) }),
  }));
}

/** Only the marked tasks, when some are marked: the marks say what is meant. */
export function onlyMarked(rows: readonly ExportRow[], marks: ReadonlySet<string>): ExportRow[] {
  return marks.size === 0 ? [...rows] : rows.filter((r) => marks.has(r.task.id));
}

/**
 * The tasks without the id of a plan or a project that may not leave: a task of a public area can stand in a plan or
 * a project kept in a private one, or play into such a plan (`touches`), whose id names that area. The field goes (of
 * `touches` only the plans that may not leave, the key when none is left), the task stays.
 */
export function withoutPlansOf(rows: readonly ExportRow[], allowed: (id: string) => boolean): ExportRow[] {
  return rows.map((r) => {
    const planGoes = r.task.plan !== undefined && !allowed(r.task.plan);
    const projectGoes = r.task.project !== undefined && !allowed(r.task.project);
    const touches = r.task.touches?.filter((id) => allowed(id));
    const touchesGo = touches !== undefined && touches.length !== r.task.touches?.length;
    if (!planGoes && !projectGoes && !touchesGo) return r;
    const task = { ...r.task };
    if (planGoes) delete task.plan;
    if (projectGoes) delete task.project;
    if (touchesGo) {
      if (touches.length > 0) task.touches = touches as [string, ...string[]];
      else delete task.touches;
    }
    return { ...r, task };
  });
}

/**
 * The rows that may leave the page, and how many tasks may not: a task of a private or unclassified area stays in
 * the app (rules WEB-17 and SRV-21), as it stays out of the browser's cache. A task counts once, however many rows.
 */
export function mayLeave(rows: readonly ExportRow[], allowed: (task: TaskEntry) => boolean): { rows: ExportRow[]; kept: number } {
  const out: ExportRow[] = [];
  const kept = new Set<string>();
  for (const row of rows) {
    if (allowed(row.task)) out.push(row);
    else kept.add(row.task.id);
  }
  return { rows: out, kept: kept.size };
}

/** An area whose tasks do not leave the page on their own, and why: its class is private, or it has none. */
export interface HeldArea {
  name: string;
  isPrivate: boolean;
}

/**
 * What the page asks before an export takes anything of areas that are not released: which they are, whether the export
 * also holds something that is (then the released part alone can go), and what goes on with the areas the person let go.
 */
export interface ExportAsk {
  areas: HeldArea[];
  some: boolean;
  /** No area of the vault has a class at all: the list of classes is missing, not one entry of it. */
  noClasses: boolean;
  go(released: ReadonlySet<string>): unknown;
}

/** No area let go by hand: only the classes decide. */
export const NO_AREAS: ReadonlySet<string> = new Set();

/** How many tasks the rows hold (a task in two groups is one). */
export function taskCount(rows: readonly ExportRow[]): number {
  return new Set(rows.map((r) => r.task.id)).size;
}
