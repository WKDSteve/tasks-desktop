// The view "Decisions" (`views/DecisionsView.svelte`): the order of the queue, what is shown under a filter and what an
// answer sends. Which decisions there are and which count as unanswered is the engine's (`tasks.decisions`); the page
// only shows (WEB-13).
import type { Decision, DecisionOption, Decisions } from './contract';

/** The windows of days offered; empty: all of them. The engine reads `since` as written here. */
export const PERIODS = ['', '8h', '2d', '7d'] as const;
export type Period = (typeof PERIODS)[number];

/** The unanswered first, of those the important first, then the oldest; answered ones newest first. */
export function queueOf(items: readonly Decision[], withAnswered: boolean): Decision[] {
  const open = items
    .filter((d) => d.status === 'open')
    .toSorted((a, b) => Number(b.weight === 'important') - Number(a.weight === 'important') || Date.parse(a.decided) - Date.parse(b.decided));
  if (!withAnswered) return open;
  return [...open, ...items.filter((d) => d.status !== 'open').toSorted((a, b) => Date.parse(b.decided) - Date.parse(a.decided))];
}

/** How many unanswered decisions of the area asked the period leaves out. */
export function olderOpen(doc: Decisions, area: string): number {
  const all = area ? (doc.open_by_area[area] ?? 0) : doc.open_count;
  return Math.max(0, all - doc.items.filter((d) => d.status === 'open').length);
}

/** The option the session took, and the others in their order. */
export function split(decision: Decision): { taken: DecisionOption | undefined; others: DecisionOption[] } {
  return { taken: decision.options.find((o) => o.ai), others: decision.options.filter((o) => !o.ai) };
}

export type Choice = { ok: true } | { option: number; text?: string } | { other: string };

/** What "Change" sends for what was picked and written; null while there is nothing to send. */
export function changeChoice(option: number | null, text: string): Choice | null {
  const words = text.trim();
  if (option !== null) return words ? { option, text: words } : { option };
  return words ? { other: words } : null;
}

/** The decision after `id` in the queue, from the start again at its end; null when there is no other one. */
export function after(queue: readonly Decision[], id: string, step = 1): string | null {
  if (queue.length === 0) return null;
  const at = queue.findIndex((d) => d.id === id);
  if (at < 0) return queue[0]?.id ?? null;
  return queue[(at + step + queue.length) % queue.length]?.id ?? null;
}
