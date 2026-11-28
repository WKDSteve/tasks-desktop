// The tree of the projects: project > stage > plan > open task, as the rows of a flat list that can be opened and closed.
// Nothing is reckoned here but the layout: the grouping into stages and the plans' tasks are `projectPage`'s, the
// figures are the engine's rollup.

import type { PlanInfo, Project } from './projects';
import { projectPage } from './projects';
import type { TaskEntry } from './contract';

export type TreeRow =
  | { kind: 'project'; key: string; level: 1; id: string; title: string; expandable: boolean; expanded: boolean; project: Project }
  | { kind: 'stage'; key: string; level: 2; phase: string | null }
  | { kind: 'plan'; key: string; level: 2 | 3; id: string; title: string; expandable: boolean; expanded: boolean; open: number; plan: PlanInfo }
  | { kind: 'task'; key: string; level: 2 | 3 | 4; id: string; title: string; own: boolean; task: TaskEntry; expandable: false; expanded: false };

export const projectKey = (id: string): string => `project:${id}`;
export const planKey = (id: string): string => `plan:${id}`;

/**
 * The rows of the tree for the nodes that are open (`opened`, by key). A project holds its own open tasks and its
 * plans; the plans sit under a heading for their stage only when the project has more than one stage (or a named one),
 * so a project with plans of no stage is not given an empty-looking layer.
 */
export function treeRows(
  projects: readonly Project[],
  plans: readonly PlanInfo[],
  tasks: readonly TaskEntry[],
  opened: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = [];
  for (const project of projects) {
    const page = projectPage(project, plans, tasks);
    const cards = page.stages.flatMap((s) => s.cards);
    const key = projectKey(project.id);
    const expandable = page.own.length > 0 || cards.length > 0;
    const expanded = expandable && opened.has(key);
    rows.push({ kind: 'project', key, level: 1, id: project.id, title: project.title, expandable, expanded, project });
    if (!expanded) continue;
    for (const task of page.own) rows.push({ kind: 'task', key: `own:${project.id}:${task.id}`, level: 2, id: task.id, title: task.title, own: true, task, expandable: false, expanded: false });
    const staged = page.stages.length > 1 || page.stages.some((s) => s.phase !== null);
    for (const stage of page.stages) {
      if (staged) rows.push({ kind: 'stage', key: `stage:${project.id}:${stage.phase ?? ''}`, level: 2, phase: stage.phase });
      const level = staged ? 3 : 2;
      for (const card of stage.cards) {
        const pkey = planKey(card.plan.id);
        const pexpandable = card.open.length > 0;
        const pexpanded = pexpandable && opened.has(pkey);
        rows.push({
          kind: 'plan',
          key: pkey,
          level,
          id: card.plan.id,
          title: card.plan.title,
          expandable: pexpandable,
          expanded: pexpanded,
          open: card.open.length,
          plan: card.plan,
        });
        if (!pexpanded) continue;
        for (const task of card.open) {
          rows.push({ kind: 'task', key: `task:${card.plan.id}:${task.id}`, level: (level + 1) as 3 | 4, id: task.id, title: task.title, own: false, task, expandable: false, expanded: false });
        }
      }
    }
  }
  return rows;
}

/** The keys of every node that can be opened: what "open all" opens. */
export function allKeys(projects: readonly Project[], plans: readonly PlanInfo[], tasks: readonly TaskEntry[]): Set<string> {
  const keys = new Set<string>();
  for (const project of projects) {
    keys.add(projectKey(project.id));
    for (const stage of projectPage(project, plans, tasks).stages) for (const card of stage.cards) keys.add(planKey(card.plan.id));
  }
  return keys;
}
