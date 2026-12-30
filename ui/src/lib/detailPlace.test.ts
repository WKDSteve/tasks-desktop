import { describe, expect, it } from 'vitest';
import { DETAIL_SECTIONS, isTyped, parseFolded, parseTaskPlace } from './detailPlace';

describe('what is kept of the place of an open task', () => {
  it('is docked unless the float was chosen', () => {
    expect([null, undefined, '', 'docked', 'nonsense'].map(parseTaskPlace)).toEqual(Array(5).fill('docked'));
    expect(parseTaskPlace('float')).toBe('float');
  });

  it('reads the folded sections in their order and leaves out what is none', () => {
    expect(parseFolded('connections,nonsense,fields,fields')).toEqual(['fields', 'connections']);
    expect(parseFolded(null)).toEqual([]);
    expect(parseFolded(DETAIL_SECTIONS.join(','))).toEqual([...DETAIL_SECTIONS]);
  });

  it('keeps typed texts, not empty lines and not a draft that is as it was', () => {
    const none = { id: 'a/b', note: '', newStep: ' ', reason: '', edit: null };
    expect(isTyped(none)).toBe(false);
    expect(isTyped({ ...none, edit: { draft: 'x', start: 'x', etag: undefined } })).toBe(false);
    expect(isTyped({ ...none, edit: { draft: 'y', start: 'x', etag: undefined } })).toBe(true);
    expect(isTyped({ ...none, note: 'n' })).toBe(true);
    expect(isTyped({ ...none, reason: 'n' })).toBe(true);
  });
});
