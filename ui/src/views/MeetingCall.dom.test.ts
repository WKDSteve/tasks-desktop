// @vitest-environment jsdom
// The call of a meeting in the tab Result, with its effects running (capability `meeting_call_files`): an online
// meeting has its own section with the service, the link and Join, and three rows; a chosen transcript is attached
// below `assets/transcripts/` and named in `transcript`; a transcript of text is read through the hub and shown as
// lines with their times, and taken into the summary, which is written as `## Zusammenfassung` on the version read; a
// meeting in a room has the same rows without the call; an older engine gives only the link of the recording.
import { markHidden } from '../lib/text';
import { flushSync, mount, tick, unmount } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { make, snapshot } from '../lib/appDouble';
import type { MeetingEntry, TaskEntry } from '../lib/contract';
import { task } from '../lib/fixtures';
import MeetingPage from './MeetingPage.svelte';

type Made = ReturnType<typeof make>;

const CAPS = ['meetings', 'meeting', 'meeting_ops', 'meeting_parse', 'attach', 'meeting_call_files'];
/** 2026-11-20 12:00 on the wall of this machine: the meetings are over, their pages open on the tab Result. */
const NOW = new Date('2026-11-20T12:00:00').getTime();
const VTT = 'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<v Rick>Hallo zusammen.</v>\n\n00:01:05.000 --> 00:01:07.000\nWir liefern im März.\n';

function meeting(id: string, more: Partial<MeetingEntry> = {}): MeetingEntry {
  return {
    id,
    area: 'pub',
    slug: id.split('/')[1] ?? id,
    title: `Meeting ${id}`,
    status: 'planned',
    date: '2026-11-20',
    time: '09:30',
    all_day: false,
    starts_at: '2026-11-20T09:30',
    ends_at: '2026-11-20T10:30',
    tasks: ['pub/a'],
    notify: [],
    tags: [],
    summary: '',
    participants: { total: 0 },
    agenda: { total: 0 },
    followups: { total: 0 },
    has_result: false,
    has_decisions: false,
    has_protocol: false,
    file: `pub/MEETINGS/${id.split('/')[1]}/${id.split('/')[1]}.md`,
    folder: true,
    etag: `sha256:${id}`,
    valid: true,
    problems: [],
    ...more,
  } as MeetingEntry;
}

// jsdom has no modal dialogs
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
// (the player is a dialog that does not block the page)
HTMLDialogElement.prototype.show ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

let mounted: ReturnType<typeof mount> | undefined;
let made: Made | undefined;

async function ready(caps = CAPS): Promise<Made> {
  const m = make({ token: 't', now: NOW });
  m.hub.capabilities = caps;
  m.hub.doc = snapshot([task('pub/a', { etag: 'e1', meetings: ['pub/call', 'pub/room'] } as Partial<TaskEntry>)]);
  m.hub.meetingItems = [
    meeting('pub/call', {
      online: 'https://zoom.us/j/1',
      online_service: 'zoom',
      transcript: 'assets/transcripts/call.vtt',
      recording: 'https://example.org/rec',
    } as Partial<MeetingEntry>),
    meeting('pub/room', { location: 'Raum 3' }),
  ];
  m.hub.meetingBodies.set('pub/call', { body: 'Kurz.\n\n## Ergebnis\n\n' });
  m.hub.meetingBodies.set('pub/room', { body: 'Vor Ort.\n\n## Zusammenfassung\n<!-- aus dem Call -->\nAlt.\n', recap: 'Alt.' } as never);
  m.hub.transcriptAnswer = VTT;
  await m.app.start(null);
  m.app.stop();
  made = m;
  return m;
}

async function open(m: Made, id: string): Promise<HTMLElement> {
  const target = document.createElement('div');
  document.body.append(target);
  mounted = mount(MeetingPage, { target, props: { app: m.app } });
  flushSync();
  m.app.openMeeting(id);
  await vi.waitFor(() => expect(target.querySelector('[data-meeting-call]')).not.toBeNull());
  return target;
}

const button = (target: HTMLElement, text: string) =>
  [...target.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;

function type(field: HTMLInputElement | HTMLTextAreaElement, text: string): void {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
  flushSync();
}

function choose(input: HTMLInputElement, file: File): void {
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new Event('change', { bubbles: true }));
}

afterEach(() => {
  if (mounted) void unmount(mounted);
  mounted = undefined;
  made?.app.stop();
  made = undefined;
  document.body.replaceChildren();
});

describe('the call of a meeting', () => {
  it('has its own section with the service, the link, Join and three rows', async () => {
    const m = await ready();
    const target = await open(m, 'pub/call');
    const call = target.querySelector('[data-meeting-call]') as HTMLElement;
    expect(call.querySelector('h3')?.textContent).toBe('Online-Call');
    expect(call.querySelector('dl')?.textContent).toContain('Zoom');
    expect((call.querySelector('a.join') as HTMLAnchorElement).href).toBe('https://zoom.us/j/1');
    expect([...call.querySelectorAll('h4')].map((h) => h.textContent)).toEqual(['Transkript', 'Aufzeichnung', 'Zusammenfassung (Recap)']);
    expect(call.textContent).toContain('Datei im Meeting: call.vtt');
    expect((call.querySelector('input[name="transcript"]') as HTMLInputElement).value).toBe('assets/transcripts/call.vtt');
    expect((call.querySelector('input[name="recording"]') as HTMLInputElement).value).toBe('https://example.org/rec');
    expect(button(call, 'Transkript wählen …')).toBeDefined();
    expect(button(call, 'Aufzeichnung wählen …')).toBeDefined();
  });

  it('attaches a chosen transcript below assets/transcripts/ and names it in the meeting', async () => {
    const m = await ready();
    const target = await open(m, 'pub/call');
    const picker = target.querySelector('input[type="file"][accept=".vtt,.srt,.txt,.docx,.md"]') as HTMLInputElement;
    choose(picker, new File([VTT], 'neu.vtt', { type: 'text/vtt' }));
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.uploads).toEqual([{ id: 'pub/call', name: 'neu.vtt', kind: 'transcript' }]);
    expect(m.hub.sent[0]?.ops).toEqual([
      { op: 'meeting_set', id: 'pub/call', patch: { transcript: 'assets/transcripts/neu.vtt' }, if_match: 'sha256:pub/call' },
    ]);
  });

  it('names the attached recording once the page has read the meeting again, not while it reads', async () => {
    const m = await ready();
    const target = await open(m, 'pub/call');
    let release = (): void => undefined;
    m.hub.holdMeeting = new Promise<void>((resolve) => (release = resolve));
    const reads = m.hub.meetingReads.length;
    const picker = target.querySelector('input[type="file"][accept^="video/*"]') as HTMLInputElement;
    choose(picker, new File([new Uint8Array(16)], 'clip.mp4', { type: 'video/mp4' }));
    await vi.waitFor(() => expect(m.hub.meetingReads.length).toBeGreaterThan(reads));
    await tick();
    expect(m.hub.sent, 'nothing is written while the meeting is read again').toEqual([]);
    release();
    m.hub.holdMeeting = null;
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.uploads).toEqual([{ id: 'pub/call', name: 'clip.mp4', kind: 'video' }]);
    expect(m.hub.sent[0]?.ops).toEqual([
      { op: 'meeting_set', id: 'pub/call', patch: { recording: 'assets/videos/clip.mp4' }, if_match: 'sha256:pub/call' },
    ]);
  });

  it('reads the transcript when it is opened, shows its lines with their times, and takes them into the summary', async () => {
    const m = await ready();
    const target = await open(m, 'pub/call');
    const details = target.querySelector('details[data-transcript]') as HTMLDetailsElement;
    expect(m.hub.transcriptReads).toEqual([]);
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await vi.waitFor(() => expect(details.querySelectorAll('ol.cues li')).toHaveLength(2));
    expect(m.hub.transcriptReads).toEqual(['pub/call']);
    expect([...details.querySelectorAll('ol.cues li')].map((li) => li.textContent)).toEqual(['00:01 Rick: Hallo zusammen.', '01:05 Wir liefern im März.']);
    button(details, 'Aus dem Transkript übernehmen')!.click();
    flushSync();
    const recap = target.querySelector('textarea[name="recap"]') as HTMLTextAreaElement;
    expect(recap.value).toBe('00:01 Rick: Hallo zusammen.\n01:05 Wir liefern im März.');
    (recap.closest('form') as HTMLFormElement).requestSubmit();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([
      {
        op: 'set_section',
        id: 'pub/call',
        heading: '## Zusammenfassung',
        text: '00:01 Rick: Hallo zusammen.\n01:05 Wir liefern im März.',
        if_match: 'sha256:pub/call',
      },
    ]);
  });

  it('leads from the times of the transcript, from the recording and from a place in the summary into the recording of the call', async () => {
    const m = await ready();
    const call = m.hub.meetingItems.find((x) => x.id === 'pub/call')!;
    (call as { recording?: string }).recording = 'assets/audio/call.wav';
    m.hub.meetingBodies.set('pub/call', { body: 'Kurz.', recap: 'Termin bei [01:05](assets/audio/call.wav#t=65).' } as never);
    const target = await open(m, 'pub/call');
    m.app.setLang('en');
    flushSync();
    const reads = (): string[] => m.hub.mediaReads;

    // the recording itself, by its name
    const play = target.querySelector<HTMLButtonElement>('[data-call-recording]')!;
    expect(play.getAttribute('aria-label')).toBe('Play: call.wav');
    expect(reads()).toEqual([]);
    play.click();
    await vi.waitFor(() => expect(reads()).toEqual(['meeting pub/call assets/audio/call.wav bytes=0-']));

    // the times of the transcript are buttons that name what they do
    const details = target.querySelector('details[data-transcript]') as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await vi.waitFor(() => expect(details.querySelectorAll('ol.cues li')).toHaveLength(2));
    const times = [...details.querySelectorAll<HTMLButtonElement>('button[data-cue-at]')];
    expect(times.map((b) => `${b.dataset.cueAt} ${b.textContent?.trim()} | ${b.getAttribute('aria-label')}`)).toEqual([
      '1 00:01 | Play the recording at 00:01',
      '65 01:05 | Play the recording at 01:05',
    ]);
    expect([...details.querySelectorAll('ol.cues li')].map((li) => li.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      '00:01 Rick: Hallo zusammen.',
      '01:05 Wir liefern im März.',
    ]);

    // a place in the summary is a button of the reader; the text beside it stays
    const place = target.querySelector<HTMLButtonElement>('[data-recap-places] button[data-recording]')!;
    expect(place.textContent).toBe('01:05');
    expect(target.querySelector('[data-recap-places]')?.textContent).toContain('Termin bei');
    expect(target.querySelector('pre.recap')).toBeNull();
  });

  it('shows a hidden or a direction sign of the summary as its code point also where the summary is drawn as Markdown', async () => {
    const m = await ready();
    const call = m.hub.meetingItems.find((x) => x.id === 'pub/call')!;
    (call as { recording?: string }).recording = 'assets/audio/call.wav';
    const recap = 'Invoice\u202Egnp.exe at [01\u200B:05](assets/audio/call.wav#t=65).';
    m.hub.meetingBodies.set('pub/call', { body: 'Kurz.', recap } as never);
    const target = await open(m, 'pub/call');
    const drawn = target.querySelector('[data-recap-places]')!;
    // as the plain summary shows them (`markHidden`): never a sign nobody can see
    expect(drawn.textContent).toBe(markHidden(recap.replace(/\[([^\]]*)\]\([^)]*\)/, '$1')));
    expect(drawn.textContent).toContain('U+202E');
    expect(drawn.querySelector('button[data-recording]')?.textContent).toContain('U+200B');
    expect(/[\u202E\u200B]/.test(drawn.textContent ?? '')).toBe(false);
  });

  it('plays nothing where the recording is an address: the times stay times and the summary its text', async () => {
    const m = await ready();
    m.hub.meetingBodies.set('pub/call', { body: 'Kurz.', recap: 'Nur Text, 01:05.' } as never);
    const target = await open(m, 'pub/call');
    const details = target.querySelector('details[data-transcript]') as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await vi.waitFor(() => expect(details.querySelectorAll('ol.cues li')).toHaveLength(2));
    expect(details.querySelectorAll('button[data-cue-at]')).toHaveLength(0);
    expect(details.querySelectorAll('ol.cues time')).toHaveLength(2);
    expect(target.querySelector('[data-call-recording]')).toBeNull();
    expect(target.querySelector('pre.recap')?.textContent).toBe('Nur Text, 01:05.');
  });

  it('reads the transcript once when it is opened again while it is read', async () => {
    const m = await ready();
    let release = (): void => undefined;
    m.hub.transcriptHold = new Promise<void>((resolve) => (release = resolve));
    const target = await open(m, 'pub/call');
    const details = target.querySelector('details[data-transcript]') as HTMLDetailsElement;
    const rejected: unknown[] = [];
    const seen = (reason: unknown): void => void rejected.push(reason);
    // the Node process of vitest: a rejection nobody handled reaches it (the types of this project know no Node)
    type Listen = (event: 'unhandledRejection', listener: (reason: unknown) => void) => void;
    const node = (globalThis as unknown as { process: { on: Listen; off: Listen } }).process;
    node.on('unhandledRejection', seen);
    try {
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      await vi.waitFor(() => expect(details.textContent).toContain('Transkript wird gelesen'));
      details.dispatchEvent(new Event('toggle'));
      await new Promise((resolve) => setTimeout(resolve, 0));
      release();
      await vi.waitFor(() => expect(details.querySelectorAll('ol.cues li')).toHaveLength(2));
      expect(m.hub.transcriptReads).toEqual(['pub/call']);
      expect(rejected).toEqual([]);
    } finally {
      node.off('unhandledRejection', seen);
    }
  });

  it('says so when the transcript is none to read as text', async () => {
    const m = await ready();
    m.hub.transcriptAnswer = null;
    const target = await open(m, 'pub/call');
    const details = target.querySelector('details[data-transcript]') as HTMLDetailsElement;
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
    await vi.waitFor(() => expect(details.textContent).toContain('nicht als Text zeigen'));
  });
});

describe('a meeting in a room', () => {
  it('has the rows without the call; its summary keeps the comment of its section, and a file is taken as text', async () => {
    const m = await ready();
    const target = await open(m, 'pub/room');
    const call = target.querySelector('[data-meeting-call]') as HTMLElement;
    expect(call.querySelector('h3')?.textContent).toBe('Aufzeichnung und Zusammenfassung');
    expect(call.querySelector('a.join')).toBeNull();
    expect(call.querySelector('pre.recap')?.textContent).toBe('Alt.');
    const recap = call.querySelector('textarea[name="recap"]') as HTMLTextAreaElement;
    expect(recap.value).toBe('Alt.');
    const picker = call.querySelector('input[type="file"][accept=".txt,.md,.vtt,.srt,text/plain"]') as HTMLInputElement;
    choose(picker, new File(['Beschlossen: März.\n'], 'recap.txt', { type: 'text/plain' }));
    await vi.waitFor(() => expect(recap.value).toBe('Beschlossen: März.'));
    expect(m.hub.uploads, 'a file taken as text is not attached').toEqual([]);
    (recap.closest('form') as HTMLFormElement).requestSubmit();
    await vi.waitFor(() => expect(m.hub.sent).toHaveLength(1));
    expect(m.hub.sent[0]?.ops).toEqual([
      { op: 'set_section', id: 'pub/room', heading: '## Zusammenfassung', text: '<!-- aus dem Call -->\nBeschlossen: März.', if_match: 'sha256:pub/room' },
    ]);
  });
});

describe('an engine without the files of the call', () => {
  it('gives only the link of the recording, as before', async () => {
    const m = await ready(CAPS.filter((c) => c !== 'meeting_call_files'));
    const target = await open(m, 'pub/call');
    const call = target.querySelector('[data-meeting-call]') as HTMLElement;
    expect([...call.querySelectorAll('h4')].map((h) => h.textContent)).toEqual(['Transkript', 'Aufzeichnung']);
    expect(call.querySelector('input[name="transcript"]')).toBeNull();
    expect(call.querySelector('textarea[name="recap"]')).toBeNull();
    expect(call.textContent).toContain('Link zur Aufzeichnung');
    expect(button(call, 'Aufzeichnung wählen …')).toBeUndefined();
    await tick();
  });
});
