// @vitest-environment jsdom
import { flushSync, mount, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import CheckDialog from './CheckDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

describe('a conflict copy in the check dialog', () => {
  it('can be opened in the editor, and nothing else in the list can', async () => {
    const { app, hub } = make({ token: 't' });
    hub.doc = snapshot([task('pub/a', { etag: 'e1' })]);
    await app.start(null);
    app.stop();
    const copy = 'pub/ROADMAP/tasks/a (conflicted copy).md';
    const findings = [
      { code: 'sync-conflict', severity: 'error', area: 'pub', file: copy, message: 'a copy' },
      { code: 'slug', severity: 'warn', area: 'pub', file: 'pub/ROADMAP/tasks/B.md', message: 'not a slug' },
    ];
    hub.checkAnswers = [{ state: 'done', id: 1, result: { kind: 'tasks.check', rev: 'rev:1', findings, errors: 1, warnings: 1, tasks: 1, total: 2, truncated: false, notes: [] } }];
    await app.openChecks();
    const target = document.body.appendChild(document.createElement('div'));
    const component = mount(CheckDialog, { target, props: { app } });
    flushSync();
    const buttons = target.querySelectorAll<HTMLButtonElement>('button[data-open-copy]');
    expect(buttons).toHaveLength(1);
    buttons[0]!.click();
    await Promise.resolve();
    expect(hub.vaultCalls).toContain(`open finding ${copy}`);
    await unmount(component);
    target.remove();
  });
});
