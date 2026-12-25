// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { findRanges, fold, foldQuery, placesOf } from './textFind';

const root = (html: string): HTMLElement => {
  const el = document.createElement('div');
  el.innerHTML = html;
  document.body.append(el);
  return el;
};
const found = (html: string, query: string, max?: number): string[] => findRanges(root(html), query, max).map((r) => r.toString());

afterEach(() => document.body.replaceChildren());

describe('find in a drawn text', () => {
  it('finds words in any case, also over bold, code and links, and says where', () => {
    expect(found('<p>Der <b>volle</b> <code>Lauf</code> vor dem Push</p><p>voller lauf</p>', 'VOLLE lauf')).toEqual(['volle Lauf']);
    expect(found('<p>aa a</p>', 'aa')).toEqual(['aa']);
    expect(found('<p>über Über</p>', 'ÜBER')).toEqual(['über', 'Über']);
  });

  it('makes no hit of two blocks, nor of two cells', () => {
    expect(found('<p>one</p><p>two</p>', 'one two')).toEqual([]);
    expect(found('<table><tbody><tr><td>one</td><td>two</td></tr></tbody></table>', 'onetwo')).toEqual([]);
    // the rest of an item after a list of its own is not the end of that list's text
    expect(found('<ul><li>one<ul><li>two</li></ul>three</li></ul>', 'twothree')).toEqual([]);
  });

  it('takes any white space as one kind of space, and an empty search as none', () => {
    expect(found('<pre>a\nb\u00a0c</pre>', ' a   b c ')).toEqual(['a\nb\u00a0c']);
    expect(found('<p>text</p>', '   ')).toEqual([]);
    expect(found('<p>text</p>', String.fromCharCode(0))).toEqual([]);
  });

  it('takes signs of a pattern as they are, counts no hit within another and stops at the limit', () => {
    expect(found('<p>a.c abc (x)</p>', 'a.c')).toEqual(['a.c']);
    expect(placesOf('aaaa', 'aa', 9)).toEqual([0, 2]);
    expect(found('<p>x x x x</p>', 'x', 2)).toHaveLength(2);
  });

  it('keeps the places where the small form of a letter is longer', () => {
    const big = String.fromCharCode(0x130);
    expect(fold(`${big}A`)).toHaveLength(2);
    expect(found(`<p>${big}${big} Ziel</p>`, 'ziel')).toEqual(['Ziel']);
    expect(foldQuery('  A\n b ')).toBe('a b');
  });
});
