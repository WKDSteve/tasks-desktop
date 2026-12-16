import { describe, expect, it } from 'vitest';
import { make } from './appDouble';
import {
  DEFAULT_ROW_ACTIONS,
  ROW_ACTIONS,
  barShown,
  offeredRowActions,
  parseRowActions,
  serializeRowActions,
  toggleRowAction,
  type RowActionPrefs,
} from './rowActions';

const all: RowActionPrefs = { shown: ROW_ACTIONS, always: false };
const caps = { move: true, write: true, machine: true, claim: true };

describe('the actions at the end of a row: the choice', () => {
  it('comes with the one action the rows had before, on the row under the pointer', () => {
    // The claim is switched off as well, like every action but the first one.
    expect(DEFAULT_ROW_ACTIONS).toEqual({ shown: ['move'], always: false });
    expect(ROW_ACTIONS).toContain('claim');
    expect(parseRowActions(null)).toEqual(DEFAULT_ROW_ACTIONS);
  });

  it('is kept as it was chosen, in the order of the bar, and an emptied bar stays empty', () => {
    const chosen = toggleRowAction(toggleRowAction(DEFAULT_ROW_ACTIONS, 'copy'), 'status');
    expect(chosen.shown).toEqual(['move', 'status', 'copy']);
    expect(parseRowActions(serializeRowActions({ ...chosen, always: true }))).toEqual({ shown: ['move', 'status', 'copy'], always: true });
    const none = toggleRowAction(DEFAULT_ROW_ACTIONS, 'move');
    expect(parseRowActions(serializeRowActions(none))).toEqual({ shown: [], always: false });
  });

  it('reads nothing it does not know: a broken text is the default, an unknown or doubled action is left out', () => {
    expect(parseRowActions('not json')).toEqual(DEFAULT_ROW_ACTIONS);
    expect(parseRowActions('null')).toEqual(DEFAULT_ROW_ACTIONS);
    expect(parseRowActions('{"shown":"move"}')).toEqual(DEFAULT_ROW_ACTIONS);
    expect(parseRowActions('{"shown":["editor","explode","move","move"],"always":"yes"}')).toEqual({ shown: ['move', 'editor'], always: false });
  });
});

describe('the actions at the end of a row: what a task is offered', () => {
  it('offers the chosen actions the page can do', () => {
    expect(offeredRowActions(all, caps, { status: 'open' })).toEqual([...ROW_ACTIONS]);
    expect(offeredRowActions(DEFAULT_ROW_ACTIONS, caps, { status: 'open' })).toEqual(['move']);
    expect(offeredRowActions(all, { move: false, write: true, machine: false, claim: false }, { status: 'open' })).toEqual(['status', 'prio', 'finish', 'copy']);
    expect(offeredRowActions(all, { move: false, write: false, machine: false, claim: false }, { status: 'open' })).toEqual(['copy']);
    // Claims are their own capability (`App.canClaim`): without it the bar has no claim, with it the claim alone.
    expect(offeredRowActions(all, { move: false, write: false, machine: false, claim: true }, { status: 'open' })).toEqual(['claim', 'copy']);
  });

  it('offers a finished task nothing that would change it', () => {
    expect(offeredRowActions(all, caps, { status: 'done' })).toEqual(['copy', 'editor']);
  });

  it('draws the bar without the pointer only on the selected row, or on every row when that is switched on', () => {
    expect(barShown(DEFAULT_ROW_ACTIONS, false)).toBe(false);
    expect(barShown(DEFAULT_ROW_ACTIONS, true)).toBe(true);
    expect(barShown({ ...DEFAULT_ROW_ACTIONS, always: true }, false)).toBe(true);
  });
});

describe('the actions at the end of a row: the page', () => {
  it('keeps the choice in the browser and gives it back with the factory settings', () => {
    const m = make({ token: 't' });
    expect(m.app.rowActions).toEqual(DEFAULT_ROW_ACTIONS);
    m.app.setRowActions({ shown: ['move', 'finish'], always: true });
    const again = make({ token: 't', prefs: m.prefs });
    expect(again.app.rowActions).toEqual({ shown: ['move', 'finish'], always: true });
    again.app.resetToFactory();
    expect(again.app.rowActions).toEqual(DEFAULT_ROW_ACTIONS);
    expect(make({ token: 't', prefs: again.prefs }).app.rowActions).toEqual(DEFAULT_ROW_ACTIONS);
    m.app.stop();
  });
});
