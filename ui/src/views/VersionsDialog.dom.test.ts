// @vitest-environment jsdom
// The window "Versions": it asks at each opening, shows the build without an answer too, and an answer that comes after
// the window was closed and opened again is not shown.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { About } from '../lib/about';
import VersionsDialog from './VersionsDialog.svelte';
import { versionsDouble } from './versionsDouble.svelte';

const PIN = __BUILD__.engine.commit as string;
const doc = (git: string): About => ({
  app: 'tasks-desktop',
  version: '0.4.1',
  build: null,
  os: 'windows',
  arch: 'x86_64',
  mode: null,
  engine: { version: '0.9.0', git, nvim: '0.12.2' },
  engineProblem: null,
  marker: null,
  pinned: { engine: PIN, lib: null },
});
const asked: { answer: (doc: About) => void; fail: () => void }[] = [];
const app = versionsDouble(() => new Promise<About>((answer, no) => asked.push({ answer, fail: () => no(new Error('gone')) })));
let view: ReturnType<typeof mount>;
const text = () => document.querySelector('dialog')?.textContent ?? '';
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
  flushSync();
};

beforeEach(() => {
  // jsdom has the element but not its modal opening.
  HTMLDialogElement.prototype.showModal = vi.fn(function (this: HTMLDialogElement) {
    this.open = true;
  });
  HTMLDialogElement.prototype.close = vi.fn(function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event('close'));
  });
  asked.length = 0;
  app.versionsOpen = true;
  view = mount(VersionsDialog, { target: document.body, props: { app: app as never } });
  flushSync();
});
afterEach(() => void unmount(view));

describe('the window Versions', () => {
  it('says that it asks, then names the engine that answers', async () => {
    expect(document.querySelector('[role="status"]')?.textContent).toBe('Asking the hub ...');
    asked[0]!.answer(doc(PIN));
    await settle();
    expect(document.querySelector('[data-row="running"] code')?.textContent).toBe(PIN.slice(0, 7));
    expect(document.querySelector('[data-state="same"]')).not.toBeNull();
  });

  it('shows the build when nobody answers', async () => {
    asked[0]!.fail();
    await settle();
    expect(text()).toContain('the hub does not answer');
    expect(text()).toContain(PIN.slice(0, 7));
  });

  it('drops the answer of an earlier opening', async () => {
    app.versionsOpen = false;
    flushSync();
    app.versionsOpen = true;
    flushSync();
    expect(asked).toHaveLength(2);
    asked[0]!.answer(doc('0'.repeat(40)));
    await settle();
    expect(document.querySelector('[data-row="running"]')).toBeNull();
    asked[1]!.answer(doc(PIN));
    await settle();
    expect(document.querySelector('[data-row="running"] code')?.textContent).toBe(PIN.slice(0, 7));
  });

  it('is closed by its button', () => {
    [...document.querySelectorAll('button')].find((b) => b.textContent === 'Close')!.click();
    flushSync();
    expect(app.versionsOpen).toBe(false);
    expect(document.querySelector('dialog')?.open).toBe(false);
  });
});
