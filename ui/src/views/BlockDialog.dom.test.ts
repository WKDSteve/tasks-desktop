// @vitest-environment jsdom
// The blocker of a card, in a DOM: "Block" without an id says so at the field, with the focus there, also when the
// field holds only the separators of a list (spaces, commas), and nothing is sent. The browser test is
// `ui/e2e/form-errors-rest.spec.ts`.
import { flushSync, mount, tick, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import BlockDialog from './BlockDialog.svelte';

HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
  this.dispatchEvent(new Event('close'));
};

describe('the blocker dialog in a DOM', () => {
  it.each([[''], [' , ']])('"Block" with %j says the missing blocker at the field, with the focus on it', async (typed) => {
    const made = make({ token: 'tok' });
    const target = document.createElement('div');
    document.body.append(target);
    const dialog = mount(BlockDialog, { target, props: { app: made.app } });
    try {
      made.app.blocking = { id: 'pub/a' };
      flushSync();
      const field = target.querySelector<HTMLInputElement>('input[list="block-choices"]')!;
      field.value = typed;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      flushSync();
      const block = target.querySelector<HTMLButtonElement>('button[type=submit]')!;
      expect(block.disabled).toBe(false);
      block.click();
      await tick();
      await tick();
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.getAttribute('aria-describedby')).toBe('block-missing');
      expect(document.activeElement).toBe(field);
      expect(target.querySelector('#block-missing')?.textContent).toBe('Gib die ID der Task an, die sie blockiert.');
      // Still asked: nothing was confirmed.
      expect(made.app.blocking).toEqual({ id: 'pub/a' });
    } finally {
      unmount(dialog);
      target.remove();
      made.app.stop();
    }
  });
});
