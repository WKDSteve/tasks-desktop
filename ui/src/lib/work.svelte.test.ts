import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from './i18n-en';
import { JOB_GAP, kindOf, SHOW_AFTER, STAY, TELL_AFTER, Work } from './work.svelte';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** A fetch whose answers the test gives. */
function held() {
  const waiting: { resolve: (r: Response) => void; reject: (e: Error) => void }[] = [];
  const fetchFn = (() => new Promise<Response>((resolve, reject) => waiting.push({ resolve, reject }))) as typeof fetch;
  return { fetchFn, waiting };
}

describe('Work', () => {
  it('names a request that takes longer than a moment, and lets go of it after its answer', async () => {
    const work = new Work();
    const { fetchFn, waiting } = held();
    const answer = work.watch(fetchFn)('/api/tasks/reports?kind=report');
    await vi.advanceTimersByTimeAsync(SHOW_AFTER - 1);
    expect(work.shown).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(work.shown).toEqual(['documents']);
    waiting[0]!.resolve(new Response('{}'));
    expect((await answer).status).toBe(200);
    // It can be read before it goes.
    await vi.advanceTimersByTimeAsync(STAY - 1);
    expect(work.shown).toEqual(['documents']);
    await vi.advanceTimersByTimeAsync(1);
    expect(work.shown).toEqual([]);
  });

  it('shows nothing for a quick answer, for the stream and for what the page asks by the clock', async () => {
    const work = new Work();
    const { fetchFn, waiting } = held();
    const fetching = work.watch(fetchFn);
    void fetching('/api/tasks/task?id=a');
    waiting[0]!.resolve(new Response('{}'));
    void fetching('/api/tasks/events');
    void fetching('/api/tasks/vault_sync');
    void fetching('https://example.org/x');
    await vi.advanceTimersByTimeAsync(TELL_AFTER * 2);
    expect(work.shown).toEqual([]);
  });

  it('a request that fails or is dropped is over too, and its error stays the caller’s', async () => {
    const work = new Work();
    const { fetchFn, waiting } = held();
    const failed = work.watch(fetchFn)(new URL('http://hub/api/tasks/paths'));
    const seen = expect(failed).rejects.toThrow('gone');
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    expect(work.shown).toEqual(['learning']);
    waiting[0]!.reject(new Error('gone'));
    await seen;
    await vi.advanceTimersByTimeAsync(STAY);
    expect(work.shown).toEqual([]);
  });

  it('two of a kind are one, until the last has ended; what began first stands first', async () => {
    const work = new Work();
    const [a, b] = [work.start('documents'), work.start('documents')];
    await vi.advanceTimersByTimeAsync(SHOW_AFTER);
    const c = work.start('time');
    await vi.advanceTimersByTimeAsync(STAY);
    expect(work.shown).toEqual(['documents', 'time']);
    a();
    a();
    await vi.advanceTimersByTimeAsync(STAY);
    expect(work.shown).toEqual(['documents', 'time']);
    b();
    c();
    await vi.advanceTimersByTimeAsync(STAY);
    expect(work.shown).toEqual([]);
  });

  it('an order to ai-desktop stands from its first question to its last, without a gap between them', async () => {
    const work = new Work();
    for (let i = 0; i < 4; i += 1) {
      const end = work.start('generate');
      expect(work.shown).toEqual(['generate']);
      end();
      await vi.advanceTimersByTimeAsync(1000);
      expect(work.shown).toEqual(['generate']);
    }
    await vi.advanceTimersByTimeAsync(JOB_GAP);
    expect(work.shown).toEqual([]);
  });

  it('tells only what takes long', async () => {
    const work = new Work();
    const end = work.start('tasks');
    await vi.advanceTimersByTimeAsync(SHOW_AFTER + TELL_AFTER - 1);
    expect(work.told).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(work.told).toBe('tasks');
    // Another that takes long is told once the first is over.
    const other = work.start('plan');
    await vi.advanceTimersByTimeAsync(SHOW_AFTER + TELL_AFTER);
    expect(work.told).toBe('tasks');
    end();
    await vi.advanceTimersByTimeAsync(0);
    expect(work.told).toBe('plan');
    other();
    await vi.advanceTimersByTimeAsync(0);
    expect(work.told).toBeNull();
  });
});

describe('kindOf', () => {
  it('knows what a route is about, and has words for each', () => {
    const kinds = {
      snapshot: 'tasks', task: 'task', report: 'documents', reports: 'documents', report_file: 'documents', paths: 'learning', learn_next: 'learning',
      meeting: 'meetings', time_stats: 'time', activity: 'figures', plan_history: 'plan', search: 'search', ops: 'save', upload: 'save',
      badge_job: 'generate', a_route_of_tomorrow: 'data',
    };
    for (const [route, kind] of Object.entries(kinds)) {
      expect(kindOf(`/api/tasks/${route}?x=1`), route).toBe(kind);
      expect(en, route).toHaveProperty([`work.${kind}`]);
    }
    expect(kindOf('/api/tasks/events')).toBeNull();
  });
});
