// What the page is doing in the background, for the status bar: the requests under way and what is being made, by what
// they are about ("loading reports"). `watch` wraps the page's `fetch`, so a new route needs no word here; what is
// short is not shown, or the bar would flicker with every click.

/** What is under way; each has its words (`work.<kind>`). */
export type WorkKind = 'tasks' | 'task' | 'documents' | 'learning' | 'meetings' | 'time' | 'figures' | 'plan' | 'search' | 'data' | 'save' | 'generate' | 'picture';

/** Under this nobody waits: about what still feels immediate. */
export const SHOW_AFTER = 120;
/** What was shown stays at least this long, so that it can be read. */
export const STAY = 500;
/** An order to ai-desktop is asked for once a second (pathJob.ts): it goes on between two questions. */
export const JOB_GAP = 2000;
/** What takes this long is told aloud too. */
export const TELL_AFTER = 2000;

/** The routes that are no work of the person's: the open stream, and what the page asks by the clock. */
const QUIET = new Set(['events', 'hello', 'vault_sync', 'claims_refresh', 'reminders', 'release_state', 'phone_view', 'commits_ci']);

const ROUTES: readonly [RegExp, WorkKind][] = [
  [/_job$/, 'generate'],
  [/^(snapshot|list_groups|order|areas|views|lists|enums|finished)$/, 'tasks'],
  [/^(task|task_tree|history|links)$/, 'task'],
  [/^(reports?|report_.*|reading|rule|asset)$/, 'documents'],
  [/^(paths?|learn_.*|competences|questions|xp|chapters)$/, 'learning'],
  [/^(meetings?|calendars|calendar_events|contacts?)$/, 'meetings'],
  [/^time_/, 'time'],
  [/^(activity|milestones|estimate|machines)$/, 'figures'],
  [/^plan_/, 'plan'],
  [/^search$/, 'search'],
  [/^(ops|upload)$/, 'save'],
];

/** What a request is about; null: nothing to show for it. */
export function kindOf(url: string): WorkKind | null {
  const name = /\/api\/tasks\/([a-z_]+)/.exec(url)?.[1];
  if (name === undefined || QUIET.has(name)) return null;
  return ROUTES.find(([route]) => route.test(name))?.[1] ?? 'data';
}

interface Running {
  count: number;
  shownAt: number | null;
  show?: ReturnType<typeof setTimeout>;
  hide?: ReturnType<typeof setTimeout>;
  tell?: ReturnType<typeof setTimeout>;
}

export class Work {
  #running = new Map<WorkKind, Running>();
  /** What has taken long. */
  #long: WorkKind[] = [];
  /** What is shown, the longest under way first. */
  shown = $state.raw<readonly WorkKind[]>([]);
  /** What is told aloud: only what takes long. */
  told = $state<WorkKind | null>(null);

  /** Something begins; the answer ends it (a second call does nothing). */
  start(kind: WorkKind): () => void {
    const at = this.#running.get(kind) ?? { count: 0, shownAt: null };
    this.#running.set(kind, at);
    at.count += 1;
    clearTimeout(at.hide);
    if (at.shownAt === null && at.count === 1) {
      if (kind === 'generate') this.#show(kind, at);
      else at.show = setTimeout(() => this.#show(kind, at), SHOW_AFTER);
    }
    let ended = false;
    return () => {
      if (ended) return;
      ended = true;
      at.count -= 1;
      if (at.count > 0) return;
      clearTimeout(at.show);
      if (at.shownAt === null) this.#running.delete(kind);
      else at.hide = setTimeout(() => this.#hide(kind, at), kind === 'generate' ? JOB_GAP : Math.max(0, at.shownAt + STAY - Date.now()));
    };
  }

  /** The same for a promise. */
  async during<T>(kind: WorkKind, work: () => Promise<T>): Promise<T> {
    const end = this.start(kind);
    try {
      return await work();
    } finally {
      end();
    }
  }

  /** `fetchFn`, whose requests to the hub are seen here while they wait for their answer. */
  watch(fetchFn: typeof fetch): typeof fetch {
    return (input, init) => {
      const kind = kindOf(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      return kind === null ? fetchFn(input, init) : this.during(kind, () => fetchFn(input, init));
    };
  }

  #show(kind: WorkKind, at: Running): void {
    at.shownAt = Date.now();
    this.shown = [...this.shown, kind];
    at.tell = setTimeout(() => {
      this.#long.push(kind);
      this.told = this.#long[0]!;
    }, TELL_AFTER);
  }

  #hide(kind: WorkKind, at: Running): void {
    clearTimeout(at.tell);
    this.#running.delete(kind);
    this.shown = this.shown.filter((k) => k !== kind);
    this.#long = this.#long.filter((k) => k !== kind);
    this.told = this.#long[0] ?? null;
  }
}
