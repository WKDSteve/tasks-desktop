// @vitest-environment jsdom
// What happens on the machine of the hub is offered only by a hub that does it (`hello`, server/local.rs): on a hub that
// runs as a server the buttons are not there, and what the hub does without its machine stays.
import { flushSync, mount, tick, unmount, type Component } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import AbnahmeView from './AbnahmeView.svelte';
import CalendarSources from './CalendarSources.svelte';
import PendingAttachments from './PendingAttachments.svelte';
import VaultsDialog from './VaultsDialog.svelte';

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  document.body.replaceChildren();
});

const ALL = ['programs', 'sheets', 'folders', 'install', 'ai_desktop'];
const SHEETS = { state: 'manual' as const, total: 1, counts: { red: 0, stale: 0, never: 0, inbox: 0, manual: 1, green: 0 } };
/** An app whose hub says it does `localActions` (null: it does not say, as a hub from before). */
async function started(localActions: string[] | null) {
  const m = make({ token: 't' });
  made = m;
  m.hub.localActions = localActions;
  m.hub.capabilities = ['attach', 'upload', 'time_read_ics'];
  m.hub.doc = snapshot([task('pub/a', { tags: ['needs-live-test'], status: 'open', sheets: SHEETS })], 'rev:1');
  m.hub.task = async (id: string) =>
    ({ task: m.hub.doc.tasks.find((t) => t.id === id), body: '## Akzeptanz\n\n- [ ] It works\n', steps: [] }) as never;
  await m.app.start(null);
  return m;
}
async function show(view: unknown, props: Record<string, unknown>): Promise<HTMLElement> {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  mounted = mount(view as Component<Record<string, unknown>>, { target: document.body, props });
  flushSync();
  await tick();
  flushSync();
  return document.body;
}

describe.each([
  ['the PC', ALL, true],
  ['a hub that does not say', null, true],
  ['a server', [], false],
] as const)('%s', (_, says, there) => {
  const start = () => started(says === null ? null : [...says]);

  it('says what it does, and reads the calendars and takes files all the same', async () => {
    const { app } = await start();
    expect([app.machineActions, app.onMachine('sheets'), app.onMachine('folders'), app.canRevealReportFile]).toEqual([there, there, there, there]);
    expect([app.hasHub, app.canCalendars, app.canAttach]).toEqual([true, true, true]);
  });

  it('a file is attached from the page, a screenshot only from a machine', async () => {
    const { app } = await start();
    const page = await show(PendingAttachments, { app, files: [], screenshot: false });
    expect(page.querySelector('input[type="file"]')).not.toBeNull();
    expect(page.querySelector('input[type="checkbox"]') !== null).toBe(there);
  });

  it('the run of the test sheets', async () => {
    const { app } = await start();
    const page = await show(AbnahmeView, { app });
    await vi.waitFor(() => expect(page.querySelector('[data-task="pub/a"]')).not.toBeNull());
    expect(page.querySelector('[data-action="run-sheets"]') !== null).toBe(there);
  });

  it('a vault is chosen everywhere, and added by its folder only where the folder is at hand', async () => {
    const { app } = await start();
    app.vaultsState.list = { active: 'main', vaults: [{ name: 'main', label: 'vault', main: true }, { name: 'b', label: 'b', main: false }] } as never;
    const page = await show(VaultsDialog, { app });
    expect(page.querySelector('ul.vaults')).not.toBeNull();
    expect(page.querySelector('.add') !== null).toBe(there);
    expect(page.querySelector('.actions .primary') !== null).toBe(there);
    // To choose and to take off the list; with the folder at hand also to change the folder of either.
    expect(page.querySelectorAll('ul.vaults button')).toHaveLength(there ? 4 : 2);
  });

  it('a calendar by its link, by its file only from a machine', async () => {
    const { app } = await start();
    const page = await show(CalendarSources, { app, known: { keyring: true, sources: [] }, open: true, onclose: () => {}, onchanged: () => {} });
    expect(page.querySelector('[data-foreign-kind="link"]')).not.toBeNull();
    expect(page.querySelector('[data-foreign-kind="file"]') !== null).toBe(there);
    expect(page.querySelector('[data-foreign-field="path"]') !== null).toBe(there);
  });
});

it('a hub that was started anew as a server takes the buttons away', async () => {
  const { app, hub } = await started(ALL);
  expect(app.machineActions).toBe(true);
  hub.localActions = [];
  app.stop();
  await app.start(null);
  expect(app.machineActions).toBe(false);
});
