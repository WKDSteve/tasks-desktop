// The form of a milestone (`milestone_new`, `milestone_set`): what it starts from, what is sent, and at which field a
// refusal of the engine is said. The rules (which ids can be members, when a milestone may be reached or kept open) are
// the engine's: this file sends what the person chose and shows what the engine answers.

import type { Op } from './api';
import type { MilestoneDocument, MilestoneEntry, ResultEntry } from './contract';
import type { PickOption } from './picker';

/** The states a person can set; `done` stays what it is on a milestone that is reached. */
export const FORM_STATES = ['planning', 'doing', 'parked'] as const;

export interface MilestoneForm {
  /** The milestone being changed, and the version it was read in; none for a new one. */
  id?: string;
  etag?: string;
  area: string;
  title: string;
  /** `YYYY-MM-DD`, or empty. */
  due: string;
  status: 'planning' | 'doing' | 'parked' | 'done';
  close: 'auto' | 'manual';
  summary: string;
  includes: string[];
}

/** A new milestone in `area`. */
export function emptyMilestone(area = ''): MilestoneForm {
  return { area, title: '', due: '', status: 'doing', close: 'auto', summary: '', includes: [] };
}

/** The form of a milestone that is there, as it was read. */
export function formOfMilestone(m: MilestoneEntry): MilestoneForm {
  return {
    id: m.id,
    ...(m.etag ? { etag: m.etag } : {}),
    area: m.area,
    title: m.title,
    due: m.due ?? '',
    status: m.status ?? 'doing',
    close: m.close,
    summary: m.summary,
    includes: [...m.includes],
  };
}

const sameList = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Whether the form says something else than what it was opened with. */
export function milestoneDirty(form: MilestoneForm, was: MilestoneForm): boolean {
  return (
    form.area !== was.area ||
    form.title.trim() !== was.title.trim() ||
    form.due !== was.due ||
    form.status !== was.status ||
    form.close !== was.close ||
    form.summary.trim() !== was.summary.trim() ||
    !sameList(form.includes, was.includes)
  );
}

/**
 * The operation that writes the form: a new milestone with the keys that are set, or the keys that were changed on the
 * version the form was opened on (`null` takes a key away). Null: nothing was changed, nothing is sent.
 */
export function milestoneOp(form: MilestoneForm, was: MilestoneForm): Op | null {
  const title = form.title.trim();
  const summary = form.summary.trim();
  if (form.id === undefined) {
    return {
      op: 'milestone_new',
      area: form.area,
      title,
      ...(form.status === 'done' ? {} : { status: form.status }),
      close: form.close,
      ...(form.due ? { due: form.due } : {}),
      ...(form.includes.length > 0 ? { includes: [...form.includes] } : {}),
      ...(summary ? { summary } : {}),
    };
  }
  const patch: Record<string, unknown> = {};
  if (title !== was.title.trim()) patch['title'] = title;
  if (form.due !== was.due) patch['due'] = form.due || null;
  if (form.status !== was.status) patch['status'] = form.status;
  if (form.close !== was.close) patch['close'] = form.close;
  if (summary !== was.summary.trim()) patch['summary'] = summary || null;
  if (!sameList(form.includes, was.includes)) patch['includes'] = form.includes.length > 0 ? [...form.includes] : null;
  if (Object.keys(patch).length === 0) return null;
  return { op: 'milestone_set', id: form.id, patch, ...(form.etag ? { if_match: form.etag } : {}) };
}

/** Where a refusal belongs: at the members, at the state, or at no field of its own. */
export interface MilestoneRefusal {
  field: 'includes' | 'status' | null;
  /** The words of the engine. */
  message: string;
  /** The members it names: the ones that are not done, or that cannot be members. */
  ids: string[];
}

/** What the engine refused, or null when it did not. */
export function refusalOf(result: Pick<ResultEntry, 'ok' | 'error'> | undefined): MilestoneRefusal | null {
  if (!result || result.ok) return null;
  const details = (result.error?.details ?? {}) as { problems?: unknown; holding?: unknown; hint?: unknown };
  const message = result.error?.message ?? result.error?.code ?? '';
  if (Array.isArray(details.problems) && details.problems.length > 0) {
    const problems = details.problems as { target?: unknown; message?: unknown }[];
    const texts = problems.map((p) => (typeof p.message === 'string' ? p.message : '')).filter((x) => x !== '');
    return { field: 'includes', message: texts.length > 0 ? texts.join('; ') : message, ids: problems.flatMap((p) => (typeof p.target === 'string' ? [p.target] : [])) };
  }
  if (Array.isArray(details.holding)) return { field: 'status', message, ids: details.holding.filter((x): x is string => typeof x === 'string') };
  if (typeof details.hint === 'string') return { field: 'status', message: `${message} (${details.hint})`, ids: [] };
  return { field: null, message, ids: [] };
}

/** The words of the engine with the title of the milestone in the place of its id. */
export function saidOf(refusal: MilestoneRefusal, id: string | undefined, title: string): string {
  if (id === undefined || id === '' || title.trim() === '') return refusal.message;
  // the id as a whole: `a/x` is no part of `a/x-2`, `a/x/y` or `b/a/x`
  const whole = new RegExp(String.raw`(?<![\w/.-])${id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\w/-]|\.\w)`, 'g');
  return refusal.message.replace(whole, () => `"${title}"`);
}

/** Something that can be a member, as the page knows it. */
export interface Candidate {
  id: string;
  title: string;
  /** The word for what it is (Task, Plan ...). */
  kind: string;
  area?: string;
}

/** The entries of the choice of members: title, then what it is and its id; those of `area` first, each id once. */
export function memberOptions(candidates: readonly Candidate[], area: string): PickOption[] {
  const seen = new Set<string>();
  const out: PickOption[] = [];
  for (const c of candidates) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    out.push({ value: c.id, label: c.title || c.id, detail: `${c.kind} · ${c.id}`, ...((c.area ?? c.id.split('/')[0]) === area ? { near: true } : {}) });
  }
  return out;
}

/** The titles of the members a milestone has already: a finished one is in no list of open things. */
export function memberTitles(doc: Pick<MilestoneDocument, 'members'> | null): Map<string, string> {
  return new Map((doc?.members ?? []).flatMap((m) => (m.title ? [[m.id, m.title] as const] : [])));
}
