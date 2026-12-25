// When the page asks for the claims of other machines, and what it says of the answer.
import { describe, expect, it } from 'vitest';
import { ClaimsFresh } from './claimsFresh.svelte';
import type { ClaimsRefresh } from './contract';

const MIN = 60_000;
const answer = (over: Partial<ClaimsRefresh> = {}): ClaimsRefresh =>
  ({ kind: 'tasks.claims_refresh', shared: true, reached: true, as_of: '2026-12-25T09:00:00Z', age: 0, claims_rev: 'sha256:a', ...over }) as ClaimsRefresh;

function rig(first: ClaimsRefresh | Error) {
  const state = { now: 0, asks: true, calls: 0, answer: first as ClaimsRefresh | Error };
  const fresh = new ClaimsFresh({
    now: () => state.now,
    asks: () => state.asks,
    ask: async () => {
      state.calls += 1;
      if (state.answer instanceof Error) throw state.answer;
      return state.answer;
    },
  });
  const at = (minutes: number, focused = false) => {
    state.now = minutes * MIN;
    return fresh.beat(focused);
  };
  return { state, fresh, at };
}

describe('the question for the claims of other machines', () => {
  it('is asked every three minutes, and after a minute when the window is back', async () => {
    const { state, at } = rig(answer());
    await at(0);
    await at(2.5);
    expect(state.calls).toBe(1);
    await at(3);
    expect(state.calls).toBe(2);
    await at(3.5, true);
    expect(state.calls).toBe(2);
    await at(4, true);
    expect(state.calls).toBe(3);
  });

  it('is not asked while nobody looks', async () => {
    const { state, at } = rig(answer());
    state.asks = false;
    await at(0);
    await at(30);
    expect(state.calls).toBe(0);
  });

  it('is asked seldom of a vault that shares no claims, also when the window is back', async () => {
    const { state, fresh, at } = rig(answer({ shared: false, reached: undefined, age: undefined }));
    await at(0);
    await at(5);
    await at(29, true);
    expect(state.calls).toBe(1);
    expect(fresh.text('en')).toBe('');
    expect(fresh.old).toBe(false);
    await at(30);
    expect(state.calls).toBe(2);
  });

  it('is asked once at a time', async () => {
    let done: (doc: ClaimsRefresh) => void = () => undefined;
    let calls = 0;
    let now = 0;
    const fresh = new ClaimsFresh({
      now: () => now,
      asks: () => true,
      ask: () => {
        calls += 1;
        return new Promise((resolve) => (done = resolve));
      },
    });
    const first = fresh.beat();
    now = 10 * MIN;
    await fresh.beat();
    expect(calls).toBe(1);
    done(answer());
    await first;
    now = 13 * MIN;
    void fresh.beat();
    expect(calls).toBe(2);
  });
});

describe('what is said of the claims of other machines', () => {
  it('is the age the engine named, which grows until the next answer', async () => {
    const { state, fresh, at } = rig(answer({ age: 30 }));
    expect(fresh.text('en')).toBe('');
    await at(0);
    expect(fresh.text('en')).toBe('Claims of other machines: as of 30 s ago.');
    await at(2);
    expect(fresh.text('en')).toBe('Claims of other machines: as of 3 min ago.');
    expect(fresh.text('de')).toBe('Claims anderer Rechner: Stand vor 3 min.');
    expect(state.calls).toBe(1);
    expect(fresh.old).toBe(false);
  });

  it('names an origin that does not answer, and is old after ten minutes', async () => {
    const { fresh, at } = rig(answer({ reached: false, age: 9 * 60 }));
    await at(0);
    expect(fresh.text('en')).toBe('Claims of other machines: as of 9 min ago; origin does not answer.');
    expect(fresh.old).toBe(false);
    await at(2);
    expect(fresh.old).toBe(true);
  });

  it('says that nothing is known while origin never answered', async () => {
    const { fresh, at } = rig(answer({ reached: false, as_of: undefined, age: undefined }));
    await at(0);
    expect(fresh.text('en')).toBe('Claims of other machines are not known: origin has not answered yet.');
    expect(fresh.old).toBe(true);
  });

  it('gives the reason the engine names for a claims.json that does not count', async () => {
    const { fresh, at } = rig(answer({ shared: false, problem: 'schema 2', reached: undefined, age: undefined }));
    await at(0);
    expect(fresh.text('en')).toBe('Claims are not shared with other machines: schema 2');
    expect(fresh.old).toBe(false);
  });

  it('keeps the answer before when a question fails, and lets it grow old', async () => {
    const { state, fresh, at } = rig(answer());
    await at(0);
    state.answer = new Error('gone');
    await at(5);
    expect(state.calls).toBe(2);
    expect(fresh.text('en')).toBe('Claims of other machines: as of 5 min ago.');
    await at(11);
    expect(fresh.old).toBe(true);
  });
});
