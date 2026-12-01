// @vitest-environment jsdom
// The section "Betrifft" of the detail: the places in code a task names (`code:`), as the hub resolves them. Per repo a
// chip with its link to GitHub, the places below it with "In docmap" only where the hub can open the page, the mark
// "outdated" where the map no longer names the place, the file on GitHub; a click names the task and the place. A task
// without places never asks; the field `code` writes the list like the links.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import Detail from './Detail.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

const PLACES: Made['hub']['codeDocs'] extends Map<string, infer P> ? P : never = [
  {
    place: 'lua/a.lua#M.f',
    repo: 'lib.nvim',
    path: 'lua/a.lua',
    name: 'M.f',
    docmap: 'found',
    github: 'https://github.com/o/lib.nvim',
    github_file: 'https://github.com/o/lib.nvim/blob/HEAD/lua/a.lua',
    open: true,
  },
  {
    place: 'lua/old.lua',
    repo: 'lib.nvim',
    path: 'lua/old.lua',
    docmap: 'stale',
    github: 'https://github.com/o/lib.nvim',
    github_file: 'https://github.com/o/lib.nvim/blob/HEAD/lua/old.lua',
    open: false,
  },
  { place: 'appkit:x.rs', repo: 'appkit', path: 'x.rs', docmap: 'no_map', open: false },
  {
    place: 'evil:x',
    repo: 'evil',
    path: 'x',
    docmap: 'no_map',
    github: 'javascript:alert(1)',
    github_file: 'https://evil.example/x',
  },
];

async function show(opts: { code?: string[]; places?: typeof PLACES; web?: boolean }) {
  const m = make({ token: 't', ...(opts.web ? { mode: 'web' as const } : {}) });
  made = m;
  // the engine reads and resolves the field `code` (capability `code_places`)
  m.hub.capabilities = [...(m.hub.capabilities ?? []), 'code_places'];
  m.hub.doc = snapshot([task('pub/a', { title: 'A task', etag: 'e1', ...(opts.code ? { code: opts.code } : {}) })]);
  if (opts.places) m.hub.codeDocs.set('pub/a', opts.places);
  await m.app.start(null);
  m.app.select('pub/a');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(Detail, { target: root, props: { app: m.app } });
  await settle();
  // The section lives in a chunk that is loaded on demand: wait for it (a task without a place never loads it).
  if ((opts.code ?? []).length > 0) await vi.waitFor(() => expect(m.hub.codeAsked.length).toBeGreaterThan(0));
  await settle();
  return { m, root };
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the section "Betrifft" of the detail', () => {
  it('groups the places by repo, with GitHub, "In docmap" where it opens and the mark "outdated"', async () => {
    const { root } = await show({ code: PLACES.map((p) => p.place), places: PLACES });
    const section = root.querySelector<HTMLElement>('[data-code-places]')!;
    expect([...section.querySelectorAll<HTMLElement>('[data-code-repo]')].map((r) => r.dataset.codeRepo)).toEqual([
      'lib.nvim',
      'appkit',
      'evil',
    ]);
    const lib = section.querySelector<HTMLElement>('[data-code-repo="lib.nvim"]')!;
    expect(lib.getAttribute('role')).toBe('group');
    expect(lib.querySelector<HTMLAnchorElement>('[data-code-github]')?.href).toBe('https://github.com/o/lib.nvim');
    expect(lib.querySelector<HTMLAnchorElement>('[data-code-github]')?.target).toBe('_blank');
    const first = lib.querySelector<HTMLElement>('[data-code-place="lua/a.lua#M.f"]')!;
    expect(first.querySelector('code')?.textContent).toBe('lua/a.lua#M.f');
    expect(first.querySelector('[data-code-open]')).not.toBeNull();
    expect(first.querySelector('[data-code-stale]')).toBeNull();
    expect(first.querySelector<HTMLAnchorElement>('[data-code-file]')?.href).toBe('https://github.com/o/lib.nvim/blob/HEAD/lua/a.lua');
    const old = lib.querySelector<HTMLElement>('[data-code-place="lua/old.lua"]')!;
    expect(old.querySelector('[data-code-stale]')?.getAttribute('tabindex')).toBe('0');
    expect(old.querySelector('[data-code-open]')).toBeNull();
    // a repo without an address has no GitHub link; an address that is not GitHub's is never drawn
    expect(section.querySelector('[data-code-repo="appkit"] [data-code-github]')).toBeNull();
    expect(section.querySelector('[data-code-repo="evil"] a')).toBeNull();
  });

  it('a click on "In docmap" names the task and the place, never a path', async () => {
    const { m, root } = await show({ code: [PLACES[0]!.place], places: [PLACES[0]!] });
    root.querySelector<HTMLButtonElement>('[data-code-open]')!.click();
    await settle();
    expect(m.hub.codeOpened).toEqual(['pub/a lua/a.lua#M.f']);
  });

  it('a write of another field neither asks again nor empties the section', async () => {
    const { m, root } = await show({ code: [PLACES[0]!.place], places: [PLACES[0]!] });
    expect(m.hub.codeAsked).toEqual(['pub/a']);
    const section = root.querySelector('[data-code-places]');
    await m.app.editField('pub/a', 'title', 'Another title');
    await settle();
    expect(m.hub.codeAsked, 'one read: the section is not drawn again with every write').toEqual(['pub/a']);
    expect(root.querySelector('[data-code-places]')).toBe(section);
  });

  it('draws a place the list names twice (a file edited by hand) twice', async () => {
    const twice = [PLACES[0]!, PLACES[0]!];
    const { root } = await show({ code: [PLACES[0]!.place, PLACES[0]!.place], places: twice });
    expect(root.querySelectorAll('[data-code-place="lua/a.lua#M.f"]')).toHaveLength(2);
  });

  it('a task without places neither asks nor shows the section', async () => {
    const { m, root } = await show({});
    expect(m.hub.codeAsked).toEqual([]);
    expect(root.querySelector('[data-code-places]')).toBeNull();
  });

  it('says when the places could not be read', async () => {
    const { root } = await show({ code: ['lua/a.lua'] });
    expect(root.querySelector('[data-code-failed]')).not.toBeNull();
  });

  it('the field writes the list of places like the links', async () => {
    const { m, root } = await show({});
    const field = root.querySelector<HTMLInputElement>('input[data-field="code"]')!;
    expect(field).not.toBeNull();
    field.value = 'lua/a.lua#M.f, appkit:x.rs';
    field.dispatchEvent(new Event('change', { bubbles: true }));
    await settle();
    const sets = m.hub.sent.flatMap((r) => r.ops.map((op) => (op.op === 'set' ? `${op.id} ${JSON.stringify(op.patch)}` : op.op)));
    expect(sets).toContain('pub/a {"code":["lua/a.lua#M.f","appkit:x.rs"]}');
  });
});
