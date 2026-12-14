// The mark before the length of a block in the hour grid, per vault (Stefan's choice of 2026-12-14: the hourglass of the
// page, a few characters, or an SVG of one's own), kept in the preferences of the page like the grid
// (`calendarGrid.svelte.ts`). Loaded with the grid and the dialog Options, not with the start.
//
// An SVG of one's own is shown only as a CSS mask (docs/SECURITY.md, "An SVG of one's own"): never as markup of the
// page, and never as an `<img>`, whose `blob:` address a person could open in a tab of its own, where the SVG is a
// document of the page's origin and runs its scripts (the CSP of the page is not handed down to it, measured in Chrome
// 2026-12-14). As a mask only the opacity of its picture counts; it is drawn in the colour of the text.

import { untrack } from 'svelte';
import type { App } from './app.svelte';
import { vaultKey } from './lists';

const KEY = 'tasks-desktop.duration-mark';

/** The largest SVG taken, in bytes of UTF-8. */
export const SVG_MAX_BYTES = 8 * 1024;
/** The most characters (grapheme clusters: an emoji with its modifiers is one) of a mark of characters. */
export const CHAR_MAX = 4;

export type DurationMark = { kind: 'builtin' } | { kind: 'char'; char: string } | { kind: 'svg'; svg: string };
export type MarkProblem = 'empty' | 'chars' | 'size' | 'svg';

const BUILTIN: DurationMark = { kind: 'builtin' };

/** The number of characters as a person counts them. */
export function graphemes(text: string): number {
  return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;
}

/** What is wrong with characters typed in, or null; surrounding spaces do not count. No control characters. */
export function charProblem(text: string): MarkProblem | null {
  const char = text.trim();
  if (char === '') return 'empty';
  // control characters, and those that turn the direction of the text or break the line: a U+202E would show the span
  // behind the mark backwards
  if (/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069\u2028\u2029]/.test(char) || graphemes(char) > CHAR_MAX) return 'chars';
  return null;
}

/**
 * What is wrong with the text of an SVG at a glance, or null: at most `SVG_MAX_BYTES`, and its first element an `<svg>`
 * in the namespace of SVG (after an XML declaration, comments and a doctype). Whether it is well formed the browser's
 * own reader of pictures decides (`chooseSvg`): `DOMParser` is a sink of Trusted Types, refused by the hub's policy.
 */
export function svgProblem(text: string): MarkProblem | null {
  if (text.trim() === '') return 'empty';
  if (new TextEncoder().encode(text).length > SVG_MAX_BYTES) return 'size';
  const head = text.replace(/^\uFEFF?\s*(?:<\?xml[^>]*\?>\s*)?(?:(?:<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)\s*)*/i, '');
  const root = /^<svg(?=[\s>/])[^>]*>/.exec(head);
  if (!root || !/\sxmlns\s*=\s*(["'])http:\/\/www\.w3\.org\/2000\/svg\1/.test(root[0])) return 'svg';
  return null;
}

function markOf(raw: unknown): DurationMark | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.kind === 'builtin') return BUILTIN;
  if (r.kind === 'char' && typeof r.char === 'string' && charProblem(r.char) === null) return { kind: 'char', char: r.char.trim() };
  if (r.kind === 'svg' && typeof r.svg === 'string' && svgProblem(r.svg) === null) return { kind: 'svg', svg: r.svg };
  return null;
}

/** The mark of each vault, read back (a list of `[vault, mark]`); damaged pairs go, the rest stays. */
export function parseMarkMemory(text: string | null): Map<string, DurationMark> {
  const out = new Map<string, DurationMark>();
  let raw: unknown;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    return out;
  }
  if (!Array.isArray(raw)) return out;
  for (const pair of raw) {
    if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== 'string') continue;
    const mark = markOf(pair[1]);
    if (mark) out.set(pair[0], mark);
  }
  return out;
}

/** Where the page makes, checks and frees the address of a mask; the DOM tests put their own in its place. */
export const maskSource = {
  make: (svg: string): string => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })),
  free: (url: string): void => URL.revokeObjectURL(url),
  /** Whether the picture loads: an image that never enters the page, at the same address the mask takes. */
  check: (url: string): Promise<boolean> =>
    new Promise((done) => {
      const probe = new Image();
      probe.onload = () => done(true);
      probe.onerror = () => done(false);
      probe.src = url;
    }),
};

interface Box {
  memory: Map<string, DurationMark>;
  /** The SVG the address below is made of, the address, and whether its picture loaded. */
  svg: string | null;
  url: string | null;
  state: 'none' | 'checking' | 'ready' | 'failed';
}

/** The memory and the mask of each app (the tests make many), plain objects. */
const kept = new WeakMap<App, Box>();

// What a reader depends on: one counter for the marks, one for the masks, made once with the module. Not a `$state` per
// app made on the first read: the first read is often in a `$derived`, and Svelte does not track a state made in the
// run of the reaction that reads it (`current_sources`), so that reader would never see a change.
const seen = $state({ marks: 0, masks: 0 });

function boxOf(app: App): Box {
  const known = kept.get(app);
  if (known) return known;
  let text: string | null = null;
  try {
    text = app.env.prefs.getItem(KEY);
  } catch {
    // storage that cannot be read: the hourglass
  }
  const box: Box = { memory: parseMarkMemory(text), svg: null, url: null, state: 'none' };
  kept.set(app, box);
  return box;
}

/** The mark chosen for the vault the hub reads. */
export function durationMark(app: App): DurationMark {
  void seen.marks;
  return boxOf(app).memory.get(vaultKey(app.vaultList?.active)) ?? BUILTIN;
}

/** Choose the mark for the vault the hub reads and keep it for the next start; what is wrong with it, or null. */
export function setDurationMark(app: App, mark: DurationMark): MarkProblem | null {
  const problem = mark.kind === 'char' ? charProblem(mark.char) : mark.kind === 'svg' ? svgProblem(mark.svg) : null;
  if (problem) return problem;
  const box = boxOf(app);
  const next = new Map(box.memory);
  next.set(vaultKey(app.vaultList?.active), mark.kind === 'char' ? { kind: 'char', char: mark.char.trim() } : mark);
  box.memory = next;
  seen.marks += 1;
  try {
    app.env.prefs.setItem(KEY, JSON.stringify([...next]));
  } catch {
    // storage that cannot be written: the choice holds for this page
  }
  return null;
}

/**
 * Choose an SVG for the vault the hub reads, once the browser's reader of pictures takes it (an image that never enters
 * the page, at an address freed at once); what is wrong with it, or null.
 */
export async function chooseSvg(app: App, svg: string): Promise<MarkProblem | null> {
  const problem = svgProblem(svg);
  if (problem) return problem;
  let url: string;
  try {
    url = maskSource.make(svg);
  } catch {
    return 'svg';
  }
  let loads = false;
  try {
    loads = await maskSource.check(url);
  } finally {
    maskSource.free(url);
  }
  return loads ? setDurationMark(app, { kind: 'svg', svg }) : 'svg';
}

/**
 * Bring the address of the mask in line with the mark of the vault the hub reads: one address for the SVG chosen, made
 * once and freed when another SVG, another vault or no SVG takes its place; its picture is checked before it is shown.
 * Called from an effect of the views that draw the mark.
 */
export function syncMask(app: App): void {
  const box = boxOf(app);
  const mark = durationMark(app);
  const svg = mark.kind === 'svg' ? mark.svg : null;
  // the effect depends on the mark only, not on the mask it changes below
  untrack(() => {
    if (swapMask(box, svg)) seen.masks += 1;
  });
}

/** Whether anything changed. */
function swapMask(box: Box, svg: string | null): boolean {
  if (svg === box.svg) return false;
  if (box.url) maskSource.free(box.url);
  box.svg = svg;
  box.url = null;
  box.state = 'none';
  if (svg === null) return true;
  let url: string;
  try {
    url = maskSource.make(svg);
  } catch {
    box.state = 'failed';
    return true;
  }
  box.url = url;
  box.state = 'checking';
  void maskSource.check(url).then((loads) => {
    if (box.url !== url) return; // replaced meanwhile
    box.state = loads ? 'ready' : 'failed';
    seen.masks += 1;
  });
  return true;
}

/** The address of the mask once its picture loaded, else null (then the hourglass stands in its place). */
export function maskUrl(app: App): string | null {
  void seen.masks;
  const box = boxOf(app);
  return box.state === 'ready' ? box.url : null;
}

/** Whether an SVG is chosen but its picture did not load (the options say so). */
export function maskFailed(app: App): boolean {
  void seen.masks;
  return durationMark(app).kind === 'svg' && boxOf(app).state === 'failed';
}
