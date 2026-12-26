import { describe, expect, it } from 'vitest';
import {
  NONE,
  fieldValues,
  activeFilters,
  applyFilter,
  areaLabel,
  emptyFilter,
  moveSelection,
  narrows,
  toggled,
  waitingForMe,
  without,
} from './filter';
import { task } from './fixtures';

const list = [
  task('a/one', { status: 'doing', actor: 'me' }),
  task('a/two', { status: 'open', actor: 'cdx' }),
  task('b/three', { status: 'decision' }),
];

describe('the overdue filter', () => {
  const today = '2026-11-05';
  const tasks = [
    task('a/late', { due: '2026-11-01' }),
    task('a/today', { due: '2026-11-05' }),
    task('a/soon', { due: '2026-12-01' }),
    task('a/none'),
    task('a/parked', { due: '2026-10-01', status: 'parked' }),
  ];

  it('keeps the tasks past their due date, not the day itself, not a parked task', () => {
    const ids = applyFilter(tasks, { ...emptyFilter, overdue: true }, today).map((t) => t.id);
    expect(ids).toEqual(['a/late']);
    expect(applyFilter(tasks, emptyFilter, today)).toHaveLength(5);
  });

  it('shows as a chip and goes off again', () => {
    const on = { ...emptyFilter, overdue: true };
    expect(activeFilters(on)).toEqual([{ kind: 'overdue', value: 'on' }]);
    expect(without(on, { kind: 'overdue', value: 'on' }).overdue).toBe(false);
    expect(narrows(on)).toBe(true);
  });
});

describe('filter', () => {
  it('keeps the engine order and only removes', () => {
    expect(applyFilter(list, { ...emptyFilter, areas: ['a'] }).map((t) => t.id)).toEqual([
      'a/one',
      'a/two',
    ]);
    expect(applyFilter(list, emptyFilter).map((t) => t.id)).toEqual(['a/one', 'a/two', 'b/three']);
  });
  it('applies the chosen values together: any of a kind, all kinds', () => {
    const ids = (f: Partial<typeof emptyFilter>) =>
      applyFilter(list, { ...emptyFilter, ...f }).map((t) => t.id);
    expect(ids({ areas: ['a', 'b'] })).toEqual(['a/one', 'a/two', 'b/three']);
    expect(ids({ statuses: ['doing', 'decision'] })).toEqual(['a/one', 'b/three']);
    expect(ids({ areas: ['b'], statuses: ['doing', 'decision'] })).toEqual(['b/three']);
    // A task without an actor is chosen by `none`.
    expect(ids({ actors: ['none'] })).toEqual(['b/three']);
    expect(ids({ actors: ['me', 'none'] })).toEqual(['a/one', 'b/three']);
  });
  it('switches a value on and off', () => {
    expect(toggled([], 'a')).toEqual(['a']);
    expect(toggled(['a', 'b'], 'a')).toEqual(['b']);
  });
  it('leaves the wkdbook prefix out of an area name unless it would clash', () => {
    const all = ['lib.nvim', 'wkdbook-tasks.nvim', 'WKDBook-Acme', 'wkdbook-lib.nvim'];
    expect(areaLabel('wkdbook-tasks.nvim', all)).toBe('tasks.nvim');
    expect(areaLabel('WKDBook-Acme', all)).toBe('Acme');
    expect(areaLabel('wkdbook-lib.nvim', all)).toBe('wkdbook-lib.nvim');
    expect(areaLabel('lib.nvim', all)).toBe('lib.nvim');
  });
  it('needs every word of the query, in any order', () => {
    expect(applyFilter(list, { ...emptyFilter, query: 'three b/' }).length).toBe(1);
    expect(applyFilter(list, { ...emptyFilter, query: 'one zzz' }).length).toBe(0);
  });
  it('moves the selection and stays inside the list', () => {
    expect(moveSelection(list, null, 1)).toBe('a/one');
    expect(moveSelection(list, null, -1)).toBe('b/three');
    expect(moveSelection(list, 'a/one', 1)).toBe('a/two');
    expect(moveSelection(list, 'b/three', 1)).toBe('b/three');
    expect(moveSelection(list, 'gone', 1)).toBe('a/one');
    expect(moveSelection([], 'a/one', 1)).toBeNull();
  });
  it('finds what waits for a decision of the user', () => {
    expect(waitingForMe(list).map((t) => t.id)).toEqual(['b/three']);
  });
});

describe('the reason a parked task waits for', () => {
  it('is a value only of a parked task: its key, or none for one parked without a reason', () => {
    expect(fieldValues(task('a/x', { status: 'parked', waits_for: 'mac' }), 'waits_for')).toEqual(['mac']);
    expect(fieldValues(task('a/y', { status: 'parked' }), 'waits_for')).toEqual([NONE]);
    // A task that left parked has no reason, whatever an older list still says.
    expect(fieldValues(task('a/z', { status: 'open', waits_for: 'mac' }), 'waits_for')).toEqual([]);
  });
});

describe('the plans a task plays into', () => {
  it('are several values, as the tags, and none for a task that plays into none', () => {
    expect(fieldValues(task('a/x', { touches: ['p/a', 'p/b'] } as never), 'touches')).toEqual(['p/a', 'p/b']);
    expect(fieldValues(task('a/y'), 'touches')).toEqual([NONE]);
  });

  it('narrow the list to the tasks that play into any one of the chosen plans', () => {
    const tasks = [task('a/x', { touches: ['p/a'] } as never), task('a/y', { touches: ['p/b'] } as never), task('a/z')];
    const filter = { ...emptyFilter, fields: { touches: ['p/a'] } };
    expect(applyFilter(tasks, filter).map((t) => t.id)).toEqual(['a/x']);
  });
});

describe('the recommended model', () => {
  const tasks = [task('a/opus', { model: 'opus' }), task('a/sonnet', { model: 'sonnet' }), task('a/none')];
  const ids = (choice: string[]) =>
    applyFilter(tasks, { ...emptyFilter, fields: { model: choice } }, '2026-11-05').map((t) => t.id);

  it('is a field to filter by, also for the tasks without a recommendation', () => {
    expect(ids(['opus'])).toEqual(['a/opus']);
    expect(ids([NONE])).toEqual(['a/none']);
    expect(ids(['sonnet', NONE])).toEqual(['a/sonnet', 'a/none']);
  });
});
