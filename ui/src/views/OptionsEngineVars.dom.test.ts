// @vitest-environment jsdom
// Options, "Engine variables", in a DOM: the list of the hub with set and not set (never a value), a name that is not
// one or is there already said at the field and not taken, a new name known after saving, removing, the default, and
// saving the whole list to the hub (nothing is left to save) or keeping what was entered with the hub's refusal. The menu entry is
// there only when the hub offers a list.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import { translate } from '../lib/i18n';
import OptionsEngineVars from './OptionsEngineVars.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

async function tab(): Promise<{ m: Made; root: HTMLElement; kept: () => boolean }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.engineVarsDoc = {
    vars: [
      { name: 'RULES_VAULT', set: true },
      { name: 'GONE_HERE', set: false },
    ],
    defaults: ['RULES_VAULT'],
    max: 3,
  };
  await m.app.start(null);
  await settle();
  m.app.options.open('engine_vars');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OptionsEngineVars, { target: root, props: { app: m.app } });
  await settle();
  // The way out of the options: held back while something entered is not saved.
  const kept = (): boolean => {
    m.app.options.go(null);
    const held = m.app.options.section !== null;
    m.app.options.asked = null;
    m.app.options.section = 'engine_vars';
    return held;
  };
  return { m, root, kept };
}

const names = (root: HTMLElement): string[] => [...root.querySelectorAll<HTMLElement>('[data-engine-var]')].map((r) => r.dataset.engineVar!);
const state = (root: HTMLElement, name: string): string | undefined =>
  root.querySelector<HTMLElement>(`[data-engine-var="${name}"] [data-engine-var-state]`)?.dataset.engineVarState;

async function addName(root: HTMLElement, text: string): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('[data-engine-vars-new]')!;
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  root.querySelector<HTMLFormElement>('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  await settle();
}

describe('the tab of the engine variables', () => {
  it('shows the list of the hub with set and not set, and no value', async () => {
    const { root } = await tab();
    expect(names(root)).toEqual(['RULES_VAULT', 'GONE_HERE']);
    expect(state(root, 'RULES_VAULT')).toBe('set');
    expect(state(root, 'GONE_HERE')).toBe('unset');
  });

  it('says at the field why a name is not taken, and takes a good one as known after saving', async () => {
    const { m, root } = await tab();
    const t = (key: Parameters<typeof translate>[1], params = {}) => translate(m.app.lang, key, params);
    await addName(root, 'A=B');
    expect(root.querySelector('[data-engine-vars-problem]')?.textContent).toBe(t('engine_vars.invalid'));
    await addName(root, 'rules_vault');
    expect(root.querySelector('[data-engine-vars-problem]')?.textContent).toBe(t('engine_vars.twice'));
    expect(names(root)).toEqual(['RULES_VAULT', 'GONE_HERE']);
    await addName(root, 'OTHER_ONE');
    expect(root.querySelector('[data-engine-vars-problem]')).toBeNull();
    expect(names(root)).toEqual(['RULES_VAULT', 'GONE_HERE', 'OTHER_ONE']);
    expect(state(root, 'OTHER_ONE')).toBe('unknown');
    // the limit of the hub
    await addName(root, 'FOURTH');
    expect(root.querySelector('[data-engine-vars-problem]')?.textContent).toBe(t('engine_vars.max', { max: 3 }));
  });

  it('removes a name, goes back to the default, and saves the whole list to the hub', async () => {
    const { m, root, kept } = await tab();
    root.querySelector<HTMLButtonElement>('[data-engine-var="GONE_HERE"] [data-engine-var-remove]')!.click();
    await settle();
    expect(names(root)).toEqual(['RULES_VAULT']);
    await addName(root, 'OTHER_ONE');
    root.querySelector<HTMLButtonElement>('[data-engine-vars-save]')!.click();
    await settle();
    expect(m.hub.engineVarsSaved).toEqual([['RULES_VAULT', 'OTHER_ONE']]);
    expect(m.app.engineVars?.vars.map((v) => v.name)).toEqual(['RULES_VAULT', 'OTHER_ONE']);
    expect(kept()).toBe(false);
  });

  it('keeps what was entered with what the hub said when it refuses the list', async () => {
    const { m, root, kept } = await tab();
    root.querySelector<HTMLButtonElement>('[data-engine-vars-defaults]')!.click();
    await settle();
    expect(names(root)).toEqual(['RULES_VAULT']);
    await addName(root, 'FAILS');
    root.querySelector<HTMLButtonElement>('[data-engine-vars-save]')!.click();
    await settle();
    expect(root.querySelector('[data-engine-vars-failed]')?.textContent).toContain('does not start');
    expect(kept()).toBe(true);
    expect(m.app.engineVars?.vars.map((v) => v.name)).toEqual(['RULES_VAULT', 'GONE_HERE']);
  });

  it('keeps what was changed when the list of the hub comes in late, and saves a typed name without Add', async () => {
    const { m, root } = await tab();
    await addName(root, 'OTHER_ONE');
    // the list of the hub arrives while the tab is open (the read of the start, a second tab)
    m.app.engineVars = { vars: [{ name: 'RULES_VAULT', set: true }], defaults: ['RULES_VAULT'], max: 3 };
    await settle();
    expect(names(root)).toEqual(['RULES_VAULT', 'GONE_HERE', 'OTHER_ONE']);
    // a name typed and not added goes with the save
    const input = root.querySelector<HTMLInputElement>('[data-engine-vars-new]')!;
    root.querySelector<HTMLButtonElement>('[data-engine-var="GONE_HERE"] [data-engine-var-remove]')!.click();
    await settle();
    input.value = 'TYPED_ONLY';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await settle();
    root.querySelector<HTMLButtonElement>('[data-engine-vars-save]')!.click();
    await settle();
    expect(m.hub.engineVarsSaved.at(-1)).toEqual(['RULES_VAULT', 'OTHER_ONE', 'TYPED_ONLY']);
  });

  it('takes back what was entered with Discard, and only then lets go without asking', async () => {
    const { root, kept } = await tab();
    expect(kept()).toBe(false);
    await addName(root, 'OTHER_ONE');
    expect(kept()).toBe(true);
    root.querySelector<HTMLButtonElement>('[data-engine-vars-cancel]')!.click();
    await settle();
    expect(names(root)).toEqual(['RULES_VAULT', 'GONE_HERE']);
    expect(document.activeElement).toBe(root.querySelector('[data-engine-vars-new]'));
    expect(kept()).toBe(false);
  });

  it('a hub without a list (the web variant) gives the page none', async () => {
    const m = make({ token: 't' });
    made = m;
    m.hub.engineVarsDoc = null;
    await m.app.start(null);
    await settle();
    expect(m.app.engineVars).toBeNull();
  });
});
