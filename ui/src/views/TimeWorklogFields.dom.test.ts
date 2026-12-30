// @vitest-environment jsdom
// The worklog fields project, case_kind and case_flow in the form of a calendar entry (capabilities time_projects/
// time_cases). A project is a free token the engine checks against no list; a bad one blocks saving. case_flow shows
// only with a case_kind. Every name is invented.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import { emptyForm } from '../lib/timeEntries';
import TimeEntryDialog from './TimeEntryDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
  }
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function form(caps: string[] = ['time_entries', 'time_ops', 'time_projects', 'time_cases']): Promise<HTMLElement> {
  made = make({ token: 't' });
  made.hub.capabilities = caps;
  made.hub.doc = snapshot([task('pub/a')]);
  await made.app.start(null);
  made.app.openTimeEntry(emptyForm('pub', '2026-11-24', '09:00', '10:00'), null);
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(TimeEntryDialog, { target: root, props: { app: made.app } });
  await settle();
  return root;
}

const put = (el: HTMLInputElement | HTMLSelectElement, value: string, ev: string): void => {
  el.value = value;
  el.dispatchEvent(new Event(ev, { bubbles: true }));
  flushSync();
};
const sent = (): Record<string, unknown> | undefined =>
  (made!.hub.sent.flatMap((r) => r.ops).find((op) => op.op === 'time_add') as { entry: Record<string, unknown> } | undefined)?.entry;

describe('the worklog fields project and case', () => {
  it('sends project, case_kind and case_flow; case_flow shows only with a case_kind', async () => {
    const root = await form();
    put(root.querySelector<HTMLInputElement>('[data-time-project]')!, 'XDU', 'input');
    expect(root.querySelector('[data-time-case-flow]')).toBeNull();
    put(root.querySelector<HTMLSelectElement>('[data-time-case-kind]')!, 'sap', 'change');
    put(root.querySelector<HTMLSelectElement>('[data-time-case-flow]')!, 'handover', 'change');
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(sent()).toMatchObject({ type: 'work', project: 'XDU', case_kind: 'sap', case_flow: 'handover' });
  });

  it('a bad project blocks saving and says so; a good token allows it', async () => {
    const root = await form();
    put(root.querySelector<HTMLInputElement>('[data-time-project]')!, 'bad token!', 'input');
    expect(root.querySelector<HTMLButtonElement>('[data-time-save]')!.hasAttribute('disabled')).toBe(true);
    expect(root.querySelector('#time-entry-project-bad')?.classList.contains('hidden')).toBe(false);
    put(root.querySelector<HTMLInputElement>('[data-time-project]')!, 'XDU-7.2_a', 'input');
    expect(root.querySelector<HTMLButtonElement>('[data-time-save]')!.hasAttribute('disabled')).toBe(false);
  });

  it('clearing the case kind takes the flow away', async () => {
    const root = await form();
    put(root.querySelector<HTMLSelectElement>('[data-time-case-kind]')!, 'cs', 'change');
    put(root.querySelector<HTMLSelectElement>('[data-time-case-flow]')!, 'fts', 'change');
    put(root.querySelector<HTMLSelectElement>('[data-time-case-kind]')!, '', 'change');
    expect(root.querySelector('[data-time-case-flow]')).toBeNull();
    root.querySelector<HTMLFormElement>('form')!.requestSubmit();
    await settle();
    expect(sent()?.case_kind).toBeUndefined();
    expect(sent()?.case_flow).toBeUndefined();
  });

  it('offers neither field without the gates', async () => {
    const root = await form(['time_entries', 'time_ops']);
    expect(root.querySelector('[data-time-project]')).toBeNull();
    expect(root.querySelector('[data-time-case-kind]')).toBeNull();
  });
});
