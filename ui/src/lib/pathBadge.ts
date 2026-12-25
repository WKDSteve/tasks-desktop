// A badge for a level of a learning path, drawn by ai-desktop from a few words of the person. The hub asks, takes the
// picture and checks it; this file waits, looks at the picture once more, and, when the levels are saved, puts the
// pictures the rows name below `assets/badges/` of the path. Until then a picture is only held by the page.

import { runPathJob, type PathJobOptions } from './pathJob';
import type { DraftJob } from './suggestFields';

/** The longest prompt the form takes, in characters (ai-desktop counts 2000 bytes; four a character at most). */
export const BADGE_PROMPT_MAX = 400;
/** The largest picture the page takes (the hub's own limit). */
export const BADGE_BYTES_MAX = 8 * 1024 * 1024;

/** Where a badge stands (`POST /api/tasks/badge_job`). */
export interface BadgeJobState {
  status: string;
  image?: { state?: string; format?: string; bytes?: number };
  image_error?: string;
  error?: string;
  note?: string;
}

/** The steps of a badge, as the hub offers them. */
export interface BadgeSteps {
  ask(path: string, prompt: string): Promise<DraftJob>;
  job(id: string): Promise<BadgeJobState>;
  confirm(id: string): Promise<void>;
  drop(id: string): Promise<void>;
  /** The picture itself, once: ai-desktop holds it no more afterwards. */
  picture(id: string): Promise<Blob>;
}

export type BadgeFormat = 'svg' | 'png';

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/**
 * What the bytes of `blob` are: an SVG, a PNG, or nothing a badge can be (`null`). The page looks itself, whatever type
 * the answer names: only what is one of the two is ever given to an `<img>`.
 */
export async function badgeFormat(blob: Blob): Promise<BadgeFormat | null> {
  if (blob.size === 0 || blob.size > BADGE_BYTES_MAX) return null;
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  if (PNG.every((byte, i) => head[i] === byte)) return 'png';
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(head.length < blob.size ? head.slice(0, head.length - 4) : head);
  } catch {
    return null;
  }
  return svgStart(text) ? 'svg' : null;
}

/**
 * Does `text` begin as an SVG document does: its root element is `svg`, with nothing before it but a byte order mark,
 * an XML declaration, comments and a doctype? A page that merely holds an `<svg>` somewhere is none.
 */
export function svgStart(text: string): boolean {
  let rest = text.replace(/^\uFEFF/, '').trimStart();
  for (;;) {
    const lead = /^(<\?[^]*?\?>|<!--[^]*?-->|<!DOCTYPE[^>]*>)/i.exec(rest);
    if (!lead) break;
    rest = rest.slice(lead[0].length).trimStart();
  }
  return /^<svg[\s>/]/.test(rest);
}

/** The name of a new badge: `badge-<8 hex digits>.<format>`, plain, so the engine keeps it as it is. */
export function badgeName(format: BadgeFormat, random: () => Uint8Array = () => crypto.getRandomValues(new Uint8Array(4))): string {
  const bytes = random();
  return `badge-${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}.${format}`;
}

export type BadgeOutcome = { kind: 'picture'; file: File } | { kind: 'declined' } | { kind: 'no_picture' } | { kind: 'failed'; why: string };

/**
 * Ask ai-desktop to draw a badge for `path` from `prompt` and wait for the picture. The hub sends every such job as
 * private, so a model that is not local draws only after `confirm()`, whatever the class of the path. Nothing is written: the picture is a file the page holds.
 */
export async function drawBadge(steps: BadgeSteps, path: string, prompt: string, opts: PathJobOptions): Promise<BadgeOutcome> {
  let job = '';
  const outcome = await runPathJob(
    {
      ask: async (p, text) => {
        const sent = await steps.ask(p, text);
        job = sent.job_id;
        return sent;
      },
      job: async (id) => {
        const state = await steps.job(id);
        return {
          status: state.status,
          draft: state.image?.state === 'ready' ? true : undefined,
          ...(state.image_error ? { draft_error: state.image_error } : {}),
          ...(state.error ? { error: state.error } : {}),
          ...(state.note ? { note: state.note } : {}),
        };
      },
      confirm: (id) => steps.confirm(id),
      drop: (id) => steps.drop(id),
    },
    path,
    prompt,
    (draft) => (draft === true ? true : null),
    opts,
  );
  if (outcome.kind !== 'answer') return outcome;
  const blob = await steps.picture(job);
  // Nobody waits any more: the picture is let go with this function.
  if (!opts.wanted()) return { kind: 'declined' };
  const format = await badgeFormat(blob);
  if (format === null) return { kind: 'no_picture' };
  return { kind: 'picture', file: new File([blob], badgeName(format), { type: format === 'png' ? 'image/png' : 'image/svg+xml' }) };
}

/** Where a badge the page holds would lie in the path. */
export const badgePath = (file: File): string => `assets/badges/${file.name}`;

/** One answer of the engine to an upload, as far as this file reads it. */
export interface PutAnswer {
  results: readonly { ok: boolean; asset?: string; etag_before?: string; etag_after?: string; error?: { message?: string } }[];
}

export interface PutBadges {
  /** The badges that were put: the name a row held, and where the picture lies now. */
  names: Map<string, string>;
  /** The version of the path after the last picture, when it followed on `etag`; else `etag` as it was. */
  etag: string | undefined;
  /** Why a picture was not put; the ones before it are in `names`. */
  failed?: string;
}

/**
 * Put the pictures of `fresh` that a row of `badges` names below `assets/badges/` of the path, one after the other, and
 * say where each lies. Attaching a picture writes the file of the path, so its version moves: the levels are then sent on
 * the new one, but only when it follows on the version the form was filled from (another change in between stays a
 * conflict the engine refuses).
 */
export async function putBadges(
  upload: (file: File) => Promise<PutAnswer>,
  badges: readonly string[],
  fresh: ReadonlyMap<string, File>,
  etag: string | undefined,
): Promise<PutBadges> {
  const out: PutBadges = { names: new Map(), etag };
  for (const name of new Set(badges)) {
    const file = fresh.get(name);
    if (!file) continue;
    let entry: PutAnswer['results'][number] | undefined;
    try {
      entry = (await upload(file)).results[0];
    } catch (error) {
      out.failed = error instanceof Error ? error.message : String(error);
      return out;
    }
    const asset = entry?.ok ? entry.asset : undefined;
    if (!asset || !/^assets\/badges\/[^\s/]+$/.test(asset)) {
      out.failed = entry?.error?.message ?? 'the engine did not say where the picture lies';
      return out;
    }
    out.names.set(name, asset);
    if (entry?.etag_after && (out.etag === undefined || entry.etag_before === out.etag)) out.etag = entry.etag_after;
  }
  return out;
}
