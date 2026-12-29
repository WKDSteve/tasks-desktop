// The calendars of other programs in the web variant: `.ics` files the person chose once, remembered by this browser as
// handles in IndexedDB (as the folder is), per folder. A page from disk asks no network, so there is no link here: the
// file is exported again by hand, and the page says how old it is. A file is read when the calendar asks for its events
// (when it is opened, every 5 minutes, on "Read again"); its text goes to the engine in the page and is kept nowhere.
//
// Only where the browser has `showOpenFilePicker` (Chrome, Edge). A file inside the open folder is refused: the events of
// another program do not belong into the vault, and from there they would go into git.

import { LOOK_WAIT_MS, within as answeredWithin, type KeyValue, type PermissionState } from './folder.ts';

/** The database of the chosen files (the store in it: `handles`). */
export const CALENDARS_DB = 'tasks-web-calendars';
/** As the hub has them (`crates/tasks-hub/src/calendars.rs`). */
export const MAX_SOURCES = 8;
export const MAX_ICS_BYTES = 240_000;
const MAX_NAME = 60;
export const ICONS = ['general', 'outlook', 'zoom', 'google'] as const;
type Icon = (typeof ICONS)[number];

export interface IcsFile {
  size: number;
  lastModified: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/** The part of a `FileSystemFileHandle` that is used here. */
export interface IcsHandle {
  kind: 'file';
  name: string;
  getFile(): Promise<IcsFile>;
  queryPermission?(descriptor: { mode: 'read' }): Promise<PermissionState>;
  requestPermission?(descriptor: { mode: 'read' }): Promise<PermissionState>;
}

export interface FilePickerWindow {
  showOpenFilePicker?: (options: {
    id: string;
    multiple: false;
    types: { description: string; accept: Record<string, string[]> }[];
  }) => Promise<IcsHandle[]>;
}

/** The open folder: where a file is in it (`FileSystemDirectoryHandle.resolve`), null when it is not. */
export interface FolderOfFile {
  resolve?(file: IcsHandle): Promise<string[] | null>;
}

interface Stored {
  id: string;
  name: string;
  icon: Icon;
  handle: IcsHandle;
}

/** A source as the page is told: never the handle. */
export interface FileSource {
  id: string;
  name: string;
  kind: 'file';
  /** The name of the file: the browser tells no path. */
  path: string;
  icon: Icon;
}

export type SourceText = FileSource & { text: string | null; fileAt: string | null; error: string | null; access: boolean };

/** Why a change was not made: `code` is what the page has words for. */
export class CalendarRefused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** Whether this browser can choose a file and keep it. */
export function canPickFile(win: FilePickerWindow): boolean {
  return typeof win.showOpenFilePicker === 'function';
}

function isStored(value: unknown): value is Stored {
  if (typeof value !== 'object' || value === null) return false;
  const s = value as Record<string, unknown>;
  return typeof s['id'] === 'string' && typeof s['name'] === 'string' && ICONS.includes(s['icon'] as Icon) && typeof s['handle'] === 'object' && s['handle'] !== null;
}

const shown = (s: Stored): FileSource => ({ id: s.id, name: s.name, kind: 'file', path: s.handle.name, icon: s.icon });
const keyOf = (folder: string): string => `sources:${folder}`;

/** A folder that is forgotten takes its calendars with it. */
export async function forgetCalendars(kv: KeyValue, folder: string): Promise<void> {
  try {
    await kv.put(keyOf(folder), []);
  } catch {
    // storage blocked: nothing was kept under the id either
  }
}

export interface CalendarFilesDeps {
  win: FilePickerWindow;
  kv: KeyValue;
  /** The id of the folder read now; null: one the browser could not remember, whose calendars live as long as the page. */
  folder: string | null;
  vault: FolderOfFile;
  newId(): string;
}

export class CalendarFiles {
  private readonly deps: CalendarFilesDeps;
  /** The sources of a folder that has no id. */
  private loose: Stored[] = [];
  /** One change at a time: each reads the list, changes it and writes it. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(deps: CalendarFilesDeps) {
    this.deps = deps;
  }

  private async load(): Promise<Stored[]> {
    if (this.deps.folder === null) return this.loose;
    const kept = await this.deps.kv.get(keyOf(this.deps.folder));
    return Array.isArray(kept) ? kept.filter(isStored) : [];
  }

  private change(make: (now: Stored[]) => Stored[]): Promise<void> {
    const next = this.turn.then(async () => {
      const list = make(await this.load());
      if (this.deps.folder === null) this.loose = list;
      else await this.deps.kv.put(keyOf(this.deps.folder), list);
    });
    this.turn = next.catch(() => {});
    return next;
  }

  async list(): Promise<FileSource[]> {
    return (await this.load()).map(shown);
  }

  /** Ask for a file and keep it. Must run inside a click: the browser refuses the picker without one. */
  async add(name: string, icon: Icon): Promise<void> {
    const called = name.trim();
    // eslint-disable-next-line no-control-regex
    if (called === '' || [...called].length > MAX_NAME || /[\u0000-\u001f\u007f-\u009f]/.test(called)) throw new CalendarRefused('bad_request', 'a name has 1 to 60 characters');
    const full = () => new CalendarRefused('too_many', `a vault has ${MAX_SOURCES} calendar sources at most`);
    if ((await this.load()).length >= MAX_SOURCES) throw full();
    let handle: IcsHandle | undefined;
    try {
      [handle] = (await this.deps.win.showOpenFilePicker?.({
        id: 'tasks-web-calendar',
        multiple: false,
        types: [{ description: 'iCalendar', accept: { 'text/calendar': ['.ics'] } }],
      })) ?? [];
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw new CalendarRefused('cancelled', 'no file was chosen');
      throw new CalendarRefused('no_picker', 'the browser did not open the choice of a file');
    }
    if (!handle) throw new CalendarRefused('cancelled', 'no file was chosen');
    if (!/\.ics$/i.test(handle.name)) throw new CalendarRefused('not_ics', 'the file is no .ics file');
    const chosen = handle;
    let within: string[] | null;
    try {
      if (!this.deps.vault.resolve) throw new Error('no word for the place of a file');
      within = await this.deps.vault.resolve(chosen);
    } catch {
      throw new CalendarRefused('place_unknown', 'the browser could not say whether the file is in the open folder');
    }
    if (within !== null) throw new CalendarRefused('in_vault', 'the file is in the open folder: the events of another program do not belong into the vault');
    await this.change((now) => {
      // another tab may have added one while the choice was open
      if (now.length >= MAX_SOURCES) throw full();
      return [...now, { id: this.deps.newId(), name: called, icon, handle: chosen }];
    });
  }

  async setIcon(id: string, icon: Icon): Promise<void> {
    await this.change((now) => {
      if (!now.some((s) => s.id === id)) throw new CalendarRefused('not_found', 'no such source');
      return now.map((s) => (s.id === id ? { ...s, icon } : s));
    });
  }

  async remove(id: string): Promise<void> {
    await this.change((now) => {
      if (!now.some((s) => s.id === id)) throw new CalendarRefused('not_found', 'no such source');
      return now.filter((s) => s.id !== id);
    });
  }

  /**
   * The text of every source, read now. After a restart the browser wants to be asked for a file again: `ask` (a click on
   * "Read again") asks, else the source says so (`access`).
   */
  async texts(ask: boolean): Promise<SourceText[]> {
    const out: SourceText[] = [];
    // one after the other: the browser shows one question at a time
    for (const s of await this.load()) out.push({ ...shown(s), ...(await this.read(s.handle, ask)) });
    return out;
  }

  private async read(handle: IcsHandle, ask: boolean): Promise<Pick<SourceText, 'text' | 'fileAt' | 'error' | 'access'>> {
    const none = { text: null, fileAt: null, access: false };
    try {
      // Chrome was seen to leave this unanswered for good: then a click asks
      let state: PermissionState = handle.queryPermission ? await answeredWithin(handle.queryPermission({ mode: 'read' }), LOOK_WAIT_MS, 'prompt') : 'granted';
      if (state === 'prompt' && ask) state = (await handle.requestPermission?.({ mode: 'read' })) ?? 'granted';
      // the person said no: the browser asks no second time, so "Read again" would lead nowhere
      if (state === 'denied') return { ...none, error: 'the browser does not allow the file: take the calendar away and choose the file again' };
      if (state !== 'granted') return { ...none, access: true, error: 'the browser wants to be asked for the file again' };
      const file = await handle.getFile();
      const fileAt = Number.isFinite(file.lastModified) ? new Date(file.lastModified).toISOString() : null;
      if (file.size > MAX_ICS_BYTES) return { ...none, fileAt, error: `the calendar is larger than ${MAX_ICS_BYTES} bytes: export fewer days` };
      let text: string;
      const bytes = await file.arrayBuffer();
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        return { ...none, fileAt, error: 'the calendar is no UTF-8 text' };
      }
      return { text, fileAt, error: null, access: false };
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      // asked outside a click, or taken back meanwhile
      if (name === 'NotAllowedError' || name === 'SecurityError') return { ...none, access: true, error: 'the browser wants to be asked for the file again' };
      return { ...none, error: name === 'NotFoundError' ? 'the file is not there' : 'the file cannot be read' };
    }
  }
}

/** The body of `POST calendars`, as the hub's route judges it; a file is chosen in the browser, never named by a path. */
export type CalendarChange = { add: string; icon: Icon } | { set: string; icon: Icon } | { remove: string };

export function calendarChange(body: string): CalendarChange | null {
  let map: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    map = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const keys = Object.keys(map).sort().join(' ');
  const icon = ICONS.find((i) => i === map['icon']);
  if (keys === 'remove' && typeof map['remove'] === 'string') return { remove: map['remove'] };
  if (keys === 'icon set' && typeof map['set'] === 'string' && icon) return { set: map['set'], icon };
  if (keys === 'icon name pick' && map['pick'] === true && typeof map['name'] === 'string' && icon) return { add: map['name'], icon };
  return null;
}

/** The longest window, in days (the engine's `MAX_DAYS`). */
const MAX_DAYS = 400;

/** The query of `calendar_events` as the hub's route judges it, or why it is refused. */
export function eventsQuery(query: string): { from: string; to: string; tz: string | null; refresh: boolean } | string {
  const q = new URLSearchParams(query);
  const keys = [...q.keys()];
  if (keys.some((k) => !['from', 'to', 'tz', 'refresh'].includes(k))) return 'unknown query parameter';
  if (new Set(keys).size !== keys.length) return 'a query parameter is given twice';
  const day = (value: string | null): number | null => {
    if (value === null || !/^\d{4}-\d\d-\d\d$/.test(value)) return null;
    const at = new Date(`${value}T00:00:00Z`);
    return Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== value ? null : at.getTime() / 86_400_000;
  };
  const from = q.get('from');
  const to = q.get('to');
  const first = day(from);
  const last = day(to);
  if (from === null || to === null || first === null || last === null) return 'from and to are days, YYYY-MM-DD';
  if (last < first) return 'from is after to';
  if (last - first + 1 > MAX_DAYS) return `a window holds ${MAX_DAYS} days at most`;
  const tz = q.get('tz');
  if (tz !== null && !((tz === 'UTC' || tz.includes('/')) && /^[A-Za-z0-9_/+-]{1,64}$/.test(tz))) return 'tz is the name of a time zone';
  return { from, to, tz, refresh: q.get('refresh') === '1' };
}
