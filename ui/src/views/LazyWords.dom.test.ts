// @vitest-environment jsdom
// A view of `Lazy` is drawn only once the words of the views are there too (i18n.ts `loadViewWords`): its chunk alone
// would show keys. The setup of the tests has all words at once, so this case takes a fresh copy of `Lazy` and of
// i18n.ts, with the chunk of the words of the views held back until the case lets it come. Svelte comes fresh with
// them: a component of a fresh copy is mounted by the runtime of that copy.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';

type Svelte = typeof import('svelte');
let svelte: Svelte | undefined;
let mounted: ReturnType<Svelte['mount']> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(() => {
  if (mounted && svelte) void svelte.unmount(mounted);
  svelte = undefined;
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
  vi.doUnmock('../lib/i18n-views-en');
  vi.doUnmock('../lib/i18n-views-de');
  vi.resetModules();
});

async function settle(s: Svelte): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await s.tick();
    await Promise.resolve();
  }
  s.flushSync();
}

describe('Lazy and the words of the views', () => {
  it('draws the view once its chunk and the words of the views are both there, and asks for the words once', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked = 0;
    vi.resetModules();
    // both languages held: the double's page may start in either
    for (const lang of ['en', 'de'] as const) {
      vi.doMock(`../lib/i18n-views-${lang}`, async (original) => {
        asked += 1;
        await held;
        return await original();
      });
    }
    const i18n = await import('../lib/i18n');
    const s = (svelte = await import('svelte'));
    const { default: FreshLazy } = await import('./Lazy.svelte');
    const { default: LazyProbe } = await import('../lib/fixtures/LazyProbe.svelte');
    made = make({ token: 't' });
    const lang = made.app.lang;
    expect(i18n.viewWordsLoaded(lang)).toBe(false);
    const target = document.createElement('div');
    document.body.append(target);
    mounted = s.mount(FreshLazy as never, {
      target,
      props: { app: made.app, load: () => Promise.resolve({ default: LazyProbe }), extra: { open: true, onclose: () => undefined } },
    });
    s.flushSync();
    await settle(s);
    // the chunk of the view is there, the words are asked for (an import takes its time) and held: nothing drawn yet
    await vi.waitFor(() => expect(asked).toBe(1));
    await settle(s);
    expect(target.querySelector('[data-testid="probe"]')).toBeNull();
    release();
    await vi.waitFor(() => expect(target.querySelector('[data-testid="probe"]')).not.toBeNull());
    expect(i18n.viewWordsLoaded(lang)).toBe(true);
    expect(asked).toBe(1);
  });

  it('draws a part with words={false} at once, without asking for the words of the views', async () => {
    let asked = 0;
    vi.resetModules();
    for (const lang of ['en', 'de'] as const) {
      vi.doMock(`../lib/i18n-views-${lang}`, async () => {
        asked += 1;
        // never comes: a part that waited for it would never be drawn
        return await new Promise<never>(() => undefined);
      });
    }
    const i18n = await import('../lib/i18n');
    const s = (svelte = await import('svelte'));
    const { default: FreshLazy } = await import('./Lazy.svelte');
    const { default: LazyProbe } = await import('../lib/fixtures/LazyProbe.svelte');
    made = make({ token: 't' });
    const target = document.createElement('div');
    document.body.append(target);
    mounted = s.mount(FreshLazy as never, {
      target,
      props: {
        app: made.app,
        load: () => Promise.resolve({ default: LazyProbe }),
        words: false,
        extra: { open: true, onclose: () => undefined },
      },
    });
    s.flushSync();
    await vi.waitFor(() => expect(target.querySelector('[data-testid="probe"]')).not.toBeNull());
    expect(asked).toBe(0);
    expect(i18n.viewWordsLoaded(made.app.lang)).toBe(false);
  });
});
