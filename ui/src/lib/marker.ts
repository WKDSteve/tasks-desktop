// The marker file of a vault (`tasks-vault.json`) as the hub tells of it: whether it is there, the version of its folder
// layout, and why the engine refuses it. The engine judges the file; the page only shows what it said.

/** The code of the hub for a vault whose marker file the engine refuses (`hello.engine.problem`). */
export const MARKER_PROBLEM = 'vault_invalid';

export interface VaultMarker {
  present: boolean;
  /** `null` for a file that is not there or is refused. */
  layoutVersion: number | null;
  /** The engine's words for a refused file (one line, no path); the event stream leaves them out. */
  problem: string | null;
}

/** What the hub said, or `null` for anything else (an engine or a hub that does not tell of it). */
export function parseMarker(value: unknown): VaultMarker | null {
  if (typeof value !== 'object' || value === null) return null;
  const { present, layout_version: version, problem } = value as { present?: unknown; layout_version?: unknown; problem?: unknown };
  if (typeof present !== 'boolean') return null;
  return {
    present,
    layoutVersion: typeof version === 'number' && Number.isInteger(version) && version > 0 ? version : null,
    problem: typeof problem === 'string' && problem !== '' ? problem : null,
  };
}
