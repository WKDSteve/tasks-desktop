import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expect, isMachineFault, test } from './fixtures';
import { expectAccessible, watchViolations } from './a11y';
import { STATE } from './global';
import { menuTab } from './menu';
import { removeFile, rulesVault } from './hub';

// The tab Documents against the real hub and engine: the reports of the vault and its reference works in their views,
// a document read with the references the engine names as links (a typo stays text), a plain click that opens a task
// in its float and another report in the reader with Back, a rule of the run's rules-vault in its float, and a middle
// click that opens a new tab at the route. Each test writes its own documents (names only this file uses) and removes
// them.

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };
const reports = (): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'reports');
const references = (): string => join(state().vault, 'lib.nvim', 'ROADMAP', 'nachschlagewerke');

const SPIKE = '2026-11-17_e2e-rep-spike';
const RULES = '2026-11-18_e2e-rep-rules';
/** The rule of the run's rules-vault (`RULES_VAULT` of the test hub) the report names. */
const rule = (): string => join(rulesVault(state().vault), 'rulesets', 'e2e', '_rules', 'RPT', 'RPT-01.md');
const OLDER = '2026-10-30_e2e-rep-older';
const THIRD = '2026-10-31_e2e-rep-third';
const STATUS = 'e2e-rep-status';

function write(): void {
  mkdirSync(reports(), { recursive: true });
  mkdirSync(references(), { recursive: true });
  writeFileSync(
    join(reports(), `${SPIKE}.md`),
    [
      '# E2e rep spike',
      '',
      'The task `lib.nvim/alpha`, a typo `lib.nvim/alpah-e2e-rep`.',
      `See [the older one](${OLDER}.md) and [the status](../nachschlagewerke/${STATUS}.md).`,
      '',
    ].join('\n'),
  );
  writeFileSync(join(reports(), `${OLDER}.md`), '# E2e rep older\n\nThe older text of e2e rep.\n');
  writeFileSync(join(references(), `${STATUS}.md`), '# E2e rep status\n\nStand 2026-11-20\n');
}

test.afterEach(() => {
  removeFile(join(reports(), `${RULES}.md`));
  removeFile(rule());
  removeFile(join(reports(), `${SPIKE}.md`));
  removeFile(join(reports(), `${OLDER}.md`));
  removeFile(join(reports(), `${THIRD}.md`));
  removeFile(join(references(), `${STATUS}.md`));
});

async function pair(page: Page, path: string): Promise<string[]> {
  const problems: string[] = [];
  page.on('console', (m) => {
    if ((m.type() === 'error' || m.type() === 'warning') && !isMachineFault(m.text())) problems.push(`${m.type()}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  await watchViolations(page);
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
  return problems;
}

test('Documents: the tab holds Reports and Reference works, each a link to its view', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await menuTab(page, 'Documents').click();
  const menu = page.getByRole('menu', { name: /^Documents/ });
  await expect(menu.getByRole('menuitemradio')).toHaveText(['Reports', 'Reference works']);
  await expect(menu.getByRole('menuitemradio', { name: 'Reports' })).toHaveAttribute('href', /#view=reports/);
  await menu.getByRole('menuitemradio', { name: 'Reference works' }).click();
  await expect(page).toHaveURL(/#view=references/);
  expect(problems).toEqual([]);
});

test('Reports: a report read with the references the engine names; a click opens the task, another report, Back', async ({ page }) => {
  write();
  const problems = await pair(page, '/#view=reports');
  const row = page.locator(`[data-report="lib.nvim/${SPIKE}"]`);
  await expect(row).toBeVisible();
  await expect(page.locator(`[data-report="lib.nvim/ref/${STATUS}"]`)).toHaveCount(0);
  await row.click();
  const reader = page.locator('[data-report-reader]');
  await expect(reader.locator('[data-report-text]')).toContainText('The task');
  await expect(page).toHaveURL(new RegExp(`report=lib\\.nvim(/|%2F)${SPIKE}`));
  // the engine's table: the task and the two documents are links, the typo is not
  await expect(reader.locator('a[data-ref-kind="task"]')).toHaveText(['lib.nvim/alpha']);
  await expect(reader.locator('a[data-ref-kind="report"]')).toHaveText(['the older one', 'the status']);
  await expect(reader.locator('a[data-ref-kind="report"]').last()).toHaveAttribute('href', `#view=references&report=lib.nvim/ref/${STATUS}`);
  await expect(reader).toContainText('lib.nvim/alpah-e2e-rep');
  await expectAccessible(page, 'a report read');

  // another report in the reader, and Back
  await reader.locator('a[data-ref-kind="report"]').first().click();
  await expect(reader.locator('[data-report-text]')).toContainText('The older text of e2e rep');
  await reader.locator('[data-report-back]').click();
  await expect(reader.locator('[data-report-text]')).toContainText('The task');

  // the task in its float
  await reader.locator('a[data-ref-kind="task"]').click();
  const float = page.getByRole('dialog', { name: 'Task' });
  await expect(float).toBeVisible();
  await expect(float.getByRole('textbox').first()).toHaveValue(/^Alpha /);
  expect(problems).toEqual([]);
});

// Reading another report is no step of the browser's history (the place keeps it): Back of the browser to a place that
// names an earlier report changes the report under the reader, and its own Back follows (no Back to the report shown).
test('Reports: after Back of the browser the Back of the reader goes to the report before, not to an old place', async ({ page }) => {
  write();
  writeFileSync(join(reports(), `${THIRD}.md`), `# E2e rep third\n\nThe third text, see [the older one](${OLDER}.md).\n`);
  const problems = await pair(page, `/#view=reports&report=lib.nvim/${SPIKE}`);
  const reader = page.locator('[data-report-reader]');
  await expect(reader.locator('[data-report-text]')).toContainText('The task');
  // a second entry of the history in the same view: the address names the third report
  await page.evaluate((id) => (location.hash = `#view=reports&report=lib.nvim/${id}`), THIRD);
  await expect(reader.locator('[data-report-text]')).toContainText('The third text');
  // the older report in the reader: its Back would go to the third one
  await reader.locator('a[data-ref-kind="report"]').first().click();
  await expect(reader.locator('[data-report-text]')).toContainText('The older text of e2e rep');
  await expect(reader.locator('[data-report-back]')).toBeVisible();
  // Back of the browser comes to the place that names the spike: nothing was read before it in the reader
  await page.goBack();
  await expect(reader.locator('[data-report-text]')).toContainText('The task');
  await expect(reader.locator('[data-report-back]')).toHaveCount(0);
  expect(problems).toEqual([]);
});

// Hundreds of documents: the list scrolls for itself, so the text of a row far down stands beside it (below it on a
// narrow page) and not a list's height away. A column of a table keeps its words whole, the title keeps its letters.
for (const width of [1300, 390]) {
  test(`Reports: the text of a row far down the list is in view, its table keeps words whole (${width} px)`, async ({ page }) => {
    const many = Array.from({ length: 60 }, (_, i) => `2026-10-01_e2e-rep-many-${String(i).padStart(2, '0')}`);
    const wide = '2026-09-30_e2e-rep-wide';
    mkdirSync(reports(), { recursive: true });
    try {
      for (const name of many) writeFileSync(join(reports(), `${name}.md`), '# E2e rep many\n\nOne of many.\n');
      const long = 'words that fill the column of the table and take all the room there is '.repeat(4);
      writeFileSync(join(reports(), `${wide}.md`), `# E2e rep wide\n\n| # | A | B |\n|---|---|---|\n| F11 | ${long} | ${long} |\n\n${'More.\n\n'.repeat(80)}`);
      await page.setViewportSize({ width, height: 800 });
      const problems = await pair(page, '/#view=reports');
      const row = page.locator(`[data-report="lib.nvim/${wide}"]`);
      await row.click();
      const text = page.locator('[data-report-text]');
      await expect(text).toContainText('F11');
      await expect(text.locator('h3')).toBeInViewport({ ratio: 1 });
      await expect(text.locator('h3')).toHaveCSS('text-transform', 'none');
      expect(await text.locator('td').first().evaluate((td) => {
        const range = document.createRange();
        range.selectNodeContents(td);
        return range.getClientRects().length;
      })).toBe(1);
      // another document after this one was read far down begins at its top
      await text.locator('p').last().scrollIntoViewIfNeeded();
      await page.locator(`[data-report="lib.nvim/${many[0]!}"]`).click();
      await expect(text).toContainText('One of many');
      await expect(text.locator('h3')).toBeInViewport({ ratio: 1 });
      expect(problems).toEqual([]);
    } finally {
      for (const name of [...many, wide]) removeFile(join(reports(), `${name}.md`));
    }
  });
}

// The bar of the reader: the headings as jumps and the search in the open text. The text is long enough that a hit and a
// heading are out of sight, and the bar covers neither.
test('Reports: the contents jump to a heading, the search finds in the open text, Enter goes on, Escape clears; axe', async ({ page }) => {
  const long = '2026-10-02_e2e-rep-long';
  const file = join(reports(), `${long}.md`);
  mkdirSync(reports(), { recursive: true });
  const filler = 'A line of the text.\n\n'.repeat(40);
  writeFileSync(file, `# E2e rep long\n\n${filler}## First part\n\nThe **needle** `.concat('`one`', ` is here.\n\n${filler}### Second `, '`part`', `\n\n${filler}Needle one again.\n\n${filler}`));
  try {
    await page.setViewportSize({ width: 1300, height: 700 });
    const problems = await pair(page, `/#view=reports&report=lib.nvim/${long}`);
    const reader = page.locator('[data-report-reader]');
    const second = reader.getByRole('heading', { name: 'Second part' });
    await expect(reader.locator('[data-report-text]')).toContainText('needle');
    await expect(second).not.toBeInViewport();

    const contents = reader.locator('[data-report-contents]');
    await contents.locator('summary').click();
    await expect(contents.getByRole('button')).toHaveText(['First part', 'Second part']);
    await expectAccessible(page, 'the contents of a report, open');
    await contents.getByRole('button', { name: 'Second part' }).click();
    await expect(contents).not.toHaveAttribute('open');
    await expect(second).toBeFocused();
    await expect(second).toBeInViewport({ ratio: 1 });
    const bar = (await reader.locator('[data-report-tools]').boundingBox())!;
    expect((await second.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);

    // from here on the next hit is the second one; after the last comes the first
    const field = reader.locator('[data-report-find]');
    const found = reader.locator('[data-report-found]');
    await field.fill('NEEDLE one');
    await expect(found).toHaveText('2 of 2');
    await expect(reader.getByText('Needle one again.')).toBeInViewport({ ratio: 1 });
    await field.press('Enter');
    await expect(found).toHaveText('1 of 2');
    await expect(reader.locator('strong', { hasText: 'needle' })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => [...(CSS.highlights.get('report-find-now') ?? [])].map(String))).toEqual(['needle one']);
    await field.press('Shift+Enter');
    await expect(found).toHaveText('2 of 2');
    await expectAccessible(page, 'the search in a report');
    await field.fill('no such words');
    await expect(found).toHaveText('No hit');
    await field.press('Escape');
    await expect(field).toHaveValue('');
    await expect(found).toHaveText('');
    expect(await page.evaluate(() => CSS.highlights.get('report-find')?.size)).toBe(0);
    expect(problems).toEqual([]);
  } finally {
    removeFile(file);
  }
});

// At the width of a phone a table and a code block scroll in a box of their own: the hit itself comes into it, not only
// its line, and the bar does not cover it. Escape is the bar's first: it closes the contents, then clears the field.
test('Reports: a hit far to the side comes into view at the width of a phone; Escape stays in the view', async ({ page }) => {
  const wide = '2026-10-03_e2e-rep-wide';
  const file = join(reports(), `${wide}.md`);
  mkdirSync(reports(), { recursive: true });
  const filler = 'A line of the text.\n\n'.repeat(30);
  const code = `${'word '.repeat(60)}codeneedle ${'word '.repeat(60)}`;
  const cells = Array.from({ length: 9 }, (_, i) => (i === 7 ? 'cellneedle' : `Column${i}Long`));
  const table = [cells.map((_, i) => `Head${i}`), cells.map(() => '---'), cells].map((row) => `| ${row.join(' | ')} |`).join('\n');
  writeFileSync(file, `# E2e rep wide\n\n${filler}## Code\n\n\`\`\`text\n${code}\n\`\`\`\n\n${filler}## Table\n\n${table}\n\n${filler}`);
  try {
    await page.setViewportSize({ width: 390, height: 800 });
    await pair(page, `/#view=reports&report=lib.nvim/${wide}`);
    const reader = page.locator('[data-report-reader]');
    await expect(reader.locator('[data-report-text]')).toContainText('cellneedle');
    const field = reader.locator('[data-report-find]');
    const found = reader.locator('[data-report-found]');
    /** Whether the hit is in every box around it and below the bar, in words that say where it is instead. */
    const seen = () =>
      page.evaluate(() => {
        const hit = [...CSS.highlights.get('report-find-now')!][0] as Range;
        const rect = hit.getBoundingClientRect();
        const out: string[] = [];
        for (let el = hit.startContainer.parentElement; el; el = el.parentElement) {
          const box = el.getBoundingClientRect();
          const clips = getComputedStyle(el).overflowX !== 'visible';
          if (clips && (rect.left < box.left - 1 || rect.right > box.right + 1)) out.push(`${el.tagName}: ${rect.left}-${rect.right} in ${box.left}-${box.right}`);
        }
        if (rect.left < 0 || rect.right > innerWidth) out.push(`page: ${rect.left}-${rect.right}`);
        const bar = document.querySelector('[data-report-tools]')!.getBoundingClientRect();
        if (rect.top < bar.bottom || rect.bottom > innerHeight) out.push(`down: ${rect.top}-${rect.bottom}, bar to ${bar.bottom}`);
        return out;
      });
    for (const word of ['codeneedle', 'cellneedle', 'Column0Long', 'codeneedle']) {
      await field.fill(word);
      await expect(found).toHaveText('1 of 1');
      expect(await seen(), word).toEqual([]);
    }

    const at = page.url();
    const contents = reader.locator('[data-report-contents]');
    await contents.locator('summary').click();
    await expect(contents).toHaveAttribute('open');
    await page.evaluate(() => (document.activeElement as HTMLElement).blur());
    await page.keyboard.press('Escape');
    await expect(contents).not.toHaveAttribute('open');
    await expect(field).toHaveValue('codeneedle');
    await field.press('Escape');
    await expect(field).toHaveValue('');
    await expect(field).toBeFocused();
    // nothing left to close: the document stays open all the same
    await field.press('Escape');
    await expect(reader.locator('[data-report-text]')).toBeVisible();
    expect(page.url()).toBe(at);
  } finally {
    removeFile(file);
  }
});

test('Reports: a middle click on a reference opens a new tab at its route; this page stays', async ({ page, context }) => {
  write();
  await pair(page, `/#view=reports&report=lib.nvim/${SPIKE}`);
  const reader = page.locator('[data-report-reader]');
  await expect(reader.locator('[data-report-text]')).toContainText('The task');
  const opened = context.waitForEvent('page');
  await reader.locator('a[data-ref-kind="report"]').last().click({ button: 'middle' });
  const tab = await opened;
  await tab.waitForLoadState();
  await expect(tab).toHaveURL(new RegExp(`#view=references&report=lib\\.nvim(/|%2F)ref(/|%2F)${STATUS}$`));
  await expect(tab.locator('[data-report-text]')).toContainText('Stand 2026-11-20');
  await expect(page).toHaveURL(new RegExp(`report=lib\\.nvim(/|%2F)${SPIKE}`));
  await tab.close();
});

function writeRules(): void {
  mkdirSync(reports(), { recursive: true });
  writeFileSync(join(reports(), `${RULES}.md`), '# E2e rep rules\n\nKept by `RPT-01`; a typo RPT-02 stays text.\n');
  mkdirSync(join(rule(), '..'), { recursive: true });
  writeFileSync(rule(), '---\nid: RPT-01\nseverity: critical\n---\n\n#### `RPT-01` - E2e rep rule title\n\nThe text of the e2e rule.\n');
}

test('Reports: a rule the report names opens in its float (the engine reads it), Escape closes it, a middle click opens a new tab with it', async ({ page, context }) => {
  writeRules();
  const problems = await pair(page, `/#view=reports&report=lib.nvim/${RULES}`);
  const reader = page.locator('[data-report-reader]');
  await expect(reader.locator('[data-report-text]')).toContainText('Kept by');
  // the engine's table: the rule is a link, the typo is not
  await expect(reader.locator('a[data-ref-kind="rule"]')).toHaveText(['RPT-01']);
  await expect(reader).toContainText('RPT-02');
  await reader.locator('a[data-ref-kind="rule"]').click();
  const float = page.getByRole('dialog', { name: /RPT-01/ });
  await expect(float).toBeVisible();
  await expect(float).toContainText('E2e rep rule title');
  await expect(float.locator('[data-rule-ruleset]')).toHaveText('e2e');
  await expect(float.locator('[data-rule-text]')).toContainText('The text of the e2e rule.');
  await expect(page).toHaveURL(/&rule=RPT-01/);
  await expectAccessible(page, 'the float of a rule');
  await page.keyboard.press('Escape');
  await expect(float).toBeHidden();
  await expect(page).not.toHaveURL(/rule=/);

  // a middle click: a new tab with the float open, this page as it was
  const opened = context.waitForEvent('page');
  await reader.locator('a[data-ref-kind="rule"]').click({ button: 'middle' });
  const tab = await opened;
  await tab.waitForLoadState();
  await expect(tab).toHaveURL(/&rule=RPT-01$/);
  await expect(tab.getByRole('dialog', { name: /RPT-01/ })).toContainText('The text of the e2e rule.');
  await expect(float).toBeHidden();
  await tab.close();
  expect(problems).toEqual([]);
});

const COMMITS = '2026-11-19_e2e-rep-commits';
/** The vault's list of repositories on GitHub (tasks.nvim 326177f): lib.nvim is there, other-e2e-rep.nvim is not. */
const commitLinks = (): string => join(state().vault, 'commit-links.json');

test('Reports: a commit of a repository on GitHub opens its page there in a new tab; one of another repository stays text', async ({ page, context }) => {
  mkdirSync(reports(), { recursive: true });
  writeFileSync(commitLinks(), '{ "version": 1, "github": { "octo-e2e": ["lib.nvim"] } }\n');
  writeFileSync(
    join(reports(), `${COMMITS}.md`),
    '# E2e rep commits\n\nLanded in lib.nvim@1a2b3c4, not yet in other-e2e-rep.nvim@5e6f7a8.\n',
  );
  try {
    const url = 'https://github.com/octo-e2e/lib.nvim/commit/1a2b3c4';
    // the page of GitHub is never asked: the new tab gets an answer of the test
    await context.route('https://github.com/**', (route) => route.fulfill({ contentType: 'text/plain', body: 'the commit page' }));
    const problems = await pair(page, `/#view=reports&report=lib.nvim/${COMMITS}`);
    const reader = page.locator('[data-report-reader]');
    await expect(reader.locator('[data-report-text]')).toContainText('Landed in');
    const commit = reader.locator('a[data-ref-kind="commit"]');
    await expect(commit).toHaveText(['lib.nvim@1a2b3c4']);
    await expect(commit).toHaveAttribute('href', url);
    await expect(commit).toHaveAttribute('target', '_blank');
    await expect(commit).toHaveAttribute('rel', /noopener/);
    await expect(reader).toContainText('other-e2e-rep.nvim@5e6f7a8');
    await expectAccessible(page, 'a report with a commit link');

    const before = page.url();
    const opened = context.waitForEvent('page');
    await commit.click();
    const tab = await opened;
    await tab.waitForLoadState();
    expect(tab.url()).toBe(url);
    await tab.close();
    expect(page.url(), 'this page stays where it was').toBe(before);
    expect(problems).toEqual([]);
  } finally {
    removeFile(join(reports(), `${COMMITS}.md`));
    removeFile(commitLinks());
  }
});

const FILED = '2026-11-19_e2e-rep-files';
const filesDir = (): string => join(reports(), `${FILED}-daten`);

test('Reports: the files of a report in the file view: a table, coloured JSON, a picture, an HTML file only in a new tab that runs nothing; Back to the text', async ({
  page,
  context,
}) => {
  mkdirSync(filesDir(), { recursive: true });
  writeFileSync(join(reports(), `${FILED}.md`), `# E2e rep files\n\nThe [data](${FILED}-daten/a.csv).\n\n\`\`\`json\n{"k": true}\n\`\`\`\n`);
  writeFileSync(join(filesDir(), 'a.csv'), 'step,ms\nread,12\n');
  writeFileSync(join(filesDir(), 'm.json'), '{ "step": "read", "ms": 12 }\n');
  writeFileSync(
    join(filesDir(), 'p.svg'),
    '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20"/></svg>\n',
  );
  writeFileSync(join(filesDir(), 'page.html'), '<!doctype html><title>e2e rep page</title><p>A page.</p><script>document.title = "ran"</script>\n');
  try {
    const problems = await pair(page, `/#view=reports&report=lib.nvim/${FILED}`);
    const reader = page.locator('[data-report-reader]');
    await expect(reader.locator('[data-report-text]')).toContainText('E2e rep files');
    // a code block of the text is coloured by its language
    await expect(reader.locator('[data-report-text] pre .tok-literal')).toHaveText('true');

    // the link of the text opens the CSV as a table, the switch shows its raw text
    await reader.locator('a[data-ref-kind="file"]').click();
    const base = `lib.nvim/ROADMAP/reports/${FILED}-daten`;
    const view = page.locator(`[data-report-file="${base}/a.csv"]`);
    await expect(view.locator('th')).toHaveText(['step', 'ms']);
    await expect.poll(() => decodeURIComponent(page.url())).toContain(`&file=${base}/a.csv`);
    await view.getByRole('button', { name: 'Raw text' }).click();
    await expect(view.locator('pre code')).toHaveText('step,ms\nread,12');
    await expectAccessible(page, 'a CSV of a report as its raw text');

    // the list of files: the JSON coloured, the picture drawn from a blob: of the page
    await reader.locator(`[data-report-file-open="${base}/m.json"]`).click();
    await expect(page.locator(`[data-report-file="${base}/m.json"] .tok-key`).first()).toHaveText('"step"');
    await expectAccessible(page, 'a JSON of a report, coloured');
    await reader.locator(`[data-report-file-open="${base}/p.svg"]`).click();
    // a file named .svg is only a background in the file view of the kit (no `<img>` to open on its own)
    const img = page.locator(`[data-report-file="${base}/p.svg"] .file-image`);
    await expect(img).toHaveCSS('background-image', /^url\("blob:/);
    await expect(page.locator(`[data-report-file="${base}/p.svg"] img`)).toHaveCount(0);
    await expect.poll(() => img.evaluate((e) => Math.round(e.getBoundingClientRect().width))).toBe(40);
    // and the SVG is drawn into a PNG besides: its address, opened on its own all the same, is no SVG document
    const shown = context.waitForEvent('page');
    await img.evaluate((e) => window.open(/url\("(.*)"\)/.exec(getComputedStyle(e).backgroundImage)?.[1] ?? '', '_blank'));
    const picture = await shown;
    await picture.waitForLoadState();
    expect(await picture.evaluate(() => document.contentType)).toBe('image/png');
    await picture.close();

    // the HTML file: only a link; the tab it opens draws the page and runs none of its script
    await reader.locator(`[data-report-file-open="${base}/page.html"]`).click();
    const link = page.locator(`[data-report-file="${base}/page.html"] a[target="_blank"]`);
    await expect(link).toHaveAttribute('href', /^blob:/);
    await expect(link).toHaveAttribute('rel', /noopener/);
    await expect(page.locator('[data-report-file] iframe')).toHaveCount(0);
    const opened = context.waitForEvent('page');
    await link.click();
    const tab = await opened;
    await tab.waitForLoadState();
    // The page's own CSP reaches the blob in Chrome already; the first line of the file is the wall that holds
    // without it (a browser that does not pass the policy on): it stands in the tab, first in its head.
    expect(
      await tab.evaluate(() => {
        const first = document.head.firstElementChild;
        return first?.getAttribute('http-equiv') === 'Content-Security-Policy' ? first.getAttribute('content') : null;
      }),
    ).toBe("default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'");
    await expect(tab.locator('p')).toHaveText('A page.');
    expect(await tab.title(), 'its script did not run').toBe('e2e rep page');
    await tab.close();

    // back to the text; the route forgets the file
    await page.locator('[data-report-file-close]').click();
    await expect(reader.locator('[data-report-text]')).toContainText('E2e rep files');
    await expect(page).not.toHaveURL(/&file=/);
    expect(problems).toEqual([]);
  } finally {
    for (const name of ['a.csv', 'm.json', 'p.svg', 'page.html']) removeFile(join(filesDir(), name));
    removeFile(join(reports(), `${FILED}.md`));
  }
});

test('Reports: the hub hands on only a file the report names; another file of the vault is no_file', async ({ page }) => {
  mkdirSync(filesDir(), { recursive: true });
  writeFileSync(join(reports(), `${FILED}.md`), '# E2e rep files\n\nNo link.\n');
  writeFileSync(join(filesDir(), 'a.csv'), 'x\n');
  try {
    await pair(page, '/#view=reports');
    const ask = (file: string) =>
      page.evaluate(
        async ([token, report, path]) => {
          const r = await fetch(`/api/tasks/report_file?id=${report}&file=${path}`, { headers: { Authorization: `Bearer ${token}` } });
          return { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy') };
        },
        [state().token, `lib.nvim/${FILED}`, file] as const,
      );
    const beside = await ask(`lib.nvim/ROADMAP/reports/${FILED}-daten/a.csv`);
    expect(beside.status).toBe(200);
    expect(beside.csp).toContain('sandbox');
    for (const other of ['lib.nvim/ROADMAP/tasks/alpha.md', `lib.nvim/ROADMAP/reports/${FILED}.md`, '../secret.txt']) {
      expect((await ask(other)).status, other).not.toBe(200);
    }
  } finally {
    removeFile(join(filesDir(), 'a.csv'));
    removeFile(join(reports(), `${FILED}.md`));
  }
});

test('Options: the engine variables name RULES_VAULT as set on the machine of the hub, without its value; axe', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Engine variables ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Engine variables' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-engine-var]')).toHaveCount(1);
  await expect(dialog.locator('[data-engine-var="RULES_VAULT"] [data-engine-var-state]')).toHaveAttribute('data-engine-var-state', 'set');
  // never a value: the folder of the run is not on the page
  await expect(dialog).not.toContainText('rules-vault');
  await expectAccessible(page, 'the dialog of the engine variables');
  // a name that is not one is said at the field (saving would start the engine of the shared test hub anew: hub-testkit)
  await dialog.locator('[data-engine-vars-new]').fill('A=B');
  await dialog.locator('[data-engine-vars-add]').click();
  await expect(dialog.locator('[data-engine-vars-problem]')).toBeVisible();
  await dialog.locator('[data-engine-vars-cancel]').click();
  await expect(dialog).toBeHidden();
  expect(problems).toEqual([]);
});

test('Options: the mail account of the hub opens with its fields and a password field that is empty; axe', async ({ page }) => {
  const problems = await pair(page, '/#view=list');
  await page.getByRole('menuitem', { name: 'Options', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Mail account ...' }).click();
  const dialog = page.getByRole('dialog', { name: 'Mail account' });
  await expect(dialog).toBeVisible();
  // The shared test hub has no account (another test needs a hub that cannot send): nothing is saved here.
  await expect(dialog.locator('[data-mail-account-state]')).toHaveAttribute('data-mail-account-state', 'not-ready');
  await expect(dialog.locator('[data-mail-field="password"]')).toHaveValue('');
  await expect(dialog.locator('[data-mail-field="password"]')).toHaveAttribute('type', 'password');
  await expect(dialog.getByRole('radio', { name: /STARTTLS/ })).toBeChecked();
  await expect(dialog.locator('[data-mail-field="port"]')).toHaveValue('587');
  await dialog.getByRole('radio', { name: /TLS from the start/ }).check();
  await expect(dialog.locator('[data-mail-field="port"]')).toHaveValue('465');
  await expectAccessible(page, 'the dialog of the mail account');
  // A field that is not one is said before anything goes to the hub.
  await dialog.locator('[data-mail-field="host"]').fill('smtp.example.org:25');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.locator('[data-mail-account-problem]')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(problems).toEqual([]);
});

test('Reports: under a document stand the reports and the open tasks that name it', async ({ page }) => {
  write();
  const slug = 'e2e-rep-names';
  const task = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${slug}.md`);
  writeFileSync(
    task,
    ['---', 'title: E2e rep names', 'status: open', 'created: 2026-11-20', 'updated: 2026-11-20', '---', '', `See \`lib.nvim/${OLDER}\`.`, ''].join('\n'),
  );
  try {
    const problems = await pair(page, `/#view=reports&report=lib.nvim/${OLDER}`);
    const reader = page.locator('[data-report-reader]');
    const named = reader.locator('[data-report-named-by]');
    await expect(named.locator('a[data-named-by]')).toHaveText(['E2e rep spike', 'E2e rep names']);
    await expectAccessible(page, 'what names a report');
    // a document opens in the reader; a task, as a task named in the text, in its float over the list
    await named.locator(`a[data-named-by="lib.nvim/${SPIKE}"]`).click();
    await expect(reader.locator('[data-report-text]')).toContainText('The task');
    await reader.locator('[data-report-back]').click();
    await named.locator(`a[data-named-by="lib.nvim/${slug}"]`).click();
    await expect(page.getByRole('dialog', { name: 'Task' }).getByRole('textbox').first()).toHaveValue('E2e rep names');
    expect(problems).toEqual([]);
  } finally {
    removeFile(task);
  }
});

test('Reference works: the search finds words of the text, and a tag narrows the list', async ({ page }) => {
  write();
  writeFileSync(
    join(references(), `${STATUS}.md`),
    '---\ntags: [e2e-rep-tag]\n---\n# E2e rep status\n\nStand 2026-11-20\n\nThe quokkaword stands only in this text, next to a Löffel-quokka&co.\n',
  );
  const problems = await pair(page, '/#view=references');
  const row = page.locator(`[data-report="lib.nvim/ref/${STATUS}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator('[data-report-tags]')).toHaveText('#e2e-rep-tag');
  const search = page.locator('[data-reports-search]');
  // two words in another order, an umlaut and a sign the address must encode: only the engine finds them in the text
  await search.fill('Löffel-quokka&co quokkaword');
  await expect(row).toBeVisible();
  await expect(page.locator('[data-report]')).toHaveCount(1);
  await search.fill('quokkaword');
  await expect(row).toBeVisible();
  await expect(page.locator('[data-report]')).toHaveCount(1);
  await search.fill('quokkaword nowhere-e2e-rep');
  await expect(page.locator('[data-reports-empty]')).toBeVisible();
  await search.fill('');
  await page.locator('[data-reports-tag]').selectOption('e2e-rep-tag');
  await expect(page.locator('[data-report]')).toHaveCount(1);
  await expectAccessible(page, 'reference works filtered by a tag');
  expect(problems).toEqual([]);
});
