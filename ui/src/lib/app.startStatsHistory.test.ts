import { describe, expect, it } from 'vitest';
import { make } from './appDouble';

// The history of the statistics as the view the page starts on (kept from the last visit, a link `#view=statshistory`,
// or named by the defaults): it needs the engine capability `history`, as the menu and the palette do. Without it the
// page shows the overview of the same family, not an empty statistics.
async function started(capabilities: string[]) {
  const prefs = new Map([['tasks-desktop.view', 'statshistory']]);
  const m = make({ token: 't', prefs });
  m.hub.capabilities = capabilities;
  await m.app.start(null);
  m.app.stop();
  return m;
}

describe('the history of the statistics as the start view', () => {
  it('is opened where the engine keeps the series', async () => {
    const m = await started(['history']);
    expect(m.app.view).toBe('statshistory');
  });

  it('falls back to the overview where the engine keeps none', async () => {
    const m = await started([]);
    expect(m.app.view).toBe('stats');
  });
});

// The same view reached after the start (a link typed in, Back or Forward): `setView` decides, once the engine has said.
describe('the history of the statistics chosen after the start', () => {
  it('is the overview where the engine keeps no series, and the overview is what is remembered', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [];
    await m.app.start(null);
    m.app.setView('list');
    m.app.setView('statshistory');
    expect(m.app.view).toBe('stats');
    expect(m.prefs.get('tasks-desktop.view')).toBe('stats');
    m.app.stop();
  });

  it('is shown where the engine keeps the series, and before the engine has said what it can', async () => {
    const before = make({ token: 't' });
    before.app.setView('statshistory');
    expect(before.app.view).toBe('statshistory');
    const m = make({ token: 't' });
    m.hub.capabilities = ['history'];
    await m.app.start(null);
    m.app.setView('statshistory');
    expect(m.app.view).toBe('statshistory');
    m.app.stop();
  });
});

// The project tree and the finished tasks the same way: chosen after the start (a link, Back or Forward) where the
// engine has not got them, the page goes to Today, as the start does.
describe('the project tree and the finished tasks chosen after the start', () => {
  it('are Today where the engine has neither projects nor finished tasks', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = [];
    await m.app.start(null);
    for (const view of ['tree', 'done'] as const) {
      m.app.setView('list');
      m.app.setView(view);
      expect(m.app.view, view).toBe('today');
    }
    m.app.stop();
  });

  it('are shown where the engine has them', async () => {
    const m = make({ token: 't' });
    m.hub.capabilities = ['projects', 'finished'];
    await m.app.start(null);
    for (const view of ['tree', 'done'] as const) {
      m.app.setView(view);
      expect(m.app.view, view).toBe(view);
    }
    m.app.stop();
  });
});
