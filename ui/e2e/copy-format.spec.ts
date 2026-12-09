import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { expectAccessible } from './a11y';
import { expect, test } from './fixtures';
import { STATE } from './global';
import { removeFile } from './hub';
import { openExportMenu } from './menu';

// The format of a copy against the real hub and engine: a task's text, a document of the tab Documents and the export
// of a view go to the clipboard as rich text (HTML beside the Markdown, one ClipboardItem), with the links written out
// (`text (address)`, fenced code untouched) or as they are. The choice beside the button is one for every copy of a
// text and stays in the browser. What goes to the clipboard is recorded on the way (`write` and `writeText`); the
// conversion itself is the kit's (appkit-ui/copy, its own tests).

test.use({ locale: 'en-US' });

const state = (): { token: string; vault: string } => JSON.parse(readFileSync(STATE, 'utf8')) as { token: string; vault: string };

const SLUG = 'copyfmt-e2e-c001';
const REPORT = '2026-12-09_copyfmt-e2e-c001';
const BODY = [
  'See [the guide](https://example.com/guide.htm), [https://example.com/same](https://example.com/same) and <https://example.com/auto>.',
  '',
  '- one',
  '- two',
  '',
  '```md',
  '[keep](https://example.com/code)',
  '```',
].join('\n');

interface Copy {
  text: string;
  html: string | null;
}

/** Record every copy of the page: rich text (`write` with a ClipboardItem) and plain text (`writeText`). */
async function recordCopies(page: Page): Promise<() => Promise<Copy[]>> {
  await page.addInitScript(() => {
    const w = window as unknown as { __copies: { text: string; html: string | null }[] };
    w.__copies = [];
    const clip = navigator.clipboard;
    const writeText = clip.writeText.bind(clip);
    const write = clip.write.bind(clip);
    clip.writeText = async (text: string) => {
      w.__copies.push({ text, html: null });
      return writeText(text);
    };
    clip.write = async (items: ClipboardItems) => {
      for (const item of items) {
        const part = async (type: string) => (item.types.includes(type) ? (await item.getType(type)).text() : null);
        w.__copies.push({ text: (await part('text/plain')) ?? '', html: await part('text/html') });
      }
      return write(items);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __copies: { text: string; html: string | null }[] }).__copies);
}

async function open(page: Page, path: string): Promise<void> {
  await page.addInitScript((token) => sessionStorage.setItem('tasks-desktop.session', token), state().token);
  await page.goto(path);
  await expect(page.getByRole('menubar')).toBeVisible();
}

test("a task's text copies as rich text, with the links written out, or as it is; the choice stays", async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const file = join(state().vault, 'lib.nvim', 'ROADMAP', 'tasks', `${SLUG}.md`);
  writeFileSync(file, `---\ntitle: Copyfmt e2e c001\nstatus: open\ncreated: 2026-12-09\nupdated: 2026-12-09\n---\n\n${BODY}\n`);
  try {
    const copies = await recordCopies(page);
    // The hub reads the new file a moment after it is written: the list shows it first.
    await open(page, '/#view=list');
    await expect(page.locator('button.row', { hasText: 'Copyfmt e2e c001' })).toHaveCount(1, { timeout: 15_000 });
    // The page reads `#task=` when it loads: a change of the fragment alone opens nothing.
    await page.goto('about:blank');
    await page.goto(`/#task=lib.nvim/${SLUG}`);
    const group = page.locator('[data-copy-as="body"]');
    const choice = group.getByRole('combobox', { name: 'Copy as', exact: true });
    // Rich text first, the default.
    await expect(choice).toHaveValue('html');
    await expect(choice.locator('option')).toHaveText(['Rich text', 'Links written out', 'Normal']);
    await group.getByRole('button', { name: 'Copy text' }).click();
    await expect(page.getByText('Copied as rich text.')).toBeVisible();
    let got = await copies();
    expect(got).toHaveLength(1);
    // The Markdown as the text beside it, as the file holds it (without the blank lines around it).
    expect(got[0]!.text).toBe(BODY);
    // Chrome writes a link of the HTML as it reads it (`https://host` would become `https://host/`): no exact address.
    expect(got[0]!.html).toMatch(/<a href="https:\/\/example\.com\/guide\.htm">the guide<\/a>/);
    expect(got[0]!.html).toMatch(/<li>one<\/li>\s*<li>two<\/li>/);
    expect(got[0]!.html).toContain('[keep](https://example.com/code)');
    await expectAccessible(page, 'the detail with the copy of its text');

    // Links written out: the code block stays as it is.
    await choice.selectOption('plain');
    await group.getByRole('button', { name: 'Copy text' }).click();
    await expect(page.getByText('Copied with the links written out.')).toBeVisible();
    got = await copies();
    expect(got).toHaveLength(2);
    expect(got[1]).toEqual({
      text: BODY.replace('[the guide](https://example.com/guide.htm)', 'the guide (https://example.com/guide.htm)')
        .replace('[https://example.com/same](https://example.com/same)', 'https://example.com/same')
        .replace('<https://example.com/auto>', 'https://example.com/auto'),
      html: null,
    });
    expect(got[1]!.text).toContain('[keep](https://example.com/code)');

    // The choice stays in the browser: a new load offers it again, and Normal copies as it is.
    await page.reload();
    await expect(choice).toHaveValue('plain');
    await choice.selectOption('raw');
    await group.getByRole('button', { name: 'Copy text' }).click();
    await expect(page.getByText('Copied as it is.')).toBeVisible();
    got = await copies();
    expect(got.at(-1)).toEqual({ text: BODY, html: null });
  } finally {
    removeFile(file);
  }
});

test('a document of the tab Documents copies in the format chosen, the same choice as everywhere', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const dir = join(state().vault, 'lib.nvim', 'ROADMAP', 'reports');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${REPORT}.md`);
  writeFileSync(file, `# Copyfmt e2e report\n\n${BODY}\n`);
  try {
    const copies = await recordCopies(page);
    await page.addInitScript(() => localStorage.setItem('tasks-desktop.copy-format', 'plain'));
    await open(page, `/#view=reports&report=lib.nvim/${REPORT}`);
    const group = page.locator('[data-copy-as="report"]');
    await expect(group.getByRole('combobox', { name: 'Copy as', exact: true })).toHaveValue('plain');
    await group.getByRole('button', { name: 'Copy text' }).click();
    await expect(page.getByText('Copied with the links written out.')).toBeVisible();
    const got = await copies();
    expect(got).toHaveLength(1);
    expect(got[0]!.html).toBeNull();
    expect(got[0]!.text).toContain('# Copyfmt e2e report');
    expect(got[0]!.text).toContain('the guide (https://example.com/guide.htm)');
    await group.getByRole('combobox', { name: 'Copy as', exact: true }).selectOption('html');
    await group.getByRole('button', { name: 'Copy text' }).click();
    await expect(page.getByText('Copied as rich text.')).toBeVisible();
    expect((await copies())[1]!.html).toMatch(/<h1>Copyfmt e2e report<\/h1>/);
    await expectAccessible(page, 'the reader with the copy of its text');
  } finally {
    removeFile(file);
  }
});

test('the export of a view copies its Markdown as rich text or with the links written out', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const copies = await recordCopies(page);
  await open(page, '/#view=list');
  await openExportMenu(page);
  await page.getByRole('menuitem', { name: 'Copy tasks as rich text', exact: true }).click();
  await expect(page.getByText(/^\d+ tasks copied\.$/)).toBeVisible();
  let got = await copies();
  expect(got).toHaveLength(1);
  expect(got[0]!.html).toMatch(/<ul>.*<li>/s);
  expect(got[0]!.text).toMatch(/^- \[[ x]\] `/m);
  await openExportMenu(page);
  await page.getByRole('menuitem', { name: 'Copy tasks as Markdown with links written out', exact: true }).click();
  await expect.poll(async () => (await copies()).length).toBe(2);
  got = await copies();
  expect(got[1]!.html).toBeNull();
  expect(got[1]!.text).toMatch(/^- \[[ x]\] `/m);
});
