// Questions for the self check of a learning path, proposed by ai-desktop (job `path-questions`, docs/JOBS.md there).
// The hub builds the text a model sees and passes on the checked answer; this file asks, waits and reads the answer
// once more. A question is foreign text: it is shown as text, and written only through the engine (`path_questions`),
// which makes one line of it that opens no section.

import type { DraftJob } from './suggestFields';

/** The text of a path as it would go out (`POST /api/tasks/questions_text`). */
export interface QuestionsText {
  text: string;
  /** Names this very text: the hub sends no other. */
  digest: string;
  /** How many questions are asked for. */
  count: number;
  /** How many the path has. */
  have: number;
  /** One of the areas of the path is private or not classified. */
  private: boolean;
}

export interface QuestionsState {
  status: string;
  draft?: unknown;
  draft_error?: string;
  error?: string;
  note?: string;
}

/** A proposed question and the number of the point it is about (`index` of the tree), when it names one. */
export interface Proposal {
  question: string;
  point?: number;
}

export interface QuestionsHub {
  askQuestions(path: string, digest: string): Promise<DraftJob>;
  questionsJob(job: string): Promise<QuestionsState>;
  confirmQuestions(job: string): Promise<void>;
  dropQuestions(job: string): Promise<void>;
}

/** As the engine takes them at once (`selfcheck.MAX_ADD`). */
export const MAX_PROPOSALS = 20;

/** The questions of a checked answer; what is not one line of text is left out. */
export function readProposals(draft: unknown): Proposal[] {
  const raw = (draft as { questions?: unknown } | null | undefined)?.questions;
  const out: Proposal[] = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const { question, point } = (entry ?? {}) as { question?: unknown; point?: unknown };
    if (typeof question !== 'string' || /[\p{Cc}\u2028\u2029]/u.test(question)) continue;
    const text = question.trim();
    if (text === '' || out.some((p) => p.question === text)) continue;
    out.push(typeof point === 'string' && /^\d{1,6}$/.test(point) ? { question: text, point: Number(point) } : { question: text });
    if (out.length === MAX_PROPOSALS) break;
  }
  return out;
}

export type QuestionsOutcome = { kind: 'questions'; questions: Proposal[] } | { kind: 'declined' } | { kind: 'failed'; why: string };

/**
 * Ask for questions of `path` with the text of `digest` and wait for them. A private path on a model that is not local
 * runs only after `confirm()`; a no, or a form closed while it asked, puts the waiting job away. Nothing is written.
 */
export async function runQuestions(
  hub: QuestionsHub,
  path: string,
  digest: string,
  opts: {
    confirm(): Promise<boolean>;
    /** False once nobody waits (the form was closed). */
    wanted(): boolean;
    sleep?(ms: number): Promise<void>;
    interval?: number;
    maxMs?: number;
    now?(): number;
  },
): Promise<QuestionsOutcome> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = opts.now ?? Date.now;
  const job = await hub.askQuestions(path, digest);
  if (job.status === 'prefilled') return { kind: 'failed', why: job.note ?? 'ai-desktop runs two jobs already; try again later' };
  if (job.status === 'needs_confirmation') {
    if (!opts.wanted() || !(await opts.confirm())) {
      try {
        await hub.dropQuestions(job.job_id);
      } catch {
        // it stays in the dashboard of ai-desktop, where it can be put away by hand; nothing was sent to a model
      }
      return { kind: 'declined' };
    }
    await hub.confirmQuestions(job.job_id);
  }
  const deadline = now() + (opts.maxMs ?? 10 * 60 * 1000);
  for (;;) {
    if (!opts.wanted()) return { kind: 'declined' };
    const state = await hub.questionsJob(job.job_id);
    if (state.status === 'done') {
      const questions = readProposals(state.draft);
      return questions.length > 0 ? { kind: 'questions', questions } : { kind: 'failed', why: state.draft_error ?? 'the answer holds no question' };
    }
    if (state.status === 'failed' || state.status === 'cancelled') return { kind: 'failed', why: state.error ?? state.status };
    if (now() > deadline) return { kind: 'failed', why: 'the answer did not come in time; it is in the dashboard of ai-desktop' };
    await sleep(opts.interval ?? 1000);
  }
}
