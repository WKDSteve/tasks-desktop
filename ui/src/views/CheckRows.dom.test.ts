// @vitest-environment jsdom
// The rows of a section of the side bar: names a reader hears, a field for a long list, one or all of the chosen.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, expect, it, vi } from 'vitest';
import CheckRows from './CheckRows.svelte';

let mounted: ReturnType<typeof mount> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  document.body.replaceChildren();
});

const many = (n: number) => Array.from({ length: n }, (_, i) => ({ value: `area-${i}`, label: `Area ${i}`, suffix: String(i) }));

function show(props: Record<string, unknown>) {
  const onchange = vi.fn();
  mounted = mount(CheckRows, {
    target: document.body,
    props: { label: 'Areas', options: many(3), selected: [], onchange, searchLabel: 'Search', resetLabel: 'Reset', hint: 'what a row does', searchHint: 'narrows', ...props },
  });
  flushSync();
  return onchange;
}
const boxes = () => [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
const names = () => boxes().map((b) => b.labels![0]!.textContent!.replace(/\s+/g, ' ').trim());

it('names a row with its count, and a press adds it to the chosen or takes it out', () => {
  const onchange = show({ selected: ['area-1'] });
  expect(document.querySelector('[role="group"]')?.getAttribute('aria-label')).toBe('Areas');
  expect(names()).toEqual(['Area 0 (0)', 'Area 1 (1)', 'Area 2 (2)']);
  expect(boxes().map((b) => b.checked)).toEqual([false, true, false]);
  boxes()[2]!.click();
  expect(onchange).toHaveBeenLastCalledWith(['area-1', 'area-2']);
  boxes()[1]!.click();
  expect(onchange).toHaveBeenLastCalledWith([]);
});

it('has a field to narrow a long list only, Escape empties it', () => {
  show({ options: many(11) });
  expect(document.querySelector('input[type="search"]')).toBeNull();
  void unmount(mounted!);
  show({ options: many(12) });
  const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  field.value = 'AREA 1';
  field.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
  expect(names()).toEqual(['Area 1 (1)', 'Area 10 (10)', 'Area 11 (11)']);
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  flushSync();
  expect(boxes().length).toBe(12);
});

it('takes the whole choice back with the focus kept in the section, on a box and not on "any or all", which goes too', () => {
  const match = { value: 'any', anyLabel: 'any', allLabel: 'all', hint: 'one or all', onchange: vi.fn() };
  const onchange = show({ selected: ['area-1', 'area-2'], match });
  const reset = document.querySelector<HTMLButtonElement>('button.reset')!;
  reset.focus();
  reset.click();
  expect(onchange).toHaveBeenLastCalledWith([]);
  expect(document.activeElement).toBe(boxes()[0]);
});

it('asks for one or all of the chosen once there are two', () => {
  const match = { value: 'any', anyLabel: 'any', allLabel: 'all', hint: 'one or all', onchange: vi.fn() };
  show({ selected: ['area-1'], match });
  expect(document.querySelector('input[type="radio"]')).toBeNull();
  void unmount(mounted!);
  show({ selected: ['area-1', 'area-2'], match });
  const radios = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(radios.map((r) => r.checked)).toEqual([true, false]);
  radios[1]!.click();
  expect(match.onchange).toHaveBeenLastCalledWith('all');
});
