// @vitest-environment jsdom
// The time of a reminder in the detail: it needs a day (the engine refuses `remind_at` alone), so without a day the
// field is shut and empty; with one it shows the time, writes a new one and takes it away when it is emptied.
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import Detail from './Detail.svelte';

type Made = ReturnType<typeof make>;

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function settle(): Promise<void> {
  for (let i = 0; i < 5; i += 1) {
    await tick();
    await Promise.resolve();
    flushSync();
  }
}

async function show(fields: Record<string, unknown>) {
  const m = make({ token: 't' });
  made = m;
  m.hub.doc = snapshot([task('pub/a', { title: 'A task', etag: 'e1', ...fields } as never)]);
  await m.app.start(null);
  m.app.selectedId = 'pub/a';
  const root = document.createElement('div');
  document.body.append(root);
  mounted = mount(Detail, { target: root, props: { app: m.app } });
  flushSync();
  const time = root.querySelector<HTMLInputElement>('input[type="time"][data-field="remind_at"]')!;
  return { m, time };
}

const sent = (m: Made): string[] =>
  m.hub.sent.flatMap((r) => r.ops.map((op) => (op.op === 'set' ? `${op.id} ${JSON.stringify(op.patch)}` : op.op)));

function change(el: HTMLInputElement, value: string): void {
  el.value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the time of a reminder in the detail', () => {
  it('is shut and empty without a day, even when the file still names a time', async () => {
    const { time } = await show({ remind_at: '09:30' });
    expect(time).not.toBeNull();
    expect(time.disabled).toBe(true);
    expect(time.value).toBe('');
  });

  it('shows the time of a reminder with a day and writes a new one', async () => {
    const { m, time } = await show({ remind: '2026-12-20', remind_at: '09:30' });
    expect(time.disabled).toBe(false);
    expect(time.value).toBe('09:30');
    change(time, '14:15');
    await settle();
    expect(sent(m)).toEqual(['pub/a {"remind_at":"14:15"}']);
  });

  it('takes the time away when the field is emptied, and writes nothing for the same time', async () => {
    const { m, time } = await show({ remind: '2026-12-20', remind_at: '09:30' });
    change(time, '09:30');
    await settle();
    expect(sent(m)).toEqual([]);
    change(time, '');
    await settle();
    expect(sent(m)).toEqual(['pub/a {"remind_at":null}']);
  });

  it('gives a reminder without a time one', async () => {
    const { m, time } = await show({ remind: '2026-12-20' });
    expect(time.value).toBe('');
    change(time, '07:05');
    await settle();
    expect(sent(m)).toEqual(['pub/a {"remind_at":"07:05"}']);
  });
});
