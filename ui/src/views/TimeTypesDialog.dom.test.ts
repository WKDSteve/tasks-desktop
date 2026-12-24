// @vitest-environment jsdom
// The dialog of the types and categories of the calendar entries: what it offers for which entry, the form and its patch,
// the question before a change and that a yes holds only for the answer it was given to, a refusal at its field, a
// conflict that keeps what was entered, the removal of a used one, and the way back. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { Op } from '../lib/api';
import type { Result, ResultEntry, TimeTypes, TimeTypesAffected } from '../lib/contract';
import { FALLBACK_BOOK } from '../lib/timeTypes';
import TimeTypesDialog from './TimeTypesDialog.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
};

type Made = ReturnType<typeof make>;
const CAPS = ['time_entries', 'time_ops', 'time_type_list', 'time_types_edit'];
const V1 = 'sha256:0000000000000001';
const V2 = 'sha256:0000000000000002';
const L = { de: 'Verein', en: 'Club' };
const lists = (etag = V1, more: object = {}): Partial<TimeTypes> => ({
  etag,
  own: {
    types: [{ name: 'club', category: 'volunteering', label: L, mark: 'V', ...more }],
    categories: [{ name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 7 }],
    hidden: { types: [], categories: [] },
  },
  time_types: [...FALLBACK_BOOK.types, { name: 'club', category: 'volunteering', counts_as_work: false, reduces_target: false, label: L, custom: true, mark: 'V', ...more }],
  time_categories: [...FALLBACK_BOOK.categories, { name: 'volunteering', label: { de: 'Ehrenamt', en: 'Volunteering' }, counts_as: 'none', colour: 7, custom: true }],
});
const answer = (entry: object): Result => ({ kind: 'tasks.result', results: [{ n: 1, op: 'time_type_set', id: 'club', ...entry }], ok: (entry as ResultEntry).ok, dry_run: false }) as unknown as Result;
const fine = (more: object = {}): Result => answer({ ok: true, outcome: 'updated', etag_after: V2, ...more });
const refuse = (code: string, details?: object): Result => answer({ ok: false, error: { code, message: 'the words of the engine', retryable: false, ...(details ? { details } : {}) } });
const hits = (entries: number, more: Partial<TimeTypesAffected> = {}): TimeTypesAffected => ({ entries, since: '2026-01-05', until: '2026-02-07', types: ['club'], changes: ['counts_as_work'], ...more });

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;
async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function start(rest: Partial<TimeTypes> = lists(), caps = CAPS, readOnly = false): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', readOnly });
  made = m;
  m.hub.capabilities = caps;
  m.hub.typesRest = rest;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  await m.app.setLang('en');
  m.app.timeTypesOpen = true;
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimeTypesDialog, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}
const press = async (root: HTMLElement, selector: string): Promise<void> => {
  const el = root.querySelector<HTMLElement>(selector);
  expect(el, selector).not.toBeNull();
  el!.click();
  await settle();
};
const type = async (root: HTMLElement, field: string, value: string): Promise<void> => {
  const el = root.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-types-field="${field}"]`)!;
  el.value = value;
  el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  await settle();
};
const row = (name: string): string => `[data-types-row="type ${name}"]`;
const sent = (m: Made): { dry: boolean; op: Op }[] => m.hub.sent.map((r) => ({ dry: r.dry_run === true, op: r.ops[0]! }));
const save = (root: HTMLElement): Promise<void> => press(root, '[data-types-save]');

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the list', () => {
  it('shows every type under its category, a built-in one only to be hidden, one of the vault to be changed', async () => {
    const { root } = await start();
    expect(root.querySelectorAll('[data-types-row^="type "]')).toHaveLength(FALLBACK_BOOK.types.length + 1);
    expect(root.querySelector(`${row('work')} [data-types-edit]`)).toBeNull();
    expect(root.querySelector(`${row('work')} [data-types-hide]`)).not.toBeNull();
    expect(root.querySelector(row('work'))!.textContent).toMatch(/counts as work.*built in/s);
    const club = root.querySelector(row('club'))!;
    expect(club.classList.contains('tc-place-7')).toBe(true);
    expect(club.textContent).toMatch(/V.*Club.*does not count as work/s);
    expect(club.querySelector('[data-types-edit]')!.getAttribute('aria-label')).toBe('Change: Club');
    expect(root.querySelector('[data-types-row="category volunteering"] [data-types-edit]')).not.toBeNull();
    expect(root.querySelector('[data-types-row="category work_time"] [data-types-edit]')).toBeNull();
  });

  it('offers no change while the file has a fault, and says why', async () => {
    const { root } = await start({ notes: ['type 2: mark must be 1 to 4 characters'] });
    expect(root.textContent).toContain('type 2: mark must be');
    expect(root.querySelector('[data-types-blocked]')).not.toBeNull();
    expect(root.querySelectorAll('[data-types-hide], [data-types-edit], [data-types-new]')).toHaveLength(0);
    // and no door to the dialog inside it
    expect(root.querySelector('[data-time-types-open]')).toBeNull();
  });

  it('hides a type on the version read, with the way back of the engine', async () => {
    const { m, root } = await start();
    const back = { op: 'time_type_set', id: 'work', patch: { hidden: false }, if_match: V2 };
    m.hub.ops_queue = [fine(), fine({ inverse: back })];
    await press(root, `${row('work')} [data-types-hide]`);
    const op = { op: 'time_type_set', id: 'work', patch: { hidden: true }, if_match: V1 };
    expect(sent(m)).toEqual([{ dry: true, op }, { dry: false, op }]);
    expect(m.app.toast?.undo).toEqual([back]);
    // the toast with it stands inside the modal dialog
    expect(root.querySelector('dialog .toast-place')!.textContent).toContain('Undo');
  });
});

describe('the form', () => {
  it('makes a type: the name comes from the label, and nothing is asked without entries', async () => {
    const { m, root } = await start({});
    m.hub.ops_queue = [fine(), fine()];
    await press(root, '[data-types-new="type"]');
    expect(document.activeElement).toBe(root.querySelector('[data-types-field="label.de"]'));
    await type(root, 'label.de', 'Freiwillige Feuerwehr');
    await type(root, 'label.en', 'Fire Brigade');
    await type(root, 'category', 'absence');
    await save(root);
    const op = { op: 'time_type_set', id: 'fire_brigade', patch: { label: { de: 'Freiwillige Feuerwehr', en: 'Fire Brigade' }, category: 'absence' }, if_match: '' };
    expect(sent(m)).toEqual([{ dry: true, op }, { dry: false, op }]);
    expect(root.querySelector('[data-types-form]')).toBeNull();
  });

  it('keeps a name typed by hand, and does not send one that is taken', async () => {
    const { m, root } = await start();
    await press(root, '[data-types-new="type"]');
    await type(root, 'name', 'club');
    await type(root, 'label.en', 'Another');
    expect(root.querySelector<HTMLInputElement>('[data-types-field="name"]')!.value).toBe('club');
    await save(root);
    expect(m.hub.sent).toHaveLength(0);
    const field = root.querySelector('[data-types-field="name"]')!;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field);
    expect(root.querySelector('#types-bad')!.textContent).toContain('already');
  });

  it('shows the colour places with their colour, and the check mark at the chosen one only', async () => {
    const { m, root } = await start();
    await press(root, '[data-types-row="category volunteering"] [data-types-edit]');
    const places = [...root.querySelectorAll<HTMLElement>('[data-types-colour]')];
    expect(places).toHaveLength(13);
    expect(places.slice(1).map((x) => [...x.classList].find((c) => c.startsWith('tc-')))).toEqual(Array.from({ length: 12 }, (_, i) => `tc-place-${i + 1}`));
    const checked = (): (string | undefined)[] => places.filter((x) => x.textContent!.includes('✓')).map((x) => x.dataset['typesColour']);
    expect(checked()).toEqual(['7']);
    m.hub.ops_queue = [fine(), fine()];
    await press(root, '[data-types-colour="3"] input');
    expect(checked()).toEqual(['3']);
    await save(root);
    expect(sent(m)[1]!.op).toMatchObject({ op: 'time_category_set', id: 'volunteering', patch: { colour: 3 } });
  });

  it('asks before it leaves what was entered', async () => {
    const { m, root } = await start();
    await press(root, `${row('club')} [data-types-edit]`);
    await press(root, '[data-types-back]');
    expect(root.querySelector('[data-types-form]')).toBeNull();
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'mark', 'X');
    await press(root, '[data-types-back]');
    expect(root.querySelector('.leave-ask')).not.toBeNull();
    expect(root.querySelector('[data-types-form]')).not.toBeNull();
    // discarding leads to the list, not out of the dialog
    await press(root, '.leave-ask button');
    expect(root.querySelector('[data-types-form]')).toBeNull();
    expect(m.app.timeTypesOpen).toBe(true);
  });
});

describe('the question before a change', () => {
  const change = async (root: HTMLElement): Promise<void> => {
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'counts_as_work', 'yes');
    await save(root);
  };

  it('names the entries of the engine, writes nothing before the yes, and holds for that answer', async () => {
    const { m, root } = await start();
    m.hub.ops_queue = [fine({ affected: hits(42) }), fine({ affected: hits(42) }), fine({ affected: hits(42) })];
    await change(root);
    expect(root.querySelector('#types-ask')!.textContent).toBe('42 entries from Jan 5, 2026 to Feb 7, 2026 will count as work, in past months too.');
    expect(sent(m).map((x) => x.dry)).toEqual([true]);
    expect(document.activeElement).toBe(root.querySelector('[data-types-ask-no]'));
    await press(root, '[data-types-ask-go]');
    expect(sent(m).map((x) => x.dry)).toEqual([true, true, false]);
    expect(root.querySelector('[data-types-late]')!.textContent).toBe('');
  });

  it('is asked again when the number is another one by then', async () => {
    const { m, root } = await start();
    m.hub.ops_queue = [fine({ affected: hits(42) }), fine({ affected: hits(43) }), fine({ affected: hits(43) }), fine({ affected: hits(43) })];
    await change(root);
    await press(root, '[data-types-ask-go]');
    expect(sent(m).map((x) => x.dry)).toEqual([true, true]);
    expect(root.querySelector('#types-ask')!.textContent).toMatch(/^The number has changed meanwhile\. 43 entries/);
    await press(root, '[data-types-ask-go]');
    expect(sent(m).map((x) => x.dry)).toEqual([true, true, true, false]);
  });

  it('says it when the write itself met other entries', async () => {
    const { m, root } = await start();
    m.hub.ops_queue = [fine(), fine({ affected: hits(1) })];
    await change(root);
    expect(root.querySelector('[data-types-late]')!.textContent).toContain('1 entry of Jan 5, 2026 will count as work.');
  });

  it('says it by the types before the write, though the list is new by then', async () => {
    const { m, root } = await start();
    m.hub.ops_queue = [fine(), fine({ affected: hits(1) })];
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'counts_as_work', 'yes');
    m.hub.typesRest = lists(V2, { counts_as_work: true });
    await save(root);
    expect(root.querySelector('[data-types-late]')!.textContent).toContain('will count as work.');
  });

  it('writes nothing when the dialog was left while the change was checked, and takes no entry meanwhile', async () => {
    const { m, root } = await start();
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'mark', 'X');
    const { promise, resolve } = Promise.withResolvers<void>();
    m.hub.holdOps = promise;
    await save(root);
    expect(root.querySelector<HTMLFieldSetElement>('fieldset.plain')!.disabled).toBe(true);
    m.app.timeTypesOpen = false;
    root.querySelector('dialog')!.dispatchEvent(new Event('close'));
    await settle();
    resolve();
    await settle();
    expect(sent(m).map((x) => x.dry)).toEqual([true]);
  });

  it('goes back to the form with everything entered', async () => {
    const { m, root } = await start();
    m.hub.ops_queue = [fine({ affected: hits(2, { incomplete: true }) })];
    await change(root);
    expect(root.querySelector('#types-ask')!.textContent).toMatch(/^At least 2 entries/);
    await press(root, '[data-types-ask-no]');
    expect(m.hub.sent).toHaveLength(1);
    expect(root.querySelector('[data-types-ask]')).toBeNull();
    expect(root.querySelector<HTMLSelectElement>('[data-types-field="counts_as_work"]')!.value).toBe('yes');
  });
});

describe('a refusal', () => {
  it('stands at the field the engine names, with the focus on it', async () => {
    const { m, root } = await start();
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'mark', 'toolong');
    m.hub.ops_queue = [refuse('invalid_argument', { field: 'mark' })];
    await save(root);
    const field = root.querySelector('[data-types-field="mark"]')!;
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toBe('types-bad');
    expect(root.querySelector('#types-bad')!.textContent).toContain('the words of the engine');
    expect(document.activeElement).toBe(field);
    expect(root.querySelector('[data-types-fault]')).toBeNull();
  });

  it('stands above the buttons when the engine names no field', async () => {
    const { m, root } = await start();
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'mark', 'toolong');
    m.hub.ops_queue = [refuse('invalid_argument')];
    await save(root);
    expect(root.querySelector('[data-types-fault]')!.textContent).toContain('the words of the engine');
    expect(root.querySelector('[aria-invalid="true"]')).toBeNull();
  });

  it('as a conflict overwrites nothing: the list is read again, what was entered stays and goes on the new version', async () => {
    const { m, root } = await start();
    await press(root, `${row('club')} [data-types-edit]`);
    await type(root, 'label.de', 'Bund');
    m.hub.typesRest = lists(V2, { mark: 'Z' });
    m.hub.ops_queue = [refuse('conflict'), fine(), fine()];
    await save(root);
    expect(root.querySelector('[data-types-fault]')!.textContent).toContain('Nothing was overwritten');
    expect(root.querySelector<HTMLInputElement>('[data-types-field="label.de"]')!.value).toBe('Bund');
    expect(root.querySelector<HTMLInputElement>('[data-types-field="mark"]')!.value).toBe('Z');
    await save(root);
    expect(sent(m)[2]!.op).toEqual({ op: 'time_type_set', id: 'club', patch: { label: { de: 'Bund' } }, if_match: V2 });
  });

  it('of a removal names the entries and offers to hide it', async () => {
    const { m, root } = await start();
    await press(root, `${row('club')} [data-types-edit]`);
    m.hub.ops_queue = [refuse('invalid_argument', { entries: 5, since: '2026-01-05', until: '2026-02-07' }), fine(), fine()];
    await press(root, '[data-types-remove]');
    expect(root.querySelector('[data-types-fault]')!.textContent).toContain('5 entries from Jan 5, 2026 to Feb 7, 2026 have the type.');
    await press(root, '[data-types-used-hide]');
    expect(sent(m).map((x) => x.op.op)).toEqual(['time_type_remove', 'time_type_set', 'time_type_set']);
    expect(sent(m)[2]!.op).toMatchObject({ patch: { hidden: true } });
  });

  it('of a category that is used names its types', async () => {
    const { m, root } = await start();
    await press(root, '[data-types-row="category volunteering"] [data-types-edit]');
    m.hub.ops_queue = [refuse('invalid_argument', { types: ['club'] })];
    await press(root, '[data-types-remove]');
    expect(root.querySelector('[data-types-fault]')!.textContent).toContain('types are still in the category (Club)');
  });
});

describe('who gets the dialog', () => {
  it.each([
    ['without the capability', CAPS.filter((x) => x !== 'time_types_edit'), false],
    ['on a page that only reads', CAPS, true],
  ])('nobody %s', async (_what, caps, readOnly) => {
    const { m } = await start(lists(), caps, readOnly);
    expect(m.app.canEditTimeTypes).toBe(false);
    await m.app.tryTimeTypes({ op: 'time_type_remove', id: 'club', if_match: V1 });
    await m.app.changeTimeTypes({ op: 'time_type_remove', id: 'club', if_match: V1 });
    expect(m.hub.sent).toHaveLength(0);
  });
});
