import { afterEach, describe, expect, it, vi } from 'vitest';
import { placeholders } from './chunkTexts';
import { clockText, earOf, hearsSomething, megabytesText, soundLevel } from './recording';
import { recordingTexts } from './recordingTexts';

const tone = (loud: number): Float32Array => Float32Array.from({ length: 2048 }, (_, i) => loud * Math.sin(i / 5));

describe('how loud it is', () => {
  it('goes from nothing to all by the ear: a tenth of the amplitude is a third of the scale less', () => {
    expect(soundLevel(new Float32Array(2048))).toBe(0);
    expect(soundLevel(new Float32Array(0))).toBe(0);
    expect(soundLevel(new Float32Array(16).fill(1))).toBe(1);
    expect(soundLevel(new Float32Array(16).fill(0.1))).toBeCloseTo(2 / 3, 5);
    expect(soundLevel(new Float32Array(16).fill(0.0001))).toBe(0);
    expect(soundLevel(new Float32Array(16).fill(3))).toBe(1);
  });

  it('knows a sound from none', () => {
    expect(hearsSomething(soundLevel(tone(0.05)))).toBe(true);
    expect(hearsSomething(soundLevel(new Float32Array(2048)))).toBe(false);
  });
});

describe('the ear', () => {
  afterEach(() => vi.unstubAllGlobals());
  const stream = (tracks: number) => ({ getAudioTracks: () => Array.from({ length: tracks }) }) as unknown as MediaStream;

  it('is none without a sound to listen to, and none in a browser that cannot measure', () => {
    vi.stubGlobal('AudioContext', class {});
    expect(earOf(stream(0))).toBeNull();
    vi.stubGlobal('AudioContext', undefined);
    expect(earOf(stream(1))).toBeNull();
  });

  it('gives no level while the browser holds it, and lets go of everything', async () => {
    const close = vi.fn(() => Promise.resolve());
    let state = 'suspended';
    vi.stubGlobal(
      'AudioContext',
      class {
        get state() {
          return state;
        }
        close = close;
        createAnalyser = () => ({ fftSize: 16, getFloatTimeDomainData: (to: Float32Array) => to.fill(0.1) });
        createMediaStreamSource = () => ({ connect: () => undefined });
      },
    );
    const ear = earOf(stream(1));
    expect(ear?.level()).toBeNull();
    state = 'running';
    expect(ear?.level()).toBeCloseTo(2 / 3, 5);
    ear?.close();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('is none, and leaves nothing open, when the stream cannot be listened to', () => {
    const close = vi.fn(() => Promise.resolve());
    vi.stubGlobal(
      'AudioContext',
      class {
        close = close;
        createAnalyser = () => ({ fftSize: 16 });
        createMediaStreamSource = () => {
          throw new Error('no');
        };
      },
    );
    expect(earOf(stream(1))).toBeNull();
    expect(close).toHaveBeenCalledTimes(1);
  });
});

describe('the words', () => {
  it('writes the time as a clock and the size in the language of the page', () => {
    expect([0, 7_900, 750_000, 3_723_000, -5].map(clockText)).toEqual(['0:00', '0:07', '12:30', '1:02:03', '0:00']);
    expect(megabytesText('de', 12.34 * 1024 * 1024)).toBe('12,3 MB');
    expect(megabytesText('en', 0)).toBe('0.0 MB');
  });

  it('are the same in both languages', () => {
    for (const key of recordingTexts.keys()) {
      expect(recordingTexts.text('de', key)).not.toBe('');
      expect(placeholders(recordingTexts.text('de', key)), key).toEqual(placeholders(recordingTexts.text('en', key)));
    }
  });
});
