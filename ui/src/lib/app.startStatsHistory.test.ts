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
