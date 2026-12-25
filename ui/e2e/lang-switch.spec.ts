// The switch of the language never shows a key in place of a word: not while the other language loads (it is a chunk
// of its own, i18n.ts `loadLang`), not when the page starts again in the language it remembers. A watcher in the page
// collects every text that is a key of the page (the keys of i18n-en.ts) from the first paint on; the switch goes
// English -> German -> English, with a reload in German in between, and the German words held back for a while so the
// time in which a key could show is long. The native window of the installed hub starts the same page; its start is
// left to a person (tasks-desktop/abnahme-sprache-umschalten-im-echten-hub-fenster-deutsch-kom).

import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { setOption } from './options';
import { STATE } from './global';
import { expectAccessible } from './a11y';
import en from '../src/lib/i18n-en';
import hintsEn from '../src/lib/i18n-hints-en';
import viewsEn from '../src/lib/i18n-views-en';
import type { View } from '../src/lib/app.svelte';

test.use({ locale: 'en-US' });

const state = (): { token: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string };

// The keys a text node or a label could show by mistake: dotted keys only ("nav.today"), a bare word could be a word.
// The explanations (`hint.*`) and the words of the views are chunks loaded later: their keys count too.
const KEYS = [...Object.keys(en), ...Object.keys(hintsEn), ...Object.keys(viewsEn)].filter((key) => key.includes('.'));

/** Watch the page from its first paint for a text, a label or a title that is a key; `window.__keysSeen` has them. */
async function watchKeys(page: Page): Promise<void> {
  await page.addInitScript((keys) => {
    const known = new Set(keys);
    const seen = new Set<string>();
    (window as unknown as { __keysSeen: Set<string> }).__keysSeen = seen;
    // a hint is never its key either, also one this page does not know (a part loaded later that is not there yet)
    const look = (text: string | null | undefined): void => {
      const t = (text ?? '').trim();
      if (t !== '' && (known.has(t) || /^hint\.[a-z_.]+$/.test(t))) seen.add(t);
    };
    const visit = (node: Node): void => {
      if (node.nodeType === Node.TEXT_NODE) return look(node.textContent);
      if (!(node instanceof Element)) return;
      for (const name of ['aria-label', 'title', 'placeholder', 'data-hint']) look(node.getAttribute(name));
      for (const child of node.childNodes) visit(child);
    };
    new MutationObserver((records) => {
      for (const r of records) {
        if (r.type === 'characterData') look(r.target.textContent);
        else if (r.type === 'attributes') look((r.target as Element).getAttribute(r.attributeName ?? ''));
        else r.addedNodes.forEach(visit);
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['aria-label', 'title', 'placeholder', 'data-hint'],
    });
  }, KEYS);
}

/** Escape until the dialog is gone: the first one may close the hint popup of the control that has the focus. */
async function closeDialog(page: Page, name: string): Promise<void> {
  const dialog = page.getByRole('dialog', { name });
  await expect(async () => {
    if ((await dialog.count()) > 0) await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 10_000 });
}

const keysSeen = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...(window as unknown as { __keysSeen: Set<string> }).__keysSeen]);

const ENGLISH = ['Work', 'Project', /^\W*View$/, 'Plan', 'Review', 'Office', 'Lists', 'Documents', 'Learning plans', 'Options', 'Help'];
const GERMAN = ['Arbeit', 'Projekt', /^\W*Ansicht$/, 'Planen', 'Prüfen', 'Office', 'Listen', 'Dokumente', 'Lernpläne', 'Optionen', 'Hilfe'];

test('switching the language and starting again in it never shows a key, in the list and in a dialog', async ({ page }) => {
  expect(KEYS.length).toBeGreaterThan(500);
  await watchKeys(page);
  // The German words are held back for a second each time they are asked for.
  await page.route(/\/assets\/i18n-de-[^/]+\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue().catch(() => undefined);
  });
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  const bar = page.getByRole('menubar').getByRole('menuitem');
  await expect(bar).toHaveText(ENGLISH);
  await expect(page.locator('button.row').first()).toBeVisible();
  // A dialog in English before the switch, and in German after the reload.
  await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  await page.getByRole('menuitem', { name: 'About ...' }).click();
  await expect(page.getByRole('dialog', { name: 'About tasks-desktop' })).toBeVisible();
  await closeDialog(page, 'About tasks-desktop');

  try {
    await setOption(page, 'lang', 'Deutsch');
    await expect(bar).toHaveText(GERMAN);
    await expect(page.locator('button.row').first()).toBeVisible();

    // The start in the remembered language: the first paint waits for its words.
    await page.reload();
    await expect(bar).toHaveText(GERMAN);
    await page.getByRole('menuitem', { name: 'Hilfe', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Über ...' }).click();
    await expect(page.getByRole('dialog', { name: 'Über tasks-desktop' })).toBeVisible();
    await closeDialog(page, 'Über tasks-desktop');
  } finally {
    // Back to English for the tests after this one in the same profile, from whichever language a failure left.
    // A dialog a failure left open is closed first.
    if (await page.getByTestId('options-dialog').isVisible()) await page.keyboard.press('Escape');
    await setOption(page, 'lang', 'English');
    await expect(bar).toHaveText(ENGLISH);
  }
  expect(await keysSeen(page)).toEqual([]);

  // The counter-check: a key put into the page is seen, so the empty list above means something.
  await page.evaluate(() => document.body.append(Object.assign(document.createElement('span'), { textContent: 'nav.today' })));
  await expect.poll(() => keysSeen(page)).toEqual(['nav.today']);
});

test('the explanations come after the first paint: before them no popup, no key and nothing axe finds, then the text', async ({ page }) => {
  await watchKeys(page);
  // the chunk of the explanations held back until the page has been looked at without it
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  let asked = 0;
  await page.route(/\/assets\/i18n-hints-en-[^/]+\.js$/, async (route) => {
    asked += 1;
    await held;
    await route.continue().catch(() => undefined);
  });
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto('/#view=list');
  const bar = page.getByRole('menubar').getByRole('menuitem');
  await expect(bar).toHaveText(ENGLISH);
  await expect(page.locator('button.row').first()).toBeVisible();
  await expect.poll(() => asked).toBe(1);
  // the trigger of View has its hint only from the later chunk: empty until then, and no popup on hover
  const view = page.locator('button.mb-trigger[data-for="view"]');
  expect((await view.getAttribute('data-hint')) ?? '').toBe('');
  await expectAccessible(page, 'before the explanations');
  release();
  await expect(view).toHaveAttribute('data-hint', /.{20,}/);
  await view.hover();
  await expect(page.locator('#hint-tip')).toContainText(/view/i);
  await expectAccessible(page, 'with the explanations');
  expect(await keysSeen(page)).toEqual([]);
});


// Every view of the page, started in each language: its words come with it (`loadViewWords`, a chunk of their own,
// `Lazy`), so no key shows, neither while the chunk is on its way nor after. Six views to a case: a start each.
const VIEWS: readonly View[] = [
  'today', 'list', 'board', 'plan', 'workorder', 'inbox', 'abnahme', 'cross', 'tree', 'meetings', 'contacts', 'lists', 'calendar',
  'taskcalendar', 'timeline', 'worktime', 'reminders', 'stats', 'statsareas', 'statshistory', 'statsfigures', 'done',
  'views', 'repos', 'repostatus', 'paths', 'pathmap', 'competences', 'badges', 'rewards', 'evidence', 'learn',
  'learnnext', 'learnstats', 'learntime', 'learnnotes', 'reports', 'references',
];
const VIEW_BATCH = 6;
// The tab of the open view carries a mark before its name (`●Plan`): any name of the bar may have one here.
const marked = (names: readonly (string | RegExp)[]): (string | RegExp)[] =>
  names.map((n) => (typeof n === 'string' ? new RegExp(`^\\W*${n}$`) : n));
const VIEW_WORDS = (lang: string) => new RegExp(`/assets/i18n-views-${lang}-[^/]+\\.js$`);
// What `Lazy` drew under the heading of `App` (`main h1`): the elements after it but a notice that a chunk failed. The
// context menu there is drawn only while it is open.
const drawnViews = (page: Page): Promise<number> =>
  page.evaluate(() => {
    let count = 0;
    for (let n = document.querySelector('main h1')?.nextElementSibling ?? null; n; n = n.nextElementSibling) {
      if (!n.matches('p.failed')) count += 1;
    }
    return count;
  });

for (const lang of ['en', 'de'] as const) {
  for (let at = 0; at < VIEWS.length; at += VIEW_BATCH) {
    const views = VIEWS.slice(at, at + VIEW_BATCH);
    test(`every view in ${lang} shows its words and no key: ${views.join(', ')}`, async ({ page }) => {
      await watchKeys(page);
      await page.addInitScript(
        ([token, l]) => {
          sessionStorage.setItem('tasks-desktop.session', token);
          localStorage.setItem('tasks-desktop.lang', l);
        },
        [state().token, lang] as const,
      );
      // The words of the views held back for a moment each time, so that a view drawn before them would show its keys.
      let asked = 0;
      await page.route(VIEW_WORDS(lang), async (route) => {
        asked += 1;
        await new Promise((resolve) => setTimeout(resolve, 300));
        await route.continue().catch(() => undefined);
      });
      const bar = page.getByRole('menubar').getByRole('menuitem');
      for (const view of views) {
        await page.goto('about:blank');
        await page.goto(`/#view=${view}`);
        await expect(bar).toHaveText(marked(lang === 'de' ? GERMAN : ENGLISH));
        // The view is drawn under the heading of the page, once its words came, and no chunk failed.
        await expect(page.locator('main h1').first()).not.toBeEmpty();
        await expect.poll(() => asked, view).toBeGreaterThan(0);
        await expect.poll(() => drawnViews(page), view).toBeGreaterThan(0);
        await expect(page.locator('p.failed')).toHaveCount(0);
        expect(await keysSeen(page), view).toEqual([]);
      }
    });
  }
}
