// @vitest-environment jsdom
// The files of cloud folders in a DOM: the dialog walks through the folder of a service and attaches an entry as a
// reference or a copy, the list of the detail says what each reference is on this device.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { CloudEntry } from '../lib/cloud';
import { task } from '../lib/fixtures';
import AttachBar from './AttachBar.svelte';
import CloudDialog from './CloudDialog.svelte';
import CloudRefs from './CloudRefs.svelte';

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

const MB = 1024 * 1024;
const FILES: CloudEntry[] = [
  { name: 'plans', state: 'folder' },
  { name: 'big.zip', state: 'file', size: 6 * MB },
  { name: 'far.pdf', state: 'online_only', size: 10 },
  { name: 'small.png', state: 'file', size: 10 },
];

async function start(cloud_refs?: string[], opts: { web?: boolean; can?: boolean } = {}): Promise<{ m: Made; root: HTMLElement }> {
  const m = make({ token: 't', ...(opts.web ? { mode: 'web' as const } : {}) });
  made = m;
  m.app.setLang('en');
  m.hub.capabilities = [...(m.hub.capabilities ?? []), ...(opts.can === false ? [] : ['cloud_refs'])];
  m.hub.doc = snapshot([task('pub/a', { title: 'A task', etag: 'e1', ...(cloud_refs ? { cloud_refs } : {}) })]);
  m.hub.cloudDoc = {
    roots: [
      { service: 'dropbox', path: 'C:/me/Dropbox', own: false, there: true },
      { service: 'nextcloud', path: 'F:/cloud', own: true, there: false },
    ],
    copy_max_mb: 5,
  };
  m.hub.cloudFolders.set('dropbox:', FILES);
  m.hub.cloudFolders.set('dropbox:plans', [{ name: 'a.pdf', state: 'file', size: 3 }]);
  await m.app.start(null);
  await settle();
  const root = document.createElement('div');
  document.body.append(root);
  return { m, root };
}

async function dialog(cloud_refs?: string[]) {
  const { m, root } = await start(cloud_refs);
  let closed = 0;
  mounted = mount(CloudDialog, { target: root, props: { app: m.app, id: 'pub/a', onclose: () => (closed += 1) } });
  await settle();
  const press = async (selector: string): Promise<void> => {
    const button = root.querySelector<HTMLButtonElement>(selector);
    expect(button, selector).not.toBeNull();
    button!.click();
    await settle();
  };
  return { m, root, press, closed: () => closed };
}

const sets = (m: Made): string[] => m.hub.sent.flatMap((r) => r.ops.map((op) => (op.op === 'set' ? JSON.stringify(op.patch) : op.op)));
const button = (root: HTMLElement, name: string): HTMLButtonElement => root.querySelector<HTMLButtonElement>(`[data-cloud-${name}]`)!;
const problem = (root: HTMLElement): string | undefined => root.querySelector('[data-cloud-problem]')?.textContent;

describe('the dialog of the cloud folders', () => {
  it('walks into a folder and attaches the file there as a reference beside those the task has', async () => {
    const { m, root, press, closed } = await dialog(['onedrive:x']);
    expect(root.querySelector('[data-cloud-service="dropbox"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(button(root, 'link').disabled, 'the whole folder of a service is no reference').toBe(true);
    await press('[data-cloud-entry="plans"]');
    expect(document.activeElement?.textContent, 'the keyboard goes on at the path').toBe('plans');
    await press('[data-cloud-entry="a.pdf"]');
    await press('[data-cloud-link]');
    expect(sets(m)).toEqual(['{"cloud_refs":["onedrive:x","dropbox:plans/a.pdf"]}']);
    expect(closed()).toBe(1);
  });

  it('attaches the folder that is shown, and says when the task names it already', async () => {
    const { m, root, press, closed } = await dialog(['dropbox:plans']);
    await press('[data-cloud-entry="plans"]');
    await press('[data-cloud-link]');
    expect(problem(root)).toBe('The task names it already.');
    expect([sets(m), closed()]).toEqual([[], 0]);
  });

  it('copies a small file, and neither a large one nor one that is only online', async () => {
    const { m, root, press, closed } = await dialog();
    expect(button(root, 'copy').disabled).toBe(true);
    await press('[data-cloud-entry="big.zip"]');
    expect(button(root, 'copy').disabled).toBe(true);
    expect(root.querySelector('#cloud-nocopy')?.textContent).toContain('5 MB');
    await press('[data-cloud-entry="far.pdf"]');
    expect(button(root, 'copy').disabled).toBe(true);
    expect(root.querySelector('#cloud-nocopy')?.textContent).toContain('only online');
    await press('[data-cloud-entry="small.png"]');
    expect(root.querySelector('#cloud-nocopy')).toBeNull();
    await press('[data-cloud-copy]');
    expect(m.hub.cloudCalls).toContain('copy dropbox:small.png');
    expect(m.hub.uploads.map((u) => [u.id, u.name, u.kind])).toEqual([['pub/a', 'small.png', 'image']]);
    expect(closed()).toBe(1);
  });

  it('stays open with the reason when the copy is refused', async () => {
    const { m, root, press, closed } = await dialog();
    m.hub.cloudError = new Error('the file is larger than a copy may be');
    await press('[data-cloud-entry="small.png"]');
    await press('[data-cloud-copy]');
    expect(problem(root)).toContain('larger than a copy may be');
    expect([m.hub.uploads.length, closed()]).toEqual([0, 0]);
  });

  it('shows the folder opened last, whatever answer comes last', async () => {
    const { m, root, press } = await dialog();
    const slow = Promise.withResolvers<void>();
    m.hub.holdCloudList.set('dropbox:plans', slow.promise);
    await press('[data-cloud-entry="plans"]');
    await press('[data-cloud-up=""]');
    slow.resolve();
    await settle();
    expect(root.querySelector('[data-cloud-entry="small.png"]')).not.toBeNull();
    expect(root.querySelector('[data-cloud-entry="a.pdf"]')).toBeNull();
  });

  it('says that a folder is not there, and changes the folders of the PC without naming one', async () => {
    const { m, root, press } = await dialog();
    await press('[data-cloud-service="nextcloud"]');
    expect(problem(root)).toBe('The folder is not there right now.');
    await press('[data-cloud-remove]');
    root.querySelector<HTMLSelectElement>('[data-cloud-pick-service]')!.value = 'sharepoint';
    root.querySelector('[data-cloud-pick-service]')!.dispatchEvent(new Event('change', { bubbles: true }));
    await press('[data-cloud-pick]');
    const limit = root.querySelector<HTMLInputElement>('[data-cloud-limit]')!;
    for (const value of ['0', '8']) {
      limit.value = value;
      limit.dispatchEvent(new Event('change', { bubbles: true }));
      await settle();
    }
    expect(m.hub.cloudCalls).toEqual(['set {"remove":"nextcloud"}', 'set {"pick":"sharepoint"}', 'set {"copy_max_mb":8}']);
  });
});

describe('the files of cloud folders a task names', () => {
  const REFS = ['dropbox:plans/a.pdf', 'dropbox:far.pdf', 'dropbox:gone', 'onedrive:x'];
  const list = async (opts: { web?: boolean } = {}) => {
    const { m, root } = await start(REFS, opts);
    m.hub.cloudStates = new Map(
      REFS.map((name, i) => [name, { name, state: (['file', 'online_only', 'missing', 'no_service'] as const)[i]! }]),
    );
    mounted = mount(CloudRefs, { target: root, props: { app: m.app, task: m.app.tasks[0]! } });
    await settle();
    const row = (ref: string): HTMLElement => root.querySelector<HTMLElement>(`[data-cloud-ref="${ref}"]`)!;
    return { m, root, row };
  };

  it('says what each is on this device and shows only what is here', async () => {
    const { m, row } = await list();
    const state = (ref: string) => row(ref).querySelector('[data-cloud-state]')?.textContent;
    expect(REFS.map(state)).toEqual([undefined, 'only online', 'not found here', 'not reachable: this device has no folder of OneDrive']);
    expect(REFS.map((ref) => row(ref).querySelector('[data-cloud-show]') !== null)).toEqual([true, true, false, false]);
    row(REFS[0]!).querySelector<HTMLButtonElement>('[data-cloud-show]')!.click();
    await settle();
    expect(m.hub.cloudCalls).toEqual(['refs pub/a', 'open pub/a dropbox:plans/a.pdf']);
    row(REFS[2]!).querySelector<HTMLButtonElement>('[data-cloud-drop]')!.click();
    await settle();
    expect(sets(m)).toEqual([JSON.stringify({ cloud_refs: REFS.filter((r) => r !== 'dropbox:gone') })]);
  });

  it('the page without a hub shows the names and asks nothing', async () => {
    const { m, root, row } = await list({ web: true });
    expect(row(REFS[3]!).textContent).toContain('OneDrive');
    expect(root.querySelector('[data-cloud-state], [data-cloud-show]')).toBeNull();
    expect(m.hub.cloudCalls).toEqual([]);
  });

  it('the button stands beside the others that attach, only for a hub and an engine that know the folders', async () => {
    for (const [opts, there] of [
      [{}, true],
      [{ can: false }, false],
      [{ web: true }, false],
    ] as const) {
      const { m, root } = await start(undefined, opts);
      mounted = mount(AttachBar, { target: root, props: { app: m.app, id: 'pub/a' } });
      await settle();
      expect(root.querySelector('[data-attach="cloud"]') !== null, JSON.stringify(opts)).toBe(there);
      void unmount(mounted);
      mounted = undefined;
      m.app.stop();
      root.remove();
    }
  });
});
