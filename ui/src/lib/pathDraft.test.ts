import { describe, expect, it } from 'vitest';
import { PATH_DRAFT_MAX } from './api';
import type { Result } from './contract';
import { answerOf, draftBytes, draftKey, draftOp, lineRange, normalizeNewlines, readDraftFile, tooLarge } from './pathDraft';

const result = (entry: Record<string, unknown>, dry = true): Result =>
  ({ kind: 'tasks.result', ok: true, dry_run: dry, results: [{ n: 1, op: 'path_from_draft', changed_ids: [], ...entry }] }) as unknown as Result;

describe('a path from a draft', () => {
  it('sends the text as it is, with the area and no slug of its own', () => {
    expect(draftOp('Learn', 'a\nb')).toEqual({ op: 'path_from_draft', area: 'Learn', text: 'a\nb' });
  });

  it('holds a probe for exactly one text and area', () => {
    expect(draftKey('A', 'x')).toBe(draftKey('A', 'x'));
    expect(draftKey('A', 'x')).not.toBe(draftKey('A', 'x '));
    expect(draftKey('A', 'x')).not.toBe(draftKey('B', 'x'));
  });

  it('refuses a draft above the limit by its bytes, not its characters', () => {
    expect(tooLarge('a'.repeat(PATH_DRAFT_MAX))).toBe(false);
    expect(tooLarge('a'.repeat(PATH_DRAFT_MAX + 1))).toBe(true);
    expect(draftBytes('ä')).toBe(2);
    // 60000 characters of two bytes each are 120000 bytes: over, though under 100000 characters
    expect(tooLarge('ä'.repeat(60000))).toBe(true);
  });

  it('lays out the findings in the order of the draft, errors first on a line', () => {
    const answer = answerOf(
      result({
        ok: true,
        outcome: 'blocked',
        draft: {
          findings: [
            { line: 9, code: 'b', severity: 'error', message: 'two' },
            { line: 3, code: 'w', severity: 'warn', message: 'x' },
            { line: 3, code: 'e', severity: 'error', message: 'y' },
          ],
          hints: [],
          tasks: [],
        },
      }),
    );
    expect(answer.kind).toBe('blocked');
    if (answer.kind === 'blocked') expect(answer.findings.map((f) => f.code)).toEqual(['e', 'w', 'b']);
  });

  it('tells a pass from a probe and from a made path, and a refusal in the engine\'s words', () => {
    const probe = answerOf(result({ ok: true, outcome: 'would_create', id: 'a/p', file: 'a/p.md', renamed: true, draft: { findings: [], hints: [], tasks: [{ id: 'a/t', area: 'a', line: 4 }] } }));
    expect(probe).toMatchObject({ kind: 'passed', dry: true, id: 'a/p', renamed: true, promoted: 1 });
    expect(answerOf(result({ ok: true, outcome: 'created', id: 'a/p', draft: { findings: [], hints: [], tasks: [] } }, false))).toMatchObject({ kind: 'passed', dry: false });
    expect(answerOf(result({ ok: false, outcome: 'blocked', error: { code: 'not_found', message: 'no such area' } }))).toEqual({ kind: 'refused', message: 'no such area' });
    expect(answerOf(null)).toEqual({ kind: 'refused', message: '' });
  });

  it('finds the range of a line to select, and none for a line the draft does not have', () => {
    const text = 'one\ntwo\nthree';
    expect(lineRange(text, 1)).toEqual([0, 3]);
    expect(lineRange(text, 2)).toEqual([4, 7]);
    expect(lineRange(text, 3)).toEqual([8, 13]);
    expect(lineRange(text, 4)).toBeNull();
    expect(lineRange(text, 0)).toBeNull();
  });

  it('reads a file with Windows line ends as the field holds it, so a line of the engine is the line of the field', async () => {
    expect(normalizeNewlines('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
    const read = await readDraftFile({ size: 9, text: async () => 'one\r\ntwo\r\n' });
    expect(read).toEqual({ ok: true, text: 'one\ntwo\n' });
    const text = (read as { text: string }).text;
    expect(text.slice(...lineRange(text, 2)!)).toBe('two');
  });

  it('does not read a file above the limit, and tells a failed read instead of throwing', async () => {
    let asked = false;
    const big = { size: PATH_DRAFT_MAX + 1, text: async () => ((asked = true), 'x') };
    expect(await readDraftFile(big)).toEqual({ ok: false, why: 'large' });
    expect(asked).toBe(false);
    const broken = { size: 3, text: async () => Promise.reject(new Error('gone')) };
    expect(await readDraftFile(broken)).toEqual({ ok: false, why: 'failed' });
  });
});
