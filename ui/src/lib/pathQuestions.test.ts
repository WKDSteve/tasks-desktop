import { describe, expect, it } from 'vitest';
import { readProposals } from './pathQuestions';

describe('readProposals', () => {
  it('keeps one-line questions with their point, each once, and leaves out the rest', () => {
    const raw = [
      { question: ' Warum? ', point: '2' },
      { question: 'Warum?' },
      { question: '# Kein Abschnitt', point: 'x' },
      { question: 'a\n## Level' },
      { question: 'a\u2028b' },
      { question: 'a\u001b[31m' },
      { question: 5 },
      { question: ' ' },
      null,
      'Text',
    ];
    expect(readProposals({ questions: raw })).toEqual([{ question: 'Warum?', point: 2 }, { question: '# Kein Abschnitt' }]);
    for (const bad of [undefined, null, {}, { questions: 'x' }, []]) expect(readProposals(bad)).toEqual([]);
    expect(readProposals({ questions: Array.from({ length: 30 }, (_, i) => ({ question: `q${i}` })) })).toHaveLength(20);
  });
});
