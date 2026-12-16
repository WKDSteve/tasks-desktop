import { describe, expect, it } from 'vitest';
import { MAX_CUES, callFileName, cueText, cuesOf, isCallFile, recapFromFile, recapHeading, recordingKind } from './meetingCall';

describe('the text a file gives the recap', () => {
  it('keeps the paragraphs of a plain text and gives a timed one its lines with times', () => {
    expect(recapFromFile('\uFEFF# Recap\r\n\r\nWe ship in March.\r\n\r\n- Rick: tests\r\n')).toBe('# Recap\n\nWe ship in March.\n\n- Rick: tests');
    expect(recapFromFile('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Rick>Hi</v>\n')).toBe('00:01 Rick: Hi');
  });
});

describe('the lines of a transcript', () => {
  it('reads WebVTT: one line per cue with its time, the voice as speaker, ids and notes left out', () => {
    const vtt = [
      'WEBVTT',
      '',
      'NOTE made by the call',
      '',
      'a1b2-1',
      '00:00:01.000 --> 00:00:04.000',
      '<v Rick Sanchez>Hello, all.</v>',
      '',
      '00:01:02.500 --> 00:01:05.000',
      '<v.loud Stefan>We ship</v>',
      'in <b>March</b>.',
      '',
      '01:02:03.000 --> 01:02:04.000',
      'Bye',
    ].join('\r\n');
    expect(cuesOf(vtt)).toEqual({
      cues: [
        { at: '00:01', text: 'Rick Sanchez: Hello, all.' },
        { at: '01:02', text: 'Stefan: We ship in March.' },
        { at: '01:02:03', text: 'Bye' },
      ],
      cut: false,
    });
  });

  it('reads SRT with its numbers and a comma before the milliseconds', () => {
    const srt = '1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:03,000 --> 00:00:04,000\nThere\nyou are\n';
    expect(cuesOf(srt).cues).toEqual([
      { at: '00:01', text: 'Hello' },
      { at: '00:03', text: 'There you are' },
    ]);
  });

  it('keeps a plain text as its lines that hold text', () => {
    expect(cuesOf('\uFEFFRick: hello\n\n  Stefan: hi  \n').cues).toEqual([
      { at: '', text: 'Rick: hello' },
      { at: '', text: 'Stefan: hi' },
    ]);
  });

  it('shows at most MAX_CUES lines and says the rest was left out', () => {
    const many = Array.from({ length: MAX_CUES + 2 }, (_, i) => `line ${i}`).join('\n');
    const read = cuesOf(many);
    expect(read.cues).toHaveLength(MAX_CUES);
    expect(read.cut).toBe(true);
  });

  it('gives the recap field the lines with their times', () => {
    expect(cueText([{ at: '00:01', text: 'Hi' }, { at: '', text: 'Bye' }])).toBe('00:01 Hi\nBye');
  });
});

describe('the recap and the files of the call', () => {
  it('writes the recap under the heading the body has, else in the language of the meeting', () => {
    expect(recapHeading('## Recap\nold\n')).toBe('Recap');
    expect(recapHeading('## Zusammenfassung\n')).toBe('Zusammenfassung');
    expect(recapHeading('## Agenda\n\n## Participants\n\n## Result\n')).toBe('Recap');
    expect(recapHeading('## Agenda\n\n## Teilnehmer\n\n## Ergebnis\n')).toBe('Zusammenfassung');
    expect(recapHeading('')).toBe('Zusammenfassung');
  });

  it('tells a file of the folder from an address, and a sound from a video', () => {
    expect(isCallFile('assets/videos/call.mp4')).toBe(true);
    expect(isCallFile('https://example.org/r')).toBe(false);
    expect(isCallFile(undefined)).toBe(false);
    expect(callFileName('assets/transcripts/call.vtt')).toBe('call.vtt');
    expect(recordingKind({ name: 'a.webm', type: 'audio/webm' })).toBe('audio');
    expect(recordingKind({ name: 'a.webm', type: 'video/webm' })).toBe('video');
    expect(recordingKind({ name: 'call.M4A', type: '' })).toBe('audio');
    expect(recordingKind({ name: 'call.mkv', type: '' })).toBe('video');
  });
});
