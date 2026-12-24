// Questions for the self check of a learning path, proposed by ai-desktop (job `path-questions`, docs/JOBS.md there; the
// job itself: `pathJob.ts`). A question is foreign text: it is shown as text, and written only through the engine
// (`path_questions`), which makes one line of it that opens no section.

import { answerLine, type PathText } from './pathJob';

/** The text of a path as it would go out (`POST /api/tasks/questions_text`). */
export interface QuestionsText extends PathText {
  /** How many questions are asked for. */
  count: number;
  /** How many the path has. */
  have: number;
}

/** A proposed question and the number of the point it is about (`index` of the tree), when it names one. */
export interface Proposal {
  question: string;
  point?: number;
}

/** As the engine takes them at once (`selfcheck.MAX_ADD`). */
export const MAX_PROPOSALS = 20;

/** The questions of a checked answer; what is not one line of text is left out. */
export function readProposals(draft: unknown): Proposal[] {
  const raw = (draft as { questions?: unknown } | null | undefined)?.questions;
  const out: Proposal[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const { question, point } = (entry ?? {}) as { question?: unknown; point?: unknown };
    const text = answerLine(question);
    if (text === null || out.some((p) => p.question === text)) continue;
    out.push(typeof point === 'string' && /^\d{1,6}$/.test(point) ? { question: text, point: Number(point) } : { question: text });
    if (out.length === MAX_PROPOSALS) break;
  }
  return out;
}
