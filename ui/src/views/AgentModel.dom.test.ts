// @vitest-environment jsdom
// The hand-over window says which model the task recommends, or that it recommends none; with an engine without the
// field it says nothing of a model.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import AgentDialog from './AgentDialog.svelte';

let drop: (() => void) | undefined;
afterEach(() => {
  drop?.();
  drop = undefined;
  document.body.replaceChildren();
});

async function said(capabilities: string[], model?: string): Promise<string | undefined> {
  // jsdom has no modal dialog.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  const m = make({ token: 't' });
  m.hub.capabilities = capabilities;
  m.hub.doc = snapshot([task('pub/a', { etag: 'e1', model })]);
  await m.app.start(null);
  await m.app.setLang('en');
  m.app.agentFor = 'pub/a';
  const root = document.createElement('div');
  document.body.append(root);
  const view = mount(AgentDialog, { target: root, props: { app: m.app } });
  flushSync();
  drop = () => {
    void unmount(view);
    m.app.stop();
  };
  return root.querySelector('[data-agent-model]')?.textContent ?? undefined;
}

describe('the recommended model in the hand-over window', () => {
  it('is named, or said to be none', async () => {
    expect(await said(['ops', 'task_model'], 'opus')).toBe('Recommended model: opus. It goes with the task.');
    drop?.();
    document.body.replaceChildren();
    expect(await said(['ops', 'task_model'])).toBe('The task recommends no model.');
  });

  it('is not spoken of by an engine without the field', async () => {
    expect(await said(['ops'], 'opus')).toBeUndefined();
  });
});
