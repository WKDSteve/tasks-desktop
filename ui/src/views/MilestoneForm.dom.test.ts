// @vitest-environment jsdom
// The form of a milestone in a DOM: made from the tile, changed from the dialog, on the version that was read; what the
// engine refuses stands at its field and what was typed stays; a changed form is not thrown away unasked; a page that
// may not write offers none of it.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import MilestonesTile from './MilestonesTile.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
  this.dispatchEvent(new Event('close'));
};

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
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

const release = (rest: Record<string, unknown> = {}) => ({
  id: 'pub/release',
  area: 'pub',
  slug: 'release',
  title: 'Release',
  status: 'doing',
  due: '2026-05-01',
  close: 'manual',
  includes: ['pub/gone'],
  progress: { members: 1, members_done: 0, done: 0, total: 1 },
  complete: false,
  overdue: false,
  summary: '',
  file: 'pub/ROADMAP/milestones/release.md',
  etag: 'm1',
  valid: true,
  problems: [],
  ...rest,
});

async function show(capabilities = ['milestones', 'milestone', 'milestone_new', 'milestone_set']): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't' });
  made = m;
  m.hub.capabilities = [...(m.hub.capabilities ?? []), ...capabilities];
  m.hub.doc = snapshot([task('pub/one', { title: 'One', etag: 'e1' }), task('pub/two', { title: 'Two', etag: 'e1' })]);
  m.hub.milestoneItems = [release()];
  m.hub.milestoneDocs.set('pub/release', { milestone: release(), body: '', members: [{ id: 'pub/gone', kind: 'task', state: 'open', title: 'Gone one', done: 0, total: 1 }], history: [], overlaps: [] });
  await m.app.start(null);
  m.app.setLang('en');
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(MilestonesTile, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

const openForm = (root: HTMLElement) => root.querySelector<HTMLDialogElement>('[data-milestone-form][open]');
const field = <T extends HTMLElement>(root: HTMLElement, name: string) => openForm(root)!.querySelector<T>(`[data-milestone-field="${name}"]`)!;
function type(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
const send = async (root: HTMLElement) => {
  openForm(root)!.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
  await settle();
};
const ops = (m: Made) => m.hub.sent.flatMap((r) => r.ops);
const refusal = (details: Record<string, unknown>, message: string) =>
  ({ kind: 'tasks.result', schema: 1, ok: false, results: [{ n: 1, op: 'milestone_new', ok: false, outcome: 'failed', changed_ids: [], error: { code: 'invalid_argument', message, retryable: false, details } }] }) as never;

describe('a new milestone', () => {
  it('needs a title, and is sent with the members that were ticked', async () => {
    const { m, root } = await show();
    root.querySelector<HTMLElement>('[data-milestone-new]')!.click();
    await settle();
    await send(root);
    const title = field<HTMLInputElement>(root, 'title');
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(title.getAttribute('aria-describedby')!)!.textContent).not.toBe('');
    expect(document.activeElement).toBe(title);
    expect(ops(m)).toEqual([]);
    type(title, 'Second release');
    openForm(root)!.querySelector<HTMLElement>('[role="option"][data-value="pub/two"]')!.click();
    await settle();
    expect(openForm(root)!.querySelector('[data-milestone-members]')!.textContent).toContain('Two');
    const asked = m.hub.milestonesQueries.length;
    await send(root);
    expect(ops(m)).toEqual([{ op: 'milestone_new', area: 'pub', title: 'Second release', status: 'doing', close: 'auto', includes: ['pub/two'] }]);
    expect(openForm(root)).toBeNull();
    // the tile reads again: the new one is in no figure of the tasks
    expect(m.hub.milestonesQueries.length).toBeGreaterThan(asked);
  });

  it('stands open once it is made, with the button to change it', async () => {
    const { m, root } = await show();
    root.querySelector<HTMLElement>('[data-milestone-new]')!.click();
    await settle();
    type(field<HTMLInputElement>(root, 'title'), 'Secnd release');
    m.hub.milestoneDocs.set('pub/secnd-release', { milestone: { ...release(), id: 'pub/secnd-release', title: 'Secnd release' }, body: '', members: [], history: [], overlaps: [] });
    m.hub.next_ops = { kind: 'tasks.result', schema: 1, ok: true, results: [{ n: 1, op: 'milestone_new', ok: true, outcome: 'done', id: 'pub/secnd-release', changed_ids: ['pub/secnd-release'] }] } as never;
    await send(root);
    const dialog = root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!;
    expect(dialog.open).toBe(true);
    expect(dialog.querySelector('h2')!.textContent).toBe('Secnd release');
    expect(dialog.querySelector('[data-milestone-edit]')).not.toBeNull();
  });

  it('says what the engine refuses at the members, and keeps what was typed', async () => {
    const { m, root } = await show();
    root.querySelector<HTMLElement>('[data-milestone-new]')!.click();
    await settle();
    type(field<HTMLInputElement>(root, 'title'), 'Second release');
    openForm(root)!.querySelector<HTMLElement>('[role="option"][data-value="pub/two"]')!.click();
    await settle();
    m.hub.next_ops = refusal({ problems: [{ code: 'milestone-include-unknown', target: 'pub/two', message: 'pub/two exists nowhere' }] }, 'pub/two exists nowhere');
    await send(root);
    expect(openForm(root)!.querySelector('[data-milestone-refused]')!.textContent).toContain('pub/two exists nowhere');
    expect(openForm(root)!.querySelector('[data-member="pub/two"]')!.classList.contains('wrong')).toBe(true);
    expect(field<HTMLInputElement>(root, 'title').value).toBe('Second release');
  });

  it('is not thrown away unasked', async () => {
    const { root } = await show();
    root.querySelector<HTMLElement>('[data-milestone-new]')!.click();
    await settle();
    type(field<HTMLInputElement>(root, 'title'), 'Half a title');
    await settle();
    [...openForm(root)!.querySelectorAll<HTMLElement>('button')].find((b) => b.textContent!.trim() === 'Cancel')!.click();
    await settle();
    expect(openForm(root)).not.toBeNull();
    expect(openForm(root)!.querySelector('[role="alertdialog"], [role="group"], [role="alert"]')).not.toBeNull();
  });
});

describe('a milestone that is there', () => {
  async function openDialog(root: HTMLElement): Promise<HTMLDialogElement> {
    root.querySelector<HTMLElement>('[data-milestone] button')!.click();
    await settle();
    return root.querySelector<HTMLDialogElement>('[data-milestone-dialog]')!;
  }

  it('is changed on the version that was read, with the names of members that are in no list, and read again', async () => {
    const { m, root } = await show();
    const dialog = await openDialog(root);
    dialog.querySelector<HTMLElement>('[data-milestone-edit]')!.click();
    await settle();
    expect(openForm(root)!.querySelector('[data-member="pub/gone"]')!.textContent).toContain('Gone one');
    expect(openForm(root)!.querySelector('[data-milestone-field="area"]')).toBeNull();
    openForm(root)!.querySelector<HTMLElement>('[data-member-drop]')!.click();
    await settle();
    type(field<HTMLInputElement>(root, 'due'), '2026-06-01');
    const asked = m.hub.milestoneCalls.length;
    await send(root);
    expect(ops(m)).toEqual([{ op: 'milestone_set', id: 'pub/release', patch: { due: '2026-06-01', includes: null }, if_match: 'm1' }]);
    expect(openForm(root)).toBeNull();
    expect(dialog.open).toBe(true);
    expect(m.hub.milestoneCalls.length).toBeGreaterThan(asked);
  });

  it('is said to be reached by hand; the engine names the member that holds it', async () => {
    const { m, root } = await show();
    const dialog = await openDialog(root);
    m.hub.next_ops = refusal({ holding: ['pub/gone'] }, 'pub/release still has 1 member that is not done');
    dialog.querySelector<HTMLElement>('[data-milestone-reach]')!.click();
    await settle();
    expect(ops(m)).toEqual([{ op: 'milestone_set', id: 'pub/release', patch: { status: 'done' }, if_match: 'm1' }]);
    expect(dialog.querySelector('[data-milestone-refused]')!.textContent).toMatch(/^\s*⚠\s+Not saved: "Release" still has 1 member that is not done: Gone one/);
  });

  it('offers nothing to change where the engine does not write milestones', async () => {
    const { root } = await show(['milestones', 'milestone']);
    expect(root.querySelector('[data-milestone-new]')).toBeNull();
    const dialog = await openDialog(root);
    expect(dialog.querySelector('[data-milestone-edit]')).toBeNull();
    expect(dialog.querySelector('[data-milestone-reach]')).toBeNull();
  });
});
