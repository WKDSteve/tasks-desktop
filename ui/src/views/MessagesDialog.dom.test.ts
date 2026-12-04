// @vitest-environment jsdom
// The dialog Recent messages in a DOM: every message the page shows is noted (the newest first, at most 20), with its
// time and whether it was an error; the list can be emptied, and it offers no way back (Undo stays with the toast).
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { MESSAGE_LOG_SIZE } from '../lib/app.svelte';
import { make } from '../lib/appDouble';
import MessagesDialog from './MessagesDialog.svelte';

// jsdom has no modal dialog
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '');
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open');
};

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

afterEach(async () => {
  if (mounted) await unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await tick();
    flushSync();
  }
}

async function dialog(): Promise<{ m: ReturnType<typeof make>; root: HTMLElement }> {
  const m = make({ prefs: new Map([['tasks-desktop.lang', 'en']]) });
  made = m;
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(MessagesDialog, { target: root, props: { app: m.app } });
  await settle();
  return { m, root };
}

describe('the history of the messages', () => {
  it('notes every message shown, the newest first, and keeps the last 20', () => {
    const m = make();
    made = m;
    expect(m.app.messageLog).toEqual([]);
    m.app.say('ok', 'write.saved');
    m.app.dismissToast();
    m.app.say('error', 'write.failed', { code: 'x' });
    expect(m.app.messageLog.map((x) => x.kind)).toEqual(['error', 'ok']);
    expect(m.app.messageLog[0]!.text).toBe(m.app.toast!.text);
    for (let i = 0; i < 30; i += 1) m.app.say('ok', 'write.saved');
    expect(m.app.messageLog).toHaveLength(MESSAGE_LOG_SIZE);
    expect(m.app.messageLog.some((x) => x.kind === 'error')).toBe(false);
  });

  it('shows them with time and kind, says when there is none, and is emptied by its button', async () => {
    const { m, root } = await dialog();
    m.app.openMessages();
    await settle();
    expect(root.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(root.querySelector('[data-testid="messages-none"]')).not.toBeNull();
    m.app.say('error', 'write.failed', { code: 'x' });
    m.app.say('ok', 'write.saved');
    await settle();
    const items = [...root.querySelectorAll('ol li')];
    expect(items.map((li) => li.getAttribute('data-message-kind'))).toEqual(['ok', 'error']);
    expect(items[1]!.textContent).toContain('Error');
    expect(items[1]!.querySelector('time')?.getAttribute('datetime')).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    // no way back here: Undo stays with the toast
    expect([...root.querySelectorAll('ol button')]).toEqual([]);
    root.querySelector<HTMLButtonElement>('[data-testid="messages-clear"]')!.click();
    await settle();
    expect(m.app.messageLog).toEqual([]);
    expect(root.querySelector('[data-testid="messages-none"]')).not.toBeNull();
    expect(m.app.toast?.kind).toBe('ok');
  });
});
