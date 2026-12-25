// @vitest-environment jsdom
// A recording that runs in the attach bar: the time, the level and the size it shows, what it warns of, and that all of
// it ends with the recording. The recorder, the microphone and the measuring are doubles: jsdom has none of them.
import { flushSync, mount, unmount } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import { task } from '../lib/fixtures';
import AttachBar from './AttachBar.svelte';

const MB = 1024 * 1024;
let loud = 0;
let tracks: { stop: ReturnType<typeof vi.fn> }[] = [];
let closed = 0;
let recorder: FakeRecorder | undefined;

class FakeRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  slice: number | undefined;
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    recorder = this;
  }
  start(slice?: number): void {
    this.state = 'recording';
    this.slice = slice;
  }
  stop(): void {
    this.state = 'inactive';
    this.onstop?.();
  }
  /** A piece of `size` bytes, without making them. */
  give(size: number): void {
    const data = new Blob(['x']);
    Object.defineProperty(data, 'size', { value: size });
    this.ondataavailable?.({ data });
    flushSync();
  }
}

let mounted: ReturnType<typeof mount> | undefined;
let made: ReturnType<typeof make> | undefined;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] });
  loud = 0.2;
  closed = 0;
  tracks = [{ stop: vi.fn() }];
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      close = () => {
        closed += 1;
        return Promise.resolve();
      };
      createAnalyser = () => ({ fftSize: 16, getFloatTimeDomainData: (to: Float32Array) => to.fill(loud) });
      createMediaStreamSource = () => ({ connect: () => undefined });
    },
  );
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => Promise.resolve({ getTracks: () => tracks, getAudioTracks: () => tracks }) },
  });
});

afterEach(() => {
  if (mounted) void unmount(mounted);
  made?.app.stop();
  mounted = undefined;
  made = undefined;
  Reflect.deleteProperty(navigator, 'mediaDevices');
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

async function bar() {
  made = make({ token: 't' });
  made.hub.doc = snapshot([task('pub/x', { etag: 'e1' })]);
  await made.app.start(null);
  made.app.setLang('en');
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(AttachBar, { target, props: { app: made.app, id: 'pub/x' } });
  flushSync();
  return { target, app: made.app };
}

async function choose(target: HTMLElement, menu: string, label: string): Promise<void> {
  target.querySelector<HTMLElement>(`details[data-choice="${menu}"] summary`)?.click();
  flushSync();
  const entry = [...document.querySelectorAll('button')].find((b) => b.textContent?.includes(label));
  if (!entry) throw new Error(`no entry ${label}`);
  entry.click();
}

async function record(): Promise<HTMLElement> {
  const { target } = await bar();
  await choose(target, 'audio', 'Record with the microphone');
  await vi.waitFor(() => {
    flushSync();
    expect(target.querySelector('[data-recording]')).not.toBeNull();
  });
  return target;
}

const pass = (ms: number): void => {
  vi.advanceTimersByTime(ms);
  flushSync();
};
const warning = (at: HTMLElement): string | null => at.querySelector('[role="alert"][data-recording-warning]')?.getAttribute('data-recording-warning') ?? null;

describe('a screenshot', () => {
  it('that finds no screen says so, and names no camera', async () => {
    Object.assign(navigator.mediaDevices, { getDisplayMedia: () => Promise.reject(Object.assign(new Error('none'), { name: 'NotFoundError' })) });
    const { target, app } = await bar();
    await choose(target, 'image', 'Take a screenshot');
    await vi.waitFor(() => expect(app.toast?.text).toBe('No screen or window was found: nothing was taken.'));
  });
});

describe('a recording that runs', () => {
  it('shows its time, its level and its size, each with a name, and nothing of it is read out all the while', async () => {
    const page = await record();
    pass(7_300);
    const time = page.querySelector('[data-recording-time]');
    expect(time?.textContent).toBe('0:07');
    expect(time?.getAttribute('role')).toBe('timer');
    expect(time?.getAttribute('aria-label')).toBeTruthy();
    const meter = page.querySelector('meter');
    expect(meter?.getAttribute('aria-label')).toBeTruthy();
    expect(meter?.value).toBeGreaterThan(0.5);
    expect(page.querySelector('[data-recording]')?.closest('[role="status"], [aria-live]')).toBeNull();
    // one status in the group: the one that says what is being recorded
    expect(page.querySelector('[data-recording]')?.parentElement?.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(warning(page)).toBeNull();

    expect(recorder?.slice, 'the pieces come while it runs').toBeGreaterThan(0);
    recorder?.give(1.5 * MB);
    recorder?.give(1 * MB);
    expect(page.querySelector('[data-recording-size]')?.textContent).toBe('2.5 MB');
    // a new piece does not start the clock anew
    pass(1_000);
    expect(time?.textContent).toBe('0:08');
  });

  it('asks whether the microphone is muted when nothing has arrived for a while, and stops asking at the first sound', async () => {
    loud = 0;
    const page = await record();
    pass(4_000);
    expect(warning(page)).toBeNull();
    pass(2_000);
    expect(warning(page)).toBe('rec.silent');
    loud = 0.2;
    pass(200);
    expect(warning(page)).toBeNull();
    // a pause in the talk later is none of its business
    loud = 0;
    pass(20_000);
    expect(warning(page)).toBeNull();
  });

  it('says before 100 MB that the file gets too large for GitHub, and says it is once it is', async () => {
    const page = await record();
    recorder?.give(89 * MB);
    expect(warning(page)).toBeNull();
    recorder?.give(2 * MB);
    expect(warning(page)).toBe('rec.nearly_large');
    recorder?.give(9 * MB);
    expect(warning(page)).toBe('rec.large');
  });

  it('ends with the recording: discarded, the microphone and the measuring are let go of', async () => {
    const page = await record();
    pass(1_000);
    [...page.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Discard')?.click();
    flushSync();
    expect(page.querySelector('[data-recording]')).toBeNull();
    expect(tracks[0]?.stop).toHaveBeenCalled();
    expect(closed).toBe(1);
  });
});
