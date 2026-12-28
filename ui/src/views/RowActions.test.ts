// The bar of actions at the end of a row, rendered on the server side of Svelte: which controls a row offers and
// whether the bar is drawn without the pointer. That only the row under the pointer or with the focus shows it is the
// browser's (CSS; e2e).
import { render } from 'svelte/server';
import { describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { ROW_ACTIONS, type RowActionPrefs } from '../lib/rowActions';
import RowActions from './RowActions.svelte';

function html(
  prefs: RowActionPrefs,
  o: { selected?: boolean; status?: string; locked?: boolean; caps?: readonly string[]; machine?: boolean; claimedBy?: string; me?: string } = {},
): string {
  const caps = o.caps ?? ['move_area', 'ops', 'claims'];
  const { app: real } = make({ token: 't' });
  const app = {
    lang: 'en',
    rowActions: prefs,
    ranges: real.ranges,
    locked: o.locked ?? false,
    machineActions: o.machine ?? true,
    can: (c: string) => caps.includes(c),
    canClaim: caps.includes('claims') && caps.includes('ops'),
    claimName: o.me ?? '',
  };
  real.stop();
  return render(RowActions, {
    props: {
      app,
      task: task('pub/a', {
        status: (o.status ?? 'open') as never,
        prio: 2,
        ...(o.claimedBy ? { claim: { by: o.claimedBy, since: '2026-01-01T00:00:00Z', until: '2099-01-01T00:00:00Z', expired: false } } : {}),
      }),
      selected: o.selected ?? false,
    } as never,
  }).body.replace(/<!--.*?-->/g, '');
}
const actions = (out: string): string[] => [...out.matchAll(/data-row-action="([a-z]+)"/g)].map((m) => m[1] ?? '');

describe('the actions at the end of a row', () => {
  it('as the page comes: the one button that moves the task, named for a screen reader, hidden until its row is meant', () => {
    const out = html({ shown: ['move'], always: false });
    expect(actions(out)).toEqual(['move']);
    expect(out).toContain('aria-label="Move pub/a to another area"');
    expect(out).toContain('role="group"');
    expect(out).toContain('aria-label="Actions for pub/a"');
    expect(out).not.toMatch(/class="row-actions[^"]* shown/);
  });

  it('is drawn on the selected row, and on every row when that is switched on', () => {
    expect(html({ shown: ['move'], always: false }, { selected: true })).toMatch(/class="row-actions[^"]* shown/);
    expect(html({ shown: ['move'], always: true })).toMatch(/class="row-actions[^"]* shown/);
  });

  it('offers every chosen action in the order of the bar, each field with its hint', () => {
    const out = html({ shown: ROW_ACTIONS, always: false }, { selected: true });
    expect(actions(out)).toEqual([...ROW_ACTIONS]);
    expect(out).toContain('data-hint="The status of this task. A choice is written at once."');
    expect(out).toContain('Status of pub/a');
    expect(out).toContain('Priority of pub/a');
    expect(out).toContain('aria-label="Finish pub/a"');
    expect(out).toContain('aria-label="Copy the id pub/a"');
    expect(out).toContain('aria-label="Open pub/a in Neovim"');
    expect(out).toContain('aria-label="Claim pub/a"');
  });

  it('offers to claim a free task or one of somebody else, and to release one of this browser\'s name', () => {
    const claimOnly: RowActionPrefs = { shown: ['claim'], always: true };
    expect(html(claimOnly, { me: 'me@pc' })).toContain('aria-label="Claim pub/a"');
    expect(html(claimOnly, { me: 'me@pc', claimedBy: 'cdx:other' })).toContain('aria-label="Claim pub/a"');
    expect(html(claimOnly, { me: 'me@pc', claimedBy: 'me@pc' })).toContain('aria-label="Release the claim on pub/a"');
    // Without the engine's claims there is nothing to offer.
    expect(html(claimOnly, { caps: ['ops'] })).not.toContain('row-actions');
  });

  it('draws no bar where nothing is chosen or nothing can be done, but the way to the menu, and holds back what writes while the page is locked', () => {
    for (const out of [html({ shown: [], always: true }), html({ shown: ['move', 'editor'], always: false }, { caps: [], machine: false })]) {
      expect(out).not.toContain('row-actions');
      expect(out).toContain('aria-label="More for pub/a"');
    }
    // The bar that every narrow row shows below itself needs no button beside it.
    expect(html({ shown: ['copy'], always: true })).not.toContain('More for');
    const locked = html({ shown: ['move', 'copy'], always: false }, { locked: true });
    expect(locked).toMatch(/data-row-action="move"[^>]*disabled/);
    expect(locked).not.toMatch(/data-row-action="copy"[^>]*disabled/);
  });

  it('draws the choices of status and priority as a select only in the row that is meant, and as a stand-in in every other', () => {
    const prefs: RowActionPrefs = { shown: ['status', 'prio'], always: true };
    const other = html(prefs);
    // The stand-ins keep the place and the name of the action, and are not reached.
    expect(actions(other)).toEqual(['status', 'prio']);
    expect(other).not.toContain('<select');
    expect(other).not.toContain('<option');
    expect(other).toMatch(/<span class="ghost[^"]*" data-row-action="status" aria-hidden="true"[^>]*>open<\/span>/);
    expect(other).toMatch(/data-row-action="prio" aria-hidden="true"[^>]*>P2<\/span>/);
    const meant = html(prefs, { selected: true });
    expect(actions(meant)).toEqual(['status', 'prio']);
    expect(meant.match(/<select/g)).toHaveLength(2);
    expect(meant).not.toContain('class="ghost');
  });
});
