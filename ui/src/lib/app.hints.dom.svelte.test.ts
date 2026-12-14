// @vitest-environment jsdom
// The explanations come after the first paint (`App.loadHints`): every word drawn reads `app.lang`, and `lang` reads a
// count that goes up when they are there, so what was drawn with an empty hint is drawn once more with its text.
import { flushSync } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from './appDouble';

let made: ReturnType<typeof make> | undefined;
afterEach(() => {
  made?.app.stop();
  made = undefined;
});

describe('the explanations after the first paint', () => {
  it('draws again what reads the language once they are loaded', async () => {
    made = make({ token: 't' });
    const app = made.app;
    let runs = 0;
    const stop = $effect.root(() => {
      $effect(() => {
        void app.lang;
        runs += 1;
      });
    });
    flushSync();
    expect(runs).toBe(1);
    app.loadHints();
    await new Promise((r) => setTimeout(r, 0));
    flushSync();
    expect(runs).toBe(2);
    stop();
  });
});
