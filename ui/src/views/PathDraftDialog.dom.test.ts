// @vitest-environment jsdom
// The dialog "Path from a draft" in a DOM: the draft is first a trial run (nothing written), the findings are plain text
// with their line and a click selects the line, the path is made only for the text the probe passed, a draft above the
// limit is never sent, and the engine's words are never taken as HTML.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PATH_DRAFT_MAX } from '../lib/api';
import { make, snapshot } from '../lib/appDouble';
import type { Result } from '../lib/contract';
import PathDraftDialog from './PathDraftDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

type Made = ReturnType<typeof make>;
const CAPS = ['paths', 'path_from_draft'];
const DRAFT = '---\ntitle: X\n---\n# One\n- [ ] a\n';

const answer = (entry: Record<string, unknown>, dry: boolean): Result =>
  ({ kind: 'tasks.result', ok: true, dry_run: dry, results: [{ n: 1, op: 'path_from_draft', ok: true, changed_ids: [], ...entry }] }) as unknown as Result;
const passed = (dry: boolean): Result =>
  answer({ outcome: dry ? 'would_create' : 'created', id: 'learn/x', file: 'learn/ROADMAP/paths/x.md', renamed: false, draft: { findings: [], hints: [], tasks: [] } }, dry);
const blocked = (): Result =>
  answer(
    {
      outcome: 'blocked',
      draft: {
        findings: [{ line: 2, code: 'bad-title', severity: 'error', message: '<img src=x onerror=alert(1)> no title' }],
        hints: [],
        tasks: [],
      },
    },
    true,
  );

let mounted: ReturnType<typeof mount>[] = [];

async function settle(ms = 0): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await tick();
    await new Promise((r) => setTimeout(r, ms));
    flushSync();
  }
}

async function boot(caps = CAPS): Promise<Made> {
  const m = make({ token: 't', now: new Date('2026-12-23T10:00:00').getTime() });
  m.hub.capabilities = caps;
  m.hub.doc = snapshot([]);
  await m.app.start(null);
  return m;
}

async function show(m: Made): Promise<HTMLElement> {
  m.app.openPathDraft();
  const root = document.createElement('div');
  document.body.append(root);
  mounted.push(mount(PathDraftDialog, { target: root, props: { app: m.app } }));
  await settle();
  return root;
}

function type(root: HTMLElement, text: string): HTMLTextAreaElement {
  const field = root.querySelector<HTMLTextAreaElement>('[data-path-draft-text]')!;
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  return field;
}

afterEach(() => {
  for (const x of mounted) void unmount(x);
  mounted = [];
  document.body.innerHTML = '';
});

describe('a path from a draft', () => {
  it('is offered only where the engine has it, and never on a read-only hub', async () => {
    const without = await boot(['paths']);
    expect(without.app.canPathDraft).toBe(false);
    without.app.openPathDraft();
    expect(without.app.pathDraftOpen).toBe(false);
    expect((await boot()).app.canPathDraft).toBe(true);
  });

  it('probes first, writes nothing, and makes the path only for the text the probe passed', async () => {
    const m = await boot();
    m.hub.ops_queue = [passed(true), passed(false)];
    const root = await show(m);
    type(root, DRAFT);
    await settle(150);
    expect(m.hub.sent).toHaveLength(1);
    expect(m.hub.sent[0]!.dry_run).toBe(true);
    expect(m.hub.sent[0]!.ops[0]).toMatchObject({ op: 'path_from_draft', text: DRAFT });
    expect(root.querySelector('[data-path-draft-passed]')).not.toBeNull();

    root.querySelector<HTMLButtonElement>('[data-path-draft-create]')!.click();
    await settle();
    expect(m.hub.sent).toHaveLength(2);
    expect(m.hub.sent[1]!.dry_run).toBeFalsy();
    expect(m.hub.sent[1]!.ops[0]).toMatchObject({ op: 'path_from_draft', text: DRAFT });
    expect(root.querySelector('[data-path-draft-done]')).not.toBeNull();
  });

  it('keeps the button shut for a text the engine has not passed, however fast it is edited', async () => {
    const m = await boot();
    m.hub.ops_queue = [passed(true)];
    const root = await show(m);
    type(root, DRAFT);
    await settle(150);
    const create = root.querySelector<HTMLButtonElement>('[data-path-draft-create]')!;
    expect(create.disabled).toBe(false);
    type(root, DRAFT + 'more\n');
    flushSync();
    expect(create.disabled).toBe(true);
    create.click();
    await settle();
    expect(m.hub.sent.filter((r) => !r.dry_run)).toHaveLength(0);
  });

  it('lays out findings as text with their line, and a click selects that line in the field', async () => {
    const m = await boot();
    m.hub.ops_queue = [blocked()];
    const root = await show(m);
    const field = type(root, DRAFT);
    await settle(150);
    const finding = root.querySelector<HTMLButtonElement>('[data-path-draft-finding="bad-title"]')!;
    expect(finding.textContent).toMatch(/(Line|Zeile) 2/);
    expect(finding.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(root.querySelector('img')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-path-draft-create]')!.disabled).toBe(true);
    finding.click();
    await settle();
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe('title: X');
  });

  it('never sends a draft above the limit and says so', async () => {
    const m = await boot();
    const root = await show(m);
    type(root, 'a'.repeat(PATH_DRAFT_MAX + 1));
    await settle(150);
    expect(m.hub.sent).toHaveLength(0);
    expect(root.querySelector('[data-path-draft-large]')).not.toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[data-path-draft-create]')!.disabled).toBe(true);
  });

  function pick(root: HTMLElement, file: { size: number; text: () => Promise<string> }): HTMLInputElement {
    const input = root.querySelector<HTMLInputElement>('[data-path-draft-file]')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true });
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return input;
  }

  it('takes a file with Windows line ends and a click on a finding selects exactly its line', async () => {
    const m = await boot();
    const lines = ['---', 'title: X', '---', '', '- [ ] bad point', '- [ ] fine'];
    const crlf = lines.join('\r\n') + '\r\n';
    m.hub.ops_queue = [
      answer({ outcome: 'blocked', draft: { findings: [{ line: 5, code: 'bad', severity: 'error', message: 'wrong' }], hints: [], tasks: [] } }, true),
    ];
    const root = await show(m);
    pick(root, { size: crlf.length, text: async () => crlf });
    await settle(150);
    expect(m.hub.sent[0]!.ops[0]).toMatchObject({ text: lines.join('\n') + '\n' });
    const field = root.querySelector<HTMLTextAreaElement>('[data-path-draft-text]')!;
    root.querySelector<HTMLButtonElement>('[data-path-draft-finding="bad"]')!.click();
    await settle();
    expect(field.value.slice(field.selectionStart, field.selectionEnd)).toBe('- [ ] bad point');
  });

  it('forgets the picked file so the same file picked again after a correction is read again', async () => {
    const m = await boot();
    const root = await show(m);
    let body = 'first\n';
    const file = { size: 6, text: async () => body };
    // a real file field holds the name of the file picked; the page must empty it, or the same file raises no `change`
    const input = root.querySelector<HTMLInputElement>('[data-path-draft-file]')!;
    let held = 'draft.md';
    Object.defineProperty(input, 'value', { get: () => held, set: (v: string) => (held = v), configurable: true });
    pick(root, file);
    await settle();
    expect(held).toBe('');
    expect(root.querySelector<HTMLTextAreaElement>('[data-path-draft-text]')!.value).toBe('first\n');
    body = 'second\n';
    pick(root, file);
    await settle();
    expect(root.querySelector<HTMLTextAreaElement>('[data-path-draft-text]')!.value).toBe('second\n');
  });

  it('does not read a file above the limit and says a failed read, with no unhandled rejection', async () => {
    const m = await boot();
    const root = await show(m);
    const read = vi.fn(async () => 'x');
    pick(root, { size: PATH_DRAFT_MAX + 1, text: read });
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(root.querySelector('[data-path-draft-file-problem]')).not.toBeNull();
    pick(root, { size: 3, text: async () => Promise.reject(new Error('gone')) });
    await settle();
    expect(root.querySelector('[data-path-draft-file-problem]')).not.toBeNull();
    expect(root.querySelector<HTMLTextAreaElement>('[data-path-draft-text]')!.value).toBe('');
  });

  it('locks the field and the area while the path is being made, and makes it once', async () => {
    const m = await boot();
    m.hub.ops_queue = [passed(true)];
    const root = await show(m);
    type(root, DRAFT);
    await settle(150);
    let finish: (r: Result | null) => void = () => undefined;
    const made = vi.spyOn(m.app, 'createPathDraft').mockImplementation(() => new Promise<Result | null>((resolve) => (finish = resolve)));
    const create = root.querySelector<HTMLButtonElement>('[data-path-draft-create]')!;
    create.click();
    await settle();
    expect(root.querySelector<HTMLTextAreaElement>('[data-path-draft-text]')!.disabled).toBe(true);
    expect(root.querySelector<HTMLSelectElement>('[data-path-draft-area]')!.disabled).toBe(true);
    expect(create.disabled).toBe(true);
    create.click();
    await settle(150);
    expect(made).toHaveBeenCalledTimes(1);
    finish(passed(false));
    await settle();
    expect(root.querySelector('[data-path-draft-done]')).not.toBeNull();
  });

  it('shows hidden and reordering characters of a finding as marks, never raw', async () => {
    const m = await boot();
    m.hub.ops_queue = [
      answer({ outcome: 'blocked', draft: { findings: [{ line: 1, code: 'bad', severity: 'error', message: 'quoted \u202Eevil\u200B text' }], hints: [{ line: 1, code: 'h', severity: 'info', message: 'hint \u202Ex' }], tasks: [] } }, true),
    ];
    const root = await show(m);
    type(root, DRAFT);
    await settle(150);
    const said = root.textContent!;
    expect(said).not.toContain('\u202E');
    expect(said).not.toContain('\u200B');
    expect(said).toContain('quoted');
  });
});
