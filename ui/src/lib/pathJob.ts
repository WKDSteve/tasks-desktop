// A job of ai-desktop about a learning path: the hub builds the text a model sees and passes on the checked answer; this
// file asks and waits. What the answer holds is read by who asks (`pathQuestions.ts`, `pathXp.ts`).

import type { DraftJob } from './suggestFields';

/** What every text of a path comes with. */
export interface PathText {
  text: string;
  /** Names this very text: the hub sends no other. */
  digest: string;
  /** One of the areas of the path is private or not classified. */
  private: boolean;
  /** The version of the path the text was made of: the answer names its points by their number there. */
  etag?: string | null;
}

export interface PathJobState {
  status: string;
  draft?: unknown;
  draft_error?: string;
  error?: string;
  note?: string;
}

/** The four steps of a job, as the hub offers them for one kind. */
export interface PathJobSteps {
  ask(path: string, digest: string): Promise<DraftJob>;
  job(id: string): Promise<PathJobState>;
  confirm(id: string): Promise<void>;
  drop(id: string): Promise<void>;
}

export interface PathJobOptions {
  confirm(): Promise<boolean>;
  /** False once nobody waits (the form was closed). */
  wanted(): boolean;
  sleep?(ms: number): Promise<void>;
  interval?: number;
  maxMs?: number;
  now?(): number;
}

export type PathJobOutcome<T> = { kind: 'answer'; answer: T } | { kind: 'declined' } | { kind: 'failed'; why: string };

/**
 * Ask about `path` with the text of `digest` and wait for the answer, which `read` turns into what is shown (`null`: it
 * holds nothing). A private path on a model that is not local runs only after `confirm()`; a no, or a form closed while it
 * asked, puts the waiting job away. Nothing is written.
 */
export async function runPathJob<T>(
  steps: PathJobSteps,
  path: string,
  digest: string,
  read: (draft: unknown) => T | null,
  opts: PathJobOptions,
): Promise<PathJobOutcome<T>> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = opts.now ?? Date.now;
  const job = await steps.ask(path, digest);
  if (job.status === 'prefilled') return { kind: 'failed', why: job.note ?? 'ai-desktop runs two jobs already; try again later' };
  if (job.status === 'needs_confirmation') {
    if (!opts.wanted() || !(await opts.confirm())) {
      try {
        await steps.drop(job.job_id);
      } catch {
        // it stays in the dashboard of ai-desktop, where it can be put away by hand; nothing was sent to a model
      }
      return { kind: 'declined' };
    }
    await steps.confirm(job.job_id);
  }
  const deadline = now() + (opts.maxMs ?? 10 * 60 * 1000);
  for (;;) {
    if (!opts.wanted()) return { kind: 'declined' };
    const state = await steps.job(job.job_id);
    if (state.status === 'done') {
      const answer = read(state.draft);
      return answer !== null ? { kind: 'answer', answer } : { kind: 'failed', why: state.draft_error ?? 'the answer holds no proposal' };
    }
    if (state.status === 'failed' || state.status === 'cancelled') return { kind: 'failed', why: state.error ?? state.status };
    if (now() > deadline) return { kind: 'failed', why: 'the answer did not come in time; it is in the dashboard of ai-desktop' };
    await sleep(opts.interval ?? 1000);
  }
}

/** One line of text of an answer, trimmed; `null` for anything else (no text, empty, a control character). */
export function answerLine(value: unknown): string | null {
  if (typeof value !== 'string' || /[\p{Cc}\u2028\u2029]/u.test(value)) return null;
  return value.trim() || null;
}
