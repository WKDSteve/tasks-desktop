// The places in code of a task (`code:`) as the section "Betrifft" of the detail shows them: grouped by repo, in the
// order the task names them. The engine resolves each place (`tasks.code_places`: repo, the state of the docmap map,
// the addresses on GitHub) and the hub says whether it opens the docmap page here; the page computes nothing of that
// (WEB-13). It only refuses an address that is not GitHub's, as it does for a commit (`commitUrl`).

import type { CodePlacesAnswer } from './api';

export type CodePlace = CodePlacesAnswer['places'][number];

/** A repo of the section: its name, its address on GitHub (when the engine has one) and its places. */
export interface CodeRepo {
  repo: string;
  github: string | null;
  places: CodePlace[];
}

const REPO_URL = /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}$/;
const FILE_URL = /^https:\/\/github\.com\/[A-Za-z0-9-]{1,39}\/[A-Za-z0-9._-]{1,100}(?:\/blob\/HEAD\/[A-Za-z0-9._~%/-]+)?$/;

/** The address of a repository on GitHub as the engine gave it, or null for anything else. */
export function repoHref(url: unknown): string | null {
  return typeof url === 'string' && REPO_URL.test(url) ? url : null;
}

/** The address of a file on GitHub as the engine gave it (or of the repository, for its root), or null. */
export function fileHref(url: unknown): string | null {
  return typeof url === 'string' && FILE_URL.test(url) && !url.includes('/../') && !url.endsWith('/..') ? url : null;
}

/** The places grouped by repo, the repos and the places in the order the task names them. */
export function byRepo(places: readonly CodePlace[]): CodeRepo[] {
  const out: CodeRepo[] = [];
  for (const place of places) {
    let group = out.find((g) => g.repo === place.repo);
    if (!group) {
      group = { repo: place.repo, github: repoHref(place.github), places: [] };
      out.push(group);
    }
    if (group.github === null) group.github = repoHref(place.github);
    group.places.push(place);
  }
  return out;
}

/** How a place reads: its path (`/` for the root of the repo) and, behind `#`, the function. */
export function placeLabel(place: Pick<CodePlace, 'path' | 'name'>): string {
  const path = place.path === '' ? '/' : place.path;
  return place.name ? `${path}#${place.name}` : path;
}
