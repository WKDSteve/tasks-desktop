// The reading places of a learning point (`GET`/`POST /api/tasks/reading`, `POST /api/tasks/open_link`): the folders whose
// PDFs the hub may open, and the viewer. The page never names a file to open: it names the tree, the point and the number
// of the link in its label, and the hub reads the file out of the engine's document (`crates/tasks-hub/src/reading.rs`).

import { localTarget } from './paths';

export const VIEWERS = ['system', 'sumatra'] as const;
export type Viewer = (typeof VIEWERS)[number];

export interface Reading {
  /** The folders, each with whether it is there now (a drive may be unplugged). */
  folders: { path: string; there: boolean }[];
  viewer: Viewer;
  /** The viewers this machine has. */
  viewers: Viewer[];
  /** At most this many folders. */
  max: number;
}

/** Which link of which point: `kind` and `id` name the tree, `etag` the state of the file the page shows. */
export interface LinkPlace {
  kind: 'path' | 'task';
  id: string;
  point: number;
  link: number;
  etag: string;
}

/** How the hub opened it: `instead`: not in the chosen viewer, which is gone; `at_page`: the viewer was told the page. */
export interface OpenedLink {
  instead: boolean;
  page: number | null;
  at_page: boolean;
}

/** The hub does not take a folder of the list (`bad_folder`): not there, on the network, or not a whole path. */
export class FolderRefused extends Error {
  constructor(
    readonly folder: string,
    message: string,
  ) {
    super(message);
  }
}

/** The folder of the list a refusal of the hub names by its number, or null when it names none. */
export function refusedFolder(doc: unknown, folders: string[]): string | null {
  const error = (doc as { error?: { code?: unknown; folder?: unknown } } | null)?.error;
  if (error?.code !== 'bad_folder' || typeof error.folder !== 'number') return null;
  return folders[error.folder] ?? null;
}

const viewerOf = (value: unknown): Viewer | null => VIEWERS.find((v) => v === value) ?? null;

/** What the hub answers, or null for anything else (a hub without reading places, the web variant). */
export function parseReading(doc: unknown): Reading | null {
  if (typeof doc !== 'object' || doc === null) return null;
  const d = doc as { folders?: unknown; viewer?: unknown; viewers?: unknown; max?: unknown };
  const viewer = viewerOf(d.viewer);
  if (!Array.isArray(d.folders) || !Array.isArray(d.viewers) || viewer === null || typeof d.max !== 'number') return null;
  const folders: Reading['folders'] = [];
  for (const f of d.folders as unknown[]) {
    if (typeof f !== 'object' || f === null) return null;
    const { path, there } = f as { path?: unknown; there?: unknown };
    if (typeof path !== 'string' || typeof there !== 'boolean') return null;
    folders.push({ path, there });
  }
  return { folders, viewer, viewers: d.viewers.map(viewerOf).filter((v) => v !== null), max: d.max };
}

/** Whether the target of a link is a PDF beside the vault: the only kind of file the hub opens. */
export function isPdf(target: string): boolean {
  const to = localTarget(target);
  return to.kind === 'file' && to.file !== undefined && /\.pdf$/i.test(to.file);
}
