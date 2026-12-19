// @vitest-environment jsdom
// The state behind "a form sent incomplete says so at the field": which form was tried, whether its field is still
// empty, and the focus on the first field that says it is wrong once the page has drawn the error.
import { flushSync } from 'svelte';
import { describe, expect, it } from 'vitest';
import { Incomplete, invalidAttrs } from './incomplete.svelte';

describe('invalidAttrs', () => {
  it('names the message and says invalid only while the field is wrong', () => {
    expect(invalidAttrs(true, 'x-error')).toEqual({ 'aria-invalid': 'true', 'aria-describedby': 'x-error' });
    expect(invalidAttrs(false, 'x-error')).toEqual({ 'aria-invalid': undefined, 'aria-describedby': undefined });
  });
});

describe('Incomplete', () => {
  it('counts a form as missing only after it was sent, and only while its value is blank', () => {
    const forms = new Incomplete<'a' | 'b'>();
    expect(forms.missing('a', '')).toBe(false);
    forms.tried = 'a';
    expect(forms.missing('a', '  ')).toBe(true);
    expect(forms.missing('a', 'x')).toBe(false);
    expect(forms.missing('b', '')).toBe(false);
  });

  it('puts the focus on the first wrong field of the root once it is drawn, not on one outside it', async () => {
    document.body.innerHTML =
      '<input id="outside" aria-invalid="true"><div id="root"><input id="ok"><input id="first"><input id="second" aria-invalid="true"></div>';
    const root = document.getElementById('root');
    const first = document.getElementById('first') as HTMLInputElement;
    const forms = new Incomplete<'a'>();
    // The component marks the field when `tried` says so: here by hand, as the template would after the tick.
    const shown = forms.show(root, 'a');
    expect(forms.tried).toBe('a');
    first.setAttribute('aria-invalid', 'true');
    await shown;
    expect(document.activeElement).toBe(first);
    document.body.innerHTML = '';
  });

  it('forgets a form once it was written, but not another one', () => {
    const forms = new Incomplete<'a' | 'b'>();
    forms.tried = 'a';
    forms.reset('b');
    expect(forms.tried).toBe('a');
    forms.reset('a');
    expect(forms.tried).toBe(null);
    forms.tried = 'b';
    forms.reset();
    expect(forms.tried).toBe(null);
  });

  it('is not read by an effect that resets it: a form sent incomplete stays so until the effect has a reason to run', () => {
    const forms = new Incomplete<'a'>();
    let runs = 0;
    const stop = $effect.root(() => {
      $effect(() => {
        runs += 1;
        forms.reset('a');
      });
    });
    flushSync();
    forms.tried = 'a';
    flushSync();
    expect(forms.tried).toBe('a');
    expect(runs).toBe(1);
    stop();
  });
});
