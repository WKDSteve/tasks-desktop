import type { BrowserContext } from '@playwright/test';

/** The task that is open, wherever it stands: docked beside the view, or in the float over it. */
export const OPEN_TASK = 'dialog.peek[open], aside[data-surface="aside"]:has([data-task-detail])';
/** The button that closes it there. */
export const CLOSE_TASK = 'dialog.peek[open] button[data-close], aside[data-surface="aside"]:has([data-task-detail]) [data-shell-close="aside"]';

/** Tasks open in the float in the pages of `context`, as for a person who chose it. */
export async function tasksFloat(context: BrowserContext): Promise<void> {
  await context.addInitScript(() => {
    // Only until the test chooses otherwise. A page without storage (about:blank) has nothing to keep it in.
    try {
      if (localStorage.getItem('tasks-desktop.task-place') === null) localStorage.setItem('tasks-desktop.task-place', 'float');
    } catch {
      /* no storage here */
    }
  });
}
