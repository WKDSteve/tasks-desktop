import { describe, expect, it } from 'vitest';
import { answerLine, runPathJob, type PathJobState, type PathJobSteps } from './pathJob';

const quick = { sleep: async () => {}, interval: 0, wanted: () => true };

interface Fake extends PathJobSteps {
  calls: string[];
}
function hub(status: string, states: PathJobState[]): Fake {
  const calls: string[] = [];
  return {
    calls,
    ask: async (path, digest) => {
      calls.push(`ask ${path} ${digest}`);
      return { job_id: 'j', status, private: status === 'needs_confirmation' };
    },
    job: async () => {
      calls.push('job');
      return states.shift() ?? { status: 'running' };
    },
    confirm: async () => void calls.push('confirm'),
    drop: async () => void calls.push('drop'),
  };
}
const done: PathJobState = { status: 'done', draft: { a: 'yes' } };
const yes = async () => true;
const no = async () => false;

// What the answer holds is the reader's word: null is nothing to show.
const read = (draft: unknown) => (draft as { a?: string } | undefined)?.a ?? null;

describe('runPathJob', () => {
  it('asks with the digest of the text that was shown and waits for the answer', async () => {
    const h = hub('running', [{ status: 'running' }, done]);
    expect(await runPathJob(h, 'a/p', 'sha256:1', read, { ...quick, confirm: no })).toEqual({ kind: 'answer', answer: 'yes' });
    expect(h.calls).toEqual(['ask a/p sha256:1', 'job', 'job']);
  });

  it('runs a private path only after a yes; a no or a closed form puts the job away', async () => {
    const one = hub('needs_confirmation', [done]);
    expect((await runPathJob(one, 'p', 'd', read, { ...quick, confirm: yes })).kind).toBe('answer');
    expect(one.calls).toEqual(['ask p d', 'confirm', 'job']);
    const two = hub('needs_confirmation', [done]);
    expect(await runPathJob(two, 'p', 'd', read, { ...quick, confirm: no })).toEqual({ kind: 'declined' });
    expect(two.calls).toEqual(['ask p d', 'drop']);
    const closed = hub('needs_confirmation', [done]);
    expect(await runPathJob(closed, 'p', 'd', read, { ...quick, confirm: yes, wanted: () => false })).toEqual({ kind: 'declined' });
    expect(closed.calls).toEqual(['ask p d', 'drop']);
  });

  it('says why there are none', async () => {
    const run = (status: string, states: PathJobState[], more = {}) => runPathJob(hub(status, states), 'p', 'd', read, { ...quick, confirm: yes, ...more });
    expect(await run('running', [{ status: 'done', draft_error: 'no block' }])).toEqual({ kind: 'failed', why: 'no block' });
    expect((await run('running', [{ status: 'done', draft: {} }])).kind).toBe('failed');
    expect(await run('running', [{ status: 'failed', error: 'boom' }])).toEqual({ kind: 'failed', why: 'boom' });
    expect((await run('prefilled', [])).kind).toBe('failed');
    let at = 0;
    expect((await run('running', [], { maxMs: 5, now: () => (at += 3) })).kind).toBe('failed');
  });
});

describe('answerLine', () => {
  it('takes one line of text and nothing else', () => {
    expect(answerLine('  a b ')).toBe('a b');
    for (const bad of ['', ' ', 'a\nb', 'a\u2028b', 'a\u001b[31m', 5, null, undefined, {}]) expect(answerLine(bad)).toBeNull();
  });
});
