// The state of the hub's engine and the actions on it (`GET/POST /api/tasks/control`), for the tab Hub of the dialog
// Options: whether the engine answers, the code of its problem, and the one fixed action `restart_engine`. The page of
// the PC only; the web variant has no such route (its engine runs in the page).

/** The one action the hub takes. */
export const RESTART_ENGINE = 'restart_engine';

/** What the hub says. */
export interface HubControl {
  engine: { ready: boolean; problem: string | null };
  /** The actions this hub offers; none where it starts no engine anew (a hub without settings). */
  actions: string[];
}

/** What the hub answers, or null for anything else (a hub without the route, the web variant). */
export function parseHubControl(doc: unknown): HubControl | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as { engine?: unknown; actions?: unknown };
  if (typeof d.engine !== 'object' || d.engine === null || !Array.isArray(d.actions)) return null;
  const { ready, problem } = d.engine as { ready?: unknown; problem?: unknown };
  if (typeof ready !== 'boolean' || (problem !== null && typeof problem !== 'string')) return null;
  if (!d.actions.every((a): a is string => typeof a === 'string')) return null;
  return { engine: { ready, problem }, actions: d.actions };
}
