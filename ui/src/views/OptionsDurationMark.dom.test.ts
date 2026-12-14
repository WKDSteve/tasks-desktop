// @vitest-environment jsdom
// The mark before the length in the dialog Options (Stefan's choice of 2026-12-14): the hourglass, characters, or an
// SVG of one's own from a file, kept per vault; what is wrong is said and changes nothing.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { make } from '../lib/appDouble';
import { SVG_MAX_BYTES, durationMark, maskSource } from '../lib/durationMark.svelte';
import OptionsDurationMark from './OptionsDurationMark.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6"/></svg>';

beforeEach(() => {
  vi.spyOn(maskSource, 'make').mockReturnValue('blob:test/options');
  vi.spyOn(maskSource, 'free').mockImplementation(() => undefined);
  vi.spyOn(maskSource, 'check').mockResolvedValue(true);
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await tick();
    flushSync();
  }
}

async function options(prefs = new Map([['tasks-desktop.lang', 'en']])): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', prefs });
  made = m;
  await m.app.start(null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(OptionsDurationMark, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const radio = (root: HTMLElement, kind: string) => root.querySelector<HTMLInputElement>(`input[name="options-duration-mark"][value="${kind}"]`)!;
function pick(input: HTMLInputElement): void {
  input.checked = true;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}
function type(input: HTMLInputElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  flushSync();
}
async function upload(root: HTMLElement, text: string, name = 'mark.svg'): Promise<void> {
  const input = root.querySelector<HTMLInputElement>('input[data-duration-svg]')!;
  Object.defineProperty(input, 'files', { configurable: true, value: [new File([text], name, { type: 'image/svg+xml' })] });
  input.dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
}
const problem = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-duration-problem]');

describe('the mark before the length in Options', () => {
  it('the hourglass at first, shown in a sample', async () => {
    const { root } = await options();
    expect(radio(root, 'builtin').checked).toBe(true);
    expect(root.querySelector('.sample [data-duration-mark="builtin"]')).not.toBeNull();
    expect(root.querySelector('input[data-duration-char], input[data-duration-svg]')).toBeNull();
  });

  it('characters: kept for the vault; too many are refused and said', async () => {
    const { m, root } = await options();
    pick(radio(root, 'char'));
    const field = root.querySelector<HTMLInputElement>('input[data-duration-char]')!;
    type(field, 'abcde');
    expect(problem(root)?.dataset.durationProblem).toBe('chars');
    expect(problem(root)?.getAttribute('role')).toBe('alert');
    expect(durationMark(m.app)).toEqual({ kind: 'builtin' });
    type(field, '⏱');
    expect(problem(root)).toBeNull();
    expect(durationMark(m.app)).toEqual({ kind: 'char', char: '⏱' });
    expect(JSON.parse(m.prefs.get('tasks-desktop.duration-mark') ?? '[]')).toEqual([['main', { kind: 'char', char: '⏱' }]]);
    expect(root.querySelector('.sample [data-duration-mark="char"]')?.textContent).toBe('⏱');
    pick(radio(root, 'builtin'));
    expect(durationMark(m.app)).toEqual({ kind: 'builtin' });
  });

  it('an SVG from a file: says it is shown in one colour; too large or no SVG is refused, the mark stays', async () => {
    const { m, root } = await options();
    pick(radio(root, 'svg'));
    expect(root.textContent).toContain('shown in one colour');
    await upload(root, `<svg xmlns="http://www.w3.org/2000/svg"><!--${'x'.repeat(SVG_MAX_BYTES)}--></svg>`);
    expect(problem(root)?.dataset.durationProblem).toBe('size');
    await upload(root, '<html xmlns="http://www.w3.org/1999/xhtml"/>');
    expect(problem(root)?.dataset.durationProblem).toBe('svg');
    // well formed at a glance, but the reader of pictures refuses it
    vi.mocked(maskSource.check).mockResolvedValueOnce(false);
    await upload(root, '<svg xmlns="http://www.w3.org/2000/svg"><g></svg>');
    expect(problem(root)?.dataset.durationProblem).toBe('svg');
    expect(durationMark(m.app)).toEqual({ kind: 'builtin' });
    await upload(root, SVG);
    expect(problem(root)).toBeNull();
    expect(durationMark(m.app)).toEqual({ kind: 'svg', svg: SVG });
    expect(root.querySelector('[data-duration-kept]')).not.toBeNull();
    // the sample shows it as a mask, no picture of its own
    expect(root.querySelector('.sample [data-duration-mark="svg"]')?.localName).toBe('span');
    expect(root.querySelectorAll('img')).toHaveLength(0);
  });

  it('says so when the picture does not load', async () => {
    vi.spyOn(maskSource, 'check').mockResolvedValue(false);
    const { root } = await options(new Map([['tasks-desktop.duration-mark', JSON.stringify([['main', { kind: 'svg', svg: SVG }]])]]));
    await settle();
    expect(radio(root, 'svg').checked).toBe(true);
    expect(root.querySelector('[data-duration-failed]')).not.toBeNull();
    expect(root.querySelector('.sample [data-duration-mark="builtin"]')).not.toBeNull();
  });
});
