import { describe, expect, it } from 'vitest';
import { readProposals, runQuestions, type QuestionsHub, type QuestionsState } from './pathQuestions';

const quick = { sleep: async () => {}, interval: 0, wanted: () => true };

interface Fake extends QuestionsHub {
  calls: string[];
}
function hub(status: string, states: QuestionsState[]): Fake {
  const calls: string[] = [];
  return {
    calls,
    askQuestions: async (path, digest) => {
      calls.push(`ask ${path} ${digest}`);
      return { job_id: 'j', status, private: status === 'needs_confirmation' };
    },
    questionsJob: async () => {
      calls.push('job');
      return states.shift() ?? { status: 'running' };
    },
    confirmQuestions: async () => void calls.push('confirm'),
    dropQuestions: async () => void calls.push('drop'),
  };
}
const done: QuestionsState = { status: 'done', draft: { questions: [{ question: 'Warum?', point: '2' }] } };
const yes = async () => true;
const no = async () => false;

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

describe('runQuestions', () => {
  it('asks with the digest of the text that was shown and waits for the answer', async () => {
    const h = hub('running', [{ status: 'running' }, done]);
    expect(await runQuestions(h, 'a/p', 'sha256:1', { ...quick, confirm: no })).toEqual({ kind: 'questions', questions: [{ question: 'Warum?', point: 2 }] });
    expect(h.calls).toEqual(['ask a/p sha256:1', 'job', 'job']);
  });

  it('runs a private path only after a yes; a no or a closed form puts the job away', async () => {
    const one = hub('needs_confirmation', [done]);
    expect((await runQuestions(one, 'p', 'd', { ...quick, confirm: yes })).kind).toBe('questions');
    expect(one.calls).toEqual(['ask p d', 'confirm', 'job']);
    const two = hub('needs_confirmation', [done]);
    expect(await runQuestions(two, 'p', 'd', { ...quick, confirm: no })).toEqual({ kind: 'declined' });
    expect(two.calls).toEqual(['ask p d', 'drop']);
    const closed = hub('needs_confirmation', [done]);
    expect(await runQuestions(closed, 'p', 'd', { ...quick, confirm: yes, wanted: () => false })).toEqual({ kind: 'declined' });
    expect(closed.calls).toEqual(['ask p d', 'drop']);
  });

  it('says why there are none', async () => {
    const run = (status: string, states: QuestionsState[], more = {}) => runQuestions(hub(status, states), 'p', 'd', { ...quick, confirm: yes, ...more });
    expect(await run('running', [{ status: 'done', draft_error: 'no block' }])).toEqual({ kind: 'failed', why: 'no block' });
    expect((await run('running', [{ status: 'done', draft: { questions: [] } }])).kind).toBe('failed');
    expect(await run('running', [{ status: 'failed', error: 'boom' }])).toEqual({ kind: 'failed', why: 'boom' });
    expect((await run('prefilled', [])).kind).toBe('failed');
    let at = 0;
    expect((await run('running', [], { maxMs: 5, now: () => (at += 3) })).kind).toBe('failed');
  });
});
