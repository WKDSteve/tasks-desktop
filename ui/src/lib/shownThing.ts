// What the page shows that can stand as a tab of its area: the plan of the plan view, the document in the reader, or the
// open task.

import type { Tab } from 'appkit-ui/shell';
import type { App } from './app.svelte';
import { pinOf, type PinKind } from './areaPins.svelte';

export function shownThing(app: Pick<App, 'full' | 'peeking' | 'selectedId' | 'view' | 'planChoice' | 'reportChoice' | 'titleOf'>): Tab | null {
  const pin = (kind: PinKind, id: string | null): Tab | null => {
    const title = id === null || id === '' ? null : app.titleOf(kind, id);
    return title === null ? null : pinOf(kind, id as string, title, app.view);
  };
  if (app.full) return pin('task', app.selectedId);
  if (app.view === 'plan') return pin('plan', app.planChoice);
  if (app.view === 'reports' || app.view === 'references') return pin('report', app.reportChoice);
  // In the float over the view the button of the float pins it.
  return app.peeking ? null : pin('task', app.selectedId);
}
