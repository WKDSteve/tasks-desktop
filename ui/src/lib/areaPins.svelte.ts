// The tabs a person pinned in the areas of the rail: a task, a plan or a document, each kept in the area it was pinned
// in, in this browser and per vault. The strip (AreaTabs.svelte, the kit's TabStrip) shows them after the views.
//
// A tab carries a title and an id. As with everything else the browser keeps (App.mayRememberArea), those of an area
// that may not be put there are not written: such a tab stays until the page closes.

import { PinnedTabs, type Tab } from 'appkit-ui/shell';
import { AREAS, type AreaId } from './shellAreas';

export const PINS_KEY = 'tasks-desktop.tabs';

export type PinKind = 'task' | 'plan' | 'report';
const KINDS: readonly string[] = ['task', 'plan', 'report'] satisfies PinKind[];

/** The id of the tab of a thing: what it is, and its id in the vault. */
export const pinId = (kind: PinKind, id: string): string => `${kind}:${id}`;

/** What the tab `id` is the tab of; null for a view, or a kind this page does not know. */
export function pinnedThing(id: string): { kind: PinKind; id: string } | null {
  const at = id.indexOf(':');
  const kind = id.slice(0, at);
  return at > 0 && KINDS.includes(kind) ? { kind: kind as PinKind, id: id.slice(at + 1) } : null;
}

/** The tab of a thing. A task stays in the view it is pinned in; a plan and a document have theirs. */
export function pinOf(kind: PinKind, id: string, label: string, view: string): Tab {
  const name = encodeURIComponent(id);
  const href = {
    task: `#view=${view}&open=${name}&full=1`,
    plan: `#view=plan&plan=${name}`,
    report: `#view=${reportView(id)}&report=${name}`,
  }[kind];
  return { id: pinId(kind, id), label, href };
}

/** The view a document is read in: a reference work is `<area>/ref/<name>`. */
export const reportView = (id: string): 'references' | 'reports' => (/^[^/]+\/ref\//.test(id) ? 'references' : 'reports');

type Store = Pick<Storage, 'getItem' | 'setItem'>;
type Kept = Partial<Record<AreaId, Tab[]>>;

export class AreaPins {
  readonly #tabs: ReadonlyMap<AreaId, PinnedTabs>;
  /** Of each area the whole list last written, and what of it the browser got. */
  readonly #whole = new Map<AreaId, { tabs: Tab[]; kept: string }>();

  constructor(
    private readonly prefs: Store,
    /** May the browser keep a thing of this id? */
    private readonly mayKeep: (id: string) => boolean,
    /** A tab was pinned that the browser does not keep. */
    private readonly onheld: (label: string) => void = () => undefined,
  ) {
    // All at once, not when an area is shown first: state made inside a `$derived` is not watched by it.
    this.#tabs = new Map(
      AREAS.map(({ id }) => [
        id,
        new PinnedTabs(id, {
          getItem: () => this.#get(id),
          setItem: (_key, text) => this.#set(id, JSON.parse(text) as Tab[]),
        }),
      ]),
    );
  }

  /** The pinned tabs of an area. */
  of(area: AreaId): PinnedTabs {
    return this.#tabs.get(area)!;
  }

  /** A thing got another id (a task taken to another area): its tabs follow it, each in its place. */
  renamed(kind: PinKind, from: string, to: string): void {
    for (const tabs of this.#tabs.values()) {
      const at = tabs.list.findIndex((tab) => tab.id === pinId(kind, from));
      const old = tabs.list[at];
      if (!old) continue;
      const view = new URLSearchParams(old.href.slice(1)).get('view') ?? 'list';
      tabs.unpin(old.id);
      tabs.pin(pinOf(kind, to, old.label, view));
      tabs.move(pinId(kind, to), at);
    }
  }

  #all(): Kept {
    try {
      const all: unknown = JSON.parse(this.prefs.getItem(PINS_KEY) ?? '{}');
      return typeof all === 'object' && all !== null && !Array.isArray(all) ? (all as Kept) : {};
    } catch {
      return {};
    }
  }

  #get(area: AreaId): string {
    const kept = JSON.stringify(this.#all()[area] ?? []);
    const whole = this.#whole.get(area);
    if (!whole) return kept;
    if (whole.kept === kept) return JSON.stringify(whole.tabs);
    // Another window changed them: its list, and after it what only this one has.
    return JSON.stringify([...(JSON.parse(kept) as Tab[]), ...whole.tabs.filter((tab) => !this.#keeps(tab))]);
  }

  #set(area: AreaId, tabs: Tab[]): void {
    const kept = tabs.filter((tab) => this.#keeps(tab));
    const before = this.#whole.get(area)?.tabs ?? [];
    this.prefs.setItem(PINS_KEY, JSON.stringify({ ...this.#all(), [area]: kept }));
    this.#whole.set(area, { tabs, kept: JSON.stringify(kept) });
    const held = tabs.find((tab) => !kept.includes(tab) && !before.some((one) => one.id === tab.id));
    if (held) this.onheld(held.label);
  }

  #keeps(tab: Tab): boolean {
    const thing = pinnedThing(tab.id);
    return thing !== null && this.mayKeep(thing.id);
  }
}
