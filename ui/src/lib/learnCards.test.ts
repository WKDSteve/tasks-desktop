// The question cards: what is picked from the document of the engine, and the count of a run. When a question is due is
// never computed here.
import { describe, expect, it } from 'vitest';
import { answeredOn, changeRun, countRun, dueQuestions, givenOf, newQuestions, newRun, nextDay, type Question } from './learnCards';
import { learnCardsTexts } from './learnCardsTexts';
import { placeholders } from './chunkTexts';

const q = (key: string, over: Partial<Question> = {}): Question => ({ path: 'lib/lua', area: 'lib', title: 'Lua', index: 1, key, text: key, state: 'due', streak: 0, ...over });
const entry = (over: Record<string, unknown>) => ({ n: 1, op: 'question_answer', ok: true, ...over }) as never;

describe('learnCards', () => {
  it('takes the due questions as the engine orders them, the new ones of one path in the order of its file', () => {
    const items = [q('b'), q('a'), q('later', { state: 'later' }), q('n2', { state: 'new', index: 2 }), q('n1', { state: 'new', index: 1 }), q('x', { state: 'new', path: 'lib/x' })];
    expect(dueQuestions(items).map((i) => i.key)).toEqual(['b', 'a']);
    expect(newQuestions(items, 'lib/lua').map((i) => i.key)).toEqual(['n1', 'n2']);
  });

  it('finds the answers of the day and the next day a question comes', () => {
    const items = [q('a', { state: 'later', answered: '2026-12-29' }), q('b', { state: 'later', answered: '2026-12-28' }), q('c', { state: 'new' })];
    expect(answeredOn(items, '2026-12-29').map((i) => i.key)).toEqual(['a']);
    const path = { path: 'p', area: 'lib', title: 'P', total: 1, due: 0, new: 0 };
    expect(nextDay([{ ...path, next_due: '2027-01-05' }, path, { ...path, next_due: '2026-12-30' }])).toBe('2026-12-30');
    expect(nextDay([path])).toBeUndefined();
  });

  it('takes the day from the entry of the engine, never from a refusal or another question', () => {
    const question = { key: 'a', text: 'a', state: 'later', answered: '2026-12-29', known: true, streak: 1, due: '2027-01-05' };
    expect(givenOf(entry({ question }), 'a')).toEqual({ known: true, due: '2027-01-05' });
    expect(givenOf(entry({ question }), 'b')).toBeNull();
    expect(givenOf(entry({ ok: false, question }), 'a')).toBeNull();
    expect(givenOf(undefined, 'a')).toBeNull();
  });

  it('counts a run, and opens a change at the answer given', () => {
    const run = newRun([q('a'), q('b'), q('c')]);
    run.cards[0]!.given = { known: true, due: 'x' };
    run.cards[1]!.given = { known: false, due: 'x' };
    expect(countRun(run)).toEqual({ known: 1, missed: 1, open: 1 });
    expect(changeRun(q('a', { known: false, due: '2026-12-30' })).cards[0]).toMatchObject({ revealed: true, given: { known: false, due: '2026-12-30' } });
  });

  it('names the same placeholders in both languages', () => {
    for (const key of learnCardsTexts.keys()) expect(placeholders(learnCardsTexts.text('de', key)), key).toEqual(placeholders(learnCardsTexts.text('en', key)));
  });
});
