// @vitest-environment jsdom
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make } from '../lib/appDouble';
import BriefView from './BriefView.svelte';

let view: ReturnType<typeof mount> | undefined;
afterEach(async () => {
  if (view) await unmount(view);
  view = undefined;
  document.body.replaceChildren();
});

async function show(doc: unknown, on: boolean): Promise<ReturnType<typeof make>> {
  const made = make();
  made.hub.briefDoc = doc;
  await made.app.setLang('en');
  made.app.setBriefShown(on);
  view = mount(BriefView, { target: document.body, props: { app: made.app } });
  flushSync();
  await tick();
  await new Promise((done) => setTimeout(done, 0));
  flushSync();
  return made;
}

const hour = (at: number) => {
  const d = new Date(at);
  const two = (n: number) => String(n).padStart(2, '0');
  return { day: `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`, time: `${two(d.getUTCHours())}:00` };
};

describe('the short report', () => {
  it('says that it is switched off and asks nothing', async () => {
    await show(null, false);
    expect(document.querySelector('[role="status"]')?.textContent).toContain('switched off');
    expect(document.querySelector('form')).toBeNull();
  });

  it('shows the figures, the headlines and what was written, without markup of the text', async () => {
    const start = hour(Date.now() - 3_600_000);
    const end = hour(Date.now());
    await show(
      {
        kind: 'hub.brief',
        repos: [{ id: 'a', name: 'lib', counts: { feat: 2, fix: 1 }, titles: [{ at: 1, kind: 'feat', text: 'a door' }] }],
        failed: 1,
        tasks: { new: 4, done: 3 },
        files: [{ name: `${start.day}.md`, text: `tz: +00:00\n\n## ${start.time} bis ${end.time}\nZahlen: ci_red=2\nWritten <img src=x onerror=alert(1)> here.` }],
      },
      true,
    );
    const text = document.body.textContent ?? '';
    for (const said of ['lib: 3 Commits', 'a door', 'Tasks finished', 'Check runs red', 'Written', '1 repositories could not be read']) {
      expect(text).toContain(said);
    }
    expect(document.querySelector('img')).toBeNull();
  });

  it('says that the figures could not be read', async () => {
    await show(null, true);
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
  });

  it('refuses a From that is not before the To', async () => {
    const { app } = await show({ kind: 'hub.brief' }, true);
    const [from, to] = [...document.querySelectorAll<HTMLInputElement>('input[type="datetime-local"]')];
    for (const [input, value] of [
      [from, '2026-12-27T10:00'],
      [to, '2026-12-27T09:00'],
    ] as const) {
      input!.value = value;
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    }
    document.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    flushSync();
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('before');
    expect(app.briefRange).toEqual({ preset: '8h' });
  });
});
