import { describe, expect, it } from 'vitest';
import { nearestPoint, pointLeft, pointText, stepPoint, type ProbePoint } from './dayProbe';

const point = (key: string, at: number, extra: Partial<ProbePoint> = {}): ProbePoint => ({
  key,
  at,
  head: key,
  total: '4',
  totalName: 'Total',
  lines: [],
  ...extra,
});
const three = [point('a', 0), point('b', 0.5), point('c', 1)];

describe('nearestPoint', () => {
  it('takes the point the pointer is nearest to, across the whole box', () => {
    expect(nearestPoint(three, 0.1)).toBe(0);
    expect(nearestPoint(three, 0.3)).toBe(1);
    expect(nearestPoint(three, 0.74)).toBe(1);
    expect(nearestPoint(three, 0.76)).toBe(2);
  });

  it('counts from the plot, not from the margins of the box', () => {
    // the plot is the middle half: 0.25 is its start, 0.5 its middle
    const inset = { start: 0.25, end: 0.25 };
    expect(nearestPoint(three, 0.3, inset)).toBe(0);
    expect(nearestPoint(three, 0.5, inset)).toBe(1);
    expect(nearestPoint(three, 0.7, inset)).toBe(2);
  });

  it('means the first or last point outside the plot, and nothing without points', () => {
    expect(nearestPoint(three, -1)).toBe(0);
    expect(nearestPoint(three, 0.02, { start: 0.2, end: 0 })).toBe(0);
    expect(nearestPoint(three, 2)).toBe(2);
    expect(nearestPoint([], 0.5)).toBeNull();
    expect(nearestPoint(three, 0.5, { start: 0.6, end: 0.6 })).toBe(0);
  });
});

describe('stepPoint', () => {
  it('starts at the last point and walks by one, by seven and to the ends', () => {
    expect(stepPoint('ArrowLeft', null, 10)).toBe(9);
    expect(stepPoint('ArrowRight', null, 10)).toBe(9);
    expect(stepPoint('ArrowLeft', 9, 10)).toBe(8);
    expect(stepPoint('ArrowRight', 8, 10)).toBe(9);
    expect(stepPoint('PageDown', 9, 10)).toBe(2);
    expect(stepPoint('PageUp', 0, 10)).toBe(7);
    expect(stepPoint('Home', 5, 10)).toBe(0);
    expect(stepPoint('End', 5, 10)).toBe(9);
  });

  it('stays inside the points and leaves every other key alone', () => {
    expect(stepPoint('ArrowLeft', 0, 3)).toBe(0);
    expect(stepPoint('ArrowRight', 2, 3)).toBe(2);
    expect(stepPoint('PageDown', 1, 3)).toBe(0);
    expect(stepPoint('Tab', 1, 3)).toBeNull();
    expect(stepPoint('j', 1, 3)).toBeNull();
    expect(stepPoint('ArrowLeft', null, 0)).toBeNull();
  });
});

describe('pointText and pointLeft', () => {
  it('says the day, the total with its note and every value', () => {
    const p = point('2026-01-03', 1, { head: 'Sat, 3 Jan 2026', note: 'carried over', lines: [{ name: 'Doing', value: '1' }, { name: 'Open', value: '3' }] });
    expect(pointText(p, 'unknown')).toBe('Sat, 3 Jan 2026: Total 4 (carried over), Doing 1, Open 3');
  });

  it('says that a day is not known, without values', () => {
    expect(pointText(point('2026-01-01', 0, { total: null, lines: [{ name: 'Open', value: '0' }] }), 'no figure')).toBe('2026-01-01: no figure');
  });

  it('places the point across the box, margins included', () => {
    expect(pointLeft(point('a', 0.5))).toBe(50);
    expect(pointLeft(point('a', 0), { start: 0.1, end: 0.1 })).toBe(10);
    expect(pointLeft(point('a', 1), { start: 0.1, end: 0.1 })).toBe(90);
  });
});
