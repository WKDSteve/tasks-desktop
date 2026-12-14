// The grid of the hour grid belongs to the vault the hub reads: another vault has its own (a quarter hour until it is
// chosen there), and each is kept in the preferences.
import { describe, expect, it, vi } from 'vitest';
import { make } from './appDouble';
import { calendarGrid, setCalendarGrid } from './calendarGrid.svelte';
import type { VaultList } from './api';

describe('the grid of the calendar per vault', () => {
  it('is kept for the vault read, and another vault has its own', async () => {
    const m = make({ token: 't' });
    await m.app.start(null);
    m.app.stop();
    await vi.waitFor(() => expect(m.app.vaultList?.active).toBe('main'));
    expect(calendarGrid(m.app)).toBe('quarter');
    setCalendarGrid(m.app, 'hour');
    expect(calendarGrid(m.app)).toBe('hour');
    m.hub.vaultDoc = { ...(m.hub.vaultDoc as VaultList), active: 'native' };
    await m.app.loadVaults();
    expect(m.app.vaultList?.active).toBe('native');
    expect(calendarGrid(m.app)).toBe('quarter');
    setCalendarGrid(m.app, 'day');
    expect(JSON.parse(m.prefs.get('tasks-desktop.grid') ?? '[]')).toEqual([
      ['main', 'hour'],
      ['native', 'day'],
    ]);
    const again = make({ token: 't', prefs: m.prefs });
    again.hub.vaultDoc = m.hub.vaultDoc;
    await again.app.start(null);
    again.app.stop();
    await vi.waitFor(() => expect(again.app.vaultList?.active).toBe('native'));
    expect(calendarGrid(again.app)).toBe('day');
  });
});
