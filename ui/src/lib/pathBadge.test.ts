// A badge drawn by ai-desktop: the page looks at the bytes itself, holds the picture until the levels are saved, and
// then stores only the pictures the rows name, carrying the version of the path along.
import { describe, expect, it } from 'vitest';
import { badgeFormat, badgeName, badgePath, drawBadge, putBadges, BADGE_BYTES_MAX, type BadgeJobState, type BadgeSteps, type PutAnswer } from './pathBadge';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><circle r="4"/></svg>';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

describe('badgeFormat', () => {
  it('names an SVG and a PNG by their bytes, whatever type the answer claims', async () => {
    expect(await badgeFormat(new Blob([SVG], { type: 'text/html' }))).toBe('svg');
    expect(await badgeFormat(new Blob(['\n  <?xml version="1.0"?>\n' + SVG]))).toBe('svg');
    expect(await badgeFormat(new Blob([PNG], { type: 'image/svg+xml' }))).toBe('png');
    expect(await badgeFormat(new Blob(['<?xml version="1.0"?>\n<!-- a badge -->\n<!DOCTYPE svg>\n<svg viewBox="0 0 1 1"/>']))).toBe('svg');
  });
  it('takes nothing else: a page, a script, text, an empty or an oversized answer', async () => {
    expect(await badgeFormat(new Blob(['<html><body>hi</body></html>'], { type: 'image/svg+xml' }))).toBeNull();
    expect(await badgeFormat(new Blob(['alert(1) // <svg'], { type: 'image/svg+xml' }))).toBeNull();
    expect(await badgeFormat(new Blob(['<html><body><svg></svg></body></html>'], { type: 'image/svg+xml' }))).toBeNull();
    expect(await badgeFormat(new Blob(['<?xml version="1.0" <svg></svg>']))).toBeNull();
    expect(await badgeFormat(new Blob(['<svgx></svgx>']))).toBeNull();
    expect(await badgeFormat(new Blob(['GIF89a'], { type: 'image/png' }))).toBeNull();
    expect(await badgeFormat(new Blob([new Uint8Array([0xff, 0xfe, 0x3c, 0x73])]))).toBeNull();
    expect(await badgeFormat(new Blob([]))).toBeNull();
    expect(await badgeFormat(new Blob([SVG, new Uint8Array(BADGE_BYTES_MAX)]))).toBeNull();
  });
});

describe('badgeName', () => {
  it('is plain: letters, digits and one ending', () => {
    expect(badgeName('svg', () => new Uint8Array([0, 0x0a, 0xff, 0x10]))).toBe('badge-000aff10.svg');
    expect(badgeName('png')).toMatch(/^badge-[0-9a-f]{8}\.png$/);
  });
});

function steps(o: { status?: string; state?: BadgeJobState; picture?: Blob } = {}) {
  const calls: string[] = [];
  const s: BadgeSteps = {
    ask: async (path, prompt) => {
      calls.push(`ask ${path} ${prompt}`);
      return { job_id: 'j1', status: o.status ?? 'running', private: false };
    },
    job: async (id) => {
      calls.push(`job ${id}`);
      return o.state ?? { status: 'done', image: { state: 'ready', format: 'svg' } };
    },
    confirm: async (id) => void calls.push(`confirm ${id}`),
    drop: async (id) => void calls.push(`drop ${id}`),
    picture: async (id) => {
      calls.push(`picture ${id}`);
      return o.picture ?? new Blob([SVG], { type: 'image/svg+xml' });
    },
  };
  return { s, calls };
}
const opts = (yes = true, wanted = () => true) => ({ confirm: async () => yes, wanted, sleep: async () => undefined });

describe('drawBadge', () => {
  it('asks with the prompt, waits, and takes the picture as a file with a plain name', async () => {
    const { s, calls } = steps();
    const out = await drawBadge(s, 'lib/lua', 'ein roter Stern', opts());
    expect(calls).toEqual(['ask lib/lua ein roter Stern', 'job j1', 'picture j1']);
    if (out.kind !== 'picture') throw new Error(out.kind);
    expect(out.file.name).toMatch(/^badge-[0-9a-f]{8}\.svg$/);
    expect(out.file.type).toBe('image/svg+xml');
    expect(await out.file.text()).toBe(SVG);
    expect(badgePath(out.file)).toBe(`assets/badges/${out.file.name}`);
  });
  it('takes no picture of a job that drew none, and says why', async () => {
    const { s, calls } = steps({ state: { status: 'done', image_error: 'the model drew nothing' } });
    expect(await drawBadge(s, 'lib/lua', 'x', opts())).toEqual({ kind: 'failed', why: 'the model drew nothing' });
    expect(calls).not.toContain('picture j1');
  });
  it('never takes a picture that is rejected or accepted elsewhere already', async () => {
    const { s, calls } = steps({ state: { status: 'done', image: { state: 'rejected' } } });
    expect((await drawBadge(s, 'lib/lua', 'x', opts())).kind).toBe('failed');
    expect(calls).not.toContain('picture j1');
  });
  it('gives an answer that is no picture to nobody', async () => {
    const { s } = steps({ picture: new Blob(['<html><svg></html>'], { type: 'image/svg+xml' }) });
    expect(await drawBadge(s, 'lib/lua', 'x', opts())).toEqual({ kind: 'no_picture' });
  });
  it('sends a private path to a model elsewhere only after a yes; a no puts the job away', async () => {
    const no = steps({ status: 'needs_confirmation' });
    expect(await drawBadge(no.s, 'lib/lua', 'x', opts(false))).toEqual({ kind: 'declined' });
    expect(no.calls).toEqual(['ask lib/lua x', 'drop j1']);
    const yes = steps({ status: 'needs_confirmation' });
    expect((await drawBadge(yes.s, 'lib/lua', 'x', opts(true))).kind).toBe('picture');
    expect(yes.calls).toEqual(['ask lib/lua x', 'confirm j1', 'job j1', 'picture j1']);
  });
  it('lets the picture go when nobody waits any more', async () => {
    let waits = true;
    const { s } = steps();
    const original = s.picture;
    s.picture = async (id) => {
      waits = false;
      return original(id);
    };
    expect(await drawBadge(s, 'lib/lua', 'x', opts(true, () => waits))).toEqual({ kind: 'declined' });
  });
});

describe('putBadges', () => {
  const file = (name: string) => new File([SVG], name, { type: 'image/svg+xml' });
  const answer = (asset: string, before: string, after: string): PutAnswer => ({ results: [{ ok: true, asset, etag_before: before, etag_after: after }] });

  it('stores each picture a row names once, and carries the version of the path along', async () => {
    const sent: string[] = [];
    const fresh = new Map([
      ['assets/badges/a.svg', file('a.svg')],
      ['assets/badges/b.svg', file('b.svg')],
      ['assets/badges/unused.svg', file('unused.svg')],
    ]);
    let version = 1;
    const put = await putBadges(
      async (f) => {
        sent.push(f.name);
        version += 1;
        return answer(`assets/badges/${f.name}`, `e${version - 1}`, `e${version}`);
      },
      ['assets/badges/a.svg', 'assets/badges/old.png', 'assets/badges/b.svg', 'assets/badges/a.svg'],
      fresh,
      'e1',
    );
    expect(sent).toEqual(['a.svg', 'b.svg']);
    expect(put).toEqual({ names: new Map([['assets/badges/a.svg', 'assets/badges/a.svg'], ['assets/badges/b.svg', 'assets/badges/b.svg']]), etag: 'e3' });
  });
  it('takes the name the engine gave (a counter for a name that is taken)', async () => {
    const put = await putBadges(async () => answer('assets/badges/a-2.svg', 'e1', 'e2'), ['assets/badges/a.svg'], new Map([['assets/badges/a.svg', file('a.svg')]]), 'e1');
    expect(put.names.get('assets/badges/a.svg')).toBe('assets/badges/a-2.svg');
  });
  it('keeps the version of the form when the path was changed by someone else in between: the engine then refuses the levels', async () => {
    const put = await putBadges(async () => answer('assets/badges/a.svg', 'other', 'e9'), ['assets/badges/a.svg'], new Map([['assets/badges/a.svg', file('a.svg')]]), 'e1');
    expect(put.etag).toBe('e1');
  });
  it('stops at a picture the engine refuses or puts elsewhere, and says what was stored before', async () => {
    const fresh = new Map([
      ['assets/badges/a.svg', file('a.svg')],
      ['assets/badges/b.svg', file('b.svg')],
      ['assets/badges/c.svg', file('c.svg')],
    ]);
    const sent: string[] = [];
    const put = await putBadges(
      async (f) => {
        sent.push(f.name);
        if (f.name === 'b.svg') return { results: [{ ok: false, error: { message: 'attach: kind must be something else' } }] };
        return answer(`assets/badges/${f.name}`, 'e1', 'e2');
      },
      [...fresh.keys()],
      fresh,
      'e1',
    );
    expect(sent).toEqual(['a.svg', 'b.svg']);
    expect(put).toEqual({ names: new Map([['assets/badges/a.svg', 'assets/badges/a.svg']]), etag: 'e2', failed: 'attach: kind must be something else' });
    const elsewhere = await putBadges(async () => answer('assets/a.svg', 'e1', 'e2'), ['assets/badges/a.svg'], fresh, 'e1');
    expect(elsewhere.names.size).toBe(0);
    expect(elsewhere.failed).toBeDefined();
    const thrown = await putBadges(async () => Promise.reject(new Error('offline')), ['assets/badges/a.svg'], fresh, 'e1');
    expect(thrown).toEqual({ names: new Map(), etag: 'e1', failed: 'offline' });
  });
});
