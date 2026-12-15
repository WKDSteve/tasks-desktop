// Which addresses of pictures may be an `<img>`: only those of a known raster kind. An SVG (or bytes of no known kind)
// is drawn as a background, which the browser does not offer to open on its own (docs/SECURITY.md, "Images of an item").
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawnAsBackground, givePictureBack, imageTypeOfName, isRasterType, pictureAddress, pictureOf } from './pictures';

let n = 0;
let revoked: string[] = [];

beforeEach(() => {
  n = 0;
  revoked = [];
  vi.stubGlobal('URL', Object.assign(globalThis.URL, {
    createObjectURL: () => `blob:x/p${(n += 1)}`,
    revokeObjectURL: (url: string) => void revoked.push(url),
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pictures', () => {
  it('knows the raster kinds, whatever their case or parameters', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'IMAGE/PNG', 'image/png; charset=x']) {
      expect(isRasterType(type), type).toBe(true);
    }
    for (const type of ['image/svg+xml', 'image/svg+xml; charset=utf-8', '', 'text/html', 'application/octet-stream', 'image/x-icon']) {
      expect(isRasterType(type), type).toBe(false);
    }
  });

  it('draws an SVG and bytes of no known kind only as a background, a raster image as an `<img>`', () => {
    const svg = pictureAddress(new Blob(['<svg/>'], { type: 'image/svg+xml' }))!;
    const plain = pictureAddress(new Blob(['<svg/>']))!;
    const png = pictureAddress(new Blob(['x'], { type: 'image/png' }))!;
    expect(drawnAsBackground(svg)).toBe(true);
    expect(drawnAsBackground(plain)).toBe(true);
    expect(drawnAsBackground(png)).toBe(false);
    expect(drawnAsBackground('blob:x/never-made')).toBe(false);
  });

  it('forgets an address given back', () => {
    const svg = pictureAddress(new Blob(['<svg/>'], { type: 'image/svg+xml' }))!;
    givePictureBack(svg);
    expect(revoked).toEqual([svg]);
    expect(drawnAsBackground(svg)).toBe(false);
  });

  it('makes no address where the browser makes none', () => {
    vi.stubGlobal('URL', { createObjectURL: () => { throw new Error('none'); }, revokeObjectURL: () => undefined });
    expect(pictureAddress(new Blob(['<svg/>'], { type: 'image/svg+xml' }))).toBeNull();
  });
});

describe('the type of a picture by its name', () => {
  it('comes from the extension, whatever the case', () => {
    expect(imageTypeOfName('assets/a.PNG')).toBe('image/png');
    expect(imageTypeOfName('assets/a.jpg')).toBe('image/jpeg');
    expect(imageTypeOfName('assets/a.svg')).toBe('image/svg+xml');
    expect(imageTypeOfName('assets/a.svg.txt')).toBe('');
    expect(imageTypeOfName('assets/a')).toBe('');
  });

  it('wins over the type the bytes came with: an SVG named .png is a png, a png named .svg a background', () => {
    let made: Blob | undefined;
    vi.stubGlobal('URL', Object.assign(globalThis.URL, {
      createObjectURL: (b: Blob) => ((made = b), `blob:x/q${(n += 1)}`),
      revokeObjectURL: () => undefined,
    }));
    const disguised = pictureAddress(new Blob(['<svg onload="x()"/>'], { type: 'image/svg+xml' }), 'assets/evil.png')!;
    expect(made?.type).toBe('image/png');
    expect(drawnAsBackground(disguised)).toBe(false);
    const svg = pictureAddress(new Blob(['png'], { type: 'image/png' }), 'assets/a.svg')!;
    expect(made?.type).toBe('image/svg+xml');
    expect(drawnAsBackground(svg)).toBe(true);
    const unknown = pictureAddress(new Blob(['x'], { type: 'image/png' }), 'assets/a.bmp')!;
    expect(drawnAsBackground(unknown)).toBe(true);
  });
});

describe('a picture is drawn only when its bytes are of the kind its name says', () => {
  const PNG_HEAD = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  it('draws the raster kinds by their first bytes and an SVG by its name', async () => {
    expect(await pictureOf(new Blob([PNG_HEAD, 'x']), 'assets/a.png')).toMatch(/^blob:/);
    expect(await pictureOf(new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]), 'assets/a.JPG')).toMatch(/^blob:/);
    expect(await pictureOf(new Blob(['GIF89a…']), 'assets/a.gif')).toMatch(/^blob:/);
    expect(await pictureOf(new Blob(['RIFF\0\0\0\0WEBPVP8 ']), 'assets/a.webp')).toMatch(/^blob:/);
    expect(await pictureOf(new Blob(['<svg/>']), 'assets/a.svg')).toMatch(/^blob:/);
  });

  it('draws nothing of a raster name whose bytes are something else (an SVG named .png)', async () => {
    expect(await pictureOf(new Blob(['<svg onload="x()"/>'], { type: 'image/png' }), 'assets/evil.png')).toBeNull();
    expect(await pictureOf(new Blob([PNG_HEAD]), 'assets/a.jpg')).toBeNull();
    expect(await pictureOf(new Blob([]), 'assets/a.png')).toBeNull();
  });
});
