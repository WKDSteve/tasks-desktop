// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { make } from './appDouble';
import {
  SVG_MAX_BYTES,
  charProblem,
  chooseSvg,
  durationMark,
  maskFailed,
  maskSource,
  maskUrl,
  parseMarkMemory,
  setDurationMark,
  svgProblem,
  syncMask,
} from './durationMark.svelte';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';
/** Valid as a picture, and with everything a document would run: the mask never runs it. */
const EVIL =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" onload="window.__pwned=1"><script>window.__pwned=2</script><rect width="16" height="16"/></svg>';

describe('the mark before the length: what is taken', () => {
  it('characters: one to four as a person counts them, no control characters', () => {
    expect(charProblem('')).toBe('empty');
    expect(charProblem('   ')).toBe('empty');
    expect(charProblem('⏱')).toBeNull();
    expect(charProblem(' Ø ')).toBeNull();
    // a family emoji and a flag are one character each
    expect(charProblem('\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u{1F1E6}\u{1F1F9}ab')).toBeNull();
    expect(charProblem('abcde')).toBe('chars');
    expect(charProblem('a\u0007')).toBe('chars');
    // what turns the direction of the text or breaks the line: '09:30' behind it would read backwards
    for (const c of ['\u200e', '\u200f', '\u202a', '\u202b', '\u202c', '\u202d', '\u202e', '\u2066', '\u2067', '\u2068', '\u2069', '\u2028', '\u2029'])
      expect(charProblem(`a${c}b`), `U+${c.codePointAt(0)!.toString(16).toUpperCase()}`).toBe('chars');
    // and none of them is taken from the memory either
    expect(parseMarkMemory(JSON.stringify([['a', { kind: 'char', char: '\u202e⏱' }]]))).toEqual(new Map());
  });

  it('an SVG at a glance: at most 8 kB, an <svg> of SVG on top (well formed: the reader of pictures, chooseSvg)', () => {
    expect(svgProblem(SVG)).toBeNull();
    expect(svgProblem(EVIL)).toBeNull();
    expect(svgProblem(`\uFEFF<?xml version="1.0"?>\n<!-- made by hand -->\n<!DOCTYPE svg>\n${SVG}`)).toBeNull();
    expect(svgProblem("<svg viewBox='0 0 1 1' xmlns='http://www.w3.org/2000/svg'/>")).toBeNull();
    expect(svgProblem('')).toBe('empty');
    expect(svgProblem('<svg><rect/></svg>')).toBe('svg'); // no SVG namespace
    expect(svgProblem('<svgx xmlns="http://www.w3.org/2000/svg"/>')).toBe('svg');
    expect(svgProblem('<g xmlns="http://www.w3.org/2000/svg"><svg xmlns="http://www.w3.org/2000/svg"/></g>')).toBe('svg');
    expect(svgProblem('<html xmlns="http://www.w3.org/1999/xhtml"/>')).toBe('svg');
    expect(svgProblem('not a picture')).toBe('svg');
    const pad = `<!--${'x'.repeat(SVG_MAX_BYTES)}-->`;
    expect(svgProblem(SVG.replace('<circle', `${pad}<circle`))).toBe('size');
    // bytes, not characters: 2 731 times a character of three bytes is past 8 kB
    expect(svgProblem(SVG.replace('<circle', `<desc>${'€'.repeat(2731)}</desc><circle`))).toBe('size');
  });

  it('reads back what was kept, damaged pairs go', () => {
    const text = JSON.stringify([
      ['a', { kind: 'char', char: '⏱' }],
      ['b', { kind: 'svg', svg: SVG }],
      ['c', { kind: 'char', char: 'toolong' }],
      ['d', { kind: 'svg', svg: '<svg>' }],
      ['e', { kind: 'other' }],
      ['f'],
      ['', { kind: 'builtin' }],
    ]);
    expect([...parseMarkMemory(text)]).toEqual([
      ['a', { kind: 'char', char: '⏱' }],
      ['b', { kind: 'svg', svg: SVG }],
      ['', { kind: 'builtin' }],
    ]);
    expect(parseMarkMemory('{')).toEqual(new Map());
    expect(parseMarkMemory(null)).toEqual(new Map());
  });
});

describe('the mark before the length: kept per vault, the mask checked before it is shown', () => {
  const real = { ...maskSource };
  let made: string[];
  let freed: string[];
  let answer: (loads: boolean) => void;

  beforeEach(() => {
    made = [];
    freed = [];
    maskSource.make = (svg) => {
      made.push(svg);
      return `blob:test/${made.length}`;
    };
    maskSource.free = (url) => void freed.push(url);
    maskSource.check = () => new Promise((done) => (answer = done));
  });
  afterEach(() => Object.assign(maskSource, real));

  it('keeps the choice for the next start and refuses what is wrong', () => {
    const prefs = new Map<string, string>();
    const m = make({ token: 't', prefs });
    expect(durationMark(m.app)).toEqual({ kind: 'builtin' });
    expect(setDurationMark(m.app, { kind: 'char', char: 'abcde' })).toBe('chars');
    expect(setDurationMark(m.app, { kind: 'svg', svg: '<svg>' })).toBe('svg');
    expect(durationMark(m.app)).toEqual({ kind: 'builtin' });
    expect(setDurationMark(m.app, { kind: 'char', char: ' ⏱ ' })).toBeNull();
    expect(durationMark(m.app)).toEqual({ kind: 'char', char: '⏱' });
    const next = make({ token: 't', prefs });
    expect(durationMark(next.app)).toEqual({ kind: 'char', char: '⏱' });
  });

  it('takes an SVG only once the reader of pictures does, and frees the address of that check', async () => {
    const m = make({ token: 't' });
    const broken = '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>';
    const refused = chooseSvg(m.app, broken);
    answer(false);
    expect(await refused).toBe('svg');
    expect(durationMark(m.app)).toEqual({ kind: 'builtin' });
    const taken = chooseSvg(m.app, SVG);
    answer(true);
    expect(await taken).toBeNull();
    expect(durationMark(m.app)).toEqual({ kind: 'svg', svg: SVG });
    expect(made).toEqual([broken, SVG]);
    expect(freed).toEqual(['blob:test/1', 'blob:test/2']);
    expect(await chooseSvg(m.app, '<svg/>')).toBe('svg'); // no check needed: refused at a glance
    expect(made).toHaveLength(2);
  });

  it('shows the mask only once its picture loaded, frees the address when the SVG goes', async () => {
    const m = make({ token: 't' });
    setDurationMark(m.app, { kind: 'svg', svg: EVIL });
    syncMask(m.app);
    expect(made).toEqual([EVIL]);
    expect(maskUrl(m.app)).toBeNull(); // still checking: the hourglass
    answer(true);
    await Promise.resolve();
    expect(maskUrl(m.app)).toBe('blob:test/1');
    syncMask(m.app); // the same SVG: the same address, nothing made again
    expect(made).toHaveLength(1);

    setDurationMark(m.app, { kind: 'svg', svg: SVG });
    syncMask(m.app);
    expect(freed).toEqual(['blob:test/1']);
    answer(false);
    await Promise.resolve();
    expect(maskUrl(m.app)).toBeNull();
    expect(maskFailed(m.app)).toBe(true);

    setDurationMark(m.app, { kind: 'builtin' });
    syncMask(m.app);
    expect(freed).toEqual(['blob:test/1', 'blob:test/2']);
    expect(maskFailed(m.app)).toBe(false);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it('an answer for an address already replaced changes nothing', async () => {
    const m = make({ token: 't' });
    setDurationMark(m.app, { kind: 'svg', svg: EVIL });
    syncMask(m.app);
    const late = answer;
    setDurationMark(m.app, { kind: 'svg', svg: SVG });
    syncMask(m.app);
    late(true);
    await Promise.resolve();
    expect(maskUrl(m.app)).toBeNull();
  });
});
