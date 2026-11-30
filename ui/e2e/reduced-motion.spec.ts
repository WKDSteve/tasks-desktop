import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';
import { chooseFromMenu } from './menu';

// "Reduce motion" of the system (task tasks-desktop/abnahme-bewegung-reduzieren-am-echten-system): the browser hands
// the setting to the page as `prefers-reduced-motion: reduce`, and the page has its transitions only under
// `no-preference`. With `reduce` the number of the guided connections table (CrossView) and the boxes, frames and
// edges of the competence map (PathMapView) change at once; without it they glide (the same test, the other way round,
// so a check that never sees a transition cannot pass). The zoom of the map has no transition either way.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

async function pair(page: Page, path: string): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
}

/** How long a change of the element glides: the longest of its transitions, in seconds. */
function gliding(el: Locator): Promise<number> {
  return el.evaluate((node) =>
    Math.max(
      ...getComputedStyle(node)
        .transitionDuration.split(',')
        .map((d) => parseFloat(d)),
    ),
  );
}

const A = 'lib.nvim';
const head = (fields: string) => `---\n${fields}\ncreated: 2026-11-30\nupdated: 2026-11-30\n---\n\n`;
const tree = (slug: string) => `## Lernpunkte\n\n- [ ] Motion e2e ${slug} {#root}\n  - [ ] Leaf e2e ${slug} {#leaf}\n`;

/** A project with a path that needs another one (a frame, two boxes and an edge on the map), and a link between two areas. */
const FILES: Record<string, string> = {
  [`${A}/ROADMAP/projects/rm-e2e-project.md`]: head(`title: RM e2e project\nstatus: doing\nareas: [${A}]\nphase_order: []`),
  [`${A}/ROADMAP/paths/rm-e2e-first.md`]: head(`title: RM e2e first\nstatus: doing\nproject: ${A}/rm-e2e-project`) + tree('first'),
  [`${A}/ROADMAP/paths/rm-e2e-second.md`]: head(`title: RM e2e second\nstatus: planning\nrequires: [${A}/rm-e2e-first]`) + tree('second'),
  // a link between two areas, so the connections table has a number whatever the other tests left of the vault
  [`${A}/ROADMAP/tasks/rm-e2e-target.md`]: head('title: RM e2e target\nstatus: open\nkind: task') + 'Waited for.\n',
  [`cascade.nvim/ROADMAP/tasks/rm-e2e-waiter.md`]: head(`title: RM e2e waiter\nstatus: open\nkind: task\nafter: [${A}/rm-e2e-target]`) + 'Comes after.\n',
};

for (const motion of ['reduce', 'no-preference'] as const) {
  test(`with motion "${motion}" the connections table and the competence map ${motion === 'reduce' ? 'do not glide' : 'glide'}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: motion });
    const still = motion === 'reduce';
    // The files of the map before the page reads the vault.
    const made: string[] = [];
    for (const [path, text] of Object.entries(FILES)) {
      const file = join(state().vault, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
      made.push(file);
    }
    try {
      // The guided connections table: the number under the pointer grows.
      await pair(page, '/');
      await chooseFromMenu(page, 'View', 'Connections');
      const cell = page.getByRole('button', { name: /^cascade\.nvim and lib\.nvim: \d+ links?, open the list$/ });
      await expect(cell).toBeVisible();
      const chip = page.locator('table.guided .chip').first();
      if (still) expect(await gliding(chip)).toBe(0);
      else expect(await gliding(chip)).toBeGreaterThan(0);
      await cell.hover();
      await expect(page.locator('table.guided td.g-hot')).toHaveCount(1);

      // The competence map: boxes, frames and edges dim and light up.
      await page.goto('/#view=pathmap');
      await expect(page.getByRole('heading', { name: 'Competence map', level: 2 })).toBeVisible();
      const parts = [
        page.locator(`[data-box="${A}/rm-e2e-first"]`),
        page.locator(`[data-frame="${A}/rm-e2e-project"]`),
        page.locator(`[data-edge="p:${A}/rm-e2e-first>p:${A}/rm-e2e-second"]`),
      ];
      for (const part of parts) {
        await expect(part).toBeVisible();
        if (still) expect(await gliding(part)).toBe(0);
        else expect(await gliding(part)).toBeGreaterThan(0);
      }
    } finally {
      for (const file of made) removeFile(file);
    }
  });
}
