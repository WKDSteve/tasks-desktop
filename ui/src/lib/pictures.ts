// The `blob:` addresses the page makes of pictures it read with the session, and which of them are not a known raster
// kind (an SVG, or bytes of a kind the page does not know). Such a picture is never put into an `<img>`: an `<img>` is
// offered to be opened on its own ("Open image in new tab", a middle click, dragged into the address bar), and an SVG
// opened there is a document in the origin of the hub that runs its scripts (the CSP of the page is not inherited by a
// `blob:` document). `Picture.svelte` draws it as the background of an element instead, which no browser offers to
// open (Stefan's choice of 2026-12-15; docs/SECURITY.md, "Images of an item").

/** The kinds drawn as `<img>`: a raster image has no script, opened on its own it is only a picture. */
const RASTER = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/** The type of a picture by the extension of its name, never by its bytes or the answer that brought them. */
const BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

/** The type of a picture named `name` (`assets/x.PNG` is `image/png`); an unknown extension has none. */
export function imageTypeOfName(name: string): string {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  return Object.hasOwn(BY_EXTENSION, ext) ? (BY_EXTENSION[ext] as string) : '';
}

/** Addresses made here of anything but a known raster kind. */
const notRaster = new Set<string>();

/** Whether the bytes of this media type may be drawn as `<img>`. */
export function isRasterType(type: string): boolean {
  return RASTER.has(type.split(';')[0]!.trim().toLowerCase());
}

/**
 * The address of a picture's bytes, noted by its kind; null when the browser makes none (a test without blobs). With
 * `name` the bytes take the type of its extension, whatever type they came with: an SVG named `.png` is then an
 * `image/png` the browser does not draw (and opened on its own runs nothing), never an `image/svg+xml` in an `<img>`.
 */
export function pictureAddress(blob: Blob, name?: string): string | null {
  const typed = name === undefined ? blob : retyped(blob, imageTypeOfName(name));
  let url: string;
  try {
    url = URL.createObjectURL(typed);
  } catch {
    return null;
  }
  if (!isRasterType(typeof typed?.type === 'string' ? typed.type : '')) notRaster.add(url);
  return url;
}

/** The same bytes with `type` (a new blob over them, the bytes are not copied). */
function retyped(blob: Blob, type: string): Blob {
  return new Blob([blob], { type });
}

/** Whether `url` is to be drawn only as a background: an address made here of anything but a known raster kind. */
export function drawnAsBackground(url: string): boolean {
  return notRaster.has(url);
}

/** The first bytes of each raster kind (the same the hub asks of an upload). */
const STARTS: Record<string, (head: Uint8Array) => boolean> = {
  'image/png': (h) => [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => h[i] === b),
  'image/jpeg': (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff,
  'image/gif': (h) => String.fromCharCode(...h.subarray(0, 6)) === 'GIF87a' || String.fromCharCode(...h.subarray(0, 6)) === 'GIF89a',
  'image/webp': (h) => String.fromCharCode(...h.subarray(0, 4)) === 'RIFF' && String.fromCharCode(...h.subarray(8, 12)) === 'WEBP',
};

/** Whether the bytes begin as a picture of the raster `type` says; false when they cannot be read. */
async function startsAs(blob: Blob, type: string): Promise<boolean> {
  try {
    const head = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    return STARTS[type]?.(head) ?? false;
  } catch {
    return false;
  }
}

/**
 * The address of the picture `name`, or null when there is none to draw: a raster name whose bytes do not begin as
 * that kind (an SVG named `.png`) is not drawn at all, so no `<img>` holds bytes the browser cannot read as what it is
 * told. The type is that of the name (`pictureAddress`).
 */
export async function pictureOf(blob: Blob, name: string): Promise<string | null> {
  const type = imageTypeOfName(name);
  if (isRasterType(type) && !(await startsAs(blob, type))) return null;
  return pictureAddress(blob, name);
}

/** Give an address back (`URL.revokeObjectURL`) and forget its kind. */
export function givePictureBack(url: string): void {
  notRaster.delete(url);
  try {
    URL.revokeObjectURL(url);
  } catch {
    // nothing to give back in a page without blob addresses
  }
}
