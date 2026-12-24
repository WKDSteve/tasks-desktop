// XP for the points of a learning path and rewards for its levels, proposed by ai-desktop (job `path-xp`, docs/JOBS.md
// there; the job itself: `pathJob.ts`). A proposal becomes a row with its value filled in; the person changes it, ticks it
// and takes it, and the engine writes the ticked ones at once (`path_xp`).

import type { Op } from './api';
import type { PathDocument, PathLevel, PathNode } from './contract';
import { answerLine, type PathText } from './pathJob';
import { parseXp, pointRef } from './paths';

/** The text of a path as it would go out (`POST /api/tasks/xp_text`), and for how many points and levels it asks. */
export interface XpText extends PathText {
  points: number;
  levels: number;
}

export interface XpProposals {
  /** By the number of the point (`index` of the tree the text was made of). */
  points: { index: number; xp: number; why?: string }[];
  /** By the `ref` of the level. */
  rewards: { ref: string; reward: string }[];
}

/** The values of a checked answer, or `null` when it holds none; an entry of another form is left out. */
export function readXp(draft: unknown): XpProposals | null {
  const raw = (draft ?? {}) as { points?: unknown; rewards?: unknown };
  const out: XpProposals = { points: [], rewards: [] };
  for (const entry of Array.isArray(raw.points) ? raw.points : []) {
    const { point, xp, why } = (entry ?? {}) as { point?: unknown; xp?: unknown; why?: unknown };
    if (typeof point !== 'string' || !/^\d{1,6}$/.test(point) || typeof xp !== 'number' || typeof parseXp(String(xp)) !== 'number') continue;
    const index = Number(point);
    if (out.points.some((p) => p.index === index)) continue;
    const reason = answerLine(why);
    out.points.push({ index, xp, ...(reason !== null ? { why: reason } : {}) });
  }
  for (const entry of Array.isArray(raw.rewards) ? raw.rewards : []) {
    const { level, reward } = (entry ?? {}) as { level?: unknown; reward?: unknown };
    const text = answerLine(reward);
    if (typeof level !== 'string' || text === null || out.rewards.some((r) => r.ref === level)) continue;
    out.rewards.push({ ref: level, reward: text });
  }
  return out.points.length + out.rewards.length > 0 ? out : null;
}

/** A proposed value as the form holds it: what it is for, what is typed, whether it is taken. */
export interface XpRow<T> {
  target: T;
  value: string;
  on: boolean;
}
export type PointRow = XpRow<PathNode> & { why?: string };
export type RewardRow = XpRow<PathLevel>;

/** Whether a point carries XP of its own: it has no children and is no task. */
const ownXp = (node: PathNode): boolean => node.children === 0 && node.promoted === undefined;

/**
 * The rows of an answer about the tree `doc`, in its order. A point that carries no XP of its own (it has children or
 * became a task: the engine refuses those), a level whose reward is granted, and what the tree does not have are left out.
 */
export function xpRows(doc: Pick<PathDocument, 'nodes' | 'levels'>, answer: XpProposals): { points: PointRow[]; rewards: RewardRow[] } {
  const xp = new Map(answer.points.map((p) => [p.index, p]));
  const rewards = new Map(answer.rewards.map((r) => [r.ref, r.reward]));
  return {
    points: doc.nodes.flatMap((node) => {
      const p = xp.get(node.index);
      return p && ownXp(node) ? [{ target: node, value: String(p.xp), on: false, ...(p.why !== undefined ? { why: p.why } : {}) }] : [];
    }),
    rewards: (doc.levels ?? []).flatMap((level) => {
      const reward = rewards.get(level.ref);
      return reward !== undefined && !level.given ? [{ target: level, value: reward, on: false }] : [];
    }),
  };
}

/**
 * The point of `nodes` a row is about, when the path was read again since: the one with its key, else the one at its
 * place with its text. `undefined` when it is gone, has children now or became a task: it carries no XP of its own then.
 */
export function samePoint(nodes: readonly PathNode[], target: PathNode): PathNode | undefined {
  const found = target.key !== undefined ? nodes.find((n) => n.key === target.key) : nodes.find((n) => n.index === target.index && n.label === target.label);
  return found && ownXp(found) ? found : undefined;
}

/** The level of `levels` a row is about, as `samePoint`: the same place with the same threshold, its reward not granted. */
export function sameLevel(levels: readonly PathLevel[] | undefined, target: PathLevel): PathLevel | undefined {
  return levels?.find((l) => l.ref === target.ref && l.kind === target.kind && l.threshold === target.threshold && !l.given);
}

/**
 * The operation that writes the ticked rows on the version of `doc`; or the first row whose value cannot be written (said,
 * never sent). Rows whose point or level is gone are left out; `null` when nothing is left.
 */
export function xpOpOf(
  doc: Pick<PathDocument, 'nodes' | 'levels'> & { path: Pick<PathDocument['path'], 'id' | 'etag'> },
  points: readonly PointRow[],
  rewards: readonly RewardRow[],
): Op | { invalid: { list: 'points' | 'rewards'; row: number } } | null {
  const xp: [string, number][] = [];
  for (const [row, r] of points.entries()) {
    const node = r.on ? samePoint(doc.nodes, r.target) : undefined;
    if (!node) continue;
    const n = parseXp(r.value);
    if (typeof n !== 'number') return { invalid: { list: 'points', row } };
    xp.push([pointRef(node), n]);
  }
  const texts: [string, string][] = [];
  for (const [row, r] of rewards.entries()) {
    const level = r.on ? sameLevel(doc.levels, r.target) : undefined;
    if (!level) continue;
    const text = r.value.trim();
    if (text === '') return { invalid: { list: 'rewards', row } };
    texts.push([level.ref, text]);
  }
  if (xp.length + texts.length === 0) return null;
  return {
    op: 'path_xp',
    id: doc.path.id,
    ...(xp.length > 0 ? { points: Object.fromEntries(xp) } : {}),
    ...(texts.length > 0 ? { rewards: Object.fromEntries(texts) } : {}),
    ...(doc.path.etag ? { if_match: doc.path.etag } : {}),
  };
}
