// The words of the answer dialog (`views/AnswerDialog.svelte`) that the start of the page does not carry, English and
// German; they come with its chunk (lib/chunkTexts.ts).

import { chunkTexts } from './chunkTexts';

const EN = {
  'answer.title.handoff': 'Summary of the hand-over',
};

const DE: typeof EN = {
  'answer.title.handoff': 'Zusammenfassung der Übergabe',
};

export type AnswerKey = keyof typeof EN;
export const answerTexts = chunkTexts<AnswerKey>(EN, DE);
