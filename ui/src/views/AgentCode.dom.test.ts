// @vitest-environment jsdom
// "With files of repositories" in a DOM: no file is chosen by itself, a refused one cannot be, only what was ticked goes
// (with the digest it was shown with) to a local model, the answer stands there as plain text, and a closed window ends
// the job. Every name is invented; no model is asked.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { ApiError, type AgentFiles } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import AgentDialog from './AgentDialog.svelte';

type Made = ReturnType<typeof make>;
let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

const FILES: AgentFiles = {
  files: [
    { repo: 'app', file: 'src/a.rs', ok: true, bytes: 2048, sha256: 'sha256:a' },
    { repo: 'app', file: 'src/b.rs', ok: true, bytes: 25, sha256: 'sha256:b' },
    { repo: 'app', file: '.env', ok: false, why: 'denied' },
  ],
  models: [{ id: 'qwen3:8b', name: 'Qwen 3' }],
};

async function settle(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await tick();
    flushSync();
    await new Promise((r) => setTimeout(r, 0));
  }
}
async function show(files: AgentFiles | ApiError = FILES): Promise<{ m: Made; root: HTMLElement }> {
  // jsdom has no modal dialog.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  const m = make({ token: 't' });
  made = m;
  m.hub.codeFiles = files;
  m.hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
  await m.app.start(null);
  await m.app.setLang('en');
  m.app.agentFor = 'pub/a';
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(AgentDialog, { target: root, props: { app: m.app } });
  await settle();
  button(root, 'With files of repositories').click();
  await settle();
  return { m, root };
}
const button = (root: HTMLElement, text: string): HTMLButtonElement =>
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes(text))!;
const boxes = (root: HTMLElement): HTMLInputElement[] => [...root.querySelectorAll<HTMLInputElement>('fieldset input[type=checkbox]')];
const SEND = 'Give to the local model';

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  document.body.replaceChildren();
});

describe('files of repositories for a local model', () => {
  it('ticks nothing by itself, offers no refused file and says why it does not go', async () => {
    const { m, root } = await show();
    expect(boxes(root).map((b) => [b.value, b.checked])).toEqual([
      ['app/src/a.rs', false],
      ['app/src/b.rs', false],
    ]);
    expect(root.textContent).toMatch(/0\.1\sKiB/);
    expect(root.textContent).toContain('app/.env');
    expect(root.textContent).toContain('its name is on the deny list');
    expect(root.textContent).toContain('No file chosen yet.');
    expect(button(root, SEND).disabled).toBe(true);
    button(root, SEND).click();
    await settle();
    expect(m.hub.codeSent).toEqual([]);
  });

  it('sends what was ticked with its digest, shows the answer as text and keeps no job', async () => {
    const { m, root } = await show();
    boxes(root)[0]!.click();
    await settle();
    expect(root.textContent).toMatch(/1 file\(s\), 2\sKiB, with the task to Qwen 3 on this machine/);
    m.hub.codeState = { status: 'done', answer: '<img src=x onerror=alert(1)> **Look** at a\u202e.', cut: true, left: false };
    button(root, SEND).click();
    await settle();
    expect(m.hub.codeSent).toEqual([{ id: 'pub/a', model: 'qwen3:8b', files: [{ repo: 'app', file: 'src/a.rs', sha256: 'sha256:a' }] }]);
    expect(root.querySelector('pre')?.textContent).toBe('<img src=x onerror=alert(1)> **Look** at a⟦U+202E⟧.');
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('The answer was longer');
    button(root, 'Close').click();
    await settle();
    expect(m.app.agentFor).toBeNull();
    expect(m.hub.codeDropped).toEqual([]);
  });

  it('ends the job when the window closes, and by "Stop"', async () => {
    const { m, root } = await show();
    boxes(root)[1]!.click();
    await settle();
    button(root, SEND).click();
    await settle();
    expect(root.textContent).toContain('The model is working on it');
    button(root, 'Stop').click();
    await settle();
    expect(m.hub.codeDropped).toHaveLength(1);
    expect(boxes(root)).toHaveLength(2);
    button(root, SEND).click();
    await settle();
    m.app.closeAgent();
    await settle();
    expect(m.hub.codeDropped).toHaveLength(2);
  });

  it('says a refusal, reads the files anew and ticks none of them', async () => {
    const { m, root } = await show();
    m.hub.codeRefusal = new ApiError(409, 'file_changed', 'app/src/a.rs changed since you looked; nothing was sent');
    boxes(root)[0]!.click();
    await settle();
    button(root, SEND).click();
    await settle();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('changed since you looked');
    expect(boxes(root).some((b) => b.checked)).toBe(false);
  });

  it('offers no way to send without a local model', async () => {
    const { root } = await show({ files: FILES.files, models: [] });
    boxes(root)[0]!.click();
    await settle();
    expect(root.textContent).toContain('Without a local model no file is sent.');
    expect(button(root, SEND).disabled).toBe(true);
  });
});
