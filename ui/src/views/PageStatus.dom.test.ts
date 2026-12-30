// @vitest-environment jsdom
// The status bar over a hub from memory: which states have a field, what is told aloud and what only stands there.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make } from '../lib/appDouble';
import type { VaultSync } from '../lib/vaultSync';
import { Work } from '../lib/work.svelte';
import PageStatus from './PageStatus.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;
let say: (event: string) => void = () => undefined;

const BEHIND: VaultSync = { state: 'known', behind: 3, held: { reason: 'changed', count: 2 }, reason: null, lookedAt: Date.UTC(2026, 11, 22, 11) };

/** An event stream the test writes to. */
function stream(): typeof fetch {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      say = (event) => controller.enqueue(new TextEncoder().encode(`event: ${event}\ndata: {}\n\n`));
    },
  });
  return (async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as typeof fetch;
}

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  await tick();
  flushSync();
}

async function page(doc: VaultSync, overrides: Parameters<typeof make>[0] = {}): Promise<Made> {
  const m = make({ token: 't', fetchFn: stream(), ...overrides });
  made = m;
  m.hub.vaultSyncDoc = doc;
  await m.app.start(null);
  await m.app.setLang('en');
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(PageStatus, { target, props: { app: m.app, keys: { view: 'list', name: 'List', goes: [], ondocs: () => undefined } } });
  await settle();
  return m;
}

const field = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-status="${id}"]`);
const words = (id: string): string => field(id)?.querySelector('.kit-status-text')?.textContent ?? '';
const tone = (id: string): string => field(id)?.querySelector('.kit-status-tone')?.className ?? '';
const told = (): string => document.querySelector('[role="status"]')?.textContent?.trim() ?? '';
/** What the popover of a field says. */
async function open(id: string): Promise<string> {
  field(id)!.querySelector('button')!.click();
  await settle();
  return field(id)!.textContent ?? '';
}

afterEach(async () => {
  made?.app.stop();
  if (mounted) await unmount(mounted);
  mounted = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

describe('the status bar', () => {
  it('says which vault and that the page is live, and nothing else while all is well', async () => {
    await page({ ...BEHIND, behind: 0, held: null });
    await vi.waitFor(() => expect(words('hub')).toBe('live'));
    expect(tone('hub')).toContain('ok');
    expect(words('vault')).not.toBe('');
    expect([...document.querySelectorAll('[data-status]')].map((x) => x.getAttribute('data-status'))).toEqual(['vault', 'hub', 'help']);
    expect(told()).toBe('');
  });

  it('has a field for a vault behind its server, told once, with the reason and the time behind it', async () => {
    const m = await page({ ...BEHIND, behind: 0, held: null });
    await vi.waitFor(() => expect(m.hub.vaultSyncAsked).toBe(1));
    expect(field('sync')).toBeNull();

    m.hub.vaultSyncDoc = BEHIND;
    say('vault_sync');
    await vi.waitFor(() => expect(words('sync')).toBe('3 commits behind'));
    expect(told()).toContain('3 commits behind its server');
    expect(told()).toContain('2 files');
    // The time changes with every look: only in the popover, or a screen reader would hear it every few minutes.
    expect(told()).not.toMatch(/\d{1,2}[:.]\d{2}/);
    const text = await open('sync');
    expect(text).toContain('2 files');
    expect(text).toMatch(/\d{1,2}[:.]\d{2}/);

    m.hub.vaultSyncDoc = { ...BEHIND, behind: 1 };
    say('vault_sync');
    await vi.waitFor(() => expect(words('sync')).toBe('1 commit behind'));
    m.hub.vaultSyncDoc = { ...BEHIND, behind: 0, held: null };
    say('vault_sync');
    await vi.waitFor(() => expect(field('sync')).toBeNull());
  });

  it('says that nothing is known when the server never answered', async () => {
    await page({ state: 'unknown', behind: 0, held: null, reason: 'unreachable', lookedAt: null });
    await vi.waitFor(() => expect(words('sync')).toBe('server not checked'));
    expect(await open('sync')).toContain('has not answered since the hub was started');
  });

  it('has no such field for a hub that knows no such answer, and none is asked in the web variant', async () => {
    const m = await page(BEHIND);
    await vi.waitFor(() => expect(field('sync')).not.toBeNull());
    m.hub.vaultSync = async () => {
      throw new ApiError(404, 'not_found', 'x');
    };
    say('vault_sync');
    await vi.waitFor(() => expect(field('sync')).toBeNull());
    m.app.stop();
    await unmount(mounted!);
    mounted = undefined;
    document.body.innerHTML = '';

    const web = await page(BEHIND, { mode: 'web' });
    await web.app.vaultSyncState.read();
    await settle();
    expect(web.hub.vaultSyncAsked).toBe(0);
    expect(field('sync')).toBeNull();
  });

  it('turns the field of the hub to an error when the hub is gone, and leaves the telling to the banner', async () => {
    const m = await page(BEHIND);
    await vi.waitFor(() => expect(field('sync')).not.toBeNull());
    const before = told();
    m.app.hubState = 'gone';
    await settle();
    expect(words('hub')).toBe('hub not reachable');
    expect(tone('hub')).toContain('error');
    // What a hub that is gone said of the vault is not known any more.
    expect(field('sync')).toBeNull();
    expect(told()).toBe(before);
    m.app.hubState = 'replaced';
    await settle();
    expect(words('hub')).toBe('hub restarted');
  });

  it('counts the conflict copies of a sync service and tells them', async () => {
    const m = await page({ ...BEHIND, behind: 0, held: null });
    m.app.snapshot = { ...m.app.snapshot!, sync_conflicts: [{ file: 'a/t.sync-conflict.md', original: 'a/t.md', original_there: true }] };
    await settle();
    expect(words('copies')).toBe('1 conflict copy');
    expect(told()).toContain('Sync conflict copies in the vault: 1');
  });

  it('names what is under way in the background, last of the fields, and nothing when it is over', async () => {
    const work = new Work();
    await page({ ...BEHIND, behind: 0, held: null }, { work });
    expect(field('work')).toBeNull();
    const ends = [work.start('documents'), work.start('tasks'), work.start('time')];
    await vi.waitFor(() => expect(words('work')).toBe('loading reports, loading tasks …'));
    expect(tone('work')).toContain('busy');
    // The others stay where they are, and what is short is not told aloud.
    const near = [...document.querySelectorAll('.kit-status-line ul:first-child [data-status]')].map((e) => e.getAttribute('data-status'));
    expect(near.at(-1)).toBe('work');
    expect(told()).not.toContain('loading');
    work.told = 'documents';
    await vi.waitFor(() => expect(told()).toContain('loading reports'));
    for (const end of ends) end();
    await vi.waitFor(() => expect(field('work')).toBeNull(), { timeout: 3000 });
  });
});
