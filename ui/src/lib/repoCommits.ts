// The commits of the person in the repos of the tiles (`/api/tasks/repos/commits`): read, and summed over the repos
// the person did not leave out. The hub reads and counts; here it is only checked and added.

export interface RepoCommitTimes {
  id: string;
  name: string;
  times: number[];
  truncated: boolean;
  /** The same for the tiles of one repository (a clone and its worktree). */
  repo: string;
}

export interface RepoCommits {
  repos: RepoCommitTimes[];
  /** Repos of the work, not read on a private machine. */
  work: number;
  failed: { id: string; name: string; why: string }[];
}

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string';

/** `null`: not a document of this kind. */
export function parseRepoCommits(doc: unknown): RepoCommits | null {
  if (!record(doc) || doc['kind'] !== 'hub.commits' || !Array.isArray(doc['repos']) || !record(doc['skipped'])) return null;
  const skipped = doc['skipped'];
  const repos = (doc['repos'] as unknown[]).flatMap((r) =>
    record(r) && text(r['id']) && text(r['name']) && Array.isArray(r['times'])
      ? [{ id: r['id'], name: r['name'], times: r['times'].filter((n): n is number => typeof n === 'number'), truncated: r['truncated'] === true, repo: text(r['repo']) ? r['repo'] : r['id'] }]
      : [],
  );
  const failed = (Array.isArray(skipped['failed']) ? (skipped['failed'] as unknown[]) : []).flatMap((f) =>
    record(f) && text(f['id']) && text(f['name']) && text(f['why']) ? [{ id: f['id'], name: f['name'], why: f['why'] }] : [],
  );
  return { repos, work: typeof skipped['work'] === 'number' ? skipped['work'] : 0, failed };
}

/** The sum over the repos not left out; `atLeast` when one of them was cut or could not be read. */
export function sumCommits(doc: RepoCommits, leftOut: ReadonlySet<string>): { value: number; atLeast: boolean; repos: number } {
  const counted = doc.repos.filter((r) => !leftOut.has(r.id));
  // A clone and a worktree of it are one repository: its commits count once.
  const once = new Map(counted.map((r) => [r.repo, r.times.length]));
  return {
    value: [...once.values()].reduce((n, commits) => n + commits, 0),
    atLeast: counted.some((r) => r.truncated) || doc.failed.some((f) => !leftOut.has(f.id)),
    repos: counted.length,
  };
}

const KEY = 'tasks-desktop.commits.left-out';

/** The ids of the repos the person does not want counted (kept in this browser; every repo counts until then). */
export function readLeftOut(): Set<string> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return new Set(Array.isArray(saved) ? saved.filter(text) : []);
  } catch {
    return new Set();
  }
}

export function writeLeftOut(ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify([...ids]));
  } catch {
    // a browser that keeps nothing: the choice holds for this page
  }
}
