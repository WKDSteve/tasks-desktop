// @vitest-environment jsdom
// The notice that the vault lies behind its server, over a hub from memory: read when the stream opens and when it says
// that there is a new look; quiet in the web variant.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../lib/api';
import { make } from '../lib/appDouble';
import type { VaultSync } from '../lib/vaultSync';
import VaultSyncNotice from './VaultSyncNotice.svelte';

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
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(VaultSyncNotice, { target, props: { app: m.app } });
  await settle();
  return m;
}

const box = (): HTMLElement => document.querySelector<HTMLElement>('.vault-sync')!;
const region = (): HTMLElement => document.querySelector<HTMLElement>('[role="status"]')!;

afterEach(async () => {
  made?.app.stop();
  if (mounted) await unmount(mounted);
  mounted = undefined;
  made = undefined;
  document.body.innerHTML = '';
});

describe('the notice of a vault behind its server', () => {
  it('is quiet while the vault is current, and appears, changes and goes with the looks of the hub', async () => {
    const m = await page({ ...BEHIND, behind: 0, held: null });
    await vi.waitFor(() => expect(m.hub.vaultSyncAsked).toBe(1));
    expect(region().textContent?.trim()).toBe('');
    expect(box().classList.contains('shown')).toBe(false);

    m.hub.vaultSyncDoc = BEHIND;
    say('vault_sync');
    await vi.waitFor(() => expect(region().querySelectorAll('p')).toHaveLength(2));
    expect(region().textContent).toContain('3');
    expect(region().textContent).toContain('2');
    // The time changes with every look: outside of the region, or a screen reader would hear it every few minutes.
    const time = box().querySelector('p.muted')!;
    expect(time.textContent).toMatch(/\d{1,2}[:.]\d{2}/);
    expect(region().contains(time)).toBe(false);

    m.hub.vaultSyncDoc = { ...BEHIND, behind: 0, held: null };
    say('vault_sync');
    await vi.waitFor(() => expect(region().textContent?.trim()).toBe(''));
    expect(box().querySelector('p')).toBeNull();
  });

  it('says that nothing is known when the server never answered', async () => {
    await page({ state: 'unknown', behind: 0, held: null, reason: 'unreachable', lookedAt: null });
    await vi.waitFor(() => expect(region().querySelectorAll('p')).toHaveLength(1));
    expect(box().querySelector('p.muted')!.textContent).not.toMatch(/\d/);
  });

  it('is not there for a hub that knows no such answer, and none is asked in the web variant', async () => {
    const m = await page(BEHIND);
    await vi.waitFor(() => expect(region().querySelectorAll('p')).toHaveLength(2));
    m.hub.vaultSync = async () => {
      throw new ApiError(404, 'not_found', 'x');
    };
    say('vault_sync');
    await vi.waitFor(() => expect(region().textContent?.trim()).toBe(''));
    m.app.stop();
    await unmount(mounted!);
    mounted = undefined;
    document.body.innerHTML = '';

    const web = await page(BEHIND, { mode: 'web' });
    await web.app.vaultSyncState.read();
    await settle();
    expect(web.hub.vaultSyncAsked).toBe(0);
    expect(region().textContent?.trim()).toBe('');
  });
});
