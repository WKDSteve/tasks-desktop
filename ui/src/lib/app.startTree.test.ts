import { describe, expect, it } from 'vitest';
import { make } from './appDouble';

// The project tree as the view the page starts on (kept from the last visit, or named by the defaults): it needs the
// engine capability `projects`, as the menu and the palette do.
async function started(capabilities: string[]) {
  const prefs = new Map([['tasks-desktop.view', 'tree']]);
  const m = make({ token: 't', prefs });
  m.hub.capabilities = capabilities;
  await m.app.start(null);
  m.app.stop();
  return m;
}

describe('the project tree as the start view', () => {
  it('is opened where the engine knows projects', async () => {
    const m = await started(['projects']);
    expect(m.app.view).toBe('tree');
  });

  it('falls back to today where the engine knows none', async () => {
    const m = await started([]);
    expect(m.app.view).toBe('today');
  });

  // The fall back is no step of the person: the history replaces the place (history.ts), and the view remembered is the
  // one shown, as setView remembers it (the next start does not fall back again).
  it('tells the history once, and remembers today', async () => {
    const m = await started([]);
    expect(m.prefs.get('tasks-desktop.view')).toBe('today');
    expect(m.app.takeFallBack()).toBe(true);
    expect(m.app.takeFallBack()).toBe(false);
  });

  it('tells nothing where the engine knows projects', async () => {
    const m = await started(['projects']);
    expect(m.app.takeFallBack()).toBe(false);
    expect(m.prefs.get('tasks-desktop.view')).toBe('tree');
  });
});
