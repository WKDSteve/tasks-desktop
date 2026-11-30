// The variables of the hub's environment the engine gets besides the fixed ones (`GET/POST /api/tasks/engine_vars`,
// `engine_vars` of the hub's settings): names only, each with whether it is set on the machine of the hub, never a value
// (a variable may hold a secret). The hub checks a list again (appkit `valid_pass_name`); the page checks first so the
// person learns why at the field.

/** One variable as the hub names it. */
export interface EngineVar {
  name: string;
  /** Set (and not empty) in the hub's environment; null: not known yet (named here, not saved). */
  set: boolean | null;
}

/** The list of the hub. */
export interface EngineVars {
  vars: EngineVar[];
  /** The list the hub starts from when its settings name none. */
  defaults: string[];
  /** At most this many names. */
  max: number;
}

/** The longest name (appkit `MAX_PASS_NAME`). */
export const MAX_NAME = 64;

/** What the hub answers, or null for anything else (a hub without the list, the web variant). */
export function parseEngineVars(doc: unknown): EngineVars | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as { vars?: unknown; defaults?: unknown; max?: unknown };
  if (!Array.isArray(d.vars) || !Array.isArray(d.defaults) || typeof d.max !== 'number') return null;
  const vars: EngineVar[] = [];
  for (const v of d.vars) {
    if (typeof v !== 'object' || v === null) return null;
    const { name, set } = v as { name?: unknown; set?: unknown };
    if (typeof name !== 'string' || typeof set !== 'boolean') return null;
    vars.push({ name, set });
  }
  if (!d.defaults.every((n): n is string => typeof n === 'string')) return null;
  return { vars, defaults: d.defaults, max: d.max };
}

/**
 * Names the hub never passes on (appkit `valid_pass_name`, tasks-hub `valid_engine_vars`): the switches of the engine
 * (`TASKS_*`, the hub sets them from its settings or on purpose never) and what changes how Neovim, Lua or git start.
 */
const KEPT_OUT = ['NVIM', 'MYVIMRC', 'EXINIT', 'VIMINIT', 'VIMRUNTIME'];
const KEPT_OUT_PREFIXES = ['TASKS_', 'LIB_NVIM_', 'NVIM_', 'VIM', 'GIT_', 'XDG_', 'LUA_'];

/** Why `name` cannot join `names` (the list as it is in the dialog), or null when it can. */
export function refusalOf(name: string, names: readonly string[], max: number): 'invalid' | 'kept_out' | 'twice' | 'max' | null {
  if (name.length > MAX_NAME || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return 'invalid';
  const upper = name.toUpperCase();
  if (KEPT_OUT.includes(upper) || KEPT_OUT_PREFIXES.some((p) => upper.startsWith(p))) return 'kept_out';
  // a variable of Windows is one whatever its case
  if (names.some((n) => n.toUpperCase() === name.toUpperCase())) return 'twice';
  if (names.length >= max) return 'max';
  return null;
}
