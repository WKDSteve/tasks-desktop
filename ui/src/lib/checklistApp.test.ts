import { describe, expect, it } from 'vitest';
import {
  addOps,
  bulkOps,
  checklistQuery,
  dropOp,
  nestOp,
  filtering,
  firstListId,
  idsBetween,
  NO_CHECKLIST_FILTER,
  OPS_PER_REQUEST,
  pastedImage,
  pastedName,
  stepOp,
  tagsOfInput,
} from './checklistApp';

describe('the work of the tab Lists', () => {
  it('asks only for the parts of the filter that filter something', () => {
    expect(checklistQuery('_list-a', NO_CHECKLIST_FILTER)).toEqual({ id: '_list-a' });
    expect(checklistQuery('_list-a', { q: '  sap  ', tag: 'ai', since: '2026-01-01', until: '', state: 'open' }, { offset: 100 })).toEqual({
      id: '_list-a',
      q: 'sap',
      tag: 'ai',
      since: '2026-01-01',
      state: 'open',
      offset: 100,
    });
    expect(filtering(NO_CHECKLIST_FILTER)).toBe(false);
    expect(filtering({ ...NO_CHECKLIST_FILTER, q: ' ' })).toBe(false);
    expect(filtering({ ...NO_CHECKLIST_FILTER, state: 'done' })).toBe(true);
  });

  it('adds an entry to the list shown, or makes the first list in the same request', () => {
    expect(addOps('_list-a', 'Ticket #sap', 'Schnellliste', 'de')).toEqual({
      list: '_list-a',
      ops: [{ op: 'entry_add', list: '_list-a', title: 'Ticket #sap' }],
    });
    expect(addOps(null, 'Erstes', 'Schnellliste', 'de')).toEqual({
      list: '_list-schnellliste',
      ops: [
        { op: 'checklist_new', title: 'Schnellliste', id: '_list-schnellliste' },
        { op: 'entry_add', list: '_list-schnellliste', title: 'Erstes' },
      ],
    });
    expect(firstListId('en')).toBe('_list-quick-list');
  });

  it('reads the tags typed into the field of an entry', () => {
    expect(tagsOfInput(' #SAP, hiva  ai,ai ')).toEqual(['sap', 'hiva', 'ai']);
    expect(tagsOfInput('')).toEqual([]);
  });

  it('takes the first picture of a paste and names it by the time', () => {
    const text = new File(['x'], 'a.txt', { type: 'text/plain' });
    const png = new File(['x'], 'image.png', { type: 'image/png' });
    expect(pastedImage({ files: [text, png] as unknown as FileList })).toBe(png);
    expect(pastedImage({ files: [text] as unknown as FileList })).toBeNull();
    expect(pastedImage(null)).toBeNull();
    const at = new Date(2026, 10, 25, 9, 5, 7);
    expect(pastedName(png, at)).toBe('pasted-20261125-090507.png');
    expect(pastedName(new File(['x'], 'image', { type: 'image/jpeg' }), at)).toBe('pasted-20261125-090507.jpg');
    expect(pastedName(new File(['x'], 'image', { type: 'image/svg+xml' }), at)).toBe('pasted-20261125-090507.svgxml');
  });
});

describe('moving an entry (the order is the one of the engine, capability entry_order)', () => {
  const shown = [
    { id: 'l/a', etag: 'ea' },
    { id: 'l/b', etag: 'eb' },
    { id: 'l/c', etag: 'ec' },
  ];

  it('a step up goes before the entry above, a step down after the entry below, on the version shown', () => {
    expect(stepOp(shown, 'l/b', -1)).toEqual({ op: 'entry_move', id: 'l/b', before: 'l/a', if_match: 'eb' });
    expect(stepOp(shown, 'l/b', 1)).toEqual({ op: 'entry_move', id: 'l/b', after: 'l/c', if_match: 'eb' });
  });

  it('no step past the edge of what is shown, and none for an entry that is not shown', () => {
    expect(stepOp(shown, 'l/a', -1)).toBeNull();
    expect(stepOp(shown, 'l/c', 1)).toBeNull();
    expect(stepOp(shown, 'l/x', 1)).toBeNull();
  });

  it('a drop names the entry it lands at, and nothing when the place would not change', () => {
    expect(dropOp(shown, 'l/c', 'l/a', 'before')).toEqual({ op: 'entry_move', id: 'l/c', before: 'l/a', if_match: 'ec' });
    expect(dropOp(shown, 'l/a', 'l/c', 'after')).toEqual({ op: 'entry_move', id: 'l/a', after: 'l/c', if_match: 'ea' });
    expect(dropOp(shown, 'l/a', 'l/b', 'before')).toBeNull();
    expect(dropOp(shown, 'l/b', 'l/a', 'after')).toBeNull();
    expect(dropOp(shown, 'l/a', 'l/a', 'after')).toBeNull();
    expect(dropOp(shown, 'l/a', 'l/x', 'after')).toBeNull();
  });
});

describe('nested entries (capability entry_nest): a tree the engine gives, levels the engine judges', () => {
  // the tree as the engine sends it: a, below it b and c (c below b), then d at the top
  const tree = [
    { id: 'l/a', etag: 'ea' },
    { id: 'l/b', etag: 'eb', parent: 'l/a', depth: 1 },
    { id: 'l/c', etag: 'ec', parent: 'l/b', depth: 2 },
    { id: 'l/e', etag: 'ee', parent: 'l/a', depth: 1 },
    { id: 'l/d', etag: 'ed' },
  ];

  it('in: under the nearest entry above it with the same parent, on the version shown', () => {
    expect(nestOp(tree, 'l/e', 'in')).toEqual({ op: 'entry_set', id: 'l/e', parent: 'l/b', if_match: 'ee' });
    expect(nestOp(tree, 'l/d', 'in')).toEqual({ op: 'entry_set', id: 'l/d', parent: 'l/a', if_match: 'ed' });
  });

  it('no level in for the first of its siblings, none for an entry not shown', () => {
    expect(nestOp(tree, 'l/a', 'in')).toBeNull();
    expect(nestOp(tree, 'l/b', 'in')).toBeNull();
    expect(nestOp(tree, 'l/x', 'in')).toBeNull();
  });

  it("out: under its parent's parent, or to the top; none at the top", () => {
    expect(nestOp(tree, 'l/c', 'out')).toEqual({ op: 'entry_set', id: 'l/c', parent: 'l/a', if_match: 'ec' });
    expect(nestOp(tree, 'l/b', 'out')).toEqual({ op: 'entry_set', id: 'l/b', parent: '', if_match: 'eb' });
    expect(nestOp(tree, 'l/d', 'out')).toBeNull();
  });

  it('a step goes past the children of a sibling to the sibling itself', () => {
    expect(stepOp(tree, 'l/e', -1)).toEqual({ op: 'entry_move', id: 'l/e', before: 'l/b', if_match: 'ee' });
    expect(stepOp(tree, 'l/d', -1)).toEqual({ op: 'entry_move', id: 'l/d', before: 'l/a', if_match: 'ed' });
    expect(stepOp(tree, 'l/a', 1)).toEqual({ op: 'entry_move', id: 'l/a', after: 'l/d', if_match: 'ea' });
    expect(stepOp(tree, 'l/c', 1)).toBeNull();
  });

  it('a drop moves among siblings only', () => {
    expect(dropOp(tree, 'l/e', 'l/b', 'before')).toEqual({ op: 'entry_move', id: 'l/e', before: 'l/b', if_match: 'ee' });
    expect(dropOp(tree, 'l/d', 'l/b', 'after')).toBeNull();
    expect(dropOp(tree, 'l/c', 'l/a', 'before')).toBeNull();
  });
});

describe('favorites stand on top (capability entry_favorite): a move stays inside its part', () => {
  const shown = [
    { id: 'l/f1', etag: 'e1', favorite: true as const },
    { id: 'l/f2', etag: 'e2', favorite: true as const },
    { id: 'l/a', etag: 'ea' },
    { id: 'l/b', etag: 'eb' },
  ];

  it('no step across the edge between the favorites and the others', () => {
    expect(stepOp(shown, 'l/f2', 1)).toBeNull();
    expect(stepOp(shown, 'l/a', -1)).toBeNull();
    expect(stepOp(shown, 'l/f2', -1)).toEqual({ op: 'entry_move', id: 'l/f2', before: 'l/f1', if_match: 'e2' });
    expect(stepOp(shown, 'l/a', 1)).toEqual({ op: 'entry_move', id: 'l/a', after: 'l/b', if_match: 'ea' });
  });

  it('no drop onto an entry of the other part', () => {
    expect(dropOp(shown, 'l/b', 'l/f1', 'before')).toBeNull();
    expect(dropOp(shown, 'l/f1', 'l/b', 'after')).toBeNull();
    expect(dropOp(shown, 'l/f2', 'l/f1', 'before')).toEqual({ op: 'entry_move', id: 'l/f2', before: 'l/f1', if_match: 'e2' });
  });
});

describe('several entries at once (the selection of the tab Lists)', () => {
  const shown = [
    { id: 'l/a', etag: 'ea', favorite: true as const },
    { id: 'l/b', etag: 'eb', done: '2026-12-01' },
    { id: 'l/c', etag: 'ec' },
  ];
  const all = new Set(['l/c', 'l/a', 'l/b', 'l/gone']);

  it('deletes the chosen ones in the order shown, on the version shown, and leaves out what is not shown', () => {
    expect(bulkOps(shown, all, { kind: 'delete' })).toEqual([
      [
        { op: 'entry_delete', id: 'l/a', if_match: 'ea' },
        { op: 'entry_delete', id: 'l/b', if_match: 'eb' },
        { op: 'entry_delete', id: 'l/c', if_match: 'ec' },
      ],
    ]);
  });

  it('ticks, opens, pins and unpins only the entries that are not like that already', () => {
    expect(bulkOps(shown, all, { kind: 'done', done: true })).toEqual([
      [
        { op: 'entry_set', id: 'l/a', done: true, if_match: 'ea' },
        { op: 'entry_set', id: 'l/c', done: true, if_match: 'ec' },
      ],
    ]);
    expect(bulkOps(shown, all, { kind: 'done', done: false })).toEqual([[{ op: 'entry_set', id: 'l/b', done: false, if_match: 'eb' }]]);
    expect(bulkOps(shown, all, { kind: 'favorite', favorite: true })).toEqual([
      [
        { op: 'entry_set', id: 'l/b', favorite: true, if_match: 'eb' },
        { op: 'entry_set', id: 'l/c', favorite: true, if_match: 'ec' },
      ],
    ]);
    expect(bulkOps(shown, all, { kind: 'favorite', favorite: false })).toEqual([[{ op: 'entry_set', id: 'l/a', favorite: false, if_match: 'ea' }]]);
    expect(bulkOps(shown, new Set(['l/b']), { kind: 'done', done: true })).toEqual([]);
  });

  it('moves the chosen ones into another list, none into the list they are in', () => {
    expect(bulkOps(shown, new Set(['l/a', 'l/c']), { kind: 'relist', list: '_list-b' })).toEqual([
      [
        { op: 'entry_relist', id: 'l/a', list: '_list-b', if_match: 'ea' },
        { op: 'entry_relist', id: 'l/c', list: '_list-b', if_match: 'ec' },
      ],
    ]);
    expect(bulkOps(shown, all, { kind: 'relist', list: 'l' })).toEqual([]);
  });

  it('cuts many into requests of at most the engine limit each', () => {
    const many = Array.from({ length: OPS_PER_REQUEST * 2 + 5 }, (_, i) => ({ id: `l/e${String(i).padStart(3, '0')}`, etag: `x${i}` }));
    const requests = bulkOps(many, new Set(many.map((e) => e.id)), { kind: 'delete' });
    expect(requests.map((r) => r.length)).toEqual([OPS_PER_REQUEST, OPS_PER_REQUEST, 5]);
    expect(requests[2]?.[4]).toEqual({ op: 'entry_delete', id: 'l/e204', if_match: 'x204' });
  });

  it('Shift+click chooses the run between the last click and this one, in either direction', () => {
    expect(idsBetween(shown, 'l/a', 'l/c')).toEqual(['l/a', 'l/b', 'l/c']);
    expect(idsBetween(shown, 'l/c', 'l/b')).toEqual(['l/b', 'l/c']);
    expect(idsBetween(shown, null, 'l/b')).toEqual(['l/b']);
    expect(idsBetween(shown, 'l/gone', 'l/b')).toEqual(['l/b']);
    expect(idsBetween(shown, 'l/a', 'l/gone')).toEqual([]);
  });
});
