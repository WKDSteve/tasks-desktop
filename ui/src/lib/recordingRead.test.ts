// A recording read from the hub in parts: asked on from where the last part ended, one version only, ended early
// when the caller says so.
import { describe, expect, it } from 'vitest';
import { readRecording, RecordingError, type PartRequest } from './recordingRead';

const PART = 4;

/** A hub that holds `bytes` and answers a range with at most `PART` of them, as the real one does with 4 MiB. */
function hub(bytes: string, tag = '"m1"'): { request: PartRequest; asked: Record<string, string>[] } {
  const asked: Record<string, string>[] = [];
  const request: PartRequest = async (headers) => {
    asked.push(headers);
    const start = Number(/^bytes=(\d+)-$/.exec(headers.Range ?? '')?.[1]);
    if (headers['If-Range'] !== undefined && headers['If-Range'] !== tag) return new Response(bytes, { status: 200 });
    if (start >= bytes.length) return new Response('', { status: 416 });
    const part = bytes.slice(start, start + PART);
    return new Response(part, {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${start + part.length - 1}/${bytes.length}`, ETag: tag, 'Content-Type': 'video/webm' },
    });
  };
  return { request, asked };
}

const live = (): AbortSignal => new AbortController().signal;

async function problemOf(read: Promise<Blob>): Promise<string> {
  try {
    await read;
  } catch (error) {
    return error instanceof RecordingError ? error.problem : `other: ${String(error)}`;
  }
  return 'none';
}

describe('reading a recording', () => {
  it('puts the parts together in order, with the kind the hub names', async () => {
    const { request, asked } = hub('0123456789');
    const seen: string[] = [];
    const blob = await readRecording(request, live(), (done, total) => seen.push(`${done}/${total}`));
    expect(await blob.text()).toBe('0123456789');
    expect(blob.type).toBe('video/webm');
    expect(asked).toEqual([{ Range: 'bytes=0-' }, { Range: 'bytes=4-', 'If-Range': '"m1"' }, { Range: 'bytes=8-', 'If-Range': '"m1"' }]);
    // the size is known before the bytes of the first part are taken
    expect(seen).toEqual(['0/10', '4/10', '4/10', '8/10', '8/10', '10/10']);
  });

  it('takes a small recording the hub sends whole', async () => {
    const blob = await readRecording(async () => new Response('abc', { status: 200 }), live());
    expect(await blob.text()).toBe('abc');
  });

  it('names the size of a recording sent whole before its bytes are taken, so a caller with a limit ends it there', async () => {
    let taken = false;
    const whole: PartRequest = async () => {
      const response = new Response('0123456789A', { status: 200, headers: { 'Content-Length': '11' } });
      const bytes = response.arrayBuffer.bind(response);
      response.arrayBuffer = () => {
        taken = true;
        return bytes();
      };
      return response;
    };
    const control = new AbortController();
    const seen: string[] = [];
    const read = readRecording(whole, control.signal, (done, total) => {
      seen.push(`${done}/${total}`);
      if (total !== null && total > 8) control.abort();
    });
    await expect(read).rejects.toThrow();
    expect(seen).toEqual(['0/11']);
    expect(taken).toBe(false);
    // without the header it is read as before
    const plain = await readRecording(async () => new Response('abc', { status: 200 }), live(), (done, total) => seen.push(`${done}/${total}`));
    expect(await plain.text()).toBe('abc');
    expect(seen).toEqual(['0/11', '3/3']);
  });

  it('never joins parts of two versions: a file written meanwhile is `changed`', async () => {
    const first = hub('0123456789', '"m1"');
    const second = hub('ABCDEFGHIJ', '"m2"');
    let calls = 0;
    // the hub ignores the range of another version and sends the whole (200)
    expect(await problemOf(readRecording((h, s) => (calls++ === 0 ? first.request(h, s) : second.request(h, s)), live()))).toBe('changed');
    // a hub that answers the next part of another version or of another size
    calls = 0;
    const other: PartRequest = (h, s) => (calls++ === 0 ? first.request(h, s) : second.request({ Range: h.Range ?? '' }, s));
    expect(await problemOf(readRecording(other, live()))).toBe('changed');
    calls = 0;
    const longer = hub('0123456789AB', '"m1"');
    expect(await problemOf(readRecording((h, s) => (calls++ === 0 ? first.request(h, s) : longer.request(h, s)), live()))).toBe('changed');
  });

  it('is `changed`, not failed, when the file written meanwhile is too large to be sent whole', async () => {
    const first = hub('0123456789');
    let calls = 0;
    // the range of another version is ignored, and a whole file of this size is not sent: the hub answers 413
    const large: PartRequest = (h, s) => (calls++ === 0 ? first.request(h, s) : Promise.resolve(new Response('', { status: 413 })));
    expect(await problemOf(readRecording(large, live()))).toBe('changed');
  });

  it('says why there is nothing to play', async () => {
    const status = (code: number): PartRequest => async () => new Response('', { status: code });
    expect(await problemOf(readRecording(status(404), live()))).toBe('missing');
    expect(await problemOf(readRecording(status(403), live()))).toBe('forbidden');
    expect(await problemOf(readRecording(status(500), live()))).toBe('failed');
    expect(await problemOf(readRecording(status(413), live()))).toBe('failed');
  });

  it('does not trust an answer that is not the part asked for', async () => {
    const answer = (range: string | null, body = '0123'): PartRequest => async () =>
      new Response(body, { status: 206, headers: range === null ? {} : { 'Content-Range': range } });
    expect(await problemOf(readRecording(answer(null), live()))).toBe('failed');
    expect(await problemOf(readRecording(answer('bytes 4-7/10'), live()))).toBe('failed');
    expect(await problemOf(readRecording(answer('bytes 0-3/3'), live()))).toBe('failed');
    expect(await problemOf(readRecording(answer('bytes 0-5/10'), live()))).toBe('failed');
    expect(await problemOf(readRecording(answer('items 0-3/10'), live()))).toBe('failed');
  });

  it('asks for nothing more once the caller ended the read', async () => {
    const { request, asked } = hub('0123456789');
    const control = new AbortController();
    const read = readRecording(request, control.signal, (_done, total) => {
      // a caller with a limit: the size is over it
      if (total !== null && total > 8) control.abort();
    });
    await expect(read).rejects.toThrow();
    expect(await problemOf(read)).toMatch(/^other/);
    expect(asked).toHaveLength(1);
  });
});
