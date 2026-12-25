import { describe, expect, it } from 'vitest';
import { askFor, hasRecordingLink, isRecording, isSound, recordingName } from './recordings';

describe('the recordings of a container', () => {
  it('knows a recording below assets/ by its kind of file', () => {
    expect(isRecording('assets/videos/weekly.webm')).toBe(true);
    expect(isRecording('assets/my talk (1).mp4')).toBe(true);
    expect(isRecording('assets/a.MP3')).toBe(true);
    for (const no of [undefined, '', 'assets/a.png', 'assets/a.pdf', 'videos/a.webm', 'assets/../a.webm', 'assets/a#1.webm', 'assets/a.mp4#1.mp4', 'assets/a.mp4#t=5', 'assets/a.mp4?x=1.webm', 'https://example.org/a.webm']) {
      expect(isRecording(no), String(no)).toBe(false);
    }
  });

  it('names a recording by its file', () => {
    expect(recordingName('assets/videos/weekly.webm')).toBe('weekly.webm');
    expect(recordingName('weekly.webm')).toBe('weekly.webm');
  });

  it('finds a link to a recording in a text, and only that', () => {
    expect(hasRecordingLink('Agreed at [05:12](assets/videos/weekly.webm#t=312).')).toBe(true);
    expect(hasRecordingLink('see [it](<assets/my talk.webm#t=3>)')).toBe(true);
    expect(hasRecordingLink('see [it](assets/my%20talk.webm)')).toBe(true);
    expect(hasRecordingLink('')).toBe(false);
    expect(hasRecordingLink('plain text with assets/videos/weekly.webm in it')).toBe(false);
    expect(hasRecordingLink('![a](assets/a.png) and [b](https://example.org/a.webm#t=3)')).toBe(false);
    expect(hasRecordingLink('[x](assets/a.webm#t=%)')).toBe(false);
  });

  it('knows a sound by its ending; an ending that may hold a picture keeps the picture', () => {
    for (const file of ['assets/a.wav', 'assets/a.MP3', 'assets/x/a.m4a', 'assets/a.flac', 'assets/a.opus', 'assets/a.oga']) expect(isSound(file), file).toBe(true);
    for (const file of ['assets/a.webm', 'assets/a.mp4', 'assets/a.ogg', 'assets/wav', 'assets/a.wav.mov']) expect(isSound(file), file).toBe(false);
  });

  it('counts the asks, so the same place asked again is a new ask', () => {
    const first = askFor(null, 'assets/a.webm', 5);
    expect(first).toEqual({ file: 'assets/a.webm', start: 5, ask: 1 });
    expect(askFor(first, 'assets/a.webm', 5)).toEqual({ file: 'assets/a.webm', start: 5, ask: 2 });
  });
});
