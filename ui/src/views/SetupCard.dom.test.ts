// @vitest-environment jsdom
// The first start in the page, in a DOM: a new vault asked for without the name of its first area says so at the field
// and puts the focus there, and the hub is asked for nothing. The browser test of the card is the sheet
// `TESTS/sheets/first-start.sheet.lua` (the setup-hub of the sheets: a hub without a vault, which `pnpm e2e` has not).
import { flushSync, mount, tick, unmount } from 'svelte';
import { describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import SetupCard from './SetupCard.svelte';

describe('the setup card in a DOM', () => {
  it('"make it a vault" without the first area says so at the field, with the focus on it, and asks the hub nothing', async () => {
    const made = make({ token: 'tok' });
    made.hub.setupInfo = { problem: 'no_vault', install: 'installed', pickProgram: true, program: 'nvim.exe' };
    await made.app.setupState.load();
    const target = document.createElement('div');
    document.body.append(target);
    const card = mount(SetupCard, { target, props: { app: made.app } });
    try {
      flushSync();
      const box = target.querySelector<HTMLInputElement>('section[aria-labelledby=setup-vault] input[type=checkbox]')!;
      box.click();
      flushSync();
      const field = target.querySelector<HTMLInputElement>('#setup-area')!;
      const create = target.querySelector<HTMLButtonElement>('#setup-vault-create')!;
      expect(create.disabled).toBe(false);
      create.click();
      await tick();
      await tick();
      expect(field.getAttribute('aria-invalid')).toBe('true');
      expect(field.getAttribute('aria-describedby')).toBe('setup-area-error');
      expect(document.activeElement).toBe(field);
      // The page of the tests speaks German.
      expect(target.querySelector('#setup-area-error')?.textContent).toBe('Gib den Namen des Bereichs an.');
      expect(made.hub.setupCalls).toEqual(['setup']);

      // Filled, the field is right again, and the click asks the hub with the name.
      field.value = 'work';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      flushSync();
      expect(field.hasAttribute('aria-invalid')).toBe(false);
      expect(target.querySelector('#setup-area-error')).toBeNull();
      create.click();
      await tick();
      expect(made.hub.setupCalls).toEqual(['setup', 'vault work']);
    } finally {
      unmount(card);
      target.remove();
      made.app.stop();
    }
  });
});
