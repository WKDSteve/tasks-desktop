// A recording of a container, read from the hub in parts (`GET /api/tasks/media`) and put together as one blob the
// player of the page can play. A `<video src>` cannot ask the hub itself: it would not send the session. The hub
// answers a range with at most 4 MiB, so the read asks on from where the last part ended, and names the version it
// began with (`If-Range`): a file that changed meanwhile is never put together from parts of two versions.

/** One request for a part: the headers to send, and the signal that ends it. */
export type PartRequest = (headers: Record<string, string>, signal: AbortSignal) => Promise<Response>;

/** Why a recording could not be read. `changed`: the file was written while it was read. */
export type RecordingProblem = 'missing' | 'forbidden' | 'changed' | 'failed';

export class RecordingError extends Error {
  readonly problem: RecordingProblem;

  constructor(problem: RecordingProblem, detail: string) {
    super(detail);
    this.problem = problem;
    this.name = 'RecordingError';
  }
}

/** `bytes 0-4194303/734003200` of a `206`: where the part lies and how large the whole is. */
function contentRange(header: string | null): { start: number; end: number; size: number } | null {
  const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(header ?? '');
  if (!m) return null;
  const [start, end, size] = [Number(m[1]), Number(m[2]), Number(m[3])];
  return Number.isSafeInteger(size) && start <= end && end < size ? { start, end, size } : null;
}

function refused(status: number): RecordingError {
  if (status === 404) return new RecordingError('missing', 'the container has no such recording');
  if (status === 403) return new RecordingError('forbidden', 'this device may not read recordings');
  return new RecordingError('failed', `media: ${status}`);
}

/**
 * Reads the whole recording. `progress` hears the bytes read and the size as soon as the hub named it (the caller may
 * end the read through `signal` then, when it is too large for it). Rejects with a `RecordingError`, or with what the
 * request itself threw (an aborted read rejects as `fetch` does).
 */
export async function readRecording(
  request: PartRequest,
  signal: AbortSignal,
  progress: (done: number, total: number | null) => void = () => {},
): Promise<Blob> {
  // The parts as bytes, not as the blobs of the answers: one blob is made of them at the end.
  const parts: ArrayBuffer[] = [];
  let done = 0;
  let tag: string | null = null;
  let size: number | null = null;
  let type = '';
  for (;;) {
    signal.throwIfAborted();
    const headers: Record<string, string> = { Range: `bytes=${done}-` };
    if (tag !== null) headers['If-Range'] = tag;
    const response = await request(headers, signal);
    if (response.status === 200) {
      // The whole file in one answer: a small recording, or the version changed and the hub ignored the range.
      if (done > 0) throw new RecordingError('changed', 'the recording changed while it was read');
      // The size, where the answer names it, before the bytes are taken: a caller with a limit ends the read here.
      const length = Number(response.headers.get('Content-Length') ?? '');
      if (Number.isSafeInteger(length) && length > 0) {
        progress(0, length);
        signal.throwIfAborted();
      }
      const whole = await response.arrayBuffer();
      progress(whole.byteLength, whole.byteLength);
      return new Blob([whole], { type: response.headers.get('Content-Type') ?? '' });
    }
    // The range of another version is ignored (`If-Range`), and a file too large for one answer is not sent whole.
    if (response.status === 413 && tag !== null) throw new RecordingError('changed', 'the recording changed while it was read');
    if (response.status !== 206) throw refused(response.status);
    const range = contentRange(response.headers.get('Content-Range'));
    const now = response.headers.get('ETag');
    if (range === null || range.start !== done) throw new RecordingError('failed', 'media: an answer that is not the part asked for');
    if ((tag !== null && now !== tag) || (size !== null && range.size !== size)) {
      throw new RecordingError('changed', 'the recording changed while it was read');
    }
    tag = now;
    size = range.size;
    type = response.headers.get('Content-Type') ?? type;
    // The size is known before the bytes of this part are taken: a caller with a limit ends the read here.
    progress(done, size);
    signal.throwIfAborted();
    const part = await response.arrayBuffer();
    if (part.byteLength !== range.end - range.start + 1) throw new RecordingError('failed', 'media: a part shorter than it says');
    parts.push(part);
    done += part.byteLength;
    progress(done, size);
    if (done >= size) return new Blob(parts, { type });
  }
}
