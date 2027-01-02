import { createServer, type Server } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { FakeGitHub, type Files } from './fake-github';
import { expect, test } from './load-guard';

// The vault part of the phone app (src/web/phone.ts) as it is built (`pnpm phone:build`), under the policy of the
// shell's WebView (mobile/tauri.conf.json): the engine in its worker, the copy in the browser's private storage, and a
// stand-in for api.github.com. What it decides is in web/phone.test.mjs, the page around it in tasks-mobile; here it
// counts that the built files work together under that policy and reach no other address.

const here = dirname(fileURLToPath(import.meta.url));
const DIST = resolve(here, '..', 'dist-phone');
const CONF = JSON.parse(readFileSync(resolve(here, '..', '..', 'mobile', 'tauri.conf.json'), 'utf8')) as { app: { security: { csp: Record<string, string> } } };
const CSP = Object.entries(CONF.app.security.csp).map(([name, value]) => `${name} ${value}`).join('; ');
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain' };
// made up, like everything here
const TOKEN = 'github_pat_madeUp0123456789';

let server: Server;
let origin = '';

test.beforeAll(async () => {
  if (!existsSync(join(DIST, 'vault.js'))) throw new Error(`${DIST} is not built: run "pnpm phone:build" first`);
  server = createServer((req, res) => {
    const name = (req.url ?? '/').split('?')[0]!;
    if (name === '/') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': CSP }).end('<!doctype html><title>phone</title>');
      return;
    }
    const file = resolve(DIST, name.replace(/^\/vault\//, ''));
    if (!name.startsWith('/vault/') || !file.startsWith(DIST) || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': CSP }).end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const address = server.address();
  origin = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});
test.afterAll(() => server.close());

/** The fixture vault of the hub's tests as a repository. */
function fixture(): Files {
  const root = resolve(here, '..', '..', 'e2e', 'fixture', 'vault');
  const files: Files = {};
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files[path.slice(root.length + 1).replaceAll('\\', '/')] = readFileSync(path, 'utf8');
  }
  return files;
}

interface Held {
  __vault: { look(repo: string, branch: string): Promise<{ areas: Array<{ name: string }> }>; load(repo: string, branch: string, areas: string[]): Promise<void>; pull(): Promise<unknown>; fetch: typeof fetch };
}

/** The page with the part opened, its token kept by the page (in the app: by the shell). */
async function openPart(page: Page): Promise<void> {
  await page.goto(`${origin}/`);
  await page.evaluate(async (token) => {
    const part = (await import(new URL('vault/vault.js', document.baseURI).href)) as { openPhoneVault(host: unknown): unknown };
    (window as unknown as { __vault: unknown }).__vault = part.openPhoneVault({ tokens: { load: async () => token, save: async () => {}, forget: async () => {} } });
  }, TOKEN);
}

const taskIds = (page: Page): Promise<string[]> =>
  page.evaluate(async () => {
    const doc = (await (await (window as unknown as Held).__vault.fetch('/api/tasks/snapshot')).json()) as { tasks: Array<{ id: string }> };
    return doc.tasks.map((t) => t.id);
  });

test('the built part loads a vault from GitHub and answers for it, under the policy of the app, also after a restart', async ({ page }) => {
  const files = fixture();
  const github = new FakeGitHub(TOKEN, { 'sample/vault': [files] });
  const blocked: string[] = [];
  const asked: string[] = [];
  page.on('console', (line) => {
    if (/Content Security Policy|TrustedScript/i.test(line.text())) blocked.push(line.text());
  });
  page.on('request', (request) => asked.push(new URL(request.url()).origin));
  await page.route('https://api.github.com/**', (route) => github.answer(route));
  await openPart(page);
  const areas = await page.evaluate(async () => (await (window as unknown as Held).__vault.look('sample/vault', 'main')).areas.map((a) => a.name));
  const area = 'lib.nvim';
  expect(areas.length).toBeGreaterThan(1);
  expect(areas).toContain(area);
  await page.evaluate((name) => (window as unknown as Held).__vault.load('sample/vault', 'main', [name]), area);
  const ids = await taskIds(page);
  expect(ids.length).toBeGreaterThan(0);
  expect(ids.filter((id) => !id.startsWith(`${area}/`))).toEqual([]);
  // by content: two files with the same text are one blob on GitHub
  const allowed = new Set(Object.entries(files).filter(([path]) => !path.includes('/') || path.startsWith(`${area}/`)).map(([, text]) => text));
  expect(github.fetched.filter((path) => !allowed.has(files[path]!))).toEqual([]);

  // started over: the same tasks out of the copy, and GitHub is not asked
  const before = github.asked.length;
  await openPart(page);
  expect(await taskIds(page)).toEqual(ids);
  expect(github.asked.length).toBe(before);

  github.repos['sample/vault']!.push({ ...files, [`${area}/ROADMAP/tasks/from-github.md`]: '---\ntitle: "Made on the PC"\nstatus: open\nkind: task\ncreated: 2026-12-01\nupdated: 2026-12-01\n---\n\nNew.\n' });
  await page.evaluate(() => (window as unknown as Held).__vault.pull());
  expect(await taskIds(page)).toContain(`${area}/from-github`);
  expect(github.asked.filter((line) => !/^GET |^POST \/graphql$/.test(line))).toEqual([]);
  expect(blocked).toEqual([]);
  expect([...new Set(asked)].sort()).toEqual([origin, 'https://api.github.com'].sort());
});
