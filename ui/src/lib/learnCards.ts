// The question cards of the tab "Lernpläne": the questions of `## Selbstcheck` of the learning paths, answered one after
// the other. Which question is due, when it comes again and how often it was known are the engine's
// (`tasks.learn_questions`, the operation `question_answer`; WEB-13): this file only picks, and keeps the place in a run.

import type { LearnQuestions, ResultEntry } from './contract';

export type Question = LearnQuestions['items'][number];
export type QuestionPath = LearnQuestions['paths'][number];

/** The questions the engine calls due today, in its order. */
export const dueQuestions = (items: readonly Question[]): Question[] => items.filter((q) => q.state === 'due');

/** The questions of `path` never answered, in the order of the file. */
export const newQuestions = (items: readonly Question[], path: string): Question[] =>
  items.filter((q) => q.path === path && q.state === 'new').toSorted((a, b) => a.index - b.index);

/** The questions answered on `today`: their answer can still be changed (the engine replaces the one of the day). */
export const answeredOn = (items: readonly Question[], today: string): Question[] => items.filter((q) => q.answered === today);

/** The first day a question of `paths` comes again, or undefined when none waits. */
export const nextDay = (paths: readonly QuestionPath[]): string | undefined =>
  paths
    .map((p) => p.next_due)
    .filter((day) => day !== undefined)
    .toSorted()[0];

export interface Card {
  readonly question: Question;
  /** What the person typed as their own answer; it stays on the page and is never sent. */
  draft: string;
  /** The answer to compare with is shown. */
  revealed: boolean;
  /** What was chosen in this run, with the day the question comes again (the engine's); null before. */
  given: { known: boolean; due: string } | null;
}

/** A run through some cards: the questions as they were at its start, so that an answer moves none of them. */
export interface Run {
  readonly cards: Card[];
  at: number;
}

export const newRun = (questions: readonly Question[]): Run => ({
  cards: questions.map((question) => ({ question, draft: '', revealed: false, given: null })),
  at: 0,
});

/** A run of the one question answered today, open at its answer: to change it. */
export function changeRun(question: Question): Run {
  const run = newRun([question]);
  const card = run.cards[0]!;
  card.revealed = true;
  if (question.known !== undefined && question.due !== undefined) card.given = { known: question.known, due: question.due };
  return run;
}

/** What the engine wrote down for `key`, or null when the entry is a refusal or of another question. */
export function givenOf(entry: ResultEntry | undefined, key: string): Card['given'] {
  const q = entry?.ok ? entry.question : undefined;
  return q && q.key === key ? { known: q.known, due: q.due } : null;
}

export interface RunCount {
  known: number;
  missed: number;
  /** Not answered in this run: skipped, or never reached. */
  open: number;
}

export function countRun(run: Run): RunCount {
  const known = run.cards.filter((c) => c.given?.known === true).length;
  const missed = run.cards.filter((c) => c.given?.known === false).length;
  return { known, missed, open: run.cards.length - known - missed };
}
