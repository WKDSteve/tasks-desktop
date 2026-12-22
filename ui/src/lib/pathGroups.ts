// The list of the learning paths under their learning projects (`project_kind: learning`, capability `project_kind`): a
// learning project is the level above its paths, as a project is above its plans. Only the layout: which project is a
// learning project, which path belongs to it and how far it is are the engine's (`snapshot.projects`, `tasks.paths`).

import type { PathEntry } from './contract';
import { isLearningProject, type Project } from './projects';

export interface PathGroup<T> {
  /** The learning project; null: the paths of no learning project (of a project of work, or of none). */
  project: Project | null;
  paths: T[];
}

/**
 * The groups of the list: every learning project in the snapshot's order with its paths, the other paths last. `all`
 * are the open paths of the vault, `shown` those the area filter leaves, `has` whether the filter means an area. A
 * learning project without any open path is there too, by its own area (nowhere else in the page would name it); one
 * whose paths the filter hides is not. Without a learning project there is one group without a head: the plain list.
 */
export function pathGroups<T extends Pick<PathEntry, 'id' | 'project'>>(
  projects: readonly Project[],
  all: readonly T[],
  shown: readonly T[],
  has: (area: string) => boolean,
): PathGroup<T>[] {
  const groups: PathGroup<T>[] = [];
  const learning = new Set<string>();
  for (const project of projects) {
    if (!isLearningProject(project)) continue;
    learning.add(project.id);
    const paths = shown.filter((p) => p.project === project.id);
    const bare = !all.some((p) => p.project === project.id) && has(project.id.slice(0, project.id.indexOf('/')));
    if (paths.length > 0 || bare) groups.push({ project, paths });
  }
  const rest = shown.filter((p) => p.project === undefined || !learning.has(p.project));
  if (rest.length > 0) groups.push({ project: null, paths: rest });
  return groups;
}
