// A learning path made of the text of a draft (the dialog `views/PathDraftDialog.svelte`): the engine judges the draft
// (`path_from_draft`, first as a dry run, then for real) exactly as `check` judges a path and writes it only when nothing
// is wrong. The page builds no check of its own: it sends the text, lays out the findings (line, code, message) as plain
// text and offers "create" only for the very text the engine passed.

import { PATH_DRAFT_MAX, type Op } from './api';
import type { PathDraftReport, Result } from './contract';

/** The size of a draft in bytes of its UTF-8 text: the stricter way to count, so a draft passed here is never too big for the engine. */
export function draftBytes(text: string): number {
  return new TextEncoder().encode(text).length;
}

/** A draft above the limit of the engine is never sent: the dialog says so with the limit. */
export function tooLarge(text: string): boolean {
  return draftBytes(text) > PATH_DRAFT_MAX;
}

/** The operation for a draft (`path_from_draft`). */
export function draftOp(area: string, text: string): Op {
  return { op: 'path_from_draft', area, text };
}

/** The key a probe holds for: the area and the exact text. Another text or area asks again. */
export function draftKey(area: string, text: string): string {
  return JSON.stringify([area, text]);
}

export interface DraftFinding {
  line: number;
  code: string;
  severity: 'error' | 'warn' | 'info';
  message: string;
}

/** What the engine said of a draft. */
export type DraftAnswer =
  /** Nothing is wrong: `dry` says it was only the probe; `id` is the path made (or that would be made). */
  | { kind: 'passed'; dry: boolean; id: string; file: string; renamed: boolean; promoted: number; hints: DraftFinding[] }
  /** Findings: nothing was written. */
  | { kind: 'blocked'; findings: DraftFinding[]; hints: DraftFinding[] }
  /** The request itself was refused (an unknown area, a draft too big, no engine): the engine's words. */
  | { kind: 'refused'; message: string };

/** The findings in the order of the draft, errors before the rest on one line. */
function ordered(list: PathDraftReport['findings'] | undefined): DraftFinding[] {
  const rank = { error: 0, warn: 1, info: 2 } as const;
  return [...(list ?? [])].sort((a, b) => a.line - b.line || rank[a.severity] - rank[b.severity]);
}

/** The answer of the one entry of a result of `path_from_draft`. */
export function answerOf(result: Result | null): DraftAnswer {
  const entry = result?.results[0];
  if (!entry) return { kind: 'refused', message: '' };
  if (!entry.ok) return { kind: 'refused', message: entry.error?.message ?? entry.error?.code ?? '' };
  const hints = ordered(entry.draft?.hints);
  if (entry.outcome === 'blocked') return { kind: 'blocked', findings: ordered(entry.draft?.findings), hints };
  const e = entry as { file?: string; renamed?: boolean };
  return {
    kind: 'passed',
    dry: result?.dry_run === true,
    id: entry.id ?? '',
    file: e.file ?? '',
    renamed: e.renamed === true,
    promoted: entry.draft?.tasks.length ?? 0,
    hints,
  };
}

/** The start and the end of line `line` (1-based, of the draft text) as offsets, to select it in the field; null: no such line. */
export function lineRange(text: string, line: number): [number, number] | null {
  if (!Number.isInteger(line) || line < 1) return null;
  let start = 0;
  for (let n = 1; n < line; n++) {
    const next = text.indexOf('\n', start);
    if (next < 0) return null;
    start = next + 1;
  }
  const end = text.indexOf('\n', start);
  return [start, end < 0 ? text.length : end];
}
