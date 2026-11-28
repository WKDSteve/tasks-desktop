import { describe, expect, it } from 'vitest';
import { translate, type Key } from './i18n';

// A letter typed on the menu bar goes to the next tab that starts with it (ARIA menubar pattern, appkit-ui). The page's
// shortcut for a new task is `c`; after a choice from a menu the focus sits on the bar, so no tab may start with it
// (a tab "Check" took it: `c` moved to that tab and the capture dialog did not open).
const TABS: Key[] = [
  'menu.tasks',
  'menu.project',
  'menu.view',
  'menu.tab_plan',
  'menu.tab_check',
  'menu.office',
  'menu.lists',
  'menu.learn',
  'menu.options',
  'menu.help',
];

describe('the tabs of the menu bar', () => {
  for (const lang of ['en', 'de'] as const) {
    it(`none starts with c, the key of a new task (${lang})`, () => {
      const names = TABS.map((key) => translate(lang, key, {}));
      expect(names.filter((n) => n.toLowerCase().startsWith('c'))).toEqual([]);
      expect(names.every((n) => n.length > 0)).toBe(true);
    });
  }
});
