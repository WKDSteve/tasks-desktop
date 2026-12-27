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

  it('shows the machines, the versions and the decisions measured, not what the texts say of them', async () => {
    const start = hour(Date.now() - 3_600_000);
    const end = hour(Date.now());
    const made = make();
    made.hub.machinesDoc = {
      kind: 'tasks.machines',
      total: 3,
      machines: [{ name: 'alpha-pc', finished: 2, claims: [{ id: 'a/one', title: 'the first', by: 'chat' }] }],
      unknown: { finished: 1, claims: [] },
    };
    const inside = new Date(Date.now() - 600_000).toISOString();
    made.hub.decisionsDoc = {
      kind: 'tasks.decisions',
      items: [
        { id: 'd1', title: 'kept the cache', by: 'chat', decided: inside },
        { id: 'd2', title: 'long ago', by: 'chat', decided: '2020-01-01T10:00:00+00:00' },
      ],
    };
    made.hub.briefDoc = {
      kind: 'hub.brief',
      releases: [{ id: 'a', repo: 'lib', tag: 'v1.2.0', at: Math.floor(Date.now() / 1000) - 60 }],
      files: [{ name: `${start.day}.md`, text: `tz: +00:00\n\n## ${start.time} bis ${end.time}\nZahlen: releases=7 decisions=9 ci_red=2\nText.` }],
    };
    await made.app.setLang('en');
    made.app.setBriefShown(true);
    view = mount(BriefView, { target: document.body, props: { app: made.app } });
    for (let i = 0; i < 4; i += 1) {
      flushSync();
      await tick();
      await new Promise((done) => setTimeout(done, 0));
    }
    flushSync();
    const text = document.body.textContent ?? '';
    for (const said of ['alpha-pc', 'finished: 2', 'the first', 'unknown machine', 'Releases (1)', 'v1.2.0', 'Decisions (1)', 'kept the cache', 'Check runs red']) {
      expect(text).toContain(said);
    }
    expect(text).not.toContain('long ago');
    const fromTexts = [...document.querySelectorAll('h4')].find((h) => h.textContent === 'From the hourly texts')!.nextElementSibling!;
    expect(fromTexts.textContent).not.toMatch(/Releases|Decisions/);
  });

  it('believes the texts where nothing is found, and asks whose another address is', async () => {
    const at = new Date(Date.now() - 1_800_000).toISOString();
    const made = make();
    made.hub.decisionsDoc = { kind: 'tasks.decisions', items: [] };
    made.hub.briefDoc = {
      kind: 'hub.brief',
      releases: [],
      rolling: [{ id: 'a', repo: 'lib', tag: 'latest', at: Math.floor(Date.now() / 1000) - 60 }],
      others: [{ address: 'b@example.org', commits: 3 }],
      files: [{ name: `${at.slice(0, 10)}.md`, text: `tz: +00:00\n\n## ${at.slice(11, 16)} bis ${new Date().toISOString().slice(11, 16)}\nZahlen: releases=1 decisions=8\nText.` }],
    };
    const said: [string, boolean][] = [];
    made.hub.setBriefMine = async (address, mine) => void said.push([address, mine]);
    await made.app.setLang('en');
    made.app.setBriefShown(true);
    view = mount(BriefView, { target: document.body, props: { app: made.app } });
    for (let i = 0; i < 4; i += 1) {
      flushSync();
      await tick();
      await new Promise((done) => setTimeout(done, 0));
    }
    flushSync();
    const text = document.body.textContent ?? '';
    // A section of its own, set like the others.
    expect([...document.querySelectorAll('h3')].map((h) => h.textContent)).toContain('Rolling builds (1)');
    for (const part of ['Releases (1, per the hourly texts)', 'Decisions (8, per the hourly texts)', 'Rolling builds (1)', '3 commits of another address not counted']) {
      expect(text).toContain(part);
    }
    [...document.querySelectorAll('button')].find((button) => button.textContent === 'is mine')!.click();
    expect(said).toEqual([['b@example.org', true]]);
  });

  it('bounds the claims and decisions, says unread tags, and takes a hub without releases', async () => {
    const claims = Array.from({ length: 7 }, (_, i) => ({ id: `a/c${i}`, title: `claim number ${i}`, by: 'chat' }));
    const inside = new Date(Date.now() - 600_000).toISOString();
    const items = Array.from({ length: 23 }, (_, i) => ({ id: `d${i}`, title: `decision number ${i}`, by: 'chat', decided: inside }));
    const run = async (brief: object) => {
      const made = make();
      made.hub.machinesDoc = { kind: 'tasks.machines', total: 0, machines: [{ name: 'alpha-pc', finished: 0, claims }], unknown: { finished: 0, claims: [] } };
      made.hub.decisionsDoc = { kind: 'tasks.decisions', items };
      made.hub.briefDoc = { kind: 'hub.brief', ...brief };
      await made.app.setLang('en');
      made.app.setBriefShown(true);
      view = mount(BriefView, { target: document.body, props: { app: made.app } });
      for (let i = 0; i < 4; i += 1) {
        flushSync();
        await tick();
        await new Promise((done) => setTimeout(done, 0));
      }
      flushSync();
      const text = document.body.textContent ?? '';
      await unmount(view);
      view = undefined;
      document.body.replaceChildren();
      return text;
    };
    const text = await run({ releases: [], releases_unread: 2 });
    for (const said of ['claim number 4', 'and 2 more', 'decision number 19', 'and 3 more', 'Decisions (23)', 'The tags of 2 repositories could not be read.']) {
      expect(text).toContain(said);
    }
    expect(text).not.toContain('claim number 5');
    expect(text).not.toContain('decision number 20');
    expect(text.indexOf('What was written')).toBeLessThan(text.indexOf('Machines'));
    const older = await run({ repos: [] });
    expect(older).toContain('What was written');
    expect(older).not.toContain('Releases');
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
