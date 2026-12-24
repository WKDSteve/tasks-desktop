import { describe, expect, it } from 'vitest';
import { isTyped, parentOf, treeMove, typeAhead, type TreeNode } from './treeKeys';

const node = (label: string, level: number, expandable = false, expanded = false): TreeNode => ({ label, level, expandable, expanded });
// Alpha (open) > Plan one (open) > Task a, Task b; Plan two (closed); Beta (closed)
const NODES = [node('Alpha', 1, true, true), node('Plan one', 2, true, true), node('Task a', 3), node('Task b', 3), node('Plan two', 2, true), node('Beta', 1, true)];

describe('the keys of a tree', () => {
  it('goes down and up through the rows that are shown and stops at the ends', () => {
    expect(treeMove(NODES, 0, 'ArrowDown')).toEqual({ focus: 1 });
    expect(treeMove(NODES, 3, 'ArrowUp')).toEqual({ focus: 2 });
    expect(treeMove(NODES, 5, 'ArrowDown')).toBeNull();
    expect(treeMove(NODES, 0, 'ArrowUp')).toBeNull();
  });

  it('goes to the first and the last row with Home and End', () => {
    expect(treeMove(NODES, 3, 'Home')).toEqual({ focus: 0 });
    expect(treeMove(NODES, 1, 'End')).toEqual({ focus: 5 });
  });

  it('opens a closed row with Right, goes to the first child of an open one, and leaves a leaf alone', () => {
    expect(treeMove(NODES, 4, 'ArrowRight')).toEqual({ open: 4 });
    expect(treeMove(NODES, 1, 'ArrowRight')).toEqual({ focus: 2 });
    expect(treeMove(NODES, 2, 'ArrowRight')).toBeNull();
  });

  it('closes an open row with Left and goes to the parent from any other', () => {
    expect(treeMove(NODES, 1, 'ArrowLeft')).toEqual({ close: 1 });
    expect(treeMove(NODES, 3, 'ArrowLeft')).toEqual({ focus: 1 });
    expect(treeMove(NODES, 4, 'ArrowLeft')).toEqual({ focus: 0 });
    expect(treeMove(NODES, 5, 'ArrowLeft')).toBeNull();
  });

  it('leaves every other key to the page', () => {
    for (const key of ['Enter', ' ', 'Tab', 'a', 'Escape']) expect(treeMove(NODES, 1, key)).toBeNull();
    expect(treeMove(NODES, 9, 'ArrowDown')).toBeNull();
  });

  it('finds the parent by the level', () => {
    expect(parentOf(NODES, 0)).toBeNull();
    expect(parentOf(NODES, 3)).toBe(1);
    expect(parentOf(NODES, 4)).toBe(0);
  });
});

describe('typing in a tree', () => {
  it('goes to the next row that starts with the letter, round the end', () => {
    expect(typeAhead(NODES, 0, 'p')).toBe(1);
    expect(typeAhead(NODES, 1, 'p')).toBe(4);
    expect(typeAhead(NODES, 4, 'P')).toBe(1);
  });

  it('takes one letter typed again as the next row with it', () => {
    expect(typeAhead(NODES, 1, 'pp')).toBe(4);
  });

  it('matches a longer text and may stay where it is', () => {
    expect(typeAhead(NODES, 0, 'plan t')).toBe(4);
    expect(typeAhead(NODES, 2, 'ta')).toBe(2);
    expect(typeAhead(NODES, 0, 'zz')).toBeNull();
    expect(typeAhead(NODES, 0, '')).toBeNull();
  });

  it('counts a single printable key without a command modifier as typed', () => {
    const plain = { ctrlKey: false, metaKey: false, altKey: false };
    expect(isTyped({ key: 'a', ...plain })).toBe(true);
    expect(isTyped({ key: 'ä', ...plain })).toBe(true);
    expect(isTyped({ key: ' ', ...plain })).toBe(false);
    expect(isTyped({ key: 'Enter', ...plain })).toBe(false);
    expect(isTyped({ key: 'a', ...plain, ctrlKey: true })).toBe(false);
  });
});
